import { TRPCError } from "@trpc/server";
import { getHomologationPool } from "./commercial-homologation";

const schema = "crti_homologacao";
const defaultFinance = { nfes: 0, faturamentoDireto: 0, valorTotalImposto: 0, porcentagemImposto: 17 };

export async function getHomologationWork(pedido: number) {
  const { rows: [work] } = await getHomologationPool().query(
    `SELECT pedido::int AS id, pedido::text AS pedido, cliente,
      to_char(data_pedido, 'DD/MM/YYYY') AS "dataPedido", initcap(status) AS status
     FROM ${schema}.pedidos_obras WHERE pedido = $1`, [pedido],
  );
  if (!work) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido de obra não encontrado." });
  return work;
}

export async function getHomologationWorkModal(pedido: number) {
  const { rows: [modal] } = await getHomologationPool().query(`
    SELECT f.dados AS financeiro,
      (SELECT jsonb_agg(v ORDER BY v.id DESC) FROM ${schema}.obras_vinculos v WHERE v.pedido=p.pedido) AS vinculos,
      (SELECT jsonb_agg(c) FROM (
        SELECT id, documento AS "numeroDocumento", data_emissao::text AS "dataEmissao",
          valor::text AS "valorTotal", 'Retirado' AS situacao, material AS complemento
        FROM ${schema}.obras_custos WHERE pedido=p.pedido AND ativo ORDER BY data_emissao DESC, documento DESC
      ) c) AS custos,
      (SELECT jsonb_agg(a) FROM (
        SELECT item_tipo AS "itemTipo", item_id AS "itemId", to_char(data_referencia, 'YYYY-MM') AS "mesReferencia",
          data_referencia::text AS "dataReferencia" FROM ${schema}.obras_alocacoes WHERE pedido=p.pedido
      ) a) AS alocacoes
    FROM ${schema}.pedidos_obras p LEFT JOIN ${schema}.obras_financeiro f USING (pedido)
    WHERE p.pedido=$1
  `, [pedido]);
  if (!modal) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido de obra não encontrado." });
  const links: { id: number; tipo: EntryType; dados: Record<string, unknown> }[] = modal.vinculos ?? [];
  return {
    financeiro: { ...defaultFinance, ...modal.financeiro, pedidoObraId: pedido },
    receitas: links.filter(row => row.tipo === "RECEBER").map(({ id, dados }) => ({
      ...dados, id, valor: dados.valor ?? dados.valorTotalDocumento,
    })),
    despesas: links.filter(row => row.tipo === "PAGAR").map(({ id, dados }) => ({ ...dados, id })),
    custos: modal.custos ?? [],
    resultadoAlocacoes: modal.alocacoes ?? [],
  };
}

type WorkRef = { pedidoObraId: number };
type EntryType = "PAGAR" | "RECEBER";

export async function saveHomologationWorkFinance({ pedidoObraId, ...dados }: WorkRef & typeof defaultFinance) {
  await getHomologationWork(pedidoObraId);
  await getHomologationPool().query(
    `INSERT INTO ${schema}.obras_financeiro (pedido,dados) VALUES ($1,$2)
     ON CONFLICT (pedido) DO UPDATE SET dados=EXCLUDED.dados`, [pedidoObraId, dados],
  );
  return { success: true };
}

export async function clearHomologationWorkData(pedido: number, table: "obras_financeiro" | "obras_alocacoes") {
  const result = await getHomologationPool().query(`DELETE FROM ${schema}.${table} WHERE pedido=$1`, [pedido]);
  return { affectedRows: result.rowCount ?? 0 };
}

export async function saveHomologationWorkEntry(
  tipo: EntryType, { pedidoObraId, id, ...dados }: WorkRef & { id?: number } & Record<string, unknown>,
) {
  await getHomologationWork(pedidoObraId);
  const pool = getHomologationPool();
  if (id === undefined) {
    await pool.query(`INSERT INTO ${schema}.obras_vinculos (id_origem,pedido,tipo,dados)
      VALUES ('manual:' || gen_random_uuid(),$1,$2,$3)`, [pedidoObraId, tipo, { ...dados, origem: "manual" }]);
  } else {
    const updated = await pool.query(`UPDATE ${schema}.obras_vinculos SET dados=dados || $4::jsonb
      WHERE id=$1 AND pedido=$2 AND tipo=$3`, [id, pedidoObraId, tipo, dados]);
    if (!updated.rowCount) throw new TRPCError({ code: "NOT_FOUND", message: "Lançamento não encontrado nesta obra." });
  }
  return { success: true };
}

