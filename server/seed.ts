// Demo data for trying the app on your own computer. Never run this against real records.
import { mkdirSync } from 'node:fs';
import { inBoutique, openDb, rows, type Db } from './db/db.ts';
import { hashPassword } from './modules/auth.ts';
import { createProduct, receiveStock } from './modules/catalog.ts';
import type { User } from './modules/common.ts';

export const DEMO_LOGINS = {
  owner: { username: 'owner', password: 'demo-owner-123' },
  cashier: { username: 'cashier', password: 'demo-cashier-123' },
};

export async function createBoutique(db: Db, name: string, logins = DEMO_LOGINS) {
  const [{ id: boutiqueId }] = await rows<{ id: string }>(
    db,
    `insert into boutique (name, address, gstin) values ($1, 'Demo address, Hyderabad', '36AAAAA0000A1Z5') returning id`,
    [name],
  );
  const users = {} as { owner: User; cashier: User };
  for (const role of ['owner', 'cashier'] as const) {
    const [{ id }] = await rows<{ id: string }>(
      db,
      `insert into app_user (boutique_id, username, name, password_hash, role) values ($1,$2,$3,$4,$5) returning id`,
      [boutiqueId, logins[role].username, `Demo ${role}`, hashPassword(logins[role].password), role],
    );
    users[role] = { id, boutiqueId, name: `Demo ${role}`, role };
  }
  // Example rates only. The accountant must confirm them before real use.
  await db.query(
    `insert into tax_rule (boutique_id, hsn_code, max_unit_value, rate_bp) values
       ($1,'5407',null,500), ($1,'6204',250000,500), ($1,'6204',null,1800)`,
    [boutiqueId],
  );
  return { boutiqueId, ...users };
}

if (import.meta.main) {
  mkdirSync(new URL('../data', import.meta.url), { recursive: true });
  const db = await openDb(process.env.DATA_DIR ?? 'data/db');
  if ((await rows(db, 'select 1 from boutique')).length) {
    console.log('Data already exists, nothing changed.');
  } else {
    const shop = await createBoutique(db, 'Demo Boutique');
    await inBoutique(db, shop.boutiqueId, async (tx) => {
      const samples = [
        { name: 'Silk Saree', category: 'Sarees', hsnCode: '5407', variants: [{ colour: 'Maroon', price: 349900 }, { colour: 'Teal', price: 349900 }] },
        { name: 'Cotton Kurti', category: 'Kurtis', hsnCode: '6204', variants: [{ size: 'M', colour: 'Blue', price: 89900 }, { size: 'L', colour: 'Blue', price: 89900 }] },
      ];
      for (const sample of samples) {
        const { variants } = await createProduct(tx, shop.owner, sample);
        for (const v of variants) await receiveStock(tx, shop.owner, { variantId: v.id, quantity: 10 });
      }
    });
    console.log('Demo boutique created. Logins are in server/seed.ts.');
  }
  await db.close();
}
