# Correções pendentes

- [x] **Clara repete a pergunta sobre pagamento ao ouvir “aceita cartão?”** — 24/12/2026, conversa simulada EVAL Camila Souza · pedido educado, 16h39.
  - Após receber a arte, Clara pergunta qual forma de pagamento o cliente prefere. O cliente pergunta “aceita cartão?” e Clara repete a pergunta sem responder.
  - Esperado: “Sim, aceitamos cartão de crédito e débito.” A consulta não confirma a escolha do cartão.
  - EVAL permanente: [test-clara-payment-question.mjs](scripts/test-clara-payment-question.mjs) reproduz a sequência com OCR de arte sintética, sem provedor real; consulta isolada com/sem pontuação, regras afirmativas/negativas/ausentes/conflitantes, preço PIX e escolha explícita. O estado do pedido e as tabelas operacionais são preservados. RED na foundation 1372f47, GREEN na correção local; publicação e deploy dependem de aprovação.
