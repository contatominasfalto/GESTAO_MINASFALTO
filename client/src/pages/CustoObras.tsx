import { trpc } from "@/lib/trpc";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import SapDoubleConfirmDialog from "@/components/SapDoubleConfirmDialog";
import { useAuth } from "@/_core/hooks/useAuth";
import { AlertTriangle, ArrowLeft, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, FileSpreadsheet, FileText, Flag, Link2, Pencil, Plus, RefreshCw, Save, Search, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import minasfaltoLogo from "@/assets/minasfalto-logo.jpg";

type SortDirection = "asc" | "desc";
type SortColumn =
  | "pedido"
  | "dataPedido"
  | "cliente"
  | "status"
  | "totalPedido"
  | "saldo";

type DespesasSortColumn =
  | "id"
  | "codigoFornecedorCliente"
  | "fornecedorCliente"
  | "numeroDocumento"
  | "tipoConta"
  | "tipoDocumento"
  | "dataEmissao"
  | "dataVencimento"
  | "valorTotalDocumento"
  | "complemento"
  | "observacoesAprovacao"
  | "vinculado";

type ActiveTab = "pedidos" | "tabela";
type CostCategory = "Custo" | "Despesa" | "Outros";
type RevenueStatus = "Nfe" | "Faturamento Direto" | "Outros";
type ChronologicalGroupKey = "receitas" | "despesas" | "impostos" | "custos";

type ChronologicalItem = {
  id: string;
  doc: string;
  date: string;
  value: number;
  description: string;
};

type ChronologicalGroup = {
  key: ChronologicalGroupKey;
  label: string;
  total: number;
  items: ChronologicalItem[];
};

type ChronologicalMonth = {
  key: string;
  label: string;
  order: number;
  saldo: number;
  groups: Record<ChronologicalGroupKey, ChronologicalGroup>;
};

type ChronologicalYear = {
  key: string;
  label: string;
  order: number;
  months: ChronologicalMonth[];
};

type ChronologicalAllocationItem = {
  key: string;
  itemTipo: "receita" | "despesa" | "custo";
  itemId: number;
  grupo: string;
  doc: string;
  descricao: string;
  valor: number;
  originalDate: string;
  originalMonth: string;
  currentDate: string;
  currentMonth: string;
};

type PaginationState = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

const numberValue = (value: unknown) => Number(value) || 0;
const parseMoneyInput = (value: unknown) => {
  const text = String(value ?? "0").trim();
  if (!text) return 0;
  if (text.includes(",")) {
    return Number(text.replace(/\./g, "").replace(",", ".")) || 0;
  }
  return Number(text) || 0;
};
const parsePercentInput = (value: unknown) => Number(String(value || "0").replace(",", ".")) || 0;
const moneyInputValue = (value: unknown) => String(value ?? "0");
const categoryOptions: CostCategory[] = ["Custo", "Despesa", "Outros"];
const matchesSearch = (values: unknown[], search: string) => {
  const needle = search.trim().toLowerCase();
  if (!needle) return true;
  return values.some((value) => String(value ?? "").toLowerCase().includes(needle));
};

const formatCurrency = (value: unknown) =>
  new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(numberValue(value));

const getReceitaValor = (receita: any) => numberValue(receita?.valorTotalDocumento ?? receita?.valor);
const getReceitaDate = (receita: any) => receita?.dataVencimento || receita?.dataEmissao || receita?.data || "";
const getReceitaStatusLabel = (receita: any) =>
  receita?.status === "Outros" ? receita?.tipoReceitaOutros || "Outros" : receita?.status || "";
const escapeExcelValue = (value: unknown) => String(value ?? "")
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");
const buildExcelSheet = (name: string, rows: unknown[][]) => `
  <Worksheet ss:Name="${escapeExcelValue(name)}">
    <Table>
      ${rows.map((row) => `
        <Row>
          ${row.map((cell) => `
            <Cell><Data ss:Type="String">${escapeExcelValue(cell)}</Data></Cell>
          `).join("")}
        </Row>
      `).join("")}
    </Table>
  </Worksheet>
`;
const buildExcelWorkbook = (sheets: Array<{ name: string; rows: unknown[][] }>) => `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook
  xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:o="urn:schemas-microsoft-com:office:office"
  xmlns:x="urn:schemas-microsoft-com:office:excel"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:html="http://www.w3.org/TR/REC-html40">
  ${sheets.map((sheet) => buildExcelSheet(sheet.name, sheet.rows)).join("")}
</Workbook>`;
const isNegativeAmount = (value: unknown) => value !== null && value !== undefined && value !== "" && numberValue(value) < 0;

const formatDateTime = (value: unknown) => {
  if (!value) return "Nao disponivel";
  const date = new Date(value as string | number | Date);
  if (Number.isNaN(date.getTime())) return "Nao disponivel";
  return date.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const formatDateBR = (value: unknown) => {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const isoDate = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoDate) {
    const [, year, month, day] = isoDate;
    return `${day}/${month}/${year}`;
  }
  const brDate = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brDate) return text;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  return date.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
};

const getDateInputValue = (value: unknown) => {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const isoDate = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoDate) {
    const [, year, month, day] = isoDate;
    return `${year}-${month}-${day}`;
  }
  const brDate = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brDate) {
    const [, day, month, year] = brDate;
    return `${year}-${month}-${day}`;
  }
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

const parseDateValue = (value: unknown) => {
  const text = String(value || "").trim();
  if (!text) return 0;
  const brDate = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brDate) {
    const [, day, month, year] = brDate;
    return new Date(Number(year), Number(month) - 1, Number(day)).getTime();
  }
  const timestamp = new Date(text).getTime();
  return Number.isNaN(timestamp) ? 0 : timestamp;
};

const monthLabels = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

const getMonthBucket = (value: unknown) => {
  const text = String(value || "").trim();
  if (!text) {
    return { key: "sem-data", label: "Sem data", order: 999999 };
  }

  const monthOnly = text.match(/^(\d{4})-(\d{2})$/);
  if (monthOnly) {
    const [, year, month] = monthOnly;
    const monthIndex = Number(month) - 1;
    return {
      key: `${year}-${month}`,
      label: `${monthLabels[monthIndex] || month}/${String(year).slice(-2)}`,
      order: Number(year) * 100 + Number(month),
    };
  }

  const isoDate = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoDate) {
    const [, year, month] = isoDate;
    const monthIndex = Number(month) - 1;
    return {
      key: `${year}-${month}`,
      label: `${monthLabels[monthIndex] || month}/${String(year).slice(-2)}`,
      order: Number(year) * 100 + Number(month),
    };
  }

  const brDate = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brDate) {
    const [, , month, year] = brDate;
    const monthIndex = Number(month) - 1;
    return {
      key: `${year}-${month}`,
      label: `${monthLabels[monthIndex] || month}/${String(year).slice(-2)}`,
      order: Number(year) * 100 + Number(month),
    };
  }

  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    return { key: "sem-data", label: "Sem data", order: 999999 };
  }

  const month = date.getMonth() + 1;
  return {
    key: `${date.getFullYear()}-${String(month).padStart(2, "0")}`,
    label: `${monthLabels[month - 1]}/${String(date.getFullYear()).slice(-2)}`,
    order: date.getFullYear() * 100 + month,
  };
};

const getMonthInputValue = (value: unknown) => {
  const bucket = getMonthBucket(value);
  if (/^\d{4}-\d{2}$/.test(bucket.key)) return bucket.key;
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
};

const getDateInputFromMonth = (value: string) => {
  if (/^\d{4}-\d{2}$/.test(value)) return `${value}-01`;
  return "";
};

const getMonthInputFromDate = (value: string) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.slice(0, 7);
  return "";
};

const getYearKeyFromMonth = (value: string) => {
  if (/^\d{4}-\d{2}$/.test(value)) return value.slice(0, 4);
  return "sem-data";
};

const compareText = (left: unknown, right: unknown) =>
  String(left || "").localeCompare(String(right || ""), "pt-BR", {
    numeric: true,
    sensitivity: "base",
  });

const sortValue = (pedido: any, column: SortColumn) => {
  if (column === "dataPedido") return parseDateValue(pedido[column]);
  if (["totalPedido", "saldo"].includes(column)) {
    return numberValue(pedido[column]);
  }
  return pedido[column];
};

const tableColumns: { key: SortColumn; label: string; align?: "num" }[] = [
  { key: "pedido", label: "Pedido" },
  { key: "dataPedido", label: "Data Ped." },
  { key: "cliente", label: "Cliente" },
  { key: "status", label: "Status" },
  { key: "totalPedido", label: "Total (R$)", align: "num" },
  { key: "saldo", label: "Saldo (R$)", align: "num" },
];

