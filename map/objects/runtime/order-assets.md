---
type: object
status: verified
universe: live
revision: aa02da924111e09f9f187340a92f7a46bfc3afa2
verified: 2026-12-16
---
# Ativos, personalizações e arte

`order_attachments` guarda metadados e arquivos privados por unidade; a API aceita apenas PNG, JPEG e PDF com estrutura básica íntegra (base64 canônico, chunks CRC do PNG, cabeçalhos e término do JPEG, referência cruzada e término do PDF) e nunca expõe o caminho físico. `order_personalizations` é opcional e indexa unidades dentro de uma linha sem expandir o pedido homogêneo. `artwork_versions` é imutável por versão e as decisões ficam em `artwork_events`; uma versão nova volta a `pending`. [Estrutura e assets](../../../server/order-assets.mjs#L13)

R11 mantém três PDFs nativos de pedido, com paginação e identidade D'ARTES, e acrescenta o orçamento pré-conversão a partir de `proposta_itens`. Documentos de cliente nunca incluem custos ou notas internas. A OS interna mostra especificações, personalizações e notas para produção; custos só entram com acesso ao pedido, permissão `financeiro:ver` e `verValores`. Arte e produção continuam no fluxo existente; o orçamento não cria pedido. [Gerador e rotas](../../../server/order-assets.mjs#L117) · [alcance](../../../server/alcance.mjs#L282) · [permissões](../../../server/permissoes.mjs#L515)

`artworkTasks` escolhe a versão de maior número por linha e personalização ou descreve um destino sem arte. Uma exigência em `order_lines.composition_json` bloqueia produção mesmo quando a linha ainda não tem versão. Uma personalização opcional sem versão aparece na fila de criação e permite a produção. `assertArtworkAuthorized` libera Recebido, Criação, Aprovação e cancelamento e é consultada na entrada em produção, baixa de quantidades e entrega. [Arte](../../../server/order-assets.mjs) · [Kanban](../../../server/kanban.mjs) · [Produção](../../../server/production-workflow.mjs)

O saldo e o valor recebido na OS do cliente são derivados de `orderFinancialSummary` e condicionados a `financeiro:ver` e `verValores`. O orçamento não inclui recebimentos; documentos mantêm escopos distintos. [Gerador](../../../server/order-assets.mjs#L247).


Na homologação Pix local, a intenção pendente é apenas registro financeiro. Recusa, versão substituída e aprovação sem origem humana explícita não liberam o sinal. A aprovação humana da arte vigente registra uma única mensagem de QR e outra com o código copia e cola, ambas locais, sem transporte ou provedor; destinatário reservado .invalid e identificação TESTE - NAO PAGAR, sem usar a chave real da unidade. O valor e a estrutura EMVCo usam o gerador Pix compartilhado; aprovação repetida não duplica a solicitação. [EVAL](../../../scripts/test-clara-pix-homologation.mjs).
