import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import pg from "pg";

const obras = process.argv.includes("--obras");
const statuses = obras
  ? ["APROVADO", "CONCLUIDO", "CANCELADO"]
  : ["APROVADO", "CONCLUIDO", "CANCELADO", "AGUARDANDO_APROVACAO"];
const source = resolve("hop/comercial");
const env = process.env;
const obrasType = Number(env.CRTI_OBRAS_TIPO_ID ?? 4);
if (obras && (!Number.isSafeInteger(obrasType) || obrasType <= 2)) {
  throw new Error("Configure CRTI_OBRAS_TIPO_ID com o ID do tipo MATERIAL OBRAS PRÓPRIAS no CRTI.");
}
const orderTypes = obras ? [obrasType] : [1, 2];
const base = new URL(env.CRTI_API_BASE_URL ?? "");
if (base.protocol !== "https:" && !(base.protocol === "http:" && base.hostname === "127.0.0.1")) {
  throw new Error("Use HTTPS na URL do CRTI.");
}
if (!env.CRTI_API_KEY) throw new Error("Configure CRTI_API_KEY.");
const { CRTI_API_KEY: key, ...hopEnv } = env;
const apply = process.argv.includes("--apply");
const dryRun = obras && process.argv.includes("--dry-run");
const saidasInicio = obras ? undefined : env.CRTI_SAIDAS_DATA_INICIO;
const quantityField = env.CRTI_SAIDA_SC_QUANTIDADE_CAMPO;
const valueField = env.CRTI_SAIDA_VALOR_LIQUIDO_CAMPO;
const quantityFromPrice = !quantityField;
const includeSaidas = Boolean(saidasInicio || quantityField || valueField || apply || dryRun);
const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date());
function isCollectionDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value && value <= today;
}
if (includeSaidas && ((saidasInicio !== undefined && !isCollectionDate(saidasInicio)) ||
    ![quantityField ?? "valorTotal", valueField].every(field => /^[A-Za-z][A-Za-z0-9_]*$/.test(field ?? "")))) {
  throw new Error("Confira a data inicial e o campo CRTI de valor líquido.");
}
if ((apply || dryRun) && !env.HOP_HOMOLOG_POSTGRES_URL) throw new Error("Configure HOP_HOMOLOG_POSTGRES_URL.");

async function beginWrite() {
  if (!env.COMMERCIAL_HOP_JOB_ID) return;
  const db = new pg.Client({ connectionString: env.COMMERCIAL_HOP_QUEUE_URL, connectionTimeoutMillis: 5000 });
  await db.connect();
  try {
    const { rowCount } = await db.query(
      `UPDATE crti_homologacao.comercial_atualizacoes SET fase = 'gravacao'
        WHERE id = $1 AND situacao = 'executando' AND fase = 'coleta' AND cancelamento_em IS NULL`,
      [env.COMMERCIAL_HOP_JOB_ID]
    );
    if (rowCount !== 1) throw new Error("Execução encerrada antes da gravação.");
  } finally {
    await db.end();
  }
}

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

function run(file, params, variables = [], exportDir = output) {
  return execute(env.HOP_RUN ?? "/opt/hop/hop-run.sh", [
    "-pl", `comercial=${project}`, "-j", "comercial", "-r", "local",
    "-f", join(project, file), "-p", params.join(","),
    "-s", [`JSON_EXPORT_DIR=${exportDir}`, ...variables].join(","), "-l", "Minimal",
  ]);
}

class SaidasPaginationError extends Error {}

const dayMs = 86_400_000;
const dateAt = time => new Date(time).toISOString().slice(0, 10);
const previousDay = date => dateAt(Date.parse(date) - dayMs);

