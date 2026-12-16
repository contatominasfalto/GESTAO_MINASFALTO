import { access, copyFile, lstat, mkdir, readFile, readdir, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { getHomologationPool, isCommercialHomologation } from "./commercial-homologation";

export const LICITACOES_DOCUMENTOS_ROOT = process.env.LICITACOES_DOCUMENTOS_ROOT
  || "\\\\SERVIDOR\\Dados\\Minasfalto_Licitacoes";
export const LICITACOES_HABILITACAO_BASE = path.win32.join(LICITACOES_DOCUMENTOS_ROOT, "Habilitação");
const selecoesHabilitacaoRoot = path.win32.join(LICITACOES_DOCUMENTOS_ROOT, ".habilitacao-selecoes");
const selecoesHabilitacaoPrefix = "@habilitacao-selecoes/";
const versoesHabilitacaoPrefix = "@habilitacao-versoes/";
type DocumentoSelecionado = { nome: string; hash: string } | string;

function arquivoSelecaoHabilitacao(id: number) {
  return path.win32.join(selecoesHabilitacaoRoot, `${id}.json`);
}

export async function listarLicitacoesComHabilitacao() {
  if (isCommercialHomologation()) {
    const { rows } = await getHomologationPool().query<{ id: number }>(
      `SELECT substring(caminho FROM char_length($1::text) + 1)::integer AS id
       FROM licitacoes_app.documentos WHERE starts_with(caminho, $1)
       AND substring(caminho FROM char_length($1::text) + 1) ~ '^[0-9]+$' AND conteudo IS NOT NULL`,
      [selecoesHabilitacaoPrefix],
    );
    return rows.map(row => row.id);
  }
  try {
    const entries = await readdir(selecoesHabilitacaoRoot);
    return entries.filter(name => /^\d+\.json$/.test(name)).map(name => Number.parseInt(name, 10));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function lerManifestoHabilitacao(id: number): Promise<DocumentoSelecionado[]> {
  if (isCommercialHomologation()) {
    const { rows: [row] } = await getHomologationPool().query<{ conteudo: Buffer }>(
      "SELECT conteudo FROM licitacoes_app.documentos WHERE caminho=$1",
      [`${selecoesHabilitacaoPrefix}${id}`],
    );
    return row?.conteudo ? JSON.parse(row.conteudo.toString("utf8")) : [];
  }
  try {
    return JSON.parse(await readFile(arquivoSelecaoHabilitacao(id), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

function nomeSelecionado(documento: DocumentoSelecionado) {
  return typeof documento === "string" ? documento : documento.nome;
}

export async function lerSelecaoHabilitacao(id: number) {
  return (await lerManifestoHabilitacao(id)).map(nomeSelecionado);
}

async function guardarVersaoHabilitacao(nome: string) {
  const arquivo = await downloadLicitacaoDocument(LICITACOES_HABILITACAO_BASE, "", nome);
  const bytes = Buffer.from(arquivo.base64, "base64");
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (isCommercialHomologation()) {
    await getHomologationPool().query(
      "INSERT INTO licitacoes_app.documentos (caminho,nome,conteudo) VALUES ($1,$2,$3) ON CONFLICT (caminho) DO NOTHING",
      [`${versoesHabilitacaoPrefix}${hash}`, hash, bytes],
    );
  } else {
    const pasta = path.win32.join(selecoesHabilitacaoRoot, "versoes");
    await mkdir(pasta, { recursive: true });
    const temporario = path.win32.join(pasta, `${randomUUID()}.tmp`);
    try {
      await writeFile(temporario, bytes, { flag: "wx" });
      await rename(temporario, path.win32.join(pasta, hash));
    } finally {
      await rm(temporario, { force: true });
    }
  }
  return { nome, hash };
}

export async function baixarVersaoHabilitacao(id: number, nome: string) {
  const documento = (await lerManifestoHabilitacao(id)).find(item => nomeSelecionado(item) === nome);
  if (!documento) throw new Error("Documento não vinculado à licitação.");
  if (typeof documento === "string") {
    throw new Error("Esta seleção foi salva antes do controle de versões. Confira o arquivo na Base e salve a escolha novamente.");
  }
  if (!/^[a-f0-9]{64}$/.test(documento.hash)) throw new Error("Versão de documento inválida.");
  let bytes: Buffer | undefined;
  if (isCommercialHomologation()) {
    const { rows: [row] } = await getHomologationPool().query<{ conteudo: Buffer }>(
      "SELECT conteudo FROM licitacoes_app.documentos WHERE caminho=$1",
      [`${versoesHabilitacaoPrefix}${documento.hash}`],
    );
    bytes = row?.conteudo;
  } else {
    bytes = await readFile(path.win32.join(selecoesHabilitacaoRoot, "versoes", documento.hash));
  }
  if (!bytes) throw new Error("Versão do documento não encontrada.");
  return { name: nome, mimeType: mimeTypeFor(nome), base64: bytes.toString("base64") };
}

export async function salvarSelecaoHabilitacao(id: number, nomes: string[]) {
  const arquivos = await inspectLicitacaoDocumentFolder(LICITACOES_HABILITACAO_BASE);
  const disponiveis = new Set(arquivos.entries.filter(entry => entry.type === "file").map(entry => entry.name));
  const anteriores = new Map((await lerManifestoHabilitacao(id)).map(item => [nomeSelecionado(item), item]));
  const selecao = Array.from(new Set(nomes));
  if (selecao.some(nome => !anteriores.has(nome) && !disponiveis.has(nome))) {
    throw new Error("A documentação base mudou. Confira a lista e selecione os arquivos novamente.");
  }
  const manifesto: DocumentoSelecionado[] = [];
  for (const nome of selecao) {
    const anterior = anteriores.get(nome);
    if (anterior && (typeof anterior !== "string" || !disponiveis.has(nome))) {
      manifesto.push(anterior);
    } else {
      manifesto.push(await guardarVersaoHabilitacao(nome));
    }
  }
  const conteudo = JSON.stringify(manifesto);
  if (isCommercialHomologation()) {
    const pool = getHomologationPool();
    const key = `${selecoesHabilitacaoPrefix}${id}`;
    if (selecao.length) {
      await pool.query(
        `INSERT INTO licitacoes_app.documentos (caminho, nome, conteudo) VALUES ($1, $2, $3)
         ON CONFLICT (caminho) DO UPDATE SET conteudo=EXCLUDED.conteudo, atualizado_em=now()`,
        [key, String(id), Buffer.from(conteudo)],
      );
    } else {
      await pool.query("DELETE FROM licitacoes_app.documentos WHERE caminho=$1", [key]);
    }
  } else {
    const destino = arquivoSelecaoHabilitacao(id);
    if (selecao.length) {
      await mkdir(selecoesHabilitacaoRoot, { recursive: true });
      const temporario = `${destino}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporario, conteudo, { flag: "wx" });
        await rename(temporario, destino);
      } finally {
        await rm(temporario, { force: true });
      }
    } else {
      await rm(destino, { force: true });
    }
  }
  return selecao;
}

function documentKey(absolutePath: string) {
  return path.win32.relative(LICITACOES_DOCUMENTOS_ROOT, absolutePath).replaceAll("\\", "/").toLowerCase();
}

async function insertDocument(target: string, content: Buffer | null) {
  const { rowCount } = await getHomologationPool().query(
    `INSERT INTO licitacoes_app.documentos (caminho,pai,nome,conteudo)
     SELECT $1,caminho,$3,$4 FROM licitacoes_app.documentos WHERE caminho=$2 AND conteudo IS NULL`,
    [documentKey(target), documentKey(path.win32.dirname(target)), path.win32.basename(target), content],
  );
  if (!rowCount) throw new Error("Pasta de destino não encontrada.");
}

const MAX_DOCUMENT_SIZE = 25 * 1024 * 1024;
const INVALID_WINDOWS_NAME = /[<>:"/\\|?*\u0000-\u001f]/;
const RESERVED_WINDOWS_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function dateParts(value: string) {
  const text = String(value || "").trim().split("T")[0];
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return { year: iso[1], folderDate: `${iso[1]}.${iso[2]}.${iso[3]}` };
  const br = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return { year: br[3], folderDate: `${br[3]}.${br[2]}.${br[1]}` };
  return null;
}

function cityFolderName(value: string) {
  const words = String(value || "").trim().toLocaleLowerCase("pt-BR").split(/\s+/).filter(Boolean);
  const titled = words.map((word, index) => {
    if (index > 0 && ["da", "das", "de", "do", "dos", "e"].includes(word)) return word;
    return word.charAt(0).toLocaleUpperCase("pt-BR") + word.slice(1);
  }).join(" ");
  return titled.replace(/\s/, "_");
}

export function buildLicitacaoDocumentPath(data: string, cidade: string) {
  const parsed = dateParts(data);
  const city = cityFolderName(cidade);
  if (!parsed || !city) return "";
  return path.win32.join(LICITACOES_DOCUMENTOS_ROOT, parsed.year, `${parsed.folderDate}_${city}`);
}

export function validateLicitacaoDocumentPath(value: string) {
  const resolvedRoot = path.win32.resolve(LICITACOES_DOCUMENTOS_ROOT);
  const resolvedPath = path.win32.resolve(String(value || "").trim());
  const relative = path.win32.relative(resolvedRoot, resolvedPath);
  if (!value || relative.startsWith("..") || path.win32.isAbsolute(relative)) {
    throw new Error(`A pasta deve estar dentro de ${LICITACOES_DOCUMENTOS_ROOT}.`);
  }
  return resolvedPath;
}

function validateEntryName(value: string) {
  const name = String(value || "").trim();
  if (!name || name === "." || name === ".." || INVALID_WINDOWS_NAME.test(name)
    || RESERVED_WINDOWS_NAMES.test(name) || /[. ]$/.test(name)) {
    throw new Error("Nome de arquivo ou pasta inválido.");
  }
  return name;
}

function resolveWithinLicitacao(baseValue: string, relativeValue = "", entryName?: string) {
  const basePath = validateLicitacaoDocumentPath(baseValue);
  const normalizedRelative = String(relativeValue || "").replaceAll("/", "\\").trim();
  if (path.win32.isAbsolute(normalizedRelative)) throw new Error("Caminho relativo inválido.");
  const directoryPath = path.win32.resolve(basePath, normalizedRelative || ".");
  const relativeToBase = path.win32.relative(basePath, directoryPath);
  if (relativeToBase.startsWith("..") || path.win32.isAbsolute(relativeToBase)) {
    throw new Error("Acesso fora da pasta desta licitação não é permitido.");
  }
  if (!entryName) return { basePath, targetPath: directoryPath };
  return { basePath, targetPath: path.win32.join(directoryPath, validateEntryName(entryName)) };
}

function relativeFromBase(basePath: string, targetPath: string) {
  return path.win32.relative(basePath, targetPath).replaceAll("\\", "/");
}

function mimeTypeFor(name: string) {
  const extension = path.win32.extname(name).toLowerCase();
  return ({
    ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".csv": "text/csv; charset=utf-8",
    ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif",
    ".doc": "application/msword", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xls": "application/vnd.ms-excel", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".zip": "application/zip",
  } as Record<string, string>)[extension] || "application/octet-stream";
}

export async function ensureLicitacaoDocumentFolder(value: string) {
  const folderPath = validateLicitacaoDocumentPath(value);
  if (isCommercialHomologation()) {
    const parts = path.win32.relative(LICITACOES_DOCUMENTOS_ROOT, folderPath).split("\\").filter(Boolean);
    const client = await getHomologationPool().connect();
    try {
      await client.query("BEGIN");
      let current = LICITACOES_DOCUMENTOS_ROOT;
      let parent: string | null = null;
      for (const name of ["", ...parts]) {
        current = path.win32.join(current, name);
        const key = documentKey(current);
        await client.query(
          "INSERT INTO licitacoes_app.documentos (caminho,pai,nome) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
          [key, parent, name],
        );
        const { rows } = await client.query("SELECT 1 FROM licitacoes_app.documentos WHERE caminho=$1 AND conteudo IS NULL", [key]);
        if (!rows.length) throw new Error("O caminho da pasta já está ocupado por um arquivo.");
        parent = key;
      }
      await client.query("COMMIT");
      return folderPath;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  await mkdir(folderPath, { recursive: true });
  await access(folderPath);
  return folderPath;
}

export async function inspectLicitacaoDocumentFolder(value: string, relativePath = "") {
  const resolved = resolveWithinLicitacao(value, relativePath);
  if (isCommercialHomologation()) {
    const key = documentKey(resolved.targetPath);
    const { rows } = await getHomologationPool().query<{ name: string; type: "folder" | "file"; size: number | null; modifiedAt: Date }>(
      `SELECT e.nome AS name, CASE WHEN e.conteudo IS NULL THEN 'folder' ELSE 'file' END AS type,
              octet_length(e.conteudo) AS size, e.atualizado_em AS "modifiedAt"
       FROM licitacoes_app.documentos p LEFT JOIN licitacoes_app.documentos e ON e.pai=p.caminho
       WHERE p.caminho=$1 AND p.conteudo IS NULL ORDER BY e.conteudo IS NOT NULL, lower(e.nome)`, [key],
    );
    const currentRelative = relativeFromBase(resolved.basePath, resolved.targetPath);
    return {
      path: resolved.targetPath,
      relativePath: currentRelative,
      parentPath: currentRelative ? relativeFromBase(resolved.basePath, path.win32.dirname(resolved.targetPath)) : null,
      exists: rows.length > 0,
      entries: rows.filter(row => row.name !== null).map(row => ({ ...row, modifiedAt: row.modifiedAt.toISOString() })),
    };
  }
  try {
    await access(resolved.targetPath);
  } catch {
    return { path: resolved.targetPath, relativePath: "", parentPath: null, exists: false, entries: [] };
  }
  const directoryStats = await stat(resolved.targetPath);
  if (!directoryStats.isDirectory()) throw new Error("O caminho informado não é uma pasta.");
  const entries = await readdir(resolved.targetPath, { withFileTypes: true });
  const detailedEntries = await Promise.all(entries.filter((entry) => !entry.isSymbolicLink()).map(async (entry) => {
    const entryPath = path.win32.join(resolved.targetPath, entry.name);
    const entryStats = await stat(entryPath);
    return {
      name: entry.name,
      type: entry.isDirectory() ? "folder" as const : "file" as const,
      size: entry.isFile() ? entryStats.size : null,
      modifiedAt: entryStats.mtime.toISOString(),
    };
  }));
  const currentRelative = relativeFromBase(resolved.basePath, resolved.targetPath);
  return {
    path: resolved.targetPath,
    relativePath: currentRelative,
    parentPath: currentRelative ? relativeFromBase(resolved.basePath, path.win32.dirname(resolved.targetPath)) : null,
    exists: true,
    entries: detailedEntries.sort((left, right) => left.type === right.type
      ? left.name.localeCompare(right.name, "pt-BR", { sensitivity: "base" })
      : left.type === "folder" ? -1 : 1),
  };
}

export async function createLicitacaoDocumentFolder(base: string, relativePath: string, name: string) {
  const resolved = resolveWithinLicitacao(base, relativePath, name);
  if (isCommercialHomologation()) await insertDocument(resolved.targetPath, null);
  else await mkdir(resolved.targetPath, { recursive: false });
  return { success: true };
}

export async function uploadLicitacaoDocument(base: string, relativePath: string, name: string, base64: string) {
  const resolved = resolveWithinLicitacao(base, relativePath, name);
  const content = validarConteudoDocumento(base64);
  if (isCommercialHomologation()) await insertDocument(resolved.targetPath, content);
  else await writeFile(resolved.targetPath, content, { flag: "wx" });
  return { success: true };
}

function validarConteudoDocumento(base64: string) {
  const content = Buffer.from(base64, "base64");
  if (!content.length) throw new Error("O arquivo está vazio.");
  if (content.length > MAX_DOCUMENT_SIZE) throw new Error("O arquivo excede o limite de 25 MB.");
  return content;
}

export async function alterarArquivoHabilitacao(
  nome: string,
  alteracao: { novoNome: string } | { base64: string } | null,
) {
  const base = LICITACOES_HABILITACAO_BASE;
  const origem = resolveWithinLicitacao(base, "", nome).targetPath;
  const destino = alteracao && "novoNome" in alteracao
    ? resolveWithinLicitacao(base, "", alteracao.novoNome).targetPath
    : origem;
  const conteudo = alteracao && "base64" in alteracao ? validarConteudoDocumento(alteracao.base64) : null;
  const pendente = await licitacaoSemVersaoHabilitacao(nome);
  if (pendente !== undefined) {
    throw new Error(`Confira e salve novamente a seleção da licitação #${pendente} para preservar o arquivo antes de alterá-lo na Base.`);
  }

  if (isCommercialHomologation()) {
    const pool = getHomologationPool();
    const key = documentKey(origem);
    const filtro = "WHERE caminho=$1 AND conteudo IS NOT NULL";
    const resultado = !alteracao
      ? await pool.query(`DELETE FROM licitacoes_app.documentos ${filtro}`, [key])
      : conteudo
        ? await pool.query(`UPDATE licitacoes_app.documentos SET conteudo=$2, atualizado_em=now() ${filtro}`, [key, conteudo])
        : await pool.query(
          `UPDATE licitacoes_app.documentos SET caminho=$2, nome=$3, atualizado_em=now() ${filtro}`,
          [key, documentKey(destino), path.win32.basename(destino)],
        );
    if (!resultado.rowCount) throw new Error("Arquivo não encontrado na Base.");
  } else {
    if (!(await lstat(origem)).isFile()) throw new Error("O item selecionado não é um arquivo.");
    if (!alteracao) await unlink(origem);
    else if (conteudo) {
      await mkdir(selecoesHabilitacaoRoot, { recursive: true });
      const temporario = path.win32.join(selecoesHabilitacaoRoot, `${randomUUID()}.tmp`);
      try {
        await writeFile(temporario, conteudo, { flag: "wx" });
        await rename(temporario, origem);
      } finally {
        await rm(temporario, { force: true });
      }
    } else if (origem.toLowerCase() === destino.toLowerCase()) {
      await rename(origem, destino);
    } else {
      await copyFile(origem, destino, constants.COPYFILE_EXCL);
      try {
        await unlink(origem);
      } catch (error) {
        await unlink(destino);
        throw error;
      }
    }
  }
  return { success: true };
}

async function licitacaoSemVersaoHabilitacao(nome: string) {
  if (isCommercialHomologation()) {
    const { rows: [row] } = await getHomologationPool().query<{ id: string }>(
      `SELECT substring(caminho FROM char_length($1::text)+1) AS id
       FROM licitacoes_app.documentos
       WHERE starts_with(caminho, $1) AND conteudo IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM jsonb_array_elements(convert_from(conteudo, 'UTF8')::jsonb) AS item(valor)
           WHERE jsonb_typeof(valor)='string' AND lower(valor #>> '{}')=lower($2)
         )
       LIMIT 1`,
      [selecoesHabilitacaoPrefix, nome],
    );
    return row?.id;
  }
  const ids = await listarLicitacoesComHabilitacao();
  for (const id of ids) {
    const manifesto = await lerManifestoHabilitacao(id);
    if (manifesto.some(item => typeof item === "string" && item.toLowerCase() === nome.toLowerCase())) return id;
  }
}

export async function downloadLicitacaoDocument(base: string, relativePath: string, name: string) {
  const resolved = resolveWithinLicitacao(base, relativePath, name);
  if (isCommercialHomologation()) {
    const { rows: [file] } = await getHomologationPool().query<{ conteudo: Buffer }>(
      "SELECT conteudo FROM licitacoes_app.documentos WHERE caminho=$1 AND conteudo IS NOT NULL",
      [documentKey(resolved.targetPath)],
    );
    if (!file) throw new Error("Arquivo não encontrado.");
    return { name, mimeType: mimeTypeFor(name), base64: file.conteudo.toString("base64") };
  }
  const fileStats = await stat(resolved.targetPath);
  if (!fileStats.isFile()) throw new Error("O item selecionado não é um arquivo.");
  if (fileStats.size > MAX_DOCUMENT_SIZE) throw new Error("O arquivo excede o limite de download de 25 MB.");
  const content = await readFile(resolved.targetPath);
  return { name, mimeType: mimeTypeFor(name), base64: content.toString("base64") };
}

export async function renameLicitacaoDocument(base: string, relativePath: string, oldName: string, newName: string) {
  const source = resolveWithinLicitacao(base, relativePath, oldName);
  const destination = resolveWithinLicitacao(base, relativePath, newName);
  if (isCommercialHomologation()) {
    const { rowCount } = await getHomologationPool().query(
      `WITH RECURSIVE itens AS (
        SELECT caminho FROM licitacoes_app.documentos WHERE caminho=$1
        UNION ALL SELECT d.caminho FROM licitacoes_app.documentos d JOIN itens i ON d.pai=i.caminho
      )
      UPDATE licitacoes_app.documentos d
      SET caminho=$2 || substr(d.caminho, length($1)+1), nome=CASE WHEN d.caminho=$1 THEN $3 ELSE d.nome END,
          atualizado_em=now()
      FROM itens i WHERE d.caminho=i.caminho`,
      [documentKey(source.targetPath), documentKey(destination.targetPath), path.win32.basename(destination.targetPath)],
    );
    if (!rowCount) throw new Error("Item não encontrado.");
  } else await rename(source.targetPath, destination.targetPath);
  return { success: true };
}

export async function deleteLicitacaoDocument(base: string, relativePath: string, name: string) {
  const resolved = resolveWithinLicitacao(base, relativePath, name);
  if (isCommercialHomologation()) {
    const { rowCount } = await getHomologationPool().query(
      "DELETE FROM licitacoes_app.documentos WHERE caminho=$1", [documentKey(resolved.targetPath)],
    );
    if (!rowCount) throw new Error("Item não encontrado.");
  } else await rm(resolved.targetPath, { recursive: true, force: false });
  return { success: true };
}
