# Acceptance checklist and delivery status

Status levels: **CREATED** (code exists) → **TESTED** (passes automated tests or was run locally) → **DEPLOYED** (running on the production host) → **LIVE VERIFIED** (the public URL responds and fresh worker updates are observed).

**Current overall status: CREATED + TESTED. Not deployed. Not live.**
No hosting account, domain or API key was provided, and nothing was purchased or deployed. The build sandbox has no outbound internet access, so live ingestion of the real feeds could not be observed there.

| # | Criterion | How to verify | Status |
|---|---|---|---|
| 1 | Catalog loads, schema-validates and syncs | `npm run validate:catalog` → 21 feeds, 0 errors | TESTED |
| 2 | Workers run unattended, independent of browsers | `docker compose ps` worker healthy; close all tabs; `/api/health/worker` stays 200 | TESTED locally (heartbeat, scheduler, end-to-end drain test) — DEPLOYED pending |
| 3 | Per-source ingestion proven | Admin → Feeds: each enabled feed shows `verified_runtime`, last poll `ok`, items seen > 0 | TESTED with mock feeds; **real feeds pending deployment** (sandbox has no internet) |
| 4 | Actual new items visible | `/api/flashes?demo=exclude` returns non-demo flashes whose `published_at` is within the last hour | pending deployment |
| 5 | Deduplication validated | tests: same-publisher URL/title dedupe, cross-language clustering, wire copy, syndicated copy, same owner | TESTED |
| 6 | Verification rules | tests: single source ≠ corroborated; official needs an official domain; disputed needs conflicting evidence | TESTED |
| 7 | Review gate | tests: defamatory single source held; approval publishes; rejection retracts | TESTED |
| 8 | Admin login, RBAC, CSRF, audit | tests + Admin UI screenshot | TESTED |
| 9 | STALE DATA warning | banner shown when the worker is down or no poll succeeds within 30 min (seen locally: no internet) | TESTED |
| 10 | Readiness is honest | `/api/health/ready` = 503 when the worker stops or ingest is stale (tests) | TESTED |
| 11 | Alerting | 3 consecutive failures → admin alert, auto-disable for unavailable feeds; dead-letter alert; webhook | TESTED (webhook delivery pending real URL) |
| 12 | Restart recovery | expired-lease re-queue test; graceful stop releases leases | TESTED |
| 13 | LLM outage / budget fail-safe | tests: provider failure → fallback; budget reached → no calls | TESTED (real provider pending key) |
| 14 | Mobile + desktop UI (minimal single-column live page) | Playwright screenshots at 1600×900 and 390×844, no console errors | TESTED |
| 15 | Migrations | fresh DB gets all tables; re-run is a no-op | TESTED |
| 15a | robots.txt respected | tests: disallow disables + alerts; unreachable = assume disallow | TESTED |
| 15b | Metrics + error tracking | `/api/metrics` (token or admin); 5xx → admin alert + webhook | TESTED |
| 16 | Docker build / compose | `docker compose up --build` | CREATED (no Docker daemon in the build sandbox) |
| 17 | HTTPS / domain / backups | Caddy TLS, Litestream snapshots visible | CREATED |
| 17a | GitHub Actions + Pages deployment | workflow dry-run locally (migrate → run-once → export → static build → page served) | TESTED locally; DEPLOYED pending repo access |
| 18 | LIVE VERIFIED | public URL → `/api/health/ready` 200 **and** a new non-demo flash appears within one poll interval | **not yet** |

## Go-live sign-off (fill in on deployment)
- Public URL: ____________ · Ready 200 at: ________ IST
- Feeds verified_runtime: ___ / 20 · Disabled with reason: ____________
- First live (non-demo) flash observed: event_key ________ at ________ IST
- Restart test: `docker compose restart worker` → heartbeat recovered at ________ · no duplicate flashes
- Alert test: disable a feed's DNS or URL in staging → alert received at ________
- Legal and terms review completed by: ____________
