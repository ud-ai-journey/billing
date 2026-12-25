// Encrypted, compressed copy of every business record, and its restore.
// File: "BBK1" | salt (16) | iv (12) | AES-256-GCM(gzip(lines)) | tag (16)
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { appendFile, mkdir, mkdtemp, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { rows, type Db, type Tx } from './db/db.ts';
import { AppError } from './modules/common.ts';

// Parents before children. Sign-in sessions are deliberately left out.
export const TABLES = [
  'boutique', 'app_user', 'customer', 'tax_rule', 'product', 'variant', 'stock_movement', 'invoice_counter',
  'bill', 'measurement_template', 'stitching_order', 'bill_line', 'return_note', 'return_line', 'payment',
  'doc_counter', 'audit_log', 'sales_day', 'sales_day_item', 'platform_admin',
];
const MAGIC = Buffer.from('BBK1');
const NAME = /^billing-.*\.bbk$/;

function keyFor(password: string, salt: Buffer) {
  if (password.length < 12) throw new Error('The backup password needs at least 12 characters');
  return scryptSync(password, salt, 32);
}

/** Writes one backup file and returns its path. All tables are read at the same instant. */
export async function backup(db: Db, folder: string, password: string): Promise<string> {
  await mkdir(folder, { recursive: true });
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFor(password, salt), iv);
  const path = join(folder, `billing-${new Date().toISOString().replace(/[:.]/g, '-')}.bbk`);
  const partial = `${path}.partial`;

  try {
    await db.transaction(async (tx) => {
      await tx.exec('set transaction isolation level repeatable read');
      async function* lines() {
        const counts: Record<string, number> = {};
        for (const table of TABLES) {
          counts[table] = 0;
          await tx.exec(`declare copy cursor for select to_jsonb(t)::text as row from ${table} t`);
          for (;;) {
            const batch = await rows<{ row: string }>(tx, 'fetch 2000 from copy');
            if (!batch.length) break;
            counts[table] += batch.length;
            yield batch.map((r) => `${table}\t${r.row}\n`).join('');
          }
          await tx.exec('close copy');
        }
        yield `END\t${JSON.stringify(counts)}\n`;
      }
      const out = createWriteStream(partial, { mode: 0o600 });
      out.write(Buffer.concat([MAGIC, salt, iv]));
      await pipeline(Readable.from(lines()), createGzip(), cipher, out);
    });
    await appendFile(partial, cipher.getAuthTag());
    await rename(partial, path); // a file with the final name is always complete
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
  return path;
}

/** Loads a backup into an empty database. Nothing is kept if any part fails. */
export async function restore(db: Db, path: string, password: string): Promise<Record<string, number>> {
  const { size } = await stat(path);
  const head = Buffer.alloc(32);
  const tag = Buffer.alloc(16);
  const file = await open(path);
  try {
    await file.read(head, 0, 32, 0);
    await file.read(tag, 0, 16, size - 16);
  } finally {
    await file.close();
  }
  if (!head.subarray(0, 4).equals(MAGIC)) throw new Error('This is not a backup file');
  const decipher = createDecipheriv('aes-256-gcm', keyFor(password, head.subarray(4, 20)), head.subarray(20, 32));
  decipher.setAuthTag(tag);

  const counts: Record<string, number> = Object.fromEntries(TABLES.map((t) => [t, 0]));
  try {
    await db.transaction(async (tx) => {
      await prepareRestore(tx);
      let expected: Record<string, number> | null = null;
      await pipeline(createReadStream(path, { start: 32, end: size - 17 }), decipher, createGunzip(), async (source) => {
        let table = '';
        let batch: string[] = [];
        const flush = async () => {
          if (!batch.length) return;
          await insert(tx, table, batch);
          counts[table] += batch.length;
          batch = [];
        };
        for await (const line of createInterface({ input: Readable.from(source), crlfDelay: Infinity })) {
          const tab = line.indexOf('\t');
          const name = line.slice(0, tab);
          if (name !== table || batch.length >= 1000) await flush();
          if (name === 'END') expected = JSON.parse(line.slice(tab + 1));
          else {
            if (!TABLES.includes(name)) throw new Error('The backup file is damaged');
            table = name;
            batch.push(line.slice(tab + 1));
          }
        }
        await flush();
      });
      if (!expected || TABLES.some((t) => expected![t] !== counts[t])) throw new Error('The backup file is incomplete');
      await finishRestore(tx);
    });
  } catch (error) {
    if (/unable to authenticate|incorrect header check/.test(String(error))) {
      throw new Error('Wrong backup password, or the file is damaged');
    }
    throw error;
  }
  return counts;
}

export async function prepareRestore(tx: Tx) {
  if ((await rows(tx, 'select 1 from boutique limit 1')).length) throw new Error('Restore only into an empty database');
  // Stock figures are restored as saved, so history must not be applied a second time.
  await tx.exec('alter table stock_movement disable trigger stock_moved');
}

export async function finishRestore(tx: Tx) {
  for (const t of ['stock_movement', 'audit_log']) {
    await tx.query(
      `select setval(pg_get_serial_sequence('${t}', 'id'), coalesce(max(id), 1), max(id) is not null) from ${t}`,
    );
  }
  await tx.exec('alter table stock_movement enable trigger stock_moved');
}

export async function insert(tx: Tx, table: string, json: string[]) {
  await tx.query(
    `insert into ${table} overriding system value select * from jsonb_populate_recordset(null::${table}, $1::jsonb)`,
    [`[${json.join(',')}]`],
  );
}

export async function lastBackup(folder: string): Promise<Date | null> {
  const names = (await readdir(folder).catch(() => [])).filter((n) => NAME.test(n)).sort();
  return names.length ? (await stat(join(folder, names[names.length - 1]))).mtime : null;
}

/** A backup as bytes, for downloading from the app. */
export async function backupBytes(db: Db, password: string): Promise<Buffer> {
  const folder = await mkdtemp(join(tmpdir(), 'billing-dl-'));
  try {
    return await readFile(await backup(db, folder, password));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export async function restoreBytes(db: Db, file: Buffer, password: string) {
  const folder = await mkdtemp(join(tmpdir(), 'billing-up-'));
  try {
    const path = join(folder, 'upload.bbk');
    await writeFile(path, file, { mode: 0o600 });
    if (file.length < 48) throw new Error('This is not a backup file');
    await restore(db, path, password);
  } catch (error) {
    throw new AppError((error as Error).message);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Keeps the newest files and deletes older backups. */
export async function prune(folder: string, keep = 30) {
  const names = (await readdir(folder)).filter((n) => NAME.test(n)).sort();
  for (const name of names.slice(0, -keep)) await rm(join(folder, name));
}

/** Backs up once a day while the server runs, checking hourly. */
export function scheduleBackups(db: Db, folder: string, password: string) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const last = await lastBackup(folder);
      if (!last || Date.now() - last.getTime() > 24 * 3600_000) {
        console.log(`Backup saved: ${await backup(db, folder, password)}`);
        await prune(folder);
      }
    } catch (error) {
      console.error('BACKUP FAILED:', (error as Error).message);
    }
    running = false;
  };
  void tick();
  setInterval(tick, 3600_000).unref();
}
