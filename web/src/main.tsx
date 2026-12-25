import '@fontsource-variable/plus-jakarta-sans';
import {
  BarChart3, CircleHelp, House, LogOut, Package, Receipt, Scissors, Settings as Cog, ShoppingBag, Users, type LucideIcon,
} from 'lucide-react';
import { Component, StrictMode, useCallback, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { api, go, has, useRoute, type Me } from './lib.ts';
import { Admin } from './pages/Admin.tsx';
import { BillPage, Bills, ReturnPage } from './pages/Bills.tsx';
import { CustomerPage, Customers } from './pages/Customers.tsx';
import { Help } from './pages/Help.tsx';
import { Home } from './pages/Home.tsx';
import { Products } from './pages/Products.tsx';
import { Reports } from './pages/Reports.tsx';
import { Sell } from './pages/Sell.tsx';
import { Settings } from './pages/Settings.tsx';
import { Stitching, StitchingPage } from './pages/Stitching.tsx';
import { Setup, SignIn } from './pages/Welcome.tsx';
import { Button, Toasts } from './ui.tsx';
import './styles.css';

/** A broken screen shows a way back instead of a blank page. */
class Safety extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="page">
        <h1>Something went wrong on this screen</h1>
        <p>Your saved bills are safe.</p>
        <div><Button onClick={() => { window.location.hash = ''; window.location.reload(); }}>Go to the start</Button></div>
      </div>
    );
  }
}

function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [offline, setOffline] = useState('');
  const route = useRoute();

  const load = useCallback(async () => {
    try {
      const status = await api<{ needsSetup: boolean }>('/status');
      setOffline('');
      setNeedsSetup(status.needsSetup);
      if (status.needsSetup) return setMe(null);
      setMe(await api<Me>('/me').catch(() => null));
    } catch (e) { setOffline((e as Error).message); }
  }, []);

  useEffect(() => {
    load();
    const out = () => setMe(null);
    window.addEventListener('signed-out', out);
    return () => window.removeEventListener('signed-out', out);
  }, [load]);

  useEffect(() => {
    if (me) document.documentElement.style.setProperty('--brand', me.shop.brand_color);
    document.title = me ? me.shop.name : 'Boutique Billing';
  }, [me]);
  // Braces matter: newer browsers return a promise from scrollTo, which React would treat as a cleanup.
  useEffect(() => { window.scrollTo(0, 0); }, [route.page, route.id]);

  if (route.page === 'admin') return <Admin />;
  if (offline) return <div className="page"><h1>Cannot connect</h1><p>{offline}</p><div><Button onClick={load}>Try again</Button></div></div>;
  if (me === undefined) return null;
  // After setup the recovery code stays on screen until the owner moves on.
  if (needsSetup) return <Setup done={() => { go('home'); load(); }} />;
  if (!me) return <SignIn done={() => { go(''); load(); }} />;

  const owner = me.user.role === 'owner';
  const nav: [page: string, label: string, icon: LucideIcon, show: boolean][] = [
    ['sell', 'New sale', ShoppingBag, true],
    ['home', 'Home', House, owner],
    ['bills', 'Bills', Receipt, true],
    ['products', 'Products', Package, true],
    ['customers', 'Customers', Users, true],
    ['stitching', 'Stitching', Scissors, has(me, 'stitching')],
    ['reports', 'Reports', BarChart3, owner],
    ['settings', owner ? 'Settings' : 'My account', Cog, true],
    ['help', 'Help', CircleHelp, true],
  ];
  const allowed = new Set(nav.filter((n) => n[3]).map((n) => n[0]));
  if (has(me, 'returns')) allowed.add('returns');
  const fallback = owner ? 'home' : 'sell';
  const page = allowed.has(route.page) ? route.page : fallback;
  const lit = page === 'returns' ? 'bills' : page;
  const id = page === route.page ? route.id : '';

  const signOut = () => api('/sign-out', {}).finally(() => { go(''); setMe(null); });

  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Main">
        <div className="brand">
          {me.shop.logo ? <img className="logo" src={me.shop.logo} alt="" /> : <span className="logo"><ShoppingBag size={20} /></span>}
          <span>{me.shop.name}</span>
        </div>
        {nav.filter((n) => n[3]).map(([p, label, Icon]) => (
          <a key={p} href={`#/${p}`} className={`nav-item ${p === 'sell' ? 'sell-link' : ''} ${lit === p ? 'on' : ''}`} aria-current={lit === p ? 'page' : undefined}>
            <Icon size={19} aria-hidden />{label}
          </a>
        ))}
        <div className="me">
          <div><strong>{me.user.name}</strong><small>{me.user.role}</small></div>
          <button type="button" className="back" aria-label="Sign out" title="Sign out" onClick={signOut}><LogOut size={17} /></button>
        </div>
      </nav>
      <main style={{ minWidth: 0 }}>
        <Safety key={`${page}/${id}`}>
          {page === 'sell' ? <Sell me={me} /> : (
            <div className="page">
              {page === 'home' && <Home me={me} />}
              {page === 'bills' && (id ? <BillPage me={me} id={id} /> : <Bills me={me} />)}
              {page === 'returns' && <ReturnPage me={me} id={id} />}
              {page === 'products' && <Products me={me} filterFromLink={id} />}
              {page === 'customers' && (id ? <CustomerPage me={me} id={id} /> : <Customers />)}
              {page === 'stitching' && (id ? <StitchingPage me={me} id={id} /> : <Stitching me={me} />)}
              {page === 'reports' && <Reports me={me} />}
              {page === 'settings' && <Settings me={me} tab={id} reload={load} />}
              {page === 'help' && <Help me={me} />}
            </div>
          )}
        </Safety>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /><Toasts /></StrictMode>);
