import { findOrganizationMembership } from "./tenant-authorization.ts";

type SessionLookup = (headers: Headers) => Promise<{ user?: { id?: string } } | null>;
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > 4_096)) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 4_096) { try { await reader.cancel(); } catch { /* bounded */ } return null; }
      chunks.push(value);
    }
  } catch { return null; }
  finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes));
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

function normalizeText(value: unknown): string {
  return String(value ?? "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[’']/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
const STOP = new Set(["the","and","for","with","from","that","this","are","was","will","your","you","our","their","les","des","une","un","dans","pour","avec","sur","par","est","sont","aux","de","du","la","le","et","ou","en","au","of","to","in","a","an"]);
function stem(word: string): string {
  for (const suffix of ["ations","ation","ments","ment","iques","ique","es","s"]) {
    if (word.length > suffix.length + 3 && word.endsWith(suffix)) return word.slice(0, -suffix.length);
  }
  return word;
}
function tokenize(value: unknown): string[] {
  return [...new Set(normalizeText(value).split(/\s+/u).filter(x => x.length >= 3 && !STOP.has(x)).map(stem))];
}
const SYNONYMS = [
  ["computer","computers","ordinateur","ordinateurs","informatique","laptop","desktop"],
  ["supply","supplier","fourniture","fournitures","approvisionnement","provide"],
  ["equipment","equipements","equipement","materiel","materials","hardware"],
  ["software","logiciel","logiciels","application","applications"],
  ["construction","building","batiment","travaux","civil"],
  ["maintenance","entretien","repair","reparation"],
  ["consulting","conseil","consultance","expertise"],
  ["transport","logistics","logistique","livraison","delivery"],
  ["medical","health","sante","medicale","medicales"],
  ["agriculture","agricultural","agricole","agricoles"],
];
const SYNONYM_INDEX = new Map<string, number>();
SYNONYMS.forEach((group, i) => group.forEach(term => SYNONYM_INDEX.set(stem(normalizeText(term)), i)));
function equivalent(a: string, b: string): boolean {
  return a === b || (SYNONYM_INDEX.has(a) && SYNONYM_INDEX.get(a) === SYNONYM_INDEX.get(b));
}
function fuzzy(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 5) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    if (Math.min(...current) > 1) return false;
    previous = current;
  }
  return previous[b.length] <= 1;
}
function hasText(value: unknown): boolean { return typeof value === "string" && value.trim().length > 0; }

