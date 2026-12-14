import pg from "pg";

export async function beginHopWrite(env = process.env) {
  if (!env.COMMERCIAL_HOP_JOB_ID) return;
  const db = new pg.Client({ connectionString: env.COMMERCIAL_HOP_QUEUE_URL, connectionTimeoutMillis: 5000 });
  await db.connect();
  try {
    const { rowCount } = await db.query(
      `UPDATE crti_homologacao.comercial_atualizacoes SET fase = 'gravacao'
       WHERE id = $1 AND situacao = 'executando' AND fase = 'coleta' AND cancelamento_em IS NULL`,
      [env.COMMERCIAL_HOP_JOB_ID],
    );
    if (rowCount !== 1) throw new Error("Execução encerrada antes da gravação.");
  } finally {
    await db.end();
  }
}
