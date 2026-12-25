// Demo data for trying the app. Never run this against real records.
import { mkdirSync } from 'node:fs';
import { inBoutique, openDb, rows, type Db } from './db/db.ts';
import { hashPassword } from './modules/auth.ts';
import { createProduct } from './modules/catalog.ts';
import type { User } from './modules/common.ts';
import { createBoutique as setUp } from './modules/setup.ts';

export const DEMO_LOGINS = {
  owner: { username: 'owner', password: 'demo-owner-123' },
  cashier: { username: 'cashier', password: 'demo-cashier-123' },
};

export async function createBoutique(db: Db, name: string, logins = DEMO_LOGINS) {
  return db.transaction(async (tx) => {
    const { boutiqueId, ownerId, recoveryCode } = await setUp(tx, {
      shopName: name, ownerName: 'Demo owner', ...logins.owner, stateCode: '36',
      address: 'Demo address, Hyderabad', phone: '9000000000', gstin: '36AAAAA0000A1Z5',
    });
    const [{ id }] = await rows<{ id: string }>(
      tx,
      `insert into app_user (boutique_id, username, name, password_hash, role) values ($1,$2,'Demo cashier',$3,'cashier') returning id`,
      [boutiqueId, logins.cashier.username, hashPassword(logins.cashier.password)],
    );
    const owner: User = { id: ownerId, boutiqueId, name: 'Demo owner', role: 'owner' };
    const cashier: User = { id, boutiqueId, name: 'Demo cashier', role: 'cashier' };
    return { boutiqueId, owner, cashier, recoveryCode };
  });
}

const sizes = (list: string[], colour: string, price: number, cost: number, quantity: number) =>
  list.map((size) => ({ size, colour, price, cost, quantity }));

export const SAMPLE_PRODUCTS = [
  { name: 'Kanchi Silk Saree', category: 'Sarees', hsnCode: '5407', variants: [
    { colour: 'Maroon', price: 649900, cost: 420000, quantity: 6 }, { colour: 'Peacock Blue', price: 649900, cost: 420000, quantity: 2 }] },
  { name: 'Mysore Crepe Saree', category: 'Sarees', hsnCode: '5407', variants: [
    { colour: 'Mustard', price: 289900, cost: 170000, quantity: 8 }, { colour: 'Bottle Green', price: 289900, cost: 170000, quantity: 5 }] },
  { name: 'Cotton Kurti', category: 'Kurtis', hsnCode: '6204', variants: sizes(['S', 'M', 'L', 'XL'], 'Indigo', 89900, 48000, 9) },
  { name: 'Festive Anarkali', category: 'Dresses', hsnCode: '6204', variants: sizes(['M', 'L'], 'Rose Pink', 329900, 190000, 4) },
  { name: 'Kundan Earrings', category: 'Jewellery', hsnCode: '7117', variants: [{ price: 59900, cost: 25000, quantity: 20 }] },
  { name: 'Embroidered Potli Bag', category: 'Accessories', hsnCode: '4202', variants: [{ colour: 'Gold', price: 74900, cost: 38000, quantity: 1 }] },
];

if (import.meta.main) {
  mkdirSync(new URL('../data', import.meta.url), { recursive: true });
  const db = await openDb(process.env.DATA_DIR ?? 'data/db');
  if ((await rows(db, 'select 1 from boutique')).length) {
    console.log('Data already exists, nothing changed.');
  } else {
    const shop = await createBoutique(db, 'Demo Boutique');
    await inBoutique(db, shop.boutiqueId, async (tx) => {
      for (const sample of SAMPLE_PRODUCTS) await createProduct(tx, shop.owner, sample);
    });
    console.log('Demo boutique created. Logins are in server/seed.ts.');
  }
  await db.close();
}