export function buildTenderAssessment(company: Record<string, unknown>, tender: Record<string, unknown>, now = new Date()) {
  const sectorTerms = tokenize(company.sectors);
  const capabilityTerms = tokenize(company.capabilities);
  const keywordTerms = tokenize(company.keywords);
  const companyWeights = new Map<string, number>();
  for (const term of sectorTerms) companyWeights.set(term, Math.max(companyWeights.get(term) || 0, 2));
  for (const term of keywordTerms) companyWeights.set(term, Math.max(companyWeights.get(term) || 0, 2));
  for (const term of capabilityTerms) companyWeights.set(term, Math.max(companyWeights.get(term) || 0, 3));
  const companyTerms = [...companyWeights.keys()];
  const titleTerms = tokenize(tender.title);
  const categoryTerms = tokenize(tender.category);
  const summaryTerms = tokenize(tender.summary);
  const tenderWeights = new Map<string, number>();
  for (const term of summaryTerms) tenderWeights.set(term, 1);
  for (const term of categoryTerms) tenderWeights.set(term, 2);
  for (const term of titleTerms) tenderWeights.set(term, 3);
  const tenderTerms = [...tenderWeights.keys()];
  const matchedPairs: Array<{ company_term: string; tender_term: string; weight: number; match: "exact" | "synonym" | "fuzzy" }> = [];
  const unmatched: string[] = [];
  for (const term of companyTerms) {
    const found = tenderTerms.find(t => t === term);
    const alias = found || tenderTerms.find(t => equivalent(term, t));
    const near = alias || tenderTerms.find(t => fuzzy(term, t));
    if (near) matchedPairs.push({ company_term: term, tender_term: near, weight: companyWeights.get(term) || 1, match: found ? "exact" : alias ? "synonym" : "fuzzy" });
    else unmatched.push(term);
  }
  const totalWeight = [...companyWeights.values()].reduce((a, b) => a + b, 0);
  const matchedWeight = matchedPairs.reduce((a, b) => a + b.weight, 0);
  const capabilityCoverage = totalWeight ? matchedWeight / totalWeight : 0;
  const regionTerms = tokenize(company.operating_regions);
  const tenderRegion = tokenize(tender.region);
  const regionKnown = regionTerms.length > 0 && tenderRegion.length > 0;
  const regionMatch = regionKnown && regionTerms.some(x => tenderRegion.some(y => equivalent(x, y) || x.includes(y) || y.includes(x)));

  const deadlineRaw = String(tender.deadline ?? "").trim();
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(deadlineRaw);
  const deadlineDate = deadlineRaw ? new Date(dateOnly ? deadlineRaw + "T23:59:59.999Z" : deadlineRaw) : null;
  const deadlineParseValid = Boolean(deadlineDate && Number.isFinite(deadlineDate.getTime()) &&
    (!dateOnly || deadlineDate.toISOString().slice(0, 10) === deadlineRaw));
  const deadlineValid = Boolean(deadlineParseValid && deadlineDate && deadlineDate.getTime() >= now.getTime());
  const deadlineUnknown = !deadlineRaw || !deadlineParseValid;
  const statusValue = String(tender.status ?? "").toLowerCase();
  const statusExplicitlyClosed = ["closed", "cancelled", "canceled", "expired", "withdrawn"].includes(statusValue);
  const deadlinePassed = Boolean(deadlineDate && Number.isFinite(deadlineDate.getTime()) && deadlineDate.getTime() < now.getTime());
  const statusClosed = statusExplicitlyClosed || deadlinePassed;
  const certificationText = normalizeText(company.certifications);
  const hasCertifications = hasText(company.certifications) &&
    !/(aucune|aucun|none|no certification|not declared|non declare|n a pas|n\/a|a completer|demo|fictif)/u.test(certificationText);
  const turnoverValue = Number(company.annual_turnover);
  const hasTurnover = company.annual_turnover !== null && company.annual_turnover !== undefined &&
    Number.isFinite(turnoverValue) && turnoverValue > 0;
  const demoProfile = /\b(demo|demonstration|fictif|fictive|hypothetique|test company|test profile)\b/u.test(
    normalizeText([company.company_name, company.sectors, company.capabilities, company.certifications].join(" ")),
  );

  const capabilityScore = companyTerms.length ? Math.round(50 * capabilityCoverage) : 0;
  const regionScore = !regionKnown ? 0 : regionMatch ? 15 : 0;
  const deadlineScore = statusClosed || deadlineUnknown ? 0 : 10;
  const completenessScore = (hasText(tender.buyer) ? 2 : 0) + (hasText(tender.category) ? 2 : 0) + (hasText(tender.summary) ? 6 : 0);
  const profileScore = (hasText(company.sectors) ? 3 : 0) + (hasText(company.capabilities) ? 4 : 0) +
    (hasText(company.keywords) ? 3 : 0) + (hasCertifications ? 2 : 0) + (hasTurnover ? 3 : 0);
  const score = Math.max(0, Math.min(100, capabilityScore + regionScore + deadlineScore + completenessScore + profileScore));

  const missing: string[] = [];
  if (!company.sectors) missing.push("Company sectors are not specified.");
  if (!company.capabilities) missing.push("Add a detailed description of products, services and delivery capacity.");
  if (!hasTurnover) missing.push("A positive annual turnover is not declared; financial capacity cannot be assessed.");
  missing.push("Minimum turnover and financial thresholds have not been extracted into structured fields; verify the official tender documents.");
  if (!hasCertifications) missing.push("No usable certifications or licenses are declared; mandatory compliance remains unverified.");
  if (demoProfile) missing.push("This company profile contains demonstration/test data; replace it with verified company information before relying on this assessment.");
  if (deadlineUnknown) missing.push("A reliable submission deadline is not indexed; verify the official notice.");
  if (!tender.summary) missing.push("The indexed tender description is incomplete; obtain the full official documents.");
  if (regionKnown && !regionMatch) missing.push("The tender geography does not match the declared operating regions.");
  if (!companyTerms.length) missing.push("The company profile has no searchable sector, capability or keyword terms.");

  const strengths: string[] = [];
  if (matchedPairs.length) strengths.push("Capability terms matched: " + matchedPairs.slice(0, 12).map(x => x.company_term + " ↔ " + x.tender_term + " (" + x.match + ")").join(", "));
  if (regionMatch) strengths.push("Tender geography matches a declared operating region.");
  if (tender.buyer) strengths.push("Buyer identity is present in the indexed record.");
  if (deadlineValid) strengths.push("A future submission deadline is indexed; confirm its timezone and addenda.");

  const risks: string[] = [];
  if (statusExplicitlyClosed || deadlinePassed) risks.push("The notice is explicitly closed/cancelled or its indexed deadline has passed.");
  if (!statusValue && !deadlinePassed) missing.push("Tender status is not confirmed; verify that the notice remains open.");
  if (deadlineUnknown) risks.push("Submission deadline is missing or invalid; do not rely on this record for filing.");
  if (regionKnown && !regionMatch) risks.push("Geographic coverage mismatch.");
  if (!regionKnown) missing.push("Company operating regions or tender region are missing; geographic fit cannot be scored.");
  if (!hasCertifications) risks.push("No usable company certifications or licenses are declared; mandatory compliance cannot be verified.");
  if (demoProfile) risks.push("This is a demonstration/test company profile; its score is not a real eligibility assessment.");
  if (companyTerms.length && capabilityCoverage < 0.25) risks.push("Low overlap between declared company capabilities and indexed tender terms.");
  if (!tender.summary) risks.push("Only limited tender metadata is available; full specifications were not assessed.");

  const insufficient = !companyTerms.length || (!tender.title && !tender.category && !tender.summary);
  const readiness = insufficient ? "insufficient_data" : statusClosed ? "weak_fit" :
    (score >= 75 && !deadlineUnknown && regionKnown && regionMatch && capabilityCoverage >= 0.5 && hasCertifications && hasTurnover && !demoProfile
      ? "strong_fit" : score >= 35 ? "review_required" : "weak_fit");

  const assessment = {
    method: "deterministic_weighted_rules_v5",
    generated_at: now.toISOString(),
    disclaimer: "Automated preliminary screening only. It is not legal, financial or procurement eligibility advice. Similarity is not proof of compliance. Verify every requirement, deadline, lot and addendum in the official tender documents.",
    score_components: {
      capability_match: capabilityScore, geographic_fit: regionScore, deadline_reliability: deadlineScore,
      tender_record_completeness: completenessScore, company_profile_completeness: profileScore,
      certification_declared: hasCertifications, turnover_declared: hasTurnover, demo_profile_detected: demoProfile,
      maximum_points: { capability_match: 50, geographic_fit: 15, deadline_reliability: 10, tender_record_completeness: 10, company_profile_completeness: 15 },
      capability_coverage_percent: Math.round(capabilityCoverage * 100),
      deadline_interpretation: dateOnly ? "date_only_inclusive_utc_end_of_day" : "timestamp_exact_instant",
    },
    matched_terms: matchedPairs.slice(0, 30), other_company_terms: unmatched.slice(0, 30),
    strengths, risks, missing_information: missing,
    checklist: ["Confirm legal eligibility and country restrictions", "Check every mandatory certification and license against the official documents",
      "Verify turnover, accounts and financial thresholds", "Review technical specifications, quantities and delivery capacity",
      "Check bid security, performance bond and insurance", "Confirm submission format, language and portal requirements",
      "Verify deadline, timezone and all addenda on the official notice"],
  };
  return { score, readiness, assessment };
}

