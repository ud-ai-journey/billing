# Going live: database and backups

## 1. Create the database (you do this)

Any Postgres 15 or newer should work; the tests run on 17. With Supabase:

1. Create an account and a project. Choose the **Mumbai** region.
2. Set a long database password and keep it in a password manager.
3. Copy the **Session pooler** connection string.
4. Download the CA certificate from the database SSL settings.
5. Check which backups your plan includes. Do not assume a free plan has any.

## 2. Configure

```bash
cp .env.example .env
```

In `.env` set `DATABASE_URL`, `DATABASE_CA` (path to the certificate), `BACKUP_DIR` and `BACKUP_PASSWORD`. Never share this file.

## 3. Create your boutique and start

```bash
npm run create-boutique
```

```bash
npm start
```

The tables are created automatically. Then fill in **Settings**: address, GSTIN, GST scheme and GST rates. Add the cashier there too. Demo data is never added to a hosted database.

## Backups

- While the server runs, it saves one encrypted backup a day to `BACKUP_DIR` and keeps the last 30.
- The Home page warns if backups are off or more than two days old.
- `BACKUP_DIR` should be on a different machine or a synced drive from the database. If you host the app on a service that wipes its disk on restart, run `npm run backup` daily from another computer instead.
- Without `BACKUP_PASSWORD` a backup cannot be opened. Store it separately.
- Up to a day of sales can be lost when restoring from these. Provider point-in-time recovery narrows that.

Back up now:

```bash
npm run backup
```

Prove a backup works (do this monthly; it does not touch your data):

```bash
npm run backup:check -- path/to/billing-file.bbk
```

Recover into a **new, empty** database (point `DATABASE_URL` at it first):

```bash
npm run restore -- path/to/billing-file.bbk
```

## Where the app runs

The app server should sit in the same region as the database, because saving one bill takes several round trips. To host it, set `HOST=0.0.0.0` and `NODE_ENV=production`, and put it behind HTTPS. This has not been deployed anywhere yet.

## Before real sales

- [ ] Accountant has approved the GST rates and a sample invoice
- [ ] Printer and scanner tried at the counter
- [ ] One backup checked with `backup:check`
