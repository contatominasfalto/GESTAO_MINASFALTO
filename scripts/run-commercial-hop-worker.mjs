import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { createHopExecutionLog } from "./hop-execution-log.mjs";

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
  "registrosValidados", "titulosInseridosOuAlterados", "obrasAlteradas", "obrasInativadas", "itensSemQuantidade",
  "custosObrasAlterados",
];

const stages = [
  { id: "comercial", args },
  { id: "financeiro", args: ["scripts/run-finance-hop.mjs", "--apply"] },
  { id: "obras", args: ["scripts/validate-commercial-hop-run.mjs", "--obras", "--apply"] },
];

async function runHop(db, id, stage, report, log) {
  const useProcessGroup = process.platform !== "win32";
  const child = spawn(COMMERCIAL_HOP_EXECUTABLE, stage.args, {
    stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: useProcessGroup,
    env: { ...process.env, COMMERCIAL_HOP_JOB_ID: id },
  });
  const closed = new Promise(resolve => {
    createInterface({ input: child.stderr }).on("line", line => log.append("stderr", line));
    createInterface({ input: child.stdout }).on("line", line => {
      log.append("stdout", line);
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
      log.append("worker", `Falha ao iniciar etapa do Hop: ${error.code || error.name}.`);
      resolve(false);
    });
    child.once("close", (code, signal) => {
      log.append("worker", `Processo encerrado: ${signal || `código ${code}`}.`);
      resolve(code === 0);
    });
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
      await log.flush().catch(error => console.error("Falha ao persistir o log do Hop.", error.code || error.name));
      const { rows: [job] } = await db.query(
        `SELECT fase, cancelamento_em FROM ${table} WHERE id = $1`, [id]
      );
      if (!polling.signal.aborted && job?.fase === "coleta" && (job.cancelamento_em || stopping)) {
        terminate("SIGTERM");
        // Also stop any descendants that did not exit with the main process.
        await delay(2000);
        terminate("SIGKILL");
        return;
      }
    }
  };
  const watched = monitor().catch(error => {
    if (error.name !== "AbortError") log.append("worker", `Falha ao verificar pedido de parada: ${error.code || error.name}.`);
  });
  try {
    return await closed;
  } finally {
    polling.abort();
    await watched;
  }
}

async function runStages(db, id) {
  const report = { etapas: [] };
  let allSucceeded = true;
  for (const stage of stages) {
    let succeeded = false;
    for (let number = 1; number <= 2; number++) {
      if (stopping) return { report, succeeded: false };
      const attempt = { modulo: stage.id, tentativa: number, situacao: "executando", metricas: {} };
      report.etapas.push(attempt);
      const start = await db.query(
        `UPDATE ${table} SET fase = 'coleta', relatorio = $2
         WHERE id = $1 AND situacao = 'executando' AND cancelamento_em IS NULL`,
        [id, report],
      );
      if (start.rowCount !== 1) {
        report.etapas.pop();
        return { report, succeeded: false };
      }
      const startedAt = performance.now();
      const log = createHopExecutionLog(db, id, stage.id, number);
      log.append("worker", `UPDATE HOP #${id}: ${stage.id}, tentativa ${number} de 2.`);
      await log.flush();
      try {
        succeeded = await runHop(db, id, stage, attempt.metricas, log);
      } catch (error) {
        log.append("worker", `Falha na etapa do Hop: ${error.code || error.name}.`);
      }
      const { rows: [job] } = await db.query(
        `SELECT cancelamento_em FROM ${table} WHERE id = $1`, [id],
      );
      attempt.situacao = job?.cancelamento_em ? "cancelada" : succeeded ? "concluida" : "falhou";
      attempt.tempoMs = Math.round(performance.now() - startedAt);
      log.append("worker", `Tentativa ${attempt.situacao} em ${attempt.tempoMs} ms.`);
      if (!succeeded && !job?.cancelamento_em && !stopping && number === 1) {
        log.append("worker", "Nova tentativa em 30 segundos.");
      }
      await log.flush();
      await db.query(
        `UPDATE ${table} SET fase = 'coleta', relatorio = $2 WHERE id = $1`, [id, report],
      );
      if (job?.cancelamento_em || stopping) return { report, succeeded: false };
      if (succeeded) break;
      if (number === 1) await delay(30000);
    }
    allSucceeded &&= succeeded;
  }
  return { report, succeeded: allSucceeded };
}

async function work(db) {
  await db.query(`SELECT relatorio, fase, cancelamento_em FROM ${table} LIMIT 0`);
  await db.query("SELECT id FROM crti_homologacao.hop_execucao_logs LIMIT 0");
  const { rows: [lock] } = await db.query("SELECT pg_try_advisory_lock($1) AS held", [lockKey]);
  if (!lock.held) return;
  try {
    await db.query(`
      WITH encerradas AS (
        UPDATE ${table}
        SET situacao = CASE WHEN cancelamento_em IS NULL THEN 'falhou' ELSE 'cancelada' END, concluida_em = now()
        WHERE situacao = 'executando' RETURNING id
      )
      INSERT INTO crti_homologacao.hop_execucao_logs
        (execucao_id, criado_em, modulo, tentativa, origem, mensagem)
      SELECT encerradas.id, now(), ultimo.modulo, ultimo.tentativa, 'worker',
        'O worker encontrou a execução interrompida ao recuperar a fila.'
      FROM encerradas JOIN LATERAL (
        SELECT modulo, tentativa FROM crti_homologacao.hop_execucao_logs
        WHERE execucao_id = encerradas.id ORDER BY id DESC LIMIT 1
      ) ultimo ON true
    `);
    await db.query(`UPDATE ${table}
      SET situacao = 'cancelada', concluida_em = now()
      WHERE situacao = 'pendente' AND origem = 'agenda'
        AND (horario_programado AT TIME ZONE 'America/Sao_Paulo')::time <> time '23:59'`);
    while (!stopping) {
      await db.query(
        `INSERT INTO ${table} (origem, horario_programado)
         SELECT 'agenda', horario FROM (
           SELECT ((now() AT TIME ZONE 'America/Sao_Paulo')::date + dia + time '23:59')
             AT TIME ZONE 'America/Sao_Paulo' AS horario
           FROM (VALUES (0), (-1)) AS datas(dia)
         ) AS agenda WHERE horario <= now() AND horario > now() - interval '1 hour'
         ORDER BY horario DESC LIMIT 1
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
      const { report, succeeded } = await runStages(db, job.id);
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
