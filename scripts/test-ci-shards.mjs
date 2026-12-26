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
