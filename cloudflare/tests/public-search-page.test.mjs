import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";
import { Script } from "node:vm";

test("Cloudflare Worker serves a multilingual public tender search page", async () => {
  const response = await worker.fetch(
    new Request("https://worker.test/"),
    {},
    { waitUntil() {} },
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /text\/html/);
  assert.match(response.headers.get("content-security-policy") || "", /script-src 'nonce-/);
  const html = await response.text();
  assert.match(html, /BidLens/);
  assert.match(html, /data-lang="ar"/);
  assert.match(html, /data-lang="fr"/);
  assert.match(html, /data-lang="en"/);
  assert.match(html, /\/api\/opportunities/);
  assert.match(html, /href="\/tools\/tender-analysis"/);
  assert.match(html, /href="\/account\/security"/);
  assert.match(html, /id="statusFilter"/);
  assert.match(html, /value="closed"/);
  assert.match(html, /value="completed"/);
  assert.match(html, /WORLDBANK/);
  assert.match(html, /PNCP/);
  assert.match(html, /BOAMP/);
  assert.match(html, /CanadaBuys/);
  assert.match(html, /UK Find a Tender/);
  assert.match(html, /UK Contracts Finder/);
  assert.match(html, /sourceChoices/);
  const script = html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/);
  assert.ok(script, "public search page should include its nonce-protected script");
  assert.doesNotThrow(() => new Script(script[1]), "public search page script should parse");
  assert.match(html, /منتهية|Expired/);

  assert.doesNotMatch(html, /onerror\s*=/i);
  assert.doesNotMatch(html, /onclick\s*=/i);
});

test("public tender API responses are edge-cacheable for a short bounded interval", async () => {
  const DB = {
    prepare() {
      return {
        bind() {
          return {
            async all() {
              return { results: [] };
            },
          };
        },
      };
    },
  };
  const response = await worker.fetch(
    new Request("https://worker.test/api/opportunities?status=open"),
    { DB },
    { waitUntil() {} },
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "public, s-maxage=30, max-age=0");
  assert.deepEqual(await response.json(), {
    data: [],
    pagination: { limit: 20, offset: 0, has_more: false },
    filters: { q: "", region: "", source: "", status: "open" },
  });
});
