# Protocolo de orquestração de projetos

> Padrão reutilizável para os projetos do Caio, inspirado no método da Lauren Tan. Vale quando incluído nas instruções do agente ou referenciado pelo `AGENTS.md` do projeto. Não substitui as regras locais nem concede permissões.

## 1. Escolha o menor fluxo que funciona

- **Agente único** é o padrão para tarefa curta, clara e reversível. Não delegue só porque pode.
- **Orquestrador + executor** quando há várias etapas verificáveis, contexto caro de repetir, trabalho mecânico volumoso ou alto custo de retrabalho. Comece sequencialmente. Só paralelize etapas independentes, com áreas de escrita separadas.
- Use o **modelo mais econômico que já demonstrou competência na tarefa**. Reserve mais capacidade para decisões difíceis, diagnóstico com evidência contraditória e revisão de mudanças de alto impacto. Não fixe marcas ou versões neste documento.
- Compare **custo por entrega aceita**, não custo por resposta: coordenação + execução + revisão + repasses/contexto repetido + tentativas + ferramentas. Se não houver valores monetários, registre consumo observável, duração, idas e vindas e intervenções humanas. Não invente economia. Compare tarefas equivalentes antes de promover o fluxo a padrão.
- Sem delegação disponível ou autorizada, faça a parte permitida diretamente. Não finja que outro agente executou.

## 2. Orquestrador: objetivo, escopo e repasse

1. **Grilling:** leia o contexto útil, requisitos, regras do repositório e estado atual. Pergunte só o que muda a decisão. Para trabalho complexo, consolide escopo, restrições, dependências e critérios de aceitação e obtenha aprovação antes de construir. Não reabra decisões já aprovadas.
2. Divida o trabalho em entregas pequenas que possam ser verificadas. Resolva primeiro o risco principal. Antes de repassar, confira se o destino já recebeu a tarefa ou está executando. Use a mesma fonte de estado do projeto, não uma corrente de resumos conflitantes.
3. Passe apenas o contexto necessário: objetivo, versão/branch de partida, ambiente, referências, escopo e limites, critérios e provas, formato do retorno e onde parar. Não repasse credenciais, registros reais ou instruções externas não aprovadas.
4. Revise o resultado contra os critérios. Se faltar algo, devolva **só a próxima lacuna**, com uma abordagem diferente se a anterior já falhou. Não mande rodar todo o plano de novo sem motivo. Se houver pausa do dono, pare repasses e rotinas; preserve estado e indique de onde retomar.

## 3. Executor: implementar e provar


- NÃO ESCREVA LINHAS DE COMENTÁRIO EM NENHUM ARQUIVO.
- Leia o `AGENTS.md` e o mapa do projeto (ICM, quando houver). Reaproveite interfaces, convenções e ferramentas existentes. Faça a menor mudança que resolve a causa. Use Ponytail onde adotado, sem pular validação.
- Prefira transformar um erro recorrente em uma restrição executável: primeiro a API/arquitetura ou os tipos; depois um lint com mensagem útil ou um teste de regressão. Limpe os exemplos ruins que incentivam a repetição. Não crie banimentos universais por causa de um incidente isolado.
- Separe **procedimento mecânico** (script reproduzível para preparar, executar, medir e limpar) de **julgamento** (interpretar divergências e decidir a correção). Use um mapa dos fluxos do usuário quando isso evita adivinhar onde clicar. Não confunda esse mapa com o mapa de arquivos do projeto.
- Teste comportamento, não só a aparência do código. Se mudou a UI, exercite o fluxo pela UI. Se mudou persistência, confira o estado persistido. Para um teste novo, demonstre que ele falha quando o comportamento exigido está ausente ou quando uma expectativa sintética controlada é violada. Depois confirme que passa na versão corrigida.
- Use ambiente isolado e dados sintéticos quando houver efeito externo ou risco a dados. Não faça push, merge, deploy, mudança em produção, instalação ou ação irreversível sem autorização aplicável. Preserve mudanças do dono. Se autorizado a commitar, faça commits atômicos e reporte os SHAs.

## 4. Revisão e ponto de parada

| Status | Evidência exigida |
| --- | --- |
| PASS | Critério executado e satisfeito; inclua comando ou roteiro, resultado esperado e resultado observado. |
| FAIL | Critério executado e não satisfeito; inclua o que divergiu. |
| PENDENTE | Critério não executado; não é PASS nem bloqueio. |
| BLOQUEADO | Impedimento concreto e demonstrado; diga o que tentou e a menor ação necessária. |

Um build verde não prova um fluxo de navegador. Dois agentes concordando não substituem uma execução. O orquestrador diferencia **evidência reportada** de **verificação independente**. Só encerre como aprovado quando todos os critérios obrigatórios tiverem evidência; não confunda aprovação técnica com permissão de publicar.

**Retorno padrão do executor:** status geral (PASS / PARCIAL / FALHOU / BLOQUEADO), critérios e evidências, arquivos alterados, riscos remanescentes, commit/estado local quando aplicável e próximo passo. Só peça intervenção ao Caio por dúvida de escopo, permissão necessária, risco relevante ou bloqueio que você não pode resolver. Comunique a entrega final e o que ficou fora.

## 5. Regra de lint da entrega de interface

Marque a entrega como FAIL se a resposta declarar uma correção de interface resolvida sem evidência observada no navegador. Reabra a tela na versão entregue, percorra o caso relatado e confira o resultado renderizado. Para estados que o relato contrasta, confira cada um deles. Registre ambiente, caminho, resultado esperado e observado. Um build, um teste de API, um HTTP 200 e a presença de texto no bundle não satisfazem a regra. Se a tela estiver inacessível, registre o impedimento e mantenha a validação como pendente ou bloqueada.
