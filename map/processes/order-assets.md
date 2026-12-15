---
type: process
status: candidate
universe: live
revision: working-tree-r05
verified: 2026-12-15
---
# Processo: ativos e documentos do pedido

O atendimento interno pode anexar arquivos, registrar personalizações por unidade e criar versões de arte. Rotas de download são limitadas ao pedido e à unidade do usuário. Os três documentos determinísticos são impressos como HTML pronto para PDF; os documentos de cliente usam uma lista de campos sem custos, margens ou notas internas. [order-assets](../../server/order-assets.mjs) · [permissoes](../../server/permissoes.mjs)

O HTML pronto para impressão reutiliza a infraestrutura existente do navegador; a árvore não possui um gerador PDF binário instalado, portanto a exportação final para PDF depende da caixa de diálogo de impressão.
