import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BuscaCliente } from './ui/BuscaCliente';
import { BuscaProduto } from './ui/BuscaProduto';
import { Button } from './ui/button';
import { BorderBeam } from './ui/border-beam';
import type { BootstrapData, OrderItem } from '../types';

type Line = { id: string; productId: string; name: string; quantity: string; price: string; specification: string; personalization: boolean; artwork: boolean };
const blankLine = (): Line => ({ id: crypto.randomUUID(), productId: '', name: '', quantity: '1', price: '', specification: '', personalization: false, artwork: false });
const cents = (value: string) => Math.round(Number(value || 0) * 100);
const money = (value: number) => (value / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function NewOrderForm({ data, initialContactId = '', initialCustomerName = '', initialProductId = '', initialQuantity = '1', initialNotes = '', duplicateDraft, onSaved, onCancel }: { data: BootstrapData; initialContactId?: string; initialCustomerName?: string; initialProductId?: string; initialQuantity?: string; initialNotes?: string; duplicateDraft?: OrderItem|null; onSaved: (id: string) => Promise<void>; onCancel: () => void }) {
  const [contactId, setContactId] = useState(initialContactId);
  const [createCustomer, setCreateCustomer] = useState(false);
  const [customerName, setCustomerName] = useState(initialCustomerName);
  const [phone, setPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [origin, setOrigin] = useState('');
  const [lines, setLines] = useState<Line[]>(() => {
    if (duplicateDraft?.items?.length) return duplicateDraft.items.map(item=>{
      const product = !item.variant_id ? data.products.find(p=>p.id === item.product_id) : undefined;
      return {...blankLine(), productId:product?.id || '', name:product?.name || item.item_name, quantity:String(item.ordered_qty), price:product ? String(product.price) : ''};
    });
    return [{...blankLine(),productId:initialProductId,name:data.products.find(item=>item.id===initialProductId)?.name||'',price:String(data.products.find(item=>item.id===initialProductId)?.price??''),quantity:initialQuantity}];
  });
  const [discount, setDiscount] = useState('0');
  const [freight, setFreight] = useState('0');
  const [terms, setTerms] = useState('upfront_50');
  const [customDeposit, setCustomDeposit] = useState('0');
  const [received, setReceived] = useState('0');
  const [method, setMethod] = useState('pix');
  const [deadline, setDeadline] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [priority, setPriority] = useState('normal');
  const [responsibleId, setResponsibleId] = useState('');
  const [operators, setOperators] = useState<{ id: string; nome: string }[]>([]);
  const [notes] = useState(duplicateDraft ? '' : initialNotes);
  const [delivery, setDelivery] = useState('retirada');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [busy, setBusy] = useState(false);
  const [saveSucceeded, setSaveSucceeded] = useState(false);
  const [closingAfterSave, setClosingAfterSave] = useState(false);
  const [error, setError] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);
  const [requestId] = useState(() => crypto.randomUUID());
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => { formRef.current?.scrollIntoView({ block: 'start' }); }, []);
  useEffect(() => { fetch('/api/rede/pessoas?escopo=unidade').then((response) => response.ok ? response.json() : null).then((result) => { if (Array.isArray(result?.pessoas)) setOperators(result.pessoas.filter((person: { ativo: boolean }) => person.ativo)); }).catch(() => {}); }, []);

  const subtotal = useMemo(() => lines.reduce((sum, line) => sum + Math.round(cents(line.price) * Number(line.quantity || 0)), 0), [lines]);
  const total = subtotal - cents(discount) + cents(freight);
  const required = terms === 'upfront_100' ? total : terms === 'delivery_100' ? 0 : terms === 'custom' ? cents(customDeposit) : Math.ceil(total / 2);
  const balance = total - cents(received);
  const selected = data.contacts.find((contact) => contact.id === contactId);
  const history = contactId ? data.orders.filter((order) => order.contact_id === contactId) : [];
  const changeLine = (id: string, change: Partial<Line>) => setLines((current) => current.map((line) => line.id === id ? { ...line, ...change } : line));

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || saveSucceeded) return;
    setError('');
    if (duplicateDraft && !contactId && !createCustomer) return setError('Selecione o cliente deste novo pedido.');
    if (duplicateDraft && lines.some(line=>!line.price.trim())) return setError('Revise o preço de cada item antes de cadastrar.');
    if (!lines.length || lines.some((line) => !(Number(line.quantity) > 0) || !line.name.trim() || !Number.isFinite(Number(line.price)) || Number(line.price) < 0)) return setError('Confira produto, quantidade e preço de cada item.');
    if (!Number.isFinite(total) || total < 0 || cents(discount) < 0 || cents(discount) > subtotal || cents(freight) < 0) return setError('Confira o desconto, o frete e o total.');
    if (required < 0 || required > total || cents(received) < 0 || cents(received) > total) return setError('Confira a entrada e o valor recebido.');
    if (createCustomer && (!customerName.trim() || !phone.trim())) return setError('Informe nome e WhatsApp do novo cliente.');
    if (delivery === 'entrega' && !deliveryAddress.trim()) return setError('Informe o endereço para entrega.');
    setBusy(true);
    try {
      const response = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        client_request_id: requestId, contact_id: contactId || null, customer_name: customerName.trim() || selected?.name || 'Cliente balcão',
        new_customer: createCustomer ? { name: customerName.trim(), phone, address: customerAddress, origin } : undefined,
        customer_origin: origin, items: lines.map((line) => ({ product_id: line.productId || null, item_name: line.name.trim(), quantity: Number(line.quantity), unit_price_cents: cents(line.price), specification: line.specification, personalization_required: line.personalization, artwork_approval_required: line.artwork })),
        discount_cents: cents(discount), freight_cents: cents(freight), payment_terms: terms, custom_deposit_cents: terms === 'custom' ? cents(customDeposit) : 0,
        initial_received_cents: cents(received), payment_method: cents(received) > 0 ? method : undefined,
        deadline_at: deadline || null, event_date: eventDate || null, production_priority: priority, responsible_id: responsibleId || undefined, notes,
        logistics_state: delivery, delivery_address: delivery === 'entrega' ? deliveryAddress : null, expected_delivery_at: deliveryDate || null, delivery_instructions: deliveryInstructions,
      }) });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || 'Não foi possível criar o pedido.');
      setSaveSucceeded(true);
      await new Promise((resolve) => window.setTimeout(resolve, 950));
      setClosingAfterSave(true);
      await new Promise((resolve) => window.setTimeout(resolve, 180));
      await onSaved(result.order.id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível criar o pedido.'); }
    finally { setBusy(false); }
  }

  return createPortal(<div className={`new-order-overlay ${closingAfterSave ? 'is-closing-success' : ''}`} onMouseDown={(event) => { if (event.target === event.currentTarget && !saveSucceeded) setConfirmDiscard(true); }}><form ref={formRef} role="dialog" aria-modal="true" aria-labelledby="new-order-title" className="folha kb-new-order" onSubmit={save} onChange={() => { if (error) setError(''); }}>
    <header className="new-order-heading"><small>D’ARTES / PEDIDOS</small><button type="button" className="btn new-order-close" aria-label="Fechar pedido" onClick={() => setConfirmDiscard(true)}>×</button><h2 id="new-order-title">Novo pedido</h2>{duplicateDraft && <p className="new-order-duplicate-note">Revise os itens e preços atuais antes de cadastrar. Pagamento, prazos e anexos do pedido anterior não serão copiados.</p>}</header>
    <div className="new-order-columns"><div className="new-order-fields">
      <section className="new-order-section"><h3>Cliente</h3><div className="new-order-client-fields"><label>Cliente cadastrado<BuscaCliente clientes={data.contacts} valor={contactId} rotuloVazio="Buscar cliente por nome ou WhatsApp" buscarSomenteAoDigitar onChange={(id, contact) => { setContactId(id); if (contact) { setCustomerName(contact.name); setCreateCustomer(false); } }} /></label><span>ou</span><label className="new-order-register"><input type="checkbox" checked={createCustomer} onChange={(event) => { setCreateCustomer(event.target.checked); setContactId(''); }} />＋ Cadastrar novo cliente</label>{createCustomer && <><label>Nome do cliente<input className="input" value={customerName} onChange={(event) => setCustomerName(event.target.value)} required /></label><label>WhatsApp<input className="input" type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} required /></label><label>Endereço<input className="input" value={customerAddress} onChange={(event) => setCustomerAddress(event.target.value)} /></label></>}{selected && <div className="r08-history"><strong>{history.length} pedidos anteriores · {selected.name}</strong>{history.length > 0 && <ul>{[...history].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 3).map((order) => <li key={order.id}>{new Date(order.created_at).toLocaleDateString('pt-BR')} · {money(Math.round(Number(order.total_amount) * 100))}</li>)}</ul>}</div>}</div></section>
      <section className="new-order-section"><h3>Produto</h3>{lines.map((line, index) => <div className="new-order-item" key={line.id}><div className="new-order-item-head"><span>ITEM {String(index + 1).padStart(2, '0')}</span>{lines.length > 1 && <button type="button" className="btn btn-quieto" aria-label={`Remover item ${index + 1}`} onClick={() => setLines((current) => current.filter((item) => item.id !== line.id))}>Remover</button>}</div><div className="new-order-item-grid"><label>Produto<BuscaProduto produtos={data.products} value={line.productId} ariaLabel={`Produto do item ${index + 1}`} onChange={(product) => changeLine(line.id, { productId: product?.id || '', name: product?.name || '', price: product ? String(product.price) : '' })} /></label><label>Quantidade<input className="input" aria-label={`Quantidade do item ${index + 1}`} type="number" min="0.001" step="any" value={line.quantity} onChange={(event) => changeLine(line.id, { quantity: event.target.value })} required /></label><label>Preço negociado<input className="input" aria-label={`Preço do item ${index + 1}`} type="number" min="0" step="0.01" value={line.price} onChange={(event) => changeLine(line.id, { price: event.target.value })} required /></label></div>{!line.productId && <label className="new-order-custom-name">Descrição do serviço<input className="input" value={line.name} onChange={(event) => changeLine(line.id, { name: event.target.value })} required /></label>}<label className="new-order-spec">Especificação<input className="input" aria-label={`Especificação do item ${index + 1}`} value={line.specification} onChange={(event) => changeLine(line.id, { specification: event.target.value })} /></label><div className="new-order-item-total"><span>Total do item</span><strong>{money(Math.round(cents(line.price) * Number(line.quantity || 0)))}</strong></div></div>)}<button type="button" className="btn" onClick={() => setLines((current) => [...current, blankLine()])}>＋ Adicionar item</button></section>
      <section className="new-order-section"><h3>Prazo e produção</h3><div className="new-order-timing"><label>Prazo combinado<input className="input" type="date" value={deadline} onChange={(event) => setDeadline(event.target.value)} /></label><label>Data do evento<input className="input" type="date" value={eventDate} onChange={(event) => setEventDate(event.target.value)} /></label><label>Prioridade<select className="select" value={priority} onChange={(event) => setPriority(event.target.value)}><option value="normal">Normal</option><option value="alta">Alta</option><option value="urgente">Urgente</option></select></label><label>Responsável<select className="select" value={responsibleId} onChange={(event) => setResponsibleId(event.target.value)}><option value="">Eu</option>{operators.map((person) => <option key={person.id} value={person.id}>{person.nome}</option>)}</select></label></div></section>
      <section className="new-order-section"><h3>Entrega</h3><div className="new-order-delivery"><label>Forma de entrega<select className="select" value={delivery} onChange={(event) => setDelivery(event.target.value)}><option value="retirada">Retirada presencial</option><option value="entrega">Entrega</option></select></label><label>Entrega prevista<input className="input" type="date" value={deliveryDate} onChange={(event) => setDeliveryDate(event.target.value)} /></label>{delivery === 'entrega' && <label>Endereço de entrega<input className="input" value={deliveryAddress} onChange={(event) => setDeliveryAddress(event.target.value)} required /></label>}<label className="new-order-instructions">Instruções para entrega<input className="input" value={deliveryInstructions} onChange={(event) => setDeliveryInstructions(event.target.value)} /></label></div></section><small className="new-order-foot">Os valores são recalculados conforme você altera itens, desconto, frete e recebimentos.</small>
    </div><aside className="new-order-summary"><h3>Resumo do pedido</h3><small>{lines.length} produto(s) · {lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0)} unidade(s)</small><div className="new-order-totals"><p><span>Subtotal</span><strong>{money(subtotal)}</strong></p><p><span>Desconto</span><strong>{money(cents(discount))}</strong></p><p><span>Frete</span><strong>{money(cents(freight))}</strong></p><p className="new-order-total"><span>Total</span><strong>{money(total)}</strong></p></div><details className="new-order-adjustments"><summary>Ajustar desconto e frete</summary><label>Desconto<input className="input" type="number" min="0" step="0.01" value={discount} onChange={(event) => setDiscount(event.target.value)} /></label><label>Frete<input className="input" type="number" min="0" step="0.01" value={freight} onChange={(event) => setFreight(event.target.value)} /></label></details><label className="new-order-payment">Condição de pagamento<select className="select" value={terms} onChange={(event) => setTerms(event.target.value)}><option value="upfront_50">50% antecipado</option><option value="upfront_100">100% antecipado</option><option value="delivery_100">100% na entrega</option><option value="custom">Entrada personalizada</option></select></label>{terms === 'custom' && <label>Entrada combinada<input className="input" type="number" min="0" step="0.01" value={customDeposit} onChange={(event) => setCustomDeposit(event.target.value)} /></label>}<label>Recebido agora<input className="input" type="number" min="0" step="0.01" value={received} onChange={(event) => setReceived(event.target.value)} /></label>{cents(received) > 0 && <label>Meio de pagamento<select className="select" value={method} onChange={(event) => setMethod(event.target.value)}><option value="pix">Pix</option><option value="cash">Dinheiro</option><option value="card">Cartão</option><option value="transfer">Transferência</option></select></label>}<p className="new-order-deposit">Sinal necessário <strong>{money(required)}</strong></p><p>Falta receber <strong>{money(balance)}</strong></p>{error && <p role="alert">{error}</p>}<Button type="submit" className={saveSucceeded ? 'new-order-submit-success' : ''} disabled={busy || saveSucceeded}>{saveSucceeded ? 'Pedido cadastrado' : busy ? 'Salvando…' : 'Cadastrar pedido'}</Button>{saveSucceeded && <p className="new-order-success-note" role="status">Pedido cadastrado com sucesso.</p>}<button type="button" className="btn btn-quieto" disabled={busy || saveSucceeded} onClick={() => setConfirmDiscard(true)}>Cancelar</button></aside></div>
    {confirmDiscard && <div role="alertdialog" aria-label="Descartar pedido? As informações serão perdidas"><p>Descartar pedido? As informações serão perdidas</p><div className="new-order-confirm-actions"><BorderBeam revealOn="hover" showOnTouch pressScale color="var(--vermelho, #f07070)" className="new-order-confirm-beam"><button className="btn" type="button" onClick={onCancel}>Descartar</button></BorderBeam><BorderBeam revealOn="press" pressScale color="var(--azul-eletrico)" className="new-order-confirm-beam"><button className="btn btn-acao" type="button" onClick={() => setConfirmDiscard(false)}>Continuar editando</button></BorderBeam></div></div>}
  </form></div>, document.body);
}
