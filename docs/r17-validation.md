# Validação do fluxo D’ARTES

16/12/2026 · ZapFlow · revisão `8fbaddf` · servidores locais com banco em memória

O pedido de duas canecas e duas camisetas foi criado, produzido e entregue pela interface. O recebimento parcial de R$ 25,00 permaneceu registrado e o saldo de R$ 135,00 continuou em aberto após a entrega do pedido de R$ 160,00.

| Rodada | Resultado observado |
|---|---|
| R12 · Progresso | O operador registrou duas canecas concluídas e uma camiseta parcial. Após recarregar, a tela exibiu zero e uma unidade pendente, respectivamente. A entrega foi recusada até a baixa restante. |
| R13 · Arte | A camiseta avançou em criação e aprovação. A entrada em produção e a entrega antecipada foram recusadas enquanto faltava a arte obrigatória. Na segunda linha, Ana e Bia receberam versões próprias. A aprovação de Ana não substituiu a revisão de Bia. Após aprovação, uma nova versão de Bia voltou a bloquear a baixa até nova aprovação. |
| R14 · Financeiro | A primeira tentativa de avanço sem o sinal foi recusada. A gestão registrou o motivo da exceção e lançou R$ 15,00 em custo direto. O histórico permaneceu disponível depois da entrega. O perfil de produção abriu o pedido e viu a ficha e o checklist. A seção financeira permaneceu oculta e a rota de consulta retornou 403. O teste R04 confirmou o cálculo da margem com custos conhecidos. |
| R15 · Bancada e pedidos | A consulta encontrou o pedido pelo segundo item. O teste de API com 102 pedidos combinou prazo, prioridade, responsável e saldo. No navegador, a segunda página mostrou os 50 registros esperados e o calendário exibiu as 102 entregas. Os indicadores da Bancada abriram as listas autorizadas. |
| R16 · Folha A4 | Depois de salvar manualmente, a matriz confirmou o título visível, a aba A4 selecionada e a área editável acessível. O teste R11 baixou o PDF com os itens negociados. |
| R17 · Produção e documentos | O operador criou um modelo vinculado à caneca, marcou e desmarcou o checklist e verificou a persistência. Registrou falta de material, confirmou o bloqueio, resolveu-o e justificou um salto autorizado. A OS interna exibiu as personalizações e a nota interna. O orçamento e a OS do cliente omitiram a nota e os custos. |

## Verificações

| Verificação | Resultado |
|---|---|
| `npm test` | 131 de 131 arquivos aprovados. |
| `npm run typecheck` e `npm run build` | Aprovados. O Vite manteve avisos sobre tamanho de chunks e módulos importados de forma estática e dinâmica. |
| Playwright R07.2a e R07.2c | R07.2a confirmou instalação, download e viewport móvel. R07.2c aprovou E01 a E14. |
| Playwright R08, R10 e R11 | Aprovação de cadastro desktop e móvel, navegação pelos indicadores e download do orçamento negociado. |
| [Playwright R17](../scripts/e2e-r17-dartes.mjs) | Aprovado com gestão e produção sem acesso financeiro. |
| [System Map](../map/AGENTS.md) | 29 arquivos, 203 links e entradas verificados, zero quebrados. |

O ensaio usou produtos, pessoas, preços e pagamentos sintéticos. A identidade visual impressa, o catálogo, a impressora e os perfis da equipe D’ARTES ficam para homologação operacional.

As primeiras execuções isolaram o SQLite em memória, mas ainda usaram o diretório padrão para os arquivos. A conferência de SHA-256 identificou 33 cópias do PNG de teste em 11 diretórios sob `data/media/orders` na janela das execuções. Os arquivos existentes foram preservados. O helper passou a criar e limpar um diretório temporário próprio. Para usar outro diretório, o chamador precisa passar `ZAPFLOW_DATA_DIR` explicitamente nas opções do helper. A contagem permaneceu em 33 cópias após os seis retestes de navegador isolados. [Helper do servidor de teste](../scripts/lib/servidor-de-teste.mjs)
