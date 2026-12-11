import pg, { type PoolClient } from "pg";
import { TRPCError } from "@trpc/server";
import type { User } from "../drizzle/schema";
import { ACCESS_CATALOG, buildUserPermissionRows, normalizeIdentity, type PermissionEffect } from "../shared/access-control";
import { hashPassword } from "./password-security";

export function isCommercialHomologation() {
  return process.env.COMMERCIAL_HOMOLOGATION === "true";
}

let pool: pg.Pool | undefined;
const adminUsername = "admfull";
export function getHomologationPool() {
  const connectionString = process.env.COMMERCIAL_HOMOLOGATION_DATABASE_URL;
  if (!connectionString) throw new Error("Conexão da homologação Comercial indisponível.");
  return (pool ??= new pg.Pool({ connectionString, max: 4, connectionTimeoutMillis: 5000 }));
}
const getPool = getHomologationPool;

export async function findHomologationUser(key: "username" | "open_id", value: string): Promise<User | undefined> {
  const { rows: [row] } = await getPool().query<{ dados: User }>(
    `SELECT dados FROM crti_homologacao.comercial_usuarios WHERE ${key} = $1`, [value]
  );
  return row && restoreDates(row.dados);
}

function restoreDates(user: User): User {
  return {
    ...user,
    createdAt: new Date(user.createdAt),
    updatedAt: new Date(user.updatedAt),
    lastSignedIn: new Date(user.lastSignedIn),
    archivedAt: user.archivedAt ? new Date(user.archivedAt) : null,
  };
}

export function isHomologationAdmin(user: User) {
  return user.id === 0 && user.username === adminUsername && user.isProtected;
}

export async function bootstrapHomologationAdmin() {
  const password = process.env.COMMERCIAL_HOMOLOGATION_ADMIN_PASSWORD;
  if (!password) return;
  const existing = await findHomologationUser("username", adminUsername);
  if (existing) {
    if (!isHomologationAdmin(existing)) throw new Error("Já existe um login admfull com cadastro incompatível na homologação.");
    return;
  }
  if (password.length < 12) throw new Error("A senha inicial do administrador deve ter pelo menos 12 caracteres.");
  const now = new Date();
  const admin: User = {
    id: 0, username: adminUsername, openId: "local_login:admfull", name: "Administrador da homologação",
    email: null, loginMethod: "managed", role: "admin", profile: "admfull",
    passwordHash: await hashPassword(password), status: "active", isProtected: true,
    updatedByUserId: null, archivedAt: null, createdAt: now, updatedAt: now, lastSignedIn: now,
  };
  await getPool().query(
    `INSERT INTO crti_homologacao.comercial_usuarios (id, username, open_id, dados)
     VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING`,
    [admin.id, admin.username, admin.openId, admin]
  );
  const stored = await findHomologationUser("username", adminUsername);
  if (!stored || !isHomologationAdmin(stored)) throw new Error("Não foi possível preparar o administrador da homologação.");
}

function safeAccount(user: User, permissionCount = 0) {
  const { passwordHash, ...account } = restoreDates(user);
  return {
    ...account,
    hasPassword: Boolean(passwordHash),
    passwordConfigured: Boolean(passwordHash),
    passwordSource: passwordHash ? "database" as const : "none" as const,
    permissionCount,
    protected: isHomologationAdmin(user) || user.isProtected,
  };
}

export async function listHomologationAccounts() {
  const { rows } = await getPool().query<{ dados: User; total: string }>(
    `SELECT u.dados, (SELECT count(*) FROM crti_homologacao.comercial_permissoes_usuarios p
       WHERE p.usuario_id = u.id) AS total
     FROM crti_homologacao.comercial_usuarios u ORDER BY lower(u.dados ->> 'name'), u.username`
  );
  return rows.map(row => safeAccount(row.dados, Number(row.total)));
}

type AccountInput = {
  username: string; name: string; email?: string | null;
  profile: NonNullable<User["profile"]>; status: User["status"]; password?: string;
};

