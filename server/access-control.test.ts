import { describe, expect, it } from "vitest";
import { appRouter, licitacaoSchema } from "./routers";
import { effectAllows, isMasterIdentity, legacyProfileEffect, permissionTargetForProcedure, resolvePermissionEffect } from "../shared/access-control";

const now = new Date();
const commonUser = { id: 20, openId: "local_login:comercial", username: "comercial", passwordHash: null, name: "comercial", email: null, loginMethod: "local", role: "user" as const, profile: "comercial" as const, status: "active" as const, isProtected: false, updatedByUserId: null, archivedAt: null, createdAt: now, updatedAt: now, lastSignedIn: now };

describe("controle de acesso", () => {
  it("normaliza o flag legado do alerta de pregão sem perder booleanos", () => {
    const base = { orgao: "PREFEITURA" };
    expect(licitacaoSchema.parse({ ...base, alertaPregao: 1 }).alertaPregao).toBe(true);
    expect(licitacaoSchema.parse({ ...base, alertaPregao: 0 }).alertaPregao).toBe(false);
    expect(licitacaoSchema.parse({ ...base, alertaPregao: true }).alertaPregao).toBe(true);
    expect(licitacaoSchema.safeParse({ ...base, alertaPregao: 2 }).success).toBe(false);
  });
  it("aceita observações gerais da licitação e limita conteúdo excessivo", () => {
    const base = { orgao: "PREFEITURA" };
    expect(licitacaoSchema.parse({ ...base, observacoesGerais: "Informação importante" }).observacoesGerais).toBe("Informação importante");
    expect(licitacaoSchema.safeParse({ ...base, observacoesGerais: "x".repeat(10001) }).success).toBe(false);
  });
  it("admfull sempre recebe acesso total", () => {
    expect(isMasterIdentity({ username: "admfull" })).toBe(true);
    expect(resolvePermissionEffect({ master: true, active: false, explicit: "deny", profile: "deny" })).toBe("allow");
  });

  it("deny bloqueia leitura e escrita", () => {
    expect(effectAllows("deny", "read")).toBe(false);
    expect(effectAllows("deny", "update")).toBe(false);
  });

  it("view permite leitura e bloqueia mutações", () => {
    expect(effectAllows("view", "read")).toBe(true);
    expect(effectAllows("view", "export")).toBe(true);
    expect(effectAllows("view", "create")).toBe(false);
    expect(effectAllows("view", "delete")).toBe(false);
  });

  it("permissão explícita vence o padrão do perfil", () => {
    expect(resolvePermissionEffect({ master: false, explicit: "deny", profile: "allow" })).toBe("deny");
    expect(resolvePermissionEffect({ master: false, explicit: "allow", profile: "deny" })).toBe("allow");
  });

  it("usuário inativo é bloqueado", () => {
    expect(resolvePermissionEffect({ master: false, active: false, explicit: "allow", profile: "allow" })).toBe("deny");
  });

  it("mantém o acesso legado equivalente", () => {
    expect(legacyProfileEffect("comercial", "comercial", "read")).toBe("allow");
    expect(legacyProfileEffect("comercial", "custo_obras", "read")).toBe("deny");
    expect(legacyProfileEffect("gerencia", "licitacoes", "update")).toBe("allow");
    expect(legacyProfileEffect("diretoria", "usuarios", "manage")).toBe("deny");
  });

  it("mantém alertas de pregão ativos por padrão e aceita bloqueio individual", () => {
    expect(legacyProfileEffect("comercial", "licitacoes", "alerts")).toBe("allow");
    expect(effectAllows("allow", "alerts")).toBe(true);
    expect(effectAllows("deny", "alerts")).toBe(false);
  });

  it("configura documentação com acesso total, visualização ou bloqueio", () => {
    expect(legacyProfileEffect("comercial", "licitacoes", "documents")).toBe("allow");
    expect(effectAllows("allow", "documents")).toBe(true);
    expect(effectAllows("view", "documents")).toBe(true);
    expect(effectAllows("deny", "documents")).toBe(false);
    expect(permissionTargetForProcedure("licitacoes.documentos.inspecionar", "query")).toEqual({ resource: "licitacoes", action: "documents" });
    expect(permissionTargetForProcedure("licitacoes.documentos.enviarArquivo", "mutation")).toEqual({ resource: "licitacoes", action: "documents" });
  });

  it("mapeia procedures para recursos e ações estáveis", () => {
    expect(permissionTargetForProcedure("licitacoes.adesoes.create", "mutation")).toEqual({ resource: "licitacoes", action: "create" });
    expect(permissionTargetForProcedure("crti.ultimaAtualizacao", "query")).toEqual({ resource: "comercial", action: "read" });
  });

  it("aplica as permissões específicas das rotas de Licitações", () => {
    expect(permissionTargetForProcedure("licitacoes.exportarPdf", "mutation")).toEqual({ resource: "licitacoes", action: "export" });
    expect(permissionTargetForProcedure("licitacoes.pedidosCrti.buscar", "mutation")).toEqual({ resource: "licitacoes", action: "read" });
    expect(permissionTargetForProcedure("licitacoes.alertasPregao", "query")).toEqual({ resource: "licitacoes", action: "alerts" });
  });

  it("mapeia o controle de usuários para a matriz granular", () => {
    expect(permissionTargetForProcedure("userManagement.list", "query")).toEqual({ resource: "usuarios", action: "read" });
    expect(permissionTargetForProcedure("userManagement.create", "mutation")).toEqual({ resource: "usuarios", action: "create" });
    expect(permissionTargetForProcedure("userManagement.update", "mutation")).toEqual({ resource: "usuarios", action: "update" });
    expect(permissionTargetForProcedure("userManagement.deleteOrArchive", "mutation")).toEqual({ resource: "usuarios", action: "delete" });
    expect(permissionTargetForProcedure("userManagement.replaceUserPermissions", "mutation")).toEqual({ resource: "usuarios", action: "manage" });
  });

  it("separa a execução do Hop da consulta ao histórico e às linhas de log", () => {
    for (const procedure of ["estadoSincronizacaoHop", "logSincronizacaoHop"]) {
      expect(permissionTargetForProcedure(`crti.${procedure}`, "query")).toEqual({ resource: "inicio", action: "hop_log" });
    }
    for (const procedure of ["solicitarSincronizacaoHop", "cancelarSincronizacaoHop"]) {
      expect(permissionTargetForProcedure(`crti.${procedure}`, "mutation")).toEqual({ resource: "inicio", action: "hop_update" });
    }
    expect(permissionTargetForProcedure("crti.progressoSincronizacaoHop", "query")).toEqual({ resource: "inicio", action: "hop_update" });
    expect(effectAllows("view", "hop_log")).toBe(true);
    expect(effectAllows("view", "hop_update")).toBe(false);
    for (const profile of ["comercial", "subcomercial", "gerencia", "diretoria"]) {
      expect(legacyProfileEffect(profile, "inicio", "hop_log")).toBe("deny");
      expect(legacyProfileEffect(profile, "inicio", "hop_update")).toBe("deny");
    }
  });

  it("publica somente as rotas CRTI usadas pelo Hop e pelo painel Comercial", () => {
    expect(Object.keys(appRouter._def.procedures).filter(path => path.startsWith("crti.")).sort()).toEqual([
      "crti.cancelarSincronizacaoHop",
      "crti.estadoSincronizacaoHop",
      "crti.logSincronizacaoHop",
      "crti.progressoSincronizacaoHop",
      "crti.solicitarSincronizacaoHop",
      "crti.ultimaAtualizacao",
    ]);
  });

  it("payload administrativo inválido é rejeitado por Zod", async () => {
    const master = { ...commonUser, id: 1, openId: "local_login:admfull", username: "admfull", name: "admfull", role: "admin" as const, profile: "admfull" as const, isProtected: true };
    const caller = appRouter.createCaller({ req: {} as any, res: {} as any, user: master });
    await expect(caller.userManagement.create({ username: "x", name: "", email: "inválido", profile: "comercial", status: "active", password: "12345678" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
