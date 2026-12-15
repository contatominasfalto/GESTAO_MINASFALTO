import { readFile } from "node:fs/promises";
import { Client, escapeIdentifier } from "pg";

const connectionString = process.env.LICITACOES_MIGRATION_DATABASE_URL;
const appRole = process.env.LICITACOES_APP_DB_ROLE ?? "minasfalto_comercial_app";
const apply = process.argv.includes("--apply");
if (!connectionString) throw new Error("Configure LICITACOES_MIGRATION_DATABASE_URL com a conexão administrativa.");

const schema = "licitacoes_app";
const ddl = await readFile(new URL("../drizzle/postgres/licitacoes.sql", import.meta.url), "utf8");
const client = new Client({ connectionString, connectionTimeoutMillis: 10000 });
await client.connect();
try {
  const { rows: [target] } = await client.query(
    "SELECT current_database() AS banco, EXISTS(SELECT 1 FROM pg_roles WHERE rolname=$1) AS papel",
    [appRole],
  );
  if (!target.papel) throw new Error("O papel da aplicação não existe no banco de destino.");
  await client.query("BEGIN");
  try {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('licitacoes_app.migrate'))");
    await client.query(ddl);
    const role = escapeIdentifier(appRole);
    await client.query(`GRANT USAGE ON SCHEMA ${schema} TO ${role}`);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${schema} TO ${role}`);
    await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${schema} TO ${role}`);
    const { rows: [verified] } = await client.query(
      `SELECT count(*)::int AS tabelas,
              bool_and(has_table_privilege($1, c.oid, 'SELECT')
                   AND has_table_privilege($1, c.oid, 'INSERT')
                   AND has_table_privilege($1, c.oid, 'UPDATE')
                   AND has_table_privilege($1, c.oid, 'DELETE')) AS acesso
       FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname=$2 AND c.relkind='r'`,
      [appRole, schema],
    );
    if (verified.tabelas !== 9 || !verified.acesso) throw new Error("Falha ao verificar as tabelas e os acessos de Licitações.");
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    console.log(JSON.stringify({ banco: target.banco, schema, tabelas: verified.tabelas, modo: apply ? "aplicado" : "dry-run" }));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
} finally {
  await client.end();
}
