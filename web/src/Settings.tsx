import { useState, type FormEvent } from 'react';
import { api, rupees, toPaise, type Me, type Shop } from './api.ts';

export function Settings({ me, reload }: { me: Me; reload: () => Promise<void> }) {
  const [shop, setShop] = useState<Shop>(me.shop);
  const [rule, setRule] = useState({ hsn: '', max: '', rate: '' });
  const [user, setUser] = useState({ name: '', username: '', password: '', role: 'cashier' });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const attempt = async (work: () => Promise<unknown>, done: string) => {
    setMessage('');
    setError('');
    try { await work(); await reload(); setMessage(done); } catch (e) { setError((e as Error).message); }
  };

  const field = (key: 'name' | 'address' | 'gstin' | 'state_code' | 'invoice_prefix', label: string) => (
    <label>{label}<input value={shop[key]} onChange={(e) => setShop({ ...shop, [key]: e.target.value })} /></label>
  );

  return (
    <>
      {message && <p className="badge" role="status">{message}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      <form
        className="card"
        onSubmit={(e: FormEvent) => { e.preventDefault(); attempt(() => api('/settings', shop), 'Settings saved'); }}
      >
        <h3>Business</h3>
        <div className="row">{field('name', 'Business name')}{field('address', 'Address')}</div>
        <div className="row">
          {field('gstin', 'GSTIN')}{field('state_code', 'State code')}{field('invoice_prefix', 'Invoice prefix')}
        </div>
        <div className="row">
          <label>GST scheme
            <select value={shop.gst_scheme} onChange={(e) => setShop({ ...shop, gst_scheme: e.target.value as Shop['gst_scheme'] })}>
              <option value="regular">Regular</option>
              <option value="composition">Composition</option>
              <option value="none">GST off</option>
            </select>
          </label>
          <label>Shelf prices
            <select
              value={String(shop.prices_include_gst)}
              onChange={(e) => setShop({ ...shop, prices_include_gst: e.target.value === 'true' })}
            >
              <option value="true">Include GST</option>
              <option value="false">GST is added on top</option>
            </select>
          </label>
          <label>Cashier discount limit %
            <input
              type="number" min={0} max={100} step="0.5" value={shop.cashier_discount_limit_bp / 100}
              onChange={(e) => setShop({ ...shop, cashier_discount_limit_bp: Math.round(Number(e.target.value) * 100) })}
            />
          </label>
        </div>
        <div className="row">
          <label>Invoice paper
            <select value={shop.receipt_paper} onChange={(e) => setShop({ ...shop, receipt_paper: e.target.value as Shop['receipt_paper'] })}>
              <option value="80mm">80 mm receipt roll</option><option value="a4">A4 page</option>
            </select>
          </label>
          <label>Label paper
            <select value={shop.label_paper} onChange={(e) => setShop({ ...shop, label_paper: e.target.value as Shop['label_paper'] })}>
              <option value="roll">50 × 30 mm label roll</option><option value="a4">A4 sticker sheet</option>
            </select>
          </label>
        </div>
        <button>Save settings</button>
      </form>

      <div className="card">
        <h3>GST rates</h3>
        <p className="muted">Check every rate with your accountant.</p>
        <table>
          <thead><tr><th>HSN</th><th>Price per piece, before GST</th><th>Rate</th><th></th></tr></thead>
          <tbody>
            {me.taxRules.map((r) => (
              <tr key={r.id}>
                <td>{r.hsn_code}</td>
                <td>{r.max_unit_value === null ? 'Any higher price' : `Up to ${rupees(r.max_unit_value)}`}</td>
                <td>{r.rate_bp / 100}%</td>
                <td><button className="link" onClick={() => attempt(() => api(`/tax-rules/${r.id}/delete`, {}), 'Rate removed')}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            attempt(async () => {
              await api('/tax-rules', {
                hsnCode: rule.hsn,
                maxUnitValue: rule.max ? toPaise(rule.max) : null,
                rateBp: Math.round(Number(rule.rate) * 100),
              });
              setRule({ hsn: '', max: '', rate: '' });
            }, 'Rate added');
          }}
        >
          <label>HSN<input required value={rule.hsn} onChange={(e) => setRule({ ...rule, hsn: e.target.value })} /></label>
          <label>Up to price (₹, optional)<input type="number" value={rule.max} onChange={(e) => setRule({ ...rule, max: e.target.value })} /></label>
          <label>Rate %<input required type="number" step="0.1" value={rule.rate} onChange={(e) => setRule({ ...rule, rate: e.target.value })} /></label>
          <button>Add rate</button>
        </form>
      </div>

      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          attempt(async () => {
            await api('/users', user);
            setUser({ name: '', username: '', password: '', role: 'cashier' });
          }, 'User added');
        }}
      >
        <h3>Add a user</h3>
        <div className="row">
          <label>Name<input required value={user.name} onChange={(e) => setUser({ ...user, name: e.target.value })} /></label>
          <label>Username<input required autoComplete="off" value={user.username} onChange={(e) => setUser({ ...user, username: e.target.value })} /></label>
          <label>Password<input required type="password" autoComplete="new-password" value={user.password} onChange={(e) => setUser({ ...user, password: e.target.value })} /></label>
          <label>Role
            <select value={user.role} onChange={(e) => setUser({ ...user, role: e.target.value })}>
              <option value="cashier">Cashier</option><option value="owner">Owner</option>
            </select>
          </label>
        </div>
        <button>Add user</button>
      </form>
    </>
  );
}
