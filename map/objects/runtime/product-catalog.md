---
type: object
status: verified
universe: live
revision: working-tree-catalog-resolution-fix
verified: 2026-12-13
---
# Produto, preço e disponibilidade

`listCatalogProducts` fornece produtos, variantes, preço, disponibilidade e o `productId` exato para o atendimento. Insumos são excluídos do resumo comercial. O ID é contexto interno para contratos de aprovação; a saída do cliente é filtrada e o backend confirma o ID no banco da unidade. A árvore contém somente dados fictícios de exemplo. [catalog-v3:622](../../../server/catalog-v3.mjs#L622) · [ai:647](../../../server/ai.mjs#L647) · [ai:712](../../../server/ai.mjs#L712)

`checkProductAvailability` concentra a verificação de estoque, pausa e capacidade para consumidores administrativos. [catalog-v3:2002](../../../server/catalog-v3.mjs#L2002)

**Impacto previsto.** Cadastrar o catálogo real afeta o resumo enviado ao LLM, a recomendação automática e a geração de propostas. O cadastro deve acontecer depois deste mapa e sem transportar dados operacionais para a árvore versionável.
