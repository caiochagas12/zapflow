import assert from 'node:assert/strict';
import { fold } from '../server/fold.mjs';
import { fold as publicFold } from '../server/consult-utterances.mjs';
import { carregarTs } from './lib/carregar-ts.mjs';

assert.equal(publicFold, fold);
for (const [input, expected] of [
  [null, ''], [undefined, ''], [false, ''], [0, ''], [42, '42'],
  ['  A\u00c7\u00c3O  \u00c9!  ', '  acao  e!  '],
  ['Cafe\u0301', 'cafe'], ['\u00c9\u00e9-\u00d6\u00f1', 'ee-on'],
  ['Nome\t\n Exato', 'nome\t\n exato'],
]) assert.equal(fold(input), expected);

const { brl } = await carregarTs('src/lib/brl-compacto.ts');
for (const [input, expected] of [
  [0, 'R$\u00a00'], [9999, 'R$\u00a09.999'],
  [9999.6, 'R$\u00a010.000'], [10000, 'R$ 10 mil'],
  [999999, 'R$ 1.000 mil'], [1000000, 'R$ 1 mi'],
  [1250000, 'R$ 1,3 mi'], [-10000, '-R$\u00a010.000'],
]) assert.equal(brl(input), expected);
console.log('PASS: fold compatibility and compact BRL boundaries.');
