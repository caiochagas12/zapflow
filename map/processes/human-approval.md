---
type: process
status: candidate
universe: planned
revision: 89640d9
verified: 2026-12-13
---
# Solicitação, decisão e continuação humana

Este processo está documentado como ponto de integração futuro. A árvore limpa não contém `human-approval.mjs`, a tabela `human_approvals` nem as rotas de decisão estruturada encontradas na instalação operacional.

## O que precisa ser portado depois

O processo deverá receber a identidade do agente, o catálogo consultado e o turno atual, validar categorias e termos no backend, persistir uma pendência por unidade e continuar a conversa apenas após decisão autorizada. A implementação deve preservar a pausa humana, o isolamento por unidade, a idempotência do transporte e a barreira contra dados internos.

## Limite desta etapa

Nenhuma lógica de aprovação, contrato JSON, permissão comercial ou resolução de produto foi copiada. Este card serve apenas para impedir que o próximo port trate a documentação operacional como código já presente na base limpa.

**Impacto previsto.** A futura portabilidade atingirá `ai.mjs`, `inbound.mjs`, `index.mjs`, catálogo, permissões, persistência e a superfície da Central. Ela deve ser separada do Single-agent em commits revisáveis.
