# Instruções para agentes do ZapFlow

## System Map / ICM

Antes de alterar comportamento, consulte `map/AGENTS.md` quando existir; neste checkout, use os índices em `map/processes/_index.md` e `map/objects/runtime/_index.md` para localizar os cards ICM pertinentes. Leia os cards e símbolos ligados ao fluxo afetado e confirme os contratos no código. Se o mapa estiver desatualizado ou incompleto, corrija o card quando confirmar a divergência.

## EVAL de regressão obrigatório

Toda correção de bug deve incluir ou ampliar um EVAL automatizado de regressão que reproduza o comportamento incorreto e verifique o resultado esperado pelo usuário. O EVAL precisa falhar diante do bug antigo e passar com a correção; build, lint e revisão de código, sozinhos, não contam como EVAL.

- Escreva o cenário a partir do sintoma reproduzível, incluindo a condição que dispara o bug e o resultado observável correto.
- Use o menor harness existente que prove o comportamento. Isole banco, contatos, arquivos e outros dados de teste; nunca use dados reais do piloto para preparar a regressão.
- Coloque testes automatizados em `scripts/test-*.mjs`, para serem descobertos por `npm test`, ou registre o comando E2E existente no `package.json` quando o cenário exigir navegador.
- Para bugs de interface, estado visível ou interação, prefira um E2E automatizado que percorra a tela afetada. Uma inspeção manual ou screenshot complementa a evidência, mas não substitui o EVAL repetível quando o fluxo puder ser automatizado.
- Execute o EVAL específico depois da correção e antes de declarar o bug resolvido. Execute também os testes adjacentes quando o risco atravessar fluxos.
- Se não for possível automatizar o comportamento, documente no próprio teste ou na entrega por que, registre um procedimento manual repetível e indique claramente que não há proteção automatizada.
- Não apague nem enfraqueça uma regressão para fazer a suíte passar. Se o requisito mudar, atualize a expectativa com justificativa ligada ao pedido aprovado.

O caso de retomada segura da IA é coberto por `scripts/test-scope-review-resume.mjs`; mantenha esse EVAL ao alterar pausa, revisão ou retomada.

## EVAL real da Clara com Ollama

- Rode o EVAL real em processo separado de `npm test`, sem herdar o preload `test-network-isolation.mjs`. Preserve o isolamento da suíte comum. Em Docker, use o comando do [card do provedor](map/objects/runtime/llm-provider.md) com banco em memória, dados descartáveis e código atual.
- Antes de avaliar atendimento, confirme que o modelo solicitado está disponível. Conte tentativas e respostas com texto separadamente. Bloqueio de rede, modelo ausente, zero chamadas ou divergência entre esses contadores tornam a execução **inconclusiva**. Corrija o ambiente e repita antes de atribuir falhas à Clara ou divulgar porcentagens.
- Mantenha `scripts/test-clara-eval-isolation.mjs` na suíte comum. Ao alterar o EVAL ou seu modo de execução, verifique o bloqueio e a execução real. Informe resultados de atendimento, segurança e regressão separadamente. Aprovação nesses cenários não comprova criação de pedido operacional em produção.

## Qualificação local antes de publicar PR da Clara

Antes de abrir ou atualizar uma PR com mudanças de atendimento comercial, execute `npm run test:clara:local` em checkout isolado: casos determinísticos, conversas completas com Qwen local, receptor normal com transporte em memória, regressões adjacentes e mídia com OCR por/eng. Corrija e repita localmente; qualquer FAIL, BLOCKED ou NOT_RUN relevante impede afirmar homologação. O comando guarda logs e hashes dos arquivos, não substitui o Proof Gate autorizado por commit nem a CI integral. Nunca use a 4180 para preparar fixtures.
## Persistência e entrega

Não declare uma correção concluída sem evidência do EVAL correspondente. Em alterações visuais, valide o fluxo renderizado na tela. Preserve dados e mudanças locais sem relação com a tarefa. Na entrega, informe o EVAL executado, resultado, card ICM consultado e limitações materiais.
