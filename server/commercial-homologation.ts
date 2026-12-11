import pg from "pg";
import type { User } from "../drizzle/schema";
import type { PermissionEffect } from "../shared/access-control";

export function isCommercialHomologation() {
  return process.env.COMMERCIAL_HOMOLOGATION === "true";
}

let pool: pg.Pool | undefined;
function getPool() {
  const connectionString = process.env.COMMERCIAL_HOMOLOGATION_DATABASE_URL;
  if (!connectionString) throw new Error("Conexão da homologação Comercial indisponível.");
  return (pool ??= new pg.Pool({ connectionString, max: 4, connectionTimeoutMillis: 5000 }));
}

export async function findHomologationUser(key: "username" | "open_id", value: string): Promise<User | undefined> {
  const { rows: [row] } = await getPool().query<{ dados: User }>(
    `SELECT dados FROM crti_homologacao.comercial_usuarios WHERE ${key} = $1`, [value]
  );
  if (!row) return undefined;
  const user = row.dados;
  return {
    ...user,
    createdAt: new Date(user.createdAt),
    updatedAt: new Date(user.updatedAt),
    lastSignedIn: new Date(user.lastSignedIn),
    archivedAt: user.archivedAt ? new Date(user.archivedAt) : null,
  };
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
