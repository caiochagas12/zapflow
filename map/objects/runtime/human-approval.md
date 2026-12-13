---
type: object
status: candidate
universe: planned
revision: 89640d9
verified: 2026-12-13
---
# Aprovação humana comercial

O objeto `human_approvals` não existe na árvore limpa. A instalação operacional possui uma pendência persistente por unidade e conversa, com categorias comerciais, responsável, fingerprint e consumo único, mas esse contrato ainda não foi portado.

## Integração futura

Quando for portado, o objeto deverá ligar agente, turno, pedido, categoria, termos, produto e decisão autorizada sem permitir que texto livre do LLM aprove uma operação. A validação deverá usar o catálogo da unidade e respeitar as permissões existentes.

**Impacto previsto.** O objeto atingirá persistência, `ai.mjs`, `inbound.mjs`, rotas de decisão, permissões e a Central. Não há implementação ou teste deste objeto nesta etapa.
