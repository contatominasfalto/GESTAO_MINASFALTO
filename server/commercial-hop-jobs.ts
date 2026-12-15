import { TRPCError } from "@trpc/server";
import pg from "pg";

let pool: pg.Pool | undefined;

function getPool() {
  const connectionString = process.env.COMMERCIAL_HOP_QUEUE_URL;
  return connectionString
    ? (pool ??= new pg.Pool({ connectionString, connectionTimeoutMillis: 4000, max: 3 }))
    : undefined;
}

type JobStatus = "pendente" | "executando" | "concluida" | "falhou" | "cancelada";

type HopJob = {
  id: string;
  origem: "manual" | "agenda";
  situacao: JobStatus;
  solicitada_em: Date;
  iniciada_em: Date | null;
  concluida_em: Date | null;
  fase: "coleta" | "gravacao" | null;
  cancelando: boolean;
  pode_parar: boolean;
  relatorio: ({
    etapas?: {
      modulo: "comercial" | "financeiro" | "obras";
      tentativa: number;
      situacao: "executando" | "concluida" | "falhou" | "cancelada";
      tempoMs?: number;
      metricas: Record<string, number>;
    }[];
  } & Record<string, unknown>) | null;
};

export async function getCommercialHopStatus(offset = 0, includeHistory = true) {
  const db = getPool();
  if (!db) return { enabled: false, jobs: [] as HopJob[], hasOlder: false };
  const { rows: jobs } = await db.query<HopJob>(
    `SELECT id, origem, situacao, solicitada_em, iniciada_em, concluida_em,
            CASE WHEN $3::boolean THEN to_jsonb(atualizacao)->'relatorio' END AS relatorio,
            to_jsonb(atualizacao)->>'fase' AS fase,
            situacao = 'executando' AND to_jsonb(atualizacao)->>'cancelamento_em' IS NOT NULL AS cancelando,
            (to_jsonb(atualizacao) ? 'cancelamento_em')
              AND to_jsonb(atualizacao)->>'cancelamento_em' IS NULL
              AND (situacao = 'pendente' OR (situacao = 'executando' AND COALESCE(to_jsonb(atualizacao)->>'fase', '') = 'coleta'))
              AS pode_parar
       FROM crti_homologacao.comercial_atualizacoes AS atualizacao
      ORDER BY CASE WHEN NOT $3::boolean AND situacao IN ('pendente', 'executando') THEN 0 ELSE 1 END,
               id DESC LIMIT $2 OFFSET $1`, [offset, includeHistory ? 21 : 1, includeHistory],
  );
  return { enabled: true, jobs: jobs.slice(0, 20), hasOlder: jobs.length > 20 };
}

export async function getHopExecutionLog(id: string, offset: number) {
  const db = getPool();
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Fila do Hop indisponível." });
  const { rows } = await db.query<{
    id: string;
    criado_em: Date;
    modulo: string;
    tentativa: number;
    origem: "stdout" | "stderr" | "worker";
    mensagem: string;
  }>(
    `SELECT id, criado_em, modulo, tentativa, origem, mensagem
     FROM crti_homologacao.hop_execucao_logs WHERE execucao_id = $1
     ORDER BY id LIMIT 201 OFFSET $2`, [id, offset],
  );
  return { lines: rows.slice(0, 200), hasMore: rows.length > 200 };
}

export async function cancelCommercialHopUpdate(id: string) {
  const db = getPool();
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Fila do Hop indisponível." });
  const { rows: [result] } = await db.query<{ accepted: boolean }>(
    "SELECT crti_homologacao.cancelar_atualizacao_comercial($1::bigint) AS accepted", [id]
  );
  if (!result.accepted) {
    throw new TRPCError({ code: "CONFLICT", message: "A execução já terminou, está sendo parada ou entrou na gravação." });
  }
  return { accepted: true };
}

export async function requestCommercialHopUpdate(userId: number) {
  const db = getPool();
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Atualização pelo Hop indisponível." });
  const { rows: [job] } = await db.query<{ id: string }>(
    `INSERT INTO crti_homologacao.comercial_atualizacoes (origem, solicitante)
     VALUES ('manual', $1) ON CONFLICT DO NOTHING RETURNING id`,
    [userId]
  );
  return { queued: Boolean(job), id: job?.id };
}
