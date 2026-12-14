BEGIN;

CREATE TABLE IF NOT EXISTS crti_homologacao.hop_execucao_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  execucao_id bigint NOT NULL REFERENCES crti_homologacao.comercial_atualizacoes(id),
  criado_em timestamptz NOT NULL,
  modulo text NOT NULL,
  tentativa integer NOT NULL,
  origem text NOT NULL CHECK (origem IN ('stdout', 'stderr', 'worker')),
  mensagem text NOT NULL
);

CREATE INDEX IF NOT EXISTS hop_execucao_logs_execucao_idx
  ON crti_homologacao.hop_execucao_logs (execucao_id, id);

GRANT SELECT, INSERT ON crti_homologacao.hop_execucao_logs TO minasfalto_hop_writer;
GRANT SELECT ON crti_homologacao.hop_execucao_logs TO minasfalto_comercial_app;

COMMIT;
