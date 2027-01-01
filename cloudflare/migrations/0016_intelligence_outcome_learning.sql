-- Descriptive learning from verified HAICOP result records.
CREATE TABLE IF NOT EXISTS intelligence_outcome_observations (
  result_id TEXT PRIMARY KEY,
  outcome TEXT NOT NULL CHECK (outcome IN ('awarded','unsuccessful','cancelled')),
  learned_at TEXT NOT NULL,
  observation_token TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS intelligence_outcome_patterns (
  kind TEXT NOT NULL CHECK (kind IN ('buyer','category','region','keyword')),
  normalized_value TEXT NOT NULL,
  label TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('awarded','unsuccessful','cancelled')),
  sample_count INTEGER NOT NULL DEFAULT 1 CHECK (sample_count > 0),
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  evidence_result_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(evidence_result_ids_json)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (kind, normalized_value, outcome)
);

CREATE TABLE IF NOT EXISTS intelligence_outcome_learning_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_run_at TEXT,
  processed_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_at TEXT
);
INSERT OR IGNORE INTO intelligence_outcome_learning_state(id,processed_count) VALUES (1,0);

CREATE INDEX IF NOT EXISTS intelligence_outcome_patterns_rank_idx
  ON intelligence_outcome_patterns(outcome,sample_count DESC,last_seen_at DESC);
CREATE INDEX IF NOT EXISTS intelligence_outcome_observations_time_idx
  ON intelligence_outcome_observations(learned_at DESC);
