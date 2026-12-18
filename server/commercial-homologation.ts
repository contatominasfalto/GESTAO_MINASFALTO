import { COMMERCIAL_PAGE_SIZE, type CommercialPage } from "../shared/commercial-orders";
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
       WHERE p.usuario_id = u.id AND p.recurso = ANY($1::text[])) AS total
     FROM crti_homologacao.comercial_usuarios u ORDER BY lower(u.dados ->> 'name'), u.username`,
    [ACCESS_CATALOG.map(resource => resource.key)],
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
  return buildUserPermissionRows(user.profile, isHomologationAdmin(user), explicit, inherited);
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

type CommercialFilter = { status?: string; prioridade?: string; cliente?: string; pedido?: string; search?: string };

export type CommercialOrderData = {
  dataPedido?: string; cliente: string; pedido: string; situacao?: string;
  qtde?: number; valorUnit?: number; totalPedido?: number; saldo?: number;
  percentual?: number; prioridade?: string; qtdeGranel?: number; qtdeTapFacil?: number;
  status?: string; dataEntrega?: string; observacoes?: string;
};

type CommercialOrderRow = {
    pedido: string;
    dataPedido: string | null;
    cliente: string | null;
    status: string | null;
    sacos: string | null;
    toneladas: string | null;
    totalPedido: string | null;
    saldoTapFacil: string | null;
    saldoGranel: string | null;
    saldo: string | null;
    pendente: boolean | null;
    importado: boolean;
    dados: Partial<CommercialOrderData> | null;
  };

const commercialOrdersSql =
    `SELECT coalesce(s.id_pedido, o.id_pedido) AS pedido, s.data_pedido AS "dataPedido",
       s.cliente, s.situacao AS status, s.sacos, s.toneladas, s.valor_pedido AS "totalPedido",
       s.saldo_sacos AS "saldoTapFacil", s.saldo_toneladas AS "saldoGranel",
       s.saldo_valor AS saldo, s.pendente, s.id_pedido IS NOT NULL AS importado, o.dados
     FROM (SELECT * FROM crti_homologacao.comercial_saldos WHERE $1::text IS NULL OR id_pedido = $1) s
     FULL JOIN (SELECT * FROM crti_homologacao.comercial_pedidos_operacionais WHERE $1::text IS NULL OR id_pedido = $1) o USING (id_pedido)
     WHERE (s.id_pedido IS NOT NULL OR o.manual)
       AND (o.excluido_em IS NULL OR (s.id_pedido IS NOT NULL AND EXISTS (
         SELECT 1 FROM crti_homologacao.comercial_cargas c
         WHERE c.coletado_em > coalesce(o.carga_na_exclusao, '-infinity'::timestamptz)
           AND c.carregado_em > o.excluido_em
       )))`;

function commercialText(expression: string) {
  return `translate(lower(${expression}), 'áàãâäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')`;
}

function commercialSearchDate(expression: string) {
  const iso = commercialDateKey(expression);
  return `concat_ws(' ', ${expression}, ${iso}, substr((${iso}), 9, 2) || '/' || substr((${iso}), 6, 2) || '/' || left((${iso}), 4))`;
}

function commercialSearchNumber(expression: string, decimals: 0 | 2 | 3) {
  const mask = "FM999,999,999,999,990" + (decimals ? "." + "0".repeat(decimals) : "");
  const formatted = `translate(to_char(${expression}, '${mask}'), '.,', ',.')`;
  return `concat_ws(' ', (${expression})::text, ${decimals === 2 ? `'R$ ' || ${formatted}` : formatted})`;
}

const commercialSearchFields = [
  "pedido",
  commercialSearchDate(`coalesce("dataPedido", dados->>'dataPedido')`),
  "coalesce(cliente, dados->>'cliente', '')",
  "replace(coalesce(status, dados->>'status', 'PENDENTE'), '_', ' ')",
  "coalesce(status, dados->>'status', 'PENDENTE')",
  "coalesce(dados->>'prioridade', 'NORMAL')",
  commercialSearchNumber("CASE WHEN NOT importado THEN (dados->>'qtde')::numeric END", 0),
  commercialSearchNumber("coalesce(sacos, (dados->>'qtdeTapFacil')::numeric, 0)", 0),
  commercialSearchNumber("coalesce(toneladas, (dados->>'qtdeGranel')::numeric, 0)", 3),
  commercialSearchNumber('"saldoTapFacil"', 0),
  commercialSearchNumber('"saldoGranel"', 3),
  "CASE WHEN \"saldoTapFacil\" IS NULL OR \"saldoGranel\" IS NULL THEN 'A conferir' END",
  commercialSearchNumber(`CASE WHEN importado THEN "totalPedido" ELSE (dados->>'totalPedido')::numeric END`, 2),
  commercialSearchNumber("CASE WHEN importado THEN saldo ELSE (dados->>'saldo')::numeric END", 2),
  commercialSearchDate("dados->>'dataEntrega'"),
];

// Pedidos de controle interno dos gestores. Exclua das listagens comerciais,
// mantendo a consulta direta por ID para os vínculos e históricos existentes.
const commercialOrdersFilteredSql = `
  SELECT * FROM (${commercialOrdersSql}) pedidos
  WHERE ($1::text IS NOT NULL OR pedido NOT IN ('3923', '6589'))
    AND ($2::text IS NULL OR coalesce(status, dados->>'status', 'PENDENTE') = $2)
    AND ($3::text IS NULL OR coalesce(dados->>'prioridade', 'NORMAL') = $3)
    AND ($4::text IS NULL OR strpos(lower(coalesce(cliente, dados->>'cliente', '')), lower($4)) > 0)
    AND ($5::text IS NULL OR strpos(lower(pedido), lower($5)) > 0)
    AND ($6::text IS NULL OR strpos(${commercialText(`concat_ws(' ', ${commercialSearchFields.join(", ")})`)},
      ${commercialText("$6::text")}) > 0)
