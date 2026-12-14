import { TRPCError } from "@trpc/server";
import pg from "pg";

let pool: pg.Pool | undefined;

function getPool() {
  const connectionString = process.env.COMMERCIAL_HOP_QUEUE_URL;
  return connectionString
    ? (pool ??= new pg.Pool({ connectionString, connectionTimeoutMillis: 4000, max: 3 }))
    : undefined;
}

type JobStatus = "pendente" | "executando" | "concluida" | "falhou";

type HopJob = {
  id: string;
  origem: "manual" | "agenda";
  situacao: JobStatus;
  solicitada_em: Date;
  iniciada_em: Date | null;
  concluida_em: Date | null;
  relatorio: Record<string, number> | null;
};

export async function getCommercialHopStatus() {
  const db = getPool();
  if (!db) return { enabled: false, jobs: [] as HopJob[] };
  const { rows: jobs } = await db.query<HopJob>(
    `SELECT id, origem, situacao, solicitada_em, iniciada_em, concluida_em,
            to_jsonb(atualizacao)->'relatorio' AS relatorio
       FROM crti_homologacao.comercial_atualizacoes AS atualizacao
      ORDER BY id DESC LIMIT 20`
  );
  return { enabled: true, jobs };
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