function PaginationControls({
  page,
  pageSize,
  total,
  totalPages,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [25, 50, 100, 200],
}: PaginationState & {
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  pageSizeOptions?: number[];
}) {
  const firstItem = total === 0 ? 0 : ((page - 1) * pageSize) + 1;
  const lastItem = Math.min(total, page * pageSize);
  const goToPage = (nextPage: number) => {
    onPageChange(Math.min(Math.max(1, nextPage), totalPages));
  };

  return (
    <div className="cost-pagination" aria-label="Paginacao">
      <span className="cost-page-range">
        {firstItem}-{lastItem} de {total}
      </span>
      <Select value={String(pageSize)} onValueChange={(value) => onPageSizeChange(Number(value))}>
        <SelectTrigger className="cost-page-size">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {pageSizeOptions.map((option) => (
            <SelectItem key={option} value={String(option)}>{option}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <button type="button" onClick={() => goToPage(1)} disabled={page <= 1}>
        <ChevronsLeft size={15} />
      </button>
      <button type="button" onClick={() => goToPage(page - 1)} disabled={page <= 1}>
        <ChevronLeft size={15} />
      </button>
      <strong className="cost-page-label">Pagina {page} de {totalPages}</strong>
      <button type="button" onClick={() => goToPage(page + 1)} disabled={page >= totalPages}>
        <ChevronRight size={15} />
      </button>
      <button type="button" onClick={() => goToPage(totalPages)} disabled={page >= totalPages}>
        <ChevronsRight size={15} />
      </button>
    </div>
  );
}

export default function CustoObras({ homologation = false }: { homologation?: boolean }) {
  const [, navigate] = useLocation();
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const [activeTab, setActiveTab] = useState<ActiveTab>(homologation ? "tabela" : "pedidos");
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("TODOS");
  const [despesasSearchTerm, setDespesasSearchTerm] = useState("");
  const [tipoContaFilter, setTipoContaFilter] = useState("TODOS");
  const [somentePagarNaoVinculados, setSomentePagarNaoVinculados] = useState(false);
  const [selectedPedido, setSelectedPedido] = useState<any>(null);
  const [selectedDespesaId, setSelectedDespesaId] = useState<number | string | null>(null);
  const [modalPedido, setModalPedido] = useState<any>(null);
  const [modalResultTab, setModalResultTab] = useState<"geral" | "cronologico">("geral");
  const [chronologicalOpenYears, setChronologicalOpenYears] = useState<Record<string, boolean>>({});
  const [chronologicalOpenGroups, setChronologicalOpenGroups] = useState<Record<string, boolean>>({});
  const [pedidosPage, setPedidosPage] = useState(1);
  const [pedidosPageSize, setPedidosPageSize] = useState(50);
  const [tabelaPage, setTabelaPage] = useState(1);
  const [tabelaPageSize, setTabelaPageSize] = useState(50);
  const [sortColumn, setSortColumn] = useState<SortColumn>("pedido");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const [despesasSortColumn, setDespesasSortColumn] = useState<DespesasSortColumn>("id");
  const [despesasSortDirection, setDespesasSortDirection] = useState<SortDirection>("desc");
  const [financeForm, setFinanceForm] = useState({
    nfes: "0",
    faturamentoDireto: "0",
    valorTotalImposto: "0",
    porcentagemImposto: "17",
  });
  const [manualExpense, setManualExpense] = useState({
    id: null as number | null,
    categoria: "Despesa" as CostCategory,
    justificativaOutros: "",
    codigoFornecedorCliente: "",
    fornecedorCliente: "",
    numeroDocumento: "",
    tipoConta: "",
    tipoDocumento: "",
    dataEmissao: "",
    dataVencimento: "",
    valorTotalDocumento: "",
    complemento: "",
    observacoesAprovacao: "",
  });
  const [manualRevenue, setManualRevenue] = useState({
    id: null as number | null,
    codigoFornecedorCliente: "",
    fornecedorCliente: "",
    numeroDocumento: "",
    status: "Nfe" as RevenueStatus,
    tipoReceitaOutros: "",
    tipoConta: "",
    tipoDocumento: "",
    dataEmissao: "",
    dataVencimento: "",
    valorTotalDocumento: "",
    data: "",
    valor: "",
    descricao: "",
  });
  const [manualExpenseModalOpen, setManualExpenseModalOpen] = useState(false);
  const [manualRevenueModalOpen, setManualRevenueModalOpen] = useState(false);
  const [allocationModalOpen, setAllocationModalOpen] = useState(false);
  const [selectedAllocationYear, setSelectedAllocationYear] = useState<string | null>(null);
  const [allocationDraft, setAllocationDraft] = useState<Record<string, string>>({});
  const [allocationSaveMode, setAllocationSaveMode] = useState<"save" | "reset">("save");
  const [resetAllocationConfirm, setResetAllocationConfirm] = useState<{ step: 1 | 2; yearKey?: string } | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{ type: "receita" | "despesa"; item: any } | null>(null);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [receitaGroupOpen, setReceitaGroupOpen] = useState(false);
  const [custosGroupOpen, setCustosGroupOpen] = useState(false);
  const [impostosGroupOpen, setImpostosGroupOpen] = useState(false);
  const [despesasGroupOpen, setDespesasGroupOpen] = useState(false);
  const [receitaGroupSearch, setReceitaGroupSearch] = useState("");
  const [custosGroupSearch, setCustosGroupSearch] = useState("");
  const [despesasGroupSearch, setDespesasGroupSearch] = useState("");
  const [impostosGroupSearch, setImpostosGroupSearch] = useState("");
  const [linkSearchTerm, setLinkSearchTerm] = useState("");
  const [linkTipoContaFilter, setLinkTipoContaFilter] = useState("TODOS");
  const [linkPage, setLinkPage] = useState(1);
  const [linkPageSize, setLinkPageSize] = useState(25);
  const [linkCategory, setLinkCategory] = useState<CostCategory>("Despesa");
  const [linkJustificativa, setLinkJustificativa] = useState("");
  const pedidosTableRef = useRef<HTMLDivElement | null>(null);
  const despesasTableRef = useRef<HTMLDivElement | null>(null);

  const { data: pedidosResult, error, isLoading, refetch } = trpc.pedidosObras.list.useQuery({
    status: statusFilter,
    search: searchTerm,
    page: pedidosPage,
    pageSize: pedidosPageSize,
  }, { enabled: activeTab === "pedidos" });
  const pedidosPayload = pedidosResult as unknown as
    | { items?: any[]; total?: number; totalPages?: number }
    | any[]
    | undefined;
  const pedidos = Array.isArray(pedidosPayload) ? pedidosPayload : pedidosPayload?.items ?? [];
  const pedidosTotal = Array.isArray(pedidosPayload) ? pedidos.length : pedidosPayload?.total ?? pedidos.length;
  const pedidosTotalPages = Array.isArray(pedidosPayload) ? 1 : pedidosPayload?.totalPages ?? 1;
  const effectiveTipoContaFilter = somentePagarNaoVinculados ? "Pagar" : tipoContaFilter;
  const { data: despesasResult, error: despesasError, isLoading: isLoadingDespesas,
    isFetching: isFetchingDespesas, refetch: refetchDespesas } = trpc.despesasTabelaGeral.list.useQuery({
    tipoConta: effectiveTipoContaFilter,
    search: despesasSearchTerm,
    somenteNaoVinculados: somentePagarNaoVinculados,
    page: tabelaPage,
    pageSize: tabelaPageSize,
    sortBy: despesasSortColumn,
    sortDirection: despesasSortDirection,
  });
  const despesas = despesasResult?.items ?? [];
  const despesasTotal = despesasResult?.total ?? 0;
  const despesasTotalPages = despesasResult?.totalPages ?? 1;
  const { data: ultimaAtualizacao } = trpc.crti.ultimaAtualizacaoObras.useQuery(undefined, { enabled: !homologation });
  const coletaObras = pedidosResult && "coletadoEm" in pedidosResult ? pedidosResult.coletadoEm : null;
  const coletaFinanceira = despesasResult && "coletadoEm" in despesasResult ? despesasResult.coletadoEm : null;
  const modalPedidoId = Number(modalPedido?.id || 0);
  const { data: modalData, isLoading: isLoadingModal } = trpc.pedidosObras.modal.useQuery(
    { pedidoObraId: modalPedidoId },
    { enabled: Boolean(modalPedidoId) },
  );
  const modalDespesas = modalData?.despesas ?? [];
  const modalCustos = modalData?.custos ?? [];
  const modalResultadoAlocacoes = modalData?.resultadoAlocacoes ?? [];
  const { data: availableExpensesResult, isLoading: isLoadingAvailableExpenses } = trpc.pedidosObras.despesasDisponiveis.useQuery(
    {
      pedidoObraId: modalPedidoId || 1,
      tipoConta: linkTipoContaFilter,
      search: linkSearchTerm,
      page: linkPage,
      pageSize: linkPageSize,
    },
    { enabled: Boolean(modalPedidoId && linkModalOpen) },
  );
  const availableExpenses = availableExpensesResult?.items ?? [];
  const availableExpensesTotal = availableExpensesResult?.total ?? 0;
  const availableExpensesTotalPages = availableExpensesResult?.totalPages ?? 1;
  const modalReceitas = modalData?.receitas ?? [];

  const { mutate: sincronizarCustos, isPending: isSyncing } = trpc.crti.sincronizacaoCustosObras.useMutation({
    onSuccess: (data) => {
      if (!data.obras.sucesso || !data.despesas.sucesso || !data.custos.sucesso) {
        const mensagem = !data.obras.sucesso
          ? data.obras.mensagem
          : !data.despesas.sucesso
            ? data.despesas.mensagem
            : data.custos.mensagem;
        toast.error(`CRTI Custos: ${mensagem}`);
        return;
      }
      toast.success(
        `CRTI Custos: obras ${data.obras.pedidosImportados} novos/${data.obras.pedidosAtualizados} atualizados, despesas ${data.despesas.pedidosAtualizados} processadas, custos ${data.custos.pedidosAtualizados} processados`
      );
    },
    onError: (syncError) => toast.error(`Erro ao sincronizar CRTI Custos: ${syncError.message}`),
    onSettled: () => {
      refetch();
      void utils.despesasTabelaGeral.list.invalidate();
      void utils.crti.ultimaAtualizacaoObras.invalidate();
    },
  });

  const invalidateModal = () => {
    if (modalPedidoId) {
      void utils.pedidosObras.modal.invalidate({ pedidoObraId: modalPedidoId });
      void utils.pedidosObras.despesasDisponiveis.invalidate();
      void utils.despesasTabelaGeral.list.invalidate();
      void utils.pedidosObras.list.invalidate();
    }
  };

  const saveFinanceiro = trpc.pedidosObras.saveFinanceiro.useMutation({
    onSuccess: () => {
      toast.success("Dados financeiros salvos");
      invalidateModal();
    },
    onError: (mutationError) => toast.error(`Erro ao salvar dados financeiros: ${mutationError.message}`),
  });

  const createReceita = trpc.pedidosObras.createReceita.useMutation({
    onSuccess: () => {
      toast.success("Receita cadastrada");
      resetManualRevenueForm();
      setManualRevenueModalOpen(false);
      invalidateModal();
    },
    onError: (mutationError) => toast.error(`Erro ao cadastrar receita: ${mutationError.message}`),
  });

  const updateReceita = trpc.pedidosObras.updateReceita.useMutation({
    onSuccess: () => {
      toast.success("Receita atualizada");
      resetManualRevenueForm();
      setManualRevenueModalOpen(false);
      invalidateModal();
    },
    onError: (mutationError) => toast.error(`Erro ao atualizar receita: ${mutationError.message}`),
  });

  const deleteReceita = trpc.pedidosObras.deleteReceita.useMutation({
    onSuccess: () => {
      toast.success("Receita removida");
      invalidateModal();
    },
    onError: (mutationError) => toast.error(`Erro ao remover receita: ${mutationError.message}`),
  });

  const saveResultadoAlocacoes = trpc.pedidosObras.saveResultadoAlocacoes.useMutation({
    onSuccess: () => {
      toast.success(allocationSaveMode === "reset" ? "Realocacoes resetadas" : "Realocacoes salvas");
      invalidateModal();
    },
    onError: (mutationError) => toast.error(`Erro ao salvar realocacoes: ${mutationError.message}`),
  });

  const createDespesaManual = trpc.pedidosObras.createDespesaManual.useMutation({
    onSuccess: () => {
      toast.success("Despesa cadastrada");
      resetManualExpenseForm();
      setManualExpenseModalOpen(false);
      invalidateModal();
    },
    onError: (mutationError) => toast.error(`Erro ao cadastrar despesa: ${mutationError.message}`),
  });

  const updateDespesa = trpc.pedidosObras.updateDespesa.useMutation({
    onSuccess: () => {
      toast.success("Despesa atualizada");
      resetManualExpenseForm();
      setManualExpenseModalOpen(false);
      invalidateModal();
    },
    onError: (mutationError) => toast.error(`Erro ao atualizar despesa: ${mutationError.message}`),
  });

  const deleteDespesa = trpc.pedidosObras.deleteDespesa.useMutation({
    onSuccess: () => {
      toast.success("Despesa removida do pedido");
      invalidateModal();
    },
    onError: (mutationError) => toast.error(`Erro ao remover despesa: ${mutationError.message}`),
  });

  const vincularDespesa = trpc.pedidosObras.vincularDespesa.useMutation({
    onSuccess: () => {
      toast.success("Despesa vinculada ao pedido");
      setLinkModalOpen(false);
      setLinkSearchTerm("");
      setLinkCategory("Despesa");
      setLinkJustificativa("");
      invalidateModal();
    },
    onError: (mutationError) => toast.error(`Erro ao vincular despesa: ${mutationError.message}`),
  });

  const vincularSaidasAutomaticas = trpc.pedidosObras.vincularSaidasAutomaticas.useMutation({
    onSuccess: (data) => {
      toast.success(
        `Vinculo automatico: ${data.vinculadas} vinculada(s), ${data.semPedido} sem pedido encontrado`
      );
      refetch();
      void utils.pedidosObras.list.invalidate();
      void utils.despesasTabelaGeral.list.invalidate();
      void utils.pedidosObras.modal.invalidate();
      void utils.pedidosObras.despesasDisponiveis.invalidate();
    },
    onError: (mutationError) => toast.error(`Erro no vinculo automatico: ${mutationError.message}`),
  });

  const exportarDespesasExcel = trpc.despesasTabelaGeral.exportExcel.useMutation({
    onSuccess: ({ despesas: despesasRows, pedidos: pedidosRows }) => {
      if (!despesasRows.length && !pedidosRows.length) {
        toast.error("Nenhum lancamento para exportar.");
        return;
      }

      const pedidosHeaders = [
        "Pedido",
        "Data Ped.",
        "Cliente",
        "Status",
        "Total (R$)",
        "Saldo (R$)",
      ];
      const despesasHeaders = [
        "Codigo Forn./Cliente",
        "Fornecedor/Cliente",
        "Numero Documento",
        "Tipo Conta",
        "Tipo Documento",
        "Data Emissao",
        "Data Vencimento",
        "Valor Total",
        "Complemento",
        "Observacoes (Aprovacao)",
        "Vinculado",
      ];
      const pedidosSheetRows = [
        pedidosHeaders,
        ...pedidosRows.map((pedido: any) => [
          pedido.pedido,
          pedido.dataPedido,
          pedido.cliente,
          pedido.status,
          formatCurrency(pedido.totalPedido),
          formatCurrency(pedido.saldo),
        ]),
      ];
      const despesasSheetRows = [
        despesasHeaders,
        ...despesasRows.map((despesa: any) => [
          despesa.codigoFornecedorCliente,
          despesa.fornecedorCliente,
          despesa.numeroDocumento,
          despesa.tipoConta,
          despesa.tipoDocumento,
          homologation ? formatDateBR(despesa.dataEmissao) : despesa.dataEmissao,
          homologation ? formatDateBR(despesa.dataVencimento) : despesa.dataVencimento,
          formatCurrency(despesa.valorTotalDocumento),
          despesa.complemento,
          despesa.observacoesAprovacao,
          despesa.vinculado ?? "—",
        ]),
      ];
      const excelContent = buildExcelWorkbook([
        ...(!homologation ? [{ name: "Pedidos Obras", rows: pedidosSheetRows }] : []),
        { name: "Despesas Tabela Geral", rows: despesasSheetRows },
      ]);
      const blob = new Blob([excelContent], { type: "application/vnd.ms-excel;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const today = new Date().toISOString().slice(0, 10);

      link.href = url;
      link.download = `despesas-tabela-geral-${today}.xls`;
      link.click();
      URL.revokeObjectURL(url);
      toast.success(homologation ? `${despesasRows.length} lançamentos exportados.`
        : `${pedidosRows.length} pedido(s) e ${despesasRows.length} despesa(s) exportados.`);
    },
    onError: (mutationError) => toast.error(`Erro ao exportar Excel: ${mutationError.message}`),
  });

  const handleExportarDespesasExcel = () => {
    exportarDespesasExcel.mutate({
      despesas: {
        tipoConta: effectiveTipoContaFilter,
        search: despesasSearchTerm,
        somenteNaoVinculados: somentePagarNaoVinculados,
      },
      pedidos: {
        status: statusFilter,
        search: searchTerm,
      },
    });
  };

  const handleExportarRealocacoesExcel = () => {
    if (allocationItemsForSelectedYear.length === 0) {
      toast.error("Nenhum lancamento para exportar.");
      return;
    }

    const rows = [
      ["Grupo", "Doc", "Descricao", "Valor", "Data Vencimento", "Data realocação"],
      ...allocationItemsForSelectedYear.map((item) => {
        const currentDate = allocationDraft[item.key] || item.currentDate || getDateInputFromMonth(item.currentMonth);
        return [
          item.grupo,
          item.doc,
          item.descricao,
          formatCurrency(item.valor),
          formatDateBR(item.originalDate || getDateInputFromMonth(item.originalMonth)),
          formatDateBR(currentDate),
        ];
      }),
    ];
    const yearLabel = selectedAllocationYear === "sem-data" ? "sem-data" : selectedAllocationYear || "todos";
    const excelContent = buildExcelWorkbook([{ name: `Realocacoes ${yearLabel}`, rows }]);
    const blob = new Blob([excelContent], { type: "application/vnd.ms-excel;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const today = new Date().toISOString().slice(0, 10);

    link.href = url;
    link.download = `realocacoes-pedido-${modalPedido?.pedido || "obra"}-${yearLabel}-${today}.xls`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success(`${allocationItemsForSelectedYear.length} lancamento(s) exportado(s).`);
  };

  const visiblePedidos = useMemo(() => {
    const multiplier = sortDirection === "asc" ? 1 : -1;
    return [...(pedidos as any[])].sort((left, right) => {
      const leftValue = sortValue(left, sortColumn);
      const rightValue = sortValue(right, sortColumn);

      if (typeof leftValue === "number" && typeof rightValue === "number") {
        return (leftValue - rightValue) * multiplier;
      }

      return compareText(leftValue, rightValue) * multiplier;
    });
  }, [pedidos, sortColumn, sortDirection]);

  const currentPedido = selectedPedido ?? visiblePedidos[0] ?? null;
  const currentDespesa = useMemo(() => {
    if (despesas.length === 0) return null;
    return despesas.find((despesa: any) => despesa.id === selectedDespesaId) ?? despesas[0];
  }, [despesas, selectedDespesaId]);

  const totals = useMemo(() => {
    return visiblePedidos.reduce(
      (acc, pedido) => {
        acc.total += numberValue(pedido.totalPedido);
        acc.saldo += numberValue(pedido.saldo);
        return acc;
      },
      { total: 0, saldo: 0 }
    );
  }, [visiblePedidos]);

  const toggleSort = (column: SortColumn) => {
    if (sortColumn === column) {
      setSortDirection((current) => current === "asc" ? "desc" : "asc");
      return;
    }
    setSortColumn(column);
    setSortDirection("asc");
  };

  const handleHeaderSort = (event: React.MouseEvent<HTMLTableSectionElement>) => {
    const header = (event.target as HTMLElement).closest("th");
    if (!header?.parentElement) return;

    const index = Array.from(header.parentElement.children).indexOf(header);
    const column = tableColumns[index]?.key;
    if (column) toggleSort(column);
  };

  const getDefaultDespesasSortDirection = (column: DespesasSortColumn): SortDirection =>
    ["id", "dataEmissao", "dataVencimento", "valorTotalDocumento", "vinculado"].includes(column) ? "desc" : "asc";

  const toggleDespesasSort = (column: DespesasSortColumn) => {
    setTabelaPage(1);
    setSelectedDespesaId(null);

    if (despesasSortColumn === column) {
      setDespesasSortDirection((current) => current === "asc" ? "desc" : "asc");
      return;
    }

    setDespesasSortColumn(column);
    setDespesasSortDirection(getDefaultDespesasSortDirection(column));
  };

  const despesasSortIndicator = (column: DespesasSortColumn) =>
    despesasSortColumn === column ? (despesasSortDirection === "asc" ? " ▲" : " ▼") : "";

  const scrollSelectedRowIntoView = (container: HTMLDivElement | null) => {
    window.requestAnimationFrame(() => {
      const selectedRow = container?.querySelector("tbody tr.selected") as HTMLElement | null;
      selectedRow?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  };

  const openPedidoModal = (pedido: any) => {
    if (homologation) return;
    setSelectedPedido(pedido);
    setReceitaGroupOpen(false);
    setCustosGroupOpen(false);
    setImpostosGroupOpen(false);
    setDespesasGroupOpen(false);
    setReceitaGroupSearch("");
    setCustosGroupSearch("");
    setDespesasGroupSearch("");
    setImpostosGroupSearch("");
    setModalResultTab("geral");
    setChronologicalOpenYears({});
    setChronologicalOpenGroups({});
    setModalPedido(pedido);
  };

  const handlePedidosTableKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.shiftKey && event.key === "ArrowRight") {
      event.preventDefault();
      setPedidosPage((page) => Math.min(page + 1, pedidosTotalPages));
      return;
    }

    if (event.shiftKey && event.key === "ArrowLeft") {
      event.preventDefault();
      setPedidosPage((page) => Math.max(page - 1, 1));
      return;
    }

    if (["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(event.key)) {
      event.preventDefault();
      if (visiblePedidos.length === 0) return;

      const currentIndex = visiblePedidos.findIndex((pedido) => pedido.id === currentPedido?.id);
      const fallbackIndex = currentIndex >= 0 ? currentIndex : 0;
      const nextIndex = event.key === "ArrowDown" || event.key === "ArrowRight"
        ? Math.min(fallbackIndex + 1, visiblePedidos.length - 1)
        : Math.max(fallbackIndex - 1, 0);

      setSelectedPedido(visiblePedidos[nextIndex]);
      scrollSelectedRowIntoView(pedidosTableRef.current);
      return;
    }

    if (event.key === "Enter" && currentPedido) {
      event.preventDefault();
      openPedidoModal(currentPedido);
    }
  };

  const handleDespesasTableKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.shiftKey && event.key === "ArrowRight") {
      event.preventDefault();
      setTabelaPage((page) => Math.min(page + 1, despesasTotalPages));
      return;
    }

    if (event.shiftKey && event.key === "ArrowLeft") {
      event.preventDefault();
      setTabelaPage((page) => Math.max(page - 1, 1));
      return;
    }

    if (!["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(event.key)) return;

    event.preventDefault();
    if (despesas.length === 0) return;

    const currentIndex = despesas.findIndex((despesa: any) => despesa.id === currentDespesa?.id);
    const fallbackIndex = currentIndex >= 0 ? currentIndex : 0;
    const nextIndex = event.key === "ArrowDown" || event.key === "ArrowRight"
      ? Math.min(fallbackIndex + 1, despesas.length - 1)
      : Math.max(fallbackIndex - 1, 0);

    setSelectedDespesaId(despesas[nextIndex].id);
    scrollSelectedRowIntoView(despesasTableRef.current);
  };

  useEffect(() => {
    setPedidosPage(1);
    setSelectedPedido(null);
  }, [searchTerm, statusFilter, pedidosPageSize]);

  useEffect(() => {
    if (!pedidosResult) return;
    if (pedidosPage > pedidosTotalPages) {
      setPedidosPage(pedidosTotalPages);
    }
  }, [pedidosPage, pedidosResult, pedidosTotalPages]);

  useEffect(() => {
    setTabelaPage(1);
    setSelectedDespesaId(null);
  }, [
    despesasSearchTerm,
    effectiveTipoContaFilter,
    somentePagarNaoVinculados,
    tabelaPageSize,
    despesasSortColumn,
    despesasSortDirection,
  ]);

  useEffect(() => {
    if (!despesasResult) return;
    if (tabelaPage > despesasTotalPages) {
      setTabelaPage(despesasTotalPages);
    }
  }, [despesasResult, tabelaPage, despesasTotalPages]);

  useEffect(() => {
    if (activeTab !== "pedidos" || visiblePedidos.length === 0) return;
    if (!selectedPedido || !visiblePedidos.some((pedido) => pedido.id === selectedPedido.id)) {
      setSelectedPedido(visiblePedidos[0]);
    }
  }, [activeTab, selectedPedido, visiblePedidos]);

  useEffect(() => {
    if (activeTab !== "tabela" || despesas.length === 0) return;
    if (!selectedDespesaId || !despesas.some((despesa: any) => despesa.id === selectedDespesaId)) {
      setSelectedDespesaId(despesas[0].id);
    }
  }, [activeTab, despesas, selectedDespesaId]);

  useEffect(() => {
    const financeiro = modalData?.financeiro;
    if (!financeiro) {
      setFinanceForm({
        nfes: "0",
        faturamentoDireto: "0",
        valorTotalImposto: "0",
        porcentagemImposto: "17",
      });
      return;
    }

    setFinanceForm({
      nfes: moneyInputValue(financeiro.nfes),
      faturamentoDireto: moneyInputValue(financeiro.faturamentoDireto),
      valorTotalImposto: moneyInputValue(financeiro.valorTotalImposto),
      porcentagemImposto: moneyInputValue(financeiro.porcentagemImposto ?? "17"),
    });
  }, [modalData?.financeiro]);

  useEffect(() => {
    setLinkPage(1);
  }, [linkSearchTerm, linkTipoContaFilter, linkPageSize]);

  useEffect(() => {
    if (!availableExpensesResult) return;
    if (linkPage > availableExpensesTotalPages) {
      setLinkPage(availableExpensesTotalPages);
    }
  }, [availableExpensesResult, linkPage, availableExpensesTotalPages]);

  const despesasTotals = useMemo(() => {
    return despesas.reduce(
      (acc: { valor: number }, despesa: any) => {
        acc.valor += numberValue(despesa.valorTotalDocumento);
        return acc;
      },
      { valor: 0 }
    );
  }, [despesas]);

  const modalCalculations = useMemo(() => {
    const receita = modalReceitas.reduce((total: number, receitaItem: any) => {
      return total + getReceitaValor(receitaItem);
    }, 0);
    const nfeReceitas = modalReceitas.filter((receitaItem: any) => receitaItem.status === "Nfe");
    const valorTotalImpostoBase = nfeReceitas.reduce((total: number, receitaItem: any) => {
      return total + getReceitaValor(receitaItem);
    }, 0);
    const porcentagemImposto = parsePercentInput(financeForm.porcentagemImposto);
    const valorPorcentagemImposto = valorTotalImpostoBase * (porcentagemImposto / 100);
    const impostos = nfeReceitas.map((receitaItem: any) => ({
      id: receitaItem.id,
      numeroDocumento: receitaItem.numeroDocumento,
      data: getReceitaDate(receitaItem),
      valorImposto: getReceitaValor(receitaItem) * (porcentagemImposto / 100),
    }));
    const totalDespesas = modalDespesas.reduce((total: number, despesa: any) => {
      return total + numberValue(despesa.valorTotalDocumento);
    }, 0);
    const totalCustos = modalCustos.reduce((total: number, custo: any) => {
      return total + numberValue(custo.valorTotal);
    }, 0);

    return {
      receita,
      valorTotalImpostoBase,
      porcentagemImposto,
      valorPorcentagemImposto,
      impostos,
      totalDespesas,
      totalCustos,
      saldo: receita - valorPorcentagemImposto - totalDespesas - totalCustos,
    };
  }, [financeForm, modalCustos, modalDespesas, modalReceitas]);

  const allocationMap = useMemo(() => {
    const map = new Map<string, { mesReferencia: string; dataReferencia: string }>();
    modalResultadoAlocacoes.forEach((item: any) => {
      const mesReferencia = getMonthInputValue(item.mesReferencia);
      map.set(`${item.itemTipo}:${item.itemId}`, {
        mesReferencia,
        dataReferencia: getDateInputValue(item.dataReferencia) || getDateInputValue(item.mesReferencia) || getDateInputFromMonth(mesReferencia),
      });
    });
    return map;
  }, [modalResultadoAlocacoes]);

  const chronologicalAllocationItems = useMemo<ChronologicalAllocationItem[]>(() => {
    const receitas = modalReceitas.map((receita: any) => {
      const key = `receita:${receita.id}`;
      const sourceDate = getReceitaDate(receita);
      const originalDate = getDateInputValue(sourceDate);
      const originalMonth = getMonthInputValue(originalDate || sourceDate);
      const allocation = allocationMap.get(key);
      const allocatedMonth = allocation?.mesReferencia;
      return {
        key,
        itemTipo: "receita" as const,
        itemId: Number(receita.id),
        grupo: "Receita",
        doc: receita.numeroDocumento || "",
        descricao: receita.descricao || getReceitaStatusLabel(receita),
        valor: getReceitaValor(receita),
        originalDate,
        originalMonth,
        currentDate: allocatedMonth ? allocation?.dataReferencia || getDateInputFromMonth(allocatedMonth) : originalDate,
        currentMonth: allocatedMonth || originalMonth,
      };
    });

    const despesas = modalDespesas.map((despesa: any) => {
      const key = `despesa:${despesa.id}`;
      const sourceDate = despesa.dataVencimento || despesa.dataEmissao;
      const originalDate = getDateInputValue(sourceDate);
      const originalMonth = getMonthInputValue(originalDate || sourceDate);
      const allocation = allocationMap.get(key);
      const allocatedMonth = allocation?.mesReferencia;
      return {
        key,
        itemTipo: "despesa" as const,
        itemId: Number(despesa.id),
        grupo: "Despesas",
        doc: despesa.numeroDocumento || "",
        descricao: despesa.complemento || despesa.fornecedorCliente || "",
        valor: numberValue(despesa.valorTotalDocumento),
        originalDate,
        originalMonth,
        currentDate: allocatedMonth ? allocation?.dataReferencia || getDateInputFromMonth(allocatedMonth) : originalDate,
        currentMonth: allocatedMonth || originalMonth,
      };
    });

    const custos = modalCustos.map((custo: any) => {
      const key = `custo:${custo.id}`;
      const originalDate = getDateInputValue(custo.dataEmissao);
      const originalMonth = getMonthInputValue(originalDate || custo.dataEmissao);
      const allocation = allocationMap.get(key);
      const allocatedMonth = allocation?.mesReferencia;
      return {
        key,
        itemTipo: "custo" as const,
        itemId: Number(custo.id),
        grupo: "Custos",
        doc: custo.numeroDocumento || "",
        descricao: custo.complemento || custo.situacao || "",
        valor: numberValue(custo.valorTotal),
        originalDate,
        originalMonth,
        currentDate: allocatedMonth ? allocation?.dataReferencia || getDateInputFromMonth(allocatedMonth) : originalDate,
        currentMonth: allocatedMonth || originalMonth,
      };
    });

    return [...receitas, ...despesas, ...custos].sort((left, right) => {
      const monthOrder = compareText(left.currentMonth, right.currentMonth);
      if (monthOrder !== 0) return monthOrder;
      const groupOrder = compareText(left.grupo, right.grupo);
      if (groupOrder !== 0) return groupOrder;
      return compareText(left.doc, right.doc);
    });
  }, [allocationMap, modalCustos, modalDespesas, modalReceitas]);

  const chronologicalResults = useMemo(() => {
    const createGroups = (): Record<ChronologicalGroupKey, ChronologicalGroup> => ({
      receitas: { key: "receitas", label: "Receita", total: 0, items: [] },
      despesas: { key: "despesas", label: "Despesas", total: 0, items: [] },
      impostos: { key: "impostos", label: "Impostos", total: 0, items: [] },
      custos: { key: "custos", label: "Custos", total: 0, items: [] },
    });

    const months = new Map<string, ChronologicalMonth>();
    const getMonth = (dateValue: unknown) => {
      const bucket = getMonthBucket(dateValue);
      const current = months.get(bucket.key);
      if (current) return current;
      const month: ChronologicalMonth = {
        key: bucket.key,
        label: bucket.label,
        order: bucket.order,
        saldo: 0,
        groups: createGroups(),
      };
      months.set(bucket.key, month);
      return month;
    };

    const addItem = (
      groupKey: ChronologicalGroupKey,
      dateValue: unknown,
      item: ChronologicalItem,
    ) => {
      const month = getMonth(dateValue);
      month.groups[groupKey].items.push(item);
      month.groups[groupKey].total += item.value;
    };

    modalReceitas.forEach((receita: any) => {
      const key = `receita:${receita.id}`;
      const allocation = allocationMap.get(key);
      const sourceDate = getReceitaDate(receita);
      addItem("receitas", allocationMap.get(key)?.mesReferencia || sourceDate, {
        id: `receita-${receita.id}`,
        doc: receita.numeroDocumento || "",
        date: formatDateBR(allocation?.dataReferencia || sourceDate),
        value: getReceitaValor(receita),
        description: receita.descricao || getReceitaStatusLabel(receita),
      });
    });

    modalDespesas.forEach((despesa: any) => {
      const key = `despesa:${despesa.id}`;
      const sourceDate = despesa.dataVencimento || despesa.dataEmissao;
      const allocation = allocationMap.get(key);
      addItem("despesas", allocation?.mesReferencia || sourceDate, {
        id: `despesa-${despesa.id}`,
        doc: despesa.numeroDocumento || "",
        date: formatDateBR(allocation?.dataReferencia || sourceDate),
        value: numberValue(despesa.valorTotalDocumento),
        description: despesa.complemento || despesa.fornecedorCliente || "",
      });
    });

    modalCalculations.impostos.forEach((imposto: any) => {
      const key = `receita:${imposto.id}`;
      const allocation = allocationMap.get(key);
      addItem("impostos", allocation?.mesReferencia || imposto.data, {
        id: `imposto-${imposto.id}`,
        doc: imposto.numeroDocumento || "",
        date: formatDateBR(allocation?.dataReferencia || imposto.data),
        value: numberValue(imposto.valorImposto),
        description: "Imposto sobre Nfe",
      });
    });

    modalCustos.forEach((custo: any) => {
      const key = `custo:${custo.id}`;
      const allocation = allocationMap.get(key);
      addItem("custos", allocation?.mesReferencia || custo.dataEmissao, {
        id: `custo-${custo.id}`,
        doc: custo.numeroDocumento || "",
        date: formatDateBR(allocation?.dataReferencia || custo.dataEmissao),
        value: numberValue(custo.valorTotal),
        description: custo.complemento || custo.situacao || "",
      });
    });

    months.forEach((month) => {
      (Object.keys(month.groups) as ChronologicalGroupKey[]).forEach((groupKey) => {
        month.groups[groupKey].items.sort((left, right) => {
          const dateOrder = parseDateValue(left.date) - parseDateValue(right.date);
          if (dateOrder !== 0) return dateOrder;
          return compareText(left.doc, right.doc);
        });
      });
      month.saldo = month.groups.receitas.total
        - month.groups.despesas.total
        - month.groups.impostos.total
        - month.groups.custos.total;
    });

    return Array.from(months.values()).sort((left, right) => left.order - right.order);
  }, [allocationMap, modalCalculations.impostos, modalCustos, modalDespesas, modalReceitas]);

  const chronologicalYears = useMemo<ChronologicalYear[]>(() => {
    const years = new Map<string, ChronologicalYear>();

    chronologicalResults.forEach((month) => {
      const yearKey = getYearKeyFromMonth(month.key);
      const currentYear = years.get(yearKey);
      const year = currentYear || {
        key: yearKey,
        label: yearKey === "sem-data" ? "Sem data" : `Ano ${yearKey}`,
        order: yearKey === "sem-data" ? 999999 : Number(yearKey),
        months: [],
      };

      year.months.push(month);
      years.set(yearKey, year);
    });

    years.forEach((year) => {
      year.months.sort((left, right) => left.order - right.order);
    });

    return Array.from(years.values()).sort((left, right) => left.order - right.order);
  }, [chronologicalResults]);

  const allocationItemsForSelectedYear = useMemo(() => {
    if (!selectedAllocationYear) return chronologicalAllocationItems;
    return chronologicalAllocationItems.filter((item) => getYearKeyFromMonth(item.currentMonth) === selectedAllocationYear);
  }, [chronologicalAllocationItems, selectedAllocationYear]);

  const filteredModalReceitas = useMemo(() => {
    return modalReceitas.filter((receita: any) => matchesSearch([
      receita.numeroDocumento,
      getReceitaStatusLabel(receita),
      receita.tipoReceitaOutros,
      receita.codigoFornecedorCliente,
      receita.fornecedorCliente,
      receita.tipoConta,
      receita.tipoDocumento,
      formatDateBR(receita.dataEmissao),
      formatDateBR(receita.dataVencimento),
      formatDateBR(receita.data),
      formatCurrency(getReceitaValor(receita)),
      getReceitaValor(receita),
      receita.descricao,
    ], receitaGroupSearch));
  }, [modalReceitas, receitaGroupSearch]);

  const filteredModalDespesas = useMemo(() => {
    return modalDespesas.filter((despesa: any) => matchesSearch([
      despesa.codigoFornecedorCliente,
      despesa.fornecedorCliente,
      despesa.numeroDocumento,
      despesa.tipoConta,
      despesa.tipoDocumento,
      formatDateBR(despesa.dataEmissao),
      formatDateBR(despesa.dataVencimento),
      formatCurrency(despesa.valorTotalDocumento),
      despesa.valorTotalDocumento,
      despesa.complemento,
      despesa.observacoesAprovacao,
      despesa.categoria,
    ], despesasGroupSearch));
  }, [modalDespesas, despesasGroupSearch]);

  const filteredModalCustos = useMemo(() => {
    return modalCustos.filter((custo: any) => matchesSearch([
      custo.numeroDocumento,
      formatDateBR(custo.dataEmissao),
      formatCurrency(custo.valorTotal),
      custo.valorTotal,
      custo.situacao,
      custo.complemento,
    ], custosGroupSearch));
  }, [modalCustos, custosGroupSearch]);

  const filteredModalImpostos = useMemo(() => {
    return modalCalculations.impostos.filter((imposto: any) => matchesSearch([
      imposto.numeroDocumento,
      formatDateBR(imposto.data),
      formatCurrency(imposto.valorImposto),
      imposto.valorImposto,
    ], impostosGroupSearch));
  }, [modalCalculations.impostos, impostosGroupSearch]);

  const getMedicaoPdfUrl = (pedidoNumero: string | number) => {
    const basePath = window.location.pathname.startsWith("/control_pedidos") ? "/control_pedidos" : "";
    return `${basePath}/api/medicao-obras/${pedidoNumero}/pdf`;
  };
  const getCronologicoPdfUrl = (pedidoNumero: string | number, monthKey: string) => {
    const basePath = window.location.pathname.startsWith("/control_pedidos") ? "/control_pedidos" : "";
    return `${basePath}/api/medicao-obras/${pedidoNumero}/cronologico/${monthKey}/pdf`;
  };
  const updateFinanceField = (field: keyof typeof financeForm, value: string) => {
    setFinanceForm((current) => ({ ...current, [field]: value }));
  };

  function resetManualExpenseForm() {
    setManualExpense({
      id: null,
      categoria: "Despesa",
      justificativaOutros: "",
      codigoFornecedorCliente: "",
      fornecedorCliente: "",
      numeroDocumento: "",
      tipoConta: "",
      tipoDocumento: "",
      dataEmissao: "",
      dataVencimento: "",
      valorTotalDocumento: "",
      complemento: "",
      observacoesAprovacao: "",
    });
  }

  const openNewManualExpense = () => {
    resetManualExpenseForm();
    setManualExpenseModalOpen(true);
  };

  const openEditManualExpense = (despesa: any) => {
    setManualExpense({
      id: despesa.id,
      categoria: despesa.categoria || "Despesa",
      justificativaOutros: despesa.justificativaOutros || "",
      codigoFornecedorCliente: despesa.codigoFornecedorCliente || "",
      fornecedorCliente: despesa.fornecedorCliente || "",
      numeroDocumento: despesa.numeroDocumento || "",
      tipoConta: despesa.tipoConta || "",
      tipoDocumento: despesa.tipoDocumento || "",
      dataEmissao: despesa.dataEmissao || "",
      dataVencimento: despesa.dataVencimento || "",
      valorTotalDocumento: moneyInputValue(despesa.valorTotalDocumento),
      complemento: despesa.complemento || "",
      observacoesAprovacao: despesa.observacoesAprovacao || "",
    });
    setManualExpenseModalOpen(true);
  };

  function resetManualRevenueForm() {
    setManualRevenue({
      id: null,
      codigoFornecedorCliente: "",
      fornecedorCliente: "",
      numeroDocumento: "",
      status: "Nfe",
      tipoReceitaOutros: "",
      tipoConta: "",
      tipoDocumento: "",
      dataEmissao: "",
      dataVencimento: "",
      valorTotalDocumento: "",
      data: "",
      valor: "",
      descricao: "",
    });
  }

  const openNewManualRevenue = () => {
    resetManualRevenueForm();
    setManualRevenueModalOpen(true);
  };

  const openEditManualRevenue = (receita: any) => {
    setManualRevenue({
      id: receita.id,
      codigoFornecedorCliente: receita.codigoFornecedorCliente || "",
      fornecedorCliente: receita.fornecedorCliente || "",
      numeroDocumento: receita.numeroDocumento || "",
      status: receita.status || "Nfe",
      tipoReceitaOutros: receita.tipoReceitaOutros || "",
      tipoConta: receita.tipoConta || "",
      tipoDocumento: receita.tipoDocumento || "",
      dataEmissao: getDateInputValue(receita.dataEmissao || receita.data),
      dataVencimento: getDateInputValue(receita.dataVencimento || receita.data),
      valorTotalDocumento: moneyInputValue(receita.valorTotalDocumento ?? receita.valor),
      data: getDateInputValue(receita.data || receita.dataVencimento || receita.dataEmissao),
      valor: moneyInputValue(receita.valor ?? receita.valorTotalDocumento),
      descricao: receita.descricao || "",
    });
    setManualRevenueModalOpen(true);
  };

  const openAllocationModal = (yearKey?: string) => {
    const items = yearKey
      ? chronologicalAllocationItems.filter((item) => getYearKeyFromMonth(item.currentMonth) === yearKey)
      : chronologicalAllocationItems;

    setSelectedAllocationYear(yearKey || null);
    setAllocationDraft(Object.fromEntries(
      items.map((item) => [item.key, item.currentDate || getDateInputFromMonth(item.currentMonth)]),
    ));
    setAllocationModalOpen(true);
  };

  const handleSaveAllocations = () => {
    if (!modalPedido) return;
    if (allocationItemsForSelectedYear.length === 0) {
      toast.error("Nenhum lancamento disponivel para realocar");
      return;
    }

    setAllocationSaveMode("save");
    const alocacoes = allocationItemsForSelectedYear.map((item) => ({
      itemTipo: item.itemTipo,
      itemId: item.itemId,
      mesReferencia: getMonthInputFromDate(allocationDraft[item.key] || "") || item.currentMonth,
      dataReferencia: allocationDraft[item.key] || item.currentDate || getDateInputFromMonth(item.currentMonth),
    }));

    saveResultadoAlocacoes.mutate({
      pedidoObraId: modalPedido.id,
      pedidoNum: String(modalPedido.pedido),
      alocacoes,
    });
  };

  const getResetableAllocationItems = (yearKey?: string) => {
    const items = yearKey
      ? chronologicalAllocationItems.filter((item) => getYearKeyFromMonth(item.currentMonth) === yearKey)
      : chronologicalAllocationItems;
    return items.filter((item) => (
      allocationMap.get(item.key) !== undefined && item.currentMonth !== item.originalMonth
    ));
  };

  const openResetAllocationConfirm = (yearKey?: string) => {
    const realocatedItems = getResetableAllocationItems(yearKey);

    if (realocatedItems.length === 0) {
      toast.error("Nenhum lancamento disponivel para resetar");
      return;
    }

    setResetAllocationConfirm({ step: 1, yearKey });
  };

  const handleResetAllocations = (yearKey?: string) => {
    if (!modalPedido) return;
    const realocatedItems = getResetableAllocationItems(yearKey);

    if (realocatedItems.length === 0) {
      toast.error("Nenhum lancamento disponivel para resetar");
      setResetAllocationConfirm(null);
      return;
    }

    const alocacoes = realocatedItems.map((item) => ({
      itemTipo: item.itemTipo,
      itemId: item.itemId,
      mesReferencia: item.originalMonth,
      dataReferencia: item.originalDate || getDateInputFromMonth(item.originalMonth),
    }));

    setAllocationSaveMode("reset");
    setAllocationDraft(Object.fromEntries(
      realocatedItems.map((item) => [item.key, item.originalDate || getDateInputFromMonth(item.originalMonth)]),
    ));

    saveResultadoAlocacoes.mutate({
      pedidoObraId: modalPedido.id,
      pedidoNum: String(modalPedido.pedido),
      alocacoes,
    });
    setResetAllocationConfirm(null);
  };

  const handleSaveFinanceiro = () => {
    if (!modalPedido) return;
    saveFinanceiro.mutate({
      pedidoObraId: modalPedido.id,
      pedidoNum: String(modalPedido.pedido),
      nfes: parseMoneyInput(financeForm.nfes),
      faturamentoDireto: parseMoneyInput(financeForm.faturamentoDireto),
      valorTotalImposto: modalCalculations.valorTotalImpostoBase,
      porcentagemImposto: parsePercentInput(financeForm.porcentagemImposto),
    });
  };

  const handleSaveReceita = () => {
    if (!modalPedido) return;
    if (manualRevenue.status === "Outros" && !manualRevenue.tipoReceitaOutros.trim()) {
      toast.error("Informe o tipo da receita para status Outros.");
      return;
    }
    const payload = {
      pedidoObraId: modalPedido.id,
      pedidoNum: String(modalPedido.pedido),
      codigoFornecedorCliente: manualRevenue.codigoFornecedorCliente,
      fornecedorCliente: manualRevenue.fornecedorCliente,
      numeroDocumento: manualRevenue.numeroDocumento,
      status: manualRevenue.status,
      tipoReceitaOutros: manualRevenue.status === "Outros" ? manualRevenue.tipoReceitaOutros : "",
      tipoConta: manualRevenue.tipoConta,
      tipoDocumento: manualRevenue.tipoDocumento,
      dataEmissao: manualRevenue.dataEmissao,
      dataVencimento: manualRevenue.dataVencimento,
      valorTotalDocumento: parseMoneyInput(manualRevenue.valorTotalDocumento),
      data: manualRevenue.dataVencimento || manualRevenue.dataEmissao || manualRevenue.data,
      valor: parseMoneyInput(manualRevenue.valorTotalDocumento),
      descricao: manualRevenue.descricao,
    };

    if (manualRevenue.id) {
      updateReceita.mutate({
        id: manualRevenue.id,
        pedidoObraId: payload.pedidoObraId,
        codigoFornecedorCliente: payload.codigoFornecedorCliente,
        fornecedorCliente: payload.fornecedorCliente,
        numeroDocumento: payload.numeroDocumento,
        status: payload.status,
        tipoReceitaOutros: payload.tipoReceitaOutros,
        tipoConta: payload.tipoConta,
        tipoDocumento: payload.tipoDocumento,
        dataEmissao: payload.dataEmissao,
        dataVencimento: payload.dataVencimento,
        valorTotalDocumento: payload.valorTotalDocumento,
        data: payload.data,
        valor: payload.valor,
        descricao: payload.descricao,
      });
      return;
    }

    createReceita.mutate(payload);
  };

  const handleCreateDespesaManual = () => {
    if (!modalPedido) return;
    const payload = {
      pedidoObraId: modalPedido.id,
      pedidoNum: String(modalPedido.pedido),
      categoria: manualExpense.categoria,
      justificativaOutros: manualExpense.justificativaOutros,
      codigoFornecedorCliente: manualExpense.codigoFornecedorCliente,
      fornecedorCliente: manualExpense.fornecedorCliente,
      numeroDocumento: manualExpense.numeroDocumento,
      tipoConta: manualExpense.tipoConta,
      tipoDocumento: manualExpense.tipoDocumento,
      dataEmissao: manualExpense.dataEmissao,
      dataVencimento: manualExpense.dataVencimento,
      valorTotalDocumento: parseMoneyInput(manualExpense.valorTotalDocumento),
      complemento: manualExpense.complemento,
      observacoesAprovacao: manualExpense.observacoesAprovacao,
    };

    if (manualExpense.id) {
      updateDespesa.mutate({
        id: manualExpense.id,
        ...payload,
      });
      return;
    }

    createDespesaManual.mutate(payload);
  };

  const handleVincularDespesa = (despesa: any) => {
    if (!modalPedido) return;
    vincularDespesa.mutate({
      pedidoObraId: modalPedido.id,
      pedidoNum: String(modalPedido.pedido),
      despesaTabelaGeralId: despesa.id,
      categoria: linkCategory,
      justificativaOutros: linkJustificativa,
    });
  };

  const handleConfirmDeleteModalItem = () => {
    if (!modalPedido || !deleteConfirm) return;

    if (deleteConfirm.type === "receita") {
      deleteReceita.mutate(
        { id: deleteConfirm.item.id, pedidoObraId: modalPedido.id },
        { onSettled: () => setDeleteConfirm(null) },
      );
      return;
    }

    deleteDespesa.mutate(
      { id: deleteConfirm.item.id, pedidoObraId: modalPedido.id },
      { onSettled: () => setDeleteConfirm(null) },
    );
  };

  return (
    <div className="desktop-shell costs-shell">
      <header className="desktop-titlebar">
        <img src={minasfaltoLogo} alt="Minasfalto" className="desktop-brand-logo" />
        <div className="desktop-heading">
          <h1>CUSTO OBRAS</h1>
          <strong>{homologation ? "Contas a Pagar e Receber" : "Pedidos de Material Obras Proprias"}</strong>
        </div>
        <button
          type="button"
          className="desktop-logout"
          onClick={() => navigate("/")}
          title="Voltar"
          aria-label="Voltar"
        >
          <ArrowLeft size={16} />
          <span>Voltar</span>
        </button>
      </header>

      <nav className="cost-tabs" aria-label="Abas do painel de custos">
        <button
          type="button"
          className={activeTab === "pedidos" ? "active" : ""}
          onClick={() => setActiveTab("pedidos")}
        >
          PEDIDOS OBRAS
        </button>
        <button
          type="button"
          className={activeTab === "tabela" ? "active" : ""}
          onClick={() => setActiveTab("tabela")}
        >
          DESPESAS TABELA GERAL
        </button>
        {activeTab === "tabela" ? (
          <button
            type="button"
            className="cost-export-excel"
            onClick={handleExportarDespesasExcel}
            disabled={exportarDespesasExcel.isPending}
            title="Exportar Excel respeitando o filtro atual"
          >
            <FileSpreadsheet size={13} />
            {exportarDespesasExcel.isPending ? "EXPORTANDO..." : "EXPORTAR EXCEL"}
          </button>
        ) : null}
      </nav>

      {activeTab === "pedidos" ? (
        <>
          <section className="desktop-filters">
            <label>Status:</label>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="desktop-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="TODOS">TODOS</SelectItem>
                <SelectItem value="Aprovado">Aprovado</SelectItem>
                <SelectItem value="Concluido">Concluído</SelectItem>
                <SelectItem value="Cancelado">Cancelado</SelectItem>
              </SelectContent>
            </Select>

            <label className="desktop-search-label">
              <Search size={13} /> Buscar:
            </label>
            <Input
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              className="desktop-search"
            />

            <button className="desktop-refresh" onClick={() => homologation ? void refetch() : sincronizarCustos()} disabled={isSyncing}>
              <RefreshCw size={13} /> {homologation ? "Recarregar tabela" : isSyncing ? "Sincronizando..." : "Atualizar CRTI"}
            </button>
          </section>

          <main className="desktop-grid-frame costs-grid-frame">
            <div
              className="desktop-table-scroll keyboard-table-scroll"
              ref={pedidosTableRef}
              tabIndex={0}
              role="grid"
              aria-label="Pedidos obras"
              onKeyDown={handlePedidosTableKeyDown}
            >
              <table className="desktop-table costs-table">
                <thead onClick={handleHeaderSort}>
                  <tr>
                    <th>Pedido</th>
                    <th>Data Ped.</th>
                    <th>Cliente</th>
                    <th>Status</th>
                    <th>Receita (R$)</th>
                    <th>Saldo (R$)</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    <tr>
                      <td colSpan={6} className="desktop-empty">Carregando pedidos de obras...</td>
                    </tr>
                  ) : error ? (
                    <tr>
                      <td colSpan={6} className="desktop-empty">
                        Erro ao carregar pedidos de obras: {error.message}
                      </td>
                    </tr>
                  ) : visiblePedidos.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="desktop-empty">Nenhum pedido de obras encontrado</td>
                    </tr>
                  ) : (
                    visiblePedidos.map((pedido) => {
                      const selected = currentPedido?.id === pedido.id;
                      return (
                        <tr
                          key={pedido.id}
                          className={selected ? "selected" : ""}
                          onClick={() => setSelectedPedido(pedido)}
                          onDoubleClick={() => openPedidoModal(pedido)}
                        >
                          <td>{pedido.pedido}</td>
                          <td>{pedido.dataPedido}</td>
                          <td className="desktop-client" title={pedido.materiais || ""}>{pedido.cliente}</td>
                          <td className="desktop-status">{pedido.status}</td>
                          <td className="num">{formatCurrency(pedido.totalPedido)}</td>
                          <td className={`num ${isNegativeAmount(pedido.saldo) ? "negative-amount" : ""}`}>
                            {formatCurrency(pedido.saldo)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </main>

          <footer className="desktop-footer">
            <div className="desktop-subtotals">
              <strong>SUBTOTAL DOS PEDIDOS EXIBIDOS:</strong>
              <span>Total: <b>{formatCurrency(totals.total)}</b></span>
              <span>Saldo: <b>{formatCurrency(totals.saldo)}</b></span>
            </div>
            <PaginationControls
              page={pedidosPage}
              pageSize={pedidosPageSize}
              total={pedidosTotal}
              totalPages={pedidosTotalPages}
              onPageChange={setPedidosPage}
              onPageSizeChange={setPedidosPageSize}
            />
            <div className="desktop-statusbar">
              <span>
                {visiblePedidos.length} pedido(s) nesta pagina | Ultima atualizacao: {formatDateTime(homologation ? coletaObras : ultimaAtualizacao)}
              </span>
              <strong>Usuario: {user?.name ?? "admfull"}</strong>
            </div>
          </footer>
        </>
      ) : (
        <>
          <section className="desktop-filters">
            <label>Tipo Conta:</label>
            <Select
              value={effectiveTipoContaFilter}
              onValueChange={(value) => {
                setSomentePagarNaoVinculados(false);
                setTipoContaFilter(value);
              }}
            >
              <SelectTrigger className="desktop-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="TODOS">TODOS</SelectItem>
                <SelectItem value="Pagar">Pagar</SelectItem>
                <SelectItem value="Receber">Receber</SelectItem>
              </SelectContent>
            </Select>

            <label className="desktop-search-label">
              <Search size={13} /> Buscar:
            </label>
            <Input
              value={despesasSearchTerm}
              onChange={(event) => setDespesasSearchTerm(event.target.value)}
              className="desktop-search"
            />

            <button
              className={`desktop-filter-flag ${somentePagarNaoVinculados ? "active" : ""}`}
              onClick={() => setSomentePagarNaoVinculados((current) => !current)}
              type="button"
              title="Filtrar contas a pagar sem vínculo"
            >
              <Flag size={13} /> Filtrar sem Vinculo
            </button>

            <button
              className="desktop-refresh"
              onClick={() => vincularSaidasAutomaticas.mutate()}
              disabled={vincularSaidasAutomaticas.isPending}
            >
              <Link2 size={13} /> {vincularSaidasAutomaticas.isPending ? "Vinculando..." : "Vinculo automatico"}
            </button>

            <button className="desktop-refresh"
              onClick={() => homologation ? void refetchDespesas() : sincronizarCustos()}
              disabled={homologation ? isFetchingDespesas : isSyncing}>
              <RefreshCw size={13} /> {homologation ? "Recarregar tabela" : isSyncing ? "Sincronizando..." : "Atualizar CRTI"}
            </button>
          </section>

          <main className="desktop-grid-frame costs-grid-frame">
            <div
              className="desktop-table-scroll keyboard-table-scroll"
              ref={despesasTableRef}
              tabIndex={0}
              role="grid"
              aria-label="Despesas tabela geral"
              onKeyDown={handleDespesasTableKeyDown}
            >
              <table className="desktop-table expenses-table">
                <thead>
                  <tr>
                    <th className="sortable-column" onClick={() => toggleDespesasSort("codigoFornecedorCliente")}>
                      Codigo Forn./Cliente<span className="table-sort-indicator">{despesasSortIndicator("codigoFornecedorCliente")}</span>
                    </th>
                    <th className="sortable-column" onClick={() => toggleDespesasSort("fornecedorCliente")}>
                      Fornecedor/Cliente<span className="table-sort-indicator">{despesasSortIndicator("fornecedorCliente")}</span>
                    </th>
                    <th className="sortable-column" onClick={() => toggleDespesasSort("numeroDocumento")}>
                      Numero Documento<span className="table-sort-indicator">{despesasSortIndicator("numeroDocumento")}</span>
                    </th>
                    <th className="sortable-column" onClick={() => toggleDespesasSort("tipoConta")}>
                      Tipo Conta<span className="table-sort-indicator">{despesasSortIndicator("tipoConta")}</span>
                    </th>
                    <th className="sortable-column" onClick={() => toggleDespesasSort("tipoDocumento")}>
                      Tipo Documento<span className="table-sort-indicator">{despesasSortIndicator("tipoDocumento")}</span>
                    </th>
                    <th className="sortable-column" onClick={() => toggleDespesasSort("dataEmissao")}>
                      Data Emissao<span className="table-sort-indicator">{despesasSortIndicator("dataEmissao")}</span>
                    </th>
                    <th className="sortable-column" onClick={() => toggleDespesasSort("dataVencimento")}>
                      Data Vencimento<span className="table-sort-indicator">{despesasSortIndicator("dataVencimento")}</span>
                    </th>
                    <th className="sortable-column" onClick={() => toggleDespesasSort("valorTotalDocumento")}>
                      Valor Total<span className="table-sort-indicator">{despesasSortIndicator("valorTotalDocumento")}</span>
                    </th>
                    <th className="sortable-column" onClick={() => toggleDespesasSort("complemento")}>
                      Complemento<span className="table-sort-indicator">{despesasSortIndicator("complemento")}</span>
                    </th>
                    <th className="sortable-column" onClick={() => toggleDespesasSort("observacoesAprovacao")}>
                      Observacoes (Aprovacao)<span className="table-sort-indicator">{despesasSortIndicator("observacoesAprovacao")}</span>
                    </th>
                    <th className="sortable-column" onClick={() => toggleDespesasSort("vinculado")}>
                      Vinculado<span className="table-sort-indicator">{despesasSortIndicator("vinculado")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {isLoadingDespesas ? (
                    <tr>
                      <td colSpan={11} className="desktop-empty">Carregando despesas...</td>
                    </tr>
                  ) : despesasError ? (
                    <tr>
                      <td colSpan={11} className="desktop-empty">
                        Erro ao carregar despesas: {despesasError.message}
                      </td>
                    </tr>
                  ) : despesas.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="desktop-empty">Nenhuma despesa encontrada</td>
                    </tr>
                  ) : (
                    despesas.map((despesa: any) => (
                      <tr
                        key={despesa.id}
                        className={currentDespesa?.id === despesa.id ? "selected" : ""}
                        onClick={() => setSelectedDespesaId(despesa.id)}
                      >
                        <td>{despesa.codigoFornecedorCliente}</td>
                        <td className="desktop-client">{despesa.fornecedorCliente}</td>
                        <td>{despesa.numeroDocumento}</td>
                        <td>{despesa.tipoConta}</td>
                        <td>{despesa.tipoDocumento}</td>
                        <td>{formatDateBR(despesa.dataEmissao)}</td>
                        <td>{formatDateBR(despesa.dataVencimento)}</td>
                        <td className="num">{formatCurrency(despesa.valorTotalDocumento)}</td>
                        <td className="expense-complement" title={despesa.complemento || ""}>{despesa.complemento}</td>
                        <td>{despesa.observacoesAprovacao}</td>
                        <td className="linked-order-code">{despesa.vinculado ?? "—"}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </main>
          <footer className="desktop-footer">
            <div className="desktop-subtotals">
              <strong>SUBTOTAL DAS DESPESAS EXIBIDAS:</strong>
              <span>Valor: <b>{formatCurrency(despesasTotals.valor)}</b></span>
            </div>
            <PaginationControls
              page={tabelaPage}
              pageSize={tabelaPageSize}
              total={despesasTotal}
              totalPages={despesasTotalPages}
              onPageChange={setTabelaPage}
              onPageSizeChange={(pageSize) => {
                setTabelaPageSize(pageSize);
                setTabelaPage(1);
              }}
            />
            <div className="desktop-statusbar">
              <span>{despesas.length} registro(s) nesta pagina
                {homologation && coletaFinanceira ? ` | Exportação CRTI: ${formatDateTime(coletaFinanceira)}` : ""}
              </span>
              <strong>Usuario: {user?.name ?? "admfull"}</strong>
            </div>
          </footer>
        </>
      )}

      <Dialog open={Boolean(modalPedido)} onOpenChange={(open) => {
        if (!open) {
          setReceitaGroupOpen(false);
          setCustosGroupOpen(false);
          setImpostosGroupOpen(false);
          setDespesasGroupOpen(false);
          setReceitaGroupSearch("");
          setCustosGroupSearch("");
          setDespesasGroupSearch("");
          setImpostosGroupSearch("");
          setModalResultTab("geral");
          setChronologicalOpenYears({});
          setChronologicalOpenGroups({});
          setAllocationModalOpen(false);
          setAllocationDraft({});
          setDeleteConfirm(null);
          setModalPedido(null);
        }
      }}>
        <DialogContent className="cost-detail-dialog">
          <DialogHeader>
            <img src={minasfaltoLogo} alt="Minasfalto" className="cost-detail-logo" />
            <div className="cost-detail-heading">
              <DialogTitle>Pedido {modalPedido?.pedido}</DialogTitle>
              <DialogDescription>{modalPedido?.cliente}</DialogDescription>
            </div>
          </DialogHeader>
          <section className="cost-detail-workspace" aria-label="Area de trabalho do pedido">
            {isLoadingModal ? (
              <div className="cost-detail-loading">Carregando dados do pedido...</div>
            ) : (
              <>
                <div className="cost-result-tabs" role="tablist" aria-label="Resultados da obra">
                  <button
                    type="button"
                    className={modalResultTab === "geral" ? "active" : ""}
                    onClick={() => setModalResultTab("geral")}
                    role="tab"
                    aria-selected={modalResultTab === "geral"}
                  >
                    Result Geral
                  </button>
                  <button
                    type="button"
                    className={modalResultTab === "cronologico" ? "active" : ""}
                    onClick={() => setModalResultTab("cronologico")}
                    role="tab"
                    aria-selected={modalResultTab === "cronologico"}
                  >
                    Result Cronol&oacute;gico
                  </button>
                </div>

                {modalResultTab === "geral" ? (
                  <>
                {modalPedido ? (
                  <div className="cost-detail-actionbar">
                    <a
                      className="cost-detail-actionbar-button"
                      href={getMedicaoPdfUrl(modalPedido.pedido)}
                      title="Extrair resultado obra em PDF"
                    >
                      <FileText size={14} />
                      PDF Resultado Obra
                    </a>
                  </div>
                ) : null}
                <section className={`cost-expense-group cost-revenue-group ${receitaGroupOpen ? "expanded" : "collapsed"}`}>
                  <div className="cost-expense-group-gutter">
                    <button
                      type="button"
                      className="cost-group-toggle"
                      onClick={() => setReceitaGroupOpen((current) => !current)}
                      aria-expanded={receitaGroupOpen}
                      title={receitaGroupOpen ? "Recolher receita" : "Expandir receita"}
                    >
                      {receitaGroupOpen ? "-" : "+"}
                    </button>
                  </div>
                  <div className="cost-expense-group-main">
                    <button
                      type="button"
                      className="cost-group-title"
                      onClick={() => setReceitaGroupOpen((current) => !current)}
                      aria-expanded={receitaGroupOpen}
                    >
                      <span>Receita</span>
                      <strong>{formatCurrency(modalCalculations.receita)}</strong>
                    </button>
                    {receitaGroupOpen ? (
                      <>
                        <div className="cost-modal-actions">
                          <button type="button" onClick={openNewManualRevenue}>
                            <Plus size={14} />
                            Cadastrar receitas
                          </button>
                          <label className="cost-group-search">
                            <Search size={14} />
                            <span>Buscar:</span>
                            <Input
                              value={receitaGroupSearch}
                              onChange={(event) => setReceitaGroupSearch(event.target.value)}
                            />
                          </label>
                        </div>

                        <div className="modal-table-frame revenue-table-frame">
                          <table className="desktop-table modal-revenues-table">
                            <thead>
                              <tr>
                                <th>Codigo Forn./Cliente</th>
                                <th>Fornecedor/Cliente</th>
                                <th>N Doc</th>
                                <th>Status</th>
                                <th>Tipo Conta</th>
                                <th>Tipo Documento</th>
                                <th>Data Emissao</th>
                                <th>Data Vencimento</th>
                                <th>Valor Total</th>
                                <th>Descricao</th>
                                <th>Acoes</th>
                              </tr>
                            </thead>
                            <tbody>
                              {modalReceitas.length === 0 ? (
                                <tr>
                                  <td colSpan={11} className="desktop-empty">Nenhuma receita cadastrada</td>
                                </tr>
                              ) : filteredModalReceitas.length === 0 ? (
                                <tr>
                                  <td colSpan={11} className="desktop-empty">Nenhuma receita encontrada para a busca</td>
                                </tr>
                              ) : (
                                filteredModalReceitas.map((receita: any) => (
                                  <tr key={receita.id}>
                                    <td>{receita.codigoFornecedorCliente}</td>
                                    <td className="desktop-client">{receita.fornecedorCliente}</td>
                                    <td>{receita.numeroDocumento}</td>
                                    <td>{getReceitaStatusLabel(receita)}</td>
                                    <td>{receita.tipoConta}</td>
                                    <td>{receita.tipoDocumento}</td>
                                    <td>{formatDateBR(receita.dataEmissao || receita.data)}</td>
                                    <td>{formatDateBR(receita.dataVencimento || receita.data)}</td>
                                    <td className="num">{formatCurrency(getReceitaValor(receita))}</td>
                                    <td className="expense-complement" title={receita.descricao || ""}>{receita.descricao}</td>
                                    <td>
                                      <button
                                        type="button"
                                        className="table-icon-button"
                                        onClick={() => openEditManualRevenue(receita)}
                                        title="Editar"
                                      >
                                        <Pencil size={15} />
                                      </button>
                                      <button
                                        type="button"
                                        className="table-icon-button danger"
                                        onClick={() => setDeleteConfirm({ type: "receita", item: receita })}
                                        title="Excluir"
                                      >
                                        <Trash2 size={15} />
                                      </button>
                                    </td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      </>
                    ) : null}
                  </div>
                </section>

                <section className={`cost-expense-group ${despesasGroupOpen ? "expanded" : "collapsed"}`}>
                  <div className="cost-expense-group-gutter">
                    <button
                      type="button"
                      className="cost-group-toggle"
                      onClick={() => setDespesasGroupOpen((current) => !current)}
                      aria-expanded={despesasGroupOpen}
                      title={despesasGroupOpen ? "Recolher despesas" : "Expandir despesas"}
                    >
                      {despesasGroupOpen ? "-" : "+"}
                    </button>
                  </div>
                  <div className="cost-expense-group-main">
                    <button
                      type="button"
                      className="cost-group-title"
                      onClick={() => setDespesasGroupOpen((current) => !current)}
                      aria-expanded={despesasGroupOpen}
                    >
                      <span>Despesas</span>
                      <strong>{formatCurrency(modalCalculations.totalDespesas)}</strong>
                    </button>
                    {despesasGroupOpen ? (
                      <>
                        <div className="cost-modal-actions">
                          <button
                            type="button"
                            onClick={openNewManualExpense}
                          >
                            <Plus size={14} />
                            Cadastrar despesa
                          </button>
                          <button type="button" onClick={() => setLinkModalOpen(true)}>
                            <Link2 size={14} />
                            Vincular saida
                          </button>
                          <label className="cost-group-search">
                            <Search size={14} />
                            <span>Buscar:</span>
                            <Input
                              value={despesasGroupSearch}
                              onChange={(event) => setDespesasGroupSearch(event.target.value)}
                            />
                          </label>
                        </div>

                        <div className="modal-table-frame">
                          <table className="desktop-table modal-expenses-table">
                            <thead>
                              <tr>
                                <th>Codigo Forn./Cliente</th>
                                <th>Fornecedor/Cliente</th>
                                <th>Numero Documento</th>
                                <th>Tipo Conta</th>
                                <th>Tipo Documento</th>
                                <th>Data Emissao</th>
                                <th>Data Vencimento</th>
                                <th>Valor Total</th>
                                <th>Complemento</th>
                                <th>Observacoes (Aprovacao)</th>
                                <th>Tipo</th>
                                <th>Acoes</th>
                              </tr>
                            </thead>
                            <tbody>
                              {modalDespesas.length === 0 ? (
                                <tr>
                                  <td colSpan={12} className="desktop-empty">Nenhuma despesa vinculada ou cadastrada</td>
                                </tr>
                              ) : filteredModalDespesas.length === 0 ? (
                                <tr>
                                  <td colSpan={12} className="desktop-empty">Nenhuma despesa encontrada para a busca</td>
                                </tr>
                              ) : (
                                filteredModalDespesas.map((despesa: any) => (
                                  <tr key={despesa.id}>
                                    <td>{despesa.codigoFornecedorCliente}</td>
                                    <td className="desktop-client">{despesa.fornecedorCliente}</td>
                                    <td>{despesa.numeroDocumento}</td>
                                    <td>{despesa.tipoConta}</td>
                                    <td>{despesa.tipoDocumento}</td>
                                    <td>{formatDateBR(despesa.dataEmissao)}</td>
                                    <td>{formatDateBR(despesa.dataVencimento)}</td>
                                    <td className="num">{formatCurrency(despesa.valorTotalDocumento)}</td>
                                    <td className="expense-complement" title={despesa.complemento || ""}>{despesa.complemento}</td>
                                    <td>{despesa.observacoesAprovacao}</td>
                                    <td>{despesa.categoria}</td>
                                    <td>
                                      <button
                                        type="button"
                                        className="table-icon-button"
                                        onClick={() => openEditManualExpense(despesa)}
                                        title="Editar"
                                      >
                                        <Pencil size={15} />
                                      </button>
                                      <button
                                        type="button"
                                        className="table-icon-button danger"
                                        onClick={() => setDeleteConfirm({ type: "despesa", item: despesa })}
                                        title={despesa.origem === "vinculada" ? "Desvincular" : "Excluir"}
                                      >
                                        <Trash2 size={15} />
                                      </button>
                                    </td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      </>
                    ) : null}
                  </div>
                </section>

                <section className={`cost-expense-group cost-tax-group ${impostosGroupOpen ? "expanded" : "collapsed"}`}>
                  <div className="cost-expense-group-gutter">
                    <button
                      type="button"
                      className="cost-group-toggle"
                      onClick={() => setImpostosGroupOpen((current) => !current)}
                      aria-expanded={impostosGroupOpen}
                      title={impostosGroupOpen ? "Recolher impostos" : "Expandir impostos"}
                    >
                      {impostosGroupOpen ? "-" : "+"}
                    </button>
                  </div>
                  <div className="cost-expense-group-main">
                    <button
                      type="button"
                      className="cost-group-title"
                      onClick={() => setImpostosGroupOpen((current) => !current)}
                      aria-expanded={impostosGroupOpen}
                    >
                      <span>Impostos</span>
                      <strong>{formatCurrency(modalCalculations.valorPorcentagemImposto)}</strong>
                    </button>
                    {impostosGroupOpen ? (
                      <>
                        <div className="cost-modal-actions cost-tax-actions">
                          <label className="cost-tax-percent-field">
                            <span>Porcentagem Imposto %</span>
                            <Input
                              value={financeForm.porcentagemImposto}
                              onChange={(event) => updateFinanceField("porcentagemImposto", event.target.value)}
                            />
                          </label>
                          <button type="button" onClick={handleSaveFinanceiro} disabled={saveFinanceiro.isPending}>
                            <Save size={14} />
                            {saveFinanceiro.isPending ? "Salvando..." : "Salvar campos"}
                          </button>
                          <label className="cost-group-search">
                            <Search size={14} />
                            <span>Buscar:</span>
                            <Input
                              value={impostosGroupSearch}
                              onChange={(event) => setImpostosGroupSearch(event.target.value)}
                            />
                          </label>
                        </div>

                        <div className="modal-table-frame tax-table-frame">
                          <table className="desktop-table modal-tax-table">
                            <thead>
                              <tr>
                                <th>N do doc</th>
                                <th>Data</th>
                                <th>Valor do Imposto</th>
                              </tr>
                            </thead>
                            <tbody>
                              {modalCalculations.impostos.length === 0 ? (
                                <tr>
                                  <td colSpan={3} className="desktop-empty">Nenhuma Nfe cadastrada em receitas</td>
                                </tr>
                              ) : filteredModalImpostos.length === 0 ? (
                                <tr>
                                  <td colSpan={3} className="desktop-empty">Nenhum imposto encontrado para a busca</td>
                                </tr>
                              ) : (
                                filteredModalImpostos.map((imposto: any) => (
                                  <tr key={imposto.id}>
                                    <td>{imposto.numeroDocumento}</td>
                                    <td>{formatDateBR(imposto.data)}</td>
                                    <td className="num">{formatCurrency(imposto.valorImposto)}</td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      </>
                    ) : null}
                  </div>
                </section>

                <section className={`cost-expense-group cost-values-group ${custosGroupOpen ? "expanded" : "collapsed"}`}>
                  <div className="cost-expense-group-gutter">
                    <button
                      type="button"
                      className="cost-group-toggle"
                      onClick={() => setCustosGroupOpen((current) => !current)}
                      aria-expanded={custosGroupOpen}
                      title={custosGroupOpen ? "Recolher custos" : "Expandir custos"}
                    >
                      {custosGroupOpen ? "-" : "+"}
                    </button>
                  </div>
                  <div className="cost-expense-group-main">
                    <button
                      type="button"
                      className="cost-group-title"
                      onClick={() => setCustosGroupOpen((current) => !current)}
                      aria-expanded={custosGroupOpen}
                    >
                      <span>Custos</span>
                      <strong>{formatCurrency(modalCalculations.totalCustos)}</strong>
                    </button>
                    {custosGroupOpen ? (
                      <>
                        <div className="cost-modal-actions">
                          <label className="cost-group-search">
                            <Search size={14} />
                            <span>Buscar:</span>
                            <Input
                              value={custosGroupSearch}
                              onChange={(event) => setCustosGroupSearch(event.target.value)}
                            />
                          </label>
                        </div>

                        <div className="modal-table-frame">
                          <table className="desktop-table modal-costs-table">
                            <thead>
                              <tr>
                                <th>N do doc</th>
                                <th>Data</th>
                                <th>Valor Total</th>
                                <th>Situacao</th>
                                <th>Complemento</th>
                              </tr>
                            </thead>
                            <tbody>
                              {modalCustos.length === 0 ? (
                                <tr>
                                  <td colSpan={5} className="desktop-empty">Nenhum custo sincronizado pelo CRTI</td>
                                </tr>
                              ) : filteredModalCustos.length === 0 ? (
                                <tr>
                                  <td colSpan={5} className="desktop-empty">Nenhum custo encontrado para a busca</td>
                                </tr>
                              ) : (
                                filteredModalCustos.map((custo: any) => (
                                  <tr key={custo.id}>
                                    <td>{custo.numeroDocumento}</td>
                                    <td>{formatDateBR(custo.dataEmissao)}</td>
                                    <td className="num">{formatCurrency(custo.valorTotal)}</td>
                                    <td>{custo.situacao}</td>
                                    <td className="expense-complement" title={custo.complemento || ""}>{custo.complemento}</td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      </>
                    ) : null}
                  </div>
                </section>

                <footer className="cost-modal-summary">
                  <span>Receita: <b>{formatCurrency(modalCalculations.receita)}</b></span>
                  <span>Imposto: <b>{formatCurrency(modalCalculations.valorPorcentagemImposto)}</b></span>
                  <span>Despesas: <b>{formatCurrency(modalCalculations.totalDespesas)}</b></span>
                  <span>Custos: <b>{formatCurrency(modalCalculations.totalCustos)}</b></span>
                  <strong className={modalCalculations.saldo < 0 ? "negative-amount" : ""}>
                    Saldo: {formatCurrency(modalCalculations.saldo)}
                  </strong>
                </footer>
                  </>
                ) : (
                  <section className="cost-chronological-panel" aria-label="Result Cronologico">
                    {chronologicalYears.length === 0 ? (
                      <div className="cost-chronological-empty">Nenhum resultado cronologico disponivel</div>
                    ) : (
                      <div className="cost-chronological-years">
                        {chronologicalYears.map((year) => {
                          const isYearOpen = chronologicalOpenYears[year.key] ?? false;
                          const yearItems = chronologicalAllocationItems.filter((item) => getYearKeyFromMonth(item.currentMonth) === year.key);
                          const hasYearRealocacoes = yearItems.some((item) => (
                            allocationMap.get(item.key) !== undefined && item.currentMonth !== item.originalMonth
                          ));

                          return (
                            <section
                              className={`cost-chronological-year ${isYearOpen ? "expanded" : "collapsed"}`}
                              key={year.key}
                            >
                              <header className="cost-chronological-year-header">
                                <div className="cost-chronological-year-title-row">
                                  <button
                                    type="button"
                                    className="cost-group-toggle"
                                    onClick={() => setChronologicalOpenYears((current) => ({
                                      ...current,
                                      [year.key]: !isYearOpen,
                                    }))}
                                    aria-expanded={isYearOpen}
                                    title={isYearOpen ? `Recolher ${year.label}` : `Expandir ${year.label}`}
                                  >
                                    {isYearOpen ? "-" : "+"}
                                  </button>
                                  <button
                                    type="button"
                                    className="cost-group-title chronological-year-title"
                                    onClick={() => setChronologicalOpenYears((current) => ({
                                      ...current,
                                      [year.key]: !isYearOpen,
                                    }))}
                                    aria-expanded={isYearOpen}
                                  >
                                    <span>{year.label}</span>
                                  </button>
                                </div>
                                <div className="cost-chronological-toolbar year-toolbar">
                                  <button
                                    type="button"
                                    onClick={() => openResetAllocationConfirm(year.key)}
                                    disabled={saveResultadoAlocacoes.isPending || !hasYearRealocacoes}
                                  >
                                    <RefreshCw size={14} />
                                    Resetar realocações
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openAllocationModal(year.key)}
                                    disabled={yearItems.length === 0}
                                  >
                                    <Pencil size={14} />
                                    Realocar lançamentos
                                  </button>
                                </div>
                              </header>

                              {isYearOpen ? (
                                <div className="cost-chronological-grid">
                                  {year.months.map((month) => (
                                    <article className="cost-chronological-month" key={month.key}>
                                      <header>
                                        <span>{month.label}</span>
                                        {modalPedido ? (
                                          <a
                                            className="cost-chronological-pdf"
                                            href={getCronologicoPdfUrl(modalPedido.pedido, month.key)}
                                            title={`Extrair PDF Crono de ${month.label}`}
                                          >
                                            <FileText size={12} />
                                            PDF Crono
                                          </a>
                                        ) : null}
                                      </header>
                                      {(["receitas", "despesas", "impostos", "custos"] as ChronologicalGroupKey[]).map((groupKey) => {
                                        const group = month.groups[groupKey];
                                        const openKey = `${month.key}:${groupKey}`;
                                        const isOpen = Boolean(chronologicalOpenGroups[openKey]);

                                        return (
                                          <section
                                            key={openKey}
                                            className={`cost-chronological-group ${isOpen ? "expanded" : "collapsed"}`}
                                          >
                                            <div className="cost-chronological-group-title-row">
                                              <button
                                                type="button"
                                                className="cost-group-toggle"
                                                onClick={() => setChronologicalOpenGroups((current) => ({
                                                  ...current,
                                                  [openKey]: !current[openKey],
                                                }))}
                                                aria-expanded={isOpen}
                                                title={isOpen ? `Recolher ${group.label}` : `Expandir ${group.label}`}
                                              >
                                                {isOpen ? "-" : "+"}
                                              </button>
                                              <button
                                                type="button"
                                                className="cost-group-title chronological-title"
                                                onClick={() => setChronologicalOpenGroups((current) => ({
                                                  ...current,
                                                  [openKey]: !current[openKey],
                                                }))}
                                                aria-expanded={isOpen}
                                              >
                                                <span>{group.label}</span>
                                                <strong>{formatCurrency(group.total)}</strong>
                                              </button>
                                            </div>

                                            {isOpen ? (
                                              <div className="cost-chronological-table-frame">
                                                <table className="desktop-table cost-chronological-table">
                                                  <thead>
                                                    <tr>
                                                      <th>Doc</th>
                                                      <th>Data</th>
                                                      <th>Valor</th>
                                                      <th>Descricao</th>
                                                    </tr>
                                                  </thead>
                                                  <tbody>
                                                    {group.items.length === 0 ? (
                                                      <tr>
                                                        <td colSpan={4} className="desktop-empty">Nenhum item no periodo</td>
                                                      </tr>
                                                    ) : (
                                                      group.items.map((item) => (
                                                        <tr key={item.id}>
                                                          <td>{item.doc}</td>
                                                          <td>{item.date}</td>
                                                          <td className="num">{formatCurrency(item.value)}</td>
                                                          <td className="expense-complement" title={item.description}>{item.description}</td>
                                                        </tr>
                                                      ))
                                                    )}
                                                  </tbody>
                                                </table>
                                              </div>
                                            ) : null}
                                          </section>
                                        );
                                      })}
                                      <footer className="cost-chronological-month-balance">
                                        <span>Saldo</span>
                                        <strong className={month.saldo < 0 ? "negative-amount" : ""}>{formatCurrency(month.saldo)}</strong>
                                      </footer>
                                    </article>
                                  ))}
                                </div>
                              ) : null}
                            </section>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}
              </>
            )}
          </section>
        </DialogContent>
      </Dialog>

      <SapDoubleConfirmDialog
        open={Boolean(deleteConfirm)}
        onOpenChange={(open) => {
          if (!open) setDeleteConfirm(null);
        }}
        title={deleteConfirm?.type === "receita" ? "Confirmar exclusão de receita" : deleteConfirm?.item?.origem === "vinculada" ? "Confirmar desvinculação" : "Confirmar exclusão de despesa"}
        description="Esta ação precisa de confirmação antes de remover o lançamento do pedido."
        finalDescription="Confirmação final: depois de continuar, o lançamento será removido do pedido."
        details={[
          { label: "Pedido", value: modalPedido?.pedido ?? "-" },
          {
            label: "Lançamento",
            value: deleteConfirm?.type === "receita"
              ? `${deleteConfirm?.item?.numeroDocumento || "-"} - ${getReceitaStatusLabel(deleteConfirm?.item || {})}`
              : `${deleteConfirm?.item?.numeroDocumento || "-"} - ${deleteConfirm?.item?.categoria || "-"}`,
          },
          {
            label: "Valor",
            value: formatCurrency(
              deleteConfirm?.type === "receita"
                ? getReceitaValor(deleteConfirm?.item || {})
                : deleteConfirm?.item?.valorTotalDocumento,
            ),
          },
        ]}
        finalConfirmLabel={deleteConfirm?.type === "receita" ? "Confirmar exclusão" : deleteConfirm?.item?.origem === "vinculada" ? "Confirmar desvinculação" : "Confirmar exclusão"}
        isPending={deleteReceita.isPending || deleteDespesa.isPending}
        onConfirm={handleConfirmDeleteModalItem}
      />

      <Dialog open={Boolean(resetAllocationConfirm)} onOpenChange={(open) => {
        if (!open) setResetAllocationConfirm(null);
      }}>
        <DialogContent className="sap-confirm-dialog">
          <DialogHeader>
            <DialogTitle>
              <AlertTriangle size={22} />
              Confirmar reset de realocações
            </DialogTitle>
            <DialogDescription>
              {resetAllocationConfirm?.step === 1
                ? "Esta ação vai retornar as realocações deste grupo para a data original."
                : "Confirmação final: depois de continuar, as realocações selecionadas serão resetadas."}
            </DialogDescription>
          </DialogHeader>

          <section className="sap-confirm-body">
            <div className="sap-confirm-info">
              <span>Pedido</span>
              <strong>{modalPedido?.pedido ?? "-"}</strong>
            </div>
            <div className="sap-confirm-info">
              <span>Grupo</span>
              <strong>
                {resetAllocationConfirm?.yearKey
                  ? resetAllocationConfirm.yearKey === "sem-data" ? "Sem data" : `Ano ${resetAllocationConfirm.yearKey}`
                  : "Todos"}
              </strong>
            </div>
            <div className="sap-confirm-info">
              <span>Lançamentos</span>
              <strong>{resetAllocationConfirm ? getResetableAllocationItems(resetAllocationConfirm.yearKey).length : 0}</strong>
            </div>
          </section>

          <footer className="sap-confirm-actions">
            <button type="button" onClick={() => setResetAllocationConfirm(null)}>
              Cancelar
            </button>
            {resetAllocationConfirm?.step === 1 ? (
              <button
                type="button"
                className="sap-confirm-primary"
                onClick={() => setResetAllocationConfirm((current) => (
                  current ? { ...current, step: 2 } : current
                ))}
              >
                Continuar
              </button>
            ) : (
              <button
                type="button"
                className="sap-confirm-danger"
                onClick={() => handleResetAllocations(resetAllocationConfirm?.yearKey)}
                disabled={saveResultadoAlocacoes.isPending}
              >
                <RefreshCw size={14} />
                {saveResultadoAlocacoes.isPending ? "Resetando..." : "Confirmar reset"}
              </button>
            )}
          </footer>
        </DialogContent>
      </Dialog>

      <Dialog open={allocationModalOpen} onOpenChange={(open) => {
        setAllocationModalOpen(open);
        if (!open) setSelectedAllocationYear(null);
      }}>
        <DialogContent className="allocation-dialog">
          <DialogHeader>
            <DialogTitle>Realocar lançamentos</DialogTitle>
            <DialogDescription>
              Pedido {modalPedido?.pedido}{selectedAllocationYear ? ` - ${selectedAllocationYear === "sem-data" ? "Sem data" : `Ano ${selectedAllocationYear}`}` : ""}
            </DialogDescription>
          </DialogHeader>

          <div className="allocation-export-toolbar">
            <button
              type="button"
              onClick={handleExportarRealocacoesExcel}
              disabled={allocationItemsForSelectedYear.length === 0}
              title="Exportar a tabela atual para Excel"
            >
              <FileSpreadsheet size={14} />
              Exportar Excel
            </button>
          </div>

          <section className="allocation-table-frame">
            <table className="desktop-table allocation-table">
              <thead>
                <tr>
                  <th>Grupo</th>
                  <th>Doc</th>
                  <th>Descricao</th>
                  <th>Valor</th>
                  <th>Data Vencimento</th>
                  <th>Data realocação</th>
                </tr>
              </thead>
              <tbody>
                {allocationItemsForSelectedYear.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="desktop-empty">Nenhum lancamento para realocar</td>
                  </tr>
                ) : (
                  allocationItemsForSelectedYear.map((item) => {
                    const currentDate = allocationDraft[item.key] || item.currentDate || getDateInputFromMonth(item.currentMonth);
                    return (
                      <tr key={item.key}>
                        <td>{item.grupo}</td>
                        <td>{item.doc}</td>
                        <td className="expense-complement" title={item.descricao}>{item.descricao}</td>
                        <td className="num">{formatCurrency(item.valor)}</td>
                        <td>{formatDateBR(item.originalDate || getDateInputFromMonth(item.originalMonth))}</td>
                        <td>
                          <Input
                            type="date"
                            value={currentDate}
                            onChange={(event) => {
                              setAllocationDraft((current) => ({
                                ...current,
                                [item.key]: event.target.value,
                              }));
                            }}
                            className="allocation-month-input"
                          />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </section>

          <footer className="manual-expense-actions">
            <button type="button" onClick={() => setAllocationModalOpen(false)}>Cancelar</button>
            <button
              type="button"
              onClick={handleSaveAllocations}
              disabled={saveResultadoAlocacoes.isPending || allocationItemsForSelectedYear.length === 0}
            >
              <Save size={14} />
              {saveResultadoAlocacoes.isPending ? "Salvando..." : "Salvar"}
            </button>
          </footer>
        </DialogContent>
      </Dialog>

      <Dialog open={manualRevenueModalOpen} onOpenChange={(open) => {
        setManualRevenueModalOpen(open);
        if (!open) resetManualRevenueForm();
      }}>
        <DialogContent className="manual-expense-dialog manual-revenue-dialog">
          <DialogHeader>
            <DialogTitle>{manualRevenue.id ? "Editar receita" : "Cadastrar receita"}</DialogTitle>
            <DialogDescription>Pedido {modalPedido?.pedido}</DialogDescription>
          </DialogHeader>

          <section className="manual-expense-form manual-revenue-form">
            <label>
              <span>Codigo Forn./Cliente</span>
              <Input
                value={manualRevenue.codigoFornecedorCliente}
                onChange={(event) => setManualRevenue((current) => ({ ...current, codigoFornecedorCliente: event.target.value }))}
              />
            </label>
            <label>
              <span>Fornecedor/Cliente</span>
              <Input
                value={manualRevenue.fornecedorCliente}
                onChange={(event) => setManualRevenue((current) => ({ ...current, fornecedorCliente: event.target.value }))}
              />
            </label>
            <label>
              <span>N Doc</span>
              <Input
                type="number"
                value={manualRevenue.numeroDocumento}
                onChange={(event) => setManualRevenue((current) => ({ ...current, numeroDocumento: event.target.value }))}
              />
            </label>
            <label>
              <span>Status</span>
              <Select
                value={manualRevenue.status}
                onValueChange={(value) => setManualRevenue((current) => ({
                  ...current,
                  status: value as RevenueStatus,
                  tipoReceitaOutros: value === "Outros" ? current.tipoReceitaOutros : "",
                }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Nfe">Nfe</SelectItem>
                  <SelectItem value="Faturamento Direto">Faturamento Direto</SelectItem>
                  <SelectItem value="Outros">Outros</SelectItem>
                </SelectContent>
              </Select>
            </label>
            {manualRevenue.status === "Outros" ? (
              <label>
                <span>Tipo de receita</span>
                <Input
                  value={manualRevenue.tipoReceitaOutros}
                  onChange={(event) => setManualRevenue((current) => ({ ...current, tipoReceitaOutros: event.target.value }))}
                  placeholder="Informe o tipo da receita"
                />
              </label>
            ) : null}
            <label>
              <span>Tipo Conta</span>
              <Input
                value={manualRevenue.tipoConta}
                onChange={(event) => setManualRevenue((current) => ({ ...current, tipoConta: event.target.value }))}
              />
            </label>
            <label>
              <span>Tipo Documento</span>
              <Input
                value={manualRevenue.tipoDocumento}
                onChange={(event) => setManualRevenue((current) => ({ ...current, tipoDocumento: event.target.value }))}
              />
            </label>
            <label>
              <span>Data Emissao</span>
              <Input
                type="date"
                value={manualRevenue.dataEmissao}
                onChange={(event) => setManualRevenue((current) => ({ ...current, dataEmissao: event.target.value }))}
              />
            </label>
            <label>
              <span>Data Vencimento</span>
              <Input
                type="date"
                value={manualRevenue.dataVencimento}
                onChange={(event) => setManualRevenue((current) => ({ ...current, dataVencimento: event.target.value }))}
              />
            </label>
            <label>
              <span>Valor Total</span>
              <div className="money-input-wrap">
                <span>R$</span>
                <Input
                  value={manualRevenue.valorTotalDocumento}
                  onChange={(event) => setManualRevenue((current) => ({ ...current, valorTotalDocumento: event.target.value }))}
                />
              </div>
            </label>
            <label className="span-2">
              <span>Descricao</span>
              <Input
                value={manualRevenue.descricao}
                onChange={(event) => setManualRevenue((current) => ({ ...current, descricao: event.target.value }))}
              />
            </label>
          </section>

          <footer className="manual-expense-actions">
            <button type="button" onClick={() => setManualRevenueModalOpen(false)}>Cancelar</button>
            <button
              type="button"
              onClick={handleSaveReceita}
              disabled={createReceita.isPending || updateReceita.isPending}
            >
              <Save size={14} />
              Salvar
            </button>
          </footer>
        </DialogContent>
      </Dialog>

      <Dialog open={manualExpenseModalOpen} onOpenChange={(open) => {
        setManualExpenseModalOpen(open);
        if (!open) resetManualExpenseForm();
      }}>
        <DialogContent className="manual-expense-dialog">
          <DialogHeader>
            <DialogTitle>{manualExpense.id ? "Editar despesa" : "Cadastrar despesa"}</DialogTitle>
            <DialogDescription>Pedido {modalPedido?.pedido}</DialogDescription>
          </DialogHeader>

          <section className="manual-expense-form">
            <label>
              <span>Centro de custo</span>
              <Select
                value={manualExpense.categoria}
                onValueChange={(value) => setManualExpense((current) => ({ ...current, categoria: value as CostCategory }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {categoryOptions.map((option) => (
                    <SelectItem key={option} value={option}>{option}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label>
              <span>Codigo Forn./Cliente</span>
              <Input
                value={manualExpense.codigoFornecedorCliente}
                onChange={(event) => setManualExpense((current) => ({ ...current, codigoFornecedorCliente: event.target.value }))}
              />
            </label>
            <label className="span-2">
              <span>Fornecedor/Cliente</span>
              <Input
                value={manualExpense.fornecedorCliente}
                onChange={(event) => setManualExpense((current) => ({ ...current, fornecedorCliente: event.target.value }))}
              />
            </label>
            <label>
              <span>Numero Documento</span>
              <Input
                value={manualExpense.numeroDocumento}
                onChange={(event) => setManualExpense((current) => ({ ...current, numeroDocumento: event.target.value }))}
              />
            </label>
            <label>
              <span>Tipo Conta</span>
              <Input
                value={manualExpense.tipoConta}
                onChange={(event) => setManualExpense((current) => ({ ...current, tipoConta: event.target.value }))}
              />
            </label>
            <label>
              <span>Tipo Documento</span>
              <Input
                value={manualExpense.tipoDocumento}
                onChange={(event) => setManualExpense((current) => ({ ...current, tipoDocumento: event.target.value }))}
              />
            </label>
            <label>
              <span>Data Emissao</span>
              <Input
                value={manualExpense.dataEmissao}
                onChange={(event) => setManualExpense((current) => ({ ...current, dataEmissao: event.target.value }))}
              />
            </label>
            <label>
              <span>Data Vencimento</span>
              <Input
                value={manualExpense.dataVencimento}
                onChange={(event) => setManualExpense((current) => ({ ...current, dataVencimento: event.target.value }))}
              />
            </label>
            <label>
              <span>Valor Total</span>
              <div className="money-input-wrap">
                <span>R$</span>
                <Input
                  value={manualExpense.valorTotalDocumento}
                  onChange={(event) => setManualExpense((current) => ({ ...current, valorTotalDocumento: event.target.value }))}
                />
              </div>
            </label>
            <label className="span-2">
              <span>Complemento</span>
              <Input
                value={manualExpense.complemento}
                onChange={(event) => setManualExpense((current) => ({ ...current, complemento: event.target.value }))}
              />
            </label>
            <label className="span-2">
              <span>Observacoes (Aprovacao)</span>
              <Input
                value={manualExpense.observacoesAprovacao}
                onChange={(event) => setManualExpense((current) => ({ ...current, observacoesAprovacao: event.target.value }))}
              />
            </label>
            {manualExpense.categoria === "Outros" && (
              <label className="span-2">
                <span>Justificativa Outros</span>
                <Input
                  value={manualExpense.justificativaOutros}
                  onChange={(event) => setManualExpense((current) => ({ ...current, justificativaOutros: event.target.value }))}
                />
              </label>
            )}
          </section>

          <footer className="manual-expense-actions">
            <button type="button" onClick={() => setManualExpenseModalOpen(false)}>
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => {
                if (manualExpense.categoria === "Outros" && !manualExpense.justificativaOutros.trim()) {
                  toast.error("Informe a justificativa para Outros.");
                  return;
                }
                handleCreateDespesaManual();
              }}
              disabled={createDespesaManual.isPending || updateDespesa.isPending}
            >
              <Save size={14} />
              {createDespesaManual.isPending || updateDespesa.isPending ? "Salvando..." : "Salvar"}
            </button>
          </footer>
        </DialogContent>
      </Dialog>

      <Dialog open={linkModalOpen} onOpenChange={setLinkModalOpen}>
        <DialogContent className="expense-link-dialog">
          <DialogHeader>
            <DialogTitle>Vincular saida ao Pedido {modalPedido?.pedido}</DialogTitle>
            <DialogDescription>Selecione uma despesa disponivel da tabela geral.</DialogDescription>
          </DialogHeader>

          <section className="desktop-filters link-filters">
            <label>Tipo Conta:</label>
            <Select value={linkTipoContaFilter} onValueChange={setLinkTipoContaFilter}>
              <SelectTrigger className="desktop-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="TODOS">TODOS</SelectItem>
                <SelectItem value="Pagar">Pagar</SelectItem>
                <SelectItem value="Receber">Receber</SelectItem>
              </SelectContent>
            </Select>
            <label>Tipo:</label>
            <Select value={linkCategory} onValueChange={(value) => setLinkCategory(value as CostCategory)}>
              <SelectTrigger className="desktop-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {categoryOptions.map((option) => (
                  <SelectItem key={option} value={option}>{option}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <label className="desktop-search-label">
              <Search size={13} /> Buscar:
            </label>
            <Input
              value={linkSearchTerm}
              onChange={(event) => setLinkSearchTerm(event.target.value)}
              className="desktop-search"
            />
          </section>
          {linkCategory === "Outros" && (
            <Input
              value={linkJustificativa}
              onChange={(event) => setLinkJustificativa(event.target.value)}
              className="link-justification"
              placeholder="Justificativa obrigatoria para Outros"
            />
          )}

          <div className="modal-table-frame link-table-frame">
            <table className="desktop-table modal-expenses-table">
              <thead>
                <tr>
                  <th>Codigo Forn./Cliente</th>
                  <th>Fornecedor/Cliente</th>
                  <th>Numero Documento</th>
                  <th>Tipo Conta</th>
                  <th>Tipo Documento</th>
                  <th>Data Emissao</th>
                  <th>Data Vencimento</th>
                  <th>Valor Total</th>
                  <th>Complemento</th>
                  <th>Observacoes (Aprovacao)</th>
                  <th>Acoes</th>
                </tr>
              </thead>
              <tbody>
                {isLoadingAvailableExpenses ? (
                  <tr>
                    <td colSpan={11} className="desktop-empty">Carregando despesas disponiveis...</td>
                  </tr>
                ) : availableExpenses.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="desktop-empty">Nenhuma despesa disponivel</td>
                  </tr>
                ) : (
                  availableExpenses.map((despesa: any) => (
                    <tr key={despesa.id}>
                      <td>{despesa.codigoFornecedorCliente}</td>
                      <td className="desktop-client">{despesa.fornecedorCliente}</td>
                      <td>{despesa.numeroDocumento}</td>
                      <td>{despesa.tipoConta}</td>
                      <td>{despesa.tipoDocumento}</td>
                      <td>{formatDateBR(despesa.dataEmissao)}</td>
                      <td>{formatDateBR(despesa.dataVencimento)}</td>
                      <td className="num">{formatCurrency(despesa.valorTotalDocumento)}</td>
                      <td className="expense-complement" title={despesa.complemento || ""}>{despesa.complemento}</td>
                      <td>{despesa.observacoesAprovacao}</td>
                      <td>
                        <button
                          type="button"
                          className="table-icon-button"
                          onClick={() => {
                            if (linkCategory === "Outros" && !linkJustificativa.trim()) {
                              toast.error("Informe a justificativa para Outros.");
                              return;
                            }
                            handleVincularDespesa(despesa);
                          }}
                          disabled={vincularDespesa.isPending}
                          title="Vincular"
                        >
                          <Link2 size={15} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <PaginationControls
            page={linkPage}
            pageSize={linkPageSize}
            total={availableExpensesTotal}
            totalPages={availableExpensesTotalPages}
            onPageChange={setLinkPage}
            onPageSizeChange={setLinkPageSize}
            pageSizeOptions={[25, 50, 100]}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
