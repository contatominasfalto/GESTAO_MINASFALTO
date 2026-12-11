BEGIN;

CREATE TABLE IF NOT EXISTS crti_homologacao.comercial_saidas (
  id_saida text PRIMARY KEY,
  id_pedido text NOT NULL,
  id_material text NOT NULL,
  unidade text NOT NULL CHECK (unidade IN ('SC', 'TN')),
  quantidade numeric NOT NULL CHECK (quantidade >= 0 AND (unidade <> 'SC' OR trunc(quantidade) = quantidade)),
  valor_liquido numeric NOT NULL CHECK (valor_liquido >= 0)
);

CREATE INDEX IF NOT EXISTS comercial_saidas_pedido_material_idx
  ON crti_homologacao.comercial_saidas (id_pedido, id_material, unidade);

ALTER TABLE crti_homologacao.comercial_cargas
  ADD COLUMN IF NOT EXISTS saidas_validadas boolean NOT NULL DEFAULT false;

CREATE OR REPLACE VIEW crti_homologacao.comercial_saldos AS
WITH itens AS (
  SELECT id_pedido, id_material, dados->>'unidade' AS unidade,
    max(dados->>'data_ped') AS data_pedido,
    max(dados->>'cliente_ped') AS cliente,
    max(situacao) AS situacao,
    sum((dados->>'qtde_ped')::numeric) AS quantidade,
    max((dados->>'valor_total_pedido')::numeric) AS valor_pedido,
    bool_or(replace(upper(dados->>'material'), 'Á', 'A') LIKE '%TAPFACIL%') AS tapfacil,
    bool_or(dados->>'material' ILIKE '%GRANEL%') AS granel
  FROM crti_homologacao.comercial_itens
  GROUP BY id_pedido, id_material, dados->>'unidade'
), saidas AS (
  SELECT id_pedido, id_material, unidade,
    sum(quantidade) AS quantidade, sum(valor_liquido) AS valor
  FROM crti_homologacao.comercial_saidas
  GROUP BY id_pedido, id_material, unidade
), pedidos AS (
  SELECT i.id_pedido, max(i.data_pedido) AS data_pedido, max(i.cliente) AS cliente,
    max(i.situacao) AS situacao, max(i.valor_pedido) AS valor_pedido,
    coalesce(sum(i.quantidade) FILTER (WHERE i.unidade = 'SC' AND i.tapfacil), 0) AS sacos,
    coalesce(sum(i.quantidade) FILTER (WHERE i.unidade = 'TN' AND i.granel), 0) AS toneladas,
    coalesce(sum(greatest(i.quantidade - coalesce(s.quantidade, 0), 0)) FILTER (WHERE i.unidade = 'SC' AND i.tapfacil), 0) AS saldo_sacos,
    coalesce(sum(greatest(i.quantidade - coalesce(s.quantidade, 0), 0)) FILTER (WHERE i.unidade = 'TN' AND i.granel), 0) AS saldo_toneladas,
    coalesce(sum(s.valor), 0) AS valor_saidas
  FROM itens i
  LEFT JOIN saidas s USING (id_pedido, id_material, unidade)
  GROUP BY i.id_pedido
), ultima_carga AS (
  SELECT saidas_validadas FROM crti_homologacao.comercial_cargas ORDER BY coletado_em DESC LIMIT 1
)
SELECT id_pedido, data_pedido, cliente, situacao, valor_pedido, sacos, toneladas,
  CASE WHEN encerrado THEN 0 WHEN saidas_validadas THEN saldo_sacos END AS saldo_sacos,
  CASE WHEN encerrado THEN 0 WHEN saidas_validadas THEN saldo_toneladas END AS saldo_toneladas,
  CASE WHEN encerrado THEN 0 WHEN saidas_validadas AND valor_pedido IS NOT NULL
    THEN greatest(valor_pedido - valor_saidas, 0) END AS saldo_valor,
  translate(upper(situacao), 'ÁÀÃÂÉÊÍÓÔÕÚÇ', 'AAAAEEIOOOUC') = 'APROVADO' AS pendente
FROM pedidos
LEFT JOIN ultima_carga ON true
CROSS JOIN LATERAL (
  SELECT translate(upper(situacao), 'ÁÀÃÂÉÊÍÓÔÕÚÇ', 'AAAAEEIOOOUC') IN ('CONCLUIDO', 'CANCELADO') AS encerrado
) status;

COMMIT;
