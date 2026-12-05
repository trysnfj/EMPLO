# Case law on Cloudflare

A Cloudflare Worker that serves the "Case law" pages of the React app and a search API over
GOV.UK Employment Tribunal decisions, stored in D1 (`emplo-case-law`).

- `src/index.js`: routes `/api/*` to the API; everything else is the React build (`../frontend/build`, case-law-only mode).
- `src/api.js`: the API. Search (`/api/tribunal-decisions`) queries GOV.UK's index of every decision (about 136,000)
  and adds what D1 knows (outcome, award, judge); `scope=text` searches inside judgments from the last
  `FULLTEXT_DAYS` (D1 full-text index). `company=` filters by respondent (the employer) using `respondents_fts`,
  an index over `decisions.respondent` that triggers keep current. Also `/companies?q=` (name suggestions),
  `/company?name=` (an employer's outcomes, awards, years and claim types), `/awards` (every award, ranked, with
  filters; `format=csv` downloads it), `/stats`, `/sync`,
  `/digest?date=` (decisions published that day), `/analytics` (the dashboard) and `/{slug}`.
- `src/sync.js`: two schedules.
  - `37 5 * * *` (05:37 UTC daily): lists the decisions GOV.UK published since the last run, refreshes the dashboard.
  - `* * * * *` (every minute): background work in small slices, because the free plan allows ~50 outbound
    requests and ~10ms of CPU per run. It downloads newly listed decisions, back-fills the last year's full text
    and loads the archive (one compact `facts` row per decision since 2015) for the dashboard. When there is
    nothing left to do a tick reads a few rows and exits without writing.
- `src/extract.js`: reads the outcome, award, representation and respondent type from a judgment's text (rules, no model).
- `src/analytics.js`: the dashboard aggregates, computed inside D1 once a day from a single scan of `facts`.
- Decision text is not stored. The decision page fetches it live from the GOV.UK Content API.

### Loading the archive faster

The Worker loads about 2,400 archived decisions an hour (a few days for the whole archive, limited by D1 writes). `scripts/load_archive.mjs` does it from your machine
in a few hours, inside the same daily write budget (the free D1 limit is 100k rows written a day per account):

```bash
# 1. set IMPORT_TOKEN_SHA256 in wrangler.jsonc vars to the SHA-256 hex of a random token, deploy
# 2. run, oldest months first (it stops at the write limit; run again the next day)
IMPORT_TOKEN=<token> node scripts/load_archive.mjs --url https://<worker>/api/tribunal-decisions/import
# 3. when the archive is loaded, remove IMPORT_TOKEN_SHA256 and deploy again
```

## Deploy (Workers Builds, from GitHub)

Cloudflare dashboard → Workers & Pages → Create → Import a repository → this repo, then:

| Setting | Value |
| --- | --- |
| Project name | `emplo-case-law` (must match `name` in `wrangler.jsonc`) |
| Production branch | `claude/loving-lovelace-txh5e5` (connected 2026-12-04; pushes deploy automatically) |
| Root directory | `/` (the Worker config is `wrangler.jsonc` at the repo root; `cloudflare` also works) |
| Build command | *(leave empty: the root `wrangler.jsonc` builds the frontend)* |
| Deploy command | `npx wrangler deploy` |

## Settings (`vars` in `wrangler.jsonc`)

| Var | Free plan (default) | Workers Paid |
| --- | --- | --- |
| `FULLTEXT_DAYS` | `365`: full text for the last year | `0`: everything |
| `DAILY_WRITE_BUDGET` | `90000` rows/day (the free limit of 100k is per account) | `0`: no cap |
| `LIST_PAGE_SIZE` | `250` | `1000` |
| `DETAILS_PER_RUN` | `40` | `300` |
| `FETCH_BUDGET` | `45` outbound requests per run (limit 50) | `400` |
| `LIST_PAGES_PER_RUN` | `1` | `3` |
| `ANALYTICS_EVERY_HOURS` | `26` (5M D1 reads a day) | `3` |

With `FULLTEXT_DAYS=0` every decision GOV.UK has published is listed, downloaded and indexed (about 8 hours
on Workers Paid), each download also writes its dashboard row, and the separate archive loader is skipped.

## Local

```bash
npm install && npm test
npx wrangler dev --test-scheduled   # then: curl "localhost:8787/__scheduled"
```
