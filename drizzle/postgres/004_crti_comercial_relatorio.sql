BEGIN;

ALTER TABLE crti_homologacao.comercial_atualizacoes
  ADD COLUMN IF NOT EXISTS relatorio jsonb;

COMMIT;
