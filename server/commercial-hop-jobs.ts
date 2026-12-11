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

export async function getCommercialHopStatus() {
  const db = getPool();
  if (!db) return { enabled: false, latest: null };
  const { rows: [latest] } = await db.query<{ id: string; situacao: JobStatus; concluida_em: Date | null }>(
    `SELECT id, situacao, concluida_em FROM crti_homologacao.comercial_atualizacoes ORDER BY id DESC LIMIT 1`
  );
  return { enabled: true, latest: latest ?? null };
}

export async function requestCommercialHopUpdate(userId: number) {
  const db = getPool();
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Atualização pelo Hop indisponível." });
  const { rowCount } = await db.query(
    `INSERT INTO crti_homologacao.comercial_atualizacoes (origem, solicitante)
     VALUES ('manual', $1) ON CONFLICT DO NOTHING`,
    [userId]
  );
  return { queued: rowCount === 1 };
}