export async function handleTenderAssessment(
  request: Request,
  db: D1Database,
  organizationId: string | null,
  session: SessionLookup,
): Promise<Response> {
  const current = await session(request.headers);
  const userId = current?.user?.id;
  if (!userId) return json({ error: "Authentication required" }, 401);
  if (request.method === "POST") {
    const body = await readBody(request);
    const orgId = typeof body?.organization_id === "string" ? body.organization_id.trim() : organizationId || "";
    const opportunityId = Number(body?.opportunity_id);
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(orgId) || !Number.isSafeInteger(opportunityId) || opportunityId <= 0) {
      return json({ error: "A valid workspace and tender ID are required" }, 400);
    }
    const membership = await findOrganizationMembership(db, orgId, userId);
    if (!membership) return json({ error: "Workspace membership required" }, 403);
    const [company, tender] = await Promise.all([
      db.prepare("SELECT company_name, sectors, operating_regions, keywords, capabilities, certifications, annual_turnover, turnover_currency FROM bidlens_company_capabilities WHERE organization_id = ? LIMIT 1")
        .bind(orgId).first<Record<string, unknown>>(),
      db.prepare("SELECT id, source, title, buyer, category, region, published_at, deadline, estimated_value, url, summary, status FROM opportunities WHERE id = ? LIMIT 1")
        .bind(opportunityId).first<Record<string, unknown>>(),
    ]);
    if (!company) return json({ error: "Complete the company capability profile before assessing tenders" }, 409);
    if (!tender) return json({ error: "Tender not found" }, 404);
    const result = buildTenderAssessment(company, tender);
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    await db.prepare(
      "INSERT INTO tender_assessments (id, organization_id, created_by, opportunity_id, fit_score, readiness, assessment, created_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(organization_id, opportunity_id) DO UPDATE SET " +
      "created_by = excluded.created_by, fit_score = excluded.fit_score, readiness = excluded.readiness, " +
      "assessment = excluded.assessment, created_at = excluded.created_at",
    ).bind(id, orgId, userId, opportunityId, result.score, result.readiness, JSON.stringify(result.assessment), now).run();
    const saved = await db.prepare(
      "SELECT id, fit_score, readiness, assessment, created_at FROM tender_assessments WHERE organization_id = ? AND opportunity_id = ? LIMIT 1",
    ).bind(orgId, opportunityId).first<Record<string, unknown>>();
    return json({ assessment: saved ? { ...saved, assessment: typeof saved.assessment === "string" ? JSON.parse(saved.assessment) : saved.assessment } : null,
      tender: { id: tender.id, title: tender.title, url: tender.url } }, 201);
  }
  if (request.method === "GET") {
    const orgId = organizationId || new URL(request.url).searchParams.get("organization_id") || "";
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(orgId)) return json({ error: "A valid company workspace is required" }, 400);
    const membership = await findOrganizationMembership(db, orgId, userId);
    if (!membership) return json({ error: "Workspace membership required" }, 403);
    const rows = await db.prepare(
      "SELECT ta.id, ta.opportunity_id, ta.fit_score, ta.readiness, ta.assessment, ta.created_at, " +
      "o.title, o.source, o.region, o.deadline, o.url FROM tender_assessments ta " +
      "INNER JOIN opportunities o ON o.id = ta.opportunity_id WHERE ta.organization_id = ? " +
      "ORDER BY ta.created_at DESC LIMIT 50",
    ).bind(orgId).all<Record<string, unknown>>();
    return json({ data: rows.results.map(row => ({ ...row, assessment: typeof row.assessment === "string" ? JSON.parse(row.assessment) : row.assessment,
      opportunities: { title: row.title, source: row.source, region: row.region, deadline: row.deadline, url: row.url } })) });
  }
  return json({ error: "Method not allowed" }, 405);
}
