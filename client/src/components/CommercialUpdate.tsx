import { useEffect, useState } from "react";
import { Bell, RefreshCw, Square } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";

const statuses = {
  pendente: "Na fila",
  executando: "Atualizando",
  concluida: "Concluída",
  falhou: "Falhou",
  cancelada: "Cancelada",
};

function statusLabel(job: { situacao: keyof typeof statuses; cancelando: boolean; fase: string | null }) {
  if (job.cancelando) return "Parando";
  if (job.situacao === "executando" && job.fase === "gravacao") return "Gravando no banco";
  return statuses[job.situacao];
}

const reportFields = {
  pedidos: "Pedidos consultados",
  itens: "Itens consultados",
  saidas: "Saídas consultadas",
  itensInseridosOuAlterados: "Itens incluídos ou alterados",
  itensRemovidos: "Itens retirados da base importada",
  saidasInseridasOuAlteradas: "Saídas incluídas ou alteradas",
  saidasRemovidas: "Saídas retiradas da base importada",
  quantidadesAConferir: "Saídas com quantidade a conferir",
  tempoPedidosMs: "Tempo de coleta dos pedidos",
  registrosValidados: "Títulos financeiros validados",
  titulosInseridosOuAlterados: "Títulos financeiros incluídos ou atualizados",
  obrasAlteradas: "Pedidos Obras incluídos ou atualizados",
  obrasInativadas: "Pedidos Obras inativados",
  itensSemQuantidade: "Itens sem quantidade no CRTI",
  tempoSaidasMs: "Tempo de coleta das saídas",
  tempoGravacaoMs: "Tempo de gravação",
};

function duration(start: Date, end: Date | number) {
  const seconds = Math.max(0, Math.floor((Number(end) - Number(start)) / 1000));
  return `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, "0")} s`;
}

const timestamp = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short", timeStyle: "medium", timeZone: "America/Sao_Paulo",
});

