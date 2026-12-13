---
type: object
status: verified
universe: live
revision: 89640d9
verified: 2026-12-13
---
# Produto, preço e disponibilidade

`listCatalogProducts` fornece produtos, variantes, preço e disponibilidade para o atendimento. Insumos são excluídos do resumo comercial. A árvore limpa já contém o catálogo estrutural e dados de exemplo sem representar o catálogo real da operação. [catalog-v3:622](../../../server/catalog-v3.mjs#L622) · [ai:647](../../../server/ai.mjs#L647) · [ai:712](../../../server/ai.mjs#L712)

`checkProductAvailability` concentra a verificação de estoque, pausa e capacidade para consumidores administrativos. [catalog-v3:2002](../../../server/catalog-v3.mjs#L2002)

**Impacto previsto.** Cadastrar o catálogo real afeta o resumo enviado ao LLM, a recomendação automática e a geração de propostas. O cadastro deve acontecer depois deste mapa e sem transportar dados operacionais para a árvore versionável.
