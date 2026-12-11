# Migração da cópia Minasfalto para Render e PostgreSQL

O servidor local continua atendendo a operação durante a homologação. A virada para o Render depende da reconciliação do CRTI, da migração dos dados próprios do sistema e do aceite em ambiente separado.

## 1. Conferência do CRTI

A Minasfalto confirmou que o fluxo Comercial do Hop atende aos pedidos do módulo Comercial e que o fluxo Custo de Obra atende ao módulo Custo Obras. O pipeline dos pedidos de Obras Próprias ainda será implementado, em etapa posterior. A conferência atual pode avançar com os pedidos comerciais, as saídas usadas em seus saldos e a Tabela Geral de Despesas. A virada completa de Custo Obras depende também do aceite da lista de Obras Próprias e dos seus vínculos.

| Uso no sistema atual | O que o Hop entrega | O que falta validar ou implementar |
|---|---|---|
| Comercial aprovado e concluído | Pedido, data, cliente, status, tipo numérico, material, unidade e quantidade. `id_ped` da API corresponde a `numeropedido` da Azure, conforme confirmação da Minasfalto. | Conferir os rótulos dos tipos 1 e 2 diretamente na API. Extrair valor total por item, validar janela temporal, status e cálculo de preço médio. |
| Saldo dos pedidos | Pipeline existente de saídas analíticas, fora dos JSON publicados | Exportar saídas paginadas com identificador estável, pedido, data e valor líquido. Reconciliar abatimentos com a consulta atual, que usa a janela de sincronização no Comercial. |
| Custo Obras, pedidos | A exportação publicada só admite tipos 1 e 2 | Identificar os tipos da API correspondentes a obras próprias e extrair condição de pagamento, valores dos itens e status. O código atual considera aprovados, concluídos e cancelados, soma saídas sem janela e zera o saldo para concluídos e cancelados. |
| Custo Obras, saídas e custos | Pipeline de saídas com campos de valor, sem exportação publicada | Identificar ticket, valor bruto e líquido separadamente, material, data e pedido. Conferir vínculos e totais por obra. |
| Custo Obras, tabela geral de despesas | ID da API, emissor, fornecedor, documento, sequência, tipo, datas, valor, complemento, status, filial e moeda | Comparar tipos, status e valores de `valorDocumento` da API com `valortotal` da Azure. Confirmar data de corte, filial, moeda e chave de correspondência. O ID da API é útil para cargas futuras, mas a consulta antiga não expõe esse ID. |
| Licitações, pedidos vinculados | As relações de licitações e adesões são dados do sistema | Preservar chaves do MySQL e conferir pedido, quantidade e saldo associados após a migração. |

A amostra local tem 6.641 linhas de materiais em 5.747 pedidos distintos. São 41 linhas aprovadas, 6.518 concluídas e 82 canceladas. A ausência de linhas aguardando aprovação precisa ser confrontada com a contagem real desse filtro. A amostra financeira tem 51.680 registros com IDs distintos. Essas contagens descrevem os arquivos existentes.

A hipótese informada pela Minasfalto é que os tipos 1 e 2 correspondem a pedido a granel e Tapfácil. A amostra tem 6.341 linhas do tipo 1, com material Tapfácil em saco e também asfalto a granel, e 300 linhas do tipo 2, todas em toneladas e com vários materiais. A unidade e o material descrevem o item. Para determinar o rótulo do pedido, confira o objeto `tipoPedidoVenda` na resposta da API para cada ID. O pipeline de saídas já mapeia `tipoPedidoVenda.descricao`. Use o número operacional confirmado para confrontar esse rótulo com `tipopedido` da Azure em pedidos dos dois tipos.

No Comercial, **Status** é a situação do pedido. A Minasfalto confirmou quatro situações: Aguardando Aprovação, Concluido, Aprovado e Cancelado. A API fornece `situacaoPedido`, o Hop exporta `status_ped` e a coluna existente para a situação de origem é `pedidos.situacao`. Na migração, grave a string original nessa coluna e use-a na exibição e nos filtros de **Status**. Preserve a grafia, a capitalização e os acentos retornados pela API. A coluna legada `pedidos.status` tem regras operacionais próprias, como `PENDENTE` e `SAÍDA OK`. Se a mesma coleta trouxer valores diferentes para o mesmo pedido em linhas de material, interrompa essa carga para conciliar o conflito. A auditoria detecta esse caso e situações vazias.

