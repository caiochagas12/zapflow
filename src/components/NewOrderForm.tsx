import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BuscaCliente } from './ui/BuscaCliente';
import type { BootstrapData } from '../types';

type Line = { id: string; productId: string; name: string; quantity: string; price: string; specification: string; personalization: boolean; artwork: boolean; color: string; size: string; material: string; print: string; supplier: string; acquisitionCost: string };
const blankLine = (): Line => ({ id: crypto.randomUUID(), productId: '', name: '', quantity: '1', price: '', specification: '', personalization: false, artwork: false, color: '', size: '', material: '', print: '', supplier: '', acquisitionCost: '' });
const cents = (value: string) => Math.round(Number(value || 0) * 100);
const money = (value: number) => (value / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function NewOrderForm({ data, initialContactId = '', initialCustomerName = '', initialProductId = '', initialQuantity = '1', initialNotes = '', onSaved, onCancel }: { data: BootstrapData; initialContactId?: string; initialCustomerName?: string; initialProductId?: string; initialQuantity?: string; initialNotes?: string; onSaved: (id: string) => Promise<void>; onCancel: () => void }) {
  const [contactId, setContactId] = useState(initialContactId);
  const [createCustomer, setCreateCustomer] = useState(false);
  const [customerName, setCustomerName] = useState(initialCustomerName);
  const [phone, setPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [origin, setOrigin] = useState('');
  const [lines, setLines] = useState<Line[]>(() => [{ ...blankLine(), productId: initialProductId, name: data.products.find((item) => item.id === initialProductId)?.name || '', price: String(data.products.find((item) => item.id === initialProductId)?.price ?? ''), quantity: initialQuantity }]);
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
  const [notes, setNotes] = useState(initialNotes);
  const [delivery, setDelivery] = useState('retirada');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => { formRef.current?.scrollIntoView({ block: 'start' }); }, []);
  useEffect(() => { fetch('/api/rede/pessoas?escopo=unidade').then((response) => response.ok ? response.json() : null).then((result) => { if (Array.isArray(result?.pessoas)) setOperators(result.pessoas.filter((person: { ativo: boolean }) => person.ativo)); }).catch(() => {}); }, []);

  const subtotal = useMemo(() => lines.reduce((sum, line) => sum + Math.round(cents(line.price) * Number(line.quantity || 0)), 0), [lines]);
  const total = subtotal - cents(discount) + cents(freight);
  const margin = (line: Line) => line.acquisitionCost !== '' && Number(line.price) > 0 ? (Number(line.price) - Number(line.acquisitionCost)) / Number(line.price) * 100 : null;
  const required = terms === 'upfront_100' ? total : terms === 'delivery_100' ? 0 : terms === 'custom' ? cents(customDeposit) : Math.ceil(total / 2);
  const balance = total - cents(received);
  const selected = data.contacts.find((contact) => contact.id === contactId);
  const history = contactId ? data.orders.filter((order) => order.contact_id === contactId) : [];
  const changeLine = (id: string, change: Partial<Line>) => setLines((current) => current.map((line) => line.id === id ? { ...line, ...change } : line));

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError('');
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
        customer_origin: origin, items: lines.map((line) => ({ product_id: line.productId || null, item_name: line.name.trim(), quantity: Number(line.quantity), unit_price_cents: cents(line.price), specification: [line.specification.trim(), line.color && "Cor: " + line.color, line.size && "Tamanho: " + line.size, line.material && "Material: " + line.material, line.print && "Estampa: " + line.print].filter(Boolean).join(" · "), supplier: line.supplier, acquisition_cost_cents: line.acquisitionCost === '' ? null : cents(line.acquisitionCost), personalization_required: line.personalization, artwork_approval_required: line.artwork })),
        discount_cents: cents(discount), freight_cents: cents(freight), payment_terms: terms, custom_deposit_cents: terms === 'custom' ? cents(customDeposit) : 0,
        initial_received_cents: cents(received), payment_method: cents(received) > 0 ? method : undefined,
        deadline_at: deadline || null, event_date: eventDate || null, production_priority: priority, responsible_id: responsibleId || undefined, notes,
        logistics_state: delivery, delivery_address: delivery === 'entrega' ? deliveryAddress : null, expected_delivery_at: deliveryDate || null, delivery_instructions: deliveryInstructions,
      }) });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || 'Não foi possível criar o pedido.');
      await onSaved(result.order.id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível criar o pedido.'); }
    finally { setBusy(false); }
  }

  return <form ref={formRef} className="folha kb-new-order" onSubmit={save} onChange={() => { if (error) setError(''); }}>
    <h2>Novo pedido</h2>
    <div className="r08-fields">
      <label>Cliente cadastrado<BuscaCliente clientes={data.contacts} valor={contactId} rotuloVazio="Cliente balcão" onChange={(id, contact) => { setContactId(id); if (contact) { setCustomerName(contact.name); setCreateCustomer(false); } }} /></label>
      <label><input type="checkbox" checked={createCustomer} onChange={(event) => { setCreateCustomer(event.target.checked); setContactId(''); }} /> Cadastrar novo cliente</label>
      <label>Nome do cliente<input className="input" value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder="Cliente balcão" /></label>
      {createCustomer && <><label>WhatsApp<input className="input" type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} required /></label><label>Endereço do cliente<input className="input" value={customerAddress} onChange={(event) => setCustomerAddress(event.target.value)} /></label></>}
      <label>Origem do cliente<input className="input" value={origin} onChange={(event) => setOrigin(event.target.value)} placeholder="Balcão, indicação…" /></label>
    </div>
    {selected && <div className="r08-history"><strong>{history.length} pedido{history.length === 1 ? '' : 's'} anterior{history.length === 1 ? '' : 'es'} de {selected.name}</strong>{history.length > 0 && <ul>{[...history].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 3).map((order) => <li key={order.id}>{new Date(order.created_at).toLocaleDateString('pt-BR')} · {money(Math.round(Number(order.total_amount) * 100))} · {order.op_stage}</li>)}</ul>}</div>}
    <h3>Produtos e serviços</h3>
    {lines.map((line, index) => <div className="r08-line" key={line.id}>
      <label>Produto ou serviço<select className="select" aria-label={`Produto do item ${index + 1}`} value={line.productId} onChange={(event) => { const product = data.products.find((item) => item.id === event.target.value); changeLine(line.id, { productId: event.target.value, name: product?.name || '', price: product ? String(product.price) : '' }); }}><option value="">Serviço personalizado</option>{data.products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>
      {!line.productId && <label>Descrição<input className="input" value={line.name} onChange={(event) => changeLine(line.id, { name: event.target.value })} required /></label>}
      <label>Quantidade<input className="input" aria-label={`Quantidade do item ${index + 1}`} type="number" min="0.001" step="any" value={line.quantity} onChange={(event) => changeLine(line.id, { quantity: event.target.value })} required /></label>
      <label>Preço sugerido<input className="input" aria-label={`Preço do item ${index + 1}`} type="number" min="0" step="0.01" value={line.price} onChange={(event) => changeLine(line.id, { price: event.target.value })} required /></label>
      <label>Especificação<input className="input" aria-label={`Especificação do item ${index + 1}`} value={line.specification} onChange={(event) => changeLine(line.id, { specification: event.target.value })} /></label>
      <><label>Cor<input className="input" value={line.color} onChange={(event) => changeLine(line.id, { color: event.target.value })} /></label><label>Tamanho<input className="input" value={line.size} onChange={(event) => changeLine(line.id, { size: event.target.value })} /></label><label>Material<input className="input" value={line.material} onChange={(event) => changeLine(line.id, { material: event.target.value })} /></label><label>Estampa<input className="input" value={line.print} onChange={(event) => changeLine(line.id, { print: event.target.value })} /></label><label>Fornecedor<input className="input" value={line.supplier} onChange={(event) => changeLine(line.id, { supplier: event.target.value })} /></label><label>Custo de aquisição unitário<input className="input" type="number" min="0" step="0.01" value={line.acquisitionCost} onChange={(event) => changeLine(line.id, { acquisitionCost: event.target.value })} /></label>{margin(line) !== null && <small>Margem {margin(line)!.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%</small>}</>
      <label><input type="checkbox" checked={line.personalization} onChange={(event) => changeLine(line.id, { personalization: event.target.checked })} /> Personalização</label>
      <label><input type="checkbox" checked={line.artwork} onChange={(event) => changeLine(line.id, { artwork: event.target.checked })} /> Aprovação de arte</label>
      <strong>{money(Math.round(cents(line.price) * Number(line.quantity || 0)))}</strong>
      {lines.length > 1 && <button type="button" className="btn" aria-label={`Remover item ${index + 1}`} onClick={() => setLines((current) => current.filter((item) => item.id !== line.id))}>Remover item {index + 1}</button>}
    </div>)}
    <button type="button" className="btn btn-secundario" onClick={() => setLines((current) => [...current, blankLine()])}>Adicionar item</button>
    <div className="r08-fields"><label>Prazo combinado<input className="input" type="date" value={deadline} onChange={(event) => setDeadline(event.target.value)} /></label><label>Data do evento<input className="input" type="date" value={eventDate} onChange={(event) => setEventDate(event.target.value)} /></label><label>Prioridade<select className="select" value={priority} onChange={(event) => setPriority(event.target.value)}><option value="normal">Normal</option><option value="alta">Alta</option><option value="urgente">Urgente</option></select></label><label>Responsável<select className="select" value={responsibleId} onChange={(event) => setResponsibleId(event.target.value)}><option value="">Eu</option>{operators.map((person) => <option key={person.id} value={person.id}>{person.nome}</option>)}</select></label></div>
    <label>Notas internas<textarea className="input" value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
    <h3>Financeiro</h3>
    <div className="r08-fields"><label>Desconto<input className="input" type="number" min="0" step="0.01" value={discount} onChange={(event) => setDiscount(event.target.value)} /></label><label>Frete<input className="input" type="number" min="0" step="0.01" value={freight} onChange={(event) => setFreight(event.target.value)} /></label><label>Condição de pagamento<select className="select" value={terms} onChange={(event) => setTerms(event.target.value)}><option value="upfront_50">50% antecipado</option><option value="upfront_100">100% antecipado</option><option value="delivery_100">100% na entrega</option><option value="custom">Entrada personalizada</option></select></label>{terms === 'custom' && <label>Entrada combinada<input className="input" type="number" min="0" step="0.01" value={customDeposit} onChange={(event) => setCustomDeposit(event.target.value)} /></label>}<label>Recebido agora<input className="input" type="number" min="0" step="0.01" value={received} onChange={(event) => setReceived(event.target.value)} /></label>{cents(received) > 0 && <label>Meio de pagamento<select className="select" value={method} onChange={(event) => setMethod(event.target.value)}><option value="pix">Pix</option><option value="cash">Dinheiro</option><option value="card">Cartão</option><option value="transfer">Transferência</option></select></label>}</div>
    <p>Subtotal {money(subtotal)} · Desconto {money(cents(discount))} · Frete {money(cents(freight))}</p>
    <p><span>Total: {money(total)}</span> · Sinal necessário {money(required)} · Falta receber {money(balance)}</p>
    <h3>Entrega</h3>
    <div className="r08-fields"><label>Forma<select className="select" value={delivery} onChange={(event) => setDelivery(event.target.value)}><option value="retirada">Retirada presencial</option><option value="entrega">Entrega</option></select></label>{delivery === 'entrega' && <label>Endereço de entrega<input className="input" value={deliveryAddress} onChange={(event) => setDeliveryAddress(event.target.value)} required /></label>}<label>Entrega prevista<input className="input" type="date" value={deliveryDate} onChange={(event) => setDeliveryDate(event.target.value)} /></label><label>Instruções<input className="input" value={deliveryInstructions} onChange={(event) => setDeliveryInstructions(event.target.value)} /></label></div>
    {error && <p role="alert">{error}</p>}
    <div className="r08-actions"><button className="btn btn-acao" type="submit" disabled={busy}>{busy ? 'Salvando…' : 'Lançar pedido'}</button><button className="btn" type="button" onClick={() => setConfirmDiscard(true)}>Cancelar</button></div>
    {confirmDiscard && <div role="alertdialog" aria-label="Descartar pedido"><p>Descartar pedido não salvo?</p><button className="btn" type="button" onClick={onCancel}>Descartar</button><button className="btn btn-acao" type="button" onClick={() => setConfirmDiscard(false)}>Continuar editando</button></div>}
  </form>;
}
