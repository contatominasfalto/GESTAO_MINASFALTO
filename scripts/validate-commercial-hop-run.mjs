import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const statuses = ["APROVADO", "CONCLUIDO", "CANCELADO", "AGUARDANDO_APROVACAO"];
const source = resolve("hop/comercial");
const env = process.env;
const base = new URL(env.CRTI_API_BASE_URL ?? "");
if (base.protocol !== "https:" && !(base.protocol === "http:" && base.hostname === "127.0.0.1")) {
  throw new Error("Use HTTPS na URL do CRTI.");
}
if (!env.CRTI_API_KEY) throw new Error("Configure CRTI_API_KEY.");
const { CRTI_API_KEY: key, ...hopEnv } = env;

const workdir = await mkdtemp(join(tmpdir(), "minasfalto-hop-"));
const project = join(workdir, "comercial");
const output = join(workdir, "export");
function run(status) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(env.HOP_RUN ?? "/opt/hop/hop-run.sh", [
      "-pl", `comercial=${project}`, "-j", "comercial", "-r", "local",
      "-f", join(project, "ColetarPedidos.hwf"), "-p", `STATUS_PEDIDO=${status}`,
      "-s", `JSON_EXPORT_DIR=${output}`, "-l", "Minimal",
    ], { env: { ...hopEnv, HOP_CONFIG_FOLDER: join(workdir, "config") }, stdio: "inherit" });
    child.once("error", reject);
    child.once("close", code => code === 0 ? resolveRun() : reject(new Error(`Coleta ${status} falhou.`)));
  });
}

try {
  await cp(source, project, { recursive: true });
  await mkdir(output);
  const connectionFile = join(project, "metadata/rest-connection/CRTI.json");
  const connection = JSON.parse(await readFile(connectionFile, "utf8"));
  connection.base_url = base.href.replace(/\/$/, "");
  connection.auth_header_value = key;
  await writeFile(connectionFile, JSON.stringify(connection), { mode: 0o600 });
  for (const status of statuses) await run(status);

  const text = await readFile(join(output, "pedidos-esperados.ndjson"), "utf8");
  const expected = new Map();
  for (const line of text.trim().split("\n")) {
    const { status, tipo, total } = JSON.parse(line);
    const key = `${status}:${tipo}`;
    if (!statuses.includes(status) || ![1, 2].includes(tipo) ||
        !Number.isSafeInteger(total) || total < 0 || expected.has(key)) {
      throw new Error("Plano de coleta de pedidos inválido.");
    }
    expected.set(key, total);
  }
  if (expected.size !== statuses.length * 2) throw new Error("Plano de coleta incompleto.");

  const file = join(output, "comercial_pedidos.ndjson");
  const exported = await readFile(file, "utf8").catch(error => {
    if (error.code === "ENOENT" && [...expected.values()].every(total => total === 0)) return "";
    throw error;
  });
  const rows = exported.trim() ? exported.trim().split("\n").map(line => JSON.parse(line)) : [];
  const groups = new Map();
  const items = new Set();
  const orderGroups = new Map();
  for (const row of rows) {
    const key = `${row.status_ped}:${row.id_tipo_pedido}`;
    const id = String(row.id_ped);
    const item = `${id}:${row.id_item_pedido}`;
    if (!expected.has(key) || ![id, row.id_item_pedido, row.id_material].every(value => /^[1-9]\d*$/.test(String(value))) ||
        !Number.isFinite(row.qtde_ped) || row.qtde_ped < 0 || !row.unidade?.trim() || items.has(item) ||
        (orderGroups.has(id) && orderGroups.get(id) !== key)) {
      throw new Error("A coleta contém item inválido, duplicado ou com situação divergente.");
    }
    items.add(item);
    orderGroups.set(id, key);
    groups.set(key, (groups.get(key) ?? new Set()).add(id));
  }
  for (const [key, total] of expected) {
    if ((groups.get(key)?.size ?? 0) !== total) throw new Error(`Total de pedidos divergente para ${key}.`);
  }
  console.log(JSON.stringify({ pedidos: orderGroups.size, itens: items.size, grupos: expected.size }));
} finally {
  await rm(workdir, { recursive: true, force: true });
}
