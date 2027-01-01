const PNCP_API = "https://pncp.gov.br/api/consulta/v1/contratacoes/proposta";
const PAGE_SIZE = 50;
const PAGES_PER_RUN = 3;
const HORIZON_DAYS = 365;

type PncpStatus = "open" | "closed" | "review_required";

interface PncpNotice {
  numeroControlePNCP?: unknown;
  numeroCompra?: unknown;
  anoCompra?: unknown;
  processo?: unknown;
  situacaoCompraId?: unknown;
  situacaoCompraNome?: unknown;
  modalidadeNome?: unknown;
  objetoCompra?: unknown;
  informacaoComplementar?: unknown;
  valorTotalEstimado?: unknown;
  dataAberturaProposta?: unknown;
  dataEncerramentoProposta?: unknown;
  dataPublicacaoPncp?: unknown;
  orgaoEntidade?: { cnpj?: unknown; razaoSocial?: unknown } | null;
  unidadeOrgao?: { municipioNome?: unknown; ufSigla?: unknown; ufNome?: unknown } | null;
  linkSistemaOrigem?: unknown;
}

interface PncpPage {
  data?: unknown;
  totalPaginas?: unknown;
  totalRegistros?: unknown;
  numeroPagina?: unknown;
}

export interface NormalizedPncpOpportunity {
  source: "PNCP";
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
  status: PncpStatus;
}

function text(value: unknown): string {
  return value == null ? "" : String(value).trim();
}

function dateOnly(value: unknown): string {
  const raw = text(value);
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (!match) return "";
  const date = new Date(match[1] + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === match[1]
    ? match[1]
    : "";
}

function brazilDate(value: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day");
}

function pncpDetailUrl(controlNumber: string): string {
  const match = controlNumber.match(/^(\d{14})-1-(\d{6})\/(\d{4})$/);
  if (!match) return "https://pncp.gov.br/";
  const [, cnpj, sequence, year] = match;
  return "https://pncp.gov.br/api/consulta/v1/orgaos/" +
    cnpj + "/compras/" + year + "/" + String(Number(sequence));
}

export function normalizePncpOpportunity(
  item: PncpNotice,
  now = new Date(),
): NormalizedPncpOpportunity | null {
  const sourceId = text(item.numeroControlePNCP);
  if (!/^\d{14}-1-\d{6}\/\d{4}$/.test(sourceId)) return null;

  const publishedAt = dateOnly(item.dataPublicacaoPncp);
  const deadline = dateOnly(item.dataEncerramentoProposta);
  const today = brazilDate(now);
  const situation = text(item.situacaoCompraNome).normalize("NFKC").toLocaleLowerCase();
  const isTerminated = /suspens|revogad|anulad|cancelad|desert|fracassad/.test(situation);
  const status: PncpStatus = isTerminated || (deadline && deadline < today)
    ? "closed"
    : !deadline || !publishedAt || !/divulgad|publicad/.test(situation)
      ? "review_required"
      : "open";

  const buyer = text(item.orgaoEntidade?.razaoSocial);
  const municipality = text(item.unidadeOrgao?.municipioNome);
  const state = text(item.unidadeOrgao?.ufSigla);
  const region = [state, municipality].filter(Boolean).join(" - ");
  const modality = text(item.modalidadeNome);
  const title = text(item.objetoCompra) || "Brazil public procurement " + sourceId;
  const pncpUrl = pncpDetailUrl(sourceId);
  const originUrl = text(item.linkSistemaOrigem);
  const originalUrl = /^https:\/\//i.test(originUrl) ? originUrl : pncpUrl;
  const estimate = text(item.valorTotalEstimado);
  const summary = [
    "Brazil National Public Procurement Portal (PNCP) public notice.",
    modality ? "Modality: " + modality + "." : "",
    situation ? "Official situation: " + text(item.situacaoCompraNome) + "." : "",
    text(item.numeroCompra) ? "Procurement number: " + text(item.numeroCompra) + "." : "",
    text(item.processo) ? "Process: " + text(item.processo) + "." : "",
    text(item.informacaoComplementar) ? "Additional information: " + text(item.informacaoComplementar) : "",
    "PNCP record: " + pncpUrl,
    /^https:\/\//i.test(originUrl) ? "Origin portal: " + originUrl : "",
  ].filter(Boolean).join(" ").slice(0, 4000);

  return {
    source: "PNCP",
    source_id: sourceId,
    title: title.slice(0, 500),
    buyer,
    category: modality,
    region,
    published_at: publishedAt,
    deadline,
    estimated_value: estimate && Number.isFinite(Number(estimate)) && Number(estimate) > 0
      ? "BRL " + estimate
      : "",
    url: originalUrl,
    summary,
    status,
  };
}

async function fetchPage(
  fetcher: typeof fetch,
  page: number,
  dataFinal: string,
): Promise<PncpPage> {
  const endpoint = new URL(PNCP_API);
  endpoint.searchParams.set("dataFinal", dataFinal);
  endpoint.searchParams.set("pagina", String(page));
  endpoint.searchParams.set("tamanhoPagina", String(PAGE_SIZE));

  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetcher(endpoint.toString(), {
        method: "GET",
        headers: { Accept: "application/json", "User-Agent": "BidLensAI/1.0" },
        signal: AbortSignal.timeout(20_000),
      });
      if (response.ok) {
        const payload = await response.json() as PncpPage;
        if (!Array.isArray(payload.data) ||
            !Number.isSafeInteger(Number(payload.totalPaginas)) ||
            Number(payload.totalPaginas) < 0) {
          throw new Error("PNCP API returned an invalid pagination payload");
        }
        return payload;
      }

      const body = (await response.text()).slice(0, 300);
      lastError = new Error("PNCP API HTTP " + response.status + (body ? ": " + body : ""));
      if (![408, 425, 429, 500, 502, 503, 504].includes(response.status)) break;
      const retryAfter = Number(response.headers.get("retry-after") || "");
      const delay = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(5_000, retryAfter * 1000)
        : 500 * (2 ** attempt);
      await new Promise((resolve) => setTimeout(resolve, delay));
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500 * (2 ** attempt)));
    }
  }
  throw new Error("PNCP API request failed: " + String(lastError).slice(0, 500));
}

