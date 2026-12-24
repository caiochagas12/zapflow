import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./security_guard.py', import.meta.url));
const BLOCK = Object.freeze({ blocked: true, text: '', reason: 'Conteúdo bloqueado por segurança.' });

export async function inspectSecurity({ text = '', imageDataUrl = '', direction = 'input' } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = '';
    let timer;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };
    const executable = process.env.ZAPFLOW_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
    let child;
    try {
      child = spawn(executable, [SCRIPT], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    } catch {
      finish(BLOCK);
      return;
    }
    timer = setTimeout(() => { child.kill(); finish(BLOCK); }, 10_000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; if (stdout.length > 200_000) { child.kill(); finish(BLOCK); } });
    child.on('error', () => finish(BLOCK));
    child.on('close', (code) => {
      if (code !== 0) return finish(BLOCK);
      try {
        const result = JSON.parse(stdout);
        if (typeof result.blocked !== 'boolean' || typeof result.text !== 'string' || typeof result.reason !== 'string') return finish(BLOCK);
        finish(result);
      } catch { finish(BLOCK); }
    });
    try { child.stdin.end(JSON.stringify({ text, imageDataUrl, direction })); }
    catch { child.kill(); finish(BLOCK); }
  });
}
