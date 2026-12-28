export type Pessoa = { id: string; nome: string; online: boolean };

export function minutosDesde(iso: string | null | undefined) {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / 60_000)) : null;
}
export function tempoDeEspera(min: number | null) {
  if (min === null) return '';
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`;
  return `${Math.floor(h / 24)}d`;
}
