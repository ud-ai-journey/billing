// The counter screen: pick items, find the customer, take payment.
import {
  Banknote, CheckCircle2, CreditCard, MessageCircle, Minus, PauseCircle, Plus, Printer, ScanLine, ShoppingBag, Smartphone, Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { InvoiceDoc } from '../documents.tsx';
import {
  api, go, has, PRODUCT_PAGE, rupees, store, stored, toPaise, useLoad, variantName, whatsapp, type Me, type Variant,
} from '../lib.ts';
import { Badge, Button, Choice, Chips, Empty, Field, Modal, Printable, Problem, SearchBox, Swatch, toast, useAction } from '../ui.tsx';
import { CustomerPicker, nobody, pickedProblem, type Picked } from './CustomerPicker.tsx';

type Item = { variant: Variant; quantity: number };
type Draft = { items: Item[]; customer: Picked; discount: string; requestKey: string };
type Method = 'cash' | 'upi' | 'card';
const METHODS = [
  { value: 'cash' as const, label: 'Cash', icon: Banknote },
  { value: 'upi' as const, label: 'UPI', icon: Smartphone },
  { value: 'card' as const, label: 'Card', icon: CreditCard },
];

export function Sell({ me }: { me: Me }) {
  const draftKey = `draft-${me.user.id}`;
  const heldKey = `held-${me.user.id}`;
  const empty = (): Draft => ({ items: [], customer: nobody(me.shop.state_code), discount: '', requestKey: crypto.randomUUID() });
  // The bill in progress survives moving to another page or closing the app.
  const [draft, setDraft] = useState<Draft>(() => stored(draftKey, empty()));
  const [held, setHeld] = useState<Draft[]>(() => stored(heldKey, []));
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [limit, setLimit] = useState(PRODUCT_PAGE);
  const [paying, setPaying] = useState(false);
  const [showHeld, setShowHeld] = useState(false);
  const [bill, setBill] = useState<any>(null);
  const [error, setError] = useState('');
  const [quote, setQuote] = useState<any>(null);
  const searchArea = useRef<HTMLDivElement>(null);
  const mobileRef = useRef<HTMLInputElement>(null);

  const { items, customer, discount } = draft;
  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));
  useEffect(() => store(draftKey, draft), [draftKey, draft]);
  useEffect(() => store(heldKey, held), [heldKey, held]);

  const products = useLoad<Variant[]>(`/variants?${new URLSearchParams({ q: search.trim(), category })}`, search ? 180 : 0);
  const more = useLoad<Variant[]>(
    limit > PRODUCT_PAGE ? `/variants?${new URLSearchParams({ q: search.trim(), category, offset: String(limit - PRODUCT_PAGE) })}` : null,
  );
  const shown = [...(products.data ?? []), ...(limit > PRODUCT_PAGE ? more.data ?? [] : [])];
  const categories = useLoad<string[]>('/categories');
  useEffect(() => setLimit(PRODUCT_PAGE), [search, category]);

  const discountBp = Math.round(Number(discount || 0) * 100);
  const state = customer.saved?.state_code ?? customer.stateCode;
  useEffect(() => {
    setQuote(null);
    setError('');
    if (!items.length) return;
    let stale = false;
    api('/quote', { items: items.map((i) => ({ variantId: i.variant.id, quantity: i.quantity })), discountBp, stateCode: state }).then(
      (r) => { if (!stale) setQuote(r); },
      (e) => { if (!stale) setError(e.message); },
    );
    return () => { stale = true; };
  }, [items, discountBp, state]);

  const setQuantity = (variant: Variant, quantity: number) =>
    setDraft((d) => ({
      ...d,
      items: quantity < 1
        ? d.items.filter((i) => i.variant.id !== variant.id)
        : d.items.map((i) => (i.variant.id === variant.id ? { ...i, quantity: Math.min(1000, quantity) } : i)),
    }));
  const add = useCallback((variant: Variant) => {
    setDraft((d) => ({
      ...d,
      items: d.items.some((i) => i.variant.id === variant.id)
        ? d.items.map((i) => (i.variant.id === variant.id ? { variant, quantity: i.quantity + 1 } : i))
        : [...d.items, { variant, quantity: 1 }],
    }));
  }, []);

  /** A barcode from the scanner, or Enter in the search box. */
  const scan = useCallback(async (term: string) => {
    try {
      const results = await api<Variant[]>(`/variants?${new URLSearchParams({ q: term })}`);
      const match = results.find((v) => v.barcode === term) ?? (results.length === 1 ? results[0] : null);
      if (match) {
        add(match);
        setSearch('');
        toast(`Added ${variantName(match)}`);
      } else if (!results.length) {
        setSearch('');
        toast(`No product has the code "${term}"`, true);
      }
    } catch (e) { toast((e as Error).message, true); }
  }, [add]);

  // Scanners type very fast and finish with Enter. Catch that even when no box is selected.
  useEffect(() => {
    let typed = '';
    let last = 0;
    const listen = (e: KeyboardEvent) => {
      if (e.key === 'F2') { e.preventDefault(); searchArea.current?.querySelector('input')?.focus(); return; }
      if (e.key === 'F4') { e.preventDefault(); mobileRef.current?.focus(); return; }
      const target = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || paying || bill) return;
      if (e.timeStamp - last > 80) typed = '';
      last = e.timeStamp;
      if (e.key === 'Enter' && typed.length >= 4) { e.preventDefault(); scan(typed); typed = ''; }
      else if (e.key.length === 1) typed += e.key;
    };
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, [scan, paying, bill]);

  function newSale() {
    setBill(null);
    setDraft(empty());
    setSearch('');
    products.reload();
  }
  function hold() {
    setHeld([...held, draft]);
    setDraft(empty());
    toast('Bill set aside. Find it under "On hold".');
  }
  function checkout() {
    const problem = pickedProblem(customer);
    if (problem) { setError(problem); mobileRef.current?.focus(); return; }
    setError('');
    setPaying(true);
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'F9' && quote && !paying && !bill) { e.preventDefault(); checkout(); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  if (bill) return <Saved me={me} bill={bill} onNext={newSale} />;

  const count = items.reduce((n, i) => n + i.quantity, 0);
  return (
    <div className="sell">
      <div className="shelf">
        <div className="row between">
          <h1>New sale</h1>
          {held.length > 0 && <Button tone="soft" size="sm" icon={PauseCircle} onClick={() => setShowHeld(true)}>On hold ({held.length})</Button>}
        </div>
        <div ref={searchArea} onKeyDown={(e) => { if (e.key === 'Enter' && search.trim()) scan(search.trim()); }} style={{ display: 'flex' }}>
          <SearchBox value={search} onChange={setSearch} placeholder="Scan a barcode, or type a product name" />
        </div>
        {(categories.data?.length ?? 0) > 1 && (
          <Chips value={category} onChange={setCategory} options={[{ value: '', label: 'Everything' }, ...categories.data!.map((c) => ({ value: c, label: c }))]} />
        )}
        <Problem>{products.error}</Problem>
        <div className="tiles">
          {shown.map((v) => {
            const inCart = items.find((i) => i.variant.id === v.id)?.quantity;
            return (
              <button type="button" key={v.id} className="tile" onClick={() => add(v)}>
                {inCart && <span className="count">{inCart}</span>}
                <Swatch name={v.name} group={v.category} />
                <strong>{v.name}</strong>
                <small>{[v.size, v.colour].filter(Boolean).join(' · ') || v.category}</small>
                <span className="price">{rupees(v.price)}</span>
                {v.stock <= 0 ? <Badge tone="red">None in stock</Badge> : v.stock <= v.reorder_level ? <Badge tone="amber">Only {v.stock} left</Badge> : <small>{v.stock} in stock</small>}
              </button>
            );
          })}
        </div>
        {products.data && !shown.length && (
          search || category
            ? <Empty icon={ScanLine} title="No product matches" text="Check the spelling, or clear the search." />
            : <Empty icon={ShoppingBag} title="No products yet" text="Add your products first, then you can sell them here.">
                {me.user.role === 'owner' && <Button onClick={() => go('products')}>Add products</Button>}
              </Empty>
        )}
        {shown.length >= limit && <Button tone="soft" onClick={() => setLimit(limit + PRODUCT_PAGE)}>Show more</Button>}
      </div>

      {items.length > 0 && (
        // Phones only: jump from the products down to the bill.
        <Button size="lg" className="to-bill" icon={ShoppingBag} onClick={() => mobileRef.current ? mobileRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' }) : document.querySelector('.cart')?.scrollIntoView({ behavior: 'smooth' })}>
          See bill · {count} {count === 1 ? 'item' : 'items'}{quote && ` · ${rupees(quote.totals.total)}`}
        </Button>
      )}

      <aside className="cart" aria-label="Current bill">
        <div className="cart-top">
          <CustomerPicker value={customer} onChange={(c) => patch({ customer: c })} shopState={me.shop.state_code} inputRef={mobileRef} />
          {customer.saved && <button type="button" className="btn ghost sm" onClick={() => go(`customers/${customer.saved!.id}`)}>See their past orders</button>}
        </div>
        <div className="cart-lines">
          {items.map(({ variant: v, quantity }) => {
            // The server's current price wins over the one held since the item was added.
            const price: number = quote?.lines.find((l: any) => l.variantId === v.id)?.unitPrice ?? v.price;
            return (
            <div className="cart-line" key={v.id}>
              <div>
                <strong>{variantName(v)}</strong>
                <small>{rupees(price)} each{quantity > v.stock && <span style={{ color: 'var(--red)' }}> · only {Math.max(0, v.stock)} in stock</span>}</small>
              </div>
              <div className="stepper">
                <button type="button" aria-label={quantity === 1 ? `Remove ${v.name}` : `One less ${v.name}`} onClick={() => setQuantity(v, quantity - 1)}>
                  {quantity === 1 ? <Trash2 size={15} /> : <Minus size={15} />}
                </button>
                <span>{quantity}</span>
                <button type="button" aria-label={`One more ${v.name}`} onClick={() => setQuantity(v, quantity + 1)}><Plus size={15} /></button>
              </div>
              <strong className="num">{rupees(price * quantity)}</strong>
            </div>
            );
          })}
          {!items.length && <Empty icon={ScanLine} title="The bill is empty" text="Scan a barcode or tap a product to add it." />}
        </div>
        <div className="cart-foot">
          {items.length > 0 && (
            <>
              <div className="row between">
                <label htmlFor="discount"><small>Discount %{me.user.role === 'cashier' && ` (up to ${me.shop.cashier_discount_limit_bp / 100})`}</small></label>
                <input id="discount" style={{ width: 96 }} type="number" min={0} max={100} step="0.5" placeholder="0" value={discount} onChange={(e) => patch({ discount: e.target.value })} />
              </div>
              {quote && (
                <dl className="totals">
                  <dt>{count} {count === 1 ? 'item' : 'items'}</dt><dd>{rupees(quote.totals.subtotal)}</dd>
                  {quote.totals.discount > 0 && <><dt>Discount</dt><dd>−{rupees(quote.totals.discount)}</dd></>}
                  {me.shop.gst_scheme === 'regular' && (
                    <><dt>GST{me.shop.prices_include_gst ? ' (included)' : ''}</dt><dd>{rupees(quote.totals.cgst + quote.totals.sgst + quote.totals.igst)}</dd></>
                  )}
                  <dt className="grand">To pay</dt><dd className="grand">{rupees(quote.totals.total)}</dd>
                </dl>
              )}
            </>
          )}
          <Problem>{error}</Problem>
          <Button size="lg" block disabled={!quote} onClick={checkout}>Take payment{quote && ` · ${rupees(quote.totals.total)}`}</Button>
          {items.length > 0 && (
            <div className="row between">
              <Button tone="ghost" size="sm" icon={PauseCircle} onClick={hold}>Hold bill</Button>
              <Button tone="ghost" size="sm" icon={Trash2} onClick={() => setDraft(empty())}>Clear</Button>
            </div>
          )}
        </div>
      </aside>

      {paying && quote && (
        <Payment draft={draft} total={quote.totals.total} discountBp={discountBp} onClose={() => setPaying(false)}
          onSaved={(saved) => { setPaying(false); setBill(saved); setDraft(empty()); }} />
      )}
      {showHeld && (
        <Modal title="Bills on hold" onClose={() => setShowHeld(false)}>
          {held.map((h, i) => (
            <div className="line-item" key={h.requestKey}>
              <div><strong>{h.customer.name || h.customer.mobile || 'No customer yet'}</strong><small>{h.items.map((x) => x.variant.name).join(', ')}</small></div>
              <Button size="sm" onClick={() => {
                setHeld([...held.filter((_, n) => n !== i), ...(items.length ? [draft] : [])]);
                setDraft(h);
                setShowHeld(false);
              }}>Continue</Button>
            </div>
          ))}
          {!held.length && <p>Nothing on hold.</p>}
        </Modal>
      )}
    </div>
  );
}

function Payment({ draft, total, discountBp, onClose, onSaved }: {
  draft: Draft; total: number; discountBp: number; onClose: () => void; onSaved: (bill: any) => void;
}) {
  const { customer, items } = draft;
  const [method, setMethod] = useState<Method>('cash');
  const [received, setReceived] = useState('');
  const [split, setSplit] = useState(false);
  const [otherAmount, setOtherAmount] = useState('');
  const [other, setOther] = useState<Method>('upi');
  const [useCredit, setUseCredit] = useState(false);
  const credits = useLoad<{ note_no: string; balance: number }[]>(customer.saved ? `/customers/${customer.saved.id}/credit` : null);
  const { busy, run } = useAction();

  const available = (credits.data ?? []).reduce((n, c) => n + c.balance, 0);
  const credit = useCredit ? Math.min(available, total) : 0;
  const second = split ? toPaise(otherAmount) : 0;
  const main = total - credit - second;
  const given = toPaise(received);
  const short = method === 'cash' && received !== '' && given < main;

  function save() {
    if (main < 0) return toast('The second amount is more than what is left to pay', true);
    const payments: { method: string; amount: number; reference?: string }[] = [];
    let left = credit;
    for (const note of credits.data ?? []) {
      const amount = Math.min(left, note.balance);
      if (amount > 0) payments.push({ method: 'credit', amount, reference: note.note_no });
      left -= amount;
    }
    if (second > 0) payments.push({ method: other, amount: second });
    if (main > 0) payments.push({ method, amount: main });
    run(async () => {
      onSaved(await api('/bills', {
        requestKey: draft.requestKey,
        customer: { mobile: customer.mobile, name: customer.name.trim(), stateCode: customer.stateCode },
        items: items.map((i) => ({ variantId: i.variant.id, quantity: i.quantity })),
        discountBp,
        payments,
      }));
    });
  }

  return (
    <Modal title="Take payment" about={`${customer.name.trim() || customer.saved?.name} · ${customer.mobile}`} onClose={onClose} onSubmit={save}
      footer={<><Button tone="soft" onClick={onClose}>Back</Button>
        <Button type="submit" size="lg" disabled={busy || short || main < 0}>{busy ? 'Saving…' : 'Payment received, save bill'}</Button></>}>
      <div className="pay-total"><small>{credit ? 'Left to pay' : 'To pay'}</small><strong>{rupees(total - credit)}</strong></div>
      {available > 0 && (
        <label className="note info row between">
          <span>Use store credit of {rupees(available)}</span>
          <input type="checkbox" checked={useCredit} onChange={(e) => setUseCredit(e.target.checked)} />
        </label>
      )}
      {total - credit > 0 && (
        <>
          <Choice value={method} onChange={setMethod} options={METHODS} />
          {method === 'cash' && (
            <>
              <Field label="Cash given by customer (optional)" hint="We work out the change for you.">
                <input autoFocus type="number" min={0} step="1" inputMode="decimal" value={received} onChange={(e) => setReceived(e.target.value)} />
              </Field>
              {received !== '' && (short
                ? <Problem>That is {rupees(main - given)} short</Problem>
                : <div className="change"><span>Give back</span><strong>{rupees(given - main)}</strong></div>)}
            </>
          )}
          <details onToggle={(e) => setSplit((e.target as HTMLDetailsElement).open)}>
            <summary><small>Paying in two ways?</small></summary>
            <div className="row" style={{ marginTop: 8 }}>
              <Field label="Amount paid another way (₹)"><input type="number" min={0} value={otherAmount} onChange={(e) => setOtherAmount(e.target.value)} /></Field>
              <Field label="Using"><select value={other} onChange={(e) => setOther(e.target.value as Method)}>{METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></Field>
            </div>
          </details>
        </>
      )}
    </Modal>
  );
}

export function invoiceMessage(bill: any) {
  const lines = bill.lines.map((l: any) => `• ${l.description} × ${l.quantity}: ${rupees(l.total)}`).join('\n');
  return `${bill.seller.name}\nInvoice ${bill.invoice_no}\n\n${lines}\n\nTotal: ${rupees(bill.total)}\n${bill.seller.footer}`;
}

function Saved({ me, bill, onNext }: { me: Me; bill: any; onNext: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onNext();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onNext]);
  return (
    <div className="page">
      <div className="success">
        <CheckCircle2 className="tick" size={56} />
        <h1>{rupees(bill.total)} received</h1>
        <p>Bill {bill.invoice_no} is saved.</p>
        <div className="row" style={{ justifyContent: 'center' }}>
          <Button icon={Printer} size="lg" tone="soft" onClick={() => window.print()}>Print</Button>
          {has(me, 'whatsapp') && <Button icon={MessageCircle} size="lg" tone="soft" onClick={() => whatsapp(bill.customer.mobile, invoiceMessage(bill))}>Send on WhatsApp</Button>}
          <Button size="lg" autoFocus icon={Plus} onClick={onNext}>Next sale</Button>
        </div>
      </div>
      <Printable page={me.shop.receipt_paper}><InvoiceDoc bill={bill} paper={me.shop.receipt_paper} logo={me.shop.logo} /></Printable>
    </div>
  );
}
