import type { Express, Request, Response } from "express";
import { readFile } from "fs/promises";
import path from "path";
import * as db from "./db";
import { getAppBasePath } from "./_core/basePath";
import { isCommercialHomologation } from "./commercial-homologation";
import { getHomologationWork, getHomologationWorkModal } from "./obras-homologation";
import { sdk } from "./_core/sdk";
import { assertPermission } from "./access-control-db";

export type PdfImage = {
  data: Buffer;
  width: number;
  height: number;
};

export type PdfPage = {
  content: string;
  width?: number;
  height?: number;
};

export const PDF_PAGE_WIDTH = 595.28;
const PAGE_WIDTH = PDF_PAGE_WIDTH;
export const PDF_PAGE_HEIGHT = 841.89;
export const PDF_SIGNATURE_GAP = 5 * 72 / 2.54;
export const PDF_SIGNATURE_LABEL_OFFSET = 15;

export function paginatePdfRows<T>(rows: T[], pageSize: number, signedPageSize: number) {
  if (!rows.length) return [[]];
  const pages: T[][] = [];
  for (let start = 0; start < rows.length; start += pageSize) {
    pages.push(rows.slice(start, start + pageSize));
  }
  const last = pages[pages.length - 1];
  if (last.length > signedPageSize) pages.push(last.splice(signedPageSize));
  return pages;
}
const PAGE_HEIGHT = PDF_PAGE_HEIGHT;
const TIMBRADO_MARGIN = 18;
const TIMBRADO_VERTICAL_OFFSET = -12;
const CONTENT_BOTTOM_Y = 150;

export const money = (value: unknown) => {
  const amount = Number(value) || 0;
  const formatted = Math.abs(amount).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${amount < 0 ? "-" : ""}R$ ${formatted}`;
};

export const dateBR = (value: unknown) => {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? text : date.toLocaleDateString("pt-BR");
};

export const dateTimeBR = (value: Date) =>
  value.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const monthLabels = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"];

const monthKey = (value: unknown) => {
  const text = String(value ?? "").trim();
  if (/^\d{4}-\d{2}$/.test(text)) return text;
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}`;
  const br = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return `${br[3]}-${br[2]}`;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
};

const monthLabel = (key: string) => {
  const match = key.match(/^(\d{4})-(\d{2})$/);
  if (!match) return "SEM DATA";
  const [, year, month] = match;
  return `${monthLabels[Number(month) - 1] || month}/${String(year).slice(-2)}`;
};

const pdfText = (value: unknown) => String(value ?? "").toUpperCase()
  .replace(/\\/g, "\\\\")
  .replace(/\(/g, "\\(")
  .replace(/\)/g, "\\)")
  .replace(/[\r\n]+/g, " ");

