import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldBankDate, normalizeWorldBankNotice } from "../src/worldbank-ingestion.ts";

test("normalizes World Bank API date formats", () => {
  assert.equal(normalizeWorldBankDate("29-Dec-2026"), "2026-12-29");
  assert.equal(normalizeWorldBankDate("2026-12-29T00:00:00Z"), "2026-12-29");
  assert.equal(normalizeWorldBankDate("not-a-date"), "");
});

test("classifies an invitation with a future deadline as open", () => {
  const result = normalizeWorldBankNotice({
    id: 123,
    notice_type: "Invitation for Bids",
    publication_date: "29-Dec-2026",
    deadline_date: "15-Jan-2027",
    bid_description: "Supply of medical equipment",
    procurement_category: "Goods",
    country_code: "TUN",
    url: "https://projects.worldbank.org/en/projects-operations/procurement-detail/OP00000123",
  }, new Date("2026-12-29T12:00:00Z"));
  assert.equal(result?.source, "WORLDBANK");
  assert.equal(result?.source_id, "123");
  assert.equal(result?.status, "open");
  assert.equal(result?.region, "TUN");
  assert.equal(result?.title, "Supply of medical equipment");
});

test("classifies expired, award, and ambiguous notices safely", () => {
  const now = new Date("2026-12-29T12:00:00Z");
  const expired = normalizeWorldBankNotice({ id: 1, notice_type: "Invitation for Bids", publication_date: "29-Dec-2026", deadline_date: "28-Dec-2026" }, now);
  const award = normalizeWorldBankNotice({ id: 2, notice_type: "Contract Award", publication_date: "29-Dec-2026" }, now);
  const ambiguous = normalizeWorldBankNotice({ id: 3, notice_type: "General Procurement Notice", publication_date: "29-Dec-2026" }, now);
  assert.equal(expired?.status, "closed");
  assert.equal(award?.status, "closed");
  assert.equal(ambiguous?.status, "review_required");
});

test("rejects invalid identifiers and unsafe source URLs", () => {
  const invalid = normalizeWorldBankNotice({ id: "not-numeric", publication_date: "29-Dec-2026" });
  const result = normalizeWorldBankNotice({
    id: 7, notice_type: "Invitation for Bids", publication_date: "29-Dec-2026",
    deadline_date: "30-Dec-2026", url: "http://evil.example/path",
  }, new Date("2026-12-29T00:00:00Z"));
  assert.equal(invalid, null);
  assert.equal(result?.url, "https://projects.worldbank.org/en/projects-operations/procurement-detail/OP00000007");
});
