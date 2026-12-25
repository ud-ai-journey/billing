// Software administrator of the online edition: add shops and choose their features.
import { Plus, Store } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api, date, type Module } from '../lib.ts';
import { Badge, Button, Card, Empty, Field, Modal, PageHeader, Problem, StateSelect, useAction } from '../ui.tsx';

const ALL: Module[] = ['returns', 'stitching', 'labels', 'whatsapp'];

export function Admin() {
  const [shops, setShops] = useState<any[] | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [login, setLogin] = useState({ username: '', password: '' });
  const [error, setError] = useState('');
  const blank = { shopName: '', ownerName: '', username: '', password: '', stateCode: '36' };
  const [adding, setAdding] = useState<typeof blank | null>(null);
  const [code, setCode] = useState('');
  const { busy, run } = useAction();

  const load = useCallback(async () => {
    try { setShops(await api('/admin/shops')); setSignedIn(true); } catch { setSignedIn(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (signedIn === null) return null;
  if (!signedIn) {
    return (
      <main className="gate" style={{ minHeight: '100vh' }}>
        <form onSubmit={async (e) => {
          e.preventDefault();
          try { await api('/admin/sign-in', login); setError(''); await load(); } catch (x) { setError((x as Error).message); }
        }}>
          <h2>Administrator sign in</h2>
          <Field label="Username"><input required value={login.username} onChange={(e) => setLogin({ ...login, username: e.target.value })} /></Field>
          <Field label="Password"><input required type="password" value={login.password} onChange={(e) => setLogin({ ...login, password: e.target.value })} /></Field>
          <Problem>{error}</Problem>
          <Button type="submit" size="lg" block>Sign in</Button>
        </form>
      </main>
    );
  }

  const update = (id: string, body: object) => run(async () => { await api(`/admin/shops/${id}`, body); await load(); }, 'Saved');
  return (
    <div className="page">
      <PageHeader title="Shops" about="Everyone using the online service."><Button icon={Plus} onClick={() => { setAdding(blank); setCode(''); }}>Add shop</Button></PageHeader>
      <Card pad={false}>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Shop</th><th>Owner login</th><th>Features included</th><th>Status</th></tr></thead>
            <tbody>
              {shops?.map((s) => (
                <tr key={s.id}>
                  <td><strong>{s.name}</strong><br /><small>Since {date(s.created_at)}</small></td>
                  <td>{s.owners}</td>
                  <td>
                    <div className="row">
                      {ALL.map((m) => (
                        <label key={m} className="row" style={{ gap: 5, alignItems: 'center' }}>
                          <input type="checkbox" disabled={busy} checked={s.licensed_modules.includes(m)}
                            onChange={(e) => update(s.id, { modules: e.target.checked ? [...s.licensed_modules, m] : s.licensed_modules.filter((x: string) => x !== m) })} />
                          <small>{m}</small>
                        </label>
                      ))}
                    </div>
                  </td>
                  <td>
                    <div className="row" style={{ alignItems: 'center' }}>
                      <Badge tone={s.active ? 'green' : 'red'}>{s.active ? 'Active' : 'Paused'}</Badge>
                      <Button tone="ghost" size="sm" disabled={busy} onClick={() => update(s.id, { active: !s.active })}>{s.active ? 'Pause' : 'Resume'}</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {shops && !shops.length && <Empty icon={Store} title="No shops yet" />}
      </Card>
      {adding && (
        <Modal title={code ? 'Shop created' : 'Add a shop'} onClose={() => setAdding(null)}
          onSubmit={() => code ? setAdding(null) : run(async () => { setCode((await api('/admin/shops', adding)).recoveryCode); await load(); })}
          footer={<Button type="submit" disabled={busy}>{code ? 'Done' : 'Create shop'}</Button>}>
          {code ? (
            <><p>Give this recovery code to the owner. It is shown only once.</p><div className="code">{code}</div></>
          ) : (
            <>
              <Field label="Shop name"><input autoFocus required value={adding.shopName} onChange={(e) => setAdding({ ...adding, shopName: e.target.value })} /></Field>
              <Field label="State"><StateSelect value={adding.stateCode} onChange={(stateCode) => setAdding({ ...adding, stateCode })} /></Field>
              <Field label="Owner name"><input required value={adding.ownerName} onChange={(e) => setAdding({ ...adding, ownerName: e.target.value })} /></Field>
              <Field label="Owner username"><input required autoComplete="off" value={adding.username} onChange={(e) => setAdding({ ...adding, username: e.target.value })} /></Field>
              <Field label="Temporary password"><input required type="password" minLength={8} autoComplete="new-password" value={adding.password} onChange={(e) => setAdding({ ...adding, password: e.target.value })} /></Field>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
