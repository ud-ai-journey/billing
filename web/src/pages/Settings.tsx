import { Download, Plus, Trash2, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, dateTime, go, rupees, toPaise, useLoad, type Me, type Module, type Shop } from '../lib.ts';
import { Badge, Button, Card, Chips, Choice, Field, Modal, PageHeader, StateSelect, Switch, toast, useAction } from '../ui.tsx';

const TABS = [
  { value: 'shop', label: 'Shop details' },
  { value: 'billing', label: 'Billing & printing' },
  { value: 'tax', label: 'Tax rates' },
  { value: 'people', label: 'People & permissions' },
  { value: 'features', label: 'Features' },
  { value: 'stitching', label: 'Measurements' },
  { value: 'data', label: 'Backup & password' },
];

const COLOURS = ['#7a2e5f', '#1f5f8b', '#1e6b52', '#a03a2e', '#5b3f99', '#8a5a14', '#2f2f35'];

export function Settings({ me, tab, reload }: { me: Me; tab: string; reload: () => Promise<void> }) {
  const current = TABS.some((t) => t.value === tab) ? tab : 'shop';
  const owner = me.user.role === 'owner';
  const [shop, setShop] = useState<Shop>(me.shop);
  const { busy, run } = useAction();
  useEffect(() => setShop(me.shop), [me.shop]);
  const set = <K extends keyof Shop>(key: K, value: Shop[K]) => setShop((s) => ({ ...s, [key]: value }));
  const dirty = JSON.stringify(shop) !== JSON.stringify(me.shop);
  const save = (patch: Partial<Shop> = {}) => run(async () => { await api('/settings', { ...shop, ...patch }); await reload(); }, 'Saved');

  if (!owner) {
    return (
      <>
        <PageHeader title="My account" about="Change your password." />
        <Password />
      </>
    );
  }

  const text = (key: 'name' | 'address' | 'phone' | 'gstin' | 'invoice_prefix' | 'footer_note', label: string, hint?: string, max = 200) => (
    <Field label={label} hint={hint}><input value={shop[key]} maxLength={max} onChange={(e) => set(key, e.target.value)} /></Field>
  );
  const saveBar = ['shop', 'billing', 'features', 'people'].includes(current) && (
    <div className="row end"><Button size="lg" disabled={!dirty || busy} onClick={() => save()}>{dirty ? 'Save changes' : 'Saved'}</Button></div>
  );

  async function chooseLogo(file?: File) {
    if (!file) return;
    // Shrink the picture so bills stay light.
    const image = await createImageBitmap(file).catch(() => null);
    if (!image) return toast('That file is not a picture', true);
    const scale = Math.min(1, 360 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    set('logo', canvas.toDataURL('image/png'));
  }

  return (
    <>
      <PageHeader title="Settings" about="Set once. Change whenever you need." />
      <Chips value={current} onChange={(v) => go(`settings/${v}`)} options={TABS} />

      {current === 'shop' && (
        <Card title="What is printed on your bills">
          <div className="form">
            <div className="row">{text('name', 'Shop name', undefined, 100)}{text('phone', 'Phone', undefined, 20)}</div>
            {text('address', 'Address', undefined, 400)}
            <div className="row">
              <Field label="State"><StateSelect value={shop.state_code} onChange={(v) => set('state_code', v)} /></Field>
              <Field label="GST">
                <select value={shop.gst_scheme} onChange={(e) => set('gst_scheme', e.target.value as Shop['gst_scheme'])}>
                  <option value="regular">Registered (regular)</option>
                  <option value="composition">Registered (composition)</option>
                  <option value="none">Not registered / GST off</option>
                </select>
              </Field>
              {text('gstin', 'GSTIN', undefined, 15)}
            </div>
            {text('footer_note', 'Message at the bottom of bills')}
            <Field label="Logo" hint="Shown in the app and on bills.">
              <div className="row" style={{ alignItems: 'center' }}>
                {shop.logo && <img src={shop.logo} alt="Your logo" style={{ maxHeight: 48, maxWidth: 160 }} />}
                <input type="file" accept="image/png,image/jpeg,image/webp" style={{ maxWidth: 320 }} onChange={(e) => chooseLogo(e.target.files?.[0])} />
                {shop.logo && <Button tone="ghost" size="sm" onClick={() => set('logo', '')}>Remove</Button>}
              </div>
            </Field>
            <Field label="App colour">
              <div className="row" style={{ alignItems: 'center' }}>
                {COLOURS.map((c) => (
                  <button type="button" key={c} aria-label={`Use colour ${c}`} aria-pressed={shop.brand_color === c} onClick={() => set('brand_color', c)}
                    style={{ width: 36, height: 36, borderRadius: 12, background: c, border: shop.brand_color === c ? '3px solid var(--ink)' : '3px solid #fff', boxShadow: '0 0 0 1px var(--line)' }} />
                ))}
                <input type="color" aria-label="Custom colour" value={shop.brand_color} onChange={(e) => set('brand_color', e.target.value)} style={{ width: 56, height: 40, padding: 3 }} />
              </div>
            </Field>
          </div>
        </Card>
      )}

      {current === 'billing' && (
        <Card title="Billing and printing">
          <div className="form">
            <Field label="Are your shelf prices inclusive of GST?">
              <Choice value={shop.prices_include_gst ? 'yes' : 'no'} onChange={(v) => set('prices_include_gst', v === 'yes')}
                options={[{ value: 'yes', label: 'Yes, GST is inside the price' }, { value: 'no', label: 'No, add GST on top' }]} />
            </Field>
            <Field label="Bill paper">
              <Choice value={shop.receipt_paper} onChange={(v) => set('receipt_paper', v)} options={[{ value: '80mm', label: 'Receipt roll (80 mm)' }, { value: 'a4', label: 'Full A4 page' }]} />
            </Field>
            <Field label="Barcode label paper">
              <Choice value={shop.label_paper} onChange={(v) => set('label_paper', v)} options={[{ value: '50x30', label: 'Roll 50×30 mm' }, { value: '38x25', label: 'Roll 38×25 mm' }, { value: 'a4', label: 'A4 sticker sheet' }]} />
            </Field>
            <div className="row">
              {text('invoice_prefix', 'Bill number starts with', 'Up to 4 letters, e.g. INV', 4)}
              <Field label="Returns allowed for (days)" hint="0 means no limit. The owner can always accept.">
                <input type="number" min={0} max={365} value={shop.return_days} onChange={(e) => set('return_days', Number(e.target.value))} />
              </Field>
            </div>
          </div>
        </Card>
      )}

      {current === 'tax' && <TaxRates me={me} reload={reload} onConfirm={(v) => save({ rates_confirmed: v })} />}

      {current === 'people' && (
        <>
          <People me={me} />
          <Card title="What cashiers may do">
            <Field label="Biggest discount a cashier can give (%)">
              <input style={{ maxWidth: 160 }} type="number" min={0} max={100} step="0.5" value={shop.cashier_discount_limit_bp / 100}
                onChange={(e) => set('cashier_discount_limit_bp', Math.round(Number(e.target.value) * 100))} />
            </Field>
            <Switch label="Take returns and exchanges" checked={shop.cashier_can_return} onChange={(v) => set('cashier_can_return', v)} />
            <Switch label="Handle stitching orders" checked={shop.cashier_can_stitch} onChange={(v) => set('cashier_can_stitch', v)} />
            <Switch label="Add new stock" checked={shop.cashier_can_receive_stock} onChange={(v) => set('cashier_can_receive_stock', v)} />
            <p style={{ marginTop: 12 }}><small>Cashiers can never see cost prices, reports or settings, change prices, or cancel bills.</small></p>
          </Card>
        </>
      )}

      {current === 'features' && (
        <Card title="Turn off what you do not use">
          {([
            ['returns', 'Returns and exchanges', 'Take goods back and give store credit or money'],
            ['stitching', 'Stitching orders', 'Measurements, advances and delivery dates'],
            ['labels', 'Barcode labels', 'Print labels for your products'],
            ['whatsapp', 'WhatsApp buttons', 'Open a chat with the bill ready to send'],
          ] as [Module, string, string][]).map(([id, label, hint]) => {
            const licensed = shop.licensed_modules.includes(id);
            return (
              <Switch key={id} label={label} hint={licensed ? hint : 'Not included in your plan'} disabled={!licensed}
                checked={licensed && shop.enabled_modules.includes(id)}
                onChange={(on) => set('enabled_modules', on ? [...shop.enabled_modules, id] : shop.enabled_modules.filter((m) => m !== id))} />
            );
          })}
        </Card>
      )}

      {current === 'stitching' && <Measurements />}

      {current === 'data' && (
        <>
          {me.edition === 'offline' && <Backup me={me} />}
          <Password />
        </>
      )}
      {saveBar}
    </>
  );
}

function TaxRates({ me, reload, onConfirm }: { me: Me; reload: () => Promise<void>; onConfirm: (v: boolean) => void }) {
  const [rule, setRule] = useState({ name: '', hsn: '', max: '', rate: '' });
  const { busy, run } = useAction();
  return (
    <Card title="Tax rates by product group">
      <p className="note">These starting rates are suggestions. GST rules change, so ask your accountant to check them before you rely on them.</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Group</th><th>HSN</th><th>Price per piece, before GST</th><th className="num">Rate</th><th></th></tr></thead>
          <tbody>
            {me.taxRules.map((r) => (
              <tr key={r.id}>
                <td>{r.name || '—'}</td><td>{r.hsn_code}</td>
                <td>{r.max_unit_value === null ? 'Any (or above the lower band)' : `Up to ${rupees(r.max_unit_value)}`}</td>
                <td className="num"><strong>{r.rate_bp / 100}%</strong></td>
                <td className="num"><Button tone="ghost" size="sm" icon={Trash2} aria-label={`Remove rate for ${r.name || r.hsn_code}`} disabled={busy}
                  onClick={() => run(async () => { await api(`/tax-rules/${r.id}/delete`, {}); await reload(); }, 'Rate removed')} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form className="row" style={{ marginTop: 14 }} onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          await api('/tax-rules', { name: rule.name, hsnCode: rule.hsn, maxUnitValue: rule.max ? toPaise(rule.max) : null, rateBp: Math.round(Number(rule.rate) * 100) });
          setRule({ name: '', hsn: '', max: '', rate: '' });
          await reload();
        }, 'Rate added');
      }}>
        <Field label="Group name"><input value={rule.name} onChange={(e) => setRule({ ...rule, name: e.target.value })} /></Field>
        <Field label="HSN code"><input required value={rule.hsn} onChange={(e) => setRule({ ...rule, hsn: e.target.value })} /></Field>
        <Field label="Up to price ₹ (optional)"><input type="number" min={1} value={rule.max} onChange={(e) => setRule({ ...rule, max: e.target.value })} /></Field>
        <Field label="GST %"><input required type="number" min={0} max={100} step="0.1" value={rule.rate} onChange={(e) => setRule({ ...rule, rate: e.target.value })} /></Field>
        <Button type="submit" tone="soft" icon={Plus} disabled={busy}>Add rate</Button>
      </form>
      <div style={{ marginTop: 12 }}>
        <Switch label="My accountant has checked these rates" checked={me.shop.rates_confirmed} onChange={onConfirm} />
      </div>
    </Card>
  );
}

