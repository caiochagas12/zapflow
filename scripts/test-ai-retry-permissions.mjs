import assert from 'node:assert/strict';
import { permissaoDaRota } from '../server/permissoes.mjs';

assert.deepEqual(permissaoDaRota('POST', '/api/contacts/test/ai-retry'), { modulo: 'conversas', acao: 'criar', especial: null });
console.log('OK permissão da rota ai-retry e isolamento delegado ao porteiro de conversas');
