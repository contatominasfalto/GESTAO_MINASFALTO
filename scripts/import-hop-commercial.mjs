import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import pg from "pg";
import { readExport } from "./audit-hop-exports.mjs";

function isId(value) {
  return typeof value === "number"
    ? Number.isSafeInteger(value) && value > 0
    : typeof value === "string" && /^[1-9]\d*$/.test(value);
}

function validate(rows, expected) {
  if (rows.length !== expected) throw new Error("Quantidade de itens diferente da esperada.");
  const itemKeys = new Set();
  const statuses = new Map();
  let invalid = 0;
  for (const row of rows) {
    if (![row.id_ped, row.id_item_pedido, row.id_material].every(isId) ||
      typeof row.status_ped !== "string" || !row.status_ped.trim() ||
      typeof row.unidade !== "string" || !row.unidade.trim() ||
      typeof row.qtde_ped !== "number" || !Number.isFinite(row.qtde_ped) || row.qtde_ped < 0) {
      invalid++;
      continue;
    }
    const order = String(row.id_ped);
    const key = JSON.stringify([order, String(row.id_item_pedido)]);
    if (itemKeys.has(key)) throw new Error("Há linhas duplicadas para o mesmo pedido e item.");
    if (statuses.has(order) && statuses.get(order) !== row.status_ped) {
      throw new Error("Há situações conflitantes para o mesmo pedido.");
    }
    itemKeys.add(key);
    statuses.set(order, row.status_ped);
  }
  if (invalid) throw new Error(`${invalid} linhas sem identificação, situação ou quantidade válida. Gere a exportação com os pipelines atualizados.`);
  return { pedidos: statuses.size, itens: rows.length };
}

