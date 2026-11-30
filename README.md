# Supstaff

A calm, welcoming desktop web app for support staff in a supported-living
service — handovers, medication (eMAR), welfare checks, night building checks
and maintenance reports in one place, with every action timestamped and auditable for the
manager.

Built with Next.js 16 (App Router) · Drizzle ORM · Postgres (node-postgres
driver) · Auth.js · Tailwind + shadcn/ui. Deploys to **Vercel** (with Neon) or
as a **Docker image** to any cloud (Azure, AWS, Oracle) with any Postgres 15+ —
see [Running in Docker](#running-in-docker--a-customers-cloud).

## Status

| Phase | Scope | State |
| --- | --- | --- |
| 0 | Foundation: auth, roles, staff + residents, audit log, outbox, design system | **built** |
| 1 | Handovers | **built** |
| 2 | Night building checks | **built** |
| 3 | Full eMAR | **built** |
| 4 | Building reports + housing officer dashboard | **built** |
| 4b | Welfare checks — per-resident plans, configurable escalation rules | **built** |
| — | Waking night checklist: welfare rounds, end-of-shift checklist, escalations | **built** |
| 5 | Salesforce integration (residents in, Daily Logs out) | **built** (awaiting field names + sandbox) · Saw-it + insights planned |

Change history: [`docs/PROGRESS.md`](docs/PROGRESS.md)

## Local setup

1. **Install deps**

   ```bash
   npm install
   ```

2. **Database** — provision Neon via the Vercel Marketplace (one-time browser
   step to accept terms), then pull env vars:

   ```bash
   vercel integration add neon
   vercel env pull .env.local
   ```

   Or point `DATABASE_URL` in `.env.local` at any Postgres 15+ instance.

3. **Env** — copy `.env.example` to `.env.local` and fill in `AUTH_SECRET`
   (`openssl rand -base64 32`). On Vercel, `DATABASE_URL` comes from the Neon
   integration; anywhere else, point it at your own Postgres.

4. **Schema + seed**

   ```bash
   npm run db:push          # create tables
   npm run seed             # create the first site + manager account
   npm run seed -- --demo   # ...also add a few demo residents
   ```

   The seed prints a temporary manager password. Sign in, set your own
   password, then add staff and residents from the app.

5. **Run**

   ```bash
   npm run dev
   ```

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run build` / `start` | Production build / serve |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Unit tests next to the code (welfare engine, rules, time zones) + the behaviour suite in `tests/`, tracked in `docs/TESTING.md` |
| `npm run test:watch` | Re-run tests on save |
| `npm run lint` | ESLint |
| `npm run db:push` | Push schema to the database |
| `npm run db:generate` | Generate a SQL migration from schema changes |
| `npm run db:studio` | Drizzle Studio |
| `npm run seed` | Seed site + manager (`-- --demo` for demo data) |
| `npm run seed:maintenance` | Seed a housing officer + demo building reports |
| `npm run seed:welfare` | Publish default welfare rules, plans + demo welfare activity |
| `npm run build:ops` | Bundle `migrate` / `seed` / `sf-link` / `cron` entrypoints for the Docker image |
| `npm run sf:link-site -- <projectId>` | Link the site to its Salesforce project |

## Salesforce integration

Off until the `SALESFORCE_*` variables are set (see `.env.example`).

| Direction | What | How |
| --- | --- | --- |
| Salesforce → Supstaff | Residents of the site's **project** (Contacts) | Full snapshot pulled per project every 15 min (daily on Vercel Hobby), diffed and applied in one transaction. Matched by Salesforce ID; a hand-entered resident is linked only on an exact, unique name + date-of-birth match. Missing from Salesforce → discharged (archived, never deleted). An empty or mostly-empty snapshot discharges nobody. |
| Supstaff → Salesforce | One **Daily Log** (`In_Form_Action__c`, Daily Log record type) per resident card with content, on handover submit | Transactional outbox, claimed with `FOR UPDATE SKIP LOCKED`, delivered as an **upsert on an external ID** (`<handoverId>:<residentId>`), so retries after a timeout never duplicate. Waits (and retries) until every resident on it is linked. |

- Link a site to its project: `npm run sf:link-site -- <projectId>` (or `node sf-link.cjs <projectId>` in the image).
- Once linked, name, preferred name, room, date of birth and admission date are **owned by Salesforce** and read-only in Supstaff. Risk flags, support notes, key worker and leave status stay in Supstaff.
- Only the mapped fields are fetched (data minimisation). Give the integration user read access to just those Contact fields for the relevant projects, and create/edit on `In_Form_Action__c`.
- **Riverside's admin needs to add** one field: `In_Form_Action__c.Supstaff_Id__c`, Text(80), *External ID* + *Unique*.
- Field names are placeholders until confirmed — see `src/lib/salesforce/config.ts`.

## Running in Docker / a customer's cloud

One image runs every role. Builds need no internet access beyond the npm
registry (fonts are self-hosted), and the app runs as a non-root user.

```bash
docker build -t supstaff .

# every deploy — idempotent, safe with several replicas (advisory lock)
docker run --rm -e DATABASE_URL=... supstaff node migrate.cjs
# first deploy only — creates the site + manager, prints a temp password
docker run --rm -e DATABASE_URL=... supstaff node seed.cjs

# the app
docker run -p 3000:3000 -e DATABASE_URL=... -e AUTH_SECRET=... \
  -e AUTH_URL=https://supstaff.example.org -e CRON_SECRET=... supstaff
# scheduled jobs — reads the same schedules as vercel.json (UTC)
docker run -e APP_URL=http://<app-host>:3000 -e CRON_SECRET=... supstaff node cron.cjs
```

Or everything on one machine, with its own Postgres: `cp .env.example .env`,
fill in `AUTH_SECRET` and `CRON_SECRET`, then `docker compose up --build`.

| Concern | How it works in a container |
| --- | --- |
| Database | Any Postgres 15+ via `DATABASE_URL` (Azure Database for PostgreSQL, RDS, Neon…). Use `?sslmode=require` for hosted ones. |
| Health probe | `GET /api/health` (process up) · `GET /api/health?db=1` (can reach Postgres, 503 if not). |
| Scheduled jobs | `node cron.cjs`, or the platform's scheduler (e.g. Azure Container Apps jobs) calling `/api/cron/*` with `Authorization: Bearer $CRON_SECRET`. |
| Timezone | Image sets `TZ=Europe/London`, matching the test suite. |
| Base image | `node:22-bookworm-slim` by default; override with `--build-arg NODE_IMAGE=<your approved mirror>` in locked-down environments. |

## Roles

- **Bank staff** — temporary/agency. Operational tasks only; cannot edit
  residents, templates, medication setup or other staff. Optional engagement
  end-date auto-deactivates the account.
- **Support officer** — permanent staff. All operational tasks; can edit
  resident day-to-day info and welfare plans, and be a key worker. The
  manager can name one as **welfare rules deputy** to edit and publish the
  service's welfare rules.
- **Housing officer** — building only. Triage building reports and
  night-check building findings on `/building`; no access to residents,
  handovers, medication or night-check rounds.
- **Manager** — full access, including staff management, the audit log and
  (later) insights. Holds the technical `admin` flag.

### Signing in

| Who | How | Can see / do |
| --- | --- | --- |
| Managers, support officers | **Microsoft work account** (Entra ID, one tenant) | Everything their role allows |
| Agency (bank) staff | Supstaff email + password | Handovers for the **current and previous shift** only · night checks · building reports · residents' name, room, risk flags and support notes. **No medication**, no date of birth, legal full name, admission date, key worker or medicines. |

- Microsoft accounts are linked to a staff record by email **once**, then by the
  account's immutable object ID (`staff.entra_oid`). A reused email that's
  already linked to someone else is refused.
- Until the three `AUTH_MICROSOFT_ENTRA_ID_*` variables are set, passwords work
  for everyone (local dev, demos), so a fresh install can't lock you out.
- Sessions re-read the staff row every 5 minutes: deactivating someone, ending
  an agency engagement or changing a role takes effect within 5 minutes.
- Microsoft users set their signing PIN within 10 minutes of a fresh Microsoft
  sign-in (step-up) instead of confirming with a password.
- Shift times (`src/lib/shifts.ts`, UK time): early 08:00–16:00, late
  13:00–21:00, night 20:45–08:00.

Actions that must be legally attributable (handover submit, night-check
complete, medication sign-off, publishing welfare rules) additionally require a short **signing PIN**
so staff can confirm identity quickly on a shared office desktop.

## Key directories

```
src/
  db/            Drizzle schema + lazy client
  lib/           auth, rbac, audit, outbox, roles, nav
  app/
    login/ welcome/ denied/     Auth flows
    (app)/                       Authenticated shell + features
      residents/  staff/  audit/  account/  design/
      handovers/ welfare/ medication/ night-checks/ maintenance/ building/ insights/
    api/auth/  api/cron/  api/health/
  proxy.ts       Lightweight auth gate (real checks live in layouts/actions)
ops/             Docker entrypoints: migrate, cron runner (+ schedule parser)
```
