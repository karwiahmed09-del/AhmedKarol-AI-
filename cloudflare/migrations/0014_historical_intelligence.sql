-- Historical procurement intelligence: only public, closed/completed opportunities.
CREATE TABLE IF NOT EXISTS intelligence_observations (
  opportunity_id INTEGER PRIMARY KEY,
  source TEXT NOT NULL,
  observed_status TEXT NOT NULL CHECK (observed_status IN ('closed','completed')),
  buyer_norm TEXT,
  category_norm TEXT,
  region_norm TEXT,
  keywords_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(keywords_json)),
  learned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (opportunity_id) REFERENCES opportunities(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS intelligence_patterns (
  kind TEXT NOT NULL CHECK (kind IN ('buyer','category','region','keyword')),
  normalized_value TEXT NOT NULL,
  label TEXT NOT NULL,
  sample_count INTEGER NOT NULL DEFAULT 1 CHECK (sample_count > 0),
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  evidence_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(evidence_ids_json)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (kind, normalized_value)
);

CREATE TABLE IF NOT EXISTS intelligence_learning_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_run_at TEXT,
  processed_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT OR IGNORE INTO intelligence_learning_state (id) VALUES (1);

CREATE INDEX IF NOT EXISTS intelligence_patterns_rank_idx
  ON intelligence_patterns(kind, sample_count DESC, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS intelligence_observations_source_idx
  ON intelligence_observations(source, learned_at DESC);