function People({ me }: { me: Me }) {
  const { data, reload } = useLoad<any[]>('/users');
  const blank = { name: '', username: '', password: '', role: 'cashier' as 'cashier' | 'owner' };
  const [adding, setAdding] = useState<typeof blank | null>(null);
  const [reset, setReset] = useState<any>(null);
  const [password, setPassword] = useState('');
  const { busy, run } = useAction();
  return (
    <Card title="Who can sign in" action={<Button size="sm" icon={UserPlus} onClick={() => setAdding(blank)}>Add person</Button>}>
      {data?.map((u) => (
        <div className="line-item" key={u.id}>
          <div><strong>{u.name}</strong><small>{u.username}</small></div>
          <div className="row" style={{ alignItems: 'center' }}>
            <Badge tone={u.role === 'owner' ? 'brand' : 'blue'}>{u.role}</Badge>
            {!u.active && <Badge tone="red">Turned off</Badge>}
            {u.id !== me.user.id && (
              <>
                <Button tone="ghost" size="sm" onClick={() => { setReset(u); setPassword(''); }}>New password</Button>
                <Button tone="ghost" size="sm" disabled={busy} onClick={() => run(async () => { await api(`/users/${u.id}`, { active: !u.active }); await reload(); }, u.active ? 'Login turned off' : 'Login turned on')}>
                  {u.active ? 'Turn off' : 'Turn on'}
                </Button>
              </>
            )}
          </div>
        </div>
      ))}
      {adding && (
        <Modal title="Add a person" onClose={() => setAdding(null)}
          onSubmit={() => run(async () => { await api('/users', adding); setAdding(null); await reload(); }, 'Person added')}
          footer={<><Button tone="soft" onClick={() => setAdding(null)}>Close</Button><Button type="submit" disabled={busy}>Add</Button></>}>
          <Choice value={adding.role} onChange={(role) => setAdding({ ...adding, role })} options={[{ value: 'cashier', label: 'Cashier' }, { value: 'owner', label: 'Owner' }]} />
          <Field label="Name"><input autoFocus required value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} /></Field>
          <Field label="Username"><input required autoComplete="off" value={adding.username} onChange={(e) => setAdding({ ...adding, username: e.target.value })} /></Field>
          <Field label="Password" hint="At least 8 characters."><input required type="password" autoComplete="new-password" minLength={8} value={adding.password} onChange={(e) => setAdding({ ...adding, password: e.target.value })} /></Field>
        </Modal>
      )}
      {reset && (
        <Modal title={`New password for ${reset.name}`} onClose={() => setReset(null)}
          onSubmit={() => run(async () => { await api(`/users/${reset.id}`, { password }); setReset(null); }, 'Password changed')}
          footer={<><Button tone="soft" onClick={() => setReset(null)}>Close</Button><Button type="submit" disabled={busy}>Save</Button></>}>
          <Field label="New password"><input autoFocus required type="password" minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        </Modal>
      )}
    </Card>
  );
}

