import mysql from "mysql2/promise";
import pg from "pg";
import { parseArgs } from "node:util";
import type { ProfilePermission, User, UserPermission } from "../drizzle/schema";
import { hashPassword } from "../server/password-security";
import { isLegacyEnvironmentUser } from "../server/local-login-users";

async function main() {
  const { values } = parseArgs({ options: {
    username: { type: "string", multiple: true },
    apply: { type: "boolean" },
  } });
  const usernames = [...new Set(values.username?.map(value => value.trim().toLowerCase()))];
  const sourceUrl = process.env.HOMOLOG_SOURCE_MYSQL_URL;
  const destinationUrl = process.env.HOMOLOG_TARGET_POSTGRES_URL;
  if (!sourceUrl || !usernames.length || usernames.some(username => !username)) {
    throw new Error("Defina HOMOLOG_SOURCE_MYSQL_URL e informe cada conta autorizada com --username.");
  }
  const legacyPassword = process.env.HOMOLOG_LEGACY_PASSWORD;
  if (legacyPassword && usernames.length !== 1) {
    throw new Error("Para fornecer a senha vigente de um usuário legado, selecione uma conta por execução.");
  }

  const source = await mysql.createConnection(sourceUrl);
  const placeholders = (count: number) => Array(count).fill("?").join(",");
  const { users, explicit, profiles } = await (async () => {
    try {
      await source.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
      const [users] = await source.execute<(User & mysql.RowDataPacket)[]>(
        `SELECT id, openId, name, email, loginMethod, role, profile, username, passwordHash,
           status, isProtected, updatedByUserId, archivedAt, createdAt, updatedAt, lastSignedIn
         FROM users WHERE lower(username) IN (${placeholders(usernames.length)})`,
        usernames
      );
      if (users.length !== usernames.length || users.some(user => !["local", "managed"].includes(user.loginMethod ?? ""))) {
        throw new Error("Uma conta selecionada não existe ou não usa login local.");
      }
      const [explicit] = await source.execute<(UserPermission & mysql.RowDataPacket)[]>(
        `SELECT userId, resourceKey, actionKey, effect FROM user_permissions
         WHERE userId IN (${placeholders(users.length)}) AND resourceKey IN ('inicio', 'comercial')`,
        users.map(user => user.id)
      );
      const profilesKeys = [...new Set(users.map(user => user.profile || "comercial"))];
      const [profiles] = await source.execute<(ProfilePermission & mysql.RowDataPacket)[]>(
        `SELECT profileKey, resourceKey, actionKey, effect FROM profile_permissions
         WHERE profileKey IN (${placeholders(profilesKeys.length)}) AND resourceKey IN ('inicio', 'comercial')`,
        profilesKeys
      );
      await source.commit();
      return { users, explicit, profiles };
    } finally {
      await source.end();
    }
  })();

  const missing = users.filter(user => user.status === "active" &&
    (isLegacyEnvironmentUser(user) ? !legacyPassword : !user.passwordHash));
  console.log(JSON.stringify({ contas: users.length, permissoes: explicit.length, regrasDePerfil: profiles.length, contasSemCredencial: missing.length }));
  if (!values.apply) return;
  if (missing.length) throw new Error("Há contas ativas sem credencial utilizável na homologação.");
  if (!destinationUrl || new URL(destinationUrl).pathname !== "/minasfalto_homolog") {
    throw new Error("Defina HOMOLOG_TARGET_POSTGRES_URL para o banco minasfalto_homolog.");
  }
  const destination = new pg.Client({ connectionString: destinationUrl, connectionTimeoutMillis: 5000 });
  await destination.connect();
  try {
    await destination.query("BEGIN");
    await destination.query("LOCK TABLE crti_homologacao.comercial_usuarios IN SHARE ROW EXCLUSIVE MODE");
    for (const user of users) {
      const username = user.username!.trim().toLowerCase();
      const passwordHash = legacyPassword && isLegacyEnvironmentUser(user)
        ? await hashPassword(legacyPassword) : user.passwordHash;
      await destination.query(
        `INSERT INTO crti_homologacao.comercial_usuarios (id, username, open_id, dados)
         VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO UPDATE
         SET username=EXCLUDED.username, open_id=EXCLUDED.open_id, dados=EXCLUDED.dados`,
        [user.id, username, user.openId, { ...user, username, isProtected: Boolean(user.isProtected), passwordHash }]
      );
      await destination.query("DELETE FROM crti_homologacao.comercial_permissoes_usuarios WHERE usuario_id = $1", [user.id]);
    }
    for (const profile of new Set(users.map(user => user.profile || "comercial"))) {
      await destination.query("DELETE FROM crti_homologacao.comercial_permissoes_perfis WHERE perfil = $1", [profile]);
    }
    for (const permission of explicit) {
      await destination.query("INSERT INTO crti_homologacao.comercial_permissoes_usuarios VALUES ($1,$2,$3,$4)",
        [permission.userId, permission.resourceKey, permission.actionKey, permission.effect]);
    }
    for (const permission of profiles) {
      await destination.query("INSERT INTO crti_homologacao.comercial_permissoes_perfis VALUES ($1,$2,$3,$4)",
        [permission.profileKey, permission.resourceKey, permission.actionKey, permission.effect]);
    }
    await destination.query("COMMIT");
  } catch (error) {
    await destination.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await destination.end();
  }
}

main().catch(error => {
  console.error(error.code || (error.constructor === Error ? error.message : "Falha na transferência das contas."));
  process.exitCode = 1;
});
