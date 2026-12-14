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

async function runHop(db, id, report) {
  const useProcessGroup = process.platform !== "win32";
  const child = spawn(COMMERCIAL_HOP_EXECUTABLE, args, {
    stdio: ["ignore", "pipe", "inherit"], windowsHide: true, detached: useProcessGroup,
    env: { ...process.env, COMMERCIAL_HOP_JOB_ID: id },
  });
  const closed = new Promise(resolve => {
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
    child.once("error", error => {
      console.error("Falha ao iniciar a atualização comercial.", error.code || error.name);
      resolve(false);
    });
    child.once("close", code => resolve(code === 0));
  });
  const terminate = (signal) => {
    if (!child.pid) return;
    if (!useProcessGroup) {
      child.kill(signal);
      return;
    }
    try {
      process.kill(-child.pid, signal);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  };
  const polling = new AbortController();
  const monitor = async () => {
    while (!polling.signal.aborted) {
      await delay(2000, undefined, { signal: polling.signal });
      const { rows: [job] } = await db.query(
        `SELECT cancelamento_em FROM ${table} WHERE id = $1 AND fase = 'coleta'`, [id]
      );
      if (!polling.signal.aborted && job?.cancelamento_em) {
        terminate("SIGTERM");
        // Also stop any descendants that did not exit with the main process.
        await delay(2000);
        terminate("SIGKILL");
        return;
      }
    }
  };
  const watched = monitor().catch(error => {
    if (error.name !== "AbortError") console.error("Falha ao verificar pedido de parada.", error.code || error.name);
  });
  try {
    return await closed;
  } finally {
    polling.abort();
    await watched;
  }
}

async function work(db) {
  await db.query(`SELECT relatorio, fase, cancelamento_em FROM ${table} LIMIT 0`);
  const { rows: [lock] } = await db.query("SELECT pg_try_advisory_lock($1) AS held", [lockKey]);
  if (!lock.held) return;
  try {
    await db.query(`UPDATE ${table}
      SET situacao = CASE WHEN cancelamento_em IS NULL THEN 'falhou' ELSE 'cancelada' END, concluida_em = now()
      WHERE situacao = 'executando'`);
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
        `UPDATE ${table} SET situacao = 'executando', iniciada_em = now(), fase = 'coleta'
         WHERE id = (SELECT id FROM ${table} WHERE situacao = 'pendente' ORDER BY id LIMIT 1)
           AND situacao = 'pendente'
         RETURNING id`
      );
      if (!job) {
        await delay(10000);
        continue;
      }
      let succeeded = false;
      const report = {};
      try {
        succeeded = await runHop(db, job.id, report);
      } catch (error) {
        console.error("Falha ao iniciar a atualização comercial.", error.code || error.name);
      }
      await db.query(
        `UPDATE ${table}
         SET situacao = CASE WHEN cancelamento_em IS NULL THEN $2 ELSE 'cancelada' END,
             concluida_em = now(), relatorio = $3 WHERE id = $1`,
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
