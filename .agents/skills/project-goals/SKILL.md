---
name: project-goals
description: Definir e verificar resultado mensurável do projeto e subsistemas sem confundir números de laboratório com produção.
---
# Metas e medição
Baseline: merge be07cc3 (2026-12-29), PRs #19–48. Metas propostas para aprovação de Caio, não promessas de produção. Consulte design-principles e atualize o baseline somente com recibo de mesma revisão, escopo, ambiente e data.
| Subsistema | Métrica e atual | Alvo proposto |
|---|---|---|
| Engenharia | 24/24 EVALs autorizados, 97/97 controles e CI da #47 12/12 no merge be07cc3; candidato Pedidos e15aafc 25/25 e 101/101, ainda não integrado | 100% dos EVALs/gates obrigatórios na revisão candidata; zero falha sem triagem |
| Clara recepção | Qwen real 57/57 no recorte #45 (histórico, head 2aef883); be07cc3 real-model não medido novamente | 100% no conjunto aprovado de saudação, informação, disponibilidade, preço, prazo e revisão; taxa real ainda não medida |
| Fechamento de canecas | Gate v028 inclui checkout, aceite explícito e revisão de pedido; casos críticos dentro do 24/24; número real de pedidos autônomos não medido | Zero pedido persistido sem consentimento verificado, zero envio em revisão; 100% da bateria aprovada |
| Pagamento/financeiro | #19 Sandbox: bruto R$140, líquido R$136,73, tarifa R$3,27 no caso histórico; #39 recupera R$120 de entrada e R$39,55 de saída em fixture; taxa real desconhecida | Valores reconciliados com recibo e data reais, zero duplicação; sinal não liberado por comprovante |
| Produção | #28 valida fluxo/restart em laboratório; gate card v028 aprova persistência; real end-to-end não medido na revisão | Zero produção automática antes de sinal confirmado e arte aprovada; persistência/reabertura sem falsos sucessos |
| UI/ATLAS | #46: 4 viewports sem desvio de etiquetas; #47: 14 observações de estilo e regressão mobile corrigida, ambas no gate v028 | 100% dos fluxos renderizados aprovados nos viewports/temas definidos, zero controles inventados |
| Cliente/catálogo | #37: status 3/3 e KPI 2/2 históricos; #38: 6/6 suítes de foto/restart históricas. Recompra real e acurácia na revisão final ainda não medidas | Segmentar compradores válidos; zero vazamento de imagem/contato e 100% casos de escopo |
| Integrações/privacidade | #40: 10/10 de Instagram manual por Node22/24 histórico (desligado); #42: 739 verificações de escopo e zero vazamentos em fixture histórica; taxa operacional desconhecida | Zero acesso/efeito não autorizado; capacidade real somente após homologação/aceite |
| Desempenho/custo | Latência P95 ponta a ponta, custo por atendimento resolvido, falsos positivos de revisão e defeitos em produção: NÃO MEDIDO | Instrumentar medidas antes de fixar metas quantitativas; não usar contagem de PRs como sucesso |
Aprovação de teste isolado não autoriza produção. Classifique resultado PASS, FAIL ou BLOQUEADO; se falta métrica, informe primeira medição simples que a tornaria verificável.
