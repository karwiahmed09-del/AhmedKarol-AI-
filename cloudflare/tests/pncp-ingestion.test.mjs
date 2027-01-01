import test from "node:test";
import assert from "node:assert/strict";
import { normalizePncpOpportunity, syncPncpOpportunities } from "../src/pncp-ingestion.ts";

const validNotice = (suffix, overrides = {}) => ({
  numeroControlePNCP: "82508433000117-1-" + String(suffix).padStart(6, "0") + "/2027",
  numeroCompra: "164/2026",
  anoCompra: 2027,
  processo: "PL164/2026",
  situacaoCompraNome: "Divulgada no PNCP",
  modalidadeNome: "Pregão - Eletrônico",
  objetoCompra: "REGISTRO DE PREÇOS PARA CAMINHÃO MUNCK",
  informacaoComplementar: "Edital e anexos disponíveis no portal de origem.",
  valorTotalEstimado: 125000.5,
  dataAberturaProposta: "2026-12-31T08:00:00",
  dataEncerramentoProposta: "2027-01-28T09:30:00",
  dataPublicacaoPncp: "2026-12-31T18:30:08",
  orgaoEntidade: { cnpj: "82508433000117", razaoSocial: "COMPANHIA CATARINENSE DE AGUAS E SANEAMENTO" },
  unidadeOrgao: { municipioNome: "Florianópolis", ufSigla: "SC", ufNome: "Santa Catarina" },
  linkSistemaOrigem: "https://licitacoes-e2.bb.com.br/public/processo",
  ...overrides,
});

function mockDatabase() {
  const batches = [];
  return {
    batches,
    prepare(sql) {
      return {
        bind(...values) {
          return { sql, values };
        },
      };
    },
    async batch(statements) {
      batches.push(statements);
      return [];
    },
  };
}

test("normalizes an official PNCP notice and builds its verified API detail URL", () => {
  const result = normalizePncpOpportunity(validNotice(4), new Date("2027-01-01T00:00:00Z"));
  assert.equal(result?.source, "PNCP");
  assert.equal(result?.source_id, "82508433000117-1-000004/2027");
  assert.equal(result?.title, "REGISTRO DE PREÇOS PARA CAMINHÃO MUNCK");
  assert.equal(result?.buyer, "COMPANHIA CATARINENSE DE AGUAS E SANEAMENTO");
  assert.equal(result?.category, "Pregão - Eletrônico");
  assert.equal(result?.region, "SC - Florianópolis");
  assert.equal(result?.published_at, "2026-12-31");
  assert.equal(result?.deadline, "2027-01-28");
  assert.equal(result?.estimated_value, "BRL 125000.5");
  assert.equal(result?.status, "open");
  assert.equal(result?.url, "https://licitacoes-e2.bb.com.br/public/processo");
  assert.match(result?.summary ?? "", /Edital e anexos/);
  assert.match(result?.summary ?? "", /PNCP record: https:\/\/pncp.gov.br\/api\/consulta\/v1\/orgaos\/82508433000117\/compras\/2027\/4/);
});

test("falls back to the official PNCP record when no original portal link is published", () => {
  const result = normalizePncpOpportunity(validNotice(4, { linkSistemaOrigem: null }));
  assert.equal(result?.url, "https://pncp.gov.br/api/consulta/v1/orgaos/82508433000117/compras/2027/4");
});

test("classifies expired and suspended PNCP notices as closed", () => {
  const now = new Date("2027-01-10T04:00:00Z");
  const expired = normalizePncpOpportunity(validNotice(1, {
    dataEncerramentoProposta: "2027-01-09T10:00:00",
  }), now);
  const suspended = normalizePncpOpportunity(validNotice(2, {
    situacaoCompraNome: "Suspensa",
  }), now);
  assert.equal(expired?.status, "closed");
  assert.equal(suspended?.status, "closed");
});

test("requires review when PNCP deadline or publication evidence is missing", () => {
  const noDeadline = normalizePncpOpportunity(validNotice(3, {
    dataEncerramentoProposta: null,
  }));
  const noPublication = normalizePncpOpportunity(validNotice(4, {
    dataPublicacaoPncp: "invalid",
  }));
  const unknownSituation = normalizePncpOpportunity(validNotice(5, {
    situacaoCompraNome: "Em análise",
  }));
  assert.equal(noDeadline?.status, "review_required");
  assert.equal(noPublication?.status, "review_required");
  assert.equal(unknownSituation?.status, "review_required");
});

test("keeps a tender open until the deadline date ends in Brazil local time", () => {
  const result = normalizePncpOpportunity(validNotice(7, {
    dataEncerramentoProposta: "2027-01-01T09:30:00",
  }), new Date("2027-01-02T01:00:00Z"));
  assert.equal(result?.status, "open");
});

test("rejects malformed PNCP control numbers", () => {
  assert.equal(normalizePncpOpportunity(validNotice(6, {
    numeroControlePNCP: "not-a-pncp-id",
  })), null);
});

test("sync imports the newest three 50-record PNCP pages and deduplicates IDs", async () => {
  const db = mockDatabase();
  const requestedPages = [];
  const result = await syncPncpOpportunities(
    db,
    new Date("2027-01-01T00:00:00.000Z"),
    async (url) => {
      const parsed = new URL(url);
      requestedPages.push(Number(parsed.searchParams.get("pagina")));
      assert.equal(parsed.searchParams.get("tamanhoPagina"), "50");
      assert.equal(parsed.searchParams.get("dataFinal"), "20271231");
      const page = Number(parsed.searchParams.get("pagina"));
      const data = page === 8
        ? [validNotice(8), validNotice(80)]
        : page === 9
          ? [validNotice(8), validNotice(9)]
          : [validNotice(10)];
      return Response.json({ data, totalPaginas: 10, totalRegistros: 475, numeroPagina: page });
    },
  );

  assert.deepEqual(requestedPages, [1, 8, 9, 10]);
  assert.equal(result.status, "success");
  assert.equal(result.pages_processed, 4);
  assert.equal(result.notices_processed, 4);
  assert.equal(result.latest_window_complete, true);
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 4);
  assert.ok(db.batches[0].every((statement) => statement.values[0] === "PNCP"));
});

test("does not double-count the metadata page when the catalogue fits in three pages", async () => {
  const db = mockDatabase();
  const requestedPages = [];
  const result = await syncPncpOpportunities(
    db,
    new Date("2027-01-01T00:00:00.000Z"),
    async (url) => {
      const page = Number(new URL(url).searchParams.get("pagina"));
      requestedPages.push(page);
      return Response.json({
        data: page === 1 ? [validNotice(11)] : [],
        totalPaginas: 1,
        totalRegistros: 1,
        numeroPagina: page,
      });
    },
  );
  assert.deepEqual(requestedPages, [1]);
  assert.equal(result.pages_processed, 1);
  assert.equal(result.notices_processed, 1);
});

test("rejects malformed PNCP API pagination payloads instead of marking a source cycle complete", async () => {
  await assert.rejects(
    syncPncpOpportunities(mockDatabase(), new Date("2027-01-01T00:00:00Z"), async () =>
      Response.json({ data: {}, totalPaginas: "many" })),
    /PNCP API request failed: Error: PNCP API returned an invalid pagination payload/,
  );
});