function readJpegSize(data: Buffer) {
  let offset = 2;
  while (offset < data.length) {
    if (data[offset] !== 0xff) break;
    const marker = data[offset + 1];
    const length = data.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return {
        height: data.readUInt16BE(offset + 5),
        width: data.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + length;
  }
  return { width: 1, height: 1 };
}

export async function loadJpeg(relativePath: string): Promise<PdfImage> {
  const data = await readFile(path.resolve(process.cwd(), relativePath));
  return { data, ...readJpegSize(data) };
}

export function wrap(text: unknown, maxChars: number, maxLines = 2) {
  const words = String(text ?? "").split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length <= maxChars || !line) {
      line = next;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return (lines.length ? lines : [""]).slice(0, maxLines);
}

export function createPdf(pages: Array<string | PdfPage>, timbrado: PdfImage, logo: PdfImage) {
  const chunks: Buffer[] = [];
  const offsets: number[] = [];
  let position = 0;
  const write = (content: string | Buffer) => {
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content, "binary");
    chunks.push(buffer);
    position += buffer.length;
  };
  const obj = (id: number, content: string | Buffer) => {
    offsets[id] = position;
    write(`${id} 0 obj\n`);
    write(content);
    write("\nendobj\n");
  };

  const pageIds = pages.map((_, index) => 5 + index * 2);
  const maxObject = 4 + pages.length * 2;
  write("%PDF-1.3\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] >>`);
  obj(3, `<< /Type /XObject /Subtype /Image /Width ${timbrado.width} /Height ${timbrado.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${timbrado.data.length} >>\nstream\n${timbrado.data.toString("binary")}\nendstream`);
  obj(4, `<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.data.length} >>\nstream\n${logo.data.toString("binary")}\nendstream`);

  pages.forEach((page, index) => {
    const { content, width = PAGE_WIDTH, height = PAGE_HEIGHT } =
      typeof page === "string" ? { content: page } : page;
    const pageId = 5 + index * 2;
    const contentId = 6 + index * 2;
    const contentBytes = Buffer.from(content, "binary");
    obj(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> /F2 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >> >> /XObject << /BG 3 0 R /LOGO 4 0 R >> >> /Contents ${contentId} 0 R >>`);
    obj(contentId, `<< /Length ${contentBytes.length} >>\nstream\n${content}\nendstream`);
  });

  const xref = position;
  write(`xref\n0 ${maxObject + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= maxObject; id += 1) {
    write(`${String(offsets[id] || 0).padStart(10, "0")} 00000 n \n`);
  }
  write(`trailer\n<< /Size ${maxObject + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return Buffer.concat(chunks);
}

export function drawText(text: unknown, x: number, y: number, size = 9, bold = false, color = "0 0 0") {
  return `BT /${bold ? "F2" : "F1"} ${size} Tf ${color} rg ${x} ${y} Td (${pdfText(text)}) Tj ET\n`;
}

export function drawPhysicalSignatureBlock(
  lineY: number,
  pageWidth = PDF_PAGE_WIDTH
) {
  const centerX = pageWidth / 2;
  return `0 0 0 RG ${centerX - 122} ${lineY} m ${centerX + 122} ${lineY} l S\n` +
    drawCenteredText("MINASFALTO INDUSTRIA E COMERCIO LTDA", lineY - PDF_SIGNATURE_LABEL_OFFSET, 8, false, "0 0 0", centerX);
}

export function drawRotatedText(
  text: unknown,
  x: number,
  y: number,
  angleDegrees: number,
  size = 9,
  bold = false,
  color = "0 0 0"
) {
  const radians = (angleDegrees * Math.PI) / 180;
  const cos = Math.cos(radians).toFixed(5);
  const sin = Math.sin(radians).toFixed(5);
  return `BT /${bold ? "F2" : "F1"} ${size} Tf ${color} rg ${cos} ${sin} -${sin} ${cos} ${x} ${y} Tm (${pdfText(text)}) Tj ET\n`;
}

function estimateTextWidth(text: unknown, size: number, bold = false) {
  return String(text ?? "").length * size * (bold ? 0.58 : 0.52);
}

export function drawCenteredText(text: unknown, y: number, size = 9, bold = false, color = "0 0 0", centerX = 297.64) {
  const x = Math.max(50, centerX - estimateTextWidth(text, size, bold) / 2);
  return drawText(text, x, y, size, bold, color);
}

export function drawRect(x: number, y: number, w: number, h: number, fill = "1 1 1", stroke = "0.65 0.72 0.80") {
  return `${fill} rg ${stroke} RG ${x} ${y} ${w} ${h} re B\n`;
}

export function drawPageBackground(image: PdfImage, pageWidth = PAGE_WIDTH, pageHeight = PAGE_HEIGHT) {
  const availableWidth = pageWidth - TIMBRADO_MARGIN * 2;
  const availableHeight = pageHeight - TIMBRADO_MARGIN * 2;
  const scale = Math.min(availableWidth / image.width, availableHeight / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  const x = (pageWidth - width) / 2;
  const y = Math.max(4, (pageHeight - height) / 2 + TIMBRADO_VERTICAL_OFFSET);
  return `q ${width.toFixed(2)} 0 0 ${height.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /BG Do Q\n`;
}

const receitaValor = (item: any) => Number(item?.valorTotalDocumento ?? item?.valor ?? 0) || 0;
const receitaData = (item: any) => item?.dataVencimento || item?.dataEmissao || item?.data || "";
const receitaStatus = (item: any) =>
  item?.status === "Outros" ? item?.tipoReceitaOutros || "Outros" : item?.status || "";

async function buildMedicaoPdf(pedidoObraIdOrPedidoNum: number) {
  const pedido = isCommercialHomologation() ? await getHomologationWork(pedidoObraIdOrPedidoNum)
    : await db.getPedidoObraById(pedidoObraIdOrPedidoNum)
      ?? await db.getPedidoObraByNumber(String(pedidoObraIdOrPedidoNum));
  if (!pedido) throw new Error(`Pedido nao encontrado: ${pedidoObraIdOrPedidoNum}`);

  const pedidoObraId = Number(pedido.id);
  const modal = isCommercialHomologation() ? await getHomologationWorkModal(pedidoObraId)
    : await db.getPedidoObraModalData(pedidoObraId);
  const receitas = modal.receitas as any[];
  const despesas = modal.despesas as any[];
  const custos = modal.custos as any[];
  const percent = Number(modal.financeiro?.porcentagemImposto ?? 17) || 17;
  const receitaTotal = receitas.reduce((sum, item) => sum + receitaValor(item), 0);
  const impostoTotal = receitas
    .filter((item) => item.status === "Nfe")
    .reduce((sum, item) => sum + receitaValor(item), 0) * (percent / 100);
  const despesaTotal = despesas.reduce((sum, item) => sum + Number(item.valorTotalDocumento || 0), 0);
  const custoTotal = custos.reduce((sum, item) => sum + Number(item.valorTotal || 0), 0);
  const saldo = receitaTotal - impostoTotal - despesaTotal - custoTotal;

  const timbrado = await loadJpeg("client/src/assets/papel-timbrado-minasfalto.jpeg");
  const logo = await loadJpeg("client/src/assets/minasfalto-logo.jpg");
  const pages: string[] = [];
  let content = "";
  let y = 790;
  const newPage = () => {
    if (content) pages.push(content);
    content = drawPageBackground(timbrado);
    content += "q 92 0 0 92 42 750 cm /LOGO Do Q\n";
    y = 790;
    content += drawCenteredText("RESULTADO OBRA", y, 17, true, "0 0.10 0.20");
    content += drawCenteredText(`Pedido ${pedido.pedido} - ${pedido.cliente}`, y - 20, 10, true, "0.20 0.28 0.36");
    content += "0.95 0.65 0.10 RG 50 748 m 545 748 l S\n";
    y = 704;
  };
  const card = (label: string, value: unknown, x: number, width = 115) => {
    content += drawRect(x, y, width, 36, "1 1 1");
    content += drawText(label.toUpperCase(), x + 6, y + 22, 6, true, "0.38 0.45 0.54");
    content += drawText(value, x + 6, y + 8, 8, true, "0 0.10 0.20");
  };
  const section = (title: string, headers: string[], rows: unknown[][], last = false) => {
    const signatureReserve = PDF_SIGNATURE_GAP + PDF_SIGNATURE_LABEL_OFFSET + 8;
    if (y < CONTENT_BOTTOM_Y + Math.max(70, last && rows.length <= 1 ? 32 + signatureReserve : 0)) newPage();
    const widths = headers.map(() => 495 / headers.length);
    const drawHeader = () => {
      content += drawRect(50, y, 495, 18, "0.86 0.90 0.94");
      content += drawText(title, 56, y + 6, 9, true, "0 0.10 0.20");
      y -= 18;
      headers.forEach((header, index) => {
        content += drawText(header, 52 + widths.slice(0, index).reduce((a, b) => a + b, 0), y + 5, 6, true, "0 0.10 0.20");
      });
      y -= 14;
    };
    drawHeader();
    const tableRows = rows.length ? rows : [[`Nenhum registro em ${title.toLowerCase()}`]];
    tableRows.forEach((row, rowIndex) => {
      const reserve = last && rowIndex === tableRows.length - 1 ? signatureReserve : 0;
      if (y < CONTENT_BOTTOM_Y + reserve) {
        newPage();
        drawHeader();
      }
      row.forEach((cell, index) => {
        const x = 52 + widths.slice(0, index).reduce((a, b) => a + b, 0);
        wrap(cell, Math.max(10, Math.floor(widths[index] / 4.2)), 2).forEach((line, lineIndex) => {
          content += drawText(line, x, y - lineIndex * 8, 6);
        });
      });
      y -= 22;
    });
    y -= 10;
  };

  newPage();
  card("Pedido", pedido.pedido, 50);
  card("Data inicio", dateBR(pedido.dataPedido), 174);
  card("Data impressao", dateTimeBR(new Date()), 298, 130);
  card("Status", pedido.status, 437, 108);
  y -= 54;
  card("Receita", money(receitaTotal), 50);
  card("Impostos", money(impostoTotal), 149);
  card("Despesas", money(despesaTotal), 248);
  card("Custos", money(custoTotal), 347);
  card("Saldo", money(saldo), 446, 99);
  y -= 55;

  section("Receitas", ["N Doc", "Status", "Emissao", "Vencimento", "Valor Total", "Descricao"], receitas.map((item) => [
    item.numeroDocumento,
    receitaStatus(item),
    dateBR(item.dataEmissao || item.data),
    dateBR(item.dataVencimento || item.data),
    money(receitaValor(item)),
    item.descricao,
  ]));
  section("Despesas", ["Codigo", "Fornecedor", "Doc", "Valor", "Complemento"], despesas.map((item) => [
    item.codigoFornecedorCliente,
    item.fornecedorCliente,
    item.numeroDocumento,
    money(item.valorTotalDocumento),
    item.complemento,
  ]));
  section("Impostos", ["N Doc", "Data", "Valor"], receitas.filter((item) => item.status === "Nfe").map((item) => [
    item.numeroDocumento,
    dateBR(receitaData(item)),
    money(receitaValor(item) * (percent / 100)),
  ]));
  section("Custos", ["N Doc", "Data", "Valor", "Situacao", "Complemento"], custos.map((item) => [
    item.numeroDocumento,
    dateBR(item.dataEmissao),
    money(item.valorTotal),
    item.situacao,
    item.complemento,
  ]), true);
  content += drawPhysicalSignatureBlock(y + 24 - PDF_SIGNATURE_GAP);
  pages.push(content);

  return {
    filename: `resultado-obra-${pedido.pedido}-${new Date().toISOString().slice(0, 10)}.pdf`,
    buffer: createPdf(pages, timbrado, logo),
  };
}

async function buildCronologicoPdf(pedidoObraIdOrPedidoNum: number, referenciaMes: string) {
  if (!/^\d{4}-\d{2}$/.test(referenciaMes)) throw new Error(`Mes invalido: ${referenciaMes}`);

  const pedido = isCommercialHomologation() ? await getHomologationWork(pedidoObraIdOrPedidoNum)
    : await db.getPedidoObraById(pedidoObraIdOrPedidoNum)
      ?? await db.getPedidoObraByNumber(String(pedidoObraIdOrPedidoNum));
  if (!pedido) throw new Error(`Pedido nao encontrado: ${pedidoObraIdOrPedidoNum}`);

  const pedidoObraId = Number(pedido.id);
  const modal = isCommercialHomologation() ? await getHomologationWorkModal(pedidoObraId)
    : await db.getPedidoObraModalData(pedidoObraId);
  const alocacoes = new Map<string, any>();
  (modal.resultadoAlocacoes as any[]).forEach((item) => {
    alocacoes.set(`${item.itemTipo}:${item.itemId}`, item);
  });
  const alocacaoMes = (tipo: string, item: any, originalDate: unknown) => {
    const allocation = alocacoes.get(`${tipo}:${item.id}`);
    return allocation?.mesReferencia || monthKey(originalDate);
  };
  const alocacaoData = (tipo: string, item: any, originalDate: unknown) => {
    const allocation = alocacoes.get(`${tipo}:${item.id}`);
    return allocation?.dataReferencia || originalDate;
  };

  const receitas = (modal.receitas as any[]).filter((item) => alocacaoMes("receita", item, receitaData(item)) === referenciaMes);
  const despesas = (modal.despesas as any[]).filter((item) => {
    const sourceDate = item.dataVencimento || item.dataEmissao;
    return alocacaoMes("despesa", item, sourceDate) === referenciaMes;
  });
  const custos = (modal.custos as any[]).filter((item) => alocacaoMes("custo", item, item.dataEmissao) === referenciaMes);
  const percent = Number(modal.financeiro?.porcentagemImposto ?? 17) || 17;
  const receitaTotal = receitas.reduce((sum, item) => sum + receitaValor(item), 0);
  const impostoTotal = receitas
    .filter((item) => item.status === "Nfe")
    .reduce((sum, item) => sum + receitaValor(item), 0) * (percent / 100);
  const despesaTotal = despesas.reduce((sum, item) => sum + Number(item.valorTotalDocumento || 0), 0);
  const custoTotal = custos.reduce((sum, item) => sum + Number(item.valorTotal || 0), 0);
  const saldo = receitaTotal - impostoTotal - despesaTotal - custoTotal;

  const timbrado = await loadJpeg("client/src/assets/papel-timbrado-minasfalto.jpeg");
  const logo = await loadJpeg("client/src/assets/minasfalto-logo.jpg");
  const pages: string[] = [];
  let content = "";
  let y = 790;
  const newPage = () => {
    if (content) pages.push(content);
    content = drawPageBackground(timbrado);
    content += "q 92 0 0 92 42 750 cm /LOGO Do Q\n";
    y = 790;
    content += drawCenteredText("RESULTADO CRONOLOGICO", y, 17, true, "0 0.10 0.20");
    content += drawCenteredText(`Pedido ${pedido.pedido} - ${pedido.cliente}`, y - 20, 10, true, "0.20 0.28 0.36");
    content += drawCenteredText(`Periodo ${monthLabel(referenciaMes)}`, y - 36, 10, true, "0.20 0.28 0.36");
    content += "0.95 0.65 0.10 RG 50 736 m 545 736 l S\n";
    y = 692;
  };
  const card = (label: string, value: unknown, x: number, width = 115) => {
    content += drawRect(x, y, width, 36, "1 1 1");
    content += drawText(label.toUpperCase(), x + 6, y + 22, 6, true, "0.38 0.45 0.54");
    content += drawText(value, x + 6, y + 8, 8, true, "0 0.10 0.20");
  };
  const section = (title: string, headers: string[], rows: unknown[][], last = false) => {
    const signatureReserve = PDF_SIGNATURE_GAP + PDF_SIGNATURE_LABEL_OFFSET + 8;
    if (y < CONTENT_BOTTOM_Y + Math.max(70, last && rows.length <= 1 ? 32 + signatureReserve : 0)) newPage();
    const widths = headers.map(() => 495 / headers.length);
    const drawHeader = () => {
      content += drawRect(50, y, 495, 18, "0.86 0.90 0.94");
      content += drawText(title, 56, y + 6, 9, true, "0 0.10 0.20");
      y -= 18;
      headers.forEach((header, index) => {
        content += drawText(header, 52 + widths.slice(0, index).reduce((a, b) => a + b, 0), y + 5, 6, true, "0 0.10 0.20");
      });
      y -= 14;
    };
    drawHeader();
    const tableRows = rows.length ? rows : [[`Nenhum registro em ${title.toLowerCase()}`]];
    tableRows.forEach((row, rowIndex) => {
      const reserve = last && rowIndex === tableRows.length - 1 ? signatureReserve : 0;
      if (y < CONTENT_BOTTOM_Y + reserve) {
        newPage();
        drawHeader();
      }
      row.forEach((cell, index) => {
        const x = 52 + widths.slice(0, index).reduce((a, b) => a + b, 0);
        wrap(cell, Math.max(10, Math.floor(widths[index] / 4.2)), 2).forEach((line, lineIndex) => {
          content += drawText(line, x, y - lineIndex * 8, 6);
        });
      });
      y -= 22;
    });
    y -= 10;
  };

  newPage();
  card("Pedido", pedido.pedido, 50);
  card("Periodo", monthLabel(referenciaMes), 174);
  card("Data impressao", dateTimeBR(new Date()), 298, 130);
  card("Status", pedido.status, 437, 108);
  y -= 54;
  card("Receita", money(receitaTotal), 50);
  card("Impostos", money(impostoTotal), 149);
  card("Despesas", money(despesaTotal), 248);
  card("Custos", money(custoTotal), 347);
  card("Saldo", money(saldo), 446, 99);
  y -= 55;

  section("Receitas", ["N Doc", "Status", "Emissao", "Vencimento", "Valor Total", "Descricao"], receitas.map((item) => [
    item.numeroDocumento,
    receitaStatus(item),
    dateBR(item.dataEmissao || item.data),
    dateBR(alocacaoData("receita", item, receitaData(item))),
    money(receitaValor(item)),
    item.descricao,
  ]));
  section("Despesas", ["Codigo", "Fornecedor", "Doc", "Valor", "Complemento"], despesas.map((item) => [
    item.codigoFornecedorCliente,
    item.fornecedorCliente,
    item.numeroDocumento,
    money(item.valorTotalDocumento),
    item.complemento,
  ]));
  section("Impostos", ["N Doc", "Data", "Valor"], receitas.filter((item) => item.status === "Nfe").map((item) => [
    item.numeroDocumento,
    dateBR(alocacaoData("receita", item, receitaData(item))),
    money(receitaValor(item) * (percent / 100)),
  ]));
  section("Custos", ["N Doc", "Data", "Valor", "Situacao", "Complemento"], custos.map((item) => [
    item.numeroDocumento,
    dateBR(alocacaoData("custo", item, item.dataEmissao)),
    money(item.valorTotal),
    item.situacao,
    item.complemento,
  ]), true);
  content += drawPhysicalSignatureBlock(y + 24 - PDF_SIGNATURE_GAP);
  pages.push(content);

  return {
    filename: `pdf-crono-${pedido.pedido}-${referenciaMes}-${new Date().toISOString().slice(0, 10)}.pdf`,
    buffer: createPdf(pages, timbrado, logo),
  };
}

export function registerMedicaoPdfRoutes(app: Express) {
  const authorize = async (req: Request, res: Response) => {
    if (!isCommercialHomologation()) return true;
    const user = await sdk.authenticateRequest(req).catch(() => null);
    if (!user) {
      res.sendStatus(401);
      return false;
    }
    try {
      await assertPermission(user, "custo_obras", "access");
      await assertPermission(user, "custo_obras", "read");
      return true;
    } catch {
      res.sendStatus(403);
      return false;
    }
  };
  const handler = async (req: Request, res: Response) => {
    if (!await authorize(req, res)) return;
    const pedidoObraIdOrPedidoNum = Number(req.params.id);
    if (!Number.isFinite(pedidoObraIdOrPedidoNum)) {
      res.status(400).send("Pedido invalido");
      return;
    }
    try {
      const pdf = await buildMedicaoPdf(pedidoObraIdOrPedidoNum);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${pdf.filename}"`);
      res.send(pdf.buffer);
    } catch (error) {
      console.error("[MedicaoPDF]", error);
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).send(`Erro ao gerar PDF do resultado obra: ${message}`);
    }
  };
  const cronologicoHandler = async (req: Request, res: Response) => {
    if (!await authorize(req, res)) return;
    const pedidoObraIdOrPedidoNum = Number(req.params.id);
    const referenciaMes = String(req.params.month || "");
    if (!Number.isFinite(pedidoObraIdOrPedidoNum)) {
      res.status(400).send("Pedido invalido");
      return;
    }
    try {
      const pdf = await buildCronologicoPdf(pedidoObraIdOrPedidoNum, referenciaMes);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${pdf.filename}"`);
      res.send(pdf.buffer);
    } catch (error) {
      console.error("[CronologicoPDF]", error);
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).send(`Erro ao gerar PDF cronologico: ${message}`);
    }
  };

  app.get("/api/medicao-obras/:id/pdf", handler);
  app.get("/api/medicao-obras/:id/cronologico/:month/pdf", cronologicoHandler);
  const appBasePath = getAppBasePath();
  if (appBasePath) app.get(`${appBasePath}/api/medicao-obras/:id/pdf`, handler);
  if (appBasePath) app.get(`${appBasePath}/api/medicao-obras/:id/cronologico/:month/pdf`, cronologicoHandler);
}
