# EMS

A multi-tenant operations and accounting app for small service businesses:
tickets and crews, attendance, inventory, sales, estimates, payments, a
party ledger (khata), reports, and a public website per workspace.

Next.js 16 (App Router, `src/proxy.ts`) · React 19 · Auth.js v5 · MongoDB
via Mongoose 9 · TanStack Query · Tailwind 4 · S3 + CloudFront for pictures.

## Requirements

- Node.js 20.9 or newer.
- **MongoDB running as a replica set.** Money writes (sales, payments,
  expenses), registration and invite acceptance run in multi-document
  transactions, which a standalone `mongod` refuses — every one of those
  requests would answer 500. MongoDB Atlas is a replica set already. For a
  local server, start it as a single-node set once:

  ```bash
  mongod --replSet rs0 --dbpath <data-dir>
  mongosh --eval "rs.initiate()"
  # then use: MONGODB_URI="mongodb://127.0.0.1:27017/ems?replicaSet=rs0"
  ```

- An S3 bucket (and ideally a CloudFront distribution) for uploads. Without
  one the app runs, but picture uploads are switched off.

## Setup

```bash
npm install
cp .env.example .env.local   # then fill it in — every variable is explained there
npm run dev
```

The variables that matter most:

| Variable | Why |
|---|---|
| `MONGODB_URI`, `MONGODB_DB` | The database (a replica set, see above). |
| `AUTH_SECRET` | Signs sessions and mobile tokens. 32+ random bytes. |
| `NEXT_PUBLIC_ROOT_DOMAIN` | The domain workspace sites hang off (`<slug>.<domain>`). Defaults to `localhost`; **must be set at build time in production**, or tenant sites won't resolve. |
| `SUPER_ADMIN_EMAILS` | Who may enter `/admin`. |
| `SUPER_ADMIN_BOOTSTRAP_TOKEN` | Only for opening the very first workspace; unset it afterwards. |
| `AWS_*` | Uploads. |
| `TRUST_PROXY` | Set to `1` only behind a proxy that overwrites `X-Forwarded-For`. |

### The first workspace

Workspaces are opened by invitation from a super admin, so the first one
needs the bootstrap path: put your address in `SUPER_ADMIN_EMAILS`, set
`SUPER_ADMIN_BOOTSTRAP_TOKEN`, open `/signup`, choose **Setting up this
deployment?**, and enter the token. Then unset the token.

### Workspace sites in development

`<slug>.localhost:3000` serves that workspace's published site — browsers
resolve `*.localhost` with no hosts-file changes.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Development server. |
| `npm run build` / `npm start` | Production build and server. |
| `npm run lint` | ESLint. |
| `npm test` | Unit tests (`tests/unit`, Node's built-in runner, no DB needed). |
| `npx next typegen` | Regenerates route types; run it before `tsc --noEmit` on a fresh checkout. |

One-off maintenance scripts live in `scripts/`. Each one is a dry run by
default and only writes with `--write`; read its header before running it,
and point it at the right database.

After deploying the release that introduced them, run once per database:

- `node scripts/migrate-attendance-keys.mjs --write` — moves attendance and
  roster rows onto per-workspace unique keys (builds the new index, then
  drops the old one). The app works before and after it runs.
- `node scripts/backfill-bill-settled-by-payments.mjs --write` — optional;
  marks old bills that their payments settled, so deleting such a payment
  reopens the bill as it does for new ones.

## Layout

- `src/app` — pages and API route handlers (`src/app/api/**/route.ts`).
- `src/proxy.ts` — runs before every request: CSP nonce, same-origin check
  on API writes, rate limits, and the rewrite of workspace subdomains onto
  `/sites/<slug>`.
- `src/lib/auth` — guards. Every API request re-checks the member and the
  workspace in the database (`requireUser` / `requireRole`); every query is
  scoped by the viewer's workspace.
- `src/lib`, `src/models`, `src/components` — domain logic, Mongoose models, UI.
- `docs/mobile` — API notes and an OpenAPI description for the mobile app.
