import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { getHistoricalIntelligenceInsights, learnHistoricalOpportunities } from "../src/intelligence-agent.ts";

function database() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE opportunities (
      id INTEGER PRIMARY KEY, source TEXT NOT NULL, source_id TEXT NOT NULL, title TEXT NOT NULL,
      buyer TEXT, category TEXT, region TEXT, published_at TEXT, deadline TEXT, url TEXT NOT NULL,
      summary TEXT, status TEXT NOT NULL
    );
    CREATE TABLE intelligence_observations (
      opportunity_id INTEGER PRIMARY KEY, source TEXT NOT NULL, observed_status TEXT NOT NULL,
      buyer_norm TEXT, category_norm TEXT, region_norm TEXT, keywords_json TEXT NOT NULL, learned_at TEXT NOT NULL
    );
    CREATE TABLE intelligence_patterns (
      kind TEXT NOT NULL, normalized_value TEXT NOT NULL, label TEXT NOT NULL, sample_count INTEGER NOT NULL,
      first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, evidence_ids_json TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY(kind, normalized_value)
    );
    CREATE TABLE intelligence_learning_state (
      id INTEGER PRIMARY KEY, last_run_at TEXT, processed_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT, updated_at TEXT
    );
    INSERT INTO intelligence_learning_state(id, processed_count) VALUES (1, 0);
    INSERT INTO opportunities VALUES
      (1,'HAICOP','h-1','اقتناء معدات طبية للمستشفى','وزارة الصحة','تجهيزات طبية','تونس','2026-01-01','2026-02-01','https://example.test/1','معدات طبية للمستشفى','closed'),
      (2,'HAICOP','h-2','اقتناء معدات طبية لمستشفى جهوي','وزارة الصحة','تجهيزات طبية','تونس','2026-01-02','2026-02-02','https://example.test/2','معدات طبية','completed'),
      (3,'TED','t-3','IT services contract','City Council','IT services','Tunis','2026-01-03','2026-02-03','https://example.test/3','network support','open');
  `);

  return {
    sqlite,
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((statement) => {
          const result = sqlite.prepare(statement.__sql).run(...statement.__values);
          return { meta: { changes: result.changes } };
        });
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    prepare(sql) {
      return {
        bind(...values) {
          return {
            __sql: sql,
            __values: values,
            async all() { return { results: sqlite.prepare(sql).all(...values) }; },
            async first() { return sqlite.prepare(sql).get(...values) ?? null; },
            async run() {
              const result = sqlite.prepare(sql).run(...values);
              return { meta: { changes: result.changes } };
            },
          };
        },
      };
    },
  };
}

test("learns recurring buyers, categories and Arabic keywords from closed opportunities only", async () => {
  const db = database();
  try {
    const result = await learnHistoricalOpportunities(db, new Date("2026-12-31T20:00:00Z"), 40);
    assert.equal(result.processed, 2);
    assert.equal(result.patternsUpdated > 0, true);
    const insights = await getHistoricalIntelligenceInsights(db);
    assert.equal(insights.learned_opportunities, 2);
    assert.equal(insights.total_patterns >= insights.patterns.length, true);
    const buyer = insights.patterns.find((pattern) => pattern.kind === "buyer" && pattern.label === "وزارة الصحة");
    assert.equal(buyer?.sample_count, 2);
    assert.deepEqual(buyer?.evidence_ids, [1, 2]);
    assert.deepEqual(buyer?.evidence.map((item) => item.id), [1, 2]);
    assert.equal(buyer?.evidence[0]?.title, "اقتناء معدات طبية للمستشفى");
    assert.equal(buyer?.evidence[0]?.source, "HAICOP");
    assert.equal(buyer?.evidence[0]?.url, "https://example.test/1");
    assert.equal(insights.patterns.some((pattern) => pattern.label === "City Council"), false);
  } finally {
    db.sqlite.close();
  }
});

test("concurrent learning attempts do not double-count the same notices", async () => {
  const db = database();
  try {
    const [first, second] = await Promise.all([
      learnHistoricalOpportunities(db, new Date("2026-12-31T20:00:00Z")),
      learnHistoricalOpportunities(db, new Date("2026-12-31T20:00:00Z")),
    ]);
    assert.equal(first.processed + second.processed, 2);
    const insights = await getHistoricalIntelligenceInsights(db);
    assert.equal(insights.learned_opportunities, 2);
    assert.equal(insights.patterns.find((pattern) => pattern.kind === "category")?.sample_count, 2);
    assert.equal(
      db.sqlite.prepare("SELECT COUNT(*) AS total FROM intelligence_observations").get().total,
      2,
    );
  } finally {
    db.sqlite.close();
  }
});

test("learning is idempotent and does not double-count the same historical notices", async () => {
  const db = database();
  try {
    await learnHistoricalOpportunities(db, new Date("2026-12-31T20:00:00Z"));
    const second = await learnHistoricalOpportunities(db, new Date("2027-01-01T20:00:00Z"));
    assert.equal(second.processed, 0);
    const insights = await getHistoricalIntelligenceInsights(db);
    assert.equal(insights.learned_opportunities, 2);
    assert.equal(insights.patterns.find((pattern) => pattern.kind === "category")?.sample_count, 2);
  } finally {
    db.sqlite.close();
  }
});


test("failed pattern write rolls back its observation marker and can be retried", async () => {
  const db = database();
  try {
    db.sqlite.exec(`
      CREATE TRIGGER reject_pattern_insert
      BEFORE INSERT ON intelligence_patterns
      BEGIN
        SELECT RAISE(ABORT, 'simulated pattern write failure');
      END;
    `);
    await assert.rejects(
      learnHistoricalOpportunities(db, new Date("2026-12-31T20:00:00Z"), 1),
      /simulated pattern write failure/,
    );
    assert.equal(
      db.sqlite.prepare("SELECT COUNT(*) AS total FROM intelligence_observations").get().total,
      0,
      "observation marker must roll back with the failed pattern write",
    );

    db.sqlite.exec("DROP TRIGGER reject_pattern_insert");
    const retry = await learnHistoricalOpportunities(db, new Date("2026-12-31T20:05:00Z"), 1);
    assert.equal(retry.processed, 1);
    assert.equal(
      db.sqlite.prepare("SELECT COUNT(*) AS total FROM intelligence_observations").get().total,
      1,
    );
  } finally {
    db.sqlite.close();
  }
});

test("learning processes bounded batches and resumes from remaining unlearned rows", async () => {
  const db = database();
  try {
    const first = await learnHistoricalOpportunities(db, new Date("2026-12-31T20:00:00Z"), 1);
    const second = await learnHistoricalOpportunities(db, new Date("2026-12-31T20:05:00Z"), 1);
    assert.equal(first.processed, 1);
    assert.equal(second.processed, 1);
  } finally {
    db.sqlite.close();
  }
});
