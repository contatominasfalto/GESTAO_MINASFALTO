import { createHash } from "node:crypto";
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
    apply: { type: "boolean" },
  } });
  const expected = Number(values["expected-count"]);
  if (!values.file || !Number.isSafeInteger(expected) || expected < 1 || expected > 2147483647) {
    throw new Error("Informe --file e --expected-count com o total de itens da coleta.");
  }
  const { rows, content } = await readExport(values.file);
  console.log(JSON.stringify(validate(rows, expected)));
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
  const checksum = createHash("sha256").update(content).digest("hex");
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
    await client.query(
      "INSERT INTO crti_homologacao.comercial_cargas (coletado_em, sha256, itens, itens_alterados) VALUES ($1, $2, $3, $4)",
      [collectedAt, checksum, expected, changed]
    );
    await client.query("COMMIT");
    console.log(JSON.stringify({ itensInseridosOuAlterados: changed }));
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
