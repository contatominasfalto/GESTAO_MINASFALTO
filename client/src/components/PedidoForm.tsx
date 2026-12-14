import { COMMERCIAL_COLUMN_LABELS as labels } from "@shared/commercial-orders";
import { trpc } from "@/lib/trpc";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";

interface PedidoFormProps {
  pedido?: any;
  homologation?: boolean;
  onSuccess?: () => void;
}

const STATUS_SAIDA_OK = "SA\u00cdDA OK";

const normalizePrioridade = (value: unknown) => value === "PRIORIDADE" ? "PRIORIDADE" : "NORMAL";

const normalizeStatus = (value: unknown) => {
  const text = String(value || "").toUpperCase();
  if (text === "CANCELADO") return "CANCELADO";
  if (text.includes("SA") && text.includes("OK")) return STATUS_SAIDA_OK;
  return "PENDENTE";
};

export default function PedidoForm({ pedido, homologation, onSuccess }: PedidoFormProps) {
  const fieldId = useId();
  const imported = pedido?.importado === true;
  const [formData, setFormData] = useState({
    dataPedido: "",
    cliente: "",
    pedido: "",
    situacao: "Aprovado",
    qtde: 0,
    valorUnit: 0,
    totalPedido: 0,
    saldo: 0,
    percentual: 0,
    prioridade: "NORMAL",
    qtdeGranel: 0,
    qtdeTapFacil: 0,
    status: "PENDENTE",
    dataEntrega: "",
    observacoes: "",
  });

  useEffect(() => {
    if (!pedido) return;
    setFormData({
      dataPedido: pedido.dataPedido || "",
      cliente: pedido.cliente || "",
      pedido: pedido.pedido || "",
      situacao: pedido.situacao || "Aprovado",
      qtde: Number(pedido.qtde) || 0,
      valorUnit: Number(pedido.valorUnit) || 0,
      totalPedido: Number(pedido.totalPedido) || 0,
      saldo: Number(pedido.saldo) || 0,
      percentual: Number(pedido.percentual) || 0,
      prioridade: normalizePrioridade(pedido.prioridade),
      qtdeGranel: Number(pedido.qtdeGranel) || 0,
      qtdeTapFacil: Number(pedido.qtdeTapFacil) || 0,
      status: normalizeStatus(pedido.status),
      dataEntrega: pedido.dataEntrega || "",
      observacoes: pedido.observacoes || "",
    });
  }, [pedido]);

  const { mutate: createPedido, isPending: isCreating } = trpc.pedidos.create.useMutation({
    onSuccess: () => {
      toast.success("Pedido criado com sucesso!");
      onSuccess?.();
    },
    onError: (error) => toast.error(`Erro: ${error.message}`),
  });

  const { mutate: updatePedido, isPending: isUpdating } = trpc.pedidos.update.useMutation({
    onSuccess: () => {
      toast.success("Pedido atualizado com sucesso!");
      onSuccess?.();
    },
    onError: (error) => toast.error(`Erro: ${error.message}`),
  });

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!formData.cliente || !formData.pedido) {
      toast.error("Cliente e número do pedido são obrigatórios");
      return;
    }

    if (pedido) {
      updatePedido({
        id: pedido.id,
        data: {
          ...formData,
          prioridade: normalizePrioridade(formData.prioridade),
          status: normalizeStatus(formData.status),
        } as any,
      });
      return;
    }

    createPedido({
      ...formData,
      prioridade: normalizePrioridade(formData.prioridade),
      status: normalizeStatus(formData.status),
    } as any);
  };

  const handleChange = (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = event.target;
    const numeric = ["qtde", "valorUnit", "totalPedido", "saldo", "percentual", "qtdeGranel", "qtdeTapFacil"];
    setFormData((previous) => ({
      ...previous,
      [name]: numeric.includes(name) ? parseFloat(value) || 0 : value,
    }));
  };

  const setSelect = (name: string, value: string) => {
    setFormData((previous) => ({ ...previous, [name]: value }));
  };

  const pending = isCreating || isUpdating;
  const displayedValue = (value: number | string | null | undefined, decimals = 0, currency = false) => {
    if (value == null) return "—";
    return new Intl.NumberFormat("pt-BR", currency ? { style: "currency", currency: "BRL" } : {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(Number(value));
  };

  return (
    <form onSubmit={handleSubmit} className="desktop-form pedido-form">
      <div className="form-grid">
        <label htmlFor={`${fieldId}-pedido`}>{labels.pedido} *</label>
        <Input id={`${fieldId}-pedido`} name="pedido" value={formData.pedido} onChange={handleChange} disabled={Boolean(pedido)} />
        <label htmlFor={`${fieldId}-dataPedido`}>{labels.dataPedido}</label>
        <Input readOnly={imported} id={`${fieldId}-dataPedido`} name="dataPedido" value={formData.dataPedido} onChange={handleChange} />

        <label htmlFor={`${fieldId}-cliente`}>{labels.cliente} *</label>
        <Input readOnly={imported} id={`${fieldId}-cliente`} name="cliente" value={formData.cliente} onChange={handleChange} className="span-3" />

        <label htmlFor={`${fieldId}-status`}>{labels.status}</label>
        {imported ? <Input id={`${fieldId}-status`} readOnly value={pedido.status ?? ""} /> : <Select value={formData.status} onValueChange={(value) => setSelect("status", value)}>
          <SelectTrigger id={`${fieldId}-status`}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="PENDENTE">PENDENTE</SelectItem>
            <SelectItem value={STATUS_SAIDA_OK}>{STATUS_SAIDA_OK}</SelectItem>
            <SelectItem value="CANCELADO">CANCELADO</SelectItem>
          </SelectContent>
        </Select>}
        <label htmlFor={`${fieldId}-prioridade`}>{labels.prioridade}</label>
        <Select value={formData.prioridade} onValueChange={(value) => setSelect("prioridade", value)}>
          <SelectTrigger id={`${fieldId}-prioridade`}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="NORMAL">NORMAL</SelectItem>
            <SelectItem value="PRIORIDADE">PRIORIDADE</SelectItem>
          </SelectContent>
        </Select>

        <label htmlFor={`${fieldId}-qtde`}>{labels.qtde}</label>
        <Input readOnly={imported} id={`${fieldId}-qtde`} name="qtde" value={imported ? displayedValue(pedido.qtde) : formData.qtde} onChange={handleChange} />
        <label htmlFor={`${fieldId}-qtdeTapFacil`}>{labels.qtdeTapFacil}</label>
        <Input readOnly={imported} id={`${fieldId}-qtdeTapFacil`} name="qtdeTapFacil" value={imported ? displayedValue(pedido.qtdeTapFacil) : formData.qtdeTapFacil} onChange={handleChange} />

        <label htmlFor={`${fieldId}-qtdeGranel`}>{labels.qtdeGranel}</label>
        <Input readOnly={imported} id={`${fieldId}-qtdeGranel`} name="qtdeGranel" value={imported ? displayedValue(pedido.qtdeGranel, 3) : formData.qtdeGranel} onChange={handleChange} />
        {homologation && <>
          <label htmlFor={`${fieldId}-saldoTapFacil`}>{labels.saldoTapFacil}</label>
          <Input id={`${fieldId}-saldoTapFacil`} name="saldoTapFacil" readOnly value={pedido?.saldoTapFacil == null ? "A conferir" : displayedValue(pedido.saldoTapFacil)} />
          <label htmlFor={`${fieldId}-saldoGranel`}>{labels.saldoGranel}</label>
          <Input id={`${fieldId}-saldoGranel`} name="saldoGranel" readOnly value={pedido?.saldoGranel == null ? "A conferir" : displayedValue(pedido.saldoGranel, 3)} />
        </>}

        <label htmlFor={`${fieldId}-totalPedido`}>{labels.totalPedido}</label>
        <Input readOnly={imported} id={`${fieldId}-totalPedido`} name="totalPedido" value={imported ? displayedValue(pedido.totalPedido, 2, true) : formData.totalPedido} onChange={handleChange} />
        <label htmlFor={`${fieldId}-saldo`}>{labels.saldo}</label>
        <Input readOnly={imported} id={`${fieldId}-saldo`} name="saldo" value={imported ? displayedValue(pedido.saldo, 2, true) : formData.saldo} onChange={handleChange} />
        <label htmlFor={`${fieldId}-dataEntrega`}>{labels.dataEntrega}</label>
        <Input id={`${fieldId}-dataEntrega`} name="dataEntrega" value={formData.dataEntrega} onChange={handleChange} />

        <label className="textarea-label">Observações</label>
        <Textarea name="observacoes" value={formData.observacoes} onChange={handleChange} className="span-3 desktop-textarea" />
      </div>

      <div className="desktop-form-actions">
        <button type="button" className="desktop-cancel" onClick={() => onSuccess?.()}>× Cancelar</button>
        <button type="submit" className="desktop-save" disabled={pending}>▣ Salvar</button>
      </div>
    </form>
  );
}
