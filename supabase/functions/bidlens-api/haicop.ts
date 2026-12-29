export type HaicopOpportunity = {
  source: string;
  source_id: string;
  title: string;
  buyer: string;
  category: string;
  region: string;
  published_at: string;
  deadline: string;
  estimated_value: string;
  url: string;
  summary: string;
  status: "open" | "closed" | "review_required";
};

type RecordValue = Record<string, unknown>;

function text(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  return "";
}

/**
 * HAICOP publishes local Tunisia timestamps without an offset. Tunisia currently
 * uses UTC+01:00 year-round, so normalize them before comparing or displaying dates.
 */
export function normalizeHaicopDateTime(value: unknown, endOfDay = false): string {
  const raw = text(value);
  if (!raw) return "";
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  const dmy = raw.match(/^(\d{2})-(\d{2})-(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  const match = iso ?? dmy;
  if (match) {
    const year = iso ? match[1] : match[3];
    const month = iso ? match[2] : match[2];
    const day = iso ? match[3] : match[1];
    const hour = match[4] ?? (endOfDay ? "23" : "00");
    const minute = match[5] ?? (endOfDay ? "59" : "00");
    const second = match[6] ?? (endOfDay ? "59" : "00");
    return `${year}-${month}-${day}T${hour}:${minute}:${second}+01:00`;
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : "";
}

export function mapHaicopTender(value: unknown, now = Date.now()): HaicopOpportunity | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as RecordValue;
  const id = text(row.id);
  const title = text(row.title_fr) || text(row.title_ar);
  if (!id || !title) return null;

  const organization = row.organization && typeof row.organization === "object"
    ? row.organization as RecordValue
    : {};
  const plan = row.plan && typeof row.plan === "object" ? row.plan as RecordValue : {};
  const deadline = normalizeHaicopDateTime(row.tenderPeriod_endDate, true);
  const publishedAt = normalizeHaicopDateTime(row.publication_date);
  const deadlineTime = deadline ? Date.parse(deadline) : Number.NaN;
  const status = !Number.isFinite(deadlineTime)
    ? "review_required"
    : deadlineTime < now ? "closed" : "open";
  const planId = text(row.planID) || text(plan.planID);
  const reservedSME = plan.reservedSME;
  const summary = [
    "Official HAICOP public procurement notice.",
    planId ? "Plan reference: " + planId : "",
    typeof reservedSME === "boolean" ? "SME reservation: " + (reservedSME ? "yes" : "no") : "",
    "Verify the official notice and attached documents before bidding.",
  ].filter(Boolean).join(" · ");

  return {
    source: "HAICOP",
    source_id: id,
    title,
    buyer: text(organization.name_fr) || text(organization.name_ar) || text(row.procuringEntityID) || "Public buyer",
    category: "Public procurement",
    region: "Tunisia",
    published_at: publishedAt,
    deadline,
    estimated_value: "",
    url: "https://www.marchespublics.gov.tn/fr/appels-doffres/" + encodeURIComponent(id),
    summary,
    status,
  };
}

export function buildHaicopDataTablesParams(options: {
  publicationDateFrom: string;
  publicationDateTo: string;
  start: number;
  length?: number;
  draw?: number;
  cacheBust?: number;
}): URLSearchParams {
  const params = new URLSearchParams({
    publication_date_from: options.publicationDateFrom,
    publication_date_to: options.publicationDateTo,
    draw: String(options.draw ?? 1),
    start: String(Math.max(0, options.start)),
    length: String(Math.max(1, Math.min(options.length ?? 100, 100))),
    "search[value]": "",
    "search[regex]": "false",
    _: String(options.cacheBust ?? Date.now()),
  });
  const columns = [
    ["id", ""],
    ["organization.name_fr", "organization.name_fr"],
    ["title_fr", "title_fr"],
    ["tenderPeriod_endDate", ""],
    ["publication_date", ""],
    ["reservedSME", ""],
  ] as const;
  columns.forEach(([data, name], index) => {
    params.set(`columns[${index}][data]`, data);
    params.set(`columns[${index}][name]`, name);
    params.set(`columns[${index}][searchable]`, "true");
    params.set(`columns[${index}][orderable]`, "true");
    params.set(`columns[${index}][search][value]`, "");
    params.set(`columns[${index}][search][regex]`, "false");
  });
  return params;
}
