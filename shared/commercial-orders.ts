export const COMMERCIAL_PAGE_SIZE = 100;

export const COMMERCIAL_SORT_COLUMNS = [
  "pedido", "dataPedido", "cliente", "status", "prioridade", "qtde", "qtdeTapFacil",
  "qtdeGranel", "totalPedido", "saldoTapFacil", "saldoGranel", "saldo", "dataEntrega",
] as const;

export type CommercialSortColumn = typeof COMMERCIAL_SORT_COLUMNS[number];
export type CommercialPage = { page: number; sortBy: CommercialSortColumn; direction: "asc" | "desc" };
