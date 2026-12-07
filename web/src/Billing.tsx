import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, rupees, toPaise, variantName, variantsPath, type Me, type Variant } from './api.ts';
import { Invoice } from './Invoice.tsx';
import { Modal } from './ui.tsx';

type Customer = { id: string; mobile: string; name: string; email: string; address: string; state_code: string };
type Item = { variant: Variant; quantity: number };
type Quote = { totals: { subtotal: number; discount: number; cgst: number; sgst: number; igst: number; total: number } };

const METHODS = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card']] as const;

export function Billing({ me, active }: { me: Me; active: boolean }) {
  const [mobile, setMobile] = useState('');
  const [name, setName] = useState('');
  const [stateCode, setStateCode] = useState(me.shop.state_code);
  const [edit, setEdit] = useState<Customer | null>(null);
  const [matches, setMatches] = useState<Customer[]>([]);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [shown, setShown] = useState<Variant[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [category, setCategory] = useState('All');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [discount, setDiscount] = useState('');
  const [method, setMethod] = useState<string>('cash');
  const [splitAmount, setSplitAmount] = useState('');
  const [secondMethod, setSecondMethod] = useState('upi');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState('');
  const [bill, setBill] = useState<any>(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const scan = useRef<HTMLInputElement>(null);

  const discountBp = Math.round(Number(discount || 0) * 100);

  // Only a page of products is loaded; searching asks the server.
  useEffect(() => {
    if (!active || bill) return;
    let stale = false;
    const timer = setTimeout(() => {
      api<Variant[]>(variantsPath(search.trim(), category === 'All' ? '' : category)).then(
        (r) => { if (!stale) setShown(r); },
        (e) => { if (!stale) setError(e.message); },
      );
    }, search ? 200 : 0);
    return () => { stale = true; clearTimeout(timer); };
  }, [active, bill, search, category]);

  useEffect(() => {
    if (active) api<string[]>('/categories').then(setCategories, (e) => setError(e.message));
  }, [active]);

  useEffect(() => {
    if (customer || mobile.length < 3) return setMatches([]);
    let stale = false;
    api<Customer[]>(`/customers?mobile=${mobile}`).then((r) => !stale && setMatches(r), (e) => setError(e.message));
    return () => { stale = true; };
  }, [mobile, customer]);

  useEffect(() => {
    setQuote(null);
    setError('');
    if (!items.length) return;
    let stale = false;
    api<Quote>('/quote', {
      items: items.map((i) => ({ variantId: i.variant.id, quantity: i.quantity })),
      discountBp,
      stateCode: customer?.state_code ?? (stateCode.length === 2 ? stateCode : undefined),
    }).then(
      (r) => { if (!stale) setQuote(r); },
      (e) => { if (!stale) setError(e.message); },
    );
    return () => { stale = true; };
  }, [items, discountBp, customer, stateCode]);

  function changeMobile(value: string) {
    setMobile(value.replace(/\D/g, '').slice(0, 10));
    setCustomer(null);
    setName('');
    setStateCode(me.shop.state_code);
    setHistory([]);
  }

  function choose(c: Customer) {
    setCustomer(c);
    setMobile(c.mobile);
    setName(c.name);
    setMatches([]);
    api(`/customers/${c.id}/bills`).then(setHistory, (e) => setError(e.message));
    scan.current?.focus();
  }

  async function saveCustomer() {
    const { id, name, email, address, mobile } = edit!;
    try {
      await api(`/customers/${id}`, { name, email, address, ...(me.user.role === 'owner' && { mobile }) });
      setCustomer(edit);
      setName(name);
      setMobile(mobile);
      setEdit(null);
    } catch (e) { setError((e as Error).message); }
  }

  function setQuantity(variant: Variant, quantity: number) {
    setItems((current) => {
      if (quantity < 1) return current.filter((i) => i.variant.id !== variant.id);
      if (!current.some((i) => i.variant.id === variant.id)) return [...current, { variant, quantity }];
      return current.map((i) => (i.variant.id === variant.id ? { ...i, quantity } : i));
    });
  }

  const add = (variant: Variant) => {
    setItems((current) => {
      if (!current.some((i) => i.variant.id === variant.id)) return [...current, { variant, quantity: 1 }];
      return current.map((i) => (i.variant.id === variant.id ? { ...i, quantity: i.quantity + 1 } : i));
    });
  };

  // A USB scanner types the barcode and presses Enter.
  async function scanned(event: FormEvent) {
    event.preventDefault();
    const term = search.trim();
    if (!term) return;
    setSearch('');
    try {
      const results = await api<Variant[]>(variantsPath(term));
      const match = results.find((v) => v.barcode === term) ?? (results.length === 1 ? results[0] : null);
      if (match) {
        add(match);
        setError('');
      } else if (results.length) {
        setSearch(term);
      } else {
        setError(`No product found for "${term}"`);
      }
    } catch (e) { setError((e as Error).message); }
  }

  const total = quote?.totals.total ?? 0;
  const second = splitAmount ? toPaise(splitAmount) : 0;

  function review() {
    if (!/^[6-9]\d{9}$/.test(mobile)) return setError('Enter the customer’s 10-digit mobile number');
    if (!name.trim()) return setError('Ask for the customer’s name');
    if (second < 0 || second >= total) return setError('The second payment must be less than the total');
    setError('');
    setConfirming(true);
  }

  async function complete() {
    setSaving(true);
    try {
      setBill(await api('/bills', {
        requestKey,
        customer: { mobile, name: name.trim(), stateCode },
        items: items.map((i) => ({ variantId: i.variant.id, quantity: i.quantity })),
        discountBp,
        payments: [{ method, amount: total - second }, ...(second ? [{ method: secondMethod, amount: second }] : [])],
      }));
    } catch (e) { setError((e as Error).message); }
    setConfirming(false);
    setSaving(false);
  }

  function reset() {
    changeMobile('');
    setItems([]);
    setDiscount('');
    setSplitAmount('');
    setMethod('cash');
    setSearch('');
    setBill(null);
    setRequestKey(crypto.randomUUID());
  }

  async function open(id: string) {
    try { setBill({ ...(await api(`/bills/${id}`)), old: true }); } catch (e) { setError((e as Error).message); }
  }

  if (bill) {
    return (
      <>
        <div className="page-head no-print">
          <h1>{bill.old ? bill.invoice_no : 'Bill saved ✓'}</h1>
          {bill.old
            ? <button className="plain" onClick={() => setBill(null)}>Back to billing</button>
            : <button className="plain" onClick={reset}>New bill</button>}
          <button onClick={() => window.print()}>Print invoice</button>
        </div>
        <Invoice bill={bill} paper={me.shop.receipt_paper} />
      </>
    );
  }

  return (
    <div className="billing">
      <div>
        <form onSubmit={scanned}>
          <input
            autoFocus ref={scan} className="search" value={search} aria-label="Scan barcode or search"
            placeholder="Scan a barcode or search products" onChange={(e) => setSearch(e.target.value)}
          />
        </form>
        <div className="chips">
          {['All', ...categories].map((c) => (
            <button key={c} className={c === category ? 'chip on' : 'chip'} onClick={() => setCategory(c)}>{c}</button>
          ))}
        </div>
        <div className="tiles">
          {shown.map((v) => (
            <button key={v.id} className="tile" onClick={() => add(v)}>
              <strong>{v.name}</strong>
              <small>{[v.size, v.colour].filter(Boolean).join(' · ') || v.category}</small>
              <span className="price">{rupees(v.price)}</span>
              <small className={v.stock <= 3 ? 'warn' : 'muted'}>{v.stock} in stock</small>
            </button>
          ))}
          {!shown.length && <p className="muted">No products match.</p>}
        </div>
      </div>

      <section className="cart">
        <input
          inputMode="numeric" placeholder="Customer mobile number" aria-label="Customer mobile number"
          value={mobile} onChange={(e) => changeMobile(e.target.value)}
        />
        {matches.length > 0 && (
          <ul className="matches">
            {matches.map((c) => (
              <li key={c.id}><button className="plain" onClick={() => choose(c)}>{c.mobile} · {c.name}</button></li>
            ))}
          </ul>
        )}
        {customer ? (
          <div className="customer">
            <strong>{customer.name}</strong>
            <button className="link" onClick={() => setEdit(customer)}>Edit</button>
            {history.length > 0 && (
              <details>
                <summary>{history.length} previous {history.length === 1 ? 'order' : 'orders'}</summary>
                {history.map((h) => (
                  <div key={h.id}>
                    <button className="link" onClick={() => open(h.id)}>{h.invoice_no}</button> {rupees(h.total)}
                    {h.status === 'cancelled' && ' (cancelled)'}
                  </div>
                ))}
              </details>
            )}
          </div>
        ) : mobile.length === 10 && !matches.some((c) => c.mobile === mobile) && (
          <>
            <span className="badge">New Customer</span>
            <input placeholder="Customer name" aria-label="Customer name" value={name} onChange={(e) => setName(e.target.value)} />
            <details>
              <summary>From another state?</summary>
              <label>State code
                <input inputMode="numeric" value={stateCode} onChange={(e) => setStateCode(e.target.value.replace(/\D/g, '').slice(0, 2))} />
              </label>
            </details>
          </>
        )}

        <div className="lines">
          {items.map(({ variant: v, quantity }) => (
            <div className="line" key={v.id}>
              <div>
                {variantName(v)}
                <br />
                <small className={quantity > v.stock ? 'warn' : 'muted'}>
                  {rupees(v.price)} each{quantity > v.stock && ` · only ${v.stock} in stock`}
                </small>
              </div>
              <div className="stepper">
                <button aria-label={`One less ${variantName(v)}`} onClick={() => setQuantity(v, quantity - 1)}>−</button>
                <span>{quantity}</span>
                <button aria-label={`One more ${variantName(v)}`} onClick={() => setQuantity(v, quantity + 1)}>+</button>
              </div>
              <strong>{rupees(v.price * quantity)}</strong>
            </div>
          ))}
          {!items.length && <p className="muted empty">Scan or tap a product to start the bill.</p>}
        </div>

        {items.length > 0 && (
          <>
            <label className="inline">Discount %
              <input className="qty" type="number" min={0} max={100} step="0.5" value={discount} onChange={(e) => setDiscount(e.target.value)} />
            </label>
            {quote && (
              <dl className="totals">
                <dt>Subtotal</dt><dd>{rupees(quote.totals.subtotal)}</dd>
                {quote.totals.discount > 0 && <><dt>Discount</dt><dd>−{rupees(quote.totals.discount)}</dd></>}
                {me.shop.gst_scheme === 'regular' && (
                  <>
                    <dt>GST{me.shop.prices_include_gst ? ' (included)' : ''}</dt>
                    <dd>{rupees(quote.totals.cgst + quote.totals.sgst + quote.totals.igst)}</dd>
                  </>
                )}
                <dt className="big">Total</dt><dd className="big">{rupees(total)}</dd>
              </dl>
            )}
            <div className="segmented">
              {METHODS.map(([value, label]) => (
                <button key={value} className={method === value ? 'on' : ''} onClick={() => setMethod(value)}>{label}</button>
              ))}
            </div>
            <details>
              <summary>Split payment</summary>
              <div className="row">
                <label>Amount paid another way (₹)
                  <input type="number" min={0} value={splitAmount} onChange={(e) => setSplitAmount(e.target.value)} />
                </label>
                <select aria-label="Second payment method" value={secondMethod} onChange={(e) => setSecondMethod(e.target.value)}>
                  {METHODS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
            </details>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="wide" disabled={!quote} onClick={review}>
          {quote ? `Charge ${rupees(total)}` : 'Complete bill'}
        </button>
      </section>

      {confirming && (
        <Modal title="Check before saving" onClose={() => setConfirming(false)} onSubmit={complete}>
          <p className="big">{name.trim()}<br />{mobile}</p>
          <p>{rupees(total)} by {method.toUpperCase()}{second > 0 && ` and ${secondMethod.toUpperCase()}`}</p>
          <button autoFocus className="wide" disabled={saving}>{saving ? 'Saving…' : 'Confirm and save bill'}</button>
        </Modal>
      )}
      {edit && (
        <Modal title="Customer details" onClose={() => setEdit(null)} onSubmit={saveCustomer}>
          {(['name', 'mobile', 'email', 'address'] as const).map((field) => (
            <label key={field}>{{ name: 'Name', email: 'Email', address: 'Address', mobile: 'Mobile' }[field]}
              <input value={edit[field]} disabled={field === 'mobile' && me.user.role !== 'owner'}
                onChange={(e) => setEdit({ ...edit, [field]: e.target.value })} />
            </label>
          ))}
          {error && <p className="error" role="alert">{error}</p>}
          <button>Save details</button>
        </Modal>
      )}
    </div>
  );
}
