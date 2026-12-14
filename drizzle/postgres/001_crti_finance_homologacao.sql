BEGIN;

CREATE SCHEMA IF NOT EXISTS crti_homologacao;

CREATE TABLE IF NOT EXISTS crti_homologacao.financeiro_cargas (
  coletado_em timestamptz PRIMARY KEY,
  sha256 text NOT NULL CHECK (length(sha256) = 64),
  registros integer NOT NULL CHECK (registros > 0),
  carregado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crti_homologacao.financeiro (
  id_origem text PRIMARY KEY CHECK (length(id_origem) > 0),
  dados jsonb NOT NULL CHECK (
    jsonb_typeof(dados) = 'object'
    AND dados ? 'id_origem'
    AND dados ->> 'id_origem' = id_origem
  ),
  coletado_em timestamptz NOT NULL REFERENCES crti_homologacao.financeiro_cargas
);

GRANT USAGE ON SCHEMA crti_homologacao TO minasfalto_hop_writer;
GRANT SELECT, INSERT, UPDATE ON crti_homologacao.financeiro, crti_homologacao.financeiro_cargas TO minasfalto_hop_writer;

COMMIT;
