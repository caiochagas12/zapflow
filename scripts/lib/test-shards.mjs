export function selectTestFiles(all, args) {
  const list = args.includes('--list');
  const shard = args.filter(arg => arg !== '--list');
  if (args.filter(arg => arg === '--list').length > 1 || shard.length > 1 || all.length === 0) throw new Error('Invalid test selection');
  if (!shard.length) return { files: all, list };
  const match = /^--shard=([1-9]\d*)\/([1-9]\d*)$/.exec(shard[0]);
  if (!match) throw new Error('Expected --shard=N/TOTAL');
  const index = Number(match[1]), total = Number(match[2]);
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(total) || index > total || total > all.length) throw new Error('Invalid shard range');
  return { files: all.filter((_, position) => position % total === index - 1), list };
}
