import test from "node:test";
import assert from "node:assert/strict";
import { normalizeOcdsNotice } from "../src/uk-ingestion.ts";

test("normalizes a UK Find a Tender notice and keeps its official source identity", () => {
  const notice = normalizeOcdsNotice({
    id: "ocds-b5fd17-000123456",
    ocid: "ocds-b5fd17-000123456",
    date: "2027-01-01T09:00:00Z",
    tag: ["tender"],
    buyer: { name: "Ministry of Health" },
    tender: {
      id: "notice-123",
      title: "Supply of medical equipment",
      description: "Supply and delivery of diagnostic equipment",
      status: "active",
      tenderPeriod: { endDate: "2027-02-01T12:00:00Z" },
      mainProcurementCategory: "goods",
      value: { amount: 250000, currency: "GBP" },
    },
  }, "UK Find a Tender", new Date("2027-01-01T10:00:00Z"));
  assert.equal(notice?.source_id, "ocds-b5fd17-000123456");
  assert.equal(notice?.buyer, "Ministry of Health");
  assert.equal(notice?.status, "open");
  assert.equal(notice?.estimated_value, "250000 GBP");
  assert.match(notice?.url ?? "", /^https:\/\/www\.find-tender\.service\.gov\.uk\/Notice\//);
});

test("classifies awarded, cancelled, expired and ambiguous OCDS notices conservatively", () => {
  const now = new Date("2027-01-01T10:00:00Z");
  const normalize = (id, tag, status, deadline) => normalizeOcdsNotice({
    id, tag, tender: { id, title: "Notice " + id, status, tenderPeriod: deadline ? { endDate: deadline } : undefined },
  }, "UK Contracts Finder", now);
  assert.equal(normalize("award-1", ["award"], "complete", "2027-02-01")?.status, "completed");
  assert.equal(normalize("cancel-1", ["tender"], "cancelled", "2027-02-01")?.status, "closed");
  assert.equal(normalize("expired-1", ["tender"], "active", "2026-12-01")?.status, "closed");
  assert.equal(normalize("unknown-1", ["tender"], "active", "")?.status, "review_required");
  assert.equal(normalize("date-only-1", ["tender"], "active", "2027-01-01")?.status, "open");
});

test("rejects notices without a stable ID or title", () => {
  assert.equal(normalizeOcdsNotice({ id: "x", tender: { title: "" } }, "UK Find a Tender"), null);
  assert.equal(normalizeOcdsNotice({ tender: { id: "x", title: "Missing release id" } }, "UK Find a Tender"), null);
});
