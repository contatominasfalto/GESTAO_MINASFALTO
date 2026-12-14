import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import pg from "pg";
import { inspectFinance, readExport } from "./audit-hop-exports.mjs";
import { beginHopWrite } from "./hop-queue-write.mjs";

async function main() {
  const { values } = parseArgs({
    options: {
      file: { type: "string" },
      "expected-count": { type: "string" },
      "collected-at": { type: "string" },
      apply: { type: "boolean" },
    },
  });
  if (!values.file) throw new Error("Informe --file com a exportação financeira.");
  const expected = Number(values["expected-count"]);
  if (!Number.isSafeInteger(expected) || expected < 1 || expected > 2147483647) {
    throw new Error("Informe em --expected-count o total positivo registrado pelo coletor.");
  }
  const { content, rows } = await readExport(values.file);
  const result = inspectFinance(rows);
  if (result.rows !== expected || result.invalid || result.duplicates) {
    throw new Error(`Exportação rejeitada. Esperado: ${expected}. Resultado: ${JSON.stringify(result)}`);
  }
  console.log(JSON.stringify(result));
  if (!values.apply) return;

  const timestamp = values["collected-at"] || "";
  const collectedAt = new Date(timestamp);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(timestamp) ||
      !Number.isFinite(collectedAt.getTime()) ||
      collectedAt.toISOString().replace(".000Z", "Z") !== timestamp.replace(".000Z", "Z") ||
      collectedAt.getTime() > Date.now()) {
    throw new Error("Informe em --collected-at o horário UTC real da coleta, em ISO 8601.");
  }
  const connectionString = process.env.HOP_HOMOLOG_POSTGRES_URL;
  if (!connectionString) throw new Error("Configure HOP_HOMOLOG_POSTGRES_URL.");

  const checksum = createHash("sha256").update(content).digest("hex");
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10000 });
  await client.connect();
  try {
    const { rows: [target] } = await client.query("SELECT current_database() AS db");
    if (target.db !== "minasfalto_homolog") {
      throw new Error("O importador financeiro só grava em minasfalto_homolog.");
    }
    await beginHopWrite();
    await client.query("BEGIN");
    await client.query("LOCK TABLE crti_homologacao.financeiro_cargas IN SHARE ROW EXCLUSIVE MODE");
    const { rows: [latest] } = await client.query(
      "SELECT coletado_em, sha256 FROM crti_homologacao.financeiro_cargas ORDER BY coletado_em DESC LIMIT 1"
    );
    if (latest && latest.coletado_em.getTime() >= collectedAt.getTime()) {
      if (latest.coletado_em.getTime() === collectedAt.getTime() && latest.sha256 === checksum) {
        await client.query("COMMIT");
        console.log("Carga já registrada.");
        return;
      }
      throw new Error("A coleta é anterior à última carga ou diverge no mesmo horário.");
    }
    await client.query(
      "INSERT INTO crti_homologacao.financeiro_cargas (coletado_em, sha256, registros) VALUES ($1, $2, $3)",
      [collectedAt, checksum, expected]
    );
    let changed = 0;
    for (let offset = 0; offset < rows.length; offset += 1000) {
      const { rowCount } = await client.query(
        `INSERT INTO crti_homologacao.financeiro AS atual (id_origem, dados, coletado_em)
         SELECT item ->> 'id_origem', item, $2 FROM jsonb_array_elements($1::jsonb) AS item
         ON CONFLICT (id_origem) DO UPDATE SET dados = EXCLUDED.dados, coletado_em = EXCLUDED.coletado_em
         WHERE atual.dados IS DISTINCT FROM EXCLUDED.dados`,
        [JSON.stringify(rows.slice(offset, offset + 1000)), collectedAt]
      );
      changed += rowCount;
    }
    await client.query("COMMIT");
    console.log(JSON.stringify({ registrosValidados: expected, titulosInseridosOuAlterados: changed }));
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
