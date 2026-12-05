-- Employment Tribunal decisions (GOV.UK) on Cloudflare D1.
-- The Worker applies this automatically (all statements are idempotent; column additions are in src/db.js).

-- Recent decisions (published within FULLTEXT_DAYS): the full-text search index and the daily digest.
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
CREATE INDEX IF NOT EXISTS decisions_published ON decisions(public_timestamp);
CREATE INDEX IF NOT EXISTS decisions_with_text ON decisions(has_text) WHERE has_text = 1;  -- cheap stats count

CREATE TABLE IF NOT EXISTS decision_categories (
  category      TEXT NOT NULL,
  decision_date TEXT NOT NULL,
  id            INTEGER NOT NULL,
  PRIMARY KEY (category, decision_date, id)
) WITHOUT ROWID;

-- Contentless index: text is not stored, only searchable.
CREATE VIRTUAL TABLE IF NOT EXISTS decisions_fts USING fts5(
  title, body, judge,
  content = '', contentless_delete = 1,
  tokenize = 'porter unicode61 remove_diacritics 2'
);

-- Respondent names (employers) for company search: an external-content index over decisions.respondent,
-- kept in step by triggers (each trigger stays on one line: src/db.js splits statements at line-ending semicolons).
CREATE VIRTUAL TABLE IF NOT EXISTS respondents_fts USING fts5(
  respondent, content = 'decisions', content_rowid = 'id',
  tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3'
);
CREATE TRIGGER IF NOT EXISTS decisions_resp_ai AFTER INSERT ON decisions BEGIN INSERT INTO respondents_fts(rowid, respondent) VALUES (new.id, new.respondent); END;
CREATE TRIGGER IF NOT EXISTS decisions_resp_ad AFTER DELETE ON decisions BEGIN INSERT INTO respondents_fts(respondents_fts, rowid, respondent) VALUES ('delete', old.id, old.respondent); END;
CREATE TRIGGER IF NOT EXISTS decisions_resp_au AFTER UPDATE OF respondent ON decisions BEGIN INSERT INTO respondents_fts(respondents_fts, rowid, respondent) VALUES ('delete', old.id, old.respondent); INSERT INTO respondents_fts(rowid, respondent) VALUES (new.id, new.respondent); END;

-- Every decision on GOV.UK (the whole archive), one compact row each, for the analytics dashboard.
-- outcome: -1 text not fetched yet, 0 unknown, 1 won, 2 partly won, 3 lost, 4 struck out, 5 withdrawn/settled.
CREATE TABLE IF NOT EXISTS facts (
  id              INTEGER PRIMARY KEY,
  slug            TEXT NOT NULL,
  title           TEXT,
  decision_date   TEXT,
  country         TEXT,
  cats            TEXT,                   -- JSON array of GOV.UK category slugs
  outcome         INTEGER,
  award           INTEGER,                -- £, total ordered to be paid to the claimant
  claimant_rep    INTEGER,                -- 1 represented, 0 not, NULL unknown
  respondent_rep  INTEGER,
  respondent_type INTEGER,                -- see RESPONDENT_TYPES in src/extract.js
  docs            TEXT,                   -- JSON array of document kinds
  judge           TEXT
  -- heads TEXT: JSON £ per head of loss for won claims, e.g. {"itf":10000,"interest":1028} (added in src/db.js)
);
-- Awarded decisions only (a few percent of rows), so award figures read a small slice of the archive.
CREATE INDEX IF NOT EXISTS facts_awarded ON facts(award) WHERE award > 0 AND outcome IN (1, 2);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);
