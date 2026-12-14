BEGIN;

GRANT SELECT ON crti_homologacao.financeiro, crti_homologacao.financeiro_cargas
  TO minasfalto_comercial_app;

COMMIT;
