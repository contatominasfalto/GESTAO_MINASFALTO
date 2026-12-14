import { TRPCError } from "@trpc/server";
import { getHomologationPool } from "./commercial-homologation";

type Activity = {
  id: number;
  descricao: string;
  criadoPor: string | null;
  criadoEm: Date;
};

const table = "crti_homologacao.comercial_atividades";

export async function listCommercialActivities() {
  const { rows } = await getHomologationPool().query<Activity>(
    `SELECT id, descricao, criado_por AS "criadoPor", criado_em AS "criadoEm"
       FROM ${table} ORDER BY criado_em DESC, id DESC`
  );
  return rows;
}

export async function createCommercialActivity(data: { descricao: string; criadoPor: string }) {
  const { rows: [activity] } = await getHomologationPool().query<{ id: number }>(
    `INSERT INTO ${table} (descricao, criado_por) VALUES ($1, $2) RETURNING id`,
    [data.descricao, data.criadoPor]
  );
  return activity;
}

export async function updateCommercialActivity(data: { id: number; descricao: string }) {
  const { rowCount } = await getHomologationPool().query(
    `UPDATE ${table} SET descricao = $2, atualizado_em = now() WHERE id = $1`,
    [data.id, data.descricao]
  );
  if (!rowCount) throw new TRPCError({ code: "NOT_FOUND", message: "Atividade não encontrada." });
  return { affectedRows: rowCount };
}

export async function deleteCommercialActivity(id: number) {
  const { rowCount } = await getHomologationPool().query(`DELETE FROM ${table} WHERE id = $1`, [id]);
  if (!rowCount) throw new TRPCError({ code: "NOT_FOUND", message: "Atividade não encontrada." });
  return { affectedRows: rowCount };
}
