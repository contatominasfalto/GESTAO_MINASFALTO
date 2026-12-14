import { TRPCError } from "@trpc/server";
import { getHomologationPool } from "./commercial-homologation";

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
      coalesce(f.receitas, 0) - coalesce(f.despesas, 0) AS saldo
    FROM pagina p LEFT JOIN LATERAL (
      SELECT sum((dados->>'valorTotalDocumento')::numeric) FILTER (WHERE tipo = 'RECEBER') AS receitas,
        sum((dados->>'valorTotalDocumento')::numeric) FILTER (WHERE tipo = 'PAGAR') AS despesas
      FROM crti_homologacao.obras_vinculos WHERE pedido = p.pedido
    ) f ON true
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
