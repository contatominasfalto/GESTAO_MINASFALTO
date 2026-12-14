import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const statuses = ["APROVADO", "CONCLUIDO", "CANCELADO", "AGUARDANDO_APROVACAO"];
const source = resolve("hop/comercial");
const env = process.env;
const base = new URL(env.CRTI_API_BASE_URL ?? "");
if (base.protocol !== "https:" && !(base.protocol === "http:" && base.hostname === "127.0.0.1")) {
  throw new Error("Use HTTPS na URL do CRTI.");
}
if (!env.CRTI_API_KEY) throw new Error("Configure CRTI_API_KEY.");
const { CRTI_API_KEY: key, ...hopEnv } = env;
const apply = process.argv.includes("--apply");
const saidasInicio = env.CRTI_SAIDAS_DATA_INICIO;
const quantityField = env.CRTI_SAIDA_SC_QUANTIDADE_CAMPO;
const valueField = env.CRTI_SAIDA_VALOR_LIQUIDO_CAMPO;
const quantityFromPrice = !quantityField;
const includeSaidas = Boolean(saidasInicio || quantityField || valueField || apply);
const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date());
function isCollectionDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value && value <= today;
}
if (includeSaidas && ((saidasInicio !== undefined && !isCollectionDate(saidasInicio)) ||
    ![quantityField ?? "valorTotal", valueField].every(field => /^[A-Za-z][A-Za-z0-9_]*$/.test(field ?? "")))) {
  throw new Error("Confira a data inicial e o campo CRTI de valor líquido.");
}
if (apply && !env.HOP_HOMOLOG_POSTGRES_URL) throw new Error("Configure HOP_HOMOLOG_POSTGRES_URL.");

const workdir = await mkdtemp(join(tmpdir(), "minasfalto-hop-"));
const project = join(workdir, "comercial");
const output = join(workdir, "export");
function execute(command, args) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { env: { ...hopEnv, HOP_CONFIG_FOLDER: join(workdir, "config") }, stdio: "inherit" });
    child.once("error", reject);
    child.once("close", code => code === 0 ? resolveRun() : reject(new Error("A execução comercial falhou.")));
  });
}

function run(file, params, variables = []) {
  return execute(env.HOP_RUN ?? "/opt/hop/hop-run.sh", [
    "-pl", `comercial=${project}`, "-j", "comercial", "-r", "local",
    "-f", join(project, file), "-p", params.join(","),
    "-s", [`JSON_EXPORT_DIR=${output}`, ...variables].join(","), "-l", "Minimal",
  ]);
}

async function fetchSaidasPage(page, limit, dataInicio) {
  const url = new URL("/api/v1/bi/vendas/saida_material/analitico", base);
  url.search = new URLSearchParams({
    page: String(page), limit: String(limit), data_inicio: dataInicio, data_fim: today,
  });
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      headers: { Accept: "application/json", "X-API-Key": key },
      redirect: "error",
      signal: AbortSignal.timeout(120_000),
    });
    if (response.status === 200) return response.json();
    await response.body?.cancel();
    if (attempt >= 2 || ![429, 500, 502, 503, 504].includes(response.status)) {
      throw new Error(`Consulta de saídas, página ${page + 1}: HTTP ${response.status}.`);
    }
    const retryAfter = response.headers.get("Retry-After");
    const retryMs = retryAfter && /^\d+$/.test(retryAfter)
      ? Number(retryAfter) * 1000 : Date.parse(retryAfter ?? "") - Date.now();
    if (retryMs > 120_000) throw new Error("O CRTI solicitou uma pausa acima de dois minutos. Tente novamente mais tarde.");
    await delay(Math.max(2000 * (attempt + 1), Number.isFinite(retryMs) ? retryMs : 0));
  }
}

