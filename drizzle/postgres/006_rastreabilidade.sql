BEGIN;

CREATE TABLE IF NOT EXISTS crti_homologacao.system_audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "occurredAt" timestamptz NOT NULL DEFAULT now(),
  "userId" integer,
  username text,
  "displayName" text,
  module text NOT NULL,
  action text NOT NULL,
  "procedurePath" text NOT NULL,
  "entityType" text,
  "entityId" text,
  description text NOT NULL,
  result text NOT NULL CHECK (result IN ('success', 'error')),
  "ipAddress" text,
  "userAgent" text,
  "inputData" text,
  "errorMessage" text
);

CREATE INDEX IF NOT EXISTS homolog_audit_timeline_idx
  ON crti_homologacao.system_audit_log ("occurredAt" DESC, id DESC);

COMMIT;
