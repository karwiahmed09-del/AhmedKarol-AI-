const STOP_WORDS = new Set([
  "the","and","for","with","from","this","that","les","des","une","dans","pour","avec","sur","par","aux","est","sont",
  "من","على","في","الى","إلى","عن","هذا","هذه","ذلك","التي","الذي","وذلك","طلب","عروض","مناقصة","المناقصة","عدد",
]);

type Opportunity = {
  id: number;
  source: string;
  source_id: string;
  title: string;
  buyer: string | null;
  category: string | null;
  region: string | null;
  published_at: string | null;
  deadline: string | null;
  url: string;
  summary: string | null;
  status: "closed" | "completed";
};

type BoundStatement = {
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number } }>;
};

type Statement = {
  bind(...values: (string | number | null)[]): BoundStatement;
};

export interface IntelligenceDatabase {
  prepare(sql: string): Statement;
  batch(statements: BoundStatement[]): Promise<Array<{ meta?: { changes?: number } }>>;
}

export interface LearningResult {
  processed: number;
  alreadyKnown: number;
  patternsUpdated: number;
  lastOpportunityId: number | null;
}

function normalize(value: string | null | undefined): string {
  return (value || "")
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\u0640\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 180);
}

function extractKeywords(title: string, summary: string | null): string[] {
  const counts = new Map<string, number>();
  for (const token of normalize(title + " " + (summary || "")).split(" ")) {
    if (token.length < 3 || STOP_WORDS.has(token) || /^\d+$/.test(token)) continue;
    counts.set(token, (counts.get(token) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([token]) => token);
}

function makePatterns(opportunity: Opportunity, keywords: string[]) {
  const candidates: Array<{ kind: "buyer" | "category" | "region" | "keyword"; value: string; label: string }> = [];
  for (const [kind, raw] of [
    ["buyer", opportunity.buyer],
    ["category", opportunity.category],
    ["region", opportunity.region],
  ] as const) {
    const normalized = normalize(raw);
    if (normalized.length >= 2) candidates.push({ kind, value: normalized, label: raw!.trim().slice(0, 160) });
  }
  for (const keyword of keywords) candidates.push({ kind: "keyword", value: keyword, label: keyword });
  const unique = new Map<string, typeof candidates[number]>();
  for (const item of candidates) unique.set(item.kind + ":" + item.value, item);
  return [...unique.values()];
}

/**
 * Learns recurring public procurement signals from closed/completed notices.
 * It deliberately does not infer awarded prices or winners: those require a
 * separately verified result record. Processing is incremental and idempotent.
 */
export async function learnHistoricalOpportunities(
  db: IntelligenceDatabase,
  now = new Date(),
  batchSize = 500,
): Promise<LearningResult> {
  const limit = Math.max(1, Math.min(500, Math.trunc(batchSize) || 500));
  const rows = await db.prepare(`
    SELECT o.id, o.source, o.source_id, o.title, o.buyer, o.category, o.region,
           o.published_at, o.deadline, o.url, o.summary, o.status
    FROM opportunities o
    LEFT JOIN intelligence_observations io ON io.opportunity_id = o.id
    WHERE o.status IN ('closed', 'completed') AND io.opportunity_id IS NULL
    ORDER BY o.id ASC
    LIMIT ?
  `).bind(limit).all<Opportunity>();

  let processed = 0;
  let alreadyKnown = 0;
  let patternsUpdated = 0;
  let lastOpportunityId: number | null = null;
  const timestamp = now.toISOString();
  const groups: Array<{
    observationToken: string;
    statements: BoundStatement[];
    patternCount: number;
  }> = [];

  for (const opportunity of rows.results) {
    lastOpportunityId = opportunity.id;
    const keywords = extractKeywords(opportunity.title, opportunity.summary);
    const patterns = makePatterns(opportunity, keywords);
    const observationToken = `${timestamp}:${crypto.randomUUID()}`;
    const statements: BoundStatement[] = [
      db.prepare(`
        INSERT OR IGNORE INTO intelligence_observations
          (opportunity_id, source, observed_status, buyer_norm, category_norm, region_norm, keywords_json, learned_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        opportunity.id,
        opportunity.source,
        opportunity.status,
        normalize(opportunity.buyer) || null,
        normalize(opportunity.category) || null,
        normalize(opportunity.region) || null,
        JSON.stringify(keywords),
        observationToken,
      ),
      ...patterns.map((pattern) => db.prepare(`
        INSERT INTO intelligence_patterns
          (kind, normalized_value, label, sample_count, first_seen_at, last_seen_at, evidence_ids_json, updated_at)
        SELECT ?, ?, ?, 1, ?, ?, json_array(?), ?
        WHERE EXISTS (
          SELECT 1 FROM intelligence_observations
          WHERE opportunity_id = ? AND learned_at = ?
        )
        ON CONFLICT(kind, normalized_value) DO UPDATE SET
          sample_count = intelligence_patterns.sample_count + 1,
          last_seen_at = excluded.last_seen_at,
          evidence_ids_json = CASE
            WHEN json_array_length(intelligence_patterns.evidence_ids_json) < 5
            THEN json_insert(intelligence_patterns.evidence_ids_json, '$[#]', ?)
            ELSE intelligence_patterns.evidence_ids_json
          END,
          updated_at = excluded.updated_at
      `).bind(
        pattern.kind, pattern.value, pattern.label, timestamp, timestamp,
        opportunity.id, timestamp, opportunity.id, observationToken, opportunity.id,
      )),
    ];
    groups.push({ observationToken, statements, patternCount: patterns.length });
  }

  // Commit in bounded chunks. Each chunk contains at most 50 observations and
  // their pattern increments, keeping D1 batches below its statement limit.
  // The learning counter is updated in the same atomic batch so a later chunk
  // failure cannot leave already-committed observations uncounted.
  for (let index = 0; index < groups.length; index += 50) {
    const chunk = groups.slice(index, index + 50);
    const tokens = chunk.map((group) => group.observationToken);
    const stateUpdate = db.prepare(`
      UPDATE intelligence_learning_state
      SET last_run_at = ?,
          processed_count = processed_count + (
            SELECT COUNT(*) FROM intelligence_observations
            WHERE learned_at IN (${tokens.map(() => "?").join(",")})
          ),
          last_error = NULL, updated_at = ?
      WHERE id = 1
    `).bind(timestamp, ...tokens, timestamp);
    const results = await db.batch([
      ...chunk.flatMap((group) => group.statements),
      stateUpdate,
    ]);
    let cursor = 0;
    for (const group of chunk) {
      const marker = results[cursor++];
      cursor += group.patternCount;
      if ((marker?.meta?.changes ?? 0) === 1) {
        processed++;
        patternsUpdated += group.patternCount;
      } else {
        alreadyKnown++;
      }
    }
  }

  if (groups.length === 0) {
    await db.prepare(`
      UPDATE intelligence_learning_state
      SET last_run_at = ?, last_error = NULL, updated_at = ?
      WHERE id = 1
    `).bind(timestamp, timestamp).run();
  }

  return { processed, alreadyKnown, patternsUpdated, lastOpportunityId };
}

export async function getHistoricalIntelligenceInsights(
  db: IntelligenceDatabase,
  limit = 8,
): Promise<{
  learned_opportunities: number;
  total_patterns: number;
  last_run_at: string | null;
  patterns: Array<{
    kind: string;
    label: string;
    sample_count: number;
    last_seen_at: string;
    evidence_ids: number[];
    evidence: Array<{ id: number; title: string; source: string; url: string; deadline: string | null; status: string }>;
  }>;
}> {
  const boundedLimit = Math.max(1, Math.min(30, Math.trunc(limit) || 8));
  const [state, count, rows] = await Promise.all([
    db.prepare("SELECT processed_count, last_run_at FROM intelligence_learning_state WHERE id = 1")
      .bind().first<{ processed_count: number; last_run_at: string | null }>(),
    db.prepare("SELECT COUNT(*) AS total FROM intelligence_patterns")
      .bind().first<{ total: number }>(),
    db.prepare(`
      SELECT kind, label, sample_count, last_seen_at, evidence_ids_json
      FROM intelligence_patterns
      ORDER BY sample_count DESC, last_seen_at DESC
      LIMIT ?
    `).bind(boundedLimit).all<{
      kind: string; label: string; sample_count: number; last_seen_at: string; evidence_ids_json: string;
    }>(),
  ]);
  const patterns = rows.results.map((row) => {
    let evidenceIds: number[] = [];
    try {
      const parsed: unknown = JSON.parse(row.evidence_ids_json);
      if (Array.isArray(parsed)) evidenceIds = parsed.filter((value): value is number => Number.isSafeInteger(value));
    } catch { /* invalid historical evidence is omitted */ }
    return {
      kind: row.kind,
      label: row.label,
      sample_count: Number(row.sample_count),
      last_seen_at: row.last_seen_at,
      evidence_ids: evidenceIds,
      evidence: [] as Array<{ id: number; title: string; source: string; url: string; deadline: string | null; status: string }>,
    };
  });
  const evidenceIds = [...new Set(patterns.flatMap((pattern) => pattern.evidence_ids))];
  if (evidenceIds.length) {
    const placeholders = evidenceIds.map(() => "?").join(", ");
    const evidenceRows = await db.prepare(`
      SELECT id, title, source, url, deadline, status
      FROM opportunities
      WHERE id IN (${placeholders})
    `).bind(...evidenceIds).all<{
      id: number; title: string; source: string; url: string; deadline: string | null; status: string;
    }>();
    const evidenceById = new Map(evidenceRows.results.map((item) => [item.id, item]));
    for (const pattern of patterns) {
      pattern.evidence = pattern.evidence_ids
        .map((id) => evidenceById.get(id))
        .filter((item): item is NonNullable<typeof item> => Boolean(item));
    }
  }

  // Source consolidation can replace duplicate opportunity IDs while older
  // pattern rows still reference the removed IDs. Recover equivalent evidence
  // from the normalized observation fields instead of showing empty references.
  for (const pattern of patterns) {
    if (pattern.evidence.length < 5) {
      const normalized = normalize(pattern.label);
      const fallback = await db.prepare(`
        SELECT o.id, o.title, o.source, o.url, o.deadline, o.status
        FROM opportunities o
        JOIN intelligence_observations io ON io.opportunity_id = o.id
        WHERE
          (? = 'buyer' AND io.buyer_norm = ?)
          OR (? = 'category' AND io.category_norm = ?)
          OR (? = 'region' AND io.region_norm = ?)
          OR (? = 'keyword' AND EXISTS (
            SELECT 1 FROM json_each(io.keywords_json) keyword
            WHERE keyword.value = ?
          ))
        ORDER BY o.published_at DESC, o.id DESC
        LIMIT ?
      `).bind(
        pattern.kind, normalized,
        pattern.kind, normalized,
        pattern.kind, normalized,
        pattern.kind, normalized,
        5 - pattern.evidence.length,
      ).all<{
        id: number; title: string; source: string; url: string;
        deadline: string | null; status: string;
      }>();
      const knownIds = new Set(pattern.evidence.map((item) => item.id));
      for (const item of fallback.results) {
        if (!knownIds.has(item.id)) pattern.evidence.push(item);
      }
    }
    // Expose only evidence IDs that actually resolve to current opportunity rows.
    pattern.evidence_ids = pattern.evidence.map((item) => item.id);
  }

  return {
    learned_opportunities: Number(state?.processed_count || 0),
    total_patterns: Number(count?.total || 0),
    last_run_at: state?.last_run_at || null,
    patterns,
  };
}


export interface OutcomeLearningResult {
  processed: number;
  alreadyKnown: number;
  patternsUpdated: number;
  lastResultId: string | null;
}

/**
 * Learns descriptive correlations from published HAICOP award results.
 * Only source-published outcomes are used; expired deadlines alone never
 * become awards, cancellations, or unsuccessful results.
 */
export async function learnHistoricalOutcomes(
  db: IntelligenceDatabase,
  now = new Date(),
  batchSize = 80,
): Promise<OutcomeLearningResult> {
  const limit = Math.max(1, Math.min(500, Math.trunc(batchSize) || 500));
  const rows = await db.prepare(`
    SELECT r.result_id, r.outcome, r.tender_title, r.lot_title, r.buyer, r.reason,
           o.category, o.region
    FROM haicop_award_results r
    LEFT JOIN opportunities o ON o.source = 'HAICOP' AND o.source_id = r.tender_source_id
    LEFT JOIN intelligence_outcome_observations io ON io.result_id = r.result_id
    WHERE r.outcome IN ('awarded','unsuccessful','cancelled')
      AND io.result_id IS NULL
    ORDER BY r.result_id ASC
    LIMIT ?
  `).bind(limit).all<{
    result_id: string; outcome: "awarded" | "unsuccessful" | "cancelled";
    tender_title: string | null; lot_title: string | null; buyer: string | null;
    reason: string | null; category: string | null; region: string | null;
  }>();

  const timestamp = now.toISOString();
  const groups: Array<{resultId:string;observationToken:string;statements:BoundStatement[];patternCount:number}> = [];
  for (const result of rows.results) {
    const candidates: Array<{kind:"buyer"|"category"|"region"|"keyword";value:string;label:string}> = [];
    for (const [kind, raw] of [
      ["buyer", result.buyer],
      ["category", result.category],
      ["region", result.region],
    ] as const) {
      const normalized = normalize(raw);
      if (normalized.length >= 2) candidates.push({kind,value:normalized,label:raw!.trim().slice(0,160)});
    }
    const keywords = extractKeywords(
      (result.tender_title || "") + " " + (result.lot_title || ""),
      result.reason || null,
    );
    for (const keyword of keywords) candidates.push({kind:"keyword",value:keyword,label:keyword});
    const unique = new Map<string, typeof candidates[number]>();
    for (const item of candidates) unique.set(item.kind + ":" + item.value,item);

    const observationToken = timestamp + ":" + crypto.randomUUID();
    const statements: BoundStatement[] = [
      db.prepare(`
        INSERT OR IGNORE INTO intelligence_outcome_observations
          (result_id,outcome,learned_at,observation_token)
        VALUES (?,?,?,?)
      `).bind(result.result_id,result.outcome,timestamp,observationToken),
      ...[...unique.values()].map((pattern) => db.prepare(`
        INSERT INTO intelligence_outcome_patterns
          (kind,normalized_value,label,outcome,sample_count,first_seen_at,last_seen_at,
           evidence_result_ids_json,updated_at)
        SELECT ?,?,?,?,1,?,?,json_array(?),?
        WHERE EXISTS (
          SELECT 1 FROM intelligence_outcome_observations
          WHERE result_id = ? AND observation_token = ?
        )
        ON CONFLICT(kind,normalized_value,outcome) DO UPDATE SET
          sample_count = intelligence_outcome_patterns.sample_count + 1,
          last_seen_at = excluded.last_seen_at,
          evidence_result_ids_json = CASE
            WHEN json_array_length(intelligence_outcome_patterns.evidence_result_ids_json) < 5
            THEN json_insert(intelligence_outcome_patterns.evidence_result_ids_json,'$[#]',?)
            ELSE intelligence_outcome_patterns.evidence_result_ids_json
          END,
          updated_at = excluded.updated_at
      `).bind(
        pattern.kind,pattern.value,pattern.label,result.outcome,timestamp,timestamp,
        result.result_id,timestamp,result.result_id,observationToken,result.result_id,
      )),
    ];
    groups.push({resultId:result.result_id,observationToken,statements,patternCount:unique.size});
  }

  let processed = 0;
  let alreadyKnown = 0;
  let patternsUpdated = 0;
  for (let index = 0; index < groups.length; index += 50) {
    const chunk = groups.slice(index,index + 50);
    // 50 records x (one observation + at most 11 pattern writes) stays below
    // D1's per-batch statement limit while keeping each chunk atomic.
    const tokens = chunk.map((group) => group.observationToken);
    const stateUpdate = db.prepare(`
      UPDATE intelligence_outcome_learning_state
      SET last_run_at=?,
          processed_count=processed_count+(
            SELECT COUNT(*) FROM intelligence_outcome_observations
            WHERE observation_token IN (${tokens.map(() => "?").join(",")})
          ),
          last_error=NULL,updated_at=?
      WHERE id=1
    `).bind(timestamp,...tokens,timestamp);
    const batch = await db.batch([
      ...chunk.flatMap((group) => group.statements),
      stateUpdate,
    ]);
    let cursor = 0;
    for (const group of chunk) {
      const marker = batch[cursor++];
      for (let i = 0; i < group.patternCount; i++) cursor++;
      if ((marker?.meta?.changes ?? 0) === 1) {
        processed++;
        patternsUpdated += group.patternCount;
      } else {
        alreadyKnown++;
      }
    }
  }

  if (groups.length === 0) {
    await db.prepare(`
      UPDATE intelligence_outcome_learning_state
      SET last_run_at=?,last_error=NULL,updated_at=?
      WHERE id=1
    `).bind(timestamp,timestamp).run();
  }

  return {
    processed,
    alreadyKnown,
    patternsUpdated,
    lastResultId: rows.results.length ? rows.results[rows.results.length - 1].result_id : null,
  };
}
