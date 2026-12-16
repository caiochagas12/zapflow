---
type: process
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Orçamento até pedido

1. O orçamento é criado/editado usando `proposals` e `proposta_itens`.
2. O Kanban usa etapas semânticas: novo orçamento, em elaboração, orçamento enviado, aguardando pagamento, venda confirmada e perdido.
3. A perda permanece pesquisável e registra transição e motivo opcional.
4. O aceite existente continua gerando contrato e parcelas.
5. A conversão cria uma única ordem R01, linhas canônicas, estoque e financeiro idempotentes; se o contrato já é a fonte financeira, não cria recebível duplicado.

Fontes: [commercial-workflow](../../server/commercial-workflow.mjs) · [contratos](../../server/contratos.mjs) · [proposals UI](../../src/components/ProposalsModule.tsx)
