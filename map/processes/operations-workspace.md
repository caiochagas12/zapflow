---
type: process
status: verified
universe: live
revision: working-tree-r08
verified: 2026-12-15
---
# Processo: gestão operacional diária

`/api/operations/workspace` entrega atrasos, prazos de hoje, próximos prazos, bloqueios, qualidade, retirada e quantidade restante por produto. `/api/operations/orders` aplica busca, filtros, ordenação, paginação e intervalos de datas no servidor; o Kanban usa esses intervalos para o calendário mensal de entregas. A atualização logística exige pré-condições de produção para marcar entrega e preserva saldo financeiro após a entrega.

Na criação manual R08, `logistics_state` distingue retirada de entrega, `expected_delivery_at` guarda a previsão e `delivery_address`/`delivery_instructions` guardam as instruções. `deadline_at` é o prazo combinado da produção e `event_date` é a data do evento. A criação não preenche `actual_delivery_at` ou o destinatário.
