---
type: process
status: verified
universe: live
revision: pending
verified: 2026-12-23
---
# Processo: financeiro do pedido

Na R18, a ficha financeira permite confirmar um custo unitário por item avulso. Um valor zero exige registro explícito. Enquanto faltar um custo, a margem fica “A apurar”. O sistema multiplica o custo unitário pela quantidade e soma os custos diretos confirmados uma vez. Uma venda de R$ 100 com custo unitário zero e R$ 40 de custo direto resulta em 60% de margem bruta. [Painel](../../src/components/OrderFinancialPanel.tsx) · [Cálculo e autorização](../../server/order-financial-workflow.mjs) · [Teste](../../scripts/test-financial-workflow-r04.mjs)

Cada pedido congela a condição de pagamento (50% por padrão, 100% antecipado,
100% na entrega ou valor customizado). O recebimento reduz o saldo em aberto, mas
cancelamento não estorna automaticamente. A produção efetiva exige o sinal ou uma
exceção autorizada, com ator, motivo e data; nenhuma exceção marca o recebível como
pago.

Em R08, todo pedido novo recebe termos persistidos, inclusive quando a criação manual
omite `payment_terms`. O padrão é `upfront_50`. Pedidos legados sem política
persistida mantêm a compatibilidade. O sinal usa o total acordado após desconto e
frete. O recebimento inicial é registrado em `fin_entry_payments` na transação de
criação. Uma repetição com o mesmo `client_request_id` não cria outro pedido nem
pagamento; um payload diferente com a mesma chave recebe conflito.

No fechamento conversacional, o valor vem do preço ativo do catálogo e da quantidade
identificada no histórico. O desconto de PIX é lido do perfil da empresa; no piloto,
é fixo em R$ 5,00 por pedido. O sinal de 50% é calculado sobre o total depois desse
desconto. Se preço, variação ou desconto não estiverem confirmados, a Clara não
estima nem inventa os valores. [Cálculo](../../server/ai-order-checklist.mjs) ·
[EVAL](../../scripts/test-ai-order-closing-checklist.mjs)

Contratos mensais com início depois do dia fixo de vencimento geram a primeira parcela no mês seguinte, e as parcelas mantêm datas mensais distintas. Isso evita que um contrato recém-criado comece vencido e altere o ciclo da carteira para “em risco”. O EVAL está em [test-carteira](../../scripts/test-carteira.mjs).

O painel de pedido mostra saldo, sinal pendente, custo total, lucro, margem e histórico. Financeiro com permissão de criação lança custos diretos. A exceção de sinal exige gestão com acesso financeiro e grava o identificador do ator e o motivo. Custos e margem ficam a apurar enquanto houver custo desconhecido ou estimado. [Painel financeiro](../../src/components/OrderFinancialPanel.tsx) · [Teste financeiro](../../scripts/test-financial-workflow-r04.mjs)

Fontes: [order-financial-workflow](../../server/order-financial-workflow.mjs) · [finance-v3](../../server/finance-v3.mjs) · [production workflow](../../server/production-workflow.mjs)


No protótipo de Pix da Clara, a cobrança do sinal nasce pendente ao confirmar o pedido fictício. No painel financeiro da ficha, o dono pode simular o recebimento somente na unidade explicitamente habilitada. Sinal confirmado permite iniciar a produção quanto ao pagamento, mas não ignora a aprovação de arte. O sino informa o comerciante e a conversa recebe uma confirmação marcada como teste, sem WhatsApp ou dinheiro real. O saldo permanece aberto. Alterações, cancelamento em revisão e pagamentos manuais prévios exigem análise; a confirmação não representa estorno nem liquidação integral. [Runtime](../objects/runtime/order-financial-workflow.md) · [EVAL](../../scripts/test-clara-pix-homologation.mjs).


Com o provedor Asaas Sandbox selecionado na unidade fictícia, o dono pode gerar e consultar uma cobrança de teste pela ficha; opção de confirmar pagamento no próprio Sandbox somente para homologação. A consulta autenticada e a conciliação de valores/identificadores acontecem antes da baixa; o aviso de sinal só nasce quando recebido definitivamente (RECEIVED), não após mera criação nem CONFIRMED. O worker consulta periodicamente apenas cobranças vinculadas no sandbox, sem abrir o servidor à internet. Nenhum dado de clientes reais ou dinheiro real. [Runtime](../objects/runtime/order-financial-workflow.md) · [EVAL](../../scripts/test-clara-asaas-sandbox.mjs).