export async function deleteHomologationWorkEntry(tipo: EntryType, id: number, pedido: number) {
  await getHomologationPool().query(`
    WITH removido AS (
      DELETE FROM ${schema}.obras_vinculos WHERE id=$1 AND pedido=$2 AND tipo=$3 RETURNING id
    )
    DELETE FROM ${schema}.obras_alocacoes WHERE pedido=$2 AND item_id IN (SELECT id FROM removido)
      AND item_tipo=CASE WHEN $3='PAGAR' THEN 'despesa' ELSE 'receita' END`, [id, pedido, tipo]);
  return { success: true };
}

export async function linkHomologationExpense(data: WorkRef & {
  despesaTabelaGeralId: string | number; categoria: string; justificativaOutros?: string; criadoPor: string;
}) {
  await getHomologationWork(data.pedidoObraId);
  const result = await getHomologationPool().query(
    `INSERT INTO ${schema}.obras_vinculos (id_origem,pedido,tipo,dados)
     SELECT id_origem,$2,'PAGAR',dados || $3::jsonb FROM ${schema}.financeiro WHERE id_origem=$1
     ON CONFLICT (id_origem) DO NOTHING`,
    [String(data.despesaTabelaGeralId), data.pedidoObraId, {
      origem: "vinculada", categoria: data.categoria, justificativaOutros: data.justificativaOutros ?? "",
      criadoPor: data.criadoPor,
    }],
  );
  if (!result.rowCount) throw new TRPCError({ code: "CONFLICT", message: "Título indisponível ou já vinculado a uma obra." });
  return { success: true };
}

export async function saveHomologationWorkAllocations({ pedidoObraId, alocacoes }: WorkRef & {
  alocacoes: {itemTipo: string; itemId: number; mesReferencia: string; dataReferencia?: string}[];
}) {
  await getHomologationWork(pedidoObraId);
  const rows = alocacoes.map(item => ({
    tipo: item.itemTipo, id: item.itemId,
    data: item.dataReferencia ?? (item.mesReferencia.length === 7 ? `${item.mesReferencia}-01` : item.mesReferencia),
  }));
  const result = await getHomologationPool().query(`
    INSERT INTO ${schema}.obras_alocacoes (pedido,item_tipo,item_id,data_referencia)
    SELECT $1,tipo,id,data FROM jsonb_to_recordset($2::jsonb) AS a(tipo text,id integer,data date)
    WHERE (tipo='custo' AND EXISTS (SELECT 1 FROM ${schema}.obras_custos c WHERE c.pedido=$1 AND c.id=a.id AND c.ativo))
      OR (tipo IN ('receita','despesa') AND EXISTS (
        SELECT 1 FROM ${schema}.obras_vinculos v WHERE v.pedido=$1 AND v.id=a.id
        AND v.tipo=CASE WHEN a.tipo='receita' THEN 'RECEBER' ELSE 'PAGAR' END))
    ON CONFLICT (pedido,item_tipo,item_id) DO UPDATE SET data_referencia=EXCLUDED.data_referencia`,
    [pedidoObraId, JSON.stringify(rows)]);
  return { affectedRows: result.rowCount ?? 0 };
}