async function collectSaidasPeriod(dataInicio, dataFim) {
  const limit = 500;
  const pipeline = "ConsultarPaginaSaidas.hpl";
  const pipelinePath = join(project, pipeline);
  const template = await readFile(join(source, pipeline), "utf8");
  const gridData = /<data>\s*<line>\s*<item>0<\/item>\s*<\/line>\s*<\/data>/;
  if (!gridData.test(template)) throw new Error("Grade de páginas das saídas não encontrada.");
  const exportDir = await mkdtemp(join(output, "saidas-"));

  async function runPages(firstPage, pageCount) {
    const lines = Array.from({ length: pageCount }, (_, index) => `<line><item>${firstPage + index}</item></line>`);
    let pipelineXml = template.replace(gridData, `<data>${lines.join("")}</data>`);
    if (obras) {
      const route = "/api/v1/bi/vendas/saida_material/analitico";
      if (!pipelineXml.includes(`<url>${route}</url>`)) throw new Error("Rota das saídas não encontrada.");
      pipelineXml = pipelineXml.replace(`<url>${route}</url>`, `<url>${route}?tipo_pedido_venda=${obrasType}</url>`)
        .replace("<retryTimes>0</retryTimes>", "<retryTimes>3</retryTimes>")
        .replace("<retryDelayMs>5000</retryDelayMs>", "<retryDelayMs>30000</retryDelayMs>");
    }
    await writeFile(pipelinePath, pipelineXml);
    await run(pipeline, [
      `TAMANHO_PAGINA=${limit}`, `DATA_INICIO=${dataInicio}`, `DATA_FIM=${dataFim}`,
    ], [`CRTI_SAIDA_SC_QUANTIDADE_CAMPO=${quantityField ?? ""}`, `CRTI_SAIDA_VALOR_LIQUIDO_CAMPO=${valueField}`], exportDir);
  }

  async function readPage(page) {
    const data = JSON.parse(await readFile(join(exportDir, `saidas-pagina-${page}.json`), "utf8"));
    if (!data || !Array.isArray(data.rows) || !Number.isSafeInteger(data.total) || data.total < 0) {
      throw new Error("Resposta paginada de saídas inválida.");
    }
    return data;
  }

  function assertPage(data, page, total) {
    const expected = Math.min(limit, Math.max(total - page * limit, 0));
    if (data.page !== page || data.total !== total ||
        data.rows.length !== expected) {
      throw new SaidasPaginationError(
        `Paginação de saídas inconsistente em ${dataInicio} a ${dataFim}, página ${page + 1}: ` +
        `total inicial ${total}, total devolvido ${data.total}, linhas esperadas ${expected}, recebidas ${data.rows.length}.`
      );
    }
  }

  try {
    await runPages(0, 1);
    const first = await readPage(0);
    const total = first.total;
    assertPage(first, 0, total);
    const pages = Math.ceil(total / limit);
    console.log(`Saídas CRTI de ${dataInicio} a ${dataFim}: ${total} registros informados.`);
    if (pages > 1) await runPages(1, pages - 1);
    const rows = first.rows;
    for (let page = 1; page < pages; page++) {
      const data = await readPage(page);
      assertPage(data, page, total);
      rows.push(...data.rows);
    }
    if (rows.some(row => {
      const date = String(row.data ?? "").slice(0, 10);
      return !isCollectionDate(date) || date < dataInicio || date > dataFim;
    })) {
      throw new SaidasPaginationError(`O CRTI devolveu saídas fora do período ${dataInicio} a ${dataFim}.`);
    }
    if (obras && rows.some(row => Number(row.tipoPedidoVenda?.id) !== obrasType)) {
      throw new Error("O CRTI devolveu saídas de outro tipo de pedido.");
    }
    return rows;
  } finally {
    await rm(exportDir, { recursive: true, force: true });
  }
}

async function collectSaidasWithRecovery(start, end) {
  try {
    return await collectSaidasPeriod(start, end);
  } catch (error) {
    if (!(error instanceof SaidasPaginationError)) throw error;
    console.warn(error.message);
    if (start === end) return collectSaidasPeriod(start, end);
    const midpoint = Date.parse(start) + Math.floor((Date.parse(end) - Date.parse(start)) / (2 * dayMs)) * dayMs;
    return [
      ...await collectSaidasPeriod(start, dateAt(midpoint)),
      ...await collectSaidasPeriod(dateAt(midpoint + dayMs), end),
    ];
  }
}

async function collectSaidas(dataInicio, orderIds) {
  const saidas = new Map();
  const history = dataInicio < today ? await collectSaidasWithRecovery(dataInicio, previousDay(today)) : [];
  const rows = history.concat(await collectSaidasWithRecovery(today, today));
  for (const row of rows) {
      if (obras && !orderIds.has(String(row.pedido))) continue;
      const unidade = row.material?.abrevUnidadeMedida;
      if (!obras && (!orderTypes.includes(Number(row.tipoPedidoVenda?.id)) || !["SC", "TN"].includes(unidade))) continue;
      const id_ped = String(row.pedido);
      const id_material = String(row.material?.id);
      const ticket = String(row.numeroTicket ?? "").trim();
      const filial = String(row.filialMovimento?.id ?? "").trim();
      const date = String(row.data ?? "").slice(0, 10);
      const id_saida = JSON.stringify([filial, date, ticket, id_ped, id_material, unidade]);
      const value = row.valorLiquido;
      const decimal = v => (typeof v === "number" || (typeof v === "string" && /^\d+(\.\d+)?$/.test(v))) &&
        Number.isFinite(Number(v)) && Number(v) >= 0;
      let quantity = unidade === "SC" ? row.sacos : row.pesoLiquido;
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
      const quantidade = !obras && decimal(quantity) && (unidade !== "SC" || Number.isSafeInteger(Number(quantity)))
        ? Number(quantity) : null;
      if (!obras && quantidade === null) console.warn(`Quantidade a conferir: pedido ${id_ped}, ticket ${ticket}, unidade ${unidade}.`);
      saidas.set(id_saida, { id_saida, id_ped, id_material, unidade, quantidade, valor_liquido: Number(value) });
  }
  return [...saidas.values()];
}

