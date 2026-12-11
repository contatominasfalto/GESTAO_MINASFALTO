BEGIN;

CREATE TABLE IF NOT EXISTS crti_homologacao.comercial_usuarios (
  id integer PRIMARY KEY,
  username text UNIQUE,
  open_id text NOT NULL UNIQUE,
  dados jsonb NOT NULL CHECK (jsonb_typeof(dados) = 'object')
);

CREATE TABLE IF NOT EXISTS crti_homologacao.comercial_permissoes_usuarios (
  usuario_id integer NOT NULL REFERENCES crti_homologacao.comercial_usuarios(id),
  recurso text NOT NULL,
  acao text NOT NULL,
  efeito text NOT NULL CHECK (efeito IN ('allow', 'deny', 'view')),
  PRIMARY KEY (usuario_id, recurso, acao)
);

CREATE TABLE IF NOT EXISTS crti_homologacao.comercial_permissoes_perfis (
  perfil text NOT NULL,
  recurso text NOT NULL,
  acao text NOT NULL,
  efeito text NOT NULL CHECK (efeito IN ('allow', 'deny', 'view')),
  PRIMARY KEY (perfil, recurso, acao)
);

COMMIT;
