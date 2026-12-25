import { rows, type Tx } from '../db/db.ts';

export type User = { id: string; boutiqueId: string; name: string; role: 'owner' | 'cashier' };
export type Module = 'returns' | 'stitching' | 'labels' | 'whatsapp';
export const MODULES: Module[] = ['returns', 'stitching', 'labels', 'whatsapp'];

export const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/;

export class AppError extends Error {
  status: 400 | 401 | 403 | 404 | 409;
  constructor(message: string, status: 400 | 401 | 403 | 404 | 409 = 400) {
    super(message);
    this.status = status;
  }
}

export function ownerOnly(user: User) {
  if (user.role !== 'owner') throw new AppError('Only the owner can do this', 403);
}

/** The whole boutique row, for rules that depend on settings. */
export async function shopOf(tx: Tx, user: User) {
  const [shop] = await rows<any>(tx, 'select * from boutique where id = $1', [user.boutiqueId]);
  return shop;
}

export function moduleOn(shop: any, name: Module): boolean {
  return shop.licensed_modules.includes(name) && shop.enabled_modules.includes(name);
}

export async function needModule(tx: Tx, user: User, name: Module) {
  const shop = await shopOf(tx, user);
  if (!moduleOn(shop, name)) throw new AppError('This feature is turned off in Settings', 403);
  return shop;
}

export function text(value: unknown, field: string, { required = true, max = 200 } = {}): string {
  const s = typeof value === 'string' ? value.trim() : '';
  if (required && !s) throw new AppError(`${field} is required`);
  if (s.length > max) throw new AppError(`${field} is too long`);
  return s;
}

export function int(value: unknown, field: string, min: number, max = 1_000_000_000): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new AppError(`${field} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

export function oneOf<T extends string>(value: unknown, options: readonly T[], field: string): T {
  if (!options.includes(value as T)) throw new AppError(`Choose a valid ${field}`);
  return value as T;
}

export function uuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
    throw new AppError(`${field} is not valid`);
  }
  return value;
}

export function isoDate(value: unknown, field: string): string {
  const s = String(value ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s) {
    throw new AppError(`${field} is not a valid date`);
  }
  return s;
}

export const money = (paise: number) => `₹${(paise / 100).toFixed(2)}`;

export async function audit(
  tx: Tx,
  user: User,
  entity: string,
  entityId: string,
  action: string,
  before: unknown,
  after: unknown,
) {
  await tx.query(
    `insert into audit_log (boutique_id, user_id, entity, entity_id, action, before, after)
     values ($1,$2,$3,$4,$5,$6,$7)`,
    [user.boutiqueId, user.id, entity, entityId, action, JSON.stringify(before), JSON.stringify(after)],
  );
}