export async function listHomologationWorks(filters?: {
  status?: string;
  prioridade?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}) {
  const pageSize = filters?.pageSize ?? 50;
  const requestedPage = filters?.page ?? 1;
  const status = filters?.status?.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
  const args = [status === "TODOS" ? null : status, filters?.search?.trim() || null, filters?.prioridade || "TODOS"];
  const where = `WHERE ativo AND ($1::text IS NULL OR status = $1)
    AND ($2::text IS NULL OR pedido::text ILIKE '%' || $2 || '%' OR cliente ILIKE '%' || $2 || '%')
    AND upper($3::text) IN ('TODOS', 'NORMAL')`;
  const pool = getHomologationPool();
  const { rows: [summary] } = await pool.query(
    `SELECT count(*)::int AS total,
       (SELECT coletado_em FROM crti_homologacao.pedidos_obras_carga) AS "coletadoEm"
       FROM crti_homologacao.pedidos_obras ${where}`, args,
  );
  const totalPages = Math.max(1, Math.ceil(summary.total / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const { rows: items } = await pool.query(`
    WITH pagina AS (
      SELECT * FROM crti_homologacao.pedidos_obras ${where}
      ORDER BY data_pedido DESC, pedido DESC LIMIT $4 OFFSET $5
    )
    SELECT p.pedido AS id, p.pedido::text, p.cliente, to_char(p.data_pedido, 'DD/MM/YYYY') AS "dataPedido",
      initcap(p.status) AS status, p.valor_pedido AS "valorPedidoCrti", p.valor_saida AS "valorSaidaCrti",
      CASE WHEN p.status IN ('CONCLUIDO', 'CANCELADO') THEN 0
        ELSE greatest(p.valor_pedido - p.valor_saida, 0) END AS "saldoPedidoCrti",
      coalesce(f.receitas, 0) AS "totalPedido",
      coalesce(f.receitas, 0) - coalesce(f.despesas, 0) - coalesce(c.custos, 0)
        - coalesce(f.nfes, 0) * coalesce((config.dados->>'porcentagemImposto')::numeric, 17) / 100 AS saldo
    FROM pagina p LEFT JOIN LATERAL (
      SELECT sum((dados->>'valorTotalDocumento')::numeric) FILTER (WHERE tipo = 'RECEBER') AS receitas,
        sum((dados->>'valorTotalDocumento')::numeric) FILTER (WHERE tipo = 'PAGAR') AS despesas,
        sum((dados->>'valorTotalDocumento')::numeric) FILTER (WHERE tipo = 'RECEBER' AND dados->>'status'='Nfe') AS nfes
      FROM crti_homologacao.obras_vinculos WHERE pedido = p.pedido
    ) f ON true
    LEFT JOIN ${schema}.obras_financeiro config ON config.pedido=p.pedido
    LEFT JOIN LATERAL (SELECT sum(valor) AS custos FROM ${schema}.obras_custos WHERE pedido=p.pedido AND ativo) c ON true
    ORDER BY p.data_pedido DESC, p.pedido DESC
  `, [...args, pageSize, (page - 1) * pageSize]);
  return { items, total: summary.total, totalPages, page, pageSize, coletadoEm: summary.coletadoEm as Date | null };
}

export async function linkHomologationWorks(actor: string) {
  const { rows: [result] } = await getHomologationPool().query(`
    WITH fontes AS MATERIALIZED (
      SELECT f.id_origem, f.dados, f.dados->>'tipoConta' AS tipo, v.id_origem IS NOT NULL AS vinculado
      FROM crti_homologacao.financeiro f LEFT JOIN crti_homologacao.obras_vinculos v USING (id_origem)
      WHERE f.dados->>'tipoConta' IN ('PAGAR', 'RECEBER')
    ), candidatos AS (
      SELECT f.*, obra.pedido
      FROM fontes f LEFT JOIN LATERAL (
        SELECT p.pedido
        FROM regexp_matches(concat_ws(' ', f.dados->>'complemento', f.dados->>'observacoesAprovacao'),
          'o[[:space:]]*([0-9]+)', 'gi') WITH ORDINALITY AS m(partes, ordem)
        JOIN crti_homologacao.pedidos_obras p ON p.pedido::text = m.partes[1] AND p.ativo
        ORDER BY m.ordem LIMIT 1
      ) obra ON true WHERE NOT f.vinculado
    ), inseridos AS (
      INSERT INTO crti_homologacao.obras_vinculos (id_origem, pedido, tipo, dados)
      SELECT id_origem, pedido, tipo, dados || jsonb_build_object('criadoPor', $1::text, 'origem', 'vinculada') ||
        CASE WHEN tipo = 'PAGAR' THEN jsonb_build_object('categoria', 'Despesa')
          ELSE jsonb_build_object('status', 'Outros', 'tipoReceitaOutros', 'Receber',
            'data', coalesce(nullif(dados->>'dataVencimento', ''), dados->>'dataEmissao', ''),
            'descricao', coalesce(nullif(dados->>'complemento', ''), dados->>'observacoesAprovacao', '')) END
      FROM candidatos WHERE pedido IS NOT NULL
      ON CONFLICT (id_origem) DO NOTHING RETURNING tipo
    )
    SELECT EXISTS (SELECT 1 FROM crti_homologacao.pedidos_obras_carga) AS pronto,
      (SELECT count(*)::int FROM fontes WHERE tipo = 'PAGAR') AS "despesasProcessadas",
      (SELECT count(*)::int FROM fontes WHERE tipo = 'RECEBER') AS "receitasProcessadas",
      (SELECT count(*)::int FROM fontes WHERE vinculado) AS "jaVinculadas",
      (SELECT count(*)::int FROM candidatos WHERE pedido IS NULL) AS "semPedido",
      count(*)::int AS vinculadas,
      count(*) FILTER (WHERE tipo = 'PAGAR')::int AS "despesasVinculadas",
      count(*) FILTER (WHERE tipo = 'RECEBER')::int AS "receitasVinculadas"
    FROM inseridos
  `, [actor]);
  const { pronto, ...summary } = result;
  if (!pronto) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Faça a primeira carga de Pedidos Obras antes de criar vínculos." });
  return { success: true, ...summary };
}