function Measurements() {
  const { data, reload } = useLoad<{ garment_type: string; fields: string[] }[]>('/stitching/templates');
  const [edit, setEdit] = useState<{ name: string; fields: string } | null>(null);
  const { busy, run } = useAction();
  return (
    <Card title="Measurement lists by garment" action={<Button size="sm" icon={Plus} onClick={() => setEdit({ name: '', fields: '' })}>Add garment</Button>}>
      {data?.map((t) => (
        <div className="line-item" key={t.garment_type}>
          <div><strong>{t.garment_type}</strong><small>{t.fields.join(', ') || 'No fixed measurements'}</small></div>
          <Button tone="ghost" size="sm" onClick={() => setEdit({ name: t.garment_type, fields: t.fields.join('\n') })}>Edit</Button>
        </div>
      ))}
      {edit && (
        <Modal title="Measurements" onClose={() => setEdit(null)}
          onSubmit={() => run(async () => { await api('/stitching/templates', { garmentType: edit.name, fields: edit.fields.split('\n') }); setEdit(null); await reload(); }, 'Saved')}
          footer={<><Button tone="soft" onClick={() => setEdit(null)}>Close</Button><Button type="submit" disabled={busy}>Save</Button></>}>
          <Field label="Garment"><input required value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Measurements, one per line"><textarea rows={9} value={edit.fields} onChange={(e) => setEdit({ ...edit, fields: e.target.value })} /></Field>
        </Modal>
      )}
    </Card>
  );
}

