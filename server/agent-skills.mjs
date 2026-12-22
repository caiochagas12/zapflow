// Curated skill instructions imported from Central and grounded in ZapFlow features.
import { safeFetch } from './net-guard.mjs';
export const AGENT_SKILL_INSTRUCTIONS = {};

export function parseGitHubSkillUrl(input) {
  let url;
  try { url = new URL(String(input || '').trim()); } catch { throw new Error('Informe um link válido do GitHub.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw new Error('Use um link HTTPS válido do GitHub (github.com ou raw.githubusercontent.com).');
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.some((part) => part === '..' || part === '.')) {
    throw new Error('Link do GitHub inválido.');
  }

  if (url.hostname === 'raw.githubusercontent.com') {
    if (parts.length < 4 || !parts.at(-1)?.toLowerCase().endsWith('.md')) {
      throw new Error('O link raw precisa apontar para um arquivo Markdown (.md), como SKILL.md.');
    }
    const [owner, repo, branch, ...fileParts] = parts;
    const filePath = fileParts.join('/');
    return {
      sourceUrl: `https://github.com/${owner}/${repo}/blob/${branch}/${filePath}`,
      rawUrl: url.href,
      fallbackName: fileParts.length > 1 ? fileParts[fileParts.length - 2] : fileParts[0].replace(/\.md$/i, ''),
    };
  }

  if (url.hostname !== 'github.com') {
    throw new Error('Use um link HTTPS github.com ou raw.githubusercontent.com.');
  }

  if (parts.length === 2) {
    const [owner, repo] = parts;
    const cleanRepo = repo.replace(/\.git$/i, '');
    return {
      sourceUrl: `https://github.com/${owner}/${cleanRepo}/blob/main/SKILL.md`,
      rawUrl: `https://raw.githubusercontent.com/${owner}/${cleanRepo}/main/SKILL.md`,
      fallbackName: cleanRepo,
    };
  }

  const [owner, repo, kind, branch, ...fileParts] = parts;
  if (!owner || !repo || !branch) {
    throw new Error('Link do GitHub inválido.');
  }

  if (kind === 'blob') {
    if (!fileParts.length || !fileParts.at(-1)?.toLowerCase().endsWith('.md')) {
      throw new Error('O link precisa apontar para um arquivo Markdown, como skills/minha-skill/SKILL.md.');
    }
    return {
      sourceUrl: url.href,
      rawUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${fileParts.join('/')}`,
      fallbackName: fileParts.length > 1 ? fileParts[fileParts.length - 2] : fileParts[0].replace(/\.md$/i, ''),
    };
  }

  if (kind === 'tree') {
    const targetParts = fileParts.length ? [...fileParts, 'SKILL.md'] : ['SKILL.md'];
    return {
      sourceUrl: `https://github.com/${owner}/${repo}/blob/${branch}/${targetParts.join('/')}`,
      rawUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${targetParts.join('/')}`,
      fallbackName: fileParts.at(-1) || repo,
    };
  }

  throw new Error('Use um link de arquivo (/blob/.../SKILL.md), pasta (/tree/...) ou raw.githubusercontent.com.');
}

export async function fetchGitHubSkill(input) {
  const { sourceUrl, rawUrl, fallbackName } = parseGitHubSkillUrl(input);
  // Cada redirecionamento é conferido antes de ser seguido: só GitHub e só endereço público.
  let response;
  try {
    ({ res: response } = await safeFetch(rawUrl, {
      signal: AbortSignal.timeout(10000),
      headers: { Accept: 'text/plain' },
      allowHosts: ['raw.githubusercontent.com', 'github.com'],
      maxBytes: 64 * 1024,
    }));
  } catch (err) {
    if (/grande demais/.test(err.message)) throw new Error('O arquivo excede o limite de 64 KB.');
    if (/fora do permitido/.test(err.message)) throw new Error('Redirecionamento fora do GitHub bloqueado por segurança.');
    throw err;
  }
  if (!response.ok) throw new Error(`GitHub respondeu HTTP ${response.status} ao buscar ${rawUrl}.`);
  const markdown = await response.text();
  if (new TextEncoder().encode(markdown).byteLength > 64 * 1024) throw new Error('O arquivo excede o limite de 64 KB.');
  const frontmatter = markdown.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/);
  const header = frontmatter?.[1] || '';
  const instructions = markdown.slice(frontmatter?.[0].length || 0).trim();
  const headingMatch = instructions.match(/^#\s+(.+?)\s*$/m);
  const rawName = header.match(/^name:\s*["']?(.+?)["']?\s*$/m)?.[1]?.trim()
    || headingMatch?.[1]?.trim()
    || fallbackName
    || '';
  const firstParagraph = instructions
    .split(/\r?\n\r?\n/)
    .map((block) => block.trim())
    .find((block) => block && !block.startsWith('#') && !block.startsWith('```')) || '';
  const description = header.match(/^description:\s*["']?(.+?)["']?\s*$/m)?.[1]?.trim()
    || firstParagraph.replace(/\s+/g, ' ').slice(0, 220);
  if (!rawName || !instructions) throw new Error('O arquivo precisa conter instruções Markdown válidas.');
  const slug = rawName.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'skill';
  const id = `github-${slug}`;
  return { id, name: rawName.slice(0, 100), category: 'Importada do GitHub', description: description.slice(0, 500), instructions: instructions.slice(0, 64 * 1024), sourceUrl };
}
