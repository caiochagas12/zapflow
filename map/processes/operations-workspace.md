---
type: process
status: verified
universe: live
revision: e5ffad6573ca8a72e6a099f57312fbf83cc681c2
verified: 2026-12-16
---
# Processo: gestão operacional diária

`/api/operations/workspace` entrega atrasos, prazos de hoje, próximos prazos, bloqueios, qualidade, retirada e quantidade restante por produto. `/api/operations/orders` aplica busca, filtros, ordenação, paginação e intervalos de datas no servidor; o Kanban usa esses intervalos para o calendário mensal de entregas. A atualização logística exige pré-condições de produção para marcar entrega e preserva saldo financeiro após a entrega.

Na criação manual R08, `logistics_state` distingue retirada de entrega, `expected_delivery_at` guarda a previsão e `delivery_address`/`delivery_instructions` guardam as instruções. `deadline_at` é o prazo combinado da produção e `event_date` é a data do evento. A criação não preenche `actual_delivery_at` ou o destinatário.

Os indicadores de arte separam criação, aprovação pendente, rejeição e revisão solicitada. Aguardar produção conta itens com saldo até Fila de produção, enquanto a categoria e a unidade somam todo saldo produtivo visível. O clique traz os pedidos correspondentes. A lista combina busca por qualquer item, prazo, prioridade, responsável e saldo aberto, com páginas de 50. O calendário percorre as páginas do mês até o fim. [Consultas e filas](../../server/operations-workspace.mjs) · [Teste com 102 pedidos](../../scripts/test-operations-workspace-r10.mjs)

R10 completa a Minha bancada com links para prazos vencidos, entregas de hoje, próximos prazos, arte sem versão, aprovação da versão vigente, produção pendente, conferência/embalagem, retirada disponível, bloqueios e quantidades restantes por categoria. As filas de produção e embalagem avaliam `production_stage` quando o pedido usa etapas por item. `/api/operations/search` busca pedidos, orçamentos e clientes, respeitando módulos e alcance de cada ficha; valores de proposta são omitidos quando o cargo não os pode ver. `remainingByProduct` preserva o formato anterior; `remainingByCategory` soma por categoria e unidade e usa `Avulsos` para linhas sem produto catalogado. Retirada só aparece disponível quando todas as quantidades vendáveis foram concluídas e os itens alcançaram conferência/embalagem; selecionar `retirada` na criação não marca prontidão. Atrasados, prazos de hoje e próximos, além da fila de retirada, excluem pedidos concluídos; cancelados ficam fora das listas operacionais. O teste de navegador percorre atrasados e retirada até a lista, verifica exclusões e confere a persistência do seletor R09 em [scripts/e2e-r10-workbench.mjs](../../scripts/e2e-r10-workbench.mjs).

Na tela Pedidos, a lista apresenta a etapa com rótulo operacional, identificação compacta, seletor logístico integrado ao tema e tabela preenchendo a superfície. Em telas estreitas, a rolagem horizontal fica restrita à tabela. O EVAL visual cobre esses contratos em desktop e celular em [test-pedidos-list-ui](../../scripts/test-pedidos-list-ui.mjs).

A lista mostra primeiro os pedidos mais recentes. Sua etapa visual vem do resumo produtivo compartilhado: saldo concluído aparece como Concluído em verde e Em produção em âmbar, mesmo que o campo operacional legado ainda preserve a etapa anterior. A tela de produção usa o mesmo resumo; a logística não pode registrar entrega antes da conclusão real.
Pedidos mantém etapa de produção e logística distintas. Enquanto a produção estiver ativa e houver quantidade restante, a tabela mostra o estado derivado “Em andamento”, sem gravá-lo no estado logístico persistido. Prazo ausente aparece como travessão. O EVAL cobre rótulo, bloqueio de entrega e apresentação visual.

No Painel da unidade, a composição Corbel usa apenas as métricas autorizadas de bootstrap: 7/30/90 dias, saldo, recebido, funil, atendimento e agenda quando o cargo o permite. A série de gráfico é `activitySeries7d` e se identifica como os últimos sete dias; nenhuma projeção ou métrica nova é inventada. A navegação do painel mantém o menu completo no botão Mais e oferece atalhos existentes no dock; os outros módulos conservam o shell anterior. A aparência é escopada a `atlas-shell`. [PainelUnidade](../../src/components/PainelUnidade.tsx) · [CSS do painel](../../src/atlas-dashboard.css) · [EVAL Corbel](../../scripts/test-atlas-corbel.mjs).

O menu superior do Dashboard apresenta Dashboard, Pedidos, Produtos (rota Catálogo), Clientes, Financeiro e Mais, nesta ordem e respeitando permissões. Produção, Conversas e os demais módulos continuam no menu completo Mais. [EVAL da ordem e navegação](../../scripts/test-atlas-menu.mjs).

A série do Dashboard usa os campos de fluxo de caixa diário do Financeiro (realizedInBrl, forecastInBrl, realizedOutBrl) mesmo no filtro de 90 dias: o gráfico conserva a janela de sete dias, independentemente do agrupamento mensal do Financeiro. [EVAL de consistência](../../scripts/test-dashboard-cashflow-series.mjs).
