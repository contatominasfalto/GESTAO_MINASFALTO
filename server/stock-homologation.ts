import { TRPCError } from "@trpc/server";
import type { EstoqueMovimentacao } from "../drizzle/schema";
import { getHomologationPool } from "./commercial-homologation";

type MovementInput = {
  dataMovimentacao: string;
  estoqueInicial: number;
  producaoSacos: number;
  saidaSacos: number;
  entradaGranelTon: number;
  saidaGranelTon: number;
  ocorrencias?: string;
};

const table = "crti_homologacao.estoque_movimentacoes";
const projection = `id, to_char(data_movimentacao, 'YYYY-MM-DD') AS "dataMovimentacao",
  estoque_inicial AS "estoqueInicial", producao_sacos AS "producaoSacos", saida_sacos AS "saidaSacos",
  entrada_granel_ton AS "entradaGranelTon", saida_granel_ton AS "saidaGranelTon", ocorrencias,
  criado_por AS "criadoPor", atualizado_por AS "atualizadoPor",
  criado_em AS "criadoEm", atualizado_em AS "atualizadoEm"`;

function checkDate(value?: string) {
  if (value === undefined) return;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value || value.startsWith("0000")) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Data de movimentação inválida." });
  }
}

export async function listHomologationStock() {
  const { rows } = await getHomologationPool().query<EstoqueMovimentacao>(
    `SELECT ${projection} FROM ${table} ORDER BY data_movimentacao, criado_em, id`
  );
  return rows;
}

export async function createHomologationStock(data: MovementInput, user: string) {
  checkDate(data.dataMovimentacao);
  const { rows: [created] } = await getHomologationPool().query<EstoqueMovimentacao>(
    `INSERT INTO ${table} (data_movimentacao, estoque_inicial, producao_sacos, saida_sacos,
       entrada_granel_ton, saida_granel_ton, ocorrencias, criado_por, atualizado_por)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING ${projection}`,
    [data.dataMovimentacao, data.estoqueInicial, data.producaoSacos, data.saidaSacos,
      data.entradaGranelTon, data.saidaGranelTon, data.ocorrencias ?? "", user.slice(0, 100)]
  );
  return created;
}

export async function updateHomologationStock(id: number, data: Partial<MovementInput>, user: string) {
  checkDate(data.dataMovimentacao);
  const { rows: [updated] } = await getHomologationPool().query<EstoqueMovimentacao>(
    `UPDATE ${table} SET data_movimentacao=coalesce($2,data_movimentacao),
       estoque_inicial=coalesce($3,estoque_inicial), producao_sacos=coalesce($4,producao_sacos),
       saida_sacos=coalesce($5,saida_sacos), entrada_granel_ton=coalesce($6,entrada_granel_ton),
       saida_granel_ton=coalesce($7,saida_granel_ton), ocorrencias=coalesce($8,ocorrencias),
       atualizado_por=$9, atualizado_em=now() WHERE id=$1 RETURNING ${projection}`,
    [id, data.dataMovimentacao, data.estoqueInicial, data.producaoSacos, data.saidaSacos,
      data.entradaGranelTon, data.saidaGranelTon, data.ocorrencias, user.slice(0, 100)]
  );
  if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "Movimentação não encontrada." });
  return updated;
}

export async function deleteHomologationStock(id: number) {
  const { rowCount } = await getHomologationPool().query(`DELETE FROM ${table} WHERE id=$1`, [id]);
  if (!rowCount) throw new TRPCError({ code: "NOT_FOUND", message: "Movimentação não encontrada." });
  return { success: true as const };
}
