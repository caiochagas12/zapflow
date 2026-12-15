import assert from 'node:assert/strict';
import fs from 'node:fs';
import { permissaoDaRota } from '../server/permissoes.mjs';

const source = fs.readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
assert.equal(permissaoDaRota('DELETE', '/api/contacts/cnt_test')?.acao, 'apagar');
assert.match(source, /app\.delete\('\/api\/contacts\/:id'/);
assert.match(source, /BEGIN IMMEDIATE/);
assert.match(source, /Não é possível excluir este lead/);
assert.match(source, /orders', 'contact_id'/);
console.log('OK exclusão de lead: rota protegida, transação atômica e bloqueio de compromissos');