A Minasfalto confirmou que a saída parcial abate o saldo do produto correspondente. A amostra tem 878 pedidos com itens em sacos e toneladas no mesmo pedido. Os pipelines de pedidos e de saídas coletam `id_ped` e `id_material`, candidatos ao vínculo dos abatimentos por produto. Se a API expuser referência estável à linha do pedido, use-a para distinguir linhas do mesmo produto com preços ou condições diferentes. Concilie saídas sem correspondência e valide a unidade antes de deduzir quantidade. Para Tapfácil, use a quantidade efetiva em sacos de 25 kg que o CRTI informa na saída. O pipeline atual coleta `pesoLiquido` e `valorTotal`, então resta localizar na resposta da API o campo de quantidade em sacos e incluí-lo na extração. Confirme também a equivalência de `valorTotal` com o valor líquido utilizado na consulta antiga.

Do diretório raiz da cópia, rode a auditoria local. Ela imprime nomes de campos e contagens.

```powershell
node scripts/audit-hop-exports.mjs
```

Para homologar as fontes, use uma conta CRTI API autorizada no Hop e uma conta PostgreSQL de leitura na Azure. Configure ambas localmente e mantenha as credenciais fora do Git. Para produzir evidência comparável:

1. Registre horário UTC, janela comercial, filiais e filtros. Rode a coleta do Hop e as consultas de leitura da Azure próximas no tempo. Guarde os resultados de forma privada. Use as cinco consultas de referência em `server/crti-sync.ts`, nas funções `buscarPedidosAprovados`, `buscarPedidosConcluidos`, `buscarPedidosObras`, `buscarDespesasTabelaGeral` e `buscarCustosObras`. Substitua as tabelas configuráveis pelos nomes confirmados no ambiente e vincule `$1` à janela comercial usada no sistema.
2. Para cada endpoint novo, capture respostas autorizadas com os campos e tipos preservados. Inclua exemplos das quatro situações de pedido, obras próprias, uma venda com saída parcial, uma concluída com múltiplas saídas, títulos de contas a pagar e a receber, filiais distintas e casos com valores nulos. Guarde o contrato da API e o mapeamento real dos IDs.
3. Compare pedidos pelo número operacional, itens pela chave estável da origem e saídas pelo identificador ou chave composta confirmada. Compare contagens e somas por status, data e tipo. Para financeiro, compare contagens e valores por mês, tipo, situação e filial quando disponível, e confira os vínculos por emissor, documento, datas e valor. Se a chave composta não for única, reporte a colisão. Não converta uma diferença em atualização automática.
4. Classifique diferenças de filtro, granularidade, momento da coleta e semântica de campo. Registre exemplos e critérios de tolerância aprovados antes de marcar a equivalência como aceita.

Para granel, a Minasfalto confirmou que o abatimento usa o peso líquido da saída, em toneladas. O pipeline lê `pesoLiquido` em `peso_liquido_saida`. Verifique a unidade desse campo na API e converta para toneladas quando a origem estiver em quilogramas. A unidade do cadastro do material e a unidade em que a API expressa o peso devem ser verificadas antes da publicação.

Para o saldo em reais de cada produto, a Minasfalto confirmou deduzir o valor líquido efetivo das saídas do CRTI, inclusive se o preço unitário da saída diferir do preço original do pedido. Quantidade e valor são reconciliados separadamente. A consulta da Azure usa `valortotalliquido` e o Hop extrai `valorTotal`; antes de usar esse campo, confira se representa o mesmo valor líquido ou se a API fornece um campo específico.

Quando a situação do pedido no CRTI for Concluido ou Cancelado, a Minasfalto confirmou zerar os saldos pendentes de quantidade e valor, por produto e no total do pedido, mesmo que a soma das saídas seja menor que o pedido. Preserve os valores originais e as saídas registradas para conferência.

