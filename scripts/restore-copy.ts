// npm run restore-copy -- shop-data/2026-12-07
// Rebuilds the local database from a JSON copy. Stop the app and move the old data folder away first.
import { mkdirSync } from 'node:fs';
import { restoreCopy } from '../server/copies.ts';
import { openDb } from '../server/db/db.ts';

const folder = process.argv[2];
if (!folder) throw new Error('Give the folder of the day to restore');
if (!process.env.DATABASE_URL) mkdirSync('data', { recursive: true });
const db = await openDb(process.env.DATABASE_URL || process.env.DATA_DIR || 'data/db');
try {
  console.table(await restoreCopy(db, folder));
  console.log('Restore complete.');
} finally {
  await db.close();
}
