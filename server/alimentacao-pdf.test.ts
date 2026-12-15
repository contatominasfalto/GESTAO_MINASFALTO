import { describe, expect, it } from "vitest";
import { aggregateAlimentacaoPdfRows } from "./alimentacao-pdf";
import { detalharCustosExtrasAlimentacao } from "../shared/alimentacao-report";
import {
  createPdf,
  drawPhysicalSignatureBlock,
  PDF_PAGE_HEIGHT,
  PDF_PAGE_WIDTH,
  type PdfImage,
} from "./medicao-pdf";

const rows = [
  {
    funcionario: "ANA",
    fornecedor: "JOELMA",
    setor: "USINA",
    tipo: "almoco",
    dataRefeicao: "2026-07-01",
    quantidade: 2,
    valorTotal: 40,
  },
  {
    funcionario: "ANA",
    fornecedor: "JOELMA",
    setor: "USINA",
    tipo: "almoco",
    dataRefeicao: "2026-07-02",
    quantidade: 1,
    valorTotal: 20,
  },
  {
    funcionario: "BIA",
    fornecedor: "ROCHA",
    setor: "OBRAS",
    tipo: "jantar",
    dataRefeicao: "2026-08-01",
    quantidade: 1,
    valorTotal: 25,
  },
];

describe("PDF do relatorio de alimentacao", () => {
  it("agrupa por funcionario", () => {
    expect(aggregateAlimentacaoPdfRows(rows, "funcionario")).toEqual([
      { nome: "ANA", quantidade: 3, total: 60 },
      { nome: "BIA", quantidade: 1, total: 25 },
    ]);
  });

  it("agrupa por mes", () => {
    expect(aggregateAlimentacaoPdfRows(rows, "mensal")).toEqual([
      { nome: "2026-08", quantidade: 1, total: 25 },
      { nome: "2026-07", quantidade: 3, total: 60 },
    ]);
  });

  it("detalha cada custo extra de grupo uma unica vez", () => {
    const detail = detalharCustosExtrasAlimentacao([
      {
        id: 10,
        dataRefeicao: "2026-08-10",
        fornecedor: "JOELMA",
        numeroNota: "NF-123",
        tipo: "almoco",
        observacao: "Entrega especial",
        valorExtra: 35.5,
        quantidade: 2,
        funcionario: "ANA",
        setor: "USINA",
      },
      {
        id: 10,
        dataRefeicao: "2026-08-10",
        fornecedor: "JOELMA",
        numeroNota: "NF-123",
        tipo: "almoco",
        observacao: "Entrega especial",
        valorExtra: 35.5,
        quantidade: 1,
        funcionario: "BIA",
        setor: "OBRAS",
      },
      { id: 11, valorExtra: 0, funcionario: "CARLA" },
    ]);

    expect(detail).toEqual([
      {
        id: 10,
        dataRefeicao: "2026-08-10",
        fornecedor: "JOELMA",
        numeroNota: "NF-123",
        tipo: "almoco",
        observacao: "Entrega especial",
        valorExtra: 35.5,
        quantidadeRefeicoes: 3,
        funcionarios: ["ANA", "BIA"],
        setores: ["USINA", "OBRAS"],
      },
    ]);
  });

  it("agrupa custos extras por data para o grafico", () => {
    expect(
      aggregateAlimentacaoPdfRows(
        [
          { id: 1, dataRefeicao: "2026-08-01", valorExtra: 10, quantidade: 1 },
          { id: 2, dataRefeicao: "2026-08-01", valorExtra: 15, quantidade: 1 },
        ],
        "custos_extras"
      )
    ).toEqual([{ nome: "2026-08-01", quantidade: 2, total: 25 }]);
  });

  it("combina grafico paisagem e dados em formato vertical", () => {
    const image: PdfImage = { data: Buffer.alloc(0), width: 1, height: 1 };
    const pdf = createPdf(
      [
        {
          content: drawPhysicalSignatureBlock(100, PDF_PAGE_HEIGHT),
          width: PDF_PAGE_HEIGHT,
          height: PDF_PAGE_WIDTH,
        },
        { content: "" },
      ],
      image,
      image
    ).toString("binary");

    expect(pdf).toContain(
      `/MediaBox [0 0 ${PDF_PAGE_HEIGHT} ${PDF_PAGE_WIDTH}]`
    );
    expect(pdf).toContain(
      `/MediaBox [0 0 ${PDF_PAGE_WIDTH} ${PDF_PAGE_HEIGHT}]`
    );
    expect(pdf).not.toContain("/SIG");
    expect(pdf).toContain("MINASFALTO INDUSTRIA E COMERCIO LTDA");
    expect(pdf).not.toContain("MARCO AURELIO BARRETO MODESTO");
    expect(pdf).not.toContain("055.467.797-05");
    expect(pdf).not.toContain("1.481.440");
  });
});
