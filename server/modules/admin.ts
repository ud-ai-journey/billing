// Software administrator for the online edition: create shops and decide which features each has.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { rows, type Db } from '../db/db.ts';
import { AppError, MODULES, text, uuid } from './common.ts';
import { createBoutique } from './setup.ts';

const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
const failures = { count: 0, until: 0 };

export async function adminSignIn(db: Db, input: any): Promise<string> {
  if (failures.count >= 5 && Date.now() < failures.until) throw new AppError('Too many attempts. Try again later.', 401);
  const [admin] = await rows<{ id: string; password_hash: string }>(
    db, 'select id, password_hash from platform_admin where username = $1', [text(input.username, 'Username').toLowerCase()],
  );
  const [salt, hash] = admin?.password_hash.split(':') ?? [];
  const ok = !!admin && timingSafeEqual(
    scryptSync(String(input.password ?? ''), Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'),
  );
  if (!ok) {
    failures.count = Date.now() < failures.until ? failures.count + 1 : 1;
    failures.until = Date.now() + 5 * 60_000;
    throw new AppError('Wrong username or password', 401);
  }
  failures.count = 0;
  const token = randomBytes(32).toString('hex');
  await db.query(`insert into admin_session (token_hash, admin_id, expires_at) values ($1,$2, now() + interval '2 hours')`, [
    tokenHash(token), admin.id,
  ]);
  return token;
}

export async function requireAdmin(db: Db, token: string | undefined) {
  const found = token
    ? await rows(db, 'select 1 from admin_session where token_hash = $1 and expires_at > now()', [tokenHash(token)])
    : [];
  if (!found.length) throw new AppError('Administrator sign-in required', 401);
}

export async function listBoutiques(db: Db) {
  return rows(
    db,
    `select b.id, b.name, b.active, b.licensed_modules, b.created_at,
            (select string_agg(username, ', ') from app_user u where u.boutique_id = b.id and u.role = 'owner') as owners
       from boutique b order by b.created_at desc`,
  );
}

export async function adminCreateBoutique(db: Db, input: any) {
  return db.transaction((tx) => createBoutique(tx, input));
}

export async function adminUpdateBoutique(db: Db, id: string, input: any) {
  uuid(id, 'Shop');
  if (input.active !== undefined) await db.query('update boutique set active = $2 where id = $1', [id, Boolean(input.active)]);
  if (Array.isArray(input.modules)) {
    const modules = JSON.stringify(MODULES.filter((m) => input.modules.includes(m)));
    await db.query('update boutique set licensed_modules = $2, enabled_modules = $2 where id = $1', [id, modules]);
  }
}
