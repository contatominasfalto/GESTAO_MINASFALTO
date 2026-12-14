BEGIN;

CREATE TABLE IF NOT EXISTS crti_homologacao.pedidos_obras (
  pedido bigint PRIMARY KEY,
  data_pedido date NOT NULL,
  cliente text NOT NULL,
  status text NOT NULL CHECK (status IN ('APROVADO', 'CONCLUIDO', 'CANCELADO')),
  valor_pedido numeric NOT NULL CHECK (valor_pedido >= 0),
  valor_saida numeric NOT NULL CHECK (valor_saida >= 0),
  itens jsonb NOT NULL,
  ativo boolean NOT NULL DEFAULT true
);

CREATE INDEX IF NOT EXISTS pedidos_obras_data_idx
  ON crti_homologacao.pedidos_obras (data_pedido DESC, pedido DESC) WHERE ativo;

CREATE TABLE IF NOT EXISTS crti_homologacao.pedidos_obras_carga (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  coletado_em timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS crti_homologacao.obras_vinculos (
  id_origem text PRIMARY KEY,
  pedido bigint NOT NULL REFERENCES crti_homologacao.pedidos_obras(pedido),
  tipo text NOT NULL CHECK (tipo IN ('PAGAR', 'RECEBER')),
  dados jsonb NOT NULL
);

CREATE INDEX IF NOT EXISTS obras_vinculos_pedido_idx ON crti_homologacao.obras_vinculos (pedido);
GRANT SELECT, INSERT ON crti_homologacao.obras_vinculos TO minasfalto_comercial_app;

GRANT SELECT ON crti_homologacao.pedidos_obras, crti_homologacao.pedidos_obras_carga
  TO minasfalto_comercial_app;
GRANT SELECT, INSERT, UPDATE ON crti_homologacao.pedidos_obras, crti_homologacao.pedidos_obras_carga
  TO minasfalto_hop_writer;

COMMIT;
