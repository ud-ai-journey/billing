import { StrictMode, useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { api, type Me } from './api.ts';
import { Billing } from './Billing.tsx';
import { Bills } from './Bills.tsx';
import { Home } from './Home.tsx';
import { Products } from './Products.tsx';
import { Settings } from './Settings.tsx';
import './styles.css';

function Landing({ signedIn }: { signedIn: () => Promise<void> }) {
  const [login, setLogin] = useState({ username: '', password: '' });
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    try {
      await api('/sign-in', login);
      await signedIn();
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <main className="landing">
      <div>
        <h1>Boutique Billing</h1>
        <p>Billing and stock for boutiques.</p>
        <ul>
          <li>Scan a barcode and bill in seconds</li>
          <li>GST invoices</li>
          <li>Customer history by mobile number</li>
          <li>Stock that updates with every sale</li>
        </ul>
      </div>
      <form className="card" onSubmit={submit}>
        <h2>Sign in</h2>
        <label>Username<input required autoComplete="username" value={login.username} onChange={(e) => setLogin({ ...login, username: e.target.value })} /></label>
        <label>Password<input required type="password" autoComplete="current-password" value={login.password} onChange={(e) => setLogin({ ...login, password: e.target.value })} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button>Sign in</button>
      </form>
    </main>
  );
}

function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [chosen, setTab] = useState('');

  const load = () => api<Me>('/me').then(setMe, () => setMe(null));
  useEffect(() => { load(); }, []);

  if (me === undefined) return null;
  if (!me) return <Landing signedIn={load} />;

  const owner = me.user.role === 'owner';
  const tabs = owner ? ['Home', 'New bill', 'Bills', 'Products', 'Settings'] : ['New bill', 'Bills', 'Products'];
  const tab = tabs.includes(chosen) ? chosen : tabs[0];

  return (
    <div className="shell">
      <nav className="no-print">
        <div className="brand">{me.shop.name}</div>
        {tabs.map((t) => (
          <button key={t} className={t === tab ? 'tab active' : 'tab'} onClick={() => { setTab(t); load(); }}>{t}</button>
        ))}
        <div className="who">
          {me.user.name}
          <button className="tab" onClick={() => api('/sign-out', {}).finally(() => { setTab(''); setMe(null); })}>Sign out</button>
        </div>
      </nav>
      <main>
        {tab === 'Home' && <Home backup={me.backup} />}
        {/* Billing stays mounted so a half-finished bill survives a tab change. */}
        <div hidden={tab !== 'New bill'}><Billing me={me} active={tab === 'New bill'} /></div>
        {tab === 'Bills' && <Bills me={me} />}
        {tab === 'Products' && <Products me={me} />}
        {tab === 'Settings' && <Settings me={me} reload={load} />}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
