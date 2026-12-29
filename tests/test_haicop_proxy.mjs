import test from "node:test";
import assert from "node:assert/strict";
import { buildHaicopProxyParams } from "../cloudflare/worker.mjs";

test("builds a bounded HAICOP DataTables request", () => {
  const params = buildHaicopProxyParams(new URL(
    "https://worker.example/__bidlens-ai/haicop?from=15-12-2026&to=29-12-2026&start=100&draw=2",
  ));
  assert.equal(params.get("publication_date_from"), "15-12-2026");
  assert.equal(params.get("publication_date_to"), "29-12-2026");
  assert.equal(params.get("start"), "100");
  assert.equal(params.get("length"), "100");
  assert.equal(params.get("draw"), "2");
  assert.equal(params.get("columns[1][data]"), "organization.name_fr");
  assert.equal(params.get("columns[2][data]"), "title_fr");
});

test("rejects invalid dates and date ranges longer than 31 days", () => {
  assert.throws(() => buildHaicopProxyParams(new URL(
    "https://worker.example/?from=31-02-2026&to=01-03-2026",
  )), /date range/);
  assert.throws(() => buildHaicopProxyParams(new URL(
    "https://worker.example/?from=01-01-2026&to=15-02-2026",
  )), /31 days/);
});

test("rejects unbounded pagination offsets and invalid draw values", () => {
  assert.throws(() => buildHaicopProxyParams(new URL(
    "https://worker.example/?from=15-12-2026&to=29-12-2026&start=2000",
  )), /page offset/);
  assert.throws(() => buildHaicopProxyParams(new URL(
    "https://worker.example/?from=15-12-2026&to=29-12-2026&start=1",
  )), /page offset/);
  assert.throws(() => buildHaicopProxyParams(new URL(
    "https://worker.example/?from=15-12-2026&to=29-12-2026&draw=21",
  )), /draw/);
});
