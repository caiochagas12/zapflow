# Validação isolada de release — 15/12/2026

Base 53bff5b com as alterações deste commit. Docker local, imagem zapflow:r073a com server e dist da árvore para os testes de interface. Nenhum dado operacional.

## M10

Em volume descartável novo com zapflow:r073c-legacy-bbbe7e2, execute dentro de /app o script scripts/m10-reconciliation.mjs com --seed-disposable. Pare o legado antes de iniciar a versão nova no mesmo volume. Execute scripts/m10-manifest.mjs na versão nova. Compare o JSON antes e depois de reiniciar e em cópia fria. Nunca execute os dois servidores no mesmo volume simultaneamente.

- Ensaio novo com 3 pedidos, 3 linhas, zero inconsistências. Os 3 lançamentos existentes permaneceram e surgiu apenas o recebível pendente de 10.000 centavos. Parcial de 7.000 sobre 20.000, um pagamento, dois movimentos, saldo 12 e reserva 2.
- Volume anterior zapflow-m10-reconcile com manifesto estável após reinício e restauração em zapflow-r53-mcopy. Total de pedidos 129.400 centavos. Integridade ok e zero violações de FK.

## Recuperação

Com escrita suspensa e servidor parado, copie o volume inteiro, incluindo bancos, arquivos auxiliares e media/orders. Restaure em volume vazio isolado. O backup lógico de unidade sozinho não contém os arquivos. Se a instalação usava ZAPFLOW_DATA_DIR personalizado ou outro diretório de trabalho, confira também o antigo data/media/orders relativo ao diretório de execução. Preserve os originais e reconcilie pelos hashes antes de liberar.

Execute node scripts/validate-r073c-db.mjs /app/data/crm.sqlite na cópia e passe em EXPECTED_MANIFEST os campos de referência em JSON. Exija saída zero e confira as quantidades com a origem. O hash do arquivo SQLite isolado não inclui o WAL. Em divergência, interrompa a liberação e mantenha a versão anterior com o volume original intacto.

- Cópia fria zapflow-rfinal-53 para zapflow-r53-acopy com 4 pedidos, 6 linhas, 2 anexos conferidos por tamanho e SHA-256, zero inconsistências e zero violações de FK. Pedido E2E ord_27f52d8ae08d. R05 verificou ausência (404), corrupção de mesmo tamanho (409) e download idêntico após reposição.
- npm run migration:r07.3 em tmpfs isolado com SIGKILL após WAL de 1.306.624 bytes. Dos 10.000 pedidos, 9.998 geraram linhas e os 2 inválidos previstos foram registrados. Reinício e remigração do backup convergiram. Total válido 54.344.157 centavos. SHA-256 dos 2.500 snapshots preservado em be0d7078ded090dd84f62bcc05d7a113207659a914b88890e0bf1d8e63eb58fa.

## Verificações finais

npm test passou em 126/126 arquivos habilitados. O executor exclui test-consult-2.1 e test-consult-3.0 por dependerem de dados locais. npm run typecheck e npm run build passaram com aviso de chunks grandes no Vite. E2E R07.2a passou em 4208 (login, PDF e viewport móvel) e R07.2c em 4207 (E01–E14).
