// One interface over two databases: a hosted Postgres server (DATABASE_URL),
// or PGlite stored in a folder for trying the app on one computer.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

export type Tx = {
  query<T>(sql: string, params?: any[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<unknown>;
};
export type Db = Tx & {
  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};

// Return 64-bit integers as numbers, as PGlite does. Our values stay far below the safe limit.
pg.types.setTypeParser(20, Number);

function postgres(connection: string): Db {
  const url = new URL(connection);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  url.searchParams.delete('sslmode'); // TLS is decided here, and always verified for remote servers.
  const ca = process.env.DATABASE_CA ? readFileSync(process.env.DATABASE_CA, 'utf8') : undefined;
  const pool = new pg.Pool({ connectionString: url.toString(), max: 10, ssl: local ? false : { ca } });
  pool.on('error', (error) => console.error('Database connection lost:', error.message));

  const wrap = (client: pg.Pool | pg.PoolClient): Tx => ({
    query: async <T>(sql: string, params?: any[]) => ({ rows: (await client.query(sql, params)).rows as T[] }),
    exec: (sql) => client.query(sql),
  });

  return {
    ...wrap(pool),
    async transaction(work) {
      const client = await pool.connect();
      let broken = false;
      try {
        await client.query('begin');
        const result = await work(wrap(client));
        await client.query('commit');
        return result;
      } catch (error) {
        await client.query('rollback').catch(() => (broken = true));
        throw error;
      } finally {
        client.release(broken);
      }
    },
    close: () => pool.end(),
  };
}

/** Applies each file in migrations/ once, in name order. Never edit a released file; add a new one. */
async function migrate(db: Db) {
  const folder = process.env.MIGRATIONS_DIR || fileURLToPath(new URL('./migrations', import.meta.url));
  await db.transaction(async (tx) => {
    await tx.query('select pg_advisory_xact_lock(727001)'); // one server upgrades at a time
    await tx.exec('create table if not exists schema_migration (name text primary key, applied_at timestamptz default now())');
    await tx.exec('alter table schema_migration enable row level security');
    const done = new Set((await tx.query<{ name: string }>('select name from schema_migration')).rows.map((r) => r.name));
    for (const name of readdirSync(folder).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(name)) continue;
      await tx.exec(readFileSync(join(folder, name), 'utf8'));
      await tx.query('insert into schema_migration (name) values ($1)', [name]);
    }
  });
}

/** target: a postgres:// URL, a folder for PGlite, or nothing for an in-memory database. */
export async function openDb(target?: string): Promise<Db> {
  const db: Db = target && /^postgres(ql)?:\/\//.test(target) ? postgres(target) : new PGlite(target);
  await migrate(db);
  return db;
}

/** Runs one transaction that can only see the given boutique's rows. */
export function inBoutique<T>(db: Db, boutiqueId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('app.boutique_id', $1, true)`, [boutiqueId]);
    await tx.exec('set local role app_rw');
    return work(tx);
  });
}

export async function rows<T>(tx: Tx, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await tx.query<T>(sql, params)).rows;
}
