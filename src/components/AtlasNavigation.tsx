import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

type Item<T extends string> = { id: T; label: string; count?: number };
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function useAtlasPill(active: string | null, layoutKey: string) {
  const nav = useRef<HTMLElement>(null);
  const overlay = useRef<HTMLSpanElement>(null);
  const previous = useRef<{ left: number; top: number } | null>(null);
  const place = (animate: boolean) => {
    const box = nav.current, pill = overlay.current;
    if (!box || !pill) return;
    const button = active===null ? null : Array.from(box.querySelectorAll<HTMLButtonElement>('[data-atlas-tab]')).find(el=>el.dataset.atlasTab===active);
    if (!button) {pill.style.opacity='0';previous.current=null;return;}
    const next = { left: button.offsetLeft, right: box.clientWidth - button.offsetLeft - button.offsetWidth, top: button.offsetTop, bottom: box.clientHeight - button.offsetTop - button.offsetHeight };
    const prev = previous.current;
    const moving = animate && !reduced() && prev !== null && prev.top === next.top;
    const right = prev !== null && next.left > prev.left;
    pill.style.transitionDuration = moving ? (right ? '550ms, 360ms, 0ms, 0ms' : '360ms, 550ms, 0ms, 0ms') : '0ms';
    pill.style.transitionTimingFunction = right ? 'cubic-bezier(.65,0,.35,1), cubic-bezier(.22,1,.36,1), linear, linear' : 'cubic-bezier(.22,1,.36,1), cubic-bezier(.65,0,.35,1), linear, linear';
    for (const [edge, value] of Object.entries(next)) pill.style.setProperty(`--atlas-pill-${edge}`, `${value}px`);
    pill.style.opacity = '1';
    previous.current = next;
  };
  const placeRef = useRef(place);
  placeRef.current = place;
  useLayoutEffect(() => { place(true); }, [active, layoutKey]);
  useEffect(() => {
    const box = nav.current;
    if (!box) return;
    const observer = new ResizeObserver(() => placeRef.current(false));
    observer.observe(box);
    box.querySelectorAll('button').forEach(button => observer.observe(button));
    return () => observer.disconnect();
  }, [layoutKey]);
  return {nav,overlay};
}

export function AtlasNavigation<T extends string>({ items, current, highlightMore = true, expanded, onNavigate, onMore }: {
  items: Item<T>[]; current: T; highlightMore?: boolean; expanded: boolean; onNavigate: (id: T) => void; onMore: () => void;
}) {
  const sequence = useRef(0);
  const animations = useRef<Animation[]>([]);
  const [target, setTarget] = useState<T | null>(null);
  const active = target ?? current;
  const {nav,overlay}=useAtlasPill(items.some(i=>i.id===active)?active:highlightMore?'more':null,items.map(i=>`${i.id}:${i.count??''}`).join('|'));
  useEffect(() => {
    setTarget(null);
    return () => { sequence.current++; animations.current.forEach(a => a.cancel()); animations.current = []; };
  }, [current]);
  const navigate = async (id: T) => {
    if (id === current && !target) return;
    const run = ++sequence.current;
    animations.current.forEach(a => a.cancel());
    animations.current = [];
    setTarget(id);
    if (!reduced()) {
      const nodes = nav.current?.closest('.atlas-shell')?.querySelectorAll<HTMLElement>('.atlas-painel > .atlas-toolbar, .atlas-painel > .atlas-kpis, .atlas-painel > .atlas-grid, .atlas-orders, .atlas-catalog, .atlas-customers, .atlas-inbox, .atlas-finance, .atlas-connections');
      animations.current = Array.from(nodes ?? []).map(el => el.animate([{opacity:1, transform:'translateY(0)'},{opacity:0, transform:'translateY(-8px)'}], {duration:200,easing:'ease',fill:'forwards'}));
      await Promise.all(animations.current.map(a => a.finished.catch(() => {})));
    }
    if (run !== sequence.current) return;
    onNavigate(id);
    if (id === current) { animations.current.forEach(a => a.cancel()); setTarget(null); }
  };
  const contents = (item: Item<T>) => <>{item.label}{item.count != null && <small>{item.count}</small>}</>;
  return <nav ref={nav} className="atlas-tabs" aria-label="Navegação do painel">
    {items.map(item => <button key={item.id} type="button" data-atlas-tab={item.id} aria-current={item.id===current?'page':undefined} onClick={()=>void navigate(item.id)}>{contents(item)}</button>)}
    <button id="atlas-mais" data-atlas-tab="more" type="button" aria-expanded={expanded} aria-current={highlightMore&&!items.some(i=>i.id===current)?'true':undefined} aria-controls="atlas-menu" onClick={onMore}>Mais <ChevronDown size={14} aria-hidden/></button>
    <span ref={overlay} className="atlas-tab-overlay" aria-hidden="true">{items.map(item=><span key={item.id} className="atlas-tab-copy">{contents(item)}</span>)}<span className="atlas-tab-copy">Mais <ChevronDown size={14} aria-hidden/></span></span>
  </nav>;
}

export function AtlasOrderSegments({ items, selected, onSelect, label = "Prazo e logística do pedido", tabs = false }: {
  items: Item<string>[]; selected: string | null; onSelect: (id: string) => void; label?:string; tabs?:boolean;
}) {
  const { nav, overlay } = useAtlasPill(selected,items.map(item=>`${item.id}:${item.count??''}`).join('|'));
  const contents=(item:Item<string>)=><>{item.label}{item.count!=null && <small>{item.count}</small>}</>;
  return <div className="atlas-order-status-scroll"><div ref={nav as React.RefObject<HTMLDivElement>} className="atlas-order-status" role={tabs?"tablist":"group"} aria-label={label}>
    {items.map(item=><button key={item.id} type="button" data-atlas-tab={item.id} role={tabs?"tab":undefined} aria-selected={tabs?selected===item.id:undefined} aria-pressed={tabs?undefined:selected===item.id} onClick={()=>onSelect(item.id)}>{contents(item)}</button>)}
    <span ref={overlay} className="atlas-tab-overlay atlas-order-overlay" aria-hidden="true">{items.map(item=><span key={item.id} className="atlas-order-tab-copy">{contents(item)}</span>)}</span>
  </div></div>;
}

export function AtlasRiseTitle({ text }: { text: string }) {
  let i = 0;
  return <h1 aria-label={text} className="atlas-rise-title">{text.split(' ').map((word, wi)=><React.Fragment key={`${word}-${wi}`}><span className="atlas-rise-word">{Array.from(word).map((letter, li)=><span key={li} className="atlas-rise-letter" aria-hidden="true" style={{animationDelay:`${i++*20}ms`}}>{letter}</span>)}</span>{wi<text.split(' ').length-1?' ':null}</React.Fragment>)}</h1>;
}