export async function saveHomologationAccount(input: AccountInput, actorId: number, id?: number) {
  const username = normalizeIdentity(input.username);
  if (username === adminUsername || input.profile === adminUsername || normalizeIdentity(input.name) === adminUsername) {
    throw new TRPCError({ code: "FORBIDDEN", message: "A identidade de administrador é reservada." });
  }
  if (id === undefined && !input.password) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Informe a senha inicial." });
  }
  const newHash = input.password && await hashPassword(input.password);
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("LOCK TABLE crti_homologacao.comercial_usuarios IN SHARE ROW EXCLUSIVE MODE");
    const table = "crti_homologacao.comercial_usuarios";
    const { rows: [existing] } = id === undefined ? { rows: [] as { dados: User }[] } :
      await client.query<{ dados: User }>(`SELECT dados FROM ${table} WHERE id=$1`, [id]);
    if (id !== undefined && !existing) throw new TRPCError({ code: "NOT_FOUND" });
    const current = existing?.dados;
    if (current && (current.isProtected || isHomologationAdmin(current))) {
      throw new TRPCError({ code: "FORBIDDEN", message: "O administrador é protegido contra alterações." });
    }
    const email = input.email?.trim() || null;
    const { rowCount } = await client.query(
      `SELECT 1 FROM ${table} WHERE ($1::int IS NULL OR id <> $1)
       AND (username = $2 OR ($3::text IS NOT NULL AND lower(dados ->> 'email') = lower($3))) LIMIT 1`,
      [id ?? null, username, email]
    );
    if (rowCount) throw new TRPCError({ code: "CONFLICT", message: "Já existe um usuário com este login ou e-mail." });
    const now = new Date();
    const accountId = id ?? (await client.query<{ next: number }>(
      `SELECT coalesce(max(id), 0) + 1 AS next FROM ${table}`
    )).rows[0].next;
    const account: User = {
      id: accountId, username, openId: current?.openId ?? `managed:${username}`,
      name: input.name, email, loginMethod: "managed", role: "user", profile: input.profile,
      status: input.status, isProtected: false, passwordHash: newHash || current?.passwordHash || null,
      updatedByUserId: actorId, archivedAt: input.status === "archived" ? now : null,
      updatedAt: now, createdAt: current?.createdAt ?? now, lastSignedIn: current?.lastSignedIn ?? now,
    };
    await client.query(
      `INSERT INTO ${table} (id, username, open_id, dados) VALUES ($1,$2,$3,$4)
       ON CONFLICT(id) DO UPDATE SET username=EXCLUDED.username, dados=EXCLUDED.dados`,
      [account.id, account.username, account.openId, account]
    );
    await client.query("COMMIT");
    return safeAccount(account);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function findHomologationPermission(user: User, resource: string, action: string) {
  const { rows: [row] } = await getPool().query<{ efeito: PermissionEffect | null }>(
    `SELECT COALESCE(
       (SELECT efeito FROM crti_homologacao.comercial_permissoes_usuarios
        WHERE usuario_id = $1 AND recurso = $3 AND acao = $4),
       (SELECT efeito FROM crti_homologacao.comercial_permissoes_perfis
        WHERE perfil = $2 AND recurso = $3 AND acao = $4)
     ) AS efeito`,
    [user.id, user.profile || "comercial", resource, action]
  );
  return row?.efeito;
}

type PermissionEntry = { resourceKey: string; actionKey: string; effect: PermissionEffect | null };
type StoredPermission = { resourceKey: string; actionKey: string; effect: PermissionEffect };

async function readAccountPermissions(db: Pick<PoolClient, "query">, user: User) {
  const projection = 'recurso AS "resourceKey", acao AS "actionKey", efeito AS effect';
  const { rows: explicit } = await db.query<StoredPermission>(
    `SELECT ${projection} FROM crti_homologacao.comercial_permissoes_usuarios WHERE usuario_id=$1`,
    [user.id]
  );
  const { rows: inherited } = await db.query<StoredPermission>(
    `SELECT ${projection} FROM crti_homologacao.comercial_permissoes_perfis WHERE perfil=$1`,
    [user.profile || "comercial"]
  );
  return buildUserPermissionRows(user.profile, user.isProtected || isHomologationAdmin(user), explicit, inherited);
}

export async function getHomologationAccountPermissions(id: number) {
  const db = getPool();
  const { rows: [account] } = await db.query<{ dados: User }>(
    "SELECT dados FROM crti_homologacao.comercial_usuarios WHERE id=$1",
    [id]
  );
  if (!account) throw new TRPCError({ code: "NOT_FOUND", message: "Usuário não encontrado." });
  return readAccountPermissions(db, account.dados);
}

