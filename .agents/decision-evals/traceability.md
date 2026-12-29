# Evidências de decisões (rascunho)
Amostra: 30 PRs mais recentes com estado MERGED e base integration/foundation; #19–48. Há 22 SHAs de merge únicos porque #36–44 compartilharam uma integração. Não confundir PRs empilhados com 30 deploys. Todos 30 incluem ao menos um arquivo de teste; 28 incluem card ICM. Isso é cobertura de mudança, não taxa de ausência de bugs. Metadata bruta preservada localmente em diretório de evidência; fonte: GitHub repo caiochagas12/zapflow. O mapeamento é inferência e pede ratificação de Caio.

| PR | Head do PR | Decisão observada | Princípios |
|---|---|---|---|
| [#19](https://github.com/caiochagas12/zapflow/pull/19) | 0cbf6e6d16a1 | Clara: reconcile Sandbox credit card fee and net cash | P3 P4 P5 |
| [#20](https://github.com/caiochagas12/zapflow/pull/20) | 625d3b13c5e1 | fix: align Clara homologation with inbound handling and silent review | P2 P5 P7 |
| [#21](https://github.com/caiochagas12/zapflow/pull/21) | e47bdf08f239 | Consolidar Clara, controles defensivos, EVALs e limpeza A/B | P1 P2 P6 P7 |
| [#22](https://github.com/caiochagas12/zapflow/pull/22) | 9c0ee32f8b58 | Simplificar lista de conversas sem categorias | P1 P6 |
| [#23](https://github.com/caiochagas12/zapflow/pull/23) | 1e2f4c9f7f9d | Modal visual para confirmar exclus├úo de cliente | P1 P2 P6 |
| [#24](https://github.com/caiochagas12/zapflow/pull/24) | 63e1e10b9bd9 | Remove legacy multi-attendant routing and simplify conversation UI | P2 P6 |
| [#25](https://github.com/caiochagas12/zapflow/pull/25) | 4137eba69f51 | Validate Clara reception and guard commercial facts | P1 P3 P7 |
| [#26](https://github.com/caiochagas12/zapflow/pull/26) | d89469ae4c09 | Resolve false rejections in authorized human approval continuation | P2 P4 |
| [#27](https://github.com/caiochagas12/zapflow/pull/27) | 657a23b8e5f9 | Expand Clara mug checkout E2E and require explicit payment selection | P3 P4 P5 |
| [#28](https://github.com/caiochagas12/zapflow/pull/28) | 9f03b126c535 | test: verify Clara payments, production and restart end to end | P1 P4 P8 |
| [#29](https://github.com/caiochagas12/zapflow/pull/29) | 6c74e461a9d9 | feat: aviso interno de produ├º├úo da Clara em homologa├º├úo | P2 P4 P5 |
| [#30](https://github.com/caiochagas12/zapflow/pull/30) | 174688fc1dc2 | fix: retomada e endere├ºo de retirada da Clara | P3 P5 P7 |
| [#31](https://github.com/caiochagas12/zapflow/pull/31) | c6aca5a2b4f8 | fix(clara): resumo comercial conciso e endere├ºo primeiro | P3 P7 |
| [#32](https://github.com/caiochagas12/zapflow/pull/32) | 01a282d66b30 | feat(atlas): dashboard Corbel e navega├º├úo visual | P1 P6 |
| [#33](https://github.com/caiochagas12/zapflow/pull/33) | 446c93b45ef2 | feat(atlas): simplifica menu superior do Dashboard | P6 |
| [#34](https://github.com/caiochagas12/zapflow/pull/34) | cc7bd17eae74 | fix(clara): distinguish manual handoff and bound quote corrections | P4 P7 |
| [#35](https://github.com/caiochagas12/zapflow/pull/35) | f83ab5625e1f | fix(clara): share mug checkout decisions before authorized effects | P4 P5 |
| [#36](https://github.com/caiochagas12/zapflow/pull/36) | 2ef63793a647 | fix(orders): filter and count by effective production stage | P3 |
| [#37](https://github.com/caiochagas12/zapflow/pull/37) | 3af9fb2b93ad | feat(customers): valid buyers and purchase KPIs | P3 P6 |
| [#38](https://github.com/caiochagas12/zapflow/pull/38) | 7c144cc10c18 | feat(catalog): isolated product photo storage | P2 P4 P8 |
| [#39](https://github.com/caiochagas12/zapflow/pull/39) | 16fb31e6b612 | fix(dashboard): report cashflow on recorded payment dates | P3 |
| [#40](https://github.com/caiochagas12/zapflow/pull/40) | 9f506b073756 | feat(integrations): disabled-by-default Instagram manual inbox MVP | P2 P5 |
| [#41](https://github.com/caiochagas12/zapflow/pull/41) | 5acb8358c702 | fix(clara): preserve review context and verified production signal | P2 P4 P7 |
| [#42](https://github.com/caiochagas12/zapflow/pull/42) | 1336f3b6211c | feat(inbox): organization, private replies and customer context | P2 P6 |
| [#43](https://github.com/caiochagas12/zapflow/pull/43) | 14f959af24e7 | feat(ui): consolidated Corbel operation screens and reusable UI EVALs | P1 P6 P8 |
| [#44](https://github.com/caiochagas12/zapflow/pull/44) | d13ec3c41de1 | feat: consolidated overnight Clara and ATLAS review | P1 P8 |
| [#45](https://github.com/caiochagas12/zapflow/pull/45) | 2aef8836fdc1 | Clara: piloto assistido e pedidos de canecas sob revis├úo | P2 P4 P5 P8 |
| [#46](https://github.com/caiochagas12/zapflow/pull/46) | b983f4efa651 | fix(atlas): align inbox badges and channel switcher | P1 P6 |
| [#47](https://github.com/caiochagas12/zapflow/pull/47) | 923482f42233 | feat(atlas): apply Corbel settings and notifications | P1 P6 |
| [#48](https://github.com/caiochagas12/zapflow/pull/48) | f6e45d9d798f | fix(clara): preserve verified approval context and privacy | P2 P4 |

## Limites
Revisão baseada nos títulos, descrições e arquivos de todos os 30 PRs, contratos ICM relevantes e símbolos no merge be07cc3. Não atribuir cada decisão a uma preferência pessoal apenas porque foi mergeada. Não usar números históricos como métricas reais atuais. PRs que compartilham merge não contam como observações independentes.
