// Roda cada scripts/test-*.mjs num processo próprio, com o banco em memória.
// Uso: npm test
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { selectTestFiles } from './lib/test-shards.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
// Têm casos que dependem de dados de uma base local (o contato "Fernanda"); a base em memória não tem.
const SKIP = new Set(['test-consult-2.1.mjs', 'test-consult-3.0.mjs']);
const all = readdirSync(dir).filter((f) => /^test-.+\.mjs$/.test(f) && !SKIP.has(f)).sort();
const { files, list } = selectTestFiles(all, process.argv.slice(2));
if (list) { console.log(JSON.stringify(files)); process.exit(0); }
// Evita herdar credenciais, proxies e opções do Node no processo de teste e nos servidores filhos.
const inherited = [
  'PATH', 'PATHEXT', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP',
  'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'COMSPEC', 'CI', 'TZ',
];
const env = Object.fromEntries(inherited.filter(key => process.env[key] !== undefined)
  .map(key => [key, process.env[key]]));
Object.assign(env, {
  NODE_ENV: 'test',
  ZAPFLOW_TEST_MEMORY: '1',
  NODE_OPTIONS: `--import=${new URL('./lib/test-network-isolation.mjs', import.meta.url).href}`,
});
if (process.platform === 'win32' && env.USERPROFILE) {
  const pythonBin = path.join(env.USERPROFILE, 'AppData', 'Local', 'Python', 'bin');
  if (existsSync(path.join(pythonBin, 'python3.exe'))) {
    env.PATH = `${pythonBin}${path.delimiter}${env.PATH || ''}`;
  }
}

// Mesmo em memória, o servidor grava chaves e mídia em data/ relativo aos módulos.
// A cópia fica sob a raiz para resolver node_modules sem copiar dependências ou dados.
const root = path.dirname(dir);
const work = mkdtempSync(path.join(root, '.zapflow-test-'));
const failed = [];
try {
  const entries = ['package.json', 'scripts', 'server', 'src', 'public', 'index.html'];
  // O teste da política de segurança do painel requisita a página compilada em /.
  if (existsSync(path.join(root, 'dist'))) entries.push('dist');
  for (const entry of entries) {
    cpSync(path.join(root, entry), path.join(work, entry), { recursive: true });
  }
  for (const f of files) {
    console.log(`\n▶ ${f}`);
    const result = spawnSync(process.execPath, [path.join(work, 'scripts', f)], {
      cwd: work, env, stdio: 'inherit',
    });
    if (result.error) console.error(result.error);
    if (result.status !== 0) failed.push(f);
  }
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 3 });
}

console.log(`\n${files.length - failed.length}/${files.length} arquivos de teste passaram.`);
if (failed.length) {
  console.log(`Falharam: ${failed.join(', ')}`);
  process.exit(1);
}