export default function CommercialUpdate({ userId }: { userId: number }) {
  const utils = trpc.useUtils();
  const storageKey = `minasfalto:commercial-update:read:${userId}`;
  const [read, setRead] = useState<string[]>(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : [];
    } catch {
      return [];
    }
  });
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [confirmStopId, setConfirmStopId] = useState<string>();
  const [now, setNow] = useState(Date.now);
  const hop = trpc.crti.estadoSincronizacaoHop.useQuery(undefined, {
    retry: false,
    refetchInterval: query => query.state.data?.enabled === false ? 30000 : 5000,
  });
  const request = trpc.crti.solicitarSincronizacaoHop.useMutation({
    onSuccess: ({ id }) => {
      setSelectedId(id);
      void hop.refetch();
    },
  });
  const cancel = trpc.crti.cancelarSincronizacaoHop.useMutation({
    onSuccess: () => {
      setConfirmStopId(undefined);
      void hop.refetch();
    },
    onError: () => void hop.refetch(),
  });
  const jobs = hop.data?.jobs ?? [];
  const active = jobs.find(job => job.situacao === "pendente" || job.situacao === "executando");
  const latestComplete = jobs.find(job => job.situacao === "concluida")?.id;
  const unread = jobs.filter(job => job.concluida_em && !read.includes(job.id)).length;
  const selected = request.isPending ? undefined : selectedId ? jobs.find(job => job.id === selectedId) : jobs[0];
  const viewedId = open && selected?.concluida_em ? selected.id : undefined;

  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active?.id]);

  useEffect(() => {
    if (!viewedId || read.includes(viewedId)) return;
    const next = [viewedId, ...read].slice(0, 100);
    setRead(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Preserve the read state for this visit if storage is unavailable.
    }
  }, [read, storageKey, viewedId]);

  useEffect(() => {
    if (!latestComplete) return;
    void utils.pedidos.page.invalidate();
    void utils.indicadores.get.invalidate();
  }, [latestComplete, utils]);

  const elapsed = active ? duration(active.iniciada_em ?? active.solicitada_em, now) : "";
  const statusText = request.isPending ? "Solicitando…"
    : selectedId && !selected ? "Aguardando confirmação da fila…"
    : active ? `${statusLabel(active)} · ${elapsed}`
    : hop.isError ? "Fila indisponível"
    : hop.data?.enabled === false ? "Fila do Hop não configurada" : "";

  return (
    <div className="home-commercial-sync">
      <span className="commercial-update-status" role="status">{statusText}</span>
      <button type="button" disabled={!hop.data?.enabled || hop.isError || request.isPending || Boolean(active)}
        onClick={() => {
          setSelectedId(undefined);
          setOpen(true);
          request.mutate();
        }}>
        <RefreshCw size={15} aria-hidden="true" className={active?.situacao === "executando" ? "motion-safe:animate-spin" : undefined} />
        UPDATE HOP
      </button>
      <button type="button" aria-label={unread ? `Log de atualizações, ${unread} não lidos` : "Log de atualizações"}
        onClick={() => { request.reset(); setSelectedId(undefined); setOpen(true); }}>
        <Bell size={15} aria-hidden="true" />
        Log
        {unread > 0 && <span className="commercial-update-badge" aria-hidden="true">{unread}</span>}
      </button>
      <Dialog open={open} onOpenChange={value => {
        setOpen(value);
        if (!value) setConfirmStopId(undefined);
      }}>
        <DialogContent className="desktop-dialog commercial-update-dialog">
          <DialogHeader>
            <DialogTitle>UPDATE HOP</DialogTitle>
            <DialogDescription>Histórico de execuções do Hop</DialogDescription>
          </DialogHeader>
          <div className="commercial-update-body">
            {selected?.pode_parar && (
              <div className="commercial-update-stop">
                {confirmStopId === selected.id ? (
                  <>
                    <span>Parar a execução #{selected.id}?</span>
                    <button type="button" className="commercial-update-back" disabled={cancel.isPending} onClick={() => setConfirmStopId(undefined)}>Voltar</button>
                    <button type="button" className="desktop-cancel" disabled={cancel.isPending}
                      onClick={() => cancel.mutate({ id: selected.id })}>
                      {cancel.isPending ? "Enviando…" : "Confirmar parada"}
                    </button>
                  </>
                ) : (
                  <button type="button" className="desktop-cancel" onClick={() => {
                    cancel.reset();
                    setConfirmStopId(selected.id);
                  }}>
                    <Square size={13} aria-hidden="true" /> Parar atualização
                  </button>
                )}
              </div>
            )}
            {statusText && <p role="status">{statusText}</p>}
            {request.error && <p role="alert">{request.error.message}</p>}
            {cancel.error && <p role="alert">{cancel.error.message}</p>}
            {request.data?.queued === false && active && <p>Já existe uma atualização em andamento.</p>}
            {jobs.length > 0 && (
              <label className="commercial-update-run">
                Execução
                <select value={selected?.id ?? ""} onChange={event => {
                  setConfirmStopId(undefined);
                  cancel.reset();
                  setSelectedId(event.target.value);
                }}>
                  {!selected && <option value="" disabled>Aguardando seleção</option>}
                  {jobs.map(job => (
                    <option key={job.id} value={job.id}>
                      #{job.id} · {job.relatorio?.etapas ? "Comercial, Financeiro e Pedidos Obras" : job.concluida_em ? "Atualização Comercial" : "UPDATE HOP"} · {timestamp.format(job.solicitada_em)} · {statusLabel(job)}
                      {job.concluida_em && !read.includes(job.id) ? " · Não lido" : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {selected ? (
              <>
                <dl className="commercial-update-details">
                  <dt>Origem</dt><dd>{selected.origem === "agenda" ? "Agendada" : "Manual"}</dd>
                  <dt>Situação</dt><dd>{statusLabel(selected)}</dd>
                  {selected.iniciada_em && <>
                    <dt>Início</dt><dd>{timestamp.format(selected.iniciada_em)}</dd>
                    <dt>Tempo de execução</dt><dd>{duration(selected.iniciada_em, selected.concluida_em ?? now)}</dd>
                  </>}
                  {selected.concluida_em && <><dt>Término</dt><dd>{timestamp.format(selected.concluida_em)}</dd></>}
                </dl>
                {selected.situacao === "falhou" && <p role="alert">O Hop encerrou com falha. Consulte os logs do worker no Render para diagnosticar.</p>}
                {selected.situacao === "cancelada" && <p>A execução foi cancelada. As etapas já concluídas continuam gravadas.</p>}
                {selected.relatorio?.etapas?.length ? selected.relatorio.etapas.map(attempt => (
                  <section key={`${attempt.modulo}-${attempt.tentativa}`}>
                    <h3>{{
                      comercial: "Comercial",
                      financeiro: "Contas a Pagar e Receber",
                      obras: "Pedidos Obras",
                    }[attempt.modulo]} · Tentativa {attempt.tentativa} · {{
                      executando: selected.concluida_em ? "Interrompida" : "Em andamento",
                      concluida: "Concluída",
                      falhou: "Falhou",
                      cancelada: "Cancelada",
                    }[attempt.situacao]}</h3>
                    <dl className="commercial-update-details">
                      {attempt.tempoMs !== undefined && <div>
                        <dt>Duração</dt><dd>{duration(new Date(0), attempt.tempoMs)}</dd>
                      </div>}
                      {Object.entries(reportFields).map(([key, label]) => {
                        const count = attempt.metricas[key];
                        return count === undefined ? null : (
                          <div key={key}>
                            <dt>{label}</dt>
                            <dd>{key.endsWith("Ms") ? duration(new Date(0), count) : count.toLocaleString("pt-BR")}</dd>
                          </div>
                        );
                      })}
                    </dl>
                  </section>
                )) : selected.relatorio && !selected.relatorio.etapas && Object.keys(selected.relatorio).length > 0 ? (
                  <dl className="commercial-update-details">
                    {Object.entries(reportFields).map(([key, label]) => {
                      const count = selected.relatorio?.[key];
                      return typeof count !== "number" ? null : (
                        <div key={key}>
                          <dt>{label}</dt>
                          <dd>{key.endsWith("Ms") ? duration(new Date(0), count) : count.toLocaleString("pt-BR")}</dd>
                        </div>
                      );
                    })}
                  </dl>
                ) : selected.concluida_em && <p>Esta execução terminou sem um resumo registrado.</p>}
              </>
            ) : !request.isPending && !hop.isLoading && <p>Nenhuma execução disponível.</p>}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
