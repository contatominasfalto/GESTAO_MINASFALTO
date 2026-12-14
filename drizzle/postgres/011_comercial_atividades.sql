BEGIN;

CREATE TABLE IF NOT EXISTS crti_homologacao.comercial_atividades (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  descricao text NOT NULL CHECK (length(btrim(descricao)) BETWEEN 1 AND 2000),
  criado_por text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON crti_homologacao.comercial_atividades TO minasfalto_comercial_app;

COMMIT;
