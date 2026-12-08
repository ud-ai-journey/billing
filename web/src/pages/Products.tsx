// Products and stock: add, edit, receive, correct, label and import.
import { Download, FileSpreadsheet, History, Package, Pencil, Plus, Printer, Tags, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  api, dateTime, fileToBase64, go, has, PRODUCT_PAGE, rupees, toPaise, useLoad, variantName, type Me, type Variant,
} from '../lib.ts';
import { Badge, Barcode, Button, Card, Choice, Chips, Empty, Field, Modal, PageHeader, Printable, Problem, SearchBox, Swatch, toast, useAction } from '../ui.tsx';

type Labels = { variant: Variant; copies: number }[];
type Dialog = { kind: 'add' | 'import' } | { kind: 'item' | 'stock'; variant: Variant } | { kind: 'labels'; items: Labels };

export function Products({ me, filterFromLink }: { me: Me; filterFromLink: string }) {
  const owner = me.user.role === 'owner';
  const canReceive = owner || me.shop.cashier_can_receive_stock;
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState(filterFromLink === 'low' ? 'low' : '');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [extra, setExtra] = useState<Variant[]>([]);
  const query = new URLSearchParams({ q: search.trim(), filter });
  const { data, error, reload } = useLoad<Variant[]>(`/variants?${query}`, search ? 180 : 0);
  const { run } = useAction();
  useEffect(() => setExtra([]), [search, filter, data]);
  const list = [...(data ?? []), ...extra];
  const labels = has(me, 'labels');
  const close = () => setDialog(null);
  const done = () => { close(); reload(); };

  return (
    <>
      <PageHeader title="Products & stock" about="What you sell, how many you have, and their barcodes.">
        {labels && list.length > 0 && <Button tone="soft" icon={Tags} onClick={() => setDialog({ kind: 'labels', items: list.map((variant) => ({ variant, copies: 1 })) })}>Labels for this list</Button>}
        {owner && <Button tone="soft" icon={FileSpreadsheet} onClick={() => setDialog({ kind: 'import' })}>Import from Excel</Button>}
        {owner && <Button icon={Plus} onClick={() => setDialog({ kind: 'add' })}>Add product</Button>}
      </PageHeader>
      <div className="row between">
        <SearchBox value={search} onChange={setSearch} placeholder="Search by name or barcode" />
        <Chips value={filter} onChange={setFilter} options={[{ value: '', label: 'All' }, { value: 'low', label: 'Running low' }, { value: 'out', label: 'Out of stock' }]} />
      </div>
      <Problem>{error}</Problem>
      <Card pad={false}>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Product</th><th className="hide-small">Barcode</th><th className="num">Price</th><th>In stock</th><th></th></tr></thead>
            <tbody>
              {list.map((v) => (
                <tr key={v.id}>
                  <td>
                    <div className="cell-main"><Swatch name={v.name} group={v.category} />
                      <div><strong>{v.name}</strong><small>{[v.size, v.colour, v.category].filter(Boolean).join(' · ')}</small></div></div>
                  </td>
                  <td className="hide-small"><Barcode value={v.barcode} height={28} width={1.2} /></td>
                  <td className="num"><strong>{rupees(v.price)}</strong></td>
                  <td><Badge tone={v.stock <= 0 ? 'red' : v.stock <= v.reorder_level ? 'amber' : 'green'}>{v.stock} {v.stock === 1 ? 'piece' : 'pieces'}</Badge></td>
                  <td>
                    <div className="row end" style={{ gap: 6, flexWrap: 'nowrap' }}>
                      {canReceive && <Button tone="soft" size="sm" icon={Plus} onClick={() => setDialog({ kind: 'stock', variant: v })}>Stock</Button>}
                      {labels && <Button tone="soft" size="sm" icon={Printer} onClick={() => setDialog({ kind: 'labels', items: [{ variant: v, copies: Math.max(1, v.stock) }] })}>Label</Button>}
                      {owner && <Button tone="ghost" size="sm" icon={Pencil} onClick={() => setDialog({ kind: 'item', variant: v })}>Edit</Button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data && !list.length && (
          <Empty icon={Package} title={search || filter ? 'Nothing matches' : 'Add your first product'}
            text={search || filter ? 'Try another word or choose "All".' : 'A barcode is made for you automatically. Have many products? Import them from Excel.'}>
            {owner && !search && !filter && <Button icon={Plus} onClick={() => setDialog({ kind: 'add' })}>Add product</Button>}
          </Empty>
        )}
      </Card>
      {data?.length === PRODUCT_PAGE && (extra.length === 0 || extra.length % PRODUCT_PAGE === 0) && (
        <Button tone="soft" onClick={() => run(async () => { query.set('offset', String(list.length)); setExtra([...extra, ...(await api(`/variants?${query}`))]); })}>Show more</Button>
      )}

      {dialog?.kind === 'add' && <AddProduct me={me} onClose={close} onSaved={(items) => { reload(); if (items.length && labels) setDialog({ kind: 'labels', items }); else close(); }} />}
      {dialog?.kind === 'stock' && (
        <StockDialog variant={dialog.variant} owner={owner} onClose={close}
          onSaved={(received) => { reload(); if (received && labels) setDialog({ kind: 'labels', items: [{ variant: dialog.variant, copies: received }] }); else close(); }} />
      )}
      {dialog?.kind === 'item' && <EditItem me={me} variant={dialog.variant} onClose={close} onSaved={done} />}
      {dialog?.kind === 'import' && <Import onClose={close} onSaved={done} />}
      {dialog?.kind === 'labels' && <LabelDialog me={me} items={dialog.items} onClose={close} />}
    </>
  );
}

function TaxSelect({ me, value, onChange }: { me: Me; value: string; onChange: (v: string) => void }) {
  const groups = new Map<string, { names: string[]; rates: number[] }>();
  for (const r of me.taxRules) {
    const g = groups.get(r.hsn_code) ?? { names: [], rates: [] };
    g.names.push(r.name.replace(/\s*\(.*\)$/, ''));
    g.rates.push(r.rate_bp / 100);
    groups.set(r.hsn_code, g);
  }
  return (
    <select required value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose…</option>
      {[...groups].map(([hsn, g]) => (
        <option key={hsn} value={hsn}>{g.names[0] || `HSN ${hsn}`} · HSN {hsn} · {[...new Set(g.rates)].join('% / ')}%</option>
      ))}
    </select>
  );
}

const blank = () => ({ size: '', colour: '', price: '', cost: '', quantity: '', barcode: '' });

function AddProduct({ me, onClose, onSaved }: { me: Me; onClose: () => void; onSaved: (labels: Labels) => void }) {
  const [form, setForm] = useState({ name: '', category: '', hsnCode: '' });
  const [rows, setRows] = useState([blank()]);
  const categories = useLoad<string[]>('/categories');
  const { busy, run } = useAction();
  const set = (i: number, key: keyof ReturnType<typeof blank>, value: string) => setRows(rows.map((r, n) => (n === i ? { ...r, [key]: value } : r)));

  const save = () => run(async () => {
    const saved = await api<{ variants: { barcode: string }[] }>('/products', {
      ...form,
      variants: rows.map((r) => ({ size: r.size, colour: r.colour, barcode: r.barcode, price: toPaise(r.price), cost: toPaise(r.cost), quantity: Number(r.quantity || 0) })),
    });
    const created = (await Promise.all(saved.variants.map((v) => api<Variant[]>(`/variants?${new URLSearchParams({ q: v.barcode })}`)))).flat();
    onSaved(created.filter((v) => v.stock > 0).map((variant) => ({ variant, copies: variant.stock })));
  }, 'Product saved');

  return (
    <Modal wide title="Add a product" about="One product can have several sizes or colours, each with its own barcode." onClose={onClose} onSubmit={save}
      footer={<><Button tone="soft" onClick={onClose}>Close</Button><Button type="submit" disabled={busy}>Save product</Button></>}>
      <div className="row">
        <Field label="Product name" grow><input autoFocus required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Cotton Kurti" /></Field>
        <Field label="Category"><input required list="cats" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="e.g. Kurtis" /></Field>
        <Field label="Tax group" grow><TaxSelect me={me} value={form.hsnCode} onChange={(hsnCode) => setForm({ ...form, hsnCode })} /></Field>
      </div>
      <datalist id="cats">{categories.data?.map((c) => <option key={c} value={c} />)}</datalist>
      {rows.map((r, i) => (
        <div className="row" key={i} style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          <Field label="Size"><input value={r.size} onChange={(e) => set(i, 'size', e.target.value)} placeholder="optional" /></Field>
          <Field label="Colour"><input value={r.colour} onChange={(e) => set(i, 'colour', e.target.value)} placeholder="optional" /></Field>
          <Field label="Selling price ₹"><input required type="number" min="0.01" step="0.01" value={r.price} onChange={(e) => set(i, 'price', e.target.value)} /></Field>
          <Field label="Your cost ₹"><input type="number" min="0" step="0.01" value={r.cost} onChange={(e) => set(i, 'cost', e.target.value)} placeholder="optional" /></Field>
          <Field label="How many now"><input type="number" min="0" step="1" value={r.quantity} onChange={(e) => set(i, 'quantity', e.target.value)} placeholder="0" /></Field>
          <Field label="Barcode"><input value={r.barcode} onChange={(e) => set(i, 'barcode', e.target.value)} placeholder="Made for you" /></Field>
          {rows.length > 1 && <Button tone="ghost" size="sm" icon={Trash2} aria-label="Remove this row" onClick={() => setRows(rows.filter((_, n) => n !== i))} />}
        </div>
      ))}
      <div><Button tone="soft" size="sm" icon={Plus} onClick={() => setRows([...rows, { ...rows[rows.length - 1], barcode: '' }])}>Another size or colour</Button></div>
    </Modal>
  );
}

function StockDialog({ variant, owner, onClose, onSaved }: { variant: Variant; owner: boolean; onClose: () => void; onSaved: (received: number) => void }) {
  const [mode, setMode] = useState<'receive' | 'count' | 'damaged'>('receive');
  const [number, setNumber] = useState('');
  const [reason, setReason] = useState('');
  const history = useLoad<any[]>(owner ? `/variants/${variant.id}/history` : null);
  const { busy, run } = useAction();
  const kinds: Record<string, string> = { receipt: 'Received', sale: 'Sold', cancel: 'Bill cancelled', adjustment: 'Count corrected', return: 'Returned', damaged: 'Damaged' };

  const save = () => run(async () => {
    const n = Number(number);
    if (mode === 'receive') await api('/stock', { variantId: variant.id, quantity: n, note: reason });
    else await api('/stock/adjust', { variantId: variant.id, reason, ...(mode === 'count' ? { counted: n } : { damaged: n }) });
    onSaved(mode === 'receive' ? n : 0);
  }, 'Stock updated');

  return (
    <Modal title={variantName(variant)} about={`${variant.stock} in stock now`} onClose={onClose} onSubmit={save}
      footer={<><Button tone="soft" onClick={onClose}>Close</Button><Button type="submit" disabled={busy}>Save</Button></>}>
      {owner && <Choice value={mode} onChange={(m) => { setMode(m); setNumber(''); }} options={[
        { value: 'receive', label: 'New stock' }, { value: 'count', label: 'Recount' }, { value: 'damaged', label: 'Damaged' },
      ]} />}
      <Field label={{ receive: 'How many arrived?', count: 'How many are on the shelf?', damaged: 'How many are damaged?' }[mode]}>
        <input autoFocus required type="number" min={mode === 'count' ? 0 : 1} step="1" value={number} onChange={(e) => setNumber(e.target.value)} />
      </Field>
      <Field label={mode === 'receive' ? 'Note (optional)' : 'Reason'}>
        <input required={mode !== 'receive'} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={mode === 'receive' ? 'e.g. supplier name' : 'e.g. monthly count'} />
      </Field>
      {owner && history.data && history.data.length > 0 && (
        <details>
          <summary><History size={14} /> <small>Stock history</small></summary>
          {history.data.map((h, i) => (
            <div className="line-item" key={i}>
              <div><strong>{kinds[h.kind]}{h.invoice_no ? ` · ${h.invoice_no}` : ''}</strong><small>{dateTime(h.created_at)} · {h.by}{h.reason ? ` · ${h.reason}` : ''}</small></div>
              <Badge tone={h.quantity_change > 0 ? 'green' : 'grey'}>{h.quantity_change > 0 ? '+' : ''}{h.quantity_change}</Badge>
            </div>
          ))}
        </details>
      )}
    </Modal>
  );
}

function EditItem({ me, variant, onClose, onSaved }: { me: Me; variant: Variant; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    name: variant.name, category: variant.category, hsnCode: variant.hsn_code, size: variant.size, colour: variant.colour,
    price: String(variant.price / 100), cost: String((variant.cost ?? 0) / 100), reorderLevel: String(variant.reorder_level),
  });
  const [removing, setRemoving] = useState(false);
  const { busy, run } = useAction();
  const input = (key: keyof typeof f, label: string, type = 'text') => (
    <Field label={label}><input required={!['size', 'colour', 'cost'].includes(key)} type={type} min={type === 'number' ? 0 : undefined} step={type === 'number' ? '0.01' : undefined}
      value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} /></Field>
  );
  return (
    <Modal title="Edit product" about={`Barcode ${variant.barcode}. Old bills do not change.`} onClose={onClose}
      onSubmit={() => run(async () => {
        await api(`/variants/${variant.id}`, { ...f, price: toPaise(f.price), cost: toPaise(f.cost), reorderLevel: Number(f.reorderLevel) });
        onSaved();
      }, 'Saved')}
      footer={<>
        {removing
          ? <Button tone="danger" disabled={busy} onClick={() => run(async () => { await api(`/variants/${variant.id}/remove`, {}); onSaved(); }, 'Removed from sale')}>Yes, stop selling it</Button>
          : <Button tone="danger" icon={Trash2} onClick={() => setRemoving(true)}>Stop selling</Button>}
        <span style={{ marginRight: 'auto' }} />
        <Button tone="soft" onClick={onClose}>Close</Button><Button type="submit" disabled={busy}>Save</Button></>}>
      {input('name', 'Product name (all sizes)')}
      <div className="row">{input('category', 'Category')}{input('size', 'Size')}{input('colour', 'Colour')}</div>
      <Field label="Tax group"><TaxSelect me={me} value={f.hsnCode} onChange={(hsnCode) => setF({ ...f, hsnCode })} /></Field>
      <div className="row">{input('price', 'Selling price ₹', 'number')}{input('cost', 'Your cost ₹', 'number')}{input('reorderLevel', 'Warn me when stock is', 'number')}</div>
    </Modal>
  );
}

function Import({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [file, setFile] = useState('');
  const [check, setCheck] = useState<any>(null);
  const { busy, run } = useAction();

  const choose = (chosen: File | undefined) => chosen && run(async () => {
    setCheck(null);
    const data = await fileToBase64(chosen);
    setFile(data);
    setCheck(await api('/import', { file: data }));
  });
  const ready = check && !check.errors.length && check.items > 0;

  return (
    <Modal title="Import products from Excel" about="Add hundreds of products at once. Nothing is saved until every row is correct." onClose={onClose}
      onSubmit={() => ready && run(async () => {
        const result = await api('/import', { file, apply: true });
        toast(`${result.items} items imported`);
        onSaved();
      })}
      footer={<><Button tone="soft" onClick={onClose}>Close</Button><Button type="submit" disabled={!ready || busy}>{ready ? `Import ${check.items} items` : 'Import'}</Button></>}>
      <p><strong>1.</strong> Download the template and fill one row for each size or colour.</p>
      <div><a className="btn soft" href="/api/import/template" download><Download size={18} />Download template</a></div>
      <p><strong>2.</strong> Choose your filled file.</p>
      <input type="file" accept=".xlsx" aria-label="Excel file" onChange={(e) => choose(e.target.files?.[0])} />
      {busy && <p>Checking…</p>}
      {check?.errors.length > 0 && <div className="problem" style={{ flexDirection: 'column' }}><strong>Please fix these rows and choose the file again:</strong>{check.errors.map((e: string) => <span key={e}>{e}</span>)}</div>}
      {ready && <p className="note info">Ready: {check.products} products, {check.items} items, {check.stockAdded} pieces of stock. A barcode you already use updates that item and adds its stock.</p>}
    </Modal>
  );
}

function LabelDialog({ me, items, onClose }: { me: Me; items: Labels; onClose: () => void }) {
  const [list, setList] = useState(items);
  const [size, setSize] = useState(me.shop.label_paper);
  const total = list.reduce((n, i) => n + i.copies, 0);
  return (
    <>
      <Modal wide title="Print barcode labels" about="Set how many of each, then print. Stick them on and just scan to sell." onClose={onClose} onSubmit={() => window.print()}
        footer={<><Button tone="soft" onClick={onClose}>Close</Button><Button type="submit" icon={Printer} disabled={!total || total > 2000}>Print {total} labels</Button></>}>
        <Field label="Label paper">
          <Choice value={size} onChange={setSize} options={[{ value: '50x30', label: 'Roll 50×30 mm' }, { value: '38x25', label: 'Roll 38×25 mm' }, { value: 'a4', label: 'A4 sticker sheet' }]} />
        </Field>
        {list.map((item, i) => (
          <div className="line-item" key={item.variant.id}>
            <span>{variantName(item.variant)}</span>
            <input style={{ width: 90 }} type="number" min={0} max={500} aria-label={`Labels for ${variantName(item.variant)}`} value={item.copies}
              onChange={(e) => setList(list.map((x, n) => (n === i ? { ...x, copies: Math.min(500, Math.max(0, Math.floor(Number(e.target.value)))) } : x)))} />
          </div>
        ))}
        {total > 2000 && <Problem>Print at most 2,000 labels at a time.</Problem>}
        <Printable page={size}>
          <div className={size === 'a4' ? 'sheet' : 'labels'}>
            {list.flatMap(({ variant: v, copies }) =>
              Array.from({ length: Math.min(copies, 2000) }, (_, i) => (
                <div className={size === '38x25' ? 'label small' : 'label'} key={`${v.id}-${i}`}>
                  <strong>{me.shop.name}</strong>
                  <span>{variantName(v)}</span>
                  <strong>{rupees(v.price)}</strong>
                  <Barcode value={v.barcode} height={size === '50x30' ? 34 : 24} width={size === '38x25' ? 1.1 : 1.4} />
                </div>
              )),
            )}
          </div>
        </Printable>
      </Modal>
    </>
  );
}
