import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";

const { COMMERCIAL_HOP_QUEUE_URL, COMMERCIAL_HOP_EXECUTABLE, COMMERCIAL_HOP_ARGS = "[]" } = process.env;
const args = JSON.parse(COMMERCIAL_HOP_ARGS);
if (!COMMERCIAL_HOP_QUEUE_URL || !COMMERCIAL_HOP_EXECUTABLE ||
    !Array.isArray(args) || args.some(arg => typeof arg !== "string")) {
  throw new Error("Configure a conexão da fila, o executável e os argumentos do Hop.");
}

const table = "crti_homologacao.comercial_atualizacoes";
const lockKey = 63120741;
let stopping = false;
process.once("SIGINT", () => { stopping = true; });
process.once("SIGTERM", () => { stopping = true; });

const reportFields = [
  "pedidos", "itens", "saidas", "quantidadesAConferir",
  "itensInseridosOuAlterados", "itensRemovidos", "saidasInseridasOuAlteradas", "saidasRemovidas",
  "tempoPedidosMs", "tempoSaidasMs", "tempoGravacaoMs",
];

function runHop(report) {
  return new Promise((resolve, reject) => {
    const child = spawn(COMMERCIAL_HOP_EXECUTABLE, args, { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
    createInterface({ input: child.stdout }).on("line", line => {
      console.log(line);
      if (!line.startsWith("{")) return;
      try {
        const result = JSON.parse(line);
        for (const field of reportFields) {
          if (Number.isSafeInteger(result[field]) && result[field] >= 0) report[field] = result[field];
        }
      } catch {
        // Hop also emits diagnostics that can resemble JSON.
      }
    });
    child.once("error", reject);
    child.once("close", code => resolve(code === 0));
  });
}

async function work(db) {
  await db.query(`SELECT relatorio FROM ${table} LIMIT 0`);
  const { rows: [lock] } = await db.query("SELECT pg_try_advisory_lock($1) AS held", [lockKey]);
  if (!lock.held) return;
  try {
    await db.query(`UPDATE ${table} SET situacao = 'falhou', concluida_em = now() WHERE situacao = 'executando'`);
    while (!stopping) {
      await db.query(
        `INSERT INTO ${table} (origem, horario_programado)
         SELECT 'agenda', horario FROM (
           SELECT ((now() AT TIME ZONE 'America/Sao_Paulo')::date + dia + hora)
             AT TIME ZONE 'America/Sao_Paulo' AS horario
           FROM (VALUES (0), (-1)) AS datas(dia)
           CROSS JOIN (VALUES (time '12:00'), (time '15:00'), (time '23:59')) AS horarios(hora)
         ) AS agenda WHERE horario <= now() ORDER BY horario DESC LIMIT 1
         ON CONFLICT DO NOTHING`
      );
      const { rows: [job] } = await db.query(
        `UPDATE ${table} SET situacao = 'executando', iniciada_em = now()
         WHERE id = (SELECT id FROM ${table} WHERE situacao = 'pendente' ORDER BY id LIMIT 1)
         RETURNING id`
      );
      if (!job) {
        await delay(10000);
        continue;
      }
      let succeeded = false;
      const report = {};
      try {
        succeeded = await runHop(report);
      } catch (error) {
        console.error("Falha ao iniciar a atualização comercial.", error.code || error.name);
      }
      await db.query(
        `UPDATE ${table} SET situacao = $2, concluida_em = now(), relatorio = $3 WHERE id = $1`,
        [job.id, succeeded ? "concluida" : "falhou", report]
      );
    }
  } finally {
    await db.query("SELECT pg_advisory_unlock($1)", [lockKey]).catch(() => {});
  }
}

while (!stopping) {
  const db = new pg.Client({ connectionString: COMMERCIAL_HOP_QUEUE_URL, connectionTimeoutMillis: 5000 });
  db.on("error", error => console.error("Conexão da fila interrompida.", error.code || error.name));
  try {
    await db.connect();
    await work(db);
  } catch (error) {
    console.error("Fila de atualização comercial indisponível.", error.code || error.name);
  } finally {
    await db.end().catch(() => {});
  }
  if (!stopping) await delay(10000);
}
