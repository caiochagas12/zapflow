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

Fotos locais do catálogo ficam em `catalog_product_photos`, no banco da unidade, sem enviar bytes na lista. A leitura e a edição usam as permissões do Catálogo e o contexto da unidade; `photo_url` identifica a versão da foto, e `image_url` preserva o endereço antigo como fallback. A foto é validada, redimensionada e gravada sem metadados em WebP; o backup da unidade inclui os bytes e excluir o produto elimina a foto. [catalog-product-photo](../../../server/catalog-product-photo.mjs) · [catalog-routes-v3](../../../server/catalog-routes-v3.mjs)

O custo do produto tem estado explícito: cost_known=1 para valores informados (inclusive zero), cost_known=0 quando não informado. O campo numérico cost permanece por compatibilidade, mas margens ficam nulas quando o custo necessário é desconhecido. Composições e novos snapshots de estoque/pedido propagam essa condição sem alterar quantidades, preço ou históricos.

Preços informativos multiplicam a quantidade explícita (dígitos ou por extenso) pelo preço cadastrado: não significam aprovação de produção, prazo, pagamento ou estoque. [Parser](../../../server/ai-order-checklist.mjs) · [EVAL](../../../scripts/test-clara-quantity-spelling.mjs)

**Impacto previsto.** Cadastrar o catálogo real afeta o resumo enviado ao LLM, a recomendação automática e a geração de propostas. O cadastro deve acontecer depois deste mapa e sem transportar dados operacionais para a árvore versionável.
