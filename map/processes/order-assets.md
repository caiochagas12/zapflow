---
type: process
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Processo: ativos e documentos do pedido

O atendimento interno pode anexar arquivos, registrar personalizações por unidade e criar versões de arte. Rotas de download são limitadas ao pedido e à unidade do usuário. Os três documentos determinísticos são impressos como HTML pronto para PDF; os documentos de cliente usam uma lista de campos sem custos, margens ou notas internas. [order-assets](../../server/order-assets.mjs) · [permissoes](../../server/permissoes.mjs)

Documentos são gerados como PDF no servidor por `orderPdf`, com três variantes: orçamento, ordem de serviço do cliente e ordem interna. A resposta usa `application/pdf`; não depende da caixa de impressão do navegador. [Gerador e rotas](../../server/order-assets.mjs)
