// Readable JSON copies of every record: one folder per day, one file per table.
// The app does not work from these files; they are for reading and for recovery.
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { finishRestore, insert, prepareRestore, TABLES } from './backup.ts';
import { rows, type Db } from './db/db.ts';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10); // India date

/** Writes today's copy, replacing an earlier one from the same day, and keeps the last 30 days. */
export async function writeCopy(db: Db, root: string): Promise<string> {
  const target = join(root, today());
  const partial = `${target}.partial`;
  await rm(partial, { recursive: true, force: true });
  await mkdir(partial, { recursive: true });
  const counts: Record<string, number> = {};

  await db.transaction(async (tx) => {
    await tx.exec('set transaction isolation level repeatable read');
    for (const table of TABLES) {
      counts[table] = 0;
      await tx.exec(`declare copy cursor for select to_jsonb(t)::text as row from ${table} t`);
      async function* array() {
        yield '[\n';
        for (;;) {
          const batch = await rows<{ row: string }>(tx, 'fetch 2000 from copy');
          if (!batch.length) break;
          // One record per line.
          yield (counts[table] ? ',\n' : '') + batch.map((r) => r.row).join(',\n');
          counts[table] += batch.length;
        }
        yield '\n]\n';
      }
      await pipeline(Readable.from(array()), createWriteStream(join(partial, `${table}.json`), { mode: 0o600 }));
      await tx.exec('close copy');
    }
  });
  await writeFile(join(partial, 'counts.json'), JSON.stringify(counts, null, 2));

  // Swap in the finished folder, so a half-written copy never replaces a good one.
  const old = `${target}.old`;
  await rm(old, { recursive: true, force: true });
  await rename(target, old).catch(() => {});
  await rename(partial, target);
  await rm(old, { recursive: true, force: true });

  const days = (await readdir(root)).filter((n) => DAY.test(n)).sort();
  for (const day of days.slice(0, -30)) await rm(join(root, day), { recursive: true });
  return target;
}

export async function lastCopy(root: string): Promise<Date | null> {
  const days = (await readdir(root).catch(() => [])).filter((n) => DAY.test(n)).sort();
  return days.length ? (await stat(join(root, days[days.length - 1], 'counts.json'))).mtime : null;
}

/** Loads one day's folder into an empty database. */
export async function restoreCopy(db: Db, folder: string): Promise<Record<string, number>> {
  const expected: Record<string, number> = JSON.parse(await readFile(join(folder, 'counts.json'), 'utf8'));
  const counts: Record<string, number> = {};
  await db.transaction(async (tx) => {
    await prepareRestore(tx);
    for (const table of TABLES) {
      counts[table] = 0;
      let batch: string[] = [];
      const flush = async () => {
        if (!batch.length) return;
        await insert(tx, table, batch);
        counts[table] += batch.length;
        batch = [];
      };
      const input = createReadStream(join(folder, `${table}.json`));
      for await (const line of createInterface({ input, crlfDelay: Infinity })) {
        const record = line.trim().replace(/,$/, '');
        if (!record.startsWith('{')) continue;
        batch.push(record);
        if (batch.length >= 1000) await flush();
      }
      await flush();
      if (counts[table] !== expected[table]) throw new Error(`${table}.json does not match counts.json`);
    }
    await finishRestore(tx);
  });
  return counts;
}

/** Saves a copy at start, then shortly after changes. Large shops are copied less often. */
export function scheduleCopies(db: Db, root: string) {
  let changed = true;
  let running = false;
  let notBefore = 0;
  const tick = async () => {
    if (!changed || running || Date.now() < notBefore) return;
    running = true;
    changed = false;
    const started = Date.now();
    try {
      await writeCopy(db, root);
    } catch (error) {
      changed = true;
      console.error('COPY FAILED:', (error as Error).message);
    }
    notBefore = Date.now() + (Date.now() - started) * 30;
    running = false;
  };
  void tick();
  setInterval(tick, 20_000).unref();
  return { markChanged: () => { changed = true; } };
}
