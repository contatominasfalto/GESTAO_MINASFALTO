import { spawn } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { apply: { type: "boolean" } } });
const { CRTI_API_KEY, ...env } = process.env;
const base = new URL(env.CRTI_API_BASE_URL ?? "");
if (base.protocol !== "https:" && !(base.protocol === "http:" && base.hostname === "127.0.0.1")) {
  throw new Error("Use HTTPS na URL do CRTI.");
}
if (!CRTI_API_KEY) throw new Error("Configure CRTI_API_KEY.");
if (values.apply && !env.HOP_HOMOLOG_POSTGRES_URL) throw new Error("Configure HOP_HOMOLOG_POSTGRES_URL.");

function execute(command, args, childEnv) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { env: childEnv, stdio: "inherit", windowsHide: true });
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === 0) resolveRun();
      else reject(new Error(`A carga financeira parou (${signal ?? code}). Consulte o log acima.`));
    });
  });
}

const workdir = await mkdtemp(join(tmpdir(), "minasfalto-financeiro-"));
const project = join(workdir, "financeiro");
const output = join(workdir, "export");
try {
  await cp(resolve("hop/financeiro"), project, { recursive: true });
  await cp(resolve("hop/comercial/metadata"), join(project, "metadata"), { recursive: true });
  await copyFile(resolve("hop/comercial/project-config.json"), join(project, "project-config.json"));
  await mkdir(output);

  const connectionFile = join(project, "metadata/rest-connection/CRTI.json");
  const connection = JSON.parse(await readFile(connectionFile, "utf8"));
  connection.base_url = base.href.replace(/\/$/, "");
  connection.auth_header_value = CRTI_API_KEY;
  await writeFile(connectionFile, JSON.stringify(connection));

  // The collector only needs its own configuration. Database credentials stay in the importer.
  const { HOP_HOMOLOG_POSTGRES_URL, COMMERCIAL_HOP_QUEUE_URL, ...collectorEnv } = env;
  const collectedAt = new Date().toISOString();
  await execute(env.HOP_RUN ?? "/opt/hop/hop-run.sh", [
    "-pl", `financeiro=${project}`, "-j", "financeiro", "-r", "local",
    "-f", join(project, "ControleCargaFinanceiro.hwf"),
    "-s", `JSON_EXPORT_DIR=${output}`, "-l", "Basic",
  ], { ...collectorEnv, HOP_CONFIG_FOLDER: join(workdir, "config") });

  const expected = (await readFile(join(output, "despesas.total"), "utf8")).trim();
  const rows = (await readFile(join(output, "despesas.ndjson"), "utf8")).trim().split(/\r?\n/).map(line => JSON.parse(line));
  const file = join(output, "despesas.json");
  await writeFile(file, JSON.stringify(rows));
  await execute(process.execPath, [
    "scripts/import-hop-finance.mjs", "--file", file, "--expected-count", expected,
    ...(values.apply ? ["--collected-at", collectedAt, "--apply"] : []),
  ], env);
} finally {
  await rm(workdir, { recursive: true, force: true });
}
