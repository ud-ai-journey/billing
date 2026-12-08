// Server calls, formatting, shared types and the tiny page router.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Cannot reach the app. Check that it is running (or your internet), then try again.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && path !== '/sign-in') window.dispatchEvent(new Event('signed-out'));
    throw new Error(data?.error ?? 'Something went wrong');
  }
  return data as T;
}

/** Loads data for a screen and reloads when the path changes. */
export function useLoad<T>(path: string | null, delay = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const latest = useRef(0);
  const reload = useCallback(async () => {
    if (path === null) return;
    const ticket = ++latest.current;
    try {
      const result = await api<T>(path);
      if (ticket === latest.current) { setData(result); setError(''); }
    } catch (e) {
      if (ticket === latest.current) setError((e as Error).message);
    }
  }, [path]);
  useEffect(() => {
    const timer = setTimeout(reload, delay);
    return () => clearTimeout(timer);
  }, [reload, delay]);
  return { data, error, reload };
}

export const rupees = (paise: number, decimals = true) =>
  `${paise < 0 ? '−' : ''}₹${(Math.abs(paise) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: decimals && paise % 100 ? 2 : 0,
    maximumFractionDigits: decimals ? 2 : 0,
  })}`;
export const toPaise = (value: string) => Math.round(Number(value || 0) * 100);
export const date = (value: string | Date) =>
  new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
export const dateTime = (value: string | Date) =>
  new Date(value).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const isoToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
export const addDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString().slice(0, 10);

export function periods() {
  const today = isoToday();
  const d = new Date(today);
  const weekStart = addDays(today, -((d.getUTCDay() + 6) % 7));
  const fyYear = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return [
    { id: 'today', label: 'Today', from: today, to: today },
    { id: 'yesterday', label: 'Yesterday', from: addDays(today, -1), to: addDays(today, -1) },
    { id: 'week', label: 'This week', from: weekStart, to: today },
    { id: 'month', label: 'This month', from: `${today.slice(0, 7)}-01`, to: today },
    { id: 'year', label: 'This financial year', from: `${fyYear}-04-01`, to: today },
  ];
}

export type Module = 'returns' | 'stitching' | 'labels' | 'whatsapp';
export type Shop = {
  name: string; address: string; phone: string; state_code: string; gstin: string;
  gst_scheme: 'regular' | 'composition' | 'none'; prices_include_gst: boolean; invoice_prefix: string; footer_note: string;
  cashier_discount_limit_bp: number; cashier_can_return: boolean; cashier_can_stitch: boolean;
  cashier_can_receive_stock: boolean; return_days: number; receipt_paper: '80mm' | 'a4';
  label_paper: '50x30' | '38x25' | 'a4'; logo: string; brand_color: string; licensed_modules: Module[];
  enabled_modules: Module[]; stitching_hsn: string; rates_confirmed: boolean;
};
export type TaxRule = { id: string; name: string; hsn_code: string; max_unit_value: number | null; rate_bp: number };
export type Me = {
  user: { id: string; name: string; role: 'owner' | 'cashier' };
  edition: 'offline' | 'online';
  shop: Shop;
  taxRules: TaxRule[];
  copies: { last: string | null; folder: string } | null;
};
export type Variant = {
  id: string; name: string; category: string; hsn_code: string; size: string; colour: string;
  price: number; cost?: number; barcode: string; stock: number; reorder_level: number;
};
export type Customer = { id: string; mobile: string; name: string; email: string; address: string; state_code: string };

export const variantName = (v: Variant) => [v.name, v.size, v.colour].filter(Boolean).join(' / ');
export const has = (me: Me, module: Module) =>
  me.shop.licensed_modules.includes(module) && me.shop.enabled_modules.includes(module);

export const PRODUCT_PAGE = 60;
export const LIST_PAGE = 50;

export const STATES: [string, string][] = [
  ['37', 'Andhra Pradesh'], ['12', 'Arunachal Pradesh'], ['18', 'Assam'], ['10', 'Bihar'], ['22', 'Chhattisgarh'],
  ['07', 'Delhi'], ['30', 'Goa'], ['24', 'Gujarat'], ['06', 'Haryana'], ['02', 'Himachal Pradesh'], ['01', 'Jammu and Kashmir'],
  ['20', 'Jharkhand'], ['29', 'Karnataka'], ['32', 'Kerala'], ['38', 'Ladakh'], ['23', 'Madhya Pradesh'], ['27', 'Maharashtra'],
  ['14', 'Manipur'], ['17', 'Meghalaya'], ['15', 'Mizoram'], ['13', 'Nagaland'], ['21', 'Odisha'], ['34', 'Puducherry'],
  ['03', 'Punjab'], ['08', 'Rajasthan'], ['11', 'Sikkim'], ['33', 'Tamil Nadu'], ['36', 'Telangana'], ['16', 'Tripura'],
  ['09', 'Uttar Pradesh'], ['05', 'Uttarakhand'], ['19', 'West Bengal'], ['04', 'Chandigarh'], ['31', 'Lakshadweep'],
  ['35', 'Andaman and Nicobar'], ['26', 'Dadra, Nagar Haveli, Daman and Diu'],
];
export const stateName = (code: string) => STATES.find(([c]) => c === code)?.[1] ?? code;

// ---- Router: "#/bills/123" ----
const subscribe = (listener: () => void) => {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
};
export function useRoute() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  const [page = '', id = '', extra = ''] = hash.replace(/^#\/?/, '').split('/');
  return { page, id, extra };
}
export const go = (path: string) => { window.location.hash = `/${path}`; };

/** Remembers something on this computer. Safe when storage is unavailable. */
export function stored<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value ? (JSON.parse(value) as T) : fallback;
  } catch { return fallback; }
}
export function store(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage may be blocked */ }
}

export const fileToBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });

export function whatsapp(mobile: string, message: string) {
  window.open(`https://wa.me/91${mobile}?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
}
