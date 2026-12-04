# Deployment runbook

Target: one Linux VM with Docker Engine and Compose v2. Keep all secrets in `.env` and `.env.litestream` on the server with `chmod 600`. Never put them in git, chat or tickets.

## 1. Provision
1. Create the VM: Ubuntu 24.04 LTS, 2 vCPU / 4 GB, 50 GB SSD, in an Indian region. Allow inbound 22 (your IP only), 80 and 443.
2. Install Docker Engine and the Compose plugin. Create a non-root deploy user in the `docker` group. Enable unattended security upgrades.
3. DNS: point an `A`/`AAAA` record for your domain (for example `flash.example.in`) at the VM. Wait for it to resolve.
4. Create an S3-compatible bucket for backups, with a least-privilege key limited to that bucket.

## 2. Configure
```bash
git clone <your repo> /opt/ipf && cd /opt/ipf
cp .env.example .env && chmod 600 .env
#   set PUBLIC_BASE_URL=https://<domain>, TRUST_PROXY=true, SESSION_SECRET=$(openssl rand -base64 48)
#   set LLM_API_KEY, current LLM_*_USD_PER_MTOK prices, budgets, ALERT_WEBHOOK_URL
printf 'LITESTREAM_ACCESS_KEY_ID=...\nLITESTREAM_SECRET_ACCESS_KEY=...\n' > .env.litestream && chmod 600 .env.litestream
#   edit deploy/Caddyfile (domain) and deploy/litestream.yml (bucket, endpoint)
```

| Service | Command | Restart | Health check | Notes |
|---|---|---|---|---|
| migrate | `src/db/migrate.js` | no (one-shot) | exit 0 | runs before web and worker on every deploy |
| web | `src/web/server.js` | unless-stopped | `/api/health/live` | bound to 127.0.0.1; only Caddy is public |
| worker | `src/worker/index.js` | unless-stopped | `scripts/worker-health.js` (heartbeat < 90 s) | exactly **one** worker per database |
| caddy | caddy:2 | unless-stopped | — | TLS via Let's Encrypt; SSE flush disabled |
| litestream | litestream replicate | unless-stopped | — | continuous WAL replication + 6 h snapshots |

## 3. First start
```bash
docker compose --profile prod up -d --build
docker compose ps                      # web, worker, caddy, litestream "Up (healthy)"
docker compose run --rm -it web node --disable-warning=ExperimentalWarning scripts/create-admin.js --username <you> --role admin
#   (type the password at the prompt; repeat with --role reviewer for editors)
curl -s https://<domain>/api/health/ready | jq .   # becomes 200 once feeds poll successfully
```
After the first polls, open Admin → Feeds. Each catalog feed moves from `candidate_verify_on_deploy` to `verified_runtime` on its first successful parse, or to `failed_runtime` if it is auto-disabled. In pre-deployment probing the two `indianewsnetwork.com` feeds returned client errors, so expect them to be disabled and alerted. Remove or replace them in the catalog.

Do **not** seed demo data in production. If you do, it is clearly labelled and can be removed with `npm run seed:clear-demo`.

## 4. Monitoring and alerting
- Point an external uptime monitor at `https://<domain>/api/health/ready`. Alert on non-200 for more than 5 minutes. A 503 body states which check failed: database, worker heartbeat or feed ingest.
- `ALERT_WEBHOOK_URL` receives feed auto-disable and dead-letter alerts. Staleness, quiet-feed and LLM alerts appear in Admin → Overview.
- Logs are JSON lines on stdout (`docker compose logs -f worker`). The last 20k entries are also kept in Admin → Logs.

## 5. Routine operations
- **Disable or enable a feed, change its interval, poll now:** Admin → Feeds (admin role). Every action is audited.
- **Failed jobs:** Admin → Jobs & failures → dead → Retry.
- **Reviews:** Admin → Review queue (approve, or reject with a note, which retracts). Corrections and evidence go through Admin → Edit a flash; each creates a public revision.
- **Catalog change:** edit `config/india-news-rss.json`, run `npm run validate:catalog`, redeploy. Admin overrides survive the redeploy.

## 6. Deploy a new version / rollback
```bash
git fetch && git checkout <tag>
docker compose exec litestream litestream snapshots /data/ipf.sqlite   # confirm a recent snapshot exists
docker compose --profile prod up -d --build                          # migrate runs first; worker drains on SIGTERM
```
Migrations are forward-only. **Rollback:**
1. Check out the previous tag and run `docker compose up -d --build`.
2. If a migration must be undone, stop web and worker.
3. Run `litestream restore -o /data/ipf.sqlite -timestamp <before-deploy> s3://...` into the volume.
4. Start the services again.

## 7. Disaster recovery
Lose the VM → provision a new one (steps 1–2) → run `litestream restore` before the first `up` → start the services. Recovery point is seconds, from continuous WAL replication. Recovery time is about 15–30 minutes.

## 8. Restart recovery (verified by tests)
If the worker is killed mid-job, its lease expires (5 min) and another start re-queues the job. On `SIGTERM` the worker finishes in-flight jobs (up to 20 s), releases its leases and removes its heartbeat. Polling is idempotent per feed and schedule slot, and article processing is idempotent per article.
