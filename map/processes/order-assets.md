---
type: process
status: verified
universe: live
revision: 4995ca6fd5ea57501495776c7d1d714523acf41a
verified: 2026-12-16
---
# Processo: ativos e documentos do pedido

Na R20, a OS interna distingue prazo combinado, previsão de entrega e evento. Inclui endereço e instruções quando preenchidos. Para quem pode consultar custos, o total conhecido inclui os custos diretos confirmados e informa pendências. [Geração de PDF](../../server/order-assets.mjs) · [Teste dos documentos](../../scripts/test-order-documents-r11.mjs)

O atendimento pode anexar arquivos, registrar personalizações por unidade e criar versões de arte. Rotas respeitam o pedido, a unidade e o alcance do usuário. A OS interna também atende produção sem permissão financeira: preserva especificações, personalizações e notas internas, mas mostra custos apenas com `financeiro:ver` e `verValores`. Fontes: [assets e rotas](../../server/order-assets.mjs#L225), [regra de permissão](../../server/permissoes.mjs#L515), [alcance da proposta](../../server/alcance.mjs#L282).

No painel do pedido, escolha o item e a unidade para registrar a personalização. Um anexo fica associado ao item, e cada versão de arte tem como destino o item inteiro ou uma personalização desse item. Sem versão vigente aprovada para um destino obrigatório, o fluxo permite criação e revisão e bloqueia entrada em produção, aumento da quantidade produzida e entrega. Uma versão nova reabre a pendência. [Regra de arte](../../server/order-assets.mjs) · [Ensaio D’ARTES](../../scripts/e2e-r17-dartes.mjs)

R11 gera PDFs nativos paginados com identidade D'ARTES, quebra de texto e rodapé. A OS do cliente e o orçamento do pedido mostram valores de venda sem custos nem notas internas. Antes da conversão, `GET /api/proposals/:id/documents/quotation` lê os itens negociados de `proposta_itens`; respeita o alcance de propostas e oculta valores sem `verValores`. O download está ligado ao detalhe da proposta e mantém o fluxo de conversão separado. [Gerador de páginas](../../server/order-assets.mjs#L114), [orçamento de proposta](../../server/order-assets.mjs#L156), [OS e orçamento de pedido](../../server/order-assets.mjs#L178), [rotas PDF](../../server/order-assets.mjs#L257), [teste focado](../../scripts/test-order-documents-r11.mjs), [teste de navegador](../../scripts/e2e-r11-proposal-pdf.mjs).

Os três botões de documentos no card de Produção abrem somente o PDF; não abrem a ficha do pedido. [EVAL de navegador](../../scripts/test-kanban-pdf-buttons.mjs).
