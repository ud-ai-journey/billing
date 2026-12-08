# Boutique Billing

Billing, stock, returns, stitching and reports for a boutique, in plain language. One codebase, two apps:

| | Offline app | Online app |
|---|---|---|
| What it is | Windows desktop program | Website for many shops |
| Where data lives | On the shop's PC, plus JSON copies | Hosted Postgres |
| Internet | Not needed | Needed |
| Set up by | The shop, on first run | The software administrator |

The two do not sync with each other.

- [User guide](docs/user-guide.md) for shop staff
- [Handover checklist](docs/handover.md) before giving it to a client
- [Online hosting](docs/hosting.md)
- [Data model](docs/data-model.md)

## See it

Opens the desktop app with a demo shop (sign in as `owner`; password in `server/seed.ts`):

```bash
npm run demo
```

Opens it as a brand-new shop, with first-run setup:

```bash
npm run desktop
```

## Build for Windows

On GitHub, the "Test and build the Windows installer" action produces `BoutiqueBilling-Setup-<version>.exe`.
On a Mac without Rosetta, build the portable zip instead:

```bash
npm run dist:windows-zip
```

## Develop

Needs Node 24.

```bash
npm install
```

```bash
npm test
```

```bash
npm run test:postgres
```

Layout: `server/modules` (business rules), `server/db/migrations` (database; never edit a released file, add one),
`web/src` (screens), `desktop` (offline app shell), `scripts`, `test`.
