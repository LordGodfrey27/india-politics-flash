# India Politics Flash — Architecture, deployment, costs, licensing

## 1. Architecture at a glance

```
                  ┌───────────────────────── single VM (Docker Compose) ─────────────────────────┐
 Readers ──HTTPS──▶ Caddy (TLS, HTTP/2) ──▶ web  (Node 22, node:http)                              │
                  │                          • public pages + JSON API + SSE /api/stream           │
                  │                          • /api/health/live · /ready · /worker                 │
 Editors ─HTTPS──▶│                          • /admin (scrypt + signed cookie, RBAC, CSRF, audit)  │
                  │                               ▲  reads / small admin writes                    │
                  │                               │                                                │
                  │                     SQLite (WAL) on persistent volume ◀── Litestream ──▶ S3 backup
                  │                               │                                                │
                  │                               ▼  durable job table, leases, dead-letter        │
                  │   worker (always-on, separate process, restart: unless-stopped)                │
                  │     scheduler ─▶ poll_feed ─▶ process_article ─▶ cluster ─▶ verify ─▶ flash    │
                  │                     │               │                                          │
                  └─────────────────────┼───────────────┼──────────────────────────────────────────┘
                                        ▼               ▼
                           20 publisher RSS feeds    LLM API (server-side key, cost ceiling)
```

**Processes.** `web` and `worker` are separate long-running processes sharing one database. The worker is driven by its own timers, never by a browser: closing every tab changes nothing. Readiness fails if no worker heartbeat is seen for 90 s or no feed has polled successfully for 30 min.

**Pipeline per item.**
1. **Poll** (per-feed interval, minimum 5 min, jittered). `robots.txt` is checked first and cached for 24 h (RFC 9309). A disallow disables the feed and alerts an admin; an unreachable `robots.txt` is treated as a disallow and counted as a transient failure. Then: SSRF-checked URL (https only, catalog host allowlist, public IPs only, redirects re-checked), conditional GET with ETag/Last-Modified, 12 s timeout, at most 3 attempts with exponential backoff and jitter, Retry-After honoured, 5 MB cap. Parse failures **fail closed** (nothing stored). Three consecutive "unavailable" failures auto-disable the feed and alert an admin. Transient failures alert at 3 and disable at 10.
2. **Store** RawArticle with same-publisher dedupe (unique `(feed, guid)` and `(publisher, canonical URL)`, title hash within 72 h). Items older than 48 h are skipped. Future publisher timestamps are clamped and flagged.
3. **Classify.** A cheap multilingual keyword prefilter drops sports, entertainment and lifestyle items before any model spend. Then the LLM call returns strict JSON (translation, neutral headline and summary, entities, topics, urgency, sensitivity flags, wire agency). The output is schema-validated, retried once with the validator error, and falls back to an honest headline-only mode during outages or when the budget is spent.
4. **Cluster** across publishers and languages on English tokens and entity overlap within 36 h. Each report gets an *independence group*: the publisher or ownership group (BBC language services count as one, and so do India Today and Aaj Tak). Declared wire copy (PTI, ANI and similar) and near-identical syndicated text join one group.
5. **Verify** with deterministic rules only; the model never assigns a badge:
   - *officially confirmed*: a reviewer has attached a record on an official domain (gov.in, nic.in, sansad.in).
   - *disputed*: conflicting evidence, either attached by a reviewer or flagged by the model, which always opens a review.
   - *corroborated*: two or more independent groups.
   - *unverified single source*: anything else.
   High-stakes topics (election results, unrest, security, communal, legal) from a single source get a prominent UNVERIFIED caveat and a review task. Potentially defamatory or communal single-source items are **held** until approved.
6. **Publish.** The flash is validated against the public schema before every write. Every change creates an immutable `FlashRevision` recording the reason, actor and model. SSE pushes changes to readers, with a 60 s polling fallback.

**Observability.** JSON logs, plus admin log viewer. `/api/metrics` in Prometheus format: feed health, jobs, flashes, heartbeat age, readiness, LLM spend, HTTP response classes. Server errors raise a single collapsed admin alert and notify the webhook at most every 10 minutes.

**Data model.** FeedSource, FeedPoll, RawArticle, NewsEvent, EventSource, ClaimEvidence, Flash, FlashRevision, ReviewTask, AgentRun, Job, JobFailure, AdminAuditLog, plus AdminUser, ModelCall, WorkerHeartbeat, AdminAlert and AppLog. See `src/db/migrations/001_init.sql`.

