---
type: process
status: verified
universe: live
revision: 89640d9
verified: 2026-12-13
---
# Da entrada até a resposta

1. O transporte normaliza telefone, nome, texto e `waId`. O receptor deduplica reentregas, encontra ou cria o contato e grava a mensagem. [inbound:265](../../server/inbound.mjs#L265)
2. Mídia sem texto útil, pausa, palavra-chave, boas-vindas e fora de horário podem encerrar ou responder o turno antes da IA. Com IA habilitada, o fluxo responde imediatamente ou após debounce; gerações concorrentes por contato/unidade são enfileiradas e o turno antigo é invalidado. Os locks são locais ao processo e não formam coordenação distribuída. [inbound:109](../../server/inbound.mjs#L109) · [inbound:202](../../server/inbound.mjs#L202) · [inbound:225](../../server/inbound.mjs#L225)
3. O servidor lê histórico, catálogo e agentes ativos. A seleção automática monta o prompt com perfil, skills, empresa, catálogo, dossiê e pacote; o contrato de aprovação é acrescentado pelo servidor quando há pendência ou continuação autorizada. [ai:613](../../server/ai.mjs#L613) · [ai:706](../../server/ai.mjs#L706) · [human-approval:approvalPromptContext](../../server/human-approval.mjs#L103)
4. A resposta passa pela barreira contra vazamento de instruções internas e pela validação do contrato. Solicitações são persistidas sem compromisso comercial; decisões autorizadas usam renderização determinística. Em falha ao vivo, grava-se um aviso interno e não se envia resposta comercial. [ai:748](../../server/ai.mjs#L748) · [inbound:214](../../server/inbound.mjs#L214)
5. O resultado de envio é gravado na mensagem, incluindo `sent`, motivo e `waId`. Para continuação de aprovação, sucesso consome a autorização uma vez; falha ou entrega ambígua mantém estados de recuperação e impede duplicidade. [inbound:139](../../server/inbound.mjs#L139) · [human-approval:consumeApproval](../../server/human-approval.mjs#L344)

## Impacto previsto

Alterar a ordem entre deduplicação, gravação, debounce, seleção, geração, aprovação, retry manual e envio afeta histórico, pausa, idempotência do WhatsApp e atribuição do agente. As rotas de decisão exigem conversa/unidade, sessão e permissão por categoria. A rota `POST /api/contacts/:id/ai-retry` exige permissão de criar conversas e só reutiliza um aviso de falha ainda não resolvido. O Single-agent deve permanecer na seleção sem criar um segundo caminho de entrada. A resolução de produtos fora do escopo continua sendo uma limitação documentada.
