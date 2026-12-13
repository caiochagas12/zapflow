---
type: process
status: verified
universe: live
revision: working-tree-human-approval-v1
verified: 2026-12-13
---
# Solicitação, decisão e continuação humana

O LLM recebe um contrato de aprovação injetado pelo servidor. Solicitações de uma ou várias categorias são validadas e persistidas atomicamente; a conversa recebe um aviso não comprometedor e um card interno. A decisão passa por `POST /api/contacts/:contactId/approvals/:approvalId/decision`, com autorização por categoria, unidade, versão e turno.

## Fluxo efetivo

Após decisão válida, `continueAfterHumanApproval` reivindica uma única continuação. O prompt exige `authorized_reply`; o servidor compara os termos e renderiza a resposta determinística. Pausa humana, nova mensagem, falha de LLM, timeout e entrega ambígua impedem o envio ou deixam recuperação explícita. `recoverInterruptedApprovals` retoma somente estados seguros.

## Limites e dependências

O Catalog Resolution Fix não está incluído: produtos precisam ser reconhecidos por IDs já disponíveis no catálogo e não há resolução adicional de linguagem natural. Os locks de geração/retry continuam locais ao processo, conforme documentado no mapa de LLM Resilience; a persistência de aprovações reduz riscos após reinício, mas não substitui coordenação distribuída.

**Arquivos principais.** `server/human-approval.mjs`, `server/ai.mjs`, `server/inbound.mjs`, `server/index.mjs`, `server/permissoes.mjs`, `server/alcance.mjs`, `src/App.tsx`, `src/types.ts`, `src/styles.css` e os testes `scripts/test-human-approval.mjs`/`scripts/test-human-approval-adversarial.mjs`.
