import { createHash, timingSafeEqual } from "node:crypto";
import express from "express";
import pg from "pg";

const { COMMERCIAL_PREVIEW_DATABASE_URL, COMMERCIAL_PREVIEW_PASSWORD, PORT = "10000" } = process.env;
if (!COMMERCIAL_PREVIEW_DATABASE_URL || !COMMERCIAL_PREVIEW_PASSWORD ||
    COMMERCIAL_PREVIEW_PASSWORD.length < 24) {
  throw new Error("Configure a conexão PostgreSQL e uma senha exclusiva de pelo menos 24 caracteres.");
}

const pool = new pg.Pool({
  connectionString: COMMERCIAL_PREVIEW_DATABASE_URL,
  connectionTimeoutMillis: 5000,
  statement_timeout: 10000,
  max: 4,
});
const app = express();
app.disable("x-powered-by");
const digest = value => createHash("sha256").update(value).digest();
const expected = digest(`comercial:${COMMERCIAL_PREVIEW_PASSWORD}`);

app.get("/healthz", async (_req, res) => {
  try {
    await pool.query("SELECT 1 FROM crti_homologacao.comercial_itens LIMIT 1");
    res.sendStatus(200);
  } catch {
    res.sendStatus(503);
  }
});

app.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  res.set("X-Content-Type-Options", "nosniff");
  res.set("X-Frame-Options", "DENY");
  const match = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(req.get("Authorization") || "");
  const presented = match ? Buffer.from(match[1], "base64") : Buffer.alloc(0);
  if (timingSafeEqual(digest(presented), expected)) return next();
  res.set("WWW-Authenticate", 'Basic realm="Minasfalto Comercial"').sendStatus(401);
});

const safe = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

app.get("/", async (req, res) => {
  const order = typeof req.query.pedido === "string" ? req.query.pedido.trim() : "";
  if (order && !/^[1-9][0-9]{0,19}$/.test(order)) return res.status(400).send("Número de pedido inválido.");
  try {
    const { rows } = await pool.query(
      `SELECT id_pedido, situacao, dados ->> 'material' AS material,
         dados ->> 'unidade' AS unidade, dados ->> 'qtde_ped' AS quantidade,
         dados ->> 'valor_unitario_cif' AS cif, dados ->> 'valor_unitario_fob' AS fob
       FROM crti_homologacao.comercial_itens
       WHERE id_pedido LIKE $1
       ORDER BY id_pedido DESC, id_item
       LIMIT 100`,
      [order || "%"]
    );
    const table = rows.map(row => `<tr>${Object.values(row).map(
      value => `<td>${safe(value)}</td>`
    ).join("")}</tr>`).join("");
    res.type("html").send(`<!doctype html><html lang="pt-BR"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <title>Comercial | Homologação</title>
      <style>
        body{font:16px system-ui;color:#202a31;margin:0;background:#f7f8f9}
        main{max-width:1050px;margin:auto;padding:2rem 1rem}
        input,button{font:inherit;padding:.45rem .6rem}
        .results{margin-top:1.2rem;overflow:auto}table{border-collapse:collapse;width:100%;background:white}
        td,th{padding:.55rem .7rem;border-bottom:1px solid #d8dde0;text-align:left;white-space:nowrap}
      </style>
      <main><h1>Comercial · Homologação</h1>
      <form><label>Número do pedido <input name="pedido" inputmode="numeric" value="${safe(order)}"></label>
      <button>Buscar</button></form>
      ${table ? `<div class="results"><table><caption>Até 100 itens por consulta</caption>
      <thead><tr><th>Pedido</th><th>Status</th><th>Material</th><th>Unidade</th>
      <th>Quantidade pedida</th><th>Preço CIF</th><th>Preço FOB</th></tr></thead>
      <tbody>${table}</tbody></table></div>` : "<p>Nenhum item encontrado.</p>"}</main></html>`);
  } catch (error) {
    console.error("Consulta comercial indisponível.", error.code || error.name);
    res.status(503).send("Consulta indisponível.");
  }
});

const server = app.listen(Number(PORT), "0.0.0.0");
process.once("SIGTERM", () => server.close(() => void pool.end()));