export async function setHomologationAccountPermissions(id: number, entries: PermissionEntry[], actor: User) {
  const valid = new Set(ACCESS_CATALOG.flatMap(resource =>
    resource.actions.map(action => `${resource.key}:${action.key}`)
  ));
  const keys = entries.map(entry => `${entry.resourceKey}:${entry.actionKey}`);
  if (keys.some(key => !valid.has(key)) || new Set(keys).size !== keys.length) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "A matriz contém uma permissão desconhecida ou duplicada." });
  }
  if (id === actor.id) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Esta matriz não pode ser alterada." });
  }
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const { rows: [account] } = await client.query<{ dados: User }>(
      "SELECT dados FROM crti_homologacao.comercial_usuarios WHERE id=$1 FOR UPDATE",
      [id]
    );
    if (!account) throw new TRPCError({ code: "NOT_FOUND", message: "Usuário não encontrado." });
    if (account.dados.isProtected || isHomologationAdmin(account.dados)) {
      throw new TRPCError({ code: "FORBIDDEN", message: "O administrador é protegido contra alterações." });
    }
    await client.query("DELETE FROM crti_homologacao.comercial_permissoes_usuarios WHERE usuario_id=$1", [id]);
    const custom = entries.filter(entry => entry.effect !== null);
    if (custom.length) {
      await client.query(
        `INSERT INTO crti_homologacao.comercial_permissoes_usuarios (usuario_id, recurso, acao, efeito)
         SELECT $1, item->>'resourceKey', item->>'actionKey', item->>'effect'
         FROM jsonb_array_elements($2::jsonb) AS item`,
        [id, JSON.stringify(custom)]
      );
    }
    const matrix = await readAccountPermissions(client, account.dados);
    await client.query("COMMIT");
    return matrix;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

type CommercialFilter = { status?: string; cliente?: string; pedido?: string; search?: string };

export async function listHomologationOrders(filters?: CommercialFilter) {
  const { rows } = await getPool().query<{
    pedido: string;
    dataPedido: string | null;
    cliente: string | null;
    status: string;
    sacos: string;
    toneladas: string;
    totalPedido: string | null;
  }>(
    `SELECT id_pedido AS pedido, max(dados ->> 'data_ped') AS "dataPedido",
       max(dados ->> 'cliente_ped') AS cliente, max(situacao) AS status,
       COALESCE(sum((dados ->> 'qtde_ped')::numeric) FILTER (
         WHERE dados ->> 'unidade' = 'SC'
           AND replace(upper(dados ->> 'material'), 'Á', 'A') LIKE '%TAPFACIL%'
       ), 0) AS sacos,
       COALESCE(sum((dados ->> 'qtde_ped')::numeric) FILTER (
         WHERE dados ->> 'unidade' = 'TN' AND dados ->> 'material' ILIKE '%GRANEL%'
       ), 0) AS toneladas,
       max((dados ->> 'valor_total_pedido')::numeric) AS "totalPedido"
     FROM crti_homologacao.comercial_itens
     WHERE ($1::text IS NULL OR situacao = $1)
       AND ($2::text IS NULL OR strpos(lower(id_pedido), lower($2)) > 0
         OR strpos(lower(coalesce(dados ->> 'cliente_ped', '')), lower($2)) > 0)
       AND ($3::text IS NULL OR strpos(lower(coalesce(dados ->> 'cliente_ped', '')), lower($3)) > 0)
       AND ($4::text IS NULL OR strpos(lower(id_pedido), lower($4)) > 0)
     GROUP BY id_pedido`,
    [filters?.status && filters.status !== "TODOS" ? filters.status : null,
      filters?.search || null, filters?.cliente || null, filters?.pedido || null]
  );
  return rows.map(row => ({
    id: row.pedido,
    pedido: row.pedido,
    dataPedido: row.dataPedido?.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3/$2/$1") ?? "",
    cliente: row.cliente ?? "",
    status: row.status,
    situacao: row.status,
    prioridade: null,
    qtde: null,
    qtdeTapFacil: row.sacos,
    qtdeGranel: row.toneladas,
    totalPedido: row.totalPedido,
    saldo: ["CONCLUIDO", "CANCELADO"].includes(row.status.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase())
      ? "0" : null,
    dataEntrega: null,
  }));
}

export async function getHomologationStatuses() {
  const { rows } = await getPool().query<{ situacao: string }>(
    "SELECT DISTINCT situacao FROM crti_homologacao.comercial_itens ORDER BY situacao"
  );
  return rows.map(row => row.situacao);
}

export async function getHomologationLastUpdate() {
  const { rows: [row] } = await getPool().query<{ atualizado_em: Date | null }>(
    "SELECT max(carregado_em) AS atualizado_em FROM crti_homologacao.comercial_cargas"
  );
  return row?.atualizado_em ?? null;
}
