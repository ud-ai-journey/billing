import type { Tx } from '../db/db.ts';

export type User = { id: string; boutiqueId: string; name: string; role: 'owner' | 'cashier' };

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

export function uuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
    throw new AppError(`${field} is not valid`);
  }
  return value;
}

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
