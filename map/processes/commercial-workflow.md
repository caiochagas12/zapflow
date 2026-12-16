---
type: process
status: verified
universe: live
revision: cf3366181089bc9136560d41487f3f60d54f957f
verified: 2026-12-16
---
# Orçamento até pedido

1. O orçamento manual entra em Novo orçamento. O documento e os itens usam `proposals` e `proposta_itens`.
2. O Kanban ativo tem cinco colunas, de Novo orçamento a Venda confirmada, passando por Em elaboração, Orçamento enviado e Aguardando pagamento.
3. Marcar como perdido ou registrar uma recusa arquiva o mesmo orçamento. O arquivo permite buscar por cliente, título ou motivo e usa a data da transição em `commercial_history` quando disponível. Cancelar a entrada do motivo mantém o orçamento na coluna atual.
4. Reabrir devolve o orçamento a Em elaboração como rascunho, preserva os itens e acrescenta uma transição ao histórico. Uma proposta arquivada exige reabertura antes de enviar, aceitar ou converter. Vendas aceitas ou convertidas ficam protegidas contra perda.
5. O aceite mantém a geração de contrato e parcelas. A conversão cria uma única ordem R01 com linhas canônicas, estoque e financeiro idempotentes. Quando existe contrato, ele continua sendo a fonte financeira.
6. A lista e o arquivo usam os orçamentos que `/api/bootstrap` entrega conforme o alcance do módulo Propostas. As operações usam as permissões e o alcance das rotas comerciais existentes.

Após o build, execute `node scripts/e2e-commercial-dartes.mjs` para percorrer o fluxo em memória no Chromium e pela API.

[Fluxo comercial](../../server/commercial-workflow.mjs) · [Contratos](../../server/contratos.mjs) · [Tela de propostas](../../src/components/ProposalsModule.tsx)
