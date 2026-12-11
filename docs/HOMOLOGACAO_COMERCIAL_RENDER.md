# Homologação do Comercial no Render

Esta etapa testa a sequência GitHub → Render → PostgreSQL e a leitura dos itens comerciais carregados pelo Hop. A tela de homologação permite localizar o pedido e conferir cada material, a quantidade pedida, a unidade, os preços CIF/FOB e a situação original do CRTI. A conferência de saídas, a validação dos saldos e a migração do módulo completo são etapas seguintes do Comercial. Controle de Obras entra depois desse aceite.

## GitHub

Crie uma branch dedicada, como `homolog/comercial-render`, a partir do commit atual. Antes de publicar, execute `npm run check`, `npm test` e `npm run build`. Use banco descartável ou o modo de demonstração para os testes de escrita. Revise o diff e selecione explicitamente os arquivos da alteração. Mantenha o projeto Hop e suas exportações na máquina autorizada a executar a carga. O serviço no Render consulta apenas o PostgreSQL.

```powershell
git switch -c homolog/comercial-render
git add -- docs/HOMOLOGACAO_COMERCIAL_RENDER.md docs/MIGRACAO_RENDER_POSTGRES.md
git add -- drizzle/postgres/002_crti_comercial_homologacao.sql
git add -- scripts/audit-hop-exports.mjs scripts/import-hop-commercial.mjs scripts/serve-commercial-preview.mjs
git status --short
git diff --cached --stat
git diff --cached --check
git commit -m "Prepara homologação comercial com PostgreSQL"
git push -u origin homolog/comercial-render
```

## Banco PostgreSQL

1. No painel do Render, crie ou selecione um PostgreSQL exclusivo de homologação. Anote a região. Em **Connect**, use a URL externa com TLS no computador autorizado a executar a carga. Em **Networking**, restrinja o acesso externo ao IP autorizado.
2. Aplique `drizzle/postgres/002_crti_comercial_homologacao.sql` com a conta administrativa de homologação. Use uma credencial separada para a carga. Crie uma conta de leitura para o Web Service e conceda somente `USAGE` em `crti_homologacao` e `SELECT` em `crti_homologacao.comercial_itens`. Configure a senha da conta de leitura de forma privada, por exemplo com `\password` no `psql`.
3. Gere `comercial_pedidos.json` no Hop local com os pipelines atualizados. Confira o total de itens de origem. Valide e carregue pelo procedimento da seção **Carga comercial de homologação**. A carga rejeita o JSON antigo sem ID da linha do pedido. [Guia de migração](MIGRACAO_RENDER_POSTGRES.md)

## Web Service

1. No Render, escolha **New → Web Service**, conecte o repositório GitHub e selecione a branch dedicada. Use a mesma região do PostgreSQL. Selecione Node e defina **Auto-Deploy** como **Off** durante os testes manuais.
2. Configure **Build Command** como `npm ci`, **Start Command** como `node scripts/serve-commercial-preview.mjs` e **Health Check Path** como `/healthz`.
3. Configure `COMMERCIAL_PREVIEW_DATABASE_URL` com a URL interna usando a conta de leitura e `COMMERCIAL_PREVIEW_PASSWORD` com uma senha aleatória de pelo menos 24 caracteres. O usuário de acesso à tela é `comercial`. Use a URL HTTPS do serviço para entrar. [Web Services do Render](https://render.com/docs/web-services) · [Conexões PostgreSQL do Render](https://render.com/docs/postgresql-creating-connecting)

## Critérios de aceite

1. Confirme que `/healthz` retorna 200 e que a página principal exige autenticação.
2. Busque o pedido 5620. Confira status `CONCLUIDO`, 15 sacos de Tapfácil com FOB de R$ 30 e 0,02 tonelada de emulsão com FOB de R$ 10.000. Confira as linhas com os dados do CRTI.
3. Repita uma coleta idêntica e confira zero linhas alteradas. Carregue uma coleta posterior com mudança confirmada pelo CRTI e confira a nova situação ou quantidade na página.
4. Antes do aceite do módulo completo, valide retiradas por item, saldo de sacos, toneladas e reais, encerramentos, pedidos aguardando aprovação, autenticação e permissões da aplicação e operações comerciais próprias. Mantenha o serviço oficial local em operação até essa validação.
