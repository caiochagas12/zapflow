# Manutenção do mapa

O escopo é o atendimento WhatsApp da árvore de integração. Agente é o perfil ativo escolhido pelo fluxo automático. Provedor é o serviço LLM chamado pelo servidor. O catálogo aqui contém produtos vendidos. A referência é o código desta árvore na revisão `89640d9bf1b12a42a24ceac3c4aa4ad7c44fa249`; a documentação operacional contém customizações posteriores e não é fonte de comportamento desta cópia. A verificação foi estática e pelos testes pertinentes.

Ao mudar o fluxo, confira os símbolos nas citações, atualize a revisão e separe comportamento observado de impacto previsto. A partir da raiz execute `python -I map/_tools/index.py map/objects/runtime map/processes` e `python -I map/_tools/links.py map`. Percorra a entrada da raiz até um processo e sua fonte, e o índice de impacto até o seletor. O Single-agent está implementado nesta árvore; aprovação humana, catálogo real e WhatsApp oficial permanecem fora deste escopo. [Schema](_meta/schema.md)
