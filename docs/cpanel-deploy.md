# cPanel hosting — API + Worker

This app is a **pnpm monorepo**. On cPanel you typically host:

| Piece | What | cPanel approach |
| --- | --- | --- |
| **Web** | Vite SPA | Build locally → upload `apps/web/dist` (+ `.htaccess`) |
| **API** | Express | Setup Node.js App #1 → long-lived process |
| **Worker** | Jobs / email / CBE sync | Setup Node.js App #2 → **separate application root** |
| **Database** | Neon Postgres | Stays on Neon (not cPanel MySQL) |

> Do **not** use cPanel’s **Run NPM Install** button. It runs `npm`; this workspace requires **pnpm** (`npx pnpm@10.13.1 …`).

cPanel **requires a unique Application root per Node app**. API and worker cannot share one folder. Use two directories (two clones, or a clone + a copy).

On cPanel only, use the hoisted install layout so nested pnpm symlinks do not fail:

```bash
cp .npmrc.cpanel .npmrc
```

Keep the default repo `.npmrc` on your PC (isolated linker).

---

## Prerequisites

- Node.js **20+** (22.x works) in Setup Node.js App
- Plan capacity for **two** Node processes (PMEM / process limits). If create fails with `cagefs_enter: Unable to fork`, ask the host to raise limits or run the worker elsewhere.
- Neon `DATABASE_URL` (and preferably `DIRECT_URL` for migrations)
- Outbound access to Neon on port **5432** when possible (see [Neon connectivity](#neon-connectivity))

Suggested folders:

| App | Application root |
| --- | --- |
| API | `repositories/plexsol-business-manager-api` |
| Worker | `repositories/plexsol-business-manager-workers` |

Each must contain the full monorepo: `package.json`, `apps/`, `packages/`, `pnpm-lock.yaml`, `.npmrc`.

---

## Part A — API

### A1. Create the Node.js application

In cPanel → **Setup Node.js App** → Create:

| Field | Value |
| --- | --- |
| Node.js version | `22.x` (or 20.x) |
| Application mode | **Production** |
| Application root | e.g. `repositories/plexsol-business-manager-api` |
| Application URL | API host (e.g. `business-managment-api.plexsol.com`), path empty |
| Application startup file | `apps/api/dist/index.js` |

Save. Do **not** use “Run NPM Install”.

### A2. Enter the Node virtual environment

Run activate and `cd` as **two separate lines** (do not paste them stuck together):

```bash
source /home/USER/nodevenv/repositories/plexsol-business-manager-api/22/bin/activate

cd /home/USER/repositories/plexsol-business-manager-api

ls apps
ls apps/api
```

You should see `api`, `web`, `worker` under `apps/`.

### A3. Env file on disk

Put a root `.env` in this folder (or rely only on the Node app UI env vars). Minimum for build/runtime:

- `DATABASE_URL`
- Prefer also `DIRECT_URL`, `SESSION_SECRET`, `CORS_ORIGIN`, `APP_WEB_URL`, `API_HOST`, `API_PORT`

### A4. Install dependencies

```bash
npx pnpm@10.13.1 install --ignore-scripts
```

`--ignore-scripts` skips the root postinstall shared build (can hang a long time on shared CPU).

If a previous install left a broken tree:

```bash
rm -rf node_modules apps/*/node_modules packages/*/node_modules
npx pnpm@10.13.1 install --ignore-scripts
```

### A5. Build (order matters)

**Always generate Prisma Client before building `@plexsol/database`.**  
If you skip generate, `tsc` fails with missing exports (`PrismaClient`, `PaymentAllocation`, `Prisma.Decimal`, etc.).

```bash
npx pnpm@10.13.1 --filter @plexsol/shared build
npx pnpm@10.13.1 --filter @plexsol/database generate
npx pnpm@10.13.1 --filter @plexsol/database build
npx pnpm@10.13.1 --filter @plexsol/api build
```

On newer commits, `database` `build` also runs generate automatically — still run **generate explicitly** on the server so older clones and failed generates are obvious.

### A6. Migrations

Prefer from a machine that can reach Neon (often your **local PC**):

```bash
pnpm db:migrate:deploy
```

On cPanel you may see `P1001: Can't reach database server`. Apply migrations from local; the API still needs Neon at **runtime**.

### A7. Environment variables (API Node UI)

| Variable | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | Yes | `production` |
| `DATABASE_URL` | Yes | Neon pooled URL (`sslmode=require`) |
| `DIRECT_URL` | Recommended | Neon direct URL |
| `SESSION_SECRET` | Yes | Long random secret (≥16 chars) |
| `CORS_ORIGIN` | Yes | Exact web origin |
| `APP_WEB_URL` | Yes | Same public web URL (password-reset links) |
| `API_HOST` | Yes | `0.0.0.0` |
| `API_PORT` | Yes | Port cPanel assigns (map their `PORT` if needed) |

Restart the app after changing env vars.

### A8. Verify API

```text
https://YOUR-API-HOST/health
https://YOUR-API-HOST/health/ready
```

---

## Part B — Worker

cPanel will reject a second app on the same root:

> The application cannot be located inside of already existing one…

Use a **different folder**. Recommended: **fresh git clone** (easier updates than `cp -a`).

### B1. Clone a second copy of the repo

```bash
cd ~/repositories
git clone <YOUR_REPO_URL> plexsol-business-manager-workers
cd plexsol-business-manager-workers
```

Copy env from the API folder if helpful:

```bash
cp ~/repositories/plexsol-business-manager-api/.env ~/repositories/plexsol-business-manager-workers/.env
```

### B2. Create the Node.js application (Worker)

| Field | Value |
| --- | --- |
| Node.js version | Same as API (`22.x`) |
| Application mode | **Production** |
| Application root | `repositories/plexsol-business-manager-workers` (**must differ** from API) |
| Application URL | Worker host/subdomain (or whatever cPanel assigns) |
| Application startup file | `apps/worker/dist/index.js` |

If create fails with resource / `Unable to fork` errors, the plan cannot run two Node apps — upgrade limits or host the worker elsewhere.

### B3. Activate + install (this folder only)

```bash
source /home/USER/nodevenv/repositories/plexsol-business-manager-workers/22/bin/activate

cd /home/USER/repositories/plexsol-business-manager-workers

npx pnpm@10.13.1 install --ignore-scripts
```

Do **not** skip install here just because the API folder already has `node_modules`. This is a separate tree.

### B4. Build worker dependencies (same generate-before-build rule)

```bash
npx pnpm@10.13.1 --filter @plexsol/shared build
npx pnpm@10.13.1 --filter @plexsol/database generate
npx pnpm@10.13.1 --filter @plexsol/database build
npx pnpm@10.13.1 --filter @plexsol/worker build
```

You do **not** need to build `@plexsol/api` in the worker folder.

Confirm:

```bash
ls apps/worker/dist/index.js
```

### B5. Environment variables (Worker)

The **API** loads the monorepo root `.env` automatically. The **worker** does too (after deploying a build that includes dotenv load). A root `.env` in the worker folder is enough **if** that code is deployed.

cPanel Node UI env vars also work and override `.env` when set. Minimum:

| Variable | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | Yes | `production` |
| `DATABASE_URL` | Yes | Same Neon DB as API (must exist in UI **or** root `.env`) |
| `WORKER_ENABLED` | Yes | `true` (if `false`, the process exits immediately) |
| `WORKER_POLL_INTERVAL_MS` | Optional | e.g. `15000` |
| `WORKER_HEALTH_PORT` | Recommended on cPanel | Set equal to cPanel’s **`PORT`** (see below) so `/health` works on the public URL |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASSWORD` | Optional | Real email; leave host empty for console |
| `EMAIL_FROM` | Optional | From address |

**LiteSpeed cPanel note (`lsnode`)**

On this host the worker runs as `lsnode` and LiteSpeed proxies via a **Unix socket**, not `PORT`:

```text
LSNODE_SOCKET=/usr/local/lsws/extapp-sock/APVH_….sock
```

`echo $PORT` in SSH is often empty — that is normal. Deploy a worker build that listens on `LSNODE_SOCKET` (see `apps/worker` health server). You do **not** need `WORKER_HEALTH_PORT` for the public workers URL in that setup.

Restart the worker app after uploading the new `apps/worker/dist`.

#### Why `https://…workers…/health` returns 503

Common causes:

1. **Build incomplete** — `apps/worker/dist/index.js` missing (Prisma generate/build failed). Fix build, then restart.
2. **App not running** — check cPanel Node app status / stderr logs; `WORKER_ENABLED` must be `true`.
3. **Wrong port** — older builds only open health on `WORKER_HEALTH_PORT` (default **0 = disabled**). cPanel proxies the public URL to its injected `PORT`. Deploy the worker build that prefers `PORT`, or set `WORKER_HEALTH_PORT` to the same port cPanel shows for that app.
4. **Neon blocked** — `/health` can still work once listening; `/health/ready` returns 503 if the DB is unreachable.

Without the worker: no reminder emails, overdue draft processing, or automatic CBE rate sync.

### B6. Alternative: copy instead of clone

After the API folder is fully built:

```bash
cp -a ~/repositories/plexsol-business-manager-api ~/repositories/plexsol-business-manager-workers
```

Then create the Node app on the **new** root with startup `apps/worker/dist/index.js`. A full copy includes `node_modules`/`dist`, so you may only need to ensure `apps/worker/dist` exists. For ongoing updates, a **git clone + pull** is usually clearer than repeated `cp -a`.

---

## Updating after code changes

### API folder

```bash
source /home/USER/nodevenv/repositories/plexsol-business-manager-api/22/bin/activate
cd ~/repositories/plexsol-business-manager-api

git pull
npx pnpm@10.13.1 install --ignore-scripts
npx pnpm@10.13.1 --filter @plexsol/shared build
npx pnpm@10.13.1 --filter @plexsol/database generate
npx pnpm@10.13.1 --filter @plexsol/database build
npx pnpm@10.13.1 --filter @plexsol/api build
```

Restart the API Node app. Run `pnpm db:migrate:deploy` from local if needed.

### Worker folder (separate clone)

```bash
source /home/USER/nodevenv/repositories/plexsol-business-manager-workers/22/bin/activate
cd ~/repositories/plexsol-business-manager-workers

git pull
npx pnpm@10.13.1 install --ignore-scripts
npx pnpm@10.13.1 --filter @plexsol/shared build
npx pnpm@10.13.1 --filter @plexsol/database generate
npx pnpm@10.13.1 --filter @plexsol/database build
npx pnpm@10.13.1 --filter @plexsol/worker build
```

Restart the worker Node app.

Keep both clones on the **same git commit** when you deploy.

---

## Web (static) — short reminder

On your PC:

```bash
# PowerShell
$env:VITE_API_URL="https://YOUR-API-HOST"
pnpm --filter @plexsol/web build
```

Upload **contents** of `apps/web/dist/` (includes `.htaccess` from `apps/web/public/.htaccess`). Rebuild the web app whenever the public API URL changes (`VITE_API_URL` is baked in at build time).

---

## Neon connectivity

| Symptom | Likely cause | What to do |
| --- | --- | --- |
| `P1001` on migrate | Host/network cannot reach Neon | Migrate from local; confirm outbound `5432` |
| API `/health` ok but `/health/ready` down | DB/Prisma issue (not “API down”) | Check `DATABASE_URL`; restart Node app after Prisma panics |
| Worker log: `PANIC: timer has gone away` / `PrismaClientRustPanicError` | Query engine died (often after a bad tick); **not recoverable in-process** | Fully **Restart** the worker Node app; use `sslmode=require` without `channel_binding=require`; keep poll ≥15s; if it repeats under LVE, host worker elsewhere |
| Works on PC, fails on cPanel | Firewall / bad URL / panicked engine | Confirm Neon URL; restart apps; test `/health/ready` |
| Wrong DB | Stale `.env` | Align Node UI env with Neon console |

API and worker **must** reach Neon at runtime. Static web on cPanel is fine either way.

---

## Command cheat sheets

### API

```bash
source /home/USER/nodevenv/repositories/plexsol-business-manager-api/22/bin/activate
cd /home/USER/repositories/plexsol-business-manager-api

npx pnpm@10.13.1 install --ignore-scripts
npx pnpm@10.13.1 --filter @plexsol/shared build
npx pnpm@10.13.1 --filter @plexsol/database generate
npx pnpm@10.13.1 --filter @plexsol/database build
npx pnpm@10.13.1 --filter @plexsol/api build
```

Startup: `apps/api/dist/index.js` → `GET /health`, `GET /health/ready`

### Worker

```bash
source /home/USER/nodevenv/repositories/plexsol-business-manager-workers/22/bin/activate
cd /home/USER/repositories/plexsol-business-manager-workers

npx pnpm@10.13.1 install --ignore-scripts
npx pnpm@10.13.1 --filter @plexsol/shared build
npx pnpm@10.13.1 --filter @plexsol/database generate
npx pnpm@10.13.1 --filter @plexsol/database build
npx pnpm@10.13.1 --filter @plexsol/worker build
```

Startup: `apps/worker/dist/index.js`  
Env: `WORKER_ENABLED=true` + same `DATABASE_URL`

---

## Related docs

- General architecture and Docker/PaaS: [`docs/deployment.md`](./deployment.md)
- Env template: [`.env.example`](../.env.example)
