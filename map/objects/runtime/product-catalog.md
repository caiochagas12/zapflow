---
type: object
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Produto, preço e disponibilidade

`listCatalogProducts` fornece produtos, variantes, preço, disponibilidade e o `productId` exato para o atendimento. Insumos são excluídos do resumo comercial. O ID é contexto interno para contratos de aprovação; a saída do cliente é filtrada e o backend confirma o ID no banco da unidade. A árvore contém somente dados fictícios de exemplo. [catalog-v3:622](../../../server/catalog-v3.mjs) · [ai:647](../../../server/ai.mjs) · [ai:712](../../../server/ai.mjs)

`checkProductAvailability` concentra a verificação de estoque, pausa e capacidade para consumidores administrativos. [catalog-v3:2002](../../../server/catalog-v3.mjs)

**Impacto previsto.** Cadastrar o catálogo real afeta o resumo enviado ao LLM, a recomendação automática e a geração de propostas. O cadastro deve acontecer depois deste mapa e sem transportar dados operacionais para a árvore versionável.
