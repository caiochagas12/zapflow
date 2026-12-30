import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { selectTestFiles } from './lib/test-shards.mjs';

const excluded = new Set(['test-consult-2.1.mjs', 'test-consult-3.0.mjs']);
const all = readdirSync(fileURLToPath(new URL('.', import.meta.url))).filter(f => /^test-.+\.mjs$/.test(f) && !excluded.has(f)).sort();
assert.ok(all.length > 0);
assert.deepEqual(selectTestFiles(all, []).files, all);
assert.deepEqual(selectTestFiles(all, ['--list']).files, all);
for (const total of [1, 2, 4, 6]) {
  const slices = Array.from({ length: total }, (_, i) => selectTestFiles(all, ['--shard=' + (i + 1) + '/' + total]).files);
  assert.ok(slices.every(slice => slice.length > 0));
  assert.equal(new Set(slices.flat()).size, all.length);
  assert.deepEqual(slices.flat().sort(), all);
  assert.ok(Math.max(...slices.map(x => x.length)) - Math.min(...slices.map(x => x.length)) <= 1);
}
for (const invalid of [['--shard=0/4'],['--shard=5/4'],['--shard=1/0'],['--shard=1/2000'],['--shard=bad'],['--shard=1/4','--shard=2/4'],['--unknown'],['--list','--list']]) {
  assert.throws(() => selectTestFiles(all, invalid));
}
console.log('CI shards: exact partition, unchanged default and fail-closed arguments.');

const balancedArgs = (i, total) => ['--balanced', '--shard=' + (i + 1) + '/' + total, '--list'];
for (const total of [1, 2, 4, 6, 8]) {
  const slices = Array.from({ length: total }, (_, i) => selectTestFiles(all, balancedArgs(i, total)).files);
  assert.ok(slices.every(slice => slice.length > 0));
  assert.deepEqual(slices.flat().sort(), all);
  assert.equal(new Set(slices.flat()).size, all.length);
  assert.deepEqual(slices, Array.from({ length: total }, (_, i) => selectTestFiles(all, balancedArgs(i, total)).files));
  assert.ok(slices.every(slice => slice.every((name, j) => !j || slice[j - 1] < name)));
}
const synthetic = ['a','b','c','d','e','f','g','h'];
const weights = { a:10, b:1, c:1, d:1, e:10, f:1, g:1, h:1 };
const peak = slices => Math.max(...slices.map(slice => slice.reduce((n, f) => n + weights[f], 0)));
const ordinary = Array.from({length:4}, (_, i) => selectTestFiles(synthetic, ['--shard=' + (i + 1) + '/4']).files);
const balanced = Array.from({length:4}, (_, i) => selectTestFiles(synthetic, balancedArgs(i,4), weights).files);
assert.equal(peak(ordinary), 20);
assert.equal(peak(balanced), 10);
assert.deepEqual(balanced.flat().sort(), synthetic);
const expanded = [...synthetic, 'new-test'];
const unseen = Array.from({length:4}, (_, i) => selectTestFiles(expanded, balancedArgs(i,4), weights).files);
assert.deepEqual(unseen.flat().sort(), expanded);
assert.deepEqual(unseen, Array.from({length:4}, (_, i) => selectTestFiles(expanded, balancedArgs(i,4), weights).files));
for (const invalid of [['--balanced'], ['--balanced','--balanced','--shard=1/4'], ['--balanced','--shard=5/4']]) {
  assert.throws(() => selectTestFiles(all, invalid));
}
console.log('CI weighted shards: exact coverage, deterministic ties and unseen tests, peak 20 -> 10.');
