import { getHomologationPool } from "./commercial-homologation";

type Filters = {
  tipoConta?: string;
  search?: string;
  somenteNaoVinculados?: boolean;
};

type PageFilters = Filters & {
  page?: number;
  pageSize?: number;
  sortBy?: string;
  sortDirection?: "asc" | "desc";
};

type Expense = {
  id: string;
  codigoFornecedorCliente: string;
  fornecedorCliente: string;
  numeroDocumento: string;
  tipoConta: string;
  tipoDocumento: string;
  dataEmissao: string;
  dataVencimento: string;
  valorTotalDocumento: string;
  complemento: string | null;
  observacoesAprovacao: string | null;
  situacao: string;
  vinculado: string | null;
};

const table = "crti_homologacao.financeiro";
const projection = `
  id_origem AS id,
  dados->>'codigoFornecedorCliente' AS "codigoFornecedorCliente",
  dados->>'fornecedorCliente' AS "fornecedorCliente",
  dados->>'numeroDocumento' AS "numeroDocumento",
  dados->>'tipoConta' AS "tipoConta",
  dados->>'tipoDocumento' AS "tipoDocumento",
  dados->>'dataEmissao' AS "dataEmissao",
  dados->>'dataVencimento' AS "dataVencimento",
  dados->>'valorTotalDocumento' AS "valorTotalDocumento",
  dados->>'complemento' AS complemento,
  dados->>'observacoesAprovacao' AS "observacoesAprovacao",
  dados->>'situacao' AS situacao,
  (SELECT 'VO' || v.pedido FROM crti_homologacao.obras_vinculos v WHERE v.id_origem = financeiro.id_origem) AS vinculado`;

const sortColumns = {
  id: "id_origem::numeric",
  codigoFornecedorCliente: '"codigoFornecedorCliente"',
  fornecedorCliente: '"fornecedorCliente"',
  numeroDocumento: '"numeroDocumento"',
  tipoConta: '"tipoConta"',
  tipoDocumento: '"tipoDocumento"',
  dataEmissao: '"dataEmissao"',
  dataVencimento: '"dataVencimento"',
  valorTotalDocumento: "(dados->>'valorTotalDocumento')::numeric",
  complemento: "complemento",
  observacoesAprovacao: '"observacoesAprovacao"',
  vinculado: "vinculado",
};

function financeFilters(filters?: Filters) {
  const where: string[] = [];
  if (filters?.somenteNaoVinculados) {
    where.push("NOT EXISTS (SELECT 1 FROM crti_homologacao.obras_vinculos v WHERE v.id_origem = financeiro.id_origem)");
  }
  const params: string[] = [];
  const tipo = filters?.tipoConta?.trim().toUpperCase();
  if (tipo && tipo !== "TODOS") {
    where.push(`dados->>'tipoConta' = $${params.push(tipo)}`);
  }
  if (filters?.search) {
    const search = filters.search.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const param = `$${params.push(`%${search}%`)}`;
    const searchable = ["codigoFornecedorCliente", "fornecedorCliente", "numeroDocumento", "complemento"];
    where.push(`(${searchable.map(field =>
      `translate(lower(dados->>'${field}'), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn') LIKE ${param}`
    ).join(" OR ")})`);
  }
  return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
}

export async function listHomologationExpenses(filters?: PageFilters) {
  const { clause, params } = financeFilters(filters);
  const page = Math.max(1, Math.trunc(filters?.page || 1));
  const pageSize = Math.min(200, Math.max(10, Math.trunc(filters?.pageSize || 50)));
  const sortBy = filters?.sortBy ?? "id";
  const order = Object.hasOwn(sortColumns, sortBy)
    ? sortColumns[sortBy as keyof typeof sortColumns] : sortColumns.id;
  const direction = filters?.sortDirection === "asc" ? "ASC" : "DESC";
  const client = await getHomologationPool().connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows: [count] } = await client.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM ${table} ${clause}`, params
    );
    const { rows: items } = await client.query<Expense>(
      `SELECT ${projection} FROM ${table} ${clause}
       ORDER BY ${order} ${direction} NULLS ${direction === "ASC" ? "FIRST" : "LAST"}, id_origem::numeric DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, (page - 1) * pageSize]
    );
    const { rows: [latest] } = await client.query<{ coletado_em: Date }>(
      "SELECT coletado_em FROM crti_homologacao.financeiro_cargas ORDER BY coletado_em DESC LIMIT 1"
    );
    await client.query("COMMIT");
    return {
      items, page, pageSize, total: count.total,
      totalPages: Math.max(1, Math.ceil(count.total / pageSize)),
      coletadoEm: latest?.coletado_em ?? null,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function exportHomologationExpenses(filters?: Filters) {
  const { clause, params } = financeFilters(filters);
  const { rows } = await getHomologationPool().query<Expense>(
    `SELECT ${projection} FROM ${table} ${clause} ORDER BY id_origem::numeric DESC`, params
  );
  return rows;
}
