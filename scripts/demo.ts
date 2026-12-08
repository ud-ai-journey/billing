// Opens the desktop app on a separate demo shop with sample products, sales and a stitching order.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { inBoutique, openDb, rows } from '../server/db/db.ts';
import { completeBill } from '../server/modules/billing.ts';
import { createProduct } from '../server/modules/catalog.ts';
import { createOrder } from '../server/modules/stitching.ts';
import { createBoutique, DEMO_LOGINS, SAMPLE_PRODUCTS } from '../server/seed.ts';

const folder = resolve('data-demo');
mkdirSync(folder, { recursive: true });
const db = await openDb(`${folder}/database`);
if (!(await rows(db, 'select 1 from boutique')).length) {
  const shop = await createBoutique(db, 'Lakshmi Boutique');
  await inBoutique(db, shop.boutiqueId, async (tx) => {
    const ids: { id: string; price: number }[] = [];
    for (const sample of SAMPLE_PRODUCTS) {
      const made = await createProduct(tx, shop.owner, sample);
      made.variants.forEach((v, i) => ids.push({ id: v.id, price: sample.variants[i].price }));
    }
    const people = ['Meena Rao', 'Anitha Reddy', 'Fatima Begum', 'Sunita Sharma', 'Divya Nair'];
    for (let n = 0; n < 24; n++) {
      const item = ids[(n * 5) % ids.length];
      const when = new Date(Date.now() - ((n * 5) % 13) * 86_400_000);
      const bill = {
        requestKey: crypto.randomUUID(),
        customer: { mobile: `98765432${10 + (n % people.length)}`, name: people[n % people.length] },
        items: [{ variantId: item.id, quantity: 1 }],
        payments: [{ method: ['cash', 'upi', 'card'][n % 3], amount: Math.round(item.price / 100) * 100 }],
      };
      if (n < 10 || item.price < 100000) await completeBill(tx, shop.owner, bill, when);
    }
    await createOrder(tx, shop.owner, {
      customer: { mobile: '9876543210', name: 'Meena Rao' }, garmentType: 'Blouse', charge: 85000,
      extras: [{ name: 'Lining', charge: 15000 }], measurements: [{ name: 'Bust', value: '36' }],
      advance: 30000, advanceMethod: 'upi', dueDate: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
    });
  });
}
await db.close();
console.log(`Demo sign-in: ${DEMO_LOGINS.owner.username} (password is in server/seed.ts)`);
const electron = createRequire(import.meta.url)('electron') as unknown as string;
spawnSync(electron, ['desktop-build'], { stdio: 'inherit', env: { ...process.env, BILLING_DATA: folder } });