try {
  const collectedAt = new Date().toISOString();
  await cp(source, project, { recursive: true });
  await mkdir(output);
  if (obras) {
    const prepare = join(project, "01_PrepararPaginasPedidos.hpl");
    const detail = join(project, "02_ConsultarPaginaPedidos.hpl");
    const grid = /<data>\s*<line>\s*<item>1<\/item>\s*<\/line>\s*<line>\s*<item>2<\/item>\s*<\/line>\s*<\/data>/;
    const filter = "@.tipoPedidoVenda.id == 1 || @.tipoPedidoVenda.id == 2";
    const template = await readFile(prepare, "utf8");
    const detailTemplate = await readFile(detail, "utf8");
    if (!grid.test(template) || !detailTemplate.includes(filter)) throw new Error("Modelos de pedidos Hop incompatíveis.");
    await writeFile(prepare, template.replace(grid, `<data><line><item>${obrasType}</item></line></data>`));
    await writeFile(detail, detailTemplate.replaceAll(filter, `@.tipoPedidoVenda.id == ${obrasType}`));
  }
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
    if (!statuses.includes(status) || !orderTypes.includes(tipo) ||
        !Number.isSafeInteger(total) || total < 0 || expected.has(key)) {
      throw new Error("Plano de coleta de pedidos inválido.");
    }
    expected.set(key, total);
  }
  if (expected.size !== statuses.length * orderTypes.length) throw new Error("Plano de coleta incompleto.");

  const file = join(output, "comercial_pedidos.ndjson");
  const exported = await readFile(file, "utf8").catch(error => {
    if (error.code === "ENOENT" && [...expected.values()].every(total => total === 0)) return "";
    throw error;
  });
  const rows = exported.trim() ? exported.trim().split("\n").map(line => JSON.parse(line)) : [];
  const groups = new Map();
  const items = new Set();
  const orderGroups = new Map();
  let obrasItemsWithoutQuantity = 0;
  for (const row of rows) {
    const key = `${row.status_ped}:${row.id_tipo_pedido}`;
    const id = String(row.id_ped);
    const item = `${id}:${row.id_item_pedido}`;
    const invalid = !expected.has(key) ? "grupo não previsto"
      : ![id, row.id_item_pedido, row.id_material].every(value => /^[1-9]\d*$/.test(String(value))) ? "identificador inválido"
      : !(obras && row.qtde_ped == null) && (!Number.isFinite(row.qtde_ped) || row.qtde_ped < 0) ? "quantidade inválida"
      : !row.unidade?.trim() ? "unidade ausente"
      : items.has(item) ? "item duplicado"
      : orderGroups.has(id) && orderGroups.get(id) !== key ? "situação divergente"
      : null;
    if (invalid) throw new Error(`Coleta de pedidos inválida (${invalid}) no pedido ${id}.`);
    if (obras && String(row.descricao_tipo_pedido ?? "").normalize("NFD")
      .replace(/\p{M}/gu, "").trim().replace(/\s+/g, " ").toUpperCase() !== "MATERIAL OBRAS PROPRIAS") {
      throw new Error("O tipo retornado pelo CRTI não corresponde a MATERIAL OBRAS PRÓPRIAS.");
    }
    items.add(item);
    if (obras && row.qtde_ped == null) obrasItemsWithoutQuantity++;
    orderGroups.set(id, key);
    groups.set(key, (groups.get(key) ?? new Set()).add(id));
  }
  for (const [key, total] of expected) {
    if ((groups.get(key)?.size ?? 0) !== total) throw new Error(`Total de pedidos divergente para ${key}.`);
  }
  console.log(JSON.stringify({
    pedidos: orderGroups.size, itens: items.size, grupos: expected.size,
    ...(obras ? { itensSemQuantidade: obrasItemsWithoutQuantity } : {}),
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
    const saidas = await collectSaidas(dataInicio, orderGroups);
    console.log(JSON.stringify({
      saidas: saidas.length, quantidadesAConferir: obras ? 0 : saidas.filter(row => row.quantidade === null).length,
      tempoSaidasMs: Math.round(performance.now() - outputsStartedAt),
    }));
    if (apply || dryRun) {
      const ordersPath = join(output, "pedidos.json");
      const saidasPath = join(output, "saidas.json");
      await writeFile(ordersPath, JSON.stringify(rows));
      await writeFile(saidasPath, JSON.stringify(saidas));
      if (!obras) await beginWrite();
      const importStartedAt = performance.now();
      await execute(process.execPath, [
        obras ? "scripts/import-hop-obras.mjs" : "scripts/import-hop-commercial.mjs", "--file", ordersPath, "--expected-count", String(rows.length),
        "--saidas-file", saidasPath, "--expected-saidas", String(saidas.length),
        "--collected-at", collectedAt, ...(apply ? ["--apply"] : []),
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
