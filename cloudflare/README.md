# Case law on Cloudflare

A Cloudflare Worker that serves the "Case law" pages of the React app and a search API over
GOV.UK Employment Tribunal decisions, stored in D1 (`emplo-case-law`).

- `src/index.js`: routes `/api/*` to the API; everything else is the React build (`../frontend/build`, case-law-only mode).
- `src/api.js`: same endpoints and response shapes as `backend/server.py` (`/api/tribunal-decisions`, `/stats`, `/sync`, `/{slug}`).
- `src/sync.js`: runs every minute (cron). It lists new decisions, back-fills from the newest month to 2017, fetches
  full text for recent decisions and indexes it, all within a daily D1 write budget.
- Decision text is not stored. The decision page fetches it live from the GOV.UK Content API. The search index is
  contentless FTS5: titles (parties, case numbers) for every decision, plus full text within `FULLTEXT_DAYS`.

## Deploy (Workers Builds, from GitHub)

Cloudflare dashboard → Workers & Pages → Create → Import a repository → this repo, then:

| Setting | Value |
| --- | --- |
| Project name | `emplo-case-law` (must match `name` in `wrangler.jsonc`) |
| Root directory | `cloudflare` |
| Build command | *(leave empty: `wrangler.jsonc` builds the frontend)* |
| Deploy command | `npx wrangler deploy` |

## Settings (`vars` in `wrangler.jsonc`)

| Var | Free plan (default) | Workers Paid |
| --- | --- | --- |
| `FULLTEXT_DAYS` | `365`: full text for the last year | `0`: everything |
| `DAILY_WRITE_BUDGET` | `60000` rows/day (the free limit of 100k is per account) | `0`: no cap |
| `LIST_PAGE_SIZE` | `250` | `1000` |
| `DETAILS_PER_RUN` | `10` | `100` |

## Local

```bash
npm install && npm test
npx wrangler dev --test-scheduled   # then: curl "localhost:8787/__scheduled"
```
