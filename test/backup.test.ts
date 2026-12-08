import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { backup, restore } from '../server/backup.ts';
import { restoreCopy, writeCopy } from '../server/copies.ts';
import { inBoutique, openDb, rows, type Db } from '../server/db/db.ts';
import { completeBill } from '../server/modules/billing.ts';
import { createProduct } from '../server/modules/catalog.ts';
import { createBoutique } from '../server/seed.ts';

const password = 'test-backup-password';

test('a backup restores every record, and bad files restore nothing', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'billing-backup-'));
  // On Postgres the main test has already used this database; reuse it as a source.
  const source = await openDb(process.env.TEST_DATABASE_URL);
  const login = { username: `b-${Date.now()}`, password: 'demo-backup-123' };
  const shop = await createBoutique(source, 'Backup Shop', { owner: login, cashier: { ...login, username: `${login.username}-c` } });
  await inBoutique(source, shop.boutiqueId, async (tx) => {
    const { variants } = await createProduct(tx, shop.owner, {
      name: 'Saree "special"\twith\nbreaks', category: 'Sarees', hsnCode: '5407',
      variants: [{ price: 100000, quantity: 5 }],
    });
    await completeBill(tx, shop.owner, {
      requestKey: crypto.randomUUID(),
      customer: { mobile: '9000000001', name: 'ಗ్రాహకుడు ₹' },
      items: [{ variantId: variants[0].id, quantity: 2 }],
      payments: [{ method: 'upi', amount: 200000 }],
    });
  });

  const file = await backup(source, folder, password);
  const snapshot = (db: Db) =>
    rows(db, `select
      (select jsonb_agg(to_jsonb(v) order by v.id) from variant v) as variants,
      (select jsonb_agg(to_jsonb(b) order by b.id) from bill b) as bills,
      (select jsonb_agg(to_jsonb(c) order by c.id) from customer c) as customers,
      (select jsonb_agg(to_jsonb(d) order by d.boutique_id, d.day) from sales_day d) as days,
      (select jsonb_agg(to_jsonb(t) order by t.id) from tax_rule t) as taxes`);

  const target = await openDb(process.env.TEST_RESTORE_URL);
  await assert.rejects(restore(target, file, 'not-the-password'), /Wrong backup password/);
  const damaged = join(folder, 'damaged.bbk');
  const bytes = await readFile(file);
  bytes[bytes.length - 1] ^= 1;
  await writeFile(damaged, bytes);
  await assert.rejects(restore(target, damaged, password), /damaged/);
  assert.equal((await rows(target, 'select 1 from boutique')).length, 0);

  await restore(target, file, password);
  assert.deepEqual(await snapshot(target), await snapshot(source));
  await assert.rejects(restore(target, file, password), /empty database/);

  // The restored database carries on working: stock still moves and new ids do not collide.
  await inBoutique(target, shop.boutiqueId, async (tx) => {
    const [v] = await rows<{ id: string; stock: number }>(tx, 'select id, stock from variant');
    assert.equal(v.stock, 3);
    await completeBill(tx, shop.owner, {
      requestKey: crypto.randomUUID(),
      customer: { mobile: '9000000001', name: 'x' },
      items: [{ variantId: v.id, quantity: 1 }],
      payments: [{ method: 'cash', amount: 100000 }],
    });
    assert.equal((await rows<{ stock: number }>(tx, 'select stock from variant'))[0].stock, 2);
  });

  // The readable JSON copy restores the same records.
  const day = await writeCopy(source, join(folder, 'copies'));
  await writeCopy(source, join(folder, 'copies')); // a second save the same day replaces the first
  assert.ok(Array.isArray(JSON.parse(await readFile(join(day, 'bill.json'), 'utf8'))));
  if (!process.env.TEST_DATABASE_URL) {
    const fresh = await openDb();
    await restoreCopy(fresh, day);
    assert.deepEqual(await snapshot(fresh), await snapshot(source));
    await fresh.close();
  }

  await source.close();
  await target.close();
  await rm(folder, { recursive: true, force: true });
});
