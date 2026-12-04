-- Employment Tribunal decisions (GOV.UK) on Cloudflare D1.
-- The Worker applies this automatically (all statements are idempotent).

CREATE TABLE IF NOT EXISTS decisions (
  id               INTEGER PRIMARY KEY,   -- 52-bit FNV-1a hash of slug (also the FTS rowid)
  slug             TEXT NOT NULL,
  title            TEXT NOT NULL,
  claimant         TEXT,
  respondent       TEXT,
  case_numbers     TEXT,                  -- space separated, e.g. "6006599/2025 6006600/2025"
  categories       TEXT,                  -- comma separated GOV.UK facet values
  country          TEXT,
  decision_date    TEXT,                  -- YYYY-MM-DD
  public_timestamp TEXT,
  judge            TEXT,
  excerpt          TEXT,                  -- ~320 chars from the start of the judgment
  has_text         INTEGER NOT NULL DEFAULT 0,  -- 1 = full text is in the search index
  detail_state     INTEGER NOT NULL DEFAULT 0,  -- 0 pending, 1 indexed, 2 listing only, 3 gone, 4 failed
  attempts         INTEGER NOT NULL DEFAULT 0,
  version          INTEGER NOT NULL DEFAULT 0,  -- bumped when GOV.UK republishes
  fetched_at       TEXT
);
CREATE INDEX IF NOT EXISTS decisions_date ON decisions(decision_date DESC);
CREATE INDEX IF NOT EXISTS decisions_pending ON decisions(public_timestamp DESC) WHERE detail_state = 0;

CREATE TABLE IF NOT EXISTS decision_categories (
  category      TEXT NOT NULL,
  decision_date TEXT NOT NULL,
  id            INTEGER NOT NULL,
  PRIMARY KEY (category, decision_date, id)
) WITHOUT ROWID;

-- Contentless index: text is not stored, only searchable. Titles (parties + case numbers)
-- are indexed for every decision; bodies only within FULLTEXT_DAYS.
CREATE VIRTUAL TABLE IF NOT EXISTS decisions_fts USING fts5(
  title, body, judge,
  content = '', contentless_delete = 1,
  tokenize = 'porter unicode61 remove_diacritics 2'
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);
