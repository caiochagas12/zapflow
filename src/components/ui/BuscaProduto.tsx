import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';

export type ProdutoBusca = { id: string; name: string; price: number };

const normalize = (value: string) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function BuscaProduto({ produtos, value, onChange, ariaLabel }: {
  produtos: ProdutoBusca[];
  value: string;
  onChange: (produto: ProdutoBusca | null) => void;
  ariaLabel: string;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const options = useRef<HTMLUListElement>(null);
  const selected = useMemo(() => produtos.find((produto) => produto.id === value) || null, [produtos, value]);
  const matches = useMemo(() => {
    const q = normalize(query.trim());
    if (!q) return [];
    const terms = q.split(/\s+/);
    return produtos.filter((produto) => terms.every((term) => normalize(produto.name).includes(term))).slice(0, 30);
  }, [produtos, query]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    if (!open) return;
    const onOutside = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);
  useEffect(() => {
    options.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const select = (produto: ProdutoBusca) => {
    onChange(produto);
    setQuery('');
    setOpen(false);
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && matches.length) {
      event.preventDefault();
      setOpen(true);
      setActive((index) => Math.min(index + 1, matches.length - 1));
    } else if (event.key === 'ArrowUp' && matches.length) {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter' && open && matches.length) {
      event.preventDefault();
      select(matches[active]);
    } else if (event.key === 'Escape') {
      setOpen(false);
      setQuery('');
    }
  };

  return <div className={`busca-cli busca-produto ${open ? 'is-aberto' : ''}`} ref={root}>
    <Search size={15} className="busca-cli-lupa" aria-hidden />
    <input
      className="input busca-cli-campo"
      role="combobox"
      aria-label={ariaLabel}
      aria-expanded={open && matches.length > 0}
      aria-controls={`${id}-list`}
      aria-autocomplete="list"
      aria-activedescendant={open && matches.length ? `${id}-${active}` : undefined}
      placeholder={selected?.name || 'Digite para buscar um produto'}
      value={open ? query : ''}
      autoComplete="off"
      onFocus={() => setOpen(true)}
      onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
      onKeyDown={onKeyDown}
    />
    {open && query.trim() && <ul className="busca-cli-lista" role="listbox" id={`${id}-list`} ref={options}>
      {matches.map((produto, index) => <li
        key={produto.id}
        id={`${id}-${index}`}
        data-index={index}
        role="option"
        aria-selected={produto.id === value}
        className={`${index === active ? 'is-ativo' : ''} ${produto.id === value ? 'is-escolhido' : ''}`}
        onMouseDown={(event) => { event.preventDefault(); select(produto); }}
        onMouseEnter={() => setActive(index)}
      >
        <strong>{produto.name}</strong>
        <small>{produto.price.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</small>
      </li>)}
      {!matches.length && <li className="busca-cli-nada">Nenhum produto encontrado para “{query.trim()}”.</li>}
    </ul>}
  </div>;
}
