# Online app: hosting, database and backups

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

## 3. Create the administrator and start

```bash
npm run create-admin
```

```bash
npm start
```

Tables are created automatically. Open `/#/admin`, sign in and **Add shop** for each customer. Each owner then signs
in at the normal address and fills in Settings. No demo data is ever added to a hosted database.

## Backups

- While the server runs, it saves one encrypted backup a day to `BACKUP_DIR` and keeps the last 30.
- A failed backup is printed in the server log as `BACKUP FAILED`. Watch for it.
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

Use the `Dockerfile` on any container host, in the same region as the database. Provide `DATABASE_URL` and put
HTTPS in front. The image has not been built or deployed yet.

```bash
docker build -t boutique-billing .
```
