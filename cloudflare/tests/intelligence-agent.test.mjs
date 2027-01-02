import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { getHistoricalIntelligenceInsights, learnHistoricalOpportunities, learnHistoricalOutcomes } from "../src/intelligence-agent.ts";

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
    CREATE TABLE haicop_award_results (
      result_id TEXT PRIMARY KEY, tender_source_id TEXT NOT NULL, lot_title TEXT, tender_title TEXT,
      buyer TEXT, result_category TEXT NOT NULL, outcome TEXT NOT NULL, publication_date TEXT,
      amount_ht TEXT, amount_ttc TEXT, currency TEXT, awardee TEXT, reason TEXT,
      source_url TEXT NOT NULL, verified_at TEXT NOT NULL
    );
    CREATE TABLE intelligence_outcome_observations (
      result_id TEXT PRIMARY KEY, outcome TEXT NOT NULL, learned_at TEXT NOT NULL, observation_token TEXT NOT NULL
    );
    CREATE TABLE intelligence_outcome_patterns (
      kind TEXT NOT NULL, normalized_value TEXT NOT NULL, label TEXT NOT NULL, outcome TEXT NOT NULL,
      sample_count INTEGER NOT NULL, first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL,
      evidence_result_ids_json TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY(kind,normalized_value,outcome)
    );
    CREATE TABLE intelligence_outcome_learning_state (
      id INTEGER PRIMARY KEY, last_run_at TEXT, processed_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT, updated_at TEXT
    );
    INSERT INTO intelligence_outcome_learning_state(id,processed_count) VALUES (1,0);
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

