---
type: process
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Solicitação, decisão e continuação humana

O LLM recebe um contrato de aprovação injetado pelo servidor e um inventário interno com IDs exatos dos produtos comerciais. Solicitações de uma ou várias categorias são validadas e persistidas atomicamente; a conversa recebe um aviso não comprometedor e um card interno. A decisão passa por `POST /api/contacts/:contactId/approvals/:approvalId/decision`, com autorização por categoria, unidade, versão e turno.

## Fluxo efetivo

Após decisão válida, `continueAfterHumanApproval` reivindica uma única continuação. O prompt exige `authorized_reply`; o servidor compara os termos e renderiza a resposta determinística. Pausa humana, nova mensagem, falha de LLM, timeout e entrega ambígua impedem o envio ou deixam recuperação explícita. `recoverInterruptedApprovals` retoma somente estados seguros.

## Limites e dependências

Não há resolução aproximada por nome: IDs inventados, inexistentes ou ausentes na base da unidade são rejeitados. IDs internos são filtrados da saída antes do envio ao cliente. Na entrada, somente referências estruturais de aprovação da unidade e do contato, e produto de desconto confirmado no catálogo ativo, preservam seus IDs exatos; texto livre e referências não verificadas continuam mascarados. Os locks de geração/retry continuam locais ao processo, conforme documentado no mapa de LLM Resilience; a persistência de aprovações reduz riscos após reinício, mas não substitui coordenação distribuída.

**Arquivos principais.** `server/human-approval.mjs`, `server/ai.mjs`, `server/inbound.mjs`, `server/index.mjs`, `server/permissoes.mjs`, `server/alcance.mjs`, `src/App.tsx`, `src/types.ts`, `src/styles.css` e os testes `scripts/test-human-approval.mjs`/`scripts/test-human-approval-adversarial.mjs`.
