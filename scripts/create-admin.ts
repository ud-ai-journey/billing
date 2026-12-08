// Online edition: creates the software administrator login (opens at /#/admin).
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { openDb } from '../server/db/db.ts';
import { hashPassword, newPassword } from '../server/modules/auth.ts';

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL in .env first');
let hidden = false;
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  },
});
const input = createInterface({ input: process.stdin, output, terminal: true });
const username = (await input.question('Administrator username: ')).trim().toLowerCase();
process.stdout.write('Password (12 or more characters): ');
hidden = true;
const password = await input.question('');
hidden = false;
input.close();
process.stdout.write('\n');
if (!username || newPassword(password).length < 12) throw new Error('Username and a 12-character password are required');

const db = await openDb(process.env.DATABASE_URL);
await db.query(
  `insert into platform_admin (username, password_hash) values ($1,$2)
   on conflict (username) do update set password_hash = excluded.password_hash`,
  [username, hashPassword(password)],
);
await db.close();
console.log('Administrator saved. Open /#/admin in the browser.');