test("learns recurring signals from source-backed HAICOP historical tender records", async () => {
  const db = database();
  try {
    db.sqlite.exec("DELETE FROM opportunities");
    // Public HAICOP records captured from the official tender detail pages.
    // Their deadlines had elapsed by 2026-12-31; no award winner or price is inferred.
    const records = [
      {
        id: 10, source_id: "Tender-97341",
        title: "Acquisition d'équipements et matériels informatique",
        category: "Biens/ Matériels informatiques",
        published_at: "2025-05-28", deadline: "2025-07-02",
        url: "https://www.marchespublics.gov.tn/fr/appels-doffres/Tender-97341",
        summary: "Six lots : ordinateurs, sauvegarde, RFID et imprimantes.",
      },
      {
        id: 11, source_id: "Tender-97714",
        title: "Acquisition et mise en place d'un ERP et d'une solution de gestion du SMI",
        category: "Biens/ Matériels informatiques",
        published_at: "2025-06-27", deadline: "2025-08-11",
        url: "https://www.marchespublics.gov.tn/fr/appels-doffres/Tender-97714",
        summary: "Acquisition, mise en place et maintenance de solutions intégrées.",
      },
      {
        id: 12, source_id: "Tender-98561",
        title: "Renouvellement de licences pour équipements et logiciels",
        category: "Biens/ Autres Fournitures",
        published_at: "2025-09-12", deadline: "2025-11-03",
        url: "https://www.marchespublics.gov.tn/fr/appels-doffres/Tender-98561",
        summary: "Renouvellement de licences de plateformes et équipements.",
      },
      {
        id: 13, source_id: "Tender-99751",
        title: "Conception et développement d'une solution de génération et vérification de cachets électroniques",
        category: "Etudes/ Autres études",
        published_at: "2025-12-04", deadline: "2026-01-20",
        url: "https://www.marchespublics.gov.tn/fr/appels-doffres/Tender-99751",
        summary: "Plateforme de sécurisation des documents et application mobile.",
      },
    ];

    for (const item of records) {
      db.sqlite.prepare(
        "INSERT INTO opportunities " +
        "(id,source,source_id,title,buyer,category,region,published_at,deadline,url,summary,status) " +
        "VALUES (?, 'HAICOP', ?, ?, ?, ?, 'ARIANA', ?, ?, ?, ?, 'closed')",
      ).run(
        item.id, item.source_id, item.title,
        "Agence Nationale de Certification Electronique", item.category,
        item.published_at, item.deadline, item.url, item.summary,
      );
    }

    const result = await learnHistoricalOpportunities(db, new Date("2026-12-31T20:00:00Z"), 80);
    assert.equal(result.processed, 4);
    const insights = await getHistoricalIntelligenceInsights(db, 30);
    const buyer = insights.patterns.find(
      (pattern) => pattern.kind === "buyer" &&
        pattern.label === "Agence Nationale de Certification Electronique",
    );
    assert.equal(buyer?.sample_count, 4);
    assert.deepEqual(buyer?.evidence_ids, [10, 11, 12, 13]);
    assert.equal(
      insights.patterns.find(
        (pattern) => pattern.kind === "category" &&
          pattern.label === "Biens/ Matériels informatiques",
      )?.sample_count,
      2,
    );
    assert.equal(buyer?.evidence[0]?.url,
      "https://www.marchespublics.gov.tn/fr/appels-doffres/Tender-97341");
    assert.equal(insights.learned_opportunities, 4);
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


test("default historical learning processes more than the previous 80-record ceiling", async () => {
  const db = database();
  try {
    const insert = db.sqlite.prepare(
      "INSERT INTO opportunities " +
      "(id,source,source_id,title,buyer,category,region,published_at,deadline,url,summary,status) " +
      "VALUES (?, 'TED', ?, ?, 'Public Buyer', 'IT services', 'Tunis', '2025-01-01', '2025-02-01', ?, 'Network services', 'closed')",
    );
    for (let id = 100; id < 190; id++) {
      insert.run(
        id,
        `historical-${id}`,
        `Historical IT services tender ${id}`,
        `https://example.test/historical/${id}`,
      );
    }

    const result = await learnHistoricalOpportunities(db, new Date("2026-12-31T20:00:00Z"));
    assert.equal(result.processed, 92);
    assert.equal(
      db.sqlite.prepare("SELECT processed_count FROM intelligence_learning_state WHERE id=1").get().processed_count,
      92,
    );
    assert.equal(
      db.sqlite.prepare("SELECT COUNT(*) AS total FROM intelligence_observations").get().total,
      92,
    );
  } finally {
    db.sqlite.close();
  }
});

test("learns outcome-specific patterns from verified award, unsuccessful and cancelled records", async () => {
  const db = database();
  try {
    db.sqlite.prepare(
      "INSERT INTO opportunities (id,source,source_id,title,buyer,category,region,published_at,deadline,url,summary,status) " +
      "VALUES (20,'HAICOP','Tender-20','IT services','Buyer A','IT equipment','Tunis','2025-01-01','2025-02-01','https://example.test/20','IT support','closed')," +
      "(21,'HAICOP','Tender-21','Construction','Buyer B','Public works','Sfax','2025-01-01','2025-02-01','https://example.test/21','Road works','closed')",
    ).run();
    const insert = db.sqlite.prepare(
      "INSERT INTO haicop_award_results (result_id,tender_source_id,lot_title,tender_title,buyer,result_category,outcome,reason,source_url,verified_at) " +
      "VALUES (?,?,?,?,?,?,?,?,?,?)",
    );
    insert.run("Award-20","Tender-20","Servers","IT services","Buyer A","Attribué","awarded",null,"https://www.marchespublics.gov.tn/fr/resultats/Award-20","2026-12-31");
    insert.run("Award-21","Tender-20","Network","IT services","Buyer A","Infructueux","unsuccessful","Offre non conforme technique","https://www.marchespublics.gov.tn/fr/resultats/Award-21","2026-12-31");
    insert.run("Award-22","Tender-21","Roads","Construction","Buyer B","Annulé","cancelled","Erreur au cahier des charges","https://www.marchespublics.gov.tn/fr/resultats/Award-22","2026-12-31");

    const learned = await learnHistoricalOutcomes(db, new Date("2026-12-31T20:00:00Z"), 80);
    assert.equal(learned.processed, 3);
    assert.equal(learned.alreadyKnown, 0);
    assert.equal(learned.patternsUpdated > 0, true);
    assert.equal(
      db.sqlite.prepare("SELECT sample_count FROM intelligence_outcome_patterns WHERE kind='buyer' AND normalized_value='buyer a' AND outcome='awarded'").get().sample_count,
      1,
    );
    assert.equal(
      db.sqlite.prepare("SELECT sample_count FROM intelligence_outcome_patterns WHERE kind='buyer' AND normalized_value='buyer a' AND outcome='unsuccessful'").get().sample_count,
      1,
    );
    assert.equal(
      db.sqlite.prepare("SELECT sample_count FROM intelligence_outcome_patterns WHERE kind='buyer' AND normalized_value='buyer b' AND outcome='cancelled'").get().sample_count,
      1,
    );
    const second = await learnHistoricalOutcomes(db, new Date("2027-01-01T20:00:00Z"), 80);
    assert.equal(second.processed, 0);
    assert.equal(second.alreadyKnown, 0);
    assert.equal(
      db.sqlite.prepare("SELECT COUNT(*) AS total FROM intelligence_outcome_observations").get().total,
      3,
    );
  } finally {
    db.sqlite.close();
  }
});


test("outcome learner chunks large result sets atomically without exceeding D1 batch limits", async () => {
  const db = database();
  try {
    const insert = db.sqlite.prepare(
      "INSERT INTO haicop_award_results (result_id,tender_source_id,lot_title,tender_title,buyer,result_category,outcome,source_url,verified_at) " +
      "VALUES (?,?,?,?,?,?,?,?,?)",
    );
    for (let index = 0; index < 51; index++) {
      insert.run(
        "Award-batch-" + index,
        "Tender-batch-" + index,
        "Medical devices",
        "Procurement of medical equipment",
        "Central Buyer",
        "Attribué",
        "awarded",
        "https://www.marchespublics.gov.tn/fr/resultats/Award-batch-" + index,
        "2026-12-31",
      );
    }
    const result = await learnHistoricalOutcomes(db, new Date("2026-12-31T20:00:00Z"), 100);
    assert.equal(result.processed, 51);
    assert.equal(
      db.sqlite.prepare(
        "SELECT sample_count FROM intelligence_outcome_patterns WHERE kind='buyer' AND normalized_value='central buyer' AND outcome='awarded'",
      ).get().sample_count,
      51,
    );
    const evidence = JSON.parse(db.sqlite.prepare(
      "SELECT evidence_result_ids_json FROM intelligence_outcome_patterns WHERE kind='buyer' AND normalized_value='central buyer' AND outcome='awarded'",
    ).get().evidence_result_ids_json);
    assert.equal(evidence.length, 5);
  } finally {
    db.sqlite.close();
  }
});


test("outcome learning progress remains accurate when a later D1 chunk fails and retries", async () => {
  const db = database();
  try {
    const insert = db.sqlite.prepare(
      "INSERT INTO haicop_award_results (result_id,tender_source_id,lot_title,tender_title,buyer,result_category,outcome,source_url,verified_at) " +
      "VALUES (?,?,?,?,?,?,?,?,?)",
    );
    for (let index = 0; index < 51; index++) {
      insert.run(
        "Award-retry-" + index,
        "Tender-retry-" + index,
        "Medical devices",
        "Procurement of medical equipment",
        "Central Buyer",
        "Attribué",
        "awarded",
        "https://www.marchespublics.gov.tn/fr/resultats/Award-retry-" + index,
        "2026-12-31",
      );
    }
    const originalBatch = db.batch.bind(db);
    let batchCalls = 0;
    db.batch = async (statements) => {
      batchCalls++;
      if (batchCalls === 2) throw new Error("simulated second chunk failure");
      return originalBatch(statements);
    };
    await assert.rejects(
      learnHistoricalOutcomes(db, new Date("2026-12-31T20:00:00Z"), 100),
      /simulated second chunk failure/,
    );
    assert.equal(
      db.sqlite.prepare("SELECT processed_count FROM intelligence_outcome_learning_state WHERE id=1").get().processed_count,
      50,
    );
    assert.equal(
      db.sqlite.prepare("SELECT COUNT(*) AS total FROM intelligence_outcome_observations").get().total,
      50,
    );

    db.batch = originalBatch;
    const retry = await learnHistoricalOutcomes(db, new Date("2026-12-31T20:05:00Z"), 100);
    assert.equal(retry.processed, 1);
    assert.equal(
      db.sqlite.prepare("SELECT processed_count FROM intelligence_outcome_learning_state WHERE id=1").get().processed_count,
      51,
    );
  } finally {
    db.sqlite.close();
  }
});


test("recovers evidence links when old opportunity IDs were replaced during source deduplication", async () => {
  const db = database();
  try {
    db.sqlite.exec(`
      INSERT INTO intelligence_observations
        (opportunity_id,source,observed_status,buyer_norm,category_norm,region_norm,keywords_json,learned_at)
      VALUES
        (1,'HAICOP','closed','وزارة الصحة','تجهيزات طبية','تونس','["معدات","طبية"]','2026-12-31T20:00:00.000Z'),
        (2,'HAICOP','completed','وزارة الصحة','تجهيزات طبية','تونس','["معدات","طبية"]','2026-12-31T20:00:00.000Z');
      INSERT INTO intelligence_patterns
        (kind,normalized_value,label,sample_count,first_seen_at,last_seen_at,evidence_ids_json,updated_at)
      VALUES
        ('buyer','وزارة الصحة','وزارة الصحة',99,'2026-01-01','2026-12-31','[999]','2026-12-31');
    `);

    const insights = await getHistoricalIntelligenceInsights(db, 30);
    const buyer = insights.patterns.find(
      (pattern) => pattern.kind === "buyer" && pattern.label === "وزارة الصحة",
    );
    assert.deepEqual(buyer?.evidence.map((item) => item.id), [2, 1]);
    assert.deepEqual(buyer?.evidence_ids, [2, 1]);
    assert.equal(buyer?.evidence[1]?.url, "https://example.test/1");
  } finally {
    db.sqlite.close();
  }
});