async function collectSaidas(dataInicio) {
  const saidas = new Map();
  const limit = 500;
  let total;
  for (let page = 0; total === undefined || page * limit < total; page++) {
    const data = await fetchSaidasPage(page, limit, dataInicio);
    if (!data || !Array.isArray(data.data) || !Number.isSafeInteger(data.totalLength) || data.totalLength < 0) {
      throw new Error("Resposta paginada de saídas inválida.");
    }
    total ??= data.totalLength;
    if (data.page !== page || data.totalLength !== total ||
        data.data.length !== Math.min(limit, Math.max(total - page * limit, 0))) {
      throw new Error("Paginação das saídas mudou durante a coleta.");
    }
    for (const row of data.data) {
      const unidade = row.material?.abrevUnidadeMedida;
      if (![1, 2].includes(Number(row.tipoPedidoVenda?.id)) || !["SC", "TN"].includes(unidade)) continue;
      const id_ped = String(row.pedido);
      const id_material = String(row.material?.id);
      const ticket = String(row.numeroTicket ?? "").trim();
      const filial = String(row.filialMovimento?.id ?? "").trim();
      const date = String(row.data ?? "").slice(0, 10);
      const id_saida = JSON.stringify([filial, date, ticket, id_ped, id_material, unidade]);
      const value = row[valueField];
      const decimal = v => (typeof v === "number" || (typeof v === "string" && /^\d+(\.\d+)?$/.test(v))) &&
        Number.isFinite(Number(v)) && Number(v) >= 0;
      let quantity = unidade === "SC" ? row[quantityField] : row.pesoLiquido;
      if (unidade === "SC" && quantityFromPrice) {
        const price = Number(row.valorUnitario);
        const total = Number(row.valorTotal);
        const bags = Math.round(total / price);
        quantity = decimal(row.valorUnitario) && price > 0 && decimal(row.valorTotal) &&
          Number.isSafeInteger(bags) && Math.abs(price * bags - total) <= 0.005 ? bags : null;
      }
      if (!ticket || !filial || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          ![id_ped, id_material].every(id => /^[1-9]\d*$/.test(id)) ||
          !decimal(value) ||
          saidas.has(id_saida)) {
        throw new Error("A saída tem campo obrigatório ausente, inválido ou chave repetida.");
      }
      const quantidade = decimal(quantity) && (unidade !== "SC" || Number.isSafeInteger(Number(quantity)))
        ? Number(quantity) : null;
      if (quantidade === null) console.warn(`Quantidade a conferir: pedido ${id_ped}, ticket ${ticket}, unidade ${unidade}.`);
      saidas.set(id_saida, { id_saida, id_ped, id_material, unidade, quantidade, valor_liquido: Number(value) });
    }
  }
  return [...saidas.values()];
}

try {
  const collectedAt = new Date().toISOString();
  await cp(source, project, { recursive: true });
  await mkdir(output);
  const connectionFile = join(project, "metadata/rest-connection/CRTI.json");
  const connection = JSON.parse(await readFile(connectionFile, "utf8"));
  connection.base_url = base.href.replace(/\/$/, "");
  connection.auth_header_value = key;
  await writeFile(connectionFile, JSON.stringify(connection), { mode: 0o600 });
  const ordersStartedAt = performance.now();
  for (const status of statuses) await run("ColetarPedidos.hwf", [`STATUS_PEDIDO=${status}`]);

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
  console.log(JSON.stringify({
    pedidos: orderGroups.size, itens: items.size, grupos: expected.size,
    tempoPedidosMs: Math.round(performance.now() - ordersStartedAt),
  }));
  if (includeSaidas) {
    let firstOrderDate;
    if (apply || !saidasInicio) {
      for (const row of rows) {
        if (!isCollectionDate(row.data_ped)) throw new Error("Data de pedido inválida para definir a cobertura das saídas.");
        if (!firstOrderDate || row.data_ped < firstOrderDate) firstOrderDate = row.data_ped;
      }
      if (!firstOrderDate) throw new Error("A coleta não retornou pedidos para definir a cobertura das saídas.");
    }
    if (apply && saidasInicio && saidasInicio > firstOrderDate) {
      throw new Error(`O início das saídas é posterior ao pedido mais antigo (${firstOrderDate}). Retire o recorte de validação antes de gravar.`);
    }
    const dataInicio = saidasInicio ?? firstOrderDate;
    console.log(JSON.stringify({ saidasDe: dataInicio, saidasAte: today }));
    const outputsStartedAt = performance.now();
    const saidas = await collectSaidas(dataInicio);
    console.log(JSON.stringify({
      saidas: saidas.length, quantidadesAConferir: saidas.filter(row => row.quantidade === null).length,
      tempoSaidasMs: Math.round(performance.now() - outputsStartedAt),
    }));
    if (apply) {
      const ordersPath = join(output, "pedidos.json");
      const saidasPath = join(output, "saidas.json");
      await writeFile(ordersPath, JSON.stringify(rows));
      await writeFile(saidasPath, JSON.stringify(saidas));
      const importStartedAt = performance.now();
      await execute(process.execPath, [
        "scripts/import-hop-commercial.mjs", "--file", ordersPath, "--expected-count", String(rows.length),
        "--saidas-file", saidasPath, "--expected-saidas", String(saidas.length),
        "--collected-at", collectedAt, "--apply",
      ]);
      console.log(JSON.stringify({ tempoGravacaoMs: Math.round(performance.now() - importStartedAt) }));
    }
  }
} finally {
  await rm(workdir, { recursive: true, force: true });
}

if (process.argv.includes("--stay-alive")) {
  console.log("Validação concluída. Worker em espera.");
  const timer = setInterval(() => {}, 60_000);
  process.once("SIGTERM", () => clearInterval(timer));
  process.once("SIGINT", () => clearInterval(timer));
}