## 2. Why this stack instead of Next.js + Postgres + Redis/BullMQ

The brief suggested Next.js, PostgreSQL, Prisma and Redis/BullMQ, and explicitly allowed a different choice with stated trade-offs. This build has **zero npm dependencies** (Node 22 built-ins: `node:http`, `node:sqlite`, `node:test`, `fetch`).

| | This build | Suggested default |
|---|---|---|
| Supply-chain surface | none beyond Node itself | hundreds of packages |
| Ops | 1 VM, 2 app processes, 1 file DB + continuous backup | 4–5 managed services |
| Queue durability | DB job table: leases, idempotent dedupe keys, backoff, dead-letter, crash recovery | BullMQ on Redis |
| Horizontal scale | **one host** (SQLite single writer). Fine for 20 feeds and thousands of items/day | multi-host |
| Cost | ~US$12–25/mo infra | ~US$50–150/mo |
| UI | server shell + vanilla JS, CSP `script-src 'self'`, no SSR | React/SSR, SEO-friendlier |

**When to migrate:** more than about 200 feeds, multiple worker hosts, or heavy public traffic. All SQL is plain and portable. Moving to Postgres means swapping `src/db/index.js` and the migration dialect. Moving to BullMQ means swapping `src/worker/queue.js`. Both sit behind small interfaces.

## 3. Deployment recommendation

**One small Linux VM in an Indian region** (for example 2 vCPU / 2–4 GB, Mumbai or Hyderabad) running Docker Compose. Caddy provides automatic HTTPS, and Litestream continuously backs up SQLite to S3-compatible storage. Compose uses `restart: unless-stopped` plus healthchecks for web (liveness) and worker (heartbeat). See `docs/RUNBOOK.md`.

Not recommended: serverless or edge functions for the worker. The worker must be a persistent process with a local disk.

## 4. Monthly cost estimate (assumptions — verify current prices before budgeting)

| Item | Assumption | Est. USD/month |
|---|---|---|
| VM | 2 vCPU / 4 GB, 50 GB disk | 12–25 |
| Backups | S3-compatible storage, < 5 GB | 1–3 |
| Domain + TLS | Let's Encrypt via Caddy | ~1 (domain only) |
| LLM | ~1,500 items/day polled; ~40% pass the prefilter → ~600 enrichment calls/day at ~700 input + 250 output tokens, plus ~150 synthesis calls/day at ~1,200 + 200 tokens | **= daily tokens × your provider's current per-token price.** At illustrative rates of $1 per million input tokens and $5 per million output tokens: about $1.4/day ≈ $40/month |
| Uptime monitoring | external free tier | 0 |

The daily and monthly ceilings (`LLM_DAILY_BUDGET_USD`, `LLM_MONTHLY_BUDGET_USD`) are hard stops. When one is reached, the worker switches to headline-only fallback rather than overspending. Spend is shown in Admin → Model calls & spend.

## 5. Licensing and legal caveats (review before any commercial launch)

- **RSS access is not a republication licence.** The service shows publisher headlines, links and *original* one- or two-sentence summaries. Teasers are used only internally for classification and are never displayed. Full article text is never fetched or stored.
- Review each publisher's RSS and website terms, robots policies and any automated-access or commercial-use clauses. Some publishers require a licence for commercial aggregation. The catalog's `license_notice` applies.
- The `ndtv-feedburner` fallback is a third-party redistribution endpoint and stays **disabled** until provenance and terms are confirmed.
- AI summaries can be wrong. They are labelled, attributed and linked to sources, and every correction is versioned.
- Political content in India: get legal input on defamation, election-period rules (the Model Code of Conduct and any restrictions on exit polls or results reporting), the IT Rules 2021 obligations that may apply to digital news publishers, and grievance-officer requirements. The review queue and retraction flow exist for these cases, but they do not replace counsel.
- The project contains no persuasion or targeting features. Keep it that way.

## 6. Prerequisites

Before deploying you need:
- a VM, a domain with DNS access, and an S3-compatible bucket for backups;
- an LLM API key for translation and summaries (optional; without one the service runs in headline-only mode);
- a 48+ character `SESSION_SECRET`;
- at least one admin and one reviewer account;
- an incoming webhook for alerts (optional);
- the legal and terms review described above.
