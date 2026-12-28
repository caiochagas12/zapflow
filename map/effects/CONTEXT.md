# Impactos de mudança no atendimento e nos pedidos

## Agente e entrada

O fluxo de [entrada](../processes/inbound-to-reply.md) chega a [`processIncomingMessage`](../../server/ai.mjs#L793), que obtém histórico, catálogo e perfis ativos e chama [`initialAgent`](../../server/agent-routing.mjs). [`saveAgentRouting`](../../server/agent-routing.mjs) persiste a escolha. O atendente único só é resolvido quando existe exatamente um perfil ativo correspondente à escolha persistida; não há troca por intenção. A seleção abastece prompt, skills, telemetria e `agent_name` persistido. Alterar seleção afeta todos esses consumidores; não cria entrada paralela. Mais: [roteamento](../processes/agent-routing.md), [perfil](../objects/runtime/agent-and-skills.md).

## Catálogo e estoque

`listCatalogProducts` alimenta resumo e contexto de aprovação, enquanto `checkProductAvailability` atende consultas de disponibilidade. Estoque é aplicado ao ciclo de vida do pedido por linha; histórico de preço e custo não deve ser recalculado pelo catálogo atual. O catálogo comercial de atendimento ainda usa dados fictícios. Alterar produtos, variantes ou disponibilidade impacta resposta da IA, aprovação de itens fora do catálogo, propostas, reserva e baixa de estoque. Fontes: [produto](../objects/runtime/product-catalog.md), [pedido e linhas](../objects/runtime/order-lines.md), `server/catalog-v3.mjs`.

## Aprovação comercial e pausa

Aprovação humana autoriza exceções em desconto, prazo, disponibilidade, pagamento ou produto fora do catálogo. A decisão autenticada valida categoria, unidade, versão e turno; a continuação envia resposta determinística autorizada e consome a autorização uma vez. Isso não retoma automação pausada. Pausa é estado separado do contato (`ai_paused_until`): mensagens são persistidas durante a pausa e o turno consulta a pausa antes da IA; não cancela chamada ao provedor já iniciada. Nova entrada pode invalidar uma continuação pendente. Fontes: [aprovação](../processes/human-approval.md), [pausa](../processes/human-handoff.md), `server/human-approval.mjs`, `server/inbound.mjs`.

## Orçamento, pedido e financeiro

Proposta e itens negociados convertem-se em pedido canônico com vínculo idempotente; contrato existente evita recebível duplicado. Criação manual R08 também cria pedido multi-item, reserva, recebível e pagamento inicial em transação. `fin_entries` e `fin_entry_payments` são fontes financeiras; exceção de produção não quita dívida. Alterar conversão, total, termos ou origem financeira pode duplicar pedido/recebimento ou desalinhar agregado, linhas e saldo. Fontes: [comercial](../processes/commercial-workflow.md), [criação](../processes/manual-order-creation.md), [financeiro](../processes/order-financial-workflow.md), `server/commercial-workflow.mjs`, `server/order-lines.mjs`, `server/finance-v3.mjs`.

## Produção, arte e operações/logística

Produção acompanha quantidades por linha, bloqueios e checklists. O avanço pode exigir sinal recebido ou exceção autorizada. Uma arte obrigatória sem versão ou com revisão pendente permite criação e aprovação, mas impede entrar em produção, aumentar quantidades produzidas e concluir a entrega. A Bancada e os filtros de arte consultam os mesmos destinos e estados da autorização. O prazo produtivo vem de `deadline_at`, o evento de `event_date` e a previsão logística de `expected_delivery_at`. Uma entrega confirmada preserva o saldo em aberto. [Produção](../processes/production-workflow.md) · [Arte](../processes/order-assets.md) · [Operações](../processes/operations-workspace.md)

Resumos de pedido e produção, painel financeiro e PDFs internos reutilizam a permissão financeira e a visibilidade de valores. Mudanças no painel de custo ou nos campos de bootstrap e da lista devem preservar a ocultação de custos para produção. [Financeiro do pedido](../processes/order-financial-workflow.md) · [Reteste D’ARTES no navegador](../../scripts/e2e-r17-dartes.mjs)

## Transporte

Baileys e webhooks normalizados convergem ao dispatcher e ao mesmo processamento. Resultado de envio persiste `sent`, motivo e identificador; falha ambígua bloqueia retry automático. A rota Meta existe, mas o transporte oficial não está conectado. Mudanças no callback afetam deduplicação, registro da mensagem, aprovação de continuação e risco de duplicidade. Fontes: [transporte](../objects/runtime/whatsapp-transport.md), [entrada](../processes/inbound-to-reply.md), `server/whatsapp-dispatcher.mjs`.

### Produção itemizada R09

Cada `order_lines.production_stage` pode avançar isoladamente com versão concorrente, transição permitida, arte vigente da linha e bloqueios. Histórico inclui `lineId`; reordenação visual preserva etapas, pedido com linhas divergentes não anda em bloco, modo por pedido só retorna com etapas alinhadas, e a conclusão verifica pendências mesmo para uma única linha. Remover item com histórico produtivo é bloqueado. Pedidos sem modo itemizado preservam fluxo agregado. A arte exige versão mais recente aprovada por linha/personalização; pedidos legados sem arte seguem compatíveis. Efeitos incluem Kanban e operações, mas estoque, financeiro e logística continuam fontes independentes. [Processo de produção](../processes/production-workflow.md) · [Workflow produtivo](../objects/runtime/production-workflow.md) · [server/kanban.mjs](../../server/kanban.mjs) · [server/production-workflow.mjs](../../server/production-workflow.mjs) · [server/order-lines.mjs](../../server/order-lines.mjs)

## Bancada e busca operacional R10

A Minha bancada reutiliza pedidos e linhas como fontes para prazo, produção itemizada, arte, conferência e logística. A aprovação considera só a versão atual por linha/personalização; rejeição requer retrabalho. Retirada configurada antes da conclusão não significa disponibilidade: todas as quantidades vendáveis precisam estar concluídas e em conferência/embalagem ou etapa posterior. Indicadores e filtros têm de concordar, e a busca global respeita alcance de funil, propostas e clientes, além de ocultar valores financeiros sem permissão. Categorias derivam de `products.category` e itens sem produto usam `Avulsos`; `remainingByProduct` mantém o formato legado. Fontes: [processo operacional](../processes/operations-workspace.md), [objeto de workspace](../objects/runtime/operations-workspace.md), [server/operations-workspace.mjs](../../server/operations-workspace.mjs), [server/alcance.mjs](../../server/alcance.mjs), [Minha mesa](../../src/components/MesaModule.tsx), [Kanban](../../src/components/KanbanModule.tsx).

## Orçamentos e ordens de serviço R11

O orçamento anterior à conversão lê `proposta_itens` e não cria pedido nem lançamento financeiro. Orçamento e OS do cliente expõem preço de venda sem custo ou nota interna. A OS interna reutiliza itens, composição técnica, personalizações e arte vigente; notas internas ficam somente nela. O custo só é incluído se o usuário puder acessar o pedido e tiver `financeiro:ver` e `verValores`; sem isso, a ficha de produção continua acessível e os custos desaparecem. Paginação deve manter cabeçalho, linhas e rodapé legíveis em pedidos longos, sem criar dependência ou alterar autoria. Alterar campos ou escopo dessas rotas pode vazar custo/notas, esconder informação técnica da produção, ou misturar orçamento e pedido. Fontes: [processo de ativos e PDFs](../processes/order-assets.md), [objeto](../objects/runtime/order-assets.md), [order-assets: PDF nativo](../../server/order-assets.mjs#L117), [rota de proposta](../../server/order-assets.mjs#L371), [alcance](../../server/alcance.mjs#L282), [permissões](../../server/permissoes.mjs#L515), [teste de conteúdo e permissão](../../scripts/test-order-documents-r11.mjs), [teste de download](../../scripts/e2e-r11-proposal-pdf.mjs).

A OS do cliente pode exibir recebido e saldo exclusivamente com permissão financeira e de valores; o orçamento não inclui recebimentos. A formatação pt-BR não altera cálculos. [EVAL R11](../../scripts/test-order-documents-r11.mjs).
