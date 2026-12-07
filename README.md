# Boutique Billing

Billing and stock for a boutique: products, barcode labels, GST invoices, customers and daily figures.
Everything runs and stays on one computer. No accounts or database server are needed.

## Windows counter PC

1. Install Node.js 24 from nodejs.org.
2. Download this project and double-click `start-windows.bat`.
3. The first time, it asks for the boutique name and an owner login.

Keep the black window open while billing. Then fill in Settings: address, GSTIN and GST rates.

## Your data

| Folder | What it is |
|---|---|
| `data/` | The working records. Do not edit or delete. |
| `shop-data/<date>/` | Readable JSON copies, refreshed every 10 minutes after changes, 30 days kept. |

Both are on the same disk, so copy `shop-data` to a pen drive or another computer regularly.
To save copies straight into a synced folder, set `COPY_DIR` in `.env`.

To recover: stop the app, rename `data` to `data-old`, then run:

```bash
npm run restore-copy -- shop-data/2026-12-07
```

## Developing

```bash
npm install
```

```bash
npm run seed
```

```bash
npm start
```

`npm run seed` adds demo data; its logins are in `server/seed.ts`. Never use it for a real shop. Tests: `npm test`.

An optional hosted setup is described in [docs/hosting.md](docs/hosting.md).
