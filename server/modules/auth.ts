// Sign-in and users. Sign-in runs outside boutique isolation because the boutique is not yet known.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { rows, type Db, type Tx } from '../db/db.ts';
import { AppError, ownerOnly, text, type User } from './common.ts';

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(password, salt, 32).toString('hex')}`;
}

function matches(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(scryptSync(password, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'));
}

const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

// Slows password guessing: five failures lock the username for five minutes.
const failures = new Map<string, { count: number; until: number }>();

export async function signIn(db: Db, username: unknown, password: unknown): Promise<string> {
  const name = text(username, 'Username', { max: 60 }).toLowerCase();
  const failed = failures.get(name);
  if (failed && failed.count >= 5 && Date.now() < failed.until) {
    throw new AppError('Too many attempts. Try again in a few minutes.', 401);
  }
  const [user] = await rows<{ id: string; password_hash: string }>(
    db, `select id, password_hash from app_user where username = $1 and active`, [name],
  );
  if (!user || typeof password !== 'string' || !matches(password, user.password_hash)) {
    const count = failed && Date.now() < failed.until ? failed.count + 1 : 1;
    failures.set(name, { count, until: Date.now() + 5 * 60_000 });
    throw new AppError('Wrong username or password', 401);
  }
  failures.delete(name);
  const token = randomBytes(32).toString('hex');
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
           from session s join app_user u on u.id = s.user_id
          where s.token_hash = $1 and s.expires_at > now() and u.active`,
        [tokenHash(token)],
      )
    : [];
  if (!user) throw new AppError('Please sign in', 401);
  return user;
}

export async function signOut(db: Db, token: string | undefined) {
  if (token) await db.query(`delete from session where token_hash = $1`, [tokenHash(token)]);
}

export async function createUser(tx: Tx, user: User, input: any) {
  ownerOnly(user);
  const username = text(input.username, 'Username', { max: 60 }).toLowerCase();
  const password = typeof input.password === 'string' ? input.password : '';
  if (password.length < 8) throw new AppError('Password needs at least 8 characters');
  if (!['owner', 'cashier'].includes(input.role)) throw new AppError('Choose a role');
  try {
    await tx.query(
      `insert into app_user (boutique_id, username, name, password_hash, role) values ($1,$2,$3,$4,$5)`,
      [user.boutiqueId, username, text(input.name, 'Name'), hashPassword(password), input.role],
    );
  } catch (error) {
    if (String(error).includes('duplicate key')) throw new AppError('That username is taken', 409);
    throw error;
  }
}