O dono também pode exibir QR Code/copia e cola do Sandbox somente se o pedido fictício continuar pendente e original. O documento cadastral de teste é exigido antes da criação. Após confirmação, o QR é removido. Sem dados de clientes reais, webhook público ou compartilhamento em WhatsApp.

Na homologação opcional de crédito, o dono gera um link de teste hospedado pelo Asaas; nenhuma informação de cartão passa pela Clara. CONFIRMED, verificado pelo servidor, dispara aviso interno, inicia prazo e satisfaz o sinal para produção; o recebido permanece zero até RECEIVED. O painel distingue cartão aprovado, saldo a liquidar e revisão. O cancelamento ou contestação exige revisão sem estorno automático. O Pix continua exigindo RECEIVED. [Runtime](../objects/runtime/order-financial-workflow.md).

Para cartão Sandbox RECEIVED, a conciliação registra a despesa de taxa retida pelo provedor e preserva o sinal bruto pago pelo cliente. Exemplo homologado: R$140,00 de sinal, R$3,27 de taxa, R$136,73 de caixa líquido, R$140,00 restantes do cliente em pedido de R$280,00. Taxa zero não cria despesa. A DRE e o caixa usam a despesa paga, sem alterar preço, descontos, saldo do cliente ou as demais modalidades. Divergência exige revisão humana; nenhum estorno automático. [Runtime](../objects/runtime/order-financial-workflow.md).

A série de fluxo de caixa usa a data dos pagamentos efetivamente registrados e classifica estorno de receita como saída e estorno de despesa como entrada. O saldo previsto aparece apenas na data de vencimento conhecida. Títulos legados sem histórico de pagamentos conservam o líquido na data de pagamento registrada; a série não inventa datas. Os totais do resumo/DRE mantêm o critério líquido anterior; portanto a soma bruta de entradas/saídas da série pode divergir desses totais, mas o fluxo líquido permanece consistente quando o período e os eventos correspondem. [EVAL de eventos](../../scripts/test-finance-cashflow-events.mjs).

## Sinal Pix da Clara após arte confirmada

Pedidos comerciais de canecas podem ser registrados com arte ou briefing para criação, sem solicitar cobrança. O operador confirma a versão vigente (arte pronta fornecida ou criada e aprovada pelo cliente) e o arquivo vinculado. A solicitação posterior na ficha usa os 50% do recebível original e QR EMVCo com referência opaca e copia-e-cola. O QR recebe legenda curta; o BR Code completo e nada mais segue em mensagem distinta após confirmação do QR. A tentativa lógica fica reservada por pedido e cada parte é revalidada no transporte; envio parcial ou incerto nunca é automaticamente repetido. Aprovação, envio e conciliação são estados separados. Nova versão pendente bloqueia a solicitação. Avisos não mostram ID técnico. [Runtime](../../server/clara-artwork-signal.mjs) · [EVAL HTTP](../../scripts/test-clara-private-pix-http.mjs).

No Pix revisado da Clara, a conciliação humana do sinal registrado e a arte vigente com origem de aprovação comprovada podem movimentar o pedido para fila de produção pela operação de domínio do Kanban. Bloqueio produtivo, estágio divergente, falta de permissão ou erro no movimento preservam o recebimento e não permitem afirmar fila. A mensagem ao cliente é única por pedido e fica pendente até transporte autorizado; pausa deliberada, kill switch, vínculo do número ou sessão inválida impedem o envio, e tentativa incerta nunca é repetida automaticamente. A homologação Pix local grava confirmação simulada no mesmo commit, incluindo fila apenas quando persistida. [Fila e mensagem](../../server/clara-paid-queue.mjs) · [EVAL](../../scripts/test-clara-pix-homologation.mjs) · [Transporte fictício](../../scripts/test-clara-private-pix-delivery.mjs).
