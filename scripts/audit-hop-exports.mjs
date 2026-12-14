import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const exportDirectory = "Projetos_HOP/Minasfalto/Arquivos_HOP/Saidas_JSON";
const financeFields = [
  "id_origem", "codigoFornecedorCliente", "fornecedorCliente", "numeroDocumento",
  "sequenciaDocumento", "tipoConta", "tipoDocumento", "dataEmissao", "dataVencimento",
  "valorTotalDocumento", "complemento", "observacoesAprovacao", "situacao", "id_filial", "tipoMoeda",
];

const isPresentText = value => typeof value === "string" && Boolean(value.trim());
const isOptionalText = value => value === null || typeof value === "string";
const isIsoDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

export async function readExport(path) {
  const content = await readFile(path, "utf8");
  const rows = JSON.parse(content.replace(/^\uFEFF/, ""));
  if (!Array.isArray(rows) || rows.length === 0 || rows.some(row =>
    !row || typeof row !== "object" || Array.isArray(row)
  )) {
    throw new Error("A exportação deve conter um array não vazio de objetos.");
  }
  return { rows, content };
}

export function inspectFinance(rows) {
  const ids = new Set();
  const byType = { PAGAR: 0, RECEBER: 0 };
  let withApprovalNotes = 0;
  let invalid = 0;
  let duplicates = 0;
  for (const row of rows) {
    const id = row.id_origem;
    if (financeFields.some(field => !Object.hasOwn(row, field)) ||
        typeof id !== "string" || !/^[1-9]\d*$/.test(id) ||
        !["PAGAR", "RECEBER"].includes(row.tipoConta) ||
        ![row.codigoFornecedorCliente, row.fornecedorCliente, row.numeroDocumento, row.tipoDocumento,
          row.situacao, row.tipoMoeda].every(isPresentText) ||
        ![row.complemento, row.observacoesAprovacao].every(isOptionalText) ||
        ![row.id_filial, row.sequenciaDocumento].every(Number.isSafeInteger) ||
        ![row.dataEmissao, row.dataVencimento].every(isIsoDate) ||
        typeof row.valorTotalDocumento !== "number" || !Number.isFinite(row.valorTotalDocumento)) {
      invalid++;
      continue;
    }
    if (ids.has(id)) duplicates++;
    ids.add(id);
    byType[row.tipoConta]++;
    if (isPresentText(row.observacoesAprovacao)) withApprovalNotes++;
  }
  return { rows: rows.length, distinctIds: ids.size, invalid, duplicates, byType, withApprovalNotes };
}

async function audit(directory) {
  const { rows: orders } = await readExport(join(directory, "comercial_pedidos.json"));
  const { rows: finance } = await readExport(join(directory, "despesas.json"));
  const statuses = new Map();
  const unitsByOrder = new Map();
  const statusByOrder = new Map();
  const conflictingOrders = new Set();
  let invalidStatusRows = 0;
  for (const row of orders) {
    const status = row.status_ped;
    if (row.id_ped == null || String(row.id_ped).trim() === "" ||
        typeof status !== "string" || !status.trim()) {
      invalidStatusRows++;
      continue;
    }
    const order = String(row.id_ped);
    const units = unitsByOrder.get(order) ?? new Set();
    units.add(row.unidade);
    unitsByOrder.set(order, units);
    if (statusByOrder.has(order) && statusByOrder.get(order) !== status) {
      conflictingOrders.add(order);
    }
    statusByOrder.set(order, status);
    statuses.set(status, (statuses.get(status) ?? 0) + 1);
  }
  const financial = inspectFinance(finance);
  console.log(JSON.stringify({
    orders: {
      rows: orders.length,
      distinctOrders: new Set(orders.map(row => row.id_ped)).size,
      fields: Object.keys(orders[0]).sort(),
      rowsByStatus: Object.fromEntries(statuses),
      ordersWithSacksAndTonnes: [...unitsByOrder.values()].filter(
        units => units.has("SC") && units.has("TN")
      ).length,
      invalidStatusRows,
      ordersWithConflictingStatuses: conflictingOrders.size,
    },
    finance: { ...financial, fields: Object.keys(finance[0]).sort() },
    comparisons: {
      orderPricingAndPaymentTerms: "pendentes",
      dispatchExport: "ausente",
      azureParity: "não verificada",
    },
  }, null, 2));
  if (invalidStatusRows || conflictingOrders.size || financial.invalid || financial.duplicates) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  audit(process.argv[2] || exportDirectory).catch(error => {
    console.error("Falha na auditoria dos arquivos Hop.", error.code || error.name);
    process.exitCode = 1;
  });
}