Pedidos em Aguardando Aprovação aparecem na listagem do Comercial e ficam fora dos totais pendentes de quantidade e valor. A participação nesses totais começa quando o CRTI atualiza a situação do pedido para Aprovado.

### Histórico completo e atualização comercial

A primeira carga inclui todo o histórico comercial disponível na API, nos quatro status, e as saídas necessárias para reproduzir os saldos. A janela de 120 dias da integração antiga não limita essa carga. Use paginação, staging por execução e conferência de chaves e contagens antes de publicar.

Na atualização recorrente, prefira um filtro de última alteração que cubra pedidos e saídas, inclusive mudanças em pedidos antigos, quando o contrato da API oferecer esse filtro. Use uma pequena sobreposição entre coletas, deduplicação por chave estável e registro do último ponto confirmado após a publicação. Se a API oferecer apenas datas de criação ou saída, reconsulte pedidos em aberto e uma janela recente quando houver filtros adequados, com reconciliação completa periódica para capturar mudanças antigas. Onde a API exigir releitura, compare o conteúdo na staging e grave apenas as diferenças.

O Swagger enviado documenta a consulta de pedido individual, com `id` no caminho, e a listagem de saídas analíticas, com `data_inicio`, `data_fim`, `numero_pedido`, filtros por filial/material e paginação. A listagem de saídas fornecida não tem filtro por última alteração. Para pedidos, a lista de parâmetros do GET sem ID continua pendente. O filtro por número permite investigar ou reconciliar saídas de um pedido específico. Para coletas em lote, use as páginas e o período documentado. A [documentação oficial do CRTI](https://documentacao.crti.com.br/api-rest/) aponta para o Swagger autenticado do ERP em `/api`.

Na exportação comercial, os pipelines da cópia extraem também `materiaisPedido[].id`, `valorUnitarioCif`, `valorUnitarioFob`, `tipoFrete`, `valorTotalPedido`, `condicaoPagamento` e `tipoPedidoVenda.descricao`. Valide a presença desses campos igualmente no GET paginado, já que o contrato de pedidos fornecido é da consulta individual. Reconcilie CIF e FOB com o total do pedido e a Azure antes de aplicar o cálculo por produto. Como `valorTotalPedido` é de cabeçalho e se repete por item exportado, contabilize-o uma vez por pedido.

A resposta real do pedido 5620 confirmou o tipo 1 como `ASFALTO TAPFÁCIL SC` e a situação `CONCLUIDO`. O pedido FOB tem dois materiais, também encontrados no JSON do Hop com os mesmos identificadores, quantidades e unidades. Pelo `valorUnitarioFob`, 15 sacos a R$ 30 somam R$ 450 e 0,02 t de emulsão a R$ 10.000 por tonelada somam R$ 200. Os R$ 650 reconciliam com `valorTotalPedido`. Nessa resposta `valorUnitarioCif` está ausente. Preserve a ausência de um preço opcional durante a extração. O rótulo do tipo 2 segue pendente.

Para saídas, o Swagger apresenta `pesoLiquido`, `valorTotal`, `totalSaida` e `quantidadeMaterialPedido`. A cópia do pipeline inclui esses campos para conferência, além de `filialMovimento.id`. O schema enviado não declara a unidade de `pesoLiquido` nem define um campo explícito para quantidade efetivamente retirada em sacos ou para total líquido da saída. Compare uma saída parcial real com o ticket do CRTI para verificar esses significados. O campo `situacaoPedido` da saída é numérico; a situação textual do pedido vem da API de pedidos.

No PostgreSQL, faça o UPSERT em lote com índices pelas chaves de origem. Recalcule os saldos apenas dos pedidos afetados por mudança de status, item ou saída. Registre duração, volume coletado, volume alterado e divergências. Preserve dados e vínculos locais durante a atualização. Um lote incompleto ou que falhe mantém o último estado confirmado e pode ser reexecutado.

## 2. Carga financeira de homologação

Use um banco PostgreSQL descartável ou um banco de homologação do Render. No painel do Render, crie o PostgreSQL e copie as conexões em **Connect**. Para sua máquina e para o Hop externo, use a conexão **External** com TLS e restrinja o acesso externo ao IP de saída autorizado. O futuro Web Service deve ficar na mesma conta e região e usar a conexão **Internal**. [Conexões PostgreSQL no Render](https://render.com/docs/postgresql-creating-connecting)

Configure a conexão em um terminal privado ou gerenciador de segredos. Use uma conta de administração de homologação somente para aplicar o SQL e uma conta de carga separada para o importador. A conta de carga precisa de `USAGE` no schema e `SELECT, INSERT, UPDATE` nas duas tabelas, inclusive para o bloqueio da tabela de cargas. O destino é configurado por `HOP_HOMOLOG_POSTGRES_URL`. No Windows, use o caminho completo do `psql.exe` caso ele esteja fora do PATH.

```powershell
psql "$env:HOP_HOMOLOG_POSTGRES_URL" -v ON_ERROR_STOP=1 -f drizzle/postgres/001_crti_finance_homologacao.sql
$arquivoHop = 'Projetos_HOP/Minasfalto/Arquivos_HOP/Saidas_JSON/despesas.json'
node scripts/import-hop-finance.mjs --file $arquivoHop --expected-count 51680
```

O número 51680 é da amostra já incluída. Para uma carga manual de uma nova execução, use o `totalLength` registrado na preparação financeira pelo Hop e o horário UTC de início da mesma coleta. O workflow usa o arquivo temporário `despesas.total` antes de removê-lo. A integração descrita abaixo lê o controle diretamente.

Depois de validar a origem, o destino e o backup aplicável, rode a mesma carga com `--apply`. Substitua os exemplos pelo total e horário reais da coleta.

```powershell
node scripts/import-hop-finance.mjs --file $arquivoHop --expected-count '<TOTAL_DA_COLETA>' --collected-at '<AAAA-MM-DDThh:mm:ssZ>' --apply
psql "$env:HOP_HOMOLOG_POSTGRES_URL" -v ON_ERROR_STOP=1 -c "SELECT coletado_em, registros FROM crti_homologacao.financeiro_cargas ORDER BY coletado_em DESC LIMIT 5"
```

O importador valida a contagem e os IDs, atualiza por `id_origem` em uma transação, registra o hash do arquivo, aceita a repetição idêntica da carga mais recente e rejeita coletas anteriores. Registros ausentes numa execução permanecem disponíveis com o horário da coleta em que foram vistos pela última vez. O schema contém o bruto em JSONB para conferência e cargas de homologação.

O `ControleGeralMinasfalto.hwf` desta cópia já pode chamar o importador após validar os dois arquivos temporários. Para habilitar a chamada:

1. Abra a cópia do workflow no projeto Hop de homologação. Confira os dois caminhos de workflows filhos e a pasta de saída na ação **Preparar arquivos JSON**. A configuração existente aponta para `C:\Projetos_HOP`. Revise os caminhos dos filhos também, para que a execução use as cópias pretendidas. Confirme que `node` está no PATH do processo Hop e que as dependências da cópia foram instaladas.
2. Configure `HOP_MINASFALTO_REPO` com o caminho absoluto da raiz da cópia e `HOP_HOMOLOG_FINANCE_MODE=validate` como variáveis do ambiente de execução do Hop. Execute com configuração `local`. Confira o retorno do importador e as contagens antes de seguir.
3. Disponibilize `HOP_HOMOLOG_POSTGRES_URL` no ambiente privado do processo Hop e mude o modo para `apply` somente na homologação autorizada. Execute uma coleta de cada vez. O Hop passa ao importador o arquivo temporário exclusivo, o total da origem e o horário da própria execução.
4. Confira as tabelas do PostgreSQL e os logs do Hop. Um erro do importador interrompe a publicação dos JSONs. Quando o modo está vazio, a execução segue o caminho de exportação local. A transação PostgreSQL termina antes da substituição dos arquivos, portanto uma falha de disco posterior à gravação pode deixar a carga de homologação registrada com os JSONs finais anteriores.

## 3. Carga comercial de homologação

Para testar primeiro o Comercial na nuvem, siga o [roteiro de homologação comercial no GitHub e no Render](HOMOLOGACAO_COMERCIAL_RENDER.md).

A identificação exata dos campos de retirada fica para uma etapa posterior. A carga de itens de pedido usa o ID de `materiaisPedido[]` e a situação textual retornada pelo CRTI. Ela grava em lote apenas itens novos ou alterados, mantém coletas anteriores em caso de falha e registra a contagem de alterações. Trata-se de homologação dos pedidos, com saldos ainda sujeitos à futura carga de saídas.

1. Gere um novo `comercial_pedidos.json` com os pipelines atualizados. O arquivo antigo da cópia é anterior ao campo `id_item_pedido`. Compare a contagem de itens exportados com a soma de `materiaisPedido` nas páginas coletadas para o mesmo escopo. `totalLength` da API de pedidos conta pedidos e não pode ser usado diretamente como total de itens.
2. No PostgreSQL de homologação, aplique `drizzle/postgres/002_crti_comercial_homologacao.sql`. Configure `HOP_HOMOLOG_POSTGRES_URL` e conceda à conta de carga uso do schema e leitura, inserção e atualização nas tabelas comerciais de homologação.
3. Valide o arquivo antes de ativar a escrita. Rode da raiz da cópia com o caminho da exportação nova e a contagem conferida.

```powershell
node scripts/import-hop-commercial.mjs --file '<CAMINHO_COMERCIAL_PEDIDOS_JSON>' --expected-count '<TOTAL_DE_ITENS>'
```

4. Após a validação do escopo e do destino, rode o mesmo comando com `--collected-at '<HORARIO_REAL_UTC>' --apply`. Confira `crti_homologacao.comercial_itens` e `crti_homologacao.comercial_cargas`. Registros ausentes permanecem guardados. Remoções de itens e publicação de uma visão definitiva por pedido exigem reconciliação com snapshots completos.

## 4. Migrar a aplicação e seus dados

1. Faça um backup consistente do MySQL e valide sua restauração em ambiente descartável. Faça inventário de tabelas, chaves, sequences equivalentes, volumes, data de corte e arquivos em disco. Inclua usuários, hashes de senha, permissões, auditoria, lançamentos manuais, vínculos, histórico e compras. Exporte os documentos vinculados com um manifesto de arquivos e hashes.
2. Implemente o schema PostgreSQL da aplicação e converta as operações MySQL de `server/db.ts`, `server/access-control-db.ts`, `server/system-audit.ts`, `server/compras.ts`, `server/alimentacao.ts` e os scripts operacionais. Revise `AUTO_INCREMENT`, `ON DUPLICATE KEY`, retornos de ID, introspecção, collation, tipos, arredondamento e timezone. Preserve IDs e referências na cópia de dados e ajuste as sequences após importar. A carga de homologação do Hop tem schema próprio.
3. Adapte o armazenamento de documentos para um destino acessível pelo serviço do Render. Valide transferência, permissões, links antigos, upload/download e geração de relatórios. O código atual resolve caminhos Windows de licitações.
4. Depois de aceitar a paridade da origem, prepare tabelas/views PostgreSQL que entreguem os contratos aceitos de Comercial e Custo Obras. Troque as chamadas atuais de sincronização, inclusive a sincronização pós-login, e preserve os vínculos e dados manuais. Execute o sistema em paralelo e compare resultados na interface.
5. Crie o Web Service de homologação no Render apontando para a branch aprovada, na região do PostgreSQL. Use `npm ci && npm run build` no build e `npm start` como ponto de partida. Configure as variáveis da versão PostgreSQL no painel, incluindo modo de autenticação, segredo JWT próprio e URL interna do banco. Valide `PORT`, HTTPS, cookies, caminhos de documentos e eventual base path. [Web Services do Render](https://render.com/docs/web-services)
6. Antes da virada, defina o período sem novos lançamentos no legado, faça o backup final, migre o delta, reconcilie contagens, valores e vínculos e valide login, permissões, escrita e leitura de todos os módulos, documentos e novas cargas Hop. Reabra para os usuários após o aceite. Mantenha o servidor anterior disponível para reversão e registre os lançamentos aceitos no Render durante a janela de retorno para reconciliação antes de voltar a aceitar escritas no ambiente anterior.
