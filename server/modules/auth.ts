// Sign-in, users, passwords and the software administrator.
// Sign-in runs outside boutique isolation because the boutique is not yet known.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { rows, type Db, type Tx } from '../db/db.ts';
import { AppError, audit, oneOf, ownerOnly, text, uuid, type User } from './common.ts';

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(password, salt, 32).toString('hex')}`;
}

function matches(secret: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  return timingSafeEqual(scryptSync(secret, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'));
}

export function newPassword(value: unknown): string {
  if (typeof value !== 'string' || value.length < 8) throw new AppError('The password needs at least 8 characters');
  if (value.length > 200) throw new AppError('The password is too long');
  return value;
}

const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

// Slows guessing: five failures lock the name for five minutes.
const failures = new Map<string, { count: number; until: number }>();

function throttle(key: string) {
  const failed = failures.get(key);
  if (failed && failed.count >= 5 && Date.now() < failed.until) {
    throw new AppError('Too many attempts. Try again in a few minutes.', 401);
  }
  return {
    fail(message: string): never {
      const count = failed && Date.now() < failed.until ? failed.count + 1 : 1;
      if (failures.size > 10_000) failures.clear();
      failures.set(key, { count, until: Date.now() + 5 * 60_000 });
      throw new AppError(message, 401);
    },
    ok: () => failures.delete(key),
  };
}

export async function signIn(db: Db, username: unknown, password: unknown): Promise<string> {
  const name = text(username, 'Username', { max: 60 }).toLowerCase();
  const guard = throttle(name);
  const [user] = await rows<{ id: string; password_hash: string }>(
    db,
    `select u.id, u.password_hash from app_user u join boutique b on b.id = u.boutique_id
      where u.username = $1 and u.active and b.active`,
    [name],
  );
  if (!user || typeof password !== 'string' || !matches(password, user.password_hash)) {
    return guard.fail('Wrong username or password');
  }
  guard.ok();
  const token = randomBytes(32).toString('hex');
  await db.query('delete from session where expires_at < now()');
  await db.query(`insert into session (token_hash, user_id, expires_at) values ($1,$2, now() + interval '12 hours')`, [
    tokenHash(token), user.id,
  ]);
  return token;
}

export async function sessionUser(db: Db, token: string | undefined): Promise<User> {
  const [user] = token
    ? await rows<User>(
        db,
        `select u.id, u.boutique_id as "boutiqueId", u.name, u.role
           from session s join app_user u on u.id = s.user_id join boutique b on b.id = u.boutique_id
          where s.token_hash = $1 and s.expires_at > now() and u.active and b.active`,
        [tokenHash(token)],
      )
    : [];
  if (!user) throw new AppError('Please sign in', 401);
  return user;
}

export async function signOut(db: Db, token: string | undefined) {
  if (token) await db.query('delete from session where token_hash = $1', [tokenHash(token)]);
}

export function recoveryCode(): string {
  return randomBytes(8).toString('hex').toUpperCase().match(/.{4}/g)!.join('-');
}
export const hashRecovery = (code: string) => hashPassword(code.replace(/[^0-9A-F]/gi, '').toUpperCase());

/** Owner forgot the password: the printed recovery code sets a new one. */
export async function recover(db: Db, input: any) {
  const name = text(input.username, 'Username', { max: 60 }).toLowerCase();
  const guard = throttle(`recover:${name}`);
  const password = newPassword(input.password);
  const [user] = await rows<{ id: string; recovery_hash: string }>(
    db,
    `select u.id, b.recovery_hash from app_user u join boutique b on b.id = u.boutique_id
      where u.username = $1 and u.role = 'owner' and u.active`,
    [name],
  );
  const code = String(input.code ?? '').replace(/[^0-9A-F]/gi, '').toUpperCase();
  if (!user || !matches(code, user.recovery_hash)) return guard.fail('The username or recovery code is not right');
  guard.ok();
  await db.query('update app_user set password_hash = $2 where id = $1', [user.id, hashPassword(password)]);
  await db.query('delete from session where user_id = $1', [user.id]);
}

export async function changePassword(db: Db, user: User, input: any) {
  const [row] = await rows<{ password_hash: string }>(db, 'select password_hash from app_user where id = $1', [user.id]);
  if (!matches(String(input.current ?? ''), row.password_hash)) throw new AppError('Your current password is not right');
  await db.query('update app_user set password_hash = $2 where id = $1', [user.id, hashPassword(newPassword(input.password))]);
}

export async function listUsers(tx: Tx, user: User) {
  ownerOnly(user);
  return rows(tx, 'select id, name, username, role, active from app_user order by active desc, role desc, name');
}

export async function createUser(tx: Tx, user: User, input: any) {
  ownerOnly(user);
  const username = text(input.username, 'Username', { max: 60 }).toLowerCase();
  const password = newPassword(input.password);
  const role = oneOf(input.role, ['owner', 'cashier'] as const, 'role');
  try {
    await tx.query(
      'insert into app_user (boutique_id, username, name, password_hash, role) values ($1,$2,$3,$4,$5)',
      [user.boutiqueId, username, text(input.name, 'Name'), hashPassword(password), role],
    );
  } catch (error) {
    if (String(error).includes('duplicate key')) throw new AppError('That username is taken', 409);
    throw error;
  }
}

/** Turn a login on or off, or set a new password for it. */
export async function updateUser(tx: Tx, user: User, id: string, input: any) {
  ownerOnly(user);
  const [target] = await rows<{ role: string; active: boolean }>(
    tx, 'select role, active from app_user where id = $1', [uuid(id, 'User')],
  );
  if (!target) throw new AppError('User not found', 404);
  if (input.active !== undefined) {
    if (id === user.id) throw new AppError('You cannot turn off your own login');
    await tx.query('update app_user set active = $2 where id = $1', [id, Boolean(input.active)]);
    await audit(tx, user, 'app_user', id, 'active', { active: target.active }, { active: Boolean(input.active) });
  }
  if (input.password !== undefined) {
    await tx.query('update app_user set password_hash = $2 where id = $1', [id, hashPassword(newPassword(input.password))]);
    await audit(tx, user, 'app_user', id, 'password', null, null);
  }
}
