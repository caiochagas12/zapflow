export function decodeSpecification(value) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, 4000);
}

export function withSpecification(raw, specification) {
  let data = {};
  try { data = JSON.parse(raw || '{}'); } catch {}
  if (!data || typeof data !== 'object' || Array.isArray(data)) data = { composition: data };
  return JSON.stringify({ ...data, specification });
}
