---
type: object
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Ativos, personalizações e arte

`order_attachments` guarda metadados e arquivos privados por unidade; a API aceita apenas PNG, JPEG e PDF com assinatura válida e nunca expõe o caminho físico. `order_personalizations` é opcional e indexa unidades dentro de uma linha sem expandir o pedido homogêneo. `artwork_versions` é imutável por versão e as decisões ficam em `artwork_events`; uma versão nova volta a `pending`. [order-assets](../../../server/order-assets.mjs)

As versões aprovadas são verificadas antes de qualquer avanço produtivo quando houver arte registrada. Pedidos legados sem versões continuam compatíveis; o depósito do R04 continua sendo validado pelo fluxo financeiro. [kanban](../../../server/kanban.mjs)
