import { readFile } from "node:fs/promises";
import pg from "pg";

const args = process.argv.slice(2);
const arg = name => args[args.indexOf(name) + 1];
const orders = JSON.parse(await readFile(arg("--file"), "utf8"));
const outputs = JSON.parse(await readFile(arg("--saidas-file"), "utf8"));
const collectedAt = arg("--collected-at");
if (!orders.length || orders.length !== Number(arg("--expected-count")) ||
    outputs.length !== Number(arg("--expected-saidas")) || !Number.isFinite(Date.parse(collectedAt))) {
  throw new Error("Exportação de Pedidos Obras incompleta.");
}
const connectionString = process.env.HOP_HOMOLOG_POSTGRES_URL;
if (!connectionString || new URL(connectionString).pathname !== "/minasfalto_homolog") {
  throw new Error("Configure a conexão de escrita do Hop com minasfalto_homolog.");
}

const db = new pg.Client({ connectionString });
await db.connect();
try {
  await db.query("BEGIN");
  await db.query("LOCK TABLE crti_homologacao.pedidos_obras_carga IN EXCLUSIVE MODE");
  const marker = await db.query(
    `INSERT INTO crti_homologacao.pedidos_obras_carga (coletado_em) VALUES ($1)
     ON CONFLICT (singleton) DO UPDATE SET coletado_em = EXCLUDED.coletado_em
     WHERE pedidos_obras_carga.coletado_em < EXCLUDED.coletado_em`, [collectedAt],
  );
  if (marker.rowCount !== 1) throw new Error("O PostgreSQL já contém uma coleta mais recente.");
  await db.query(`
    CREATE TEMP TABLE obras_importacao ON COMMIT DROP AS
    WITH saidas AS (
      SELECT id_ped, sum(valor_liquido) AS valor_saida
      FROM jsonb_to_recordset($2::jsonb) AS s(id_ped bigint, valor_liquido numeric)
      GROUP BY id_ped
    ), itens AS (
      SELECT item, (item->>'id_ped')::bigint AS pedido
      FROM jsonb_array_elements($1::jsonb) AS d(item)
    )
    SELECT pedido, min((item->>'data_ped')::date) AS data_pedido,
      max(item->>'cliente_ped') AS cliente, max(item->>'status_ped') AS status,
      CASE WHEN count(item->>'valor_total_pedido') = count(*)
        AND min((item->>'valor_total_pedido')::numeric) = max((item->>'valor_total_pedido')::numeric)
        THEN max((item->>'valor_total_pedido')::numeric) END AS valor_pedido,
      coalesce(max(valor_saida), 0) AS valor_saida,
      jsonb_agg(item ORDER BY (item->>'id_item_pedido')::bigint) AS itens, true AS ativo
    FROM itens LEFT JOIN saidas ON saidas.id_ped = itens.pedido GROUP BY pedido
  `, [JSON.stringify(orders), JSON.stringify(outputs)]);
  const changed = await db.query(`
    INSERT INTO crti_homologacao.pedidos_obras AS atual
      (pedido, data_pedido, cliente, status, valor_pedido, valor_saida, itens, ativo)
    SELECT pedido, data_pedido, cliente, status, valor_pedido, valor_saida, itens, ativo
    FROM obras_importacao
    ON CONFLICT (pedido) DO UPDATE SET
      data_pedido = EXCLUDED.data_pedido, cliente = EXCLUDED.cliente, status = EXCLUDED.status,
      valor_pedido = EXCLUDED.valor_pedido, valor_saida = EXCLUDED.valor_saida,
      itens = EXCLUDED.itens, ativo = true
    WHERE (atual.data_pedido, atual.cliente, atual.status, atual.valor_pedido, atual.valor_saida, atual.itens, atual.ativo)
      IS DISTINCT FROM (EXCLUDED.data_pedido, EXCLUDED.cliente, EXCLUDED.status,
        EXCLUDED.valor_pedido, EXCLUDED.valor_saida, EXCLUDED.itens, EXCLUDED.ativo)
  `);
  const inactive = await db.query(`
    UPDATE crti_homologacao.pedidos_obras AS atual SET ativo = false
    WHERE ativo AND NOT EXISTS (SELECT 1 FROM obras_importacao AS carga WHERE carga.pedido = atual.pedido)
  `);
  const changedCosts = await db.query(`
    INSERT INTO crti_homologacao.obras_custos AS atual (chave,pedido,documento,data_emissao,valor,material)
    SELECT id_saida,id_ped,ticket,data_emissao,valor_custo,material
    FROM jsonb_to_recordset($1::jsonb) AS s(
      id_saida text,id_ped bigint,ticket text,data_emissao date,valor_custo numeric,material text)
    ON CONFLICT (chave) DO UPDATE SET
      documento=EXCLUDED.documento,data_emissao=EXCLUDED.data_emissao,
      valor=EXCLUDED.valor,material=EXCLUDED.material,ativo=true
    WHERE (atual.documento,atual.data_emissao,atual.valor,atual.material,atual.ativo)
      IS DISTINCT FROM (EXCLUDED.documento,EXCLUDED.data_emissao,EXCLUDED.valor,EXCLUDED.material,EXCLUDED.ativo)
  `, [JSON.stringify(outputs)]);
  await db.query(`
    UPDATE crti_homologacao.obras_custos AS atual SET ativo=false WHERE ativo
      AND NOT EXISTS (SELECT 1 FROM unnest($1::text[]) AS s(chave) WHERE s.chave=atual.chave)
  `, [outputs.map(row => row.id_saida)]);
  const apply = args.includes("--apply");
  await db.query(apply ? "COMMIT" : "ROLLBACK");
  console.log(JSON.stringify({ obrasAlteradas: changed.rowCount, obrasInativadas: inactive.rowCount,
    custosObrasAlterados: changedCosts.rowCount, gravado: apply }));
} catch (error) {
  await db.query("ROLLBACK");
  throw error;
} finally {
  await db.end();
}
