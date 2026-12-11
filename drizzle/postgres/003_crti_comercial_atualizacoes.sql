BEGIN;

CREATE TABLE IF NOT EXISTS crti_homologacao.comercial_atualizacoes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  origem text NOT NULL CHECK (origem IN ('manual', 'agenda')),
  horario_programado timestamptz UNIQUE,
  solicitante integer,
  situacao text NOT NULL DEFAULT 'pendente'
    CHECK (situacao IN ('pendente', 'executando', 'concluida', 'falhou')),
  solicitada_em timestamptz NOT NULL DEFAULT now(),
  iniciada_em timestamptz,
  concluida_em timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS comercial_atualizacao_ativa
  ON crti_homologacao.comercial_atualizacoes ((true))
  WHERE situacao IN ('pendente', 'executando');

COMMIT;
