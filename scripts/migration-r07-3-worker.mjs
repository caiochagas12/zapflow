import path from 'node:path';

const appRoot = process.env.ZAPFLOW_APP_ROOT || process.cwd();
await import(path.join(appRoot, 'server/order-lines.mjs'));

console.log('migration-ready');
setInterval(() => {}, 1000);
