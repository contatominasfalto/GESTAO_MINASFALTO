import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from "@shared/const";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { assertPermission } from "../access-control-db";
import { isMasterIdentity, permissionTargetForProcedure } from "../../shared/access-control";
import { recordAudit } from "../system-audit";
import { isCommercialHomologation, isHomologationAdmin } from "../commercial-homologation";
import { withLicitacaoPostgresWrite } from "../licitacao-postgres";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
});

export const router = t.router;

const auditMutation = t.middleware(async (opts) => {
  if (opts.type !== "mutation") return opts.next();
  const input = await opts.getRawInput();
  const context = opts.ctx as TrpcContext;
  const request = context.req;
  const loginIdentity = opts.path === "auth.localLogin" && input && typeof input === "object"
    ? { username: String((input as { username?: unknown }).username || "").trim().toLowerCase(), name: "Tentativa de login" }
    : null;
  const details = { path: opts.path, input, user: context.user || loginIdentity, ipAddress: request?.ip || request?.socket?.remoteAddress, userAgent: request?.headers?.["user-agent"] };
  try {
    const result = await opts.next();
    if (result.ok) await recordAudit({ ...details, result: "success" });
    else await recordAudit({ ...details, result: "error", error: result.error });
    return result;
  } catch (error) {
    await recordAudit({ ...details, result: "error", error });
    throw error;
  }
});

export const publicProcedure = t.procedure.use(auditMutation);

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;

  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

const requireEffectivePermission = t.middleware(async (opts) => {
  const { ctx, next } = opts;
  if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  const target = permissionTargetForProcedure(opts.path, opts.type);
  if (target.resource === "alimentacao" && opts.path.startsWith("alimentacao.salvar")) {
    const input = await opts.getRawInput();
    if (input && typeof input === "object" && "id" in input && input.id !== undefined) {
      target.action = "update";
    }
  }
  if (!isCommercialHomologation()) {
    if (target.resource === "licitacoes" || target.resource === "alimentacao") {
      await assertPermission(ctx.user, target.resource, "access");
    }
    await assertPermission(ctx.user, target.resource, target.action);
    return next({ ctx: { ...ctx, user: ctx.user } });
  }
  if (opts.path === "auth.permissions") {
    return next({ ctx: { ...ctx, user: ctx.user } });
  }
  await assertPermission(ctx.user, target.resource, "access");
  await assertPermission(ctx.user, target.resource, target.action);
  if (!opts.path.startsWith("alimentacao.") && !opts.path.startsWith("licitacoes.") && ![
    "pedidos.list", "pedidos.page", "pedidos.statusHomologacao", "pedidos.getById",
    "pedidos.create", "pedidos.update", "pedidos.delete",
    "pedidos.atividades.list", "pedidos.atividades.create", "pedidos.atividades.update", "pedidos.atividades.delete",
    "despesasTabelaGeral.list", "despesasTabelaGeral.exportExcel",
    "pedidosObras.list", "pedidosObras.vincularSaidasAutomaticas",
    "pedidosObras.modal", "pedidosObras.saveFinanceiro", "pedidosObras.clearFinanceiro",
    "pedidosObras.createReceita", "pedidosObras.updateReceita", "pedidosObras.deleteReceita",
    "pedidosObras.createDespesaManual", "pedidosObras.updateDespesa", "pedidosObras.deleteDespesa",
    "pedidosObras.despesasDisponiveis", "pedidosObras.vincularDespesa",
    "pedidosObras.saveResultadoAlocacoes", "pedidosObras.resetResultadoAlocacoes",
    "contatos.listByPedido", "contatos.create", "historico.listByPedido",
    "crti.ultimaAtualizacao", "crti.estadoSincronizacaoHop", "crti.progressoSincronizacaoHop",
    "crti.logSincronizacaoHop", "crti.solicitarSincronizacaoHop", "crti.cancelarSincronizacaoHop",
    "userManagement.list", "userManagement.create", "userManagement.update",
    "userManagement.getUserPermissions", "userManagement.replaceUserPermissions",
    "estoque.list", "estoque.create", "estoque.update", "estoque.delete",
  ].includes(opts.path)) {
    throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Esta opera??o ainda n?o tem uma fonte de dados configurada na homologa??o." });
  }
  return next({ ctx: { ...ctx, user: ctx.user } });
});

const licitacaoWrites = new Set([
  "licitacoes.ata.save", "licitacoes.adesoes.create",
  "licitacoes.adesoes.update", "licitacoes.adesoes.delete", "licitacoes.adesoes.pedidosCrti.create",
  "licitacoes.pedidosCrti.create", "licitacoes.pedidosCrti.createManual",
  "licitacoes.pedidosCrti.update", "licitacoes.pedidosCrti.updateManual",
]);

const protectLicitacaoWrite = t.middleware(async ({ path, next, type }) => {
  if (type !== "mutation" || !isCommercialHomologation() || !licitacaoWrites.has(path)) return next();
  return withLicitacaoPostgresWrite(async () => {
    const result = await next();
    if (!result.ok) throw result.error;
    return result;
  });
});

export const protectedProcedure = t.procedure.use(requireUser).use(requireEffectivePermission).use(auditMutation).use(protectLicitacaoWrite);

export const masterProcedure = t.procedure.use(requireUser).use(
  t.middleware(async ({ ctx, next }) => {
    const master = isCommercialHomologation() ? ctx.user && isHomologationAdmin(ctx.user) : isMasterIdentity(ctx.user);
    if (!master) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Acesso exclusivo do usuário master admfull." });
    }
    return next({ ctx: { ...ctx, user: ctx.user } });
  }),
).use(auditMutation);

export const adminProcedure = t.procedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;

    if (isCommercialHomologation() || !ctx.user || !isMasterIdentity(ctx.user)) {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  }),
).use(auditMutation);