function Backup({ me }: { me: Me }) {
  const [password, setPassword] = useState('');
  const { busy, run } = useAction();
  const download = () => run(async () => {
    const response = await fetch('/api/backup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
    if (!response.ok) throw new Error((await response.json()).error);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await response.blob());
    link.download = `billing-backup-${new Date().toISOString().slice(0, 10)}.bbk`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    setPassword('');
  }, 'Backup file saved. Keep it somewhere safe.');
  return (
    <Card title="Keep your records safe">
      <div className="form">
        {me.copies && (
          <p className="note info">
            A readable copy of all records is saved automatically in <strong style={{ wordBreak: 'break-all' }}>{me.copies.folder}</strong>
            {me.copies.last ? ` (last ${dateTime(me.copies.last)})` : ''}. It is on this computer only.
          </p>
        )}
        <p>Once a week, save a backup file to a pen drive or your email. If this computer is ever lost, a new one can be set up from it.</p>
        <form className="row" onSubmit={(e) => { e.preventDefault(); download(); }}>
          <Field label="Choose a backup password" hint="At least 12 characters. Without it the file cannot be opened." grow>
            <input type="password" required minLength={12} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Button type="submit" icon={Download} disabled={busy}>Save backup file</Button>
        </form>
      </div>
    </Card>
  );
}

function Password() {
  const [form, setForm] = useState({ current: '', password: '' });
  const { busy, run } = useAction();
  return (
    <Card title="Change my password">
      <form className="row" onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/password', form); setForm({ current: '', password: '' }); }, 'Password changed'); }}>
        <Field label="Current password"><input type="password" required autoComplete="current-password" value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} /></Field>
        <Field label="New password"><input type="password" required minLength={8} autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
        <Button type="submit" tone="soft" disabled={busy}>Change password</Button>
      </form>
    </Card>
  );
}
