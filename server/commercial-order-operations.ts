import { TRPCError } from "@trpc/server";
import type { PoolClient } from "pg";
import { getHomologationPool, listHomologationOrders, type CommercialOrderData } from "./commercial-homologation";

type OrderId = string | number;
type EventType = "contato" | "alteracao";

async function modifyOrder<T>(id: string, operation: (db: PoolClient) => Promise<T>) {
  const db = await getHomologationPool().connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`comercial:pedido:${id}`]);
    const result = await operation(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

async function ensureOrderRecord(db: PoolClient, id: string) {
  await db.query(
    "INSERT INTO crti_homologacao.comercial_pedidos_operacionais (id_pedido) VALUES ($1) ON CONFLICT DO NOTHING",
    [id]
  );
}

function addEvent(db: PoolClient, id: string, type: EventType, user: string, data: object) {
  return db.query(
    "INSERT INTO crti_homologacao.comercial_pedidos_eventos (id_pedido, natureza, usuario, dados) VALUES ($1, $2, $3, $4)",
    [id, type, user, JSON.stringify(data)]
  );
}

export async function getCommercialOrder(id: OrderId, db?: PoolClient) {
  const [order] = await listHomologationOrders(undefined, String(id), db);
  if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido não encontrado." });
  return order;
}

export function createCommercialOrder(data: CommercialOrderData, user: string) {
  const id = data.pedido.trim();
  if (!id || id.length > 100 || !data.cliente.trim()) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Informe o número do pedido e o cliente." });
  }
  return modifyOrder(id, async db => {
    const { rows: [existing] } = await db.query<{ importado: boolean; local: boolean; manual: boolean; excluido: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM crti_homologacao.comercial_itens WHERE id_pedido=$1) AS importado,
        EXISTS (SELECT 1 FROM crti_homologacao.comercial_pedidos_operacionais WHERE id_pedido=$1) AS local,
        EXISTS (SELECT 1 FROM crti_homologacao.comercial_pedidos_operacionais WHERE id_pedido=$1 AND manual) AS manual,
        EXISTS (SELECT 1 FROM crti_homologacao.comercial_pedidos_operacionais WHERE id_pedido=$1 AND excluido_em IS NOT NULL) AS excluido`, [id]
    );
    if (existing.importado || (existing.local && !(existing.manual && existing.excluido))) {
      throw new TRPCError({ code: "CONFLICT", message: "Número de pedido já existe." });
    }
    const stored = { ...data, pedido: id, cliente: data.cliente.trim() };
    await db.query(
      `INSERT INTO crti_homologacao.comercial_pedidos_operacionais (id_pedido, manual, dados) VALUES ($1, true, $2)
       ON CONFLICT (id_pedido) DO UPDATE SET dados=excluded.dados, excluido_em=NULL, carga_na_exclusao=NULL`,
      [id, JSON.stringify(stored)]
    );
    await addEvent(db, id, "alteracao", user, { campo: "Pedido", valorNovo: existing.local ? "Reaberto" : "Criado" });
    return { insertId: id };
  });
}

export function updateCommercialOrder(orderId: OrderId, data: CommercialOrderData, user: string) {
  const id = String(orderId);
  return modifyOrder(id, async db => {
    const order = await getCommercialOrder(id, db);
    const { prioridade, dataEntrega, observacoes } = data;
    const changes = order.importado ? { prioridade, dataEntrega, observacoes } : { ...data, pedido: id };
    await ensureOrderRecord(db, id);
    await db.query(
      "UPDATE crti_homologacao.comercial_pedidos_operacionais SET dados=dados || $2::jsonb WHERE id_pedido=$1",
      [id, JSON.stringify(changes)]
    );
    for (const [field, value] of Object.entries(changes)) {
      const before = order[field as keyof typeof order];
      if (value === undefined || String(value ?? "") === String(before ?? "")) continue;
      await addEvent(db, id, "alteracao", user, { campo: field, valorAnterior: String(before ?? ""), valorNovo: String(value ?? "") });
    }
    return { success: true };
  });
}

export function deleteCommercialOrder(orderId: OrderId, user: string) {
  const id = String(orderId);
  return modifyOrder(id, async db => {
    await getCommercialOrder(id, db);
    await ensureOrderRecord(db, id);
    await db.query(
      `UPDATE crti_homologacao.comercial_pedidos_operacionais SET excluido_em=clock_timestamp(),
        carga_na_exclusao=(SELECT max(coletado_em) FROM crti_homologacao.comercial_cargas)
        WHERE id_pedido=$1`, [id]
    );
    await addEvent(db, id, "alteracao", user, { campo: "Pedido", valorNovo: "Excluído da lista" });
    return { success: true };
  });
}

export function registerCommercialContact(data: { pedidoId: OrderId; tipo: string; descricao: string; novoStatus?: string }, user: string) {
  const id = String(data.pedidoId);
  if (!data.descricao.trim()) throw new TRPCError({ code: "BAD_REQUEST", message: "Descreva o contato." });
  return modifyOrder(id, async db => {
    const order = await getCommercialOrder(id, db);
    if (order.importado && data.novoStatus) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "A situação deste pedido é atualizada pelo CRTI." });
    }
    await ensureOrderRecord(db, id);
    await addEvent(db, id, "contato", user, { tipo: data.tipo, descricao: data.descricao.trim() });
    if (data.novoStatus && data.novoStatus !== order.status) {
      await db.query(
        "UPDATE crti_homologacao.comercial_pedidos_operacionais SET dados=dados || jsonb_build_object('status', $2::text) WHERE id_pedido=$1",
        [id, data.novoStatus]
      );
      await addEvent(db, id, "alteracao", user, { campo: "status", valorAnterior: order.status, valorNovo: data.novoStatus });
    }
    return { success: true };
  });
}

export async function listCommercialOrderEvents(id: OrderId, nature: EventType) {
  const { rows } = await getHomologationPool().query<{ id: string; usuario: string; ocorrido_em: Date; dados: Record<string, string> }>(
    `SELECT id, usuario, ocorrido_em, dados FROM crti_homologacao.comercial_pedidos_eventos
     WHERE id_pedido=$1 AND natureza=$2 ORDER BY ocorrido_em DESC, id DESC`, [String(id), nature]
  );
  return rows.map(row => ({ ...row.dados, id: row.id, usuario: row.usuario,
    dataContato: row.ocorrido_em.toISOString(), dataHora: row.ocorrido_em.toISOString() }));
}
