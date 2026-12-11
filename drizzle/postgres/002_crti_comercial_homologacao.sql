BEGIN;

CREATE SCHEMA IF NOT EXISTS crti_homologacao;

CREATE TABLE IF NOT EXISTS crti_homologacao.comercial_itens (
  id_pedido text NOT NULL,
  id_item text NOT NULL,
  id_material text NOT NULL,
  situacao text NOT NULL,
  dados jsonb NOT NULL,
  primeira_coleta timestamptz NOT NULL,
  ultima_alteracao_coletada timestamptz NOT NULL,
  PRIMARY KEY (id_pedido, id_item)
);

CREATE TABLE IF NOT EXISTS crti_homologacao.comercial_cargas (
  coletado_em timestamptz PRIMARY KEY,
  sha256 text NOT NULL,
  itens integer NOT NULL CHECK (itens > 0),
  itens_alterados bigint NOT NULL CHECK (itens_alterados >= 0),
  carregado_em timestamptz NOT NULL DEFAULT now()
);

COMMIT;
