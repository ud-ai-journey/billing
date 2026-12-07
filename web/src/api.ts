export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('No connection. Check the internet and try again.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? 'Something went wrong');
  return data as T;
}

/** Page sizes the server uses; a full page means there may be more. */
export const PRODUCT_PAGE = 60;
export const BILL_PAGE = 50;

export const variantsPath = (q: string, category = '', offset = 0) =>
  `/variants?${new URLSearchParams({ q, category, offset: String(offset) })}`;

export const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const toPaise = (value: string) => Math.round(Number(value) * 100);

export type Shop = {
  name: string;
  address: string;
  state_code: string;
  gstin: string;
  gst_scheme: 'regular' | 'composition' | 'none';
  prices_include_gst: boolean;
  invoice_prefix: string;
  cashier_discount_limit_bp: number;
  receipt_paper: '80mm' | 'a4';
  label_paper: 'roll' | 'a4';
};

export type Me = {
  user: { name: string; role: 'owner' | 'cashier' };
  backup: { on: boolean; last: string | null };
  shop: Shop;
  taxRules: { id: string; hsn_code: string; max_unit_value: number | null; rate_bp: number }[];
};

export type Variant = {
  id: string;
  name: string;
  category: string;
  hsn_code: string;
  size: string;
  colour: string;
  price: number;
  barcode: string;
  stock: number;
};

export const variantName = (v: Variant) => [v.name, v.size, v.colour].filter(Boolean).join(' / ');