/**
 * Imports the newest PNCP notices on every daily cycle. The public API sorts
 * results by publication date ascending, so the last pages contain the newest
 * opportunities. Three 50-record pages keep the free Worker subrequest budget
 * bounded while refreshing a rolling latest window.
 */
export async function syncPncpOpportunities(
  db: D1Database,
  now = new Date(),
  fetcher: typeof fetch = fetch,
): Promise<{
  status: "success";
  pages_processed: number;
  notices_processed: number;
  latest_window_complete: boolean;
}> {
  const dataFinalDate = new Date(now.getTime());
  dataFinalDate.setUTCDate(dataFinalDate.getUTCDate() + HORIZON_DAYS);
  const dataFinal = brazilDate(dataFinalDate).replace(/-/g, "");

  const firstPage = await fetchPage(fetcher, 1, dataFinal);
  const totalPages = Math.max(0, Math.trunc(Number(firstPage.totalPaginas) || 0));
  if (totalPages === 0) {
    return { status: "success", pages_processed: 1, notices_processed: 0, latest_window_complete: true };
  }

  const firstLatestPage = Math.max(1, totalPages - PAGES_PER_RUN + 1);
  const pageNumbers = Array.from(
    { length: totalPages - firstLatestPage + 1 },
    (_, index) => firstLatestPage + index,
  );
  const pages = await Promise.all(pageNumbers.map(async (page) =>
    page === 1 ? firstPage : fetchPage(fetcher, page, dataFinal),
  ));

  const unique = new Map<string, PncpNotice>();
  for (const page of pages) {
    if (!Array.isArray(page.data)) throw new Error("PNCP API page is missing its data array");
    for (const value of page.data) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const item = value as PncpNotice;
      const id = text(item.numeroControlePNCP);
      if (id) unique.set(id, item);
    }
  }

  const normalized = Array.from(unique.values())
    .map((item) => normalizePncpOpportunity(item, now))
    .filter((item): item is NormalizedPncpOpportunity => item !== null);

  if (normalized.length) {
    const statements = normalized.map((item) => db.prepare(
      "INSERT INTO opportunities " +
      "(source, source_id, title, buyer, category, region, published_at, deadline, estimated_value, url, summary, status) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(source, source_id) DO UPDATE SET " +
      "title = excluded.title, buyer = excluded.buyer, category = excluded.category, region = excluded.region, " +
      "published_at = excluded.published_at, deadline = excluded.deadline, estimated_value = excluded.estimated_value, " +
      "url = excluded.url, summary = excluded.summary, status = excluded.status " +
      "WHERE opportunities.title IS NOT excluded.title OR opportunities.buyer IS NOT excluded.buyer " +
      "OR opportunities.category IS NOT excluded.category OR opportunities.region IS NOT excluded.region " +
      "OR opportunities.published_at IS NOT excluded.published_at OR opportunities.deadline IS NOT excluded.deadline " +
      "OR opportunities.estimated_value IS NOT excluded.estimated_value OR opportunities.url IS NOT excluded.url " +
      "OR opportunities.summary IS NOT excluded.summary OR opportunities.status IS NOT excluded.status",
    ).bind(
      item.source, item.source_id, item.title, item.buyer, item.category, item.region,
      item.published_at, item.deadline, item.estimated_value, item.url, item.summary, item.status,
    ));
    await db.batch(statements);
  }

  return {
    status: "success",
    pages_processed: pages.length + (firstLatestPage === 1 ? 0 : 1),
    notices_processed: normalized.length,
    latest_window_complete: true,
  };
}