`;

function commercialOrderParams(filters?: CommercialFilter, exactId?: string) {
  return [
    exactId ?? null, filters?.status && filters.status !== "TODOS" ? filters.status : null,
    filters?.prioridade && filters.prioridade !== "TODOS" ? filters.prioridade : null,
    filters?.cliente || null, filters?.pedido || null, filters?.search || null,
  ];
}

function mapCommercialOrder(row: CommercialOrderRow) {
    const data = row.dados ?? {};
    const status = row.status ?? data.status ?? "PENDENTE";
    return {
      id: row.pedido,
      pedido: row.pedido,
      importado: row.importado,
      dataPedido: row.dataPedido?.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3/$2/$1") ?? data.dataPedido ?? "",
      cliente: row.cliente ?? data.cliente ?? "",
      status,
      situacao: row.status ?? data.situacao ?? status,
      prioridade: data.prioridade ?? "NORMAL",
      qtde: row.importado ? null : data.qtde ?? null,
      valorUnit: row.importado ? null : data.valorUnit ?? null,
      qtdeTapFacil: row.sacos ?? data.qtdeTapFacil ?? 0,
      qtdeGranel: row.toneladas ?? data.qtdeGranel ?? 0,
      totalPedido: row.importado ? row.totalPedido : data.totalPedido ?? null,
      saldo: row.importado ? row.saldo : data.saldo ?? null,
      saldoTapFacil: row.saldoTapFacil,
      saldoGranel: row.saldoGranel,
      pendente: row.pendente ?? status === "PENDENTE",
      percentual: data.percentual ?? null,
      dataEntrega: data.dataEntrega ?? "",
      observacoes: data.observacoes ?? "",
    };
}

export async function listHomologationOrders(filters?: CommercialFilter, exactId?: string, db: Pick<PoolClient, "query"> = getPool()) {
  const { rows } = await db.query<CommercialOrderRow>(commercialOrdersFilteredSql, commercialOrderParams(filters, exactId));
  return rows.map(mapCommercialOrder);
}

function commercialDateKey(expression: string) {
  return `CASE WHEN (${expression}) ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$'
    THEN substr((${expression}), 7, 4) || '-' || substr((${expression}), 4, 2) || '-' || substr((${expression}), 1, 2)
    WHEN (${expression}) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left((${expression}), 10) END`;
}

const commercialSortSql: Record<CommercialPage["sortBy"], string> = {
  pedido: "CASE WHEN pedido ~ '^[0-9]+$' THEN pedido::numeric END",
  dataPedido: commercialDateKey(`coalesce("dataPedido", dados->>'dataPedido')`),
  cliente: "lower(coalesce(cliente, dados->>'cliente'))",
  status: "coalesce(status, dados->>'status', 'PENDENTE')",
  prioridade: "coalesce(dados->>'prioridade', 'NORMAL')",
  qtde: "(dados->>'qtde')::numeric",
  qtdeTapFacil: "coalesce(sacos, (dados->>'qtdeTapFacil')::numeric)",
  qtdeGranel: "coalesce(toneladas, (dados->>'qtdeGranel')::numeric)",
  totalPedido: `coalesce("totalPedido", (dados->>'totalPedido')::numeric)`,
  saldoTapFacil: '"saldoTapFacil"',
  saldoGranel: '"saldoGranel"',
  saldo: "coalesce(saldo, (dados->>'saldo')::numeric)",
  dataEntrega: commercialDateKey("dados->>'dataEntrega'"),
};

export async function pageHomologationOrders(filters: CommercialFilter & CommercialPage) {
  const direction = filters.direction === "asc" ? "ASC" : "DESC";
  const order = `${commercialSortSql[filters.sortBy]} ${direction} NULLS LAST,
    CASE WHEN pedido ~ '^[0-9]+$' THEN pedido::numeric END DESC NULLS LAST, pedido DESC`;
  const { rows } = await getPool().query<CommercialOrderRow & { total: number; pagina: number }>(
    `WITH filtrados AS MATERIALIZED (${commercialOrdersFilteredSql}),
       totais AS (SELECT count(*)::int AS total FROM filtrados),
       pagina AS (SELECT total, least($7::int, greatest(1, (total + $8::int - 1) / $8::int)) AS pagina FROM totais)
     SELECT pagina.*, itens.* FROM pagina
     LEFT JOIN LATERAL (
       SELECT * FROM filtrados ORDER BY ${order} LIMIT $8 OFFSET ((pagina.pagina - 1) * $8)
     ) itens ON true ORDER BY ${order}`,
    [...commercialOrderParams(filters), filters.page, COMMERCIAL_PAGE_SIZE]
  );
  const { total, pagina } = rows[0];
  return {
    items: rows.filter(row => row.pedido !== null).map(mapCommercialOrder),
    total, page: pagina, pageSize: COMMERCIAL_PAGE_SIZE, totalPages: Math.max(1, Math.ceil(total / COMMERCIAL_PAGE_SIZE)),
  };
}

export async function getHomologationStatuses() {
  const { rows } = await getPool().query<{ situacao: string }>(
    `SELECT situacao FROM crti_homologacao.comercial_itens
     UNION SELECT coalesce(dados->>'status', 'PENDENTE')
     FROM crti_homologacao.comercial_pedidos_operacionais WHERE manual
     ORDER BY situacao`
  );
  return rows.map(row => row.situacao);
}

export async function getHomologationLastUpdate() {
  const { rows: [row] } = await getPool().query<{ atualizado_em: Date | null }>(
    "SELECT max(carregado_em) AS atualizado_em FROM crti_homologacao.comercial_cargas"
  );
  return row?.atualizado_em ?? null;
}
