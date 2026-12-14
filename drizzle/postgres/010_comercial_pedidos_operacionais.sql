BEGIN;

CREATE TABLE IF NOT EXISTS crti_homologacao.comercial_pedidos_operacionais (
  id_pedido text PRIMARY KEY,
  manual boolean NOT NULL DEFAULT false,
  dados jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(dados) = 'object'),
  excluido_em timestamptz,
  carga_na_exclusao timestamptz
);

CREATE TABLE IF NOT EXISTS crti_homologacao.comercial_pedidos_eventos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id_pedido text NOT NULL REFERENCES crti_homologacao.comercial_pedidos_operacionais (id_pedido),
  natureza text NOT NULL CHECK (natureza IN ('contato', 'alteracao')),
  usuario text NOT NULL,
  dados jsonb NOT NULL CHECK (jsonb_typeof(dados) = 'object'),
  ocorrido_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS comercial_pedidos_eventos_consulta_idx
  ON crti_homologacao.comercial_pedidos_eventos (id_pedido, natureza, ocorrido_em DESC, id DESC);

COMMIT;
