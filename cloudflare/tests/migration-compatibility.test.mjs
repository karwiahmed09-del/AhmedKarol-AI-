import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const consolidateMigration = readFileSync(
  new URL("../migrations/0018_consolidate_worldbank_source.sql", import.meta.url),
  "utf8",
);
const detailMigration = readFileSync(
  new URL("../migrations/0021_haicop_award_detail_backfill.sql", import.meta.url),
  "utf8",
);
const normalizeAwardMigration = readFileSync(
  new URL("../migrations/0022_normalize_haicop_award_foreign_key.sql", import.meta.url),
  "utf8",
);

test("repairs legacy HAICOP foreign key before consolidating procurement source rows", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=OFF");
    db.exec(`
      CREATE TABLE opportunities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source TEXT NOT NULL,
        source_id TEXT NOT NULL,
        buyer TEXT,
        category TEXT,
        region TEXT,
        estimated_value TEXT,
        summary TEXT,
        UNIQUE(source, source_id)
      );
      CREATE TABLE intelligence_observations (
        opportunity_id INTEGER PRIMARY KEY,
        source TEXT NOT NULL,
        FOREIGN KEY(opportunity_id) REFERENCES opportunities(id) ON DELETE CASCADE
      );
      CREATE TABLE haicop_award_results (
        result_id TEXT PRIMARY KEY,
        tender_source_id TEXT NOT NULL,
        lot_title TEXT,
        tender_title TEXT,
        buyer TEXT,
        result_category TEXT NOT NULL,
        outcome TEXT NOT NULL,
        publication_date TEXT,
        amount_ht TEXT,
        amount_ttc TEXT,
        currency TEXT,
        awardee TEXT,
        reason TEXT,
        source_url TEXT NOT NULL,
        verified_at TEXT NOT NULL,
        FOREIGN KEY(tender_source_id) REFERENCES opportunities(source_id) ON DELETE CASCADE
      );
      INSERT INTO opportunities(id,source,source_id,buyer)
        VALUES (1,'World Bank','WB-1','Legacy buyer'),(2,'WORLDBANK','WB-1','');
      INSERT INTO intelligence_observations(opportunity_id,source)
        VALUES (1,'World Bank');
      INSERT INTO haicop_award_results
        (result_id,tender_source_id,result_category,outcome,source_url,verified_at)
        VALUES ('Award-legacy','missing-parent-key','Attribué','awarded','https://example.test/Award-legacy','2026-12-01');
    `);
    db.exec("PRAGMA foreign_keys=ON");

    db.exec(consolidateMigration);

    const foreignKeysAfterConsolidation = db.prepare(
      "SELECT * FROM pragma_foreign_key_list('haicop_award_results')",
    ).all();
    assert.equal(foreignKeysAfterConsolidation.length, 0);
    assert.equal(
      db.prepare("SELECT COUNT(*) AS total FROM haicop_award_results WHERE result_id='Award-legacy'").get().total,
      1,
    );
    assert.equal(
      db.prepare("SELECT buyer FROM opportunities WHERE source='WORLDBANK' AND source_id='WB-1'").get().buyer,
      "Legacy buyer",
    );
    assert.deepEqual(
      { ...db.prepare("SELECT opportunity_id,source FROM intelligence_observations").get() },
      { opportunity_id: 2, source: "WORLDBANK" },
    );

    db.exec(detailMigration);
    db.prepare("UPDATE haicop_award_results SET detail_checked_at=? WHERE result_id=?")
      .run("2027-01-01T13:00:00.000Z", "Award-legacy");
    db.exec(normalizeAwardMigration);

    const normalized = db.prepare(
      "SELECT result_id,tender_source_id,detail_checked_at FROM haicop_award_results",
    ).get();
    assert.deepEqual({ ...normalized }, {
      result_id: "Award-legacy",
      tender_source_id: "missing-parent-key",
      detail_checked_at: "2027-01-01T13:00:00.000Z",
    });
    assert.equal(
      db.prepare("SELECT COUNT(*) AS total FROM pragma_foreign_key_list('haicop_award_results')").get().total,
      0,
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS total FROM sqlite_master WHERE type='index' AND name='haicop_award_results_detail_backfill_idx'").get().total,
      1,
    );
  } finally {
    db.close();
  }
});