async function main() {
  const { values } = parseArgs({ options: {
    file: { type: "string" },
    "expected-count": { type: "string" },
    "collected-at": { type: "string" },
    "saidas-file": { type: "string" },
    "expected-saidas": { type: "string" },
    apply: { type: "boolean" },
  } });
  const expected = Number(values["expected-count"]);
  if (!values.file || !Number.isSafeInteger(expected) || expected < 1 || expected > 2147483647) {
    throw new Error("Informe --file e --expected-count com o total de itens da coleta.");
  }
  const { rows, content } = await readExport(values.file);
  const totals = validate(rows, expected);
  let saidas;
  let saidasContent;
  if (values["saidas-file"] || values["expected-saidas"] !== undefined) {
    const count = Number(values["expected-saidas"]);
    if (!values["saidas-file"] || !/^\d+$/.test(values["expected-saidas"] ?? "") || !Number.isSafeInteger(count)) {
      throw new Error("Informe o arquivo de saídas e sua contagem conferida.");
    }
    saidasContent = await readFile(values["saidas-file"], "utf8");
    saidas = JSON.parse(saidasContent.replace(/^\uFEFF/, ""));
    const ids = new Set();
    if (!Array.isArray(saidas) || saidas.length !== count || saidas.some(row => {
      if (!row || typeof row.id_saida !== "string" || !row.id_saida.trim() || ids.has(row.id_saida) ||
          !isId(row.id_ped) || !isId(row.id_material) || !["SC", "TN"].includes(row.unidade) ||
          (row.quantidade !== null && (!Number.isFinite(row.quantidade) || row.quantidade < 0 ||
          (row.unidade === "SC" && !Number.isSafeInteger(row.quantidade)))) ||
          !Number.isFinite(row.valor_liquido) || row.valor_liquido < 0) return true;
      ids.add(row.id_saida);
      return false;
    })) throw new Error("Arquivo de saídas incompleto ou com chave, quantidade ou valor inválido.");
  }
  console.log(JSON.stringify({ ...totals, ...(saidas && { saidas: saidas.length }) }));
  if (!values.apply) return;

  const timestamp = values["collected-at"] || "";
  const collectedAt = new Date(timestamp);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(timestamp) ||
    !Number.isFinite(collectedAt.getTime()) ||
    collectedAt.toISOString().replace(".000Z", "Z") !== timestamp.replace(".000Z", "Z") ||
    collectedAt.getTime() > Date.now()) {
    throw new Error("Informe --collected-at com o horário UTC real da coleta.");
  }
  const connectionString = process.env.HOP_HOMOLOG_POSTGRES_URL;
  if (!connectionString) throw new Error("Configure HOP_HOMOLOG_POSTGRES_URL.");
  const digest = createHash("sha256").update(content);
  if (saidasContent !== undefined) digest.update("\0").update(saidasContent);
  const checksum = digest.digest("hex");
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10000 });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("LOCK TABLE crti_homologacao.comercial_cargas IN SHARE ROW EXCLUSIVE MODE");
    const { rows: [latest] } = await client.query(
      "SELECT coletado_em, sha256 FROM crti_homologacao.comercial_cargas ORDER BY coletado_em DESC LIMIT 1"
    );
    if (latest && latest.coletado_em.getTime() >= collectedAt.getTime()) {
      if (latest.coletado_em.getTime() === collectedAt.getTime() && latest.sha256 === checksum) {
        await client.query("COMMIT");
        console.log("Carga já registrada.");
        return;
      }
      throw new Error("A coleta é anterior à última carga ou diverge no mesmo horário.");
    }
    let changed = 0;
    let changedOutputs = 0;
    let removedOutputs = 0;
    let removedItems = 0;
    for (let offset = 0; offset < rows.length; offset += 1000) {
      const { rowCount } = await client.query(
        `INSERT INTO crti_homologacao.comercial_itens AS atual
           (id_pedido, id_item, id_material, situacao, dados, primeira_coleta, ultima_alteracao_coletada)
         SELECT item ->> 'id_ped', item ->> 'id_item_pedido', item ->> 'id_material',
           item ->> 'status_ped', item, $2, $2
         FROM jsonb_array_elements($1::jsonb) AS item
         ON CONFLICT (id_pedido, id_item) DO UPDATE
           SET id_material = EXCLUDED.id_material, situacao = EXCLUDED.situacao,
               dados = EXCLUDED.dados, ultima_alteracao_coletada = EXCLUDED.ultima_alteracao_coletada
         WHERE atual.dados IS DISTINCT FROM EXCLUDED.dados`,
        [JSON.stringify(rows.slice(offset, offset + 1000)), collectedAt]
      );
      changed += rowCount;
    }
    if (saidas) {
      await client.query(`CREATE TEMP TABLE novas_saidas
        (LIKE crti_homologacao.comercial_saidas INCLUDING CONSTRAINTS) ON COMMIT DROP`);
      for (let offset = 0; offset < saidas.length; offset += 1000) {
        await client.query(`INSERT INTO novas_saidas
          SELECT s.id_saida, s.id_ped, s.id_material, s.unidade, s.quantidade, s.valor_liquido
          FROM jsonb_to_recordset($1::jsonb) AS s(id_saida text, id_ped text, id_material text,
            unidade text, quantidade numeric, valor_liquido numeric)`, [JSON.stringify(saidas.slice(offset, offset + 1000))]);
      }
      await client.query(`CREATE UNIQUE INDEX ON novas_saidas (id_saida)`);
      ({ rowCount: changedOutputs } = await client.query(`INSERT INTO crti_homologacao.comercial_saidas AS atual
        SELECT * FROM novas_saidas
        ON CONFLICT (id_saida) DO UPDATE SET
          id_pedido = excluded.id_pedido, id_material = excluded.id_material, unidade = excluded.unidade,
          quantidade = excluded.quantidade, valor_liquido = excluded.valor_liquido
        WHERE atual IS DISTINCT FROM excluded`));
      ({ rowCount: removedOutputs } = await client.query(`DELETE FROM crti_homologacao.comercial_saidas s
        WHERE NOT EXISTS (SELECT 1 FROM novas_saidas n WHERE n.id_saida = s.id_saida)`));
      ({ rowCount: removedItems } = await client.query(`DELETE FROM crti_homologacao.comercial_itens
        WHERE NOT EXISTS (
          SELECT 1 FROM unnest($1::text[], $2::text[]) AS n(id_pedido,id_item)
          WHERE n.id_pedido = comercial_itens.id_pedido AND n.id_item = comercial_itens.id_item
        )`, [rows.map(row => String(row.id_ped)), rows.map(row => String(row.id_item_pedido))]));
      await client.query(
        "INSERT INTO crti_homologacao.comercial_cargas (coletado_em, sha256, itens, itens_alterados, saidas_validadas) VALUES ($1, $2, $3, $4, true)",
        [collectedAt, checksum, expected, changed]
      );
    } else {
      await client.query(
        "INSERT INTO crti_homologacao.comercial_cargas (coletado_em, sha256, itens, itens_alterados) VALUES ($1, $2, $3, $4)",
        [collectedAt, checksum, expected, changed]
      );
    }
    await client.query("COMMIT");
    console.log(JSON.stringify({
      itensInseridosOuAlterados: changed, itensRemovidos: removedItems,
      saidasInseridasOuAlteradas: changedOutputs, saidasRemovidas: removedOutputs,
    }));
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error(error.code || (error.constructor === Error ? error.message : "Exportação inválida."));
  process.exitCode = 1;
});
