import { readFileSync } from 'node:fs';

const measuredWeights = JSON.parse(readFileSync(new URL('./test-shard-weights.json', import.meta.url), 'utf8'));
const unknownWeight = 7000;

export function selectTestFiles(all, args, weights = measuredWeights) {
  const list = args.includes('--list');
  const balanced = args.includes('--balanced');
  const shard = args.filter(arg => arg !== '--list' && arg !== '--balanced');
  if (args.filter(arg => arg === '--list').length > 1 || args.filter(arg => arg === '--balanced').length > 1 || shard.length > 1 || all.length === 0 || (balanced && !shard.length)) throw new Error('Invalid test selection');
  if (!shard.length) return { files: all, list };
  const match = /^--shard=([1-9]\d*)\/([1-9]\d*)$/.exec(shard[0]);
  if (!match) throw new Error('Expected --shard=N/TOTAL');
  const index = Number(match[1]), total = Number(match[2]);
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(total) || index > total || total > all.length) throw new Error('Invalid shard range');
  if (!balanced) return { files: all.filter((_, position) => position % total === index - 1), list };
  const candidates = all.map((name, position) => {
    const weight = Object.hasOwn(weights, name) ? weights[name] : unknownWeight;
    if (!Number.isSafeInteger(weight) || weight < 1) throw new Error('Invalid test weight');
    return { position, weight };
  }).sort((a, b) => b.weight - a.weight || a.position - b.position);
  const loads = Array(total).fill(0);
  const selected = new Set();
  for (const { position, weight } of candidates) {
    const destination = loads.indexOf(Math.min(...loads));
    loads[destination] += weight;
    if (destination === index - 1) selected.add(position);
  }
  return { files: all.filter((_, position) => selected.has(position)), list };
}
