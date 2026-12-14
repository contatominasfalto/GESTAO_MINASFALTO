export const COMMERCIAL_PAGE_SIZE = 100;

export const COMMERCIAL_SORT_COLUMNS = [
  "pedido", "dataPedido", "cliente", "status", "prioridade", "qtde", "qtdeTapFacil",
  "qtdeGranel", "saldoTapFacil", "saldoGranel", "totalPedido", "saldo", "dataEntrega",
] as const;

export type CommercialSortColumn = typeof COMMERCIAL_SORT_COLUMNS[number];
export type CommercialPage = { page: number; sortBy: CommercialSortColumn; direction: "asc" | "desc" };

export const COMMERCIAL_COLUMN_LABELS: Record<CommercialSortColumn, string> = {
  pedido: "Pedido",
  dataPedido: "Data Ped.",
  cliente: "Cliente",
  status: "Status",
  prioridade: "Prioridade",
  qtde: "Qtde",
  qtdeTapFacil: "Tap Fácil",
  qtdeGranel: "A Granel",
  totalPedido: "Total (R$)",
  saldoTapFacil: "Saldo Tap Fácil (sacos)",
  saldoGranel: "Saldo a granel (t)",
  saldo: "Saldo (R$)",
  dataEntrega: "Data Entrega",
};
