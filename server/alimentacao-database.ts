import type mysql from "mysql2/promise";
import type pg from "pg";
import { getHomologationPool, isCommercialHomologation } from "./commercial-homologation";
import { getMysqlPool } from "./db";

function postgresSql(sql: string) {
  let index = 0;
  return sql
    .replace(/\balimentacao_(funcionarios|fornecedores|lancamentos|lancamento_itens|custos_extras)\b/g, "crti_homologacao.$&")
    .replace(/DATE_FORMAT\(([\w.]+),'%Y-%m(-%d)?'\)/g, (_full, field, day) =>
      `to_char(${field}, 'YYYY-MM${day ? "-DD" : ""}')`)
    .replace(/\?/g, () => `$${++index}`);
}

function postgresAlimentacaoQueries(db: Pick<pg.PoolClient, "query">) {
  async function query(sql: string, values: unknown[] = []): Promise<[mysql.RowDataPacket[]]> {
    const result = await db.query(postgresSql(sql), values);
    return [result.rows];
  }
  async function execute(sql: string, values: unknown[] = []): Promise<[{ affectedRows: number; insertId: number }]> {
    const text = postgresSql(sql);
    const returnsId = /^INSERT INTO crti_homologacao\.alimentacao_lancamentos\b/i.test(text);
    const result = await db.query(returnsId ? `${text} RETURNING id` : text, values);
    return [{ affectedRows: result.rowCount ?? 0, insertId: result.rows[0]?.id ?? 0 }];
  }
  return { query, execute };
}

type Queries = {
  query(sql: string, values?: any[]): Promise<[mysql.RowDataPacket[], ...unknown[]]>;
  execute(sql: string, values?: any[]): Promise<[{ affectedRows: number; insertId: number }, ...unknown[]]>;
};
type Connection = Queries & {
  beginTransaction(): Promise<unknown>;
  commit(): Promise<unknown>;
  rollback(): Promise<unknown>;
  release(): void;
  lockLaunchToken?(token: string): Promise<unknown>;
};

export async function getAlimentacaoPool(): Promise<Queries & { getConnection(): Promise<Connection> }> {
  if (!isCommercialHomologation()) {
    const pool = await getMysqlPool();
    const queries = (db: mysql.Pool | mysql.PoolConnection): Queries => ({
      query: (sql, values) => db.query<mysql.RowDataPacket[]>(sql, values),
      execute: (sql, values) => db.execute<mysql.ResultSetHeader>(sql, values),
    });
    return {
      ...queries(pool),
      async getConnection() {
        const client = await pool.getConnection();
        return {
          ...queries(client),
          beginTransaction: () => client.beginTransaction(),
          commit: () => client.commit(),
          rollback: () => client.rollback(),
          release: () => client.release(),
        };
      },
    };
  }
  const pool = getHomologationPool();
  return {
    ...postgresAlimentacaoQueries(pool),
    async getConnection() {
      const client = await pool.connect();
      return {
        ...postgresAlimentacaoQueries(client),
        beginTransaction: () => client.query("BEGIN"),
        commit: () => client.query("COMMIT"),
        rollback: () => client.query("ROLLBACK"),
        release: () => client.release(),
        lockLaunchToken: (token: string) =>
          client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`alimentacao:${token}`]),
      };
    },
  };
}
