BEGIN;
ALTER TABLE crti_homologacao.obras_vinculos
  ADD COLUMN IF NOT EXISTS id integer GENERATED ALWAYS AS IDENTITY;
CREATE UNIQUE INDEX IF NOT EXISTS obras_vinculos_id_idx ON crti_homologacao.obras_vinculos(id);

CREATE TABLE IF NOT EXISTS crti_homologacao.obras_financeiro (
  pedido bigint PRIMARY KEY REFERENCES crti_homologacao.pedidos_obras(pedido),
  dados jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS crti_homologacao.obras_alocacoes (
  pedido bigint NOT NULL REFERENCES crti_homologacao.pedidos_obras(pedido),
  item_tipo text NOT NULL CHECK (item_tipo IN ('receita', 'despesa', 'custo')),
  item_id integer NOT NULL,
  data_referencia date NOT NULL,
  PRIMARY KEY (pedido, item_tipo, item_id)
);
CREATE TABLE IF NOT EXISTS crti_homologacao.obras_custos (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  chave text UNIQUE NOT NULL,
  pedido bigint NOT NULL REFERENCES crti_homologacao.pedidos_obras(pedido),
  documento text NOT NULL,
  data_emissao date NOT NULL,
  valor numeric NOT NULL,
  material text NOT NULL,
  ativo boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS obras_custos_pedido_idx ON crti_homologacao.obras_custos(pedido) WHERE ativo;
GRANT SELECT, INSERT, UPDATE, DELETE ON crti_homologacao.obras_vinculos,
  crti_homologacao.obras_financeiro, crti_homologacao.obras_alocacoes TO minasfalto_comercial_app;
GRANT SELECT ON crti_homologacao.obras_custos TO minasfalto_comercial_app;
GRANT SELECT, INSERT, UPDATE ON crti_homologacao.obras_custos TO minasfalto_hop_writer;
COMMIT;
