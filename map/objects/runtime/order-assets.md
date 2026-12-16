---
type: object
status: verified
universe: live
revision: 15ee695c097ae7c8d4e1df23b8f75e599e88ffbc
verified: 2026-12-16
---
# Ativos, personalizações e arte

`order_attachments` guarda metadados e arquivos privados por unidade; a API aceita apenas PNG, JPEG e PDF com assinatura válida e nunca expõe o caminho físico. `order_personalizations` é opcional e indexa unidades dentro de uma linha sem expandir o pedido homogêneo. `artwork_versions` é imutável por versão e as decisões ficam em `artwork_events`; uma versão nova volta a `pending`. [Estrutura e assets](../../../server/order-assets.mjs#L13)

R11 mantém três PDFs nativos de pedido, com paginação e identidade D'ARTES, e acrescenta o orçamento pré-conversão a partir de `proposta_itens`. Documentos de cliente nunca incluem custos ou notas internas. A OS interna mostra especificações, personalizações e notas para produção; custos só entram com acesso ao pedido, permissão `financeiro:ver` e `verValores`. Arte e produção continuam no fluxo existente; o orçamento não cria pedido. [Gerador e rotas](../../../server/order-assets.mjs#L114) · [alcance](../../../server/alcance.mjs#L282) · [permissões](../../../server/permissoes.mjs#L515)

As versões aprovadas são verificadas antes de qualquer avanço produtivo quando houver arte registrada. Pedidos legados sem versões continuam compatíveis; o depósito do R04 continua sendo validado pelo fluxo financeiro. [kanban](../../../server/kanban.mjs)
