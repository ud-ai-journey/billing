// Sets up a real boutique and its owner login. Asks questions; stores no demo data.
import { mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { openDb, rows } from '../server/db/db.ts';
import { hashPassword } from '../server/modules/auth.ts';

// Stop the app before running this against the local database.
const target = process.env.DATABASE_URL || process.env.DATA_DIR || 'data/db';
if (!process.env.DATABASE_URL) mkdirSync('data', { recursive: true });

// --if-none: do nothing when a boutique is already set up.
if (process.argv.includes('--if-none')) {
  const existing = await openDb(target);
  const found = (await rows(existing, 'select 1 from boutique limit 1')).length;
  await existing.close();
  if (found) process.exit(0);
}

let hidden = false;
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  },
});
const input = createInterface({ input: process.stdin, output, terminal: true });
const ask = async (question: string) => (await input.question(question)).trim();
const secret = async (question: string) => {
  process.stdout.write(question);
  hidden = true;
  const answer = await input.question('');
  hidden = false;
  process.stdout.write('\n');
  return answer;
};

const shop = await ask('Boutique name: ');
const name = await ask('Owner name: ');
const username = (await ask('Owner username: ')).toLowerCase();
const password = await secret('Owner password (10 or more characters): ');
if (!shop || !name || !username) throw new Error('Every answer is required');
if (password.length < 10) throw new Error('Password is too short');
if (password !== (await secret('Type it again: '))) throw new Error('Passwords do not match');
input.close();

const db = await openDb(target);
try {
  await db.transaction(async (tx) => {
    const [{ id }] = await rows<{ id: string }>(tx, 'insert into boutique (name) values ($1) returning id', [shop]);
    await tx.query(
      `insert into app_user (boutique_id, username, name, password_hash, role) values ($1,$2,$3,$4,'owner')`,
      [id, username, name, hashPassword(password)],
    );
  });
  console.log('Done. Sign in, then fill in Settings: address, GSTIN and GST rates. Billing needs the rates.');
} finally {
  await db.close();
}
