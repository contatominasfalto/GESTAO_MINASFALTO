import type mysql from "mysql2/promise";
import type { PoolClient } from "pg";
import { AsyncLocalStorage } from "node:async_hooks";
import { getHomologationPool } from "./commercial-homologation";

type Transaction = {
  query: LicitacaoQuery;
  beginTransaction(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  release(): void;
};

type LicitacaoQuery = <T extends mysql.RowDataPacket[] | mysql.ResultSetHeader>(
  sql: string, params?: unknown[],
) => Promise<[T, unknown]>;
const writeTransaction = new AsyncLocalStorage<PoolClient>();
export const getLicitacaoPostgresTransaction = () => writeTransaction.getStore();

export type LicitacaoPool = {
  query: LicitacaoQuery;
  getConnection(): Promise<Transaction>;
};

const camelCaseFields = [
  "criadoEm", "atualizadoEm", "criadoPor", "plataformaId", "plataformaNome",
  "plataformaLink", "horaInicioDisputa", "alertaPregao", "observacoesGerais",
  "pastaDocumentos", "qtdeSc", "valorUnit", "lanceLimite", "valorAdjudicado",
  "qtdeTn", "valorInicialContrato", "kmDistancia", "potencialCliente",
  "statusContrato", "ataVendedorId", "ataVendedorNome", "itensJson",
  "quantidadeVinculada", "saldoEntrega", "licitacaoId", "vendedorId", "vendedorNome",
  "validadeAta", "quantidadeOriginal", "limiteIndividual", "limiteColetivo",
  "quantidadeMaximaAdesoes", "alertaVencimento", "diasParaVencer", "pedidoCrti",
  "dataPedido", "statusPedido", "valorTotal", "adesaoId", "orgaoAderente",
  "dataAdesao", "dataEntrega", "clienteCrti", "dataPedidoCrti", "statusPedidoCrti",
  "quantidadePedidoCrti", "valorTotalPedidoCrti", "totalPedidos", "maiorQuantidade",
  "quantidadeTotal", "quantidadeAtendida", "totalAdesoes", "quantidadeAderida",
];
const fieldNames = new Map(camelCaseFields.map(field => [field.toLowerCase(), field]));

function postgresQuery(client: Pick<PoolClient, "query">): LicitacaoQuery {
  return async <T extends mysql.RowDataPacket[] | mysql.ResultSetHeader>(sql: string, params: unknown[] = []) => {
    // The shared queries use positional placeholders. Preserve SQL string literals.
    let index = 0;
    const statement = sql.replace(/'(?:[^']|'')*'|\?/g, token => token === "?" ? `$${++index}` : token);
    if (index !== params.length) throw new Error("Parâmetros inválidos na consulta de Licitações.");
    const result = await client.query(statement, params);
    const output = result.command === "SELECT"
      ? result.rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [fieldNames.get(key) ?? key, value])))
      : { insertId: result.rows[0]?.id, affectedRows: result.rowCount ?? 0 };
    return [output as unknown as T, result.fields];
  };
}

async function acquireLicitacaoClient() {
  const client = await getHomologationPool().connect();
  try {
    await client.query("SET search_path TO licitacoes_app, pg_catalog");
    return client;
  } catch (error) {
    client.release(true);
    throw error;
  }
}

async function releaseLicitacaoClient(client: PoolClient) {
  try {
    await client.query("RESET search_path");
    client.release();
  } catch {
    client.release(true);
  }
}

export const licitacaoPostgres: LicitacaoPool = {
  async query(sql, params) {
    const transaction = writeTransaction.getStore();
    if (transaction) return postgresQuery(transaction)(sql, params);
    const client = await acquireLicitacaoClient();
    try {
      return await postgresQuery(client)(sql, params);
    } finally {
      await releaseLicitacaoClient(client);
    }
  },
  async getConnection() {
    const client = await acquireLicitacaoClient();
    return {
      query: postgresQuery(client),
      beginTransaction: async () => { await client.query("BEGIN"); },
      commit: async () => { await client.query("COMMIT"); },
      rollback: async () => { await client.query("ROLLBACK"); },
      release: () => { void releaseLicitacaoClient(client); },
    };
  },
};

export async function withLicitacaoPostgresWrite<T>(work: () => Promise<T>) {
  const client = await acquireLicitacaoClient();
  try {
    await client.query("BEGIN");
    // Limits and duplicate checks span several statements and both delivery tables.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('licitacoes_app.write'))");
    const result = await writeTransaction.run(client, work);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await releaseLicitacaoClient(client);
  }
}
