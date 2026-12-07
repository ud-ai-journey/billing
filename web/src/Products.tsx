import { useEffect, useState } from 'react';
import { api, PRODUCT_PAGE, rupees, toPaise, variantName, variantsPath, type Me, type Variant } from './api.ts';
import { Barcode, Modal } from './ui.tsx';

const emptyRow = () => ({ size: '', colour: '', price: '', barcode: '', quantity: '' });

type Dialog =
  | { kind: 'add' }
  | { kind: 'stock' | 'price' | 'remove'; variant: Variant }
  | { kind: 'labels'; items: { variant: Variant; copies: number }[] };

export function Products({ me }: { me: Me }) {
  const owner = me.user.role === 'owner';
  const [variants, setVariants] = useState<Variant[]>([]);
  const [search, setSearch] = useState('');
  const [more, setMore] = useState(false);
  const [categories, setCategories] = useState<string[]>([]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [value, setValue] = useState('');
  const [form, setForm] = useState({ name: '', category: '', hsnCode: '' });
  const [lines, setLines] = useState([emptyRow()]);
  const [error, setError] = useState('');

  const load = async (offset = 0) => {
    try {
      const page = await api<Variant[]>(variantsPath(search, '', offset));
      setVariants((current) => (offset ? [...current, ...page] : page));
      setMore(page.length === PRODUCT_PAGE);
      setCategories(await api<string[]>('/categories'));
    } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => {
    const timer = setTimeout(load, search ? 200 : 0);
    return () => clearTimeout(timer);
  }, [search]);

  const close = () => { setDialog(null); setError(''); };
  const show = (next: Dialog, initial = '') => { setError(''); setValue(initial); setDialog(next); };
  const printLabels = (items: { variant: Variant; copies: number }[]) => show({ kind: 'labels', items });

  const attempt = async (work: () => Promise<unknown>) => {
    setError('');
    try { await work(); await load(); } catch (e) { setError((e as Error).message); }
  };

  function saveProduct() {
    attempt(async () => {
      const saved = await api<{ variants: { barcode: string }[] }>('/products', {
        ...form,
        variants: lines.map((l) => ({
          size: l.size, colour: l.colour, barcode: l.barcode, price: toPaise(l.price), quantity: Number(l.quantity || 0),
        })),
      });
      const created = (await Promise.all(saved.variants.map((v) => api<Variant[]>(variantsPath(v.barcode)))))
        .flat()
        .filter((v) => v.stock > 0);
      setForm({ name: '', category: '', hsnCode: '' });
      setLines([emptyRow()]);
      if (created.length) printLabels(created.map((v) => ({ variant: v, copies: v.stock })));
      else setDialog(null);
    });
  }

  function receiveStock(variant: Variant) {
    const quantity = Number(value);
    attempt(async () => {
      await api('/stock', { variantId: variant.id, quantity });
      printLabels([{ variant, copies: quantity }]);
    });
  }

  const hsnCodes = [...new Set(me.taxRules.map((r) => r.hsn_code))];

  return (
    <>
      <div className="page-head no-print">
        <h1>Products</h1>
        <button
          className="plain"
          disabled={!variants.length}
          onClick={() => printLabels(variants.map((variant) => ({ variant, copies: 1 })))}
        >
          Print labels for this list
        </button>
        {owner && <button onClick={() => show({ kind: 'add' })}>+ Add product</button>}
      </div>
      <section className="no-print">
        <input className="search" placeholder="Search by name or barcode" aria-label="Search products"
          value={search} onChange={(e) => setSearch(e.target.value)} />
        {error && !dialog && <p className="error" role="alert">{error}</p>}
        <table>
          <thead><tr><th>Product</th><th>Barcode</th><th>Price</th><th>Stock</th><th></th></tr></thead>
          <tbody>
            {variants.map((v) => (
              <tr key={v.id}>
                <td><strong>{v.name}</strong><br /><small>{[v.size, v.colour, v.category].filter(Boolean).join(' · ')}</small></td>
                <td><Barcode value={v.barcode} height={32} width={1.4} /></td>
                <td>{rupees(v.price)}</td>
                <td><span className={v.stock <= 3 ? 'pill low' : 'pill'}>{v.stock}</span></td>
                <td className="actions">
                  <button className="plain small" onClick={() => printLabels([{ variant: v, copies: Math.max(1, v.stock) }])}>Print labels</button>
                  {owner && (
                    <>
                      <button className="plain small" onClick={() => show({ kind: 'stock', variant: v })}>Add stock</button>
                      <button className="link" onClick={() => show({ kind: 'price', variant: v }, String(v.price / 100))}>Price</button>
                      <button className="link" onClick={() => show({ kind: 'remove', variant: v })}>Remove</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
            {!variants.length && <tr><td colSpan={5} className="muted">No products found</td></tr>}
          </tbody>
        </table>
        {more && <button className="plain" onClick={() => load(variants.length)}>Show more</button>}
      </section>

      {dialog?.kind === 'add' && (
        <Modal title="Add product" onClose={close} onSubmit={saveProduct}>
          <div className="row">
            <label className="grow">Product name<input autoFocus required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label>Category<input required list="categories" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} /></label>
            <label>HSN code<input required list="hsn" value={form.hsnCode} onChange={(e) => setForm({ ...form, hsnCode: e.target.value })} /></label>
            <datalist id="categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
            <datalist id="hsn">{hsnCodes.map((h) => <option key={h} value={h} />)}</datalist>
          </div>
          {lines.map((line, i) => (
            <div className="row variant-row" key={i}>
              {(['size', 'colour', 'price', 'quantity', 'barcode'] as const).map((field) => (
                <label key={field}>
                  {{ size: 'Size', colour: 'Colour', price: 'Price (₹)', quantity: 'Stock', barcode: 'Existing barcode' }[field]}
                  <input
                    required={field === 'price'}
                    type={field === 'price' || field === 'quantity' ? 'number' : 'text'}
                    min={0}
                    step={field === 'price' ? '0.01' : undefined}
                    placeholder={field === 'barcode' ? 'Auto' : ''}
                    value={line[field]}
                    onChange={(e) => setLines(lines.map((l, n) => (n === i ? { ...l, [field]: e.target.value } : l)))}
                  />
                </label>
              ))}
            </div>
          ))}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="row">
            <button type="button" className="plain" onClick={() => setLines([...lines, { ...lines[lines.length - 1], barcode: '' }])}>
              + Another size or colour
            </button>
            <button>Save product</button>
          </div>
        </Modal>
      )}

      {dialog?.kind === 'stock' && (
        <Modal title={`Add stock: ${variantName(dialog.variant)}`} onClose={close} onSubmit={() => receiveStock(dialog.variant)}>
          <label>How many arrived?<input autoFocus required type="number" min={1} value={value} onChange={(e) => setValue(e.target.value)} /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button>Save and print labels</button>
        </Modal>
      )}

      {dialog?.kind === 'price' && (
        <Modal
          title={`New price: ${variantName(dialog.variant)}`}
          onClose={close}
          onSubmit={() => attempt(async () => {
            await api(`/variants/${dialog.variant.id}/price`, { price: toPaise(value) });
            setDialog(null);
          })}
        >
          <label>Price (₹)<input autoFocus required type="number" min={1} step="0.01" value={value} onChange={(e) => setValue(e.target.value)} /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button>Save price</button>
        </Modal>
      )}

      {dialog?.kind === 'remove' && (
        <Modal
          title={`Stop selling ${variantName(dialog.variant)}?`}
          onClose={close}
          onSubmit={() => attempt(async () => {
            await api(`/variants/${dialog.variant.id}/remove`, {});
            setDialog(null);
          })}
        >
          <p>Past bills are kept.</p>
          {error && <p className="error" role="alert">{error}</p>}
          <button>Remove product</button>
        </Modal>
      )}

      {dialog?.kind === 'labels' && (
        <Modal title="Barcode labels" onClose={close} onSubmit={() => window.print()}>
          <div className="no-print">
            {dialog.items.map((item, i) => (
              <label className="copies" key={item.variant.id}>
                {variantName(item.variant)}
                <input
                  className="qty" type="number" min={0} max={500} value={item.copies}
                  onChange={(e) => {
                    const copies = Math.min(500, Math.max(0, Math.floor(Number(e.target.value))));
                    setDialog({ kind: 'labels', items: dialog.items.map((x, n) => (n === i ? { ...x, copies } : x)) });
                  }}
                />
              </label>
            ))}
            <button className="wide">Print {dialog.items.reduce((n, i) => n + i.copies, 0)} labels</button>
          </div>
          <div className={`labels printable labels-${me.shop.label_paper}`}>
            <style>{me.shop.label_paper === 'roll' ? '@page { size: 50mm 30mm; margin: 0; }' : '@page { size: A4; margin: 8mm; }'}</style>
            {dialog.items.flatMap(({ variant: v, copies }) =>
              Array.from({ length: copies }, (_, i) => (
                <div className="label" key={`${v.id}-${i}`}>
                  <strong>{me.shop.name}</strong>
                  <span>{variantName(v)}</span>
                  <strong>{rupees(v.price)}</strong>
                  <Barcode value={v.barcode} />
                </div>
              )),
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
