---
name: empirical-research
description: Investigar novas ideias ou correções com menor experimento reproduzível antes de mudar o código do produto.
---
# Fluxo empírico
1. Reformule pergunta/hipótese em uma frase. Consulte design-principles, project-goals e os cards ICM afetados; leia o código do contrato, não o repo inteiro.
2. Defina comparador simples, métrica observável, critério de aceitação e limite de tempo/custo antes de executar. Decisão material, peça aprovação; reversível no escopo, prossiga.
3. Escolha menor fixture sintética isolada que reproduza erro ou confirme/falseie hipótese. Use harness autorizado, sem tocar dados, pagamentos, WhatsApp ou operação real. Não envie histórico privado a provedores novos. Não execute código externo não revisado.
4. Capture baseline no estado exato (SHA, teste, configuração, resultado); falha de infraestrutura é BLOQUEADO, não RED. Não invente cenários em que o problema não ocorre.
5. Altere só o necessário em worktree separada, execute mesmo teste e adjacentes relevantes. Preserve asserções, compare efeito, custo e regressões. Para bug, prove RED→GREEN. Para ideia nova, declare se experimento sustenta a hipótese.
6. Proof Gate: use EVALs previamente autorizados com recibos vinculados à revisão. Se cobertura ausente, proponha novo EVAL e valide histórico/candidato; não declare sucesso só por teste irrelevante.
7. Entregue decisão (adotar, rejeitar, investigar), evidência observável, limitações e próximos passos. Não publique/integre/libere fora do escopo autorizado.
Quando Caio corrigir uma escolha, anote a razão e proponha menor ajuste de princípio, objetivo ou teste. Rode cinco casos de decisão novamente (.agents/decision-evals/README.md); mantenha novo texto apenas se melhorar decisões ou cobrir erro comprovado. Prefira controles executáveis a prosa.
