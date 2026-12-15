import { TableViewport } from "@/components/TableViewport";
import { Fragment, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import SapDoubleConfirmDialog from "@/components/SapDoubleConfirmDialog";
import { usePermissions } from "@/_core/hooks/usePermissions";
import {
  ArrowLeft,
  BarChart3,
  Download,
  Pencil,
  Plus,
  Save,
  Trash2,
  Utensils,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  agruparCustosExtrasPorData,
  detalharCustosExtrasAlimentacao,
} from "@shared/alimentacao-report";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import "./alimentacao.css";

const moeda = (v: unknown) =>
  Number(v || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
const hoje = () => new Date().toISOString().slice(0, 10);
const dataBR = (value: unknown) => {
  const text = String(value || "");
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : text;
};
const escapeHtml = (value: unknown) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
const gerarTokenIdempotencia = () => {
  const webCrypto = globalThis.crypto;
  if (typeof webCrypto?.randomUUID === "function") {
    return webCrypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  if (typeof webCrypto?.getRandomValues === "function") {
    webCrypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hexadecimal = Array.from(bytes, byte =>
    byte.toString(16).padStart(2, "0")
  ).join("");
  return `${hexadecimal.slice(0, 8)}-${hexadecimal.slice(8, 12)}-${hexadecimal.slice(12, 16)}-${hexadecimal.slice(16, 20)}-${hexadecimal.slice(20)}`;
};
type Tab = "painel" | "lancamentos" | "cadastros" | "relatorios";

export default function Alimentacao() {
  const [, nav] = useLocation();
  const utils = trpc.useUtils();
  const [tab, setTab] = useState<Tab>("painel");
  const cad = trpc.alimentacao.cadastros.useQuery();
  const painel = trpc.alimentacao.painel.useQuery();
  const [filtros, setFiltros] = useState<any>({ inicio: "", fim: "" });
  const rel = trpc.alimentacao.relatorio.useQuery(
    Object.fromEntries(Object.entries(filtros).filter(([, v]) => v)) as any,
    { enabled: tab === "relatorios" }
  );
  const consultas = tab === "painel" ? [painel] : [cad];
  const consultaComErro = consultas.find(consulta => consulta.isError);
  const invalidar = async () => {
    await Promise.all([
      utils.alimentacao.cadastros.invalidate(),
      utils.alimentacao.painel.invalidate(),
      utils.alimentacao.relatorio.invalidate(),
    ]);
  };
  return (
    <main className="food-page">
      <header className="food-header">
        <div>
          <Utensils />
          <div>
            <h1>CONTROLE DE ALIMENTAÇÃO</h1>
            <small>Gestão de refeições e custos operacionais</small>
          </div>
        </div>
        <button onClick={() => nav("/")}>
          <ArrowLeft size={15} /> Voltar
        </button>
      </header>
      <nav className="food-tabs">
        {(
          [
            ["painel", "Painel"],
            ["lancamentos", "Lançamentos"],
            ["cadastros", "Cadastros"],
            ["relatorios", "Relatórios"],
          ] as const
        ).map(([k, l]) => (
          <button
            className={tab === k ? "active" : ""}
            onClick={() => setTab(k)}
            key={k}
          >
            {l}
          </button>
        ))}
      </nav>
      {consultaComErro ? (
        <section className="food-content" role="alert">
          <p>Não foi possível carregar Alimentação. {consultaComErro.error?.message}</p>
          <button type="button" onClick={() => void consultaComErro.refetch()}>Tentar novamente</button>
        </section>
      ) : consultas.some(consulta => consulta.isLoading) ? (
        <p className="food-content" role="status">Carregando...</p>
      ) : <>
      {tab === "painel" && <Painel data={painel.data} />}
      {tab === "lancamentos" && (
        <Lancamentos cad={cad.data} concluir={invalidar} />
      )}{" "}
      {tab === "cadastros" && (
        <Cadastros data={cad.data} concluir={invalidar} />
      )}{" "}
      {tab === "relatorios" && (
        <Relatorios
          cad={cad.data}
          rows={(rel.data || []) as any[]}
          filtros={filtros}
          setFiltros={setFiltros}
          relatorio={rel}
        />
      )}
      </>}
    </main>
  );
}

function Painel({ data }: any) {
  const m = data?.metricas || {};
  const evolucao = [...(data?.evolucao || [])].reverse().map((item: any) => ({
    ...item,
    total: Number(item.total || 0),
    periodo: String(item.mes || "").replace(/^(\d{4})-(\d{2})$/, "$2/$1"),
  }));
  const funcionarios = (data?.ranking || []).map((item: any) => ({
    ...item,
    total: Number(item.total || 0),
    quantidade: Number(item.quantidade || 0),
  }));
  const fornecedores = (data?.fornecedores || []).map((item: any) => ({
    ...item,
    total: Number(item.total || 0),
  }));
  const cores = ["#d99b00", "#315f86", "#6f8fa9", "#e2b84e", "#56758f"];
  const vazio = (
    <div className="dashboard-empty">
      Ainda não há dados para este indicador.
    </div>
  );

  return (
    <section className="food-content food-dashboard">
      <div className="food-cards dashboard-kpis">
        {[
          ["Lançamentos", m.lancamentos || 0],
          ["Refeições", m.refeicoes || 0],
          ["Custo total", moeda(m.custoTotal)],
          ["Média por refeição", moeda(m.media)],
          ["Funcionários atendidos", m.funcionariosAtivos || 0],
          ["Custos operacionais", moeda(m.custosOperacionais)],
        ].map(([l, v], index) => (
          <article key={String(l)} className={`dashboard-kpi kpi-${index + 1}`}>
            <small>{l}</small>
            <strong>{v}</strong>
          </article>
        ))}
      </div>
      <div className="dashboard-grid">
        <article className="dashboard-panel dashboard-evolution">
          <h2>
            <BarChart3 /> Evolução mensal dos custos
          </h2>
          <p>Comportamento financeiro dos últimos 12 meses</p>
          {evolucao.length ? (
            <div className="dashboard-chart dashboard-chart-large">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={evolucao}
                  margin={{ top: 12, right: 18, left: 8, bottom: 4 }}
                >
                  <defs>
                    <linearGradient
                      id="foodCostGradient"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop
                        offset="5%"
                        stopColor="#d99b00"
                        stopOpacity={0.42}
                      />
                      <stop
                        offset="95%"
                        stopColor="#d99b00"
                        stopOpacity={0.04}
                      />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#cbd8e4" />
                  <XAxis dataKey="periodo" tick={{ fontSize: 10 }} />
                  <YAxis
                    width={78}
                    tick={{ fontSize: 10 }}
                    tickFormatter={value =>
                      `R$ ${Number(value).toLocaleString("pt-BR")}`
                    }
                  />
                  <Tooltip
                    labelFormatter={label => `Período: ${label}`}
                    formatter={(value: any) => [moeda(value), "Custo"]}
                  />
                  <Area
                    type="monotone"
                    dataKey="total"
                    stroke="#c88900"
                    strokeWidth={2.5}
                    fill="url(#foodCostGradient)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            vazio
          )}
        </article>
        <article className="dashboard-panel dashboard-suppliers">
          <h2>Participação por fornecedor</h2>
          <p>Distribuição do custo entre os fornecedores</p>
          {fornecedores.length ? (
            <div className="dashboard-chart dashboard-chart-large">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={fornecedores}
                    dataKey="total"
                    nameKey="nome"
                    innerRadius="42%"
                    outerRadius="70%"
                    paddingAngle={2}
                  >
                    {fornecedores.map((item: any, index: number) => (
                      <Cell
                        key={item.nome}
                        fill={cores[index % cores.length]}
                      />
                    ))}
                  </Pie>
                  <Tooltip formatter={(value: any) => moeda(value)} />
                  <Legend
                    verticalAlign="bottom"
                    wrapperStyle={{ fontSize: 10 }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            vazio
          )}
        </article>
        <article className="dashboard-panel dashboard-employees">
          <h2>Funcionários com maior consumo acumulado</h2>
          <p>Top 10 por valor das refeições lançadas</p>
          {funcionarios.length ? (
            <div className="dashboard-chart dashboard-chart-ranking">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={funcionarios}
                  layout="vertical"
                  margin={{ top: 4, right: 28, left: 28, bottom: 4 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    horizontal={false}
                    stroke="#cbd8e4"
                  />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 10 }}
                    tickFormatter={value =>
                      `R$ ${Number(value).toLocaleString("pt-BR")}`
                    }
                  />
                  <YAxis
                    type="category"
                    dataKey="nome"
                    width={145}
                    tick={{ fontSize: 10 }}
                  />
                  <Tooltip
                    formatter={(value: any) => [moeda(value), "Custo"]}
                  />
                  <Bar dataKey="total" fill="#315f86" radius={[0, 3, 3, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            vazio
          )}
        </article>
      </div>
    </section>
  );
}

function Lancamentos({ cad, concluir }: any) {
  const api = trpc.useUtils();
  const acesso = usePermissions();
  const podeCriar = acesso.can("alimentacao", "create");
  const podeEditar = acesso.can("alimentacao", "update");
  const podeExcluir = acesso.can("alimentacao", "delete");
  const historico = trpc.alimentacao.relatorio.useQuery({});
  const ativos = (cad?.funcionarios || []).filter((x: any) => x.ativo);
  const forns = (cad?.fornecedores || []).filter((x: any) => x.ativo);
  const [form, setForm] = useState<any>({
    fornecedorId: "",
    numeroNota: "",
    tipo: "almoco",
    dataRefeicao: hoje(),
    valorExtra: 0,
    observacao: "",
  });
  const [itens, setItens] = useState<any[]>([]);
  const [func, setFunc] = useState("");
  const [editandoId, setEditandoId] = useState<number | null>(null);
  const [fornecedorOriginal, setFornecedorOriginal] = useState<{ id: number; nome: string } | null>(null);
  const ultimoEnvio = useRef<{ dados: string; token: string } | null>(null);
  const cancelarEdicao = () => {
    setEditandoId(null);
    setFornecedorOriginal(null);
    setItens([]);
    setFunc("");
    setForm({ fornecedorId: "", numeroNota: "", tipo: "almoco", dataRefeicao: hoje(), valorExtra: 0, observacao: "" });
  };
  const [gruposAbertos, setGruposAbertos] = useState<Record<number, boolean>>(
    {}
  );
  const criar = trpc.alimentacao.criarLancamento.useMutation({
    onSuccess: async () => {
      ultimoEnvio.current = null;
      toast.success("Lançamento salvo.");
      setItens([]);
      setForm({ ...form, numeroNota: "", valorExtra: 0, observacao: "" });
      await historico.refetch();
      await concluir();
    },
    onError: e => toast.error(e.message),
  });
  const excluir = trpc.alimentacao.excluirLancamento.useMutation({
    onSuccess: async (_, input) => {
      toast.success("Lançamento excluído.");
      if (editandoId === input.id) cancelarEdicao();
      await historico.refetch();
      await concluir();
    },
    onError: e => toast.error(e.message),
  });
  const atualizar = trpc.alimentacao.atualizarLancamento.useMutation({
    onSuccess: async () => {
      toast.success("Lançamento atualizado.");
      cancelarEdicao();
      await historico.refetch();
      await concluir();
    },
    onError: e => toast.error(e.message),
  });
  const editar = async (id: number) => {
    const dados = await api.alimentacao.obterLancamento.fetch({ id }).catch(error => {
      toast.error(`Não foi possível abrir o lançamento: ${error.message}`);
      return null;
    });
    if (!dados) return;
    setFornecedorOriginal({ id: Number(dados.fornecedorId), nome: String(dados.fornecedorNome) });
    setEditandoId(id);
    setForm({
      fornecedorId: String(dados.fornecedorId),
      numeroNota: dados.numeroNota || "",
      tipo: dados.tipo,
      dataRefeicao: dados.dataRefeicao,
      valorExtra: Number(dados.valorExtra),
      observacao: dados.observacao || "",
    });
    setItens(
      (dados.itens as any[]).map(x => ({
        ...x,
        quantidade: Number(x.quantidade),
        valorUnitario: Number(x.valorUnitario),
      }))
    );
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const confirmarExclusao = (id: number) => {
    const motivo = window.prompt("Informe o motivo da exclusão:");
    if (!motivo?.trim()) return;
    if (
      window.confirm(
        "Confirma a exclusão deste lançamento? Esta ação ficará registrada na auditoria."
      )
    )
      excluir.mutate({ id, motivo: motivo.trim() });
  };
  const fornecedor = forns.find((x: any) => x.id === Number(form.fornecedorId));
  const gruposHistorico = useMemo(() => {
    const grupos = new Map<number, any>();
    for (const item of (historico.data || []) as any[]) {
      const id = Number(item.id);
      const grupo = grupos.get(id) || {
        id,
        dataRefeicao: item.dataRefeicao,
        fornecedor: item.fornecedor,
        tipo: item.tipo,
        numeroNota: item.numeroNota,
        valorExtra: Number(item.valorExtra || 0),
        quantidadeTotal: 0,
        valorTotal: 0,
        itens: [],
      };
      grupo.quantidadeTotal += Number(item.quantidade || 0);
      grupo.valorTotal += Number(item.valorTotal || 0);
      grupo.itens.push(item);
      grupos.set(id, grupo);
    }
    return Array.from(grupos.values());
  }, [historico.data]);
  const add = () => {
    if (!func) {
      toast.error("Selecione um funcionário antes de incluir.");
      return;
    }
    const f = ativos.find((x: any) => x.id === Number(func));
    if (!f) {
      toast.error("Funcionário inexistente ou inativo.");
      return;
    }
    if (itens.some(x => x.funcionarioId === f.id)) {
      toast.error("Este funcionário já foi incluído no grupo.");
      return;
    }
    setItens([
      ...itens,
      {
        funcionarioId: f.id,
        nome: f.nome,
        quantidade: 1,
        valorUnitario: Number(fornecedor?.valorRefeicao || 0),
      },
    ]);
    setFunc("");
  };
  const salvar = () => {
    if (!form.fornecedorId) {
      toast.error("Selecione o fornecedor.");
      return;
    }
    if (!itens.length) {
      toast.error("Inclua pelo menos um funcionário no grupo.");
      return;
    }
    if (!form.dataRefeicao) {
      toast.error("Informe a data da refeição.");
      return;
    }
    if (
      itens.some(
        item => !Number.isInteger(item.quantidade) || item.quantidade < 0
      )
    ) {
      toast.error("A quantidade deve ser um número inteiro maior ou igual a zero.");
      return;
    }
    if (
      itens.some(item => item.quantidade === 0) &&
      Number(form.valorExtra) <= 0
    ) {
      toast.error("Preencha o custo extra do grupo para usar quantidade zero.");
      return;
    }
    const data = {
      ...form,
      fornecedorId: Number(form.fornecedorId),
      itens: itens.map(({ nome, ...i }) => i),
    };
    if (editandoId) atualizar.mutate({ id: editandoId, data });
    else {
      const dados = JSON.stringify(data);
      if (ultimoEnvio.current?.dados !== dados) ultimoEnvio.current = { dados, token: gerarTokenIdempotencia() };
      criar.mutate({ ...data, token: ultimoEnvio.current.token });
    }
  };
  return (
    <section className="food-content food-launch">
      <div className="food-form">
        <h2>{editandoId ? "Editar lançamento em grupo" : "Novo lançamento em grupo"}</h2>
        <label>
          Fornecedor
          <select
            value={form.fornecedorId}
            onChange={e => {
              const id = e.target.value;
              setForm({ ...form, fornecedorId: id });
              const p = forns.find((x: any) => x.id === Number(id));
              setItens(
                itens.map(i => ({
                  ...i,
                  valorUnitario: Number(p?.valorRefeicao || 0),
                }))
              );
            }}
          >
            <option value="">Selecione</option>
            {fornecedorOriginal && !forns.some((x: any) => x.id === fornecedorOriginal.id) && (
              <option value={fornecedorOriginal.id}>{fornecedorOriginal.nome} (inativo)</option>
            )}
            {forns.map((x: any) => (
              <option key={x.id} value={x.id}>{x.nome}</option>
            ))}
          </select>
        </label>
        <div className="form-grid food-date-type-grid">
          <label>
            Data
            <input
              type="date"
              value={form.dataRefeicao}
              onChange={e => setForm({ ...form, dataRefeicao: e.target.value })}
            />
          </label>
          <label>
            Tipo
            <select
              value={form.tipo}
              onChange={e => setForm({ ...form, tipo: e.target.value })}
            >
              <option value="cafe">Café</option>
              <option value="almoco">Almoço</option>
              <option value="jantar">Jantar</option>
              <option value="lanche">Lanche</option>
            </select>
          </label>
        </div>
        <label>
          Número da nota
          <input
            value={form.numeroNota}
            onChange={e => setForm({ ...form, numeroNota: e.target.value })}
          />
        </label>
        <label>
          Custo extra do grupo
          <input
            type="number"
            min="0"
            step="0.01"
            value={form.valorExtra}
            onChange={e =>
              setForm({ ...form, valorExtra: Number(e.target.value) })
            }
          />
        </label>
        <label>
          Observação
          <textarea
            value={form.observacao}
            onChange={e => setForm({ ...form, observacao: e.target.value })}
          />
        </label>
        <button
          type="button"
          className="primary"
          disabled={criar.isPending || atualizar.isPending || !(editandoId ? podeEditar : podeCriar)}
          onClick={salvar}
        >
          <Save /> {editandoId ? "Atualizar grupo" : "Salvar grupo"}
        </button>
        {editandoId && <button type="button" onClick={cancelarEdicao} disabled={atualizar.isPending}>Cancelar edição</button>}
      </div>
      <div className="food-items">
        <h2>Funcionários e quantidades</h2>
        <div className="add-row">
          <select value={func} onChange={e => setFunc(e.target.value)}>
            <option value="">Selecione um funcionário</option>
            {ativos.map((x: any) => (
              <option key={x.id} value={x.id}>
                {x.nome} — {x.setor}
              </option>
            ))}
          </select>
          <button type="button" onClick={add}>
            <Plus /> Incluir
          </button>
        </div>
        {itens.length > 0 && (
          <div className="food-item-list">
            <div className="item-row item-row-header" aria-hidden="true">
              <span>Funcionário</span>
              <span>Quantidade</span>
              <span>Valor unitário (R$)</span>
              <span>Subtotal</span>
              <span>Ações</span>
            </div>
            {itens.map((x, i) => (
              <div className="item-row" key={x.funcionarioId}>
                <b>{x.nome}</b>
                <input
                  className="item-number"
                  aria-label={`Quantidade de ${x.nome}`}
                  title="Quantidade de refeições"
                  type="number"
                  min="0"
                  value={x.quantidade}
                  onChange={e =>
                    setItens(
                      itens.map((a, j) =>
                        j === i
                          ? { ...a, quantidade: Number(e.target.value) }
                          : a
                      )
                    )
                  }
                />
                <input
                  className="item-number"
                  aria-label={`Valor unitário de ${x.nome}`}
                  title="Valor unitário em reais"
                  type="number"
                  min="0"
                  step=".01"
                  value={x.valorUnitario}
                  onChange={e =>
                    setItens(
                      itens.map((a, j) =>
                        j === i
                          ? { ...a, valorUnitario: Number(e.target.value) }
                          : a
                      )
                    )
                  }
                />
                <strong className="item-subtotal">
                  {moeda(x.quantidade * x.valorUnitario)}
                </strong>
                <button
                  type="button"
                  className="item-remove"
                  title={`Remover ${x.nome}`}
                  aria-label={`Remover ${x.nome}`}
                  onClick={() => setItens(itens.filter((_, j) => j !== i))}
                >
                  <Trash2 />
                </button>
              </div>
            ))}
          </div>
        )}
        <footer>
          Total do grupo:{" "}
          <b>
            {moeda(
              itens.reduce(
                (s, x) => s + x.quantidade * x.valorUnitario,
                Number(form.valorExtra)
              )
            )}
          </b>
        </footer>
      </div>
      <TableViewport className="food-history table-wrap">
        <h2>Histórico de lançamentos</h2>
        <table className="food-history-groups">
          <thead>
            <tr>
              <th className="history-toggle-column" aria-label="Expandir"></th>
              <th>Data</th>
              <th>Fornecedor</th>
              <th>Tipo</th>
              <th className="num">Quantidade total</th>
              <th className="num">Valor total</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            {gruposHistorico.map((grupo: any) => {
              const aberto = Boolean(gruposAbertos[grupo.id]);
              return (
                <Fragment key={grupo.id}>
                  <tr className="history-group-row">
                    <td className="history-toggle-column">
                      <button
                        type="button"
                        className="history-toggle"
                        title={
                          aberto ? "Recolher detalhes" : "Expandir detalhes"
                        }
                        aria-label={
                          aberto ? "Recolher detalhes" : "Expandir detalhes"
                        }
                        aria-expanded={aberto}
                        onClick={() =>
                          setGruposAbertos(current => ({
                            ...current,
                            [grupo.id]: !aberto,
                          }))
                        }
                      >
                        {aberto ? "−" : "+"}
                      </button>
                    </td>
                    <td>{dataBR(grupo.dataRefeicao)}</td>
                    <td>{grupo.fornecedor}</td>
                    <td>{grupo.tipo}</td>
                    <td className="num">{grupo.quantidadeTotal}</td>
                    <td className="num">{moeda(grupo.valorTotal)}</td>
                    <td className="history-actions">
                      {podeEditar && <button
                        type="button"
                        className="history-action-button"
                        title="Editar lançamento"
                        aria-label="Editar lançamento"
                        onClick={() => void editar(grupo.id)}
                      >
                        <Pencil />
                      </button>}
                      {podeExcluir && <button
                        type="button"
                        className="history-action-button danger"
                        title="Excluir lançamento"
                        aria-label="Excluir lançamento"
                        onClick={() => confirmarExclusao(grupo.id)}
                      >
                        <Trash2 />
                      </button>}
                    </td>
                  </tr>
                  {aberto && (
                    <tr className="history-detail-row">
                      <td colSpan={7}>
                        <div className="history-detail-meta">
                          <span>
                            Nota: <b>{grupo.numeroNota || "Não informada"}</b>
                          </span>
                          <span>
                            Custo extra: <b>{moeda(grupo.valorExtra)}</b>
                          </span>
                          <span>
                            Pessoas: <b>{grupo.itens.length}</b>
                          </span>
                        </div>
                        <TableViewport className="table-viewport-nested"><table className="history-detail-table">
                          <thead>
                            <tr>
                              <th>Funcionário</th>
                              <th>Setor</th>
                              <th className="num">Quantidade</th>
                              <th className="num">Valor unitário</th>
                              <th className="num">Subtotal</th>
                            </tr>
                          </thead>
                          <tbody>
                            {grupo.itens.map((item: any) => (
                              <tr key={`${grupo.id}-${item.funcionario}`}>
                                <td>{item.funcionario}</td>
                                <td>{item.setor || "-"}</td>
                                <td className="num">{item.quantidade}</td>
                                <td className="num">
                                  {moeda(item.valorUnitario)}
                                </td>
                                <td className="num">
                                  {moeda(item.valorItens)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table></TableViewport>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {historico.isError && <tr><td colSpan={7} role="alert">
              Não foi possível consultar o histórico. <button type="button" onClick={() => void historico.refetch()}>Tentar novamente</button>
            </td></tr>}
            {historico.isSuccess && gruposHistorico.length === 0 && (
              <tr>
                <td colSpan={7} className="history-empty">
                  Nenhum lançamento encontrado.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </TableViewport>
    </section>
  );
}

function Cadastros({ data, concluir }: any) {
  const acesso = usePermissions();
  const funcionarioVazio = { nome: "", setor: "", ativo: true };
  const fornecedorVazio = { nome: "", valorRefeicao: 0, ativo: true };
  const custoVazio = {
    descricao: "",
    categoria: "Operacional",
    valor: 0,
    dataCusto: hoje(),
  };
  const [fn, setFn] = useState<any>({ nome: "", setor: "", ativo: true });
  const [fo, setFo] = useState<any>({
    nome: "",
    valorRefeicao: 0,
    ativo: true,
  });
  const [cu, setCu] = useState<any>({
    descricao: "",
    categoria: "Operacional",
    valor: 0,
    dataCusto: hoje(),
  });
  const [deleteTarget, setDeleteTarget] = useState<any>(null);
  const mf = trpc.alimentacao.salvarFuncionario.useMutation({
    onSuccess: async () => {
      setFn(funcionarioVazio);
      await concluir();
      toast.success("Funcionário salvo.");
    },
    onError: error => toast.error(error.message),
  });
  const mo = trpc.alimentacao.salvarFornecedor.useMutation({
    onSuccess: async () => {
      setFo(fornecedorVazio);
      await concluir();
      toast.success("Fornecedor salvo.");
    },
    onError: error => toast.error(error.message),
  });
  const mc = trpc.alimentacao.salvarCusto.useMutation({
    onSuccess: async () => {
      setCu(custoVazio);
      await concluir();
      toast.success("Custo salvo.");
    },
    onError: error => toast.error(error.message),
  });
  const excluirFuncionario = trpc.alimentacao.excluirFuncionario.useMutation({
    onSuccess: async resultado => {
      setDeleteTarget(null);
      await concluir();
      toast.success(
        resultado.tipoExclusao === "logica"
          ? "Funcionário excluído. O histórico foi preservado."
          : "Funcionário excluído."
      );
    },
    onError: error => toast.error(error.message),
  });
  const excluirFornecedor = trpc.alimentacao.excluirFornecedor.useMutation({
    onSuccess: async resultado => {
      setDeleteTarget(null);
      await concluir();
      toast.success(
        resultado.tipoExclusao === "logica"
          ? "Fornecedor excluído. O histórico foi preservado."
          : "Fornecedor excluído."
      );
    },
    onError: error => toast.error(error.message),
  });
  const excluirCusto = trpc.alimentacao.excluirCusto.useMutation({
    onSuccess: async () => {
      setDeleteTarget(null);
      await concluir();
      toast.success("Custo extra excluído.");
    },
    onError: error => toast.error(error.message),
  });
  return (
    <section className="food-content">
      <div className="food-panels cad-panels">
        <article>
          <h2>Funcionário</h2>
          <label>
            Nome
            <input
              value={fn.nome}
              onChange={e => setFn({ ...fn, nome: e.target.value })}
            />
          </label>
          <label>
            Setor
            <input
              value={fn.setor}
              onChange={e => setFn({ ...fn, setor: e.target.value })}
            />
          </label>
          <label className="cad-active-field">
            <input
              type="checkbox"
              checked={fn.ativo}
              onChange={e => setFn({ ...fn, ativo: e.target.checked })}
            />
            Cadastro ativo
          </label>
          <div className="cad-form-actions">
            {fn.id && (
              <button type="button" onClick={() => setFn(funcionarioVazio)}>
                <X /> Cancelar
              </button>
            )}
            <button
              type="button"
              className="primary"
              disabled={mf.isPending || !acesso.can("alimentacao", fn.id ? "update" : "create")}
              onClick={() => mf.mutate(fn)}
            >
              <Save /> {fn.id ? "Atualizar" : "Salvar"}
            </button>
          </div>
          {(data?.funcionarios || []).map((x: any) => (
            <div className="rank" key={x.id}>
              <span>
                {x.nome}
                <small>
                  {x.setor} · {x.ativo ? "Ativo" : "Inativo"}
                </small>
              </span>
              <span className="cad-row-actions history-actions">
                <button
                  type="button"
                  className="history-action-button"
                  title="Editar funcionário"
                  aria-label="Editar funcionário"
                  onClick={() => setFn({ ...x, ativo: Boolean(x.ativo) })}
                >
                  <Pencil />
                </button>
                <button
                  type="button"
                  className="history-action-button danger"
                  title="Excluir funcionário"
                  aria-label="Excluir funcionário"
                  onClick={() =>
                    setDeleteTarget({ tipo: "funcionario", item: x })
                  }
                >
                  <Trash2 />
                </button>
              </span>
            </div>
          ))}
        </article>
        <article>
          <h2>Fornecedor</h2>
          <label>
            Nome
            <input
              value={fo.nome}
              onChange={e => setFo({ ...fo, nome: e.target.value })}
            />
          </label>
          <label>
            Valor da refeição
            <input
              type="number"
              step=".01"
              value={fo.valorRefeicao}
              onChange={e =>
                setFo({ ...fo, valorRefeicao: Number(e.target.value) })
              }
            />
          </label>
          <label className="cad-active-field">
            <input
              type="checkbox"
              checked={fo.ativo}
              onChange={e => setFo({ ...fo, ativo: e.target.checked })}
            />
            Cadastro ativo
          </label>
          <div className="cad-form-actions">
            {fo.id && (
              <button type="button" onClick={() => setFo(fornecedorVazio)}>
                <X /> Cancelar
              </button>
            )}
            <button
              type="button"
              className="primary"
              disabled={mo.isPending || !acesso.can("alimentacao", fo.id ? "update" : "create")}
              onClick={() => mo.mutate(fo)}
            >
              <Save /> {fo.id ? "Atualizar" : "Salvar"}
            </button>
          </div>
          {(data?.fornecedores || []).map((x: any) => (
            <div className="rank" key={x.id}>
              <span>
                {x.nome}
                <small>
                  {moeda(x.valorRefeicao)} · {x.ativo ? "Ativo" : "Inativo"}
                </small>
              </span>
              <span className="cad-row-actions history-actions">
                <button
                  type="button"
                  className="history-action-button"
                  title="Editar fornecedor"
                  aria-label="Editar fornecedor"
                  onClick={() =>
                    setFo({
                      ...x,
                      valorRefeicao: Number(x.valorRefeicao),
                      ativo: Boolean(x.ativo),
                    })
                  }
                >
                  <Pencil />
                </button>
                <button
                  type="button"
                  className="history-action-button danger"
                  title="Excluir fornecedor"
                  aria-label="Excluir fornecedor"
                  onClick={() =>
                    setDeleteTarget({ tipo: "fornecedor", item: x })
                  }
                >
                  <Trash2 />
                </button>
              </span>
            </div>
          ))}
        </article>
        <article>
          <h2>Custo extra</h2>
          <label>
            Descrição
            <input
              value={cu.descricao}
              onChange={e => setCu({ ...cu, descricao: e.target.value })}
            />
          </label>
          <label>
            Categoria
            <input
              value={cu.categoria}
              onChange={e => setCu({ ...cu, categoria: e.target.value })}
            />
          </label>
          <div className="form-grid">
            <label>
              Valor
              <input
                type="number"
                step=".01"
                value={cu.valor}
                onChange={e => setCu({ ...cu, valor: Number(e.target.value) })}
              />
            </label>
            <label>
              Data
              <input
                type="date"
                value={cu.dataCusto}
                onChange={e => setCu({ ...cu, dataCusto: e.target.value })}
              />
            </label>
          </div>
          <div className="cad-form-actions">
            {cu.id && (
              <button type="button" onClick={() => setCu(custoVazio)}>
                <X /> Cancelar
              </button>
            )}
            <button
              type="button"
              className="primary"
              disabled={mc.isPending || !acesso.can("alimentacao", cu.id ? "update" : "create")}
              onClick={() => mc.mutate(cu)}
            >
              <Save /> {cu.id ? "Atualizar" : "Salvar"}
            </button>
          </div>
          {(data?.custos || []).map((x: any) => (
            <div className="rank" key={x.id}>
              <span>
                {x.descricao}
                <small>
                  {x.categoria} · {dataBR(x.dataCusto)}
                </small>
              </span>
              <span className="cad-cost-actions">
                <b>{moeda(x.valor)}</b>
                <span className="cad-row-actions history-actions">
                  <button
                    type="button"
                    className="history-action-button"
                    title="Editar custo extra"
                    aria-label="Editar custo extra"
                    onClick={() =>
                      setCu({
                        ...x,
                        valor: Number(x.valor),
                        dataCusto: String(x.dataCusto).slice(0, 10),
                      })
                    }
                  >
                    <Pencil />
                  </button>
                  <button
                    type="button"
                    className="history-action-button danger"
                    title="Excluir custo extra"
                    aria-label="Excluir custo extra"
                    onClick={() => setDeleteTarget({ tipo: "custo", item: x })}
                  >
                    <Trash2 />
                  </button>
                </span>
              </span>
            </div>
          ))}
        </article>
      </div>
      <SapDoubleConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={open => {
          if (!open) setDeleteTarget(null);
        }}
        title="Confirmar exclusão de cadastro"
        description="Esta ação vai excluir o cadastro selecionado do Controle de Alimentação."
        finalDescription="Confirmação final: depois de continuar, o cadastro será excluído."
        details={[
          {
            label: "Tipo",
            value:
              deleteTarget?.tipo === "funcionario"
                ? "Funcionário"
                : deleteTarget?.tipo === "fornecedor"
                  ? "Fornecedor"
                  : "Custo extra",
          },
          {
            label: "Cadastro",
            value:
              deleteTarget?.item?.nome || deleteTarget?.item?.descricao || "-",
          },
        ]}
        isPending={
          excluirFuncionario.isPending ||
          excluirFornecedor.isPending ||
          excluirCusto.isPending
        }
        onConfirm={() => {
          const id = Number(deleteTarget?.item?.id);
          if (!id) return;
          if (deleteTarget.tipo === "funcionario") {
            excluirFuncionario.mutate({
              id,
              motivo: "Exclusão confirmada pelo usuário em duas etapas.",
            });
          } else if (deleteTarget.tipo === "fornecedor") {
            excluirFornecedor.mutate({
              id,
              motivo: "Exclusão confirmada pelo usuário em duas etapas.",
            });
          } else {
            excluirCusto.mutate({
              id,
              motivo: "Exclusão confirmada pelo usuário em duas etapas.",
            });
          }
        }}
      />
    </section>
  );
}

function Relatorios({ cad, rows, filtros, setFiltros, relatorio }: any) {
  const acesso = usePermissions();
  const podeExportar = acesso.can("alimentacao", "export");
  const [rascunho, setRascunho] = useState<any>({ ...filtros });
  const [tipoRelatorio, setTipoRelatorio] = useState("funcionario");
  const pdf = trpc.alimentacao.exportarPdf.useMutation();
  const configuracoes: Record<
    string,
    {
      titulo: string;
      rotulo: string;
      chave: (row: any) => string;
      modo: "quantidade" | "total";
    }
  > = {
    funcionario: {
      titulo: "Alimentações por funcionário",
      rotulo: "Funcionário",
      chave: row => row.funcionario,
      modo: "quantidade",
    },
    fornecedor: {
      titulo: "Custo por fornecedor",
      rotulo: "Fornecedor",
      chave: row => row.fornecedor,
      modo: "total",
    },
    mensal: {
      titulo: "Custo mensal com alimentação",
      rotulo: "Mês",
      chave: row => String(row.dataRefeicao).slice(0, 7),
      modo: "total",
    },
    setor: {
      titulo: "Custo por setor",
      rotulo: "Setor",
      chave: row => row.setor,
      modo: "total",
    },
    tipo: {
      titulo: "Custo por tipo de alimentação",
      rotulo: "Tipo",
      chave: row => row.tipo,
      modo: "total",
    },
    custos_extras: {
      titulo: "Custos extras dos grupos",
      rotulo: "Data",
      chave: row => row.dataRefeicao,
      modo: "total",
    },
  };
  const config = configuracoes[tipoRelatorio];
  const custosExtrasDetalhados = useMemo(
    () => detalharCustosExtrasAlimentacao(rows),
    [rows]
  );
  const dados = useMemo(() => {
    if (tipoRelatorio === "custos_extras") {
      return agruparCustosExtrasPorData(custosExtrasDetalhados);
    }
    const grupos = new Map<
      string,
      { nome: string; quantidade: number; total: number }
    >();
    rows.forEach((row: any) => {
      const nome = config.chave(row) || "Não informado";
      const atual = grupos.get(nome) || { nome, quantidade: 0, total: 0 };
      atual.quantidade += Number(row.quantidade || 0);
      atual.total += Number(row.valorTotal || 0);
      grupos.set(nome, atual);
    });
    const agrupados = Array.from(grupos.values());
    return tipoRelatorio === "mensal"
      ? agrupados.sort((a, b) => b.nome.localeCompare(a.nome))
      : agrupados.sort((a, b) => b[config.modo] - a[config.modo]);
  }, [rows, tipoRelatorio, custosExtrasDetalhados]);
  const dadosGrafico = useMemo(
    () =>
      tipoRelatorio === "mensal"
        ? [...dados].sort((a, b) => a.nome.localeCompare(b.nome))
        : dados,
    [dados, tipoRelatorio]
  );
  const totalQuantidade = useMemo(
    () => dados.reduce((s, x) => s + x.quantidade, 0),
    [dados]
  );
  const totalValor = useMemo(
    () => dados.reduce((s, x) => s + x.total, 0),
    [dados]
  );
  const totalFornecedoresCustosExtras = useMemo(
    () => new Set(custosExtrasDetalhados.map(item => item.fornecedor)).size,
    [custosExtrasDetalhados]
  );
  const aplicarFiltros = (event: React.FormEvent) => {
    event.preventDefault();
    if (rascunho.inicio && rascunho.fim && rascunho.inicio > rascunho.fim) {
      toast.error("A data inicial não pode ser posterior à data final.");
      return;
    }
    setFiltros(
      Object.fromEntries(
        Object.entries(rascunho).filter(
          ([, value]) => value !== "" && value !== undefined
        )
      )
    );
  };
  const nomeFiltro = (lista: any[], id: unknown) =>
    lista.find(x => x.id === Number(id))?.nome || "Todos";
  const resumoFiltros = `Período: ${filtros.inicio || "início"} até ${filtros.fim || "hoje"} | Fornecedor: ${nomeFiltro(cad?.fornecedores || [], filtros.fornecedorId)} | Funcionário: ${nomeFiltro(cad?.funcionarios || [], filtros.funcionarioId)} | Setor: ${filtros.setor || "Todos"} | Tipo: ${filtros.tipo || "Todos"}`;
  const tabelaHtml =
    tipoRelatorio === "custos_extras"
      ? custosExtrasDetalhados
          .map(
            item =>
              `<tr><td>${escapeHtml(dataBR(item.dataRefeicao))}</td><td>${escapeHtml(item.fornecedor)}</td><td>${escapeHtml(item.numeroNota)}</td><td>${escapeHtml(item.tipo)}</td><td>${item.quantidadeRefeicoes}</td><td>${escapeHtml(item.funcionarios.join(", "))}</td><td>${escapeHtml(item.setores.join(", "))}</td><td>${escapeHtml(item.observacao)}</td><td>${item.valorExtra.toFixed(2)}</td></tr>`
          )
          .join("")
      : dados
          .map(
            x =>
              `<tr><td>${escapeHtml(x.nome)}</td><td>${x.quantidade}</td><td>${x.total.toFixed(2)}</td></tr>`
          )
          .join("");
  const exportar = () => {
    const cabecalho =
      tipoRelatorio === "custos_extras"
        ? "<tr><th>Data</th><th>Fornecedor</th><th>Número da nota</th><th>Tipo</th><th>Refeições</th><th>Funcionários</th><th>Setores</th><th>Observação</th><th>Custo extra</th></tr>"
        : `<tr><th>${escapeHtml(config.rotulo)}</th><th>Quantidade</th><th>Total</th></tr>`;
    const rodape =
      tipoRelatorio === "custos_extras"
        ? `<tr><th colspan="8">Total geral (${custosExtrasDetalhados.length} grupos)</th><th>${totalValor.toFixed(2)}</th></tr>`
        : `<tr><th>Total geral</th><th>${totalQuantidade}</th><th>${totalValor.toFixed(2)}</th></tr>`;
    const html = `<meta charset="utf-8"><h2>${escapeHtml(config.titulo)}</h2><p>${escapeHtml(resumoFiltros)}</p><table>${cabecalho}${tabelaHtml}${rodape}</table>`;
    const url = URL.createObjectURL(
      new Blob([html], { type: "application/vnd.ms-excel;charset=utf-8" })
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "relatorio-alimentacao.xls";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const imprimir = () => {
    const preview = window.open("", "_blank");
    pdf.mutate(
      {
        filtros: Object.fromEntries(
          Object.entries(filtros).filter(
            ([, value]) => value !== "" && value !== undefined
          )
        ),
        tipoRelatorio: tipoRelatorio as
          | "funcionario"
          | "fornecedor"
          | "mensal"
          | "setor"
          | "tipo"
          | "custos_extras",
      },
      {
        onSuccess: result => {
          const bytes = Uint8Array.from(atob(result.base64), char =>
            char.charCodeAt(0)
          );
          const url = URL.createObjectURL(
            new Blob([bytes], { type: "application/pdf" })
          );
          if (preview) preview.location.href = url;
          else {
            const link = document.createElement("a");
            link.href = url;
            link.download = result.filename;
            link.click();
          }
          window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        },
        onError: error => {
          preview?.close();
          toast.error(`Erro ao gerar PDF: ${error.message}`);
        },
      }
    );
  };
  return (
    <section className="food-content report-page">
      <form className="report-filters" onSubmit={aplicarFiltros}>
        <label>
          Tipo de relatório
          <select
            value={tipoRelatorio}
            onChange={e => setTipoRelatorio(e.target.value)}
          >
            <option value="funcionario">Alimentações por funcionário</option>
            <option value="fornecedor">Custo por fornecedor</option>
            <option value="mensal">Custo mensal</option>
            <option value="setor">Custo por setor</option>
            <option value="tipo">Custo por tipo</option>
            <option value="custos_extras">Custos extras dos grupos</option>
          </select>
        </label>
        <label>
          Início
          <input
            type="date"
            value={rascunho.inicio || ""}
            onChange={e => setRascunho({ ...rascunho, inicio: e.target.value })}
          />
        </label>
        <label>
          Fim
          <input
            type="date"
            value={rascunho.fim || ""}
            onChange={e => setRascunho({ ...rascunho, fim: e.target.value })}
          />
        </label>
        <label>
          Fornecedor
          <select
            value={rascunho.fornecedorId || ""}
            onChange={e =>
              setRascunho({
                ...rascunho,
                fornecedorId: Number(e.target.value) || undefined,
              })
            }
          >
            <option value="">Todos</option>
            {(cad?.fornecedores || []).map((x: any) => (
              <option key={x.id} value={x.id}>
                {x.nome}
              </option>
            ))}
          </select>
        </label>
        <label>
          Funcionário
          <select
            value={rascunho.funcionarioId || ""}
            onChange={e =>
              setRascunho({
                ...rascunho,
                funcionarioId: Number(e.target.value) || undefined,
              })
            }
          >
            <option value="">Todos</option>
            {(cad?.funcionarios || []).map((x: any) => (
              <option key={x.id} value={x.id}>
                {x.nome}
              </option>
            ))}
          </select>
        </label>
        <label>
          Setor
          <select
            value={rascunho.setor || ""}
            onChange={e =>
              setRascunho({ ...rascunho, setor: e.target.value || undefined })
            }
          >
            <option value="">Todos</option>
            {Array.from(
              new Set(
                (cad?.funcionarios || []).map((x: any) => String(x.setor))
              )
            )
              .sort()
              .map((setor: any) => (
                <option key={setor} value={setor}>
                  {setor}
                </option>
              ))}
          </select>
        </label>
        <label>
          Tipo
          <select
            value={rascunho.tipo || ""}
            onChange={e =>
              setRascunho({ ...rascunho, tipo: e.target.value || undefined })
            }
          >
            <option value="">Todos</option>
            <option value="cafe">Café</option>
            <option value="almoco">Almoço</option>
            <option value="jantar">Jantar</option>
            <option value="lanche">Lanche</option>
          </select>
        </label>
        <div className="report-actions">
          <button className="primary" type="submit">
            Gerar relatório
          </button>
          <button type="button" onClick={exportar} disabled={!podeExportar || !relatorio.isSuccess || relatorio.isFetching}>
            <Download /> Excel
          </button>
          <button type="button" onClick={imprimir} disabled={!podeExportar || !relatorio.isSuccess || relatorio.isFetching || pdf.isPending}>
            <Download /> {pdf.isPending ? "Gerando PDF..." : "PDF/Imprimir"}
          </button>
        </div>
      </form>
      {relatorio.isFetching && <p role="status">Consultando relatório...</p>}
      {relatorio.isError && <p role="alert">Não foi possível carregar o relatório. {relatorio.error.message} <button type="button" onClick={() => void relatorio.refetch()}>Tentar novamente</button></p>}
      <div className="report-metrics">
        <article>
          <small>
            {tipoRelatorio === "custos_extras"
              ? "Grupos com custo extra"
              : "Total de alimentações"}
          </small>
          <strong>{totalQuantidade.toLocaleString("pt-BR")}</strong>
        </article>
        <article>
          <small>
            {tipoRelatorio === "custos_extras"
              ? "Total de custos extras"
              : "Valor total"}
          </small>
          <strong>{moeda(totalValor)}</strong>
        </article>
        <article>
          <small>
            {tipoRelatorio === "custos_extras"
              ? "Fornecedores listados"
              : `${config.rotulo}s listados`}
          </small>
          <strong>
            {tipoRelatorio === "custos_extras"
              ? totalFornecedoresCustosExtras
              : dados.length}
          </strong>
        </article>
      </div>
      <section className="report-chart">
        <h2>{config.titulo}</h2>
        <p>{resumoFiltros}</p>
        {dadosGrafico.length > 20 && (
          <small className="chart-hint">
            ↔ Use a barra do gráfico para visualizar os demais registros.
          </small>
        )}
        <div className="chart-scroll">
          <div
            className="chart-canvas"
            style={{ width: Math.max(760, dadosGrafico.length * 52) }}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={dadosGrafico}
                margin={{ top: 12, right: 18, left: 12, bottom: 62 }}
              >
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis
                  dataKey="nome"
                  angle={-38}
                  textAnchor="end"
                  interval={0}
                  height={68}
                />
                <YAxis
                  width={72}
                  tickFormatter={value =>
                    config.modo === "total"
                      ? `R$ ${Number(value).toLocaleString("pt-BR")}`
                      : Number(value).toLocaleString("pt-BR")
                  }
                />
                <Tooltip
                  formatter={(value: any) =>
                    config.modo === "total"
                      ? moeda(value)
                      : Number(value).toLocaleString("pt-BR")
                  }
                />
                <Bar
                  dataKey={config.modo}
                  name={config.modo === "total" ? "Valor" : "Quantidade"}
                  fill="#d99b00"
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>
      <section className="report-data">
        <h2>Dados do relatório</h2>
        <TableViewport className="table-wrap">
          <table
            className={
              tipoRelatorio === "custos_extras"
                ? "extra-cost-report-table"
                : undefined
            }
          >
            <thead>
              {tipoRelatorio === "custos_extras" ? (
                <tr>
                  <th>Data</th>
                  <th>Fornecedor</th>
                  <th>Nº nota</th>
                  <th>Tipo</th>
                  <th>Refeições</th>
                  <th>Funcionários</th>
                  <th>Setores</th>
                  <th>Observação</th>
                  <th>Custo extra</th>
                </tr>
              ) : (
                <tr>
                  <th>{config.rotulo}</th>
                  <th>Qtd.</th>
                  <th>Total</th>
                </tr>
              )}
            </thead>
            <tbody>
              {tipoRelatorio === "custos_extras" &&
              custosExtrasDetalhados.length ? (
                custosExtrasDetalhados.map(item => (
                  <tr key={item.id}>
                    <td>{dataBR(item.dataRefeicao)}</td>
                    <td>{item.fornecedor}</td>
                    <td>{item.numeroNota}</td>
                    <td>{item.tipo}</td>
                    <td>{item.quantidadeRefeicoes.toLocaleString("pt-BR")}</td>
                    <td className="report-long-text">
                      {item.funcionarios.join(", ") || "Não informado"}
                    </td>
                    <td className="report-long-text">
                      {item.setores.join(", ") || "Não informado"}
                    </td>
                    <td className="report-long-text">{item.observacao}</td>
                    <td>{moeda(item.valorExtra)}</td>
                  </tr>
                ))
              ) : tipoRelatorio !== "custos_extras" && dados.length ? (
                dados.map(x => (
                  <tr key={x.nome}>
                    <td>{x.nome}</td>
                    <td>{x.quantidade.toLocaleString("pt-BR")}</td>
                    <td>{moeda(x.total)}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={tipoRelatorio === "custos_extras" ? 9 : 3}>
                    Sem dados no período selecionado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </TableViewport>
      </section>
    </section>
  );
}
