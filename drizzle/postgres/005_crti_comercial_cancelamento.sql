BEGIN;

ALTER TABLE crti_homologacao.comercial_atualizacoes
  ADD COLUMN fase text CHECK (fase IN ('coleta', 'gravacao')),
  ADD COLUMN cancelamento_em timestamptz,
  DROP CONSTRAINT comercial_atualizacoes_situacao_check,
  ADD CONSTRAINT comercial_atualizacoes_situacao_check
    CHECK (situacao IN ('pendente', 'executando', 'concluida', 'falhou', 'cancelada'));

CREATE FUNCTION crti_homologacao.cancelar_atualizacao_comercial(execucao_id bigint)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  WITH cancelada AS (
    UPDATE crti_homologacao.comercial_atualizacoes
       SET cancelamento_em = now(),
           situacao = CASE WHEN situacao = 'pendente' THEN 'cancelada' ELSE situacao END,
           concluida_em = CASE WHEN situacao = 'pendente' THEN now() ELSE concluida_em END
     WHERE id = execucao_id
       AND cancelamento_em IS NULL
       AND (situacao = 'pendente' OR (situacao = 'executando' AND fase = 'coleta'))
    RETURNING id
  )
  SELECT EXISTS (SELECT FROM cancelada);
$$;

REVOKE ALL ON FUNCTION crti_homologacao.cancelar_atualizacao_comercial(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crti_homologacao.cancelar_atualizacao_comercial(bigint) TO minasfalto_comercial_app;

COMMIT;
