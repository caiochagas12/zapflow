import { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { CABECALHO_UNIDADE, unidadeDaAba } from '../lib/unidade-da-aba';

export type CatalogPhotoDraft = File | null | undefined;
const supported = ['image/jpeg', 'image/png', 'image/webp'];

export function readCatalogPhotoFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Não foi possível ler a foto.'));
    reader.onerror = () => reject(new Error('Não foi possível ler a foto.'));
    reader.readAsDataURL(file);
  });
}

export function CatalogPhotoImage({ localUrl = '', externalUrl = '', alt, draft }: {
  localUrl?: string;
  externalUrl?: string;
  alt: string;
  draft?: CatalogPhotoDraft;
}) {
  const unit = unidadeDaAba();
  const file = draft instanceof File ? draft : null;
  const local = draft === null ? '' : localUrl;
  const anchor = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const canFetch = !!unit && /^\/api\/catalog\/v3\/products\/[^/?]+\/photo\?v=[a-f0-9]{64}$/.test(local);
  const [resolved, setResolved] = useState<{ file: File | null; local: string; unit: string; src: string } | null>(null);
  const [broken, setBroken] = useState('');
  useEffect(() => {
    if (visible || file || !canFetch) return;
    if (!anchor.current || typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: '160px' });
    observer.observe(anchor.current);
    return () => observer.disconnect();
  }, [visible, file, canFetch]);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let objectUrl = '';
    const show = (blob: Blob) => {
      if (!active) return;
      objectUrl = URL.createObjectURL(blob);
      setResolved({ file, local, unit, src: objectUrl });
    };
    if (file) show(file);
    else if (canFetch && visible) {
      fetch(local, {
        headers: { [CABECALHO_UNIDADE]: unit },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      }).then(r => r.ok && r.headers.get('content-type')?.split(';')[0] === 'image/webp' ? r.blob() : null)
        .then(blob => { if (blob) show(blob); else if (active) setResolved({ file, local, unit, src: '' }); })
        .catch(() => { if (active) setResolved({ file, local, unit, src: '' }); });
    }
    return () => {
      active = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file, local, unit, canFetch, visible]);

  const matching = resolved && resolved.file === file && resolved.local === local && resolved.unit === unit ? resolved : null;
  const own = matching?.src || '';
  const showFallback = !file && (!canFetch || !!matching);
  const src = own && own !== broken ? own : showFallback && externalUrl !== broken ? externalUrl : '';
  return <>
    {canFetch && !visible && !file && <span ref={anchor} aria-hidden style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}/>}
    {src && <img src={src} alt={alt} loading="lazy" onError={() => setBroken(src)}/>}
  </>;
}

export function CatalogPhotoField({ localUrl, externalUrl, draft, onChange, error, onError, disabled }: {
  localUrl: string;
  externalUrl: string;
  draft: CatalogPhotoDraft;
  onChange: (value: CatalogPhotoDraft) => void;
  error: string;
  onError: (message: string) => void;
  disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const fileLabel = draft instanceof File ? draft.name : draft === null ? 'Foto local será removida' : localUrl ? 'Foto local salva' : 'Nenhum arquivo selecionado';
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <strong>Foto do produto</strong>
      <div className="atlas-catalog-photo" style={{ maxWidth: 220, aspectRatio: 1.5 }}>
        <div className="atlas-catalog-photo-fallback" aria-hidden><ImageIcon size={30} strokeWidth={1.3}/><span>Sem foto</span></div>
        <CatalogPhotoImage localUrl={localUrl} externalUrl={externalUrl} draft={draft} alt="Prévia da foto do produto"/>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <button type="button" className="btn" disabled={disabled} onClick={() => input.current?.click()}>
          <ImageIcon size={14}/> {draft instanceof File || localUrl ? 'Trocar foto' : 'Selecionar foto'}
        </button>
        <input ref={input} type="file" aria-label="Selecionar foto do produto" hidden style={{ display: 'none' }} accept="image/jpeg,image/png,image/webp" disabled={disabled} onChange={e => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (!file) return;
          if (!supported.includes(file.type)) return onError('Selecione uma imagem JPEG, PNG ou WebP.');
          if (file.size > 5 * 1024 * 1024 || file.size === 0) return onError('A foto deve ter até 5 MiB e não pode estar vazia.');
          onError('');
          onChange(file);
        }}/>
        <span title={fileLabel} style={{ minWidth: 0, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12 }}>{fileLabel}</span>
      </div>
      <span style={{ color: 'var(--atlas-faint)', fontSize: 12 }}>JPEG, PNG ou WebP. Até 5 MiB. A foto local tem prioridade sobre a URL da imagem.</span>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {draft !== null && (localUrl || draft instanceof File) && <button type="button" className="btn btn-quieto" disabled={disabled} onClick={() => {
          onError('');
          onChange(localUrl ? null : undefined);
        }}>Remover foto local</button>}
        {draft !== undefined && <button type="button" className="btn btn-quieto" disabled={disabled} onClick={() => {
          onError('');
          onChange(undefined);
        }}>Desfazer alteração da foto</button>}
      </div>
      {error && <div role="alert">{error}</div>}
    </div>
  );
}
