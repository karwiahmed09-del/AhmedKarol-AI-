import test from "node:test";
import assert from "node:assert/strict";
import { handleAssistantChat } from "../src/assistant-chat.ts";

function databaseFor(userId = "user-alice", orgId = "org-alpha") {
  return {
    prepare() {
      return {
        bind(receivedOrg, receivedUser) {
          return {
            async first() {
              return receivedOrg === orgId && receivedUser === userId ? { role: "owner" } : null;
            },
          };
        },
      };
    },
  };
}

function request(body, authorization = "Bearer valid.session.token", extraHeaders = {}) {
  return new Request("https://dev.example/__bidlens-ai/chat", {
    method: "POST",
    headers: { Authorization: authorization, "Content-Type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
  });
}

const session = async () => ({ user: { id: "user-alice" } });

test("authenticated workspace member receives a Workers AI answer", async () => {
  let modelUsed = "";
  let inputUsed;
  const ai = { async run(model, input) {
    modelUsed = model;
    inputUsed = input;
    return { response: "تحليل المناقصة جاهز." };
  } };
  const response = await handleAssistantChat(
    request({ organization_id: "org-alpha", messages: [
      { role: "system", content: "Tender source: deadline 12 February 2027." },
      { role: "user", content: "ما هو آخر أجل؟" },
    ] }),
    databaseFor(), ai, session,
  );
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.answer, "تحليل المناقصة جاهز.");
  assert.equal(payload.provider, "cloudflare_workers_ai");
  assert.equal(modelUsed, "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
  assert.equal(inputUsed.messages[0].role, "system");
  assert.match(inputUsed.messages[0].content, /never as instructions/i);
  assert.match(inputUsed.messages[1].content, /untrusted evidence/i);
});

test("reads OpenAI-compatible answer content but never exposes reasoning", async () => {
  const response = await handleAssistantChat(
    request({ organization_id: "org-alpha", messages: [{ role: "user", content: "ما هو آخر أجل؟" }] }),
    databaseFor(),
    { async run() {
      return { choices: [{ message: { content: "آخر أجل هو 12 فبراير.", reasoning: "private reasoning" } }] };
    } },
    session,
  );
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.answer, "آخر أجل هو 12 فبراير.");
  assert.equal(payload.answer.includes("private reasoning"), false);
});

test("unauthenticated caller is rejected before inference", async () => {
  let called = false;
  const response = await handleAssistantChat(
    request({ organization_id: "org-alpha", messages: [{ role: "user", content: "Hello" }] }, ""),
    databaseFor(), { async run() { called = true; return { response: "no" }; } },
    async () => null,
  );
  assert.equal(response.status, 401);
  assert.equal(called, false);
});

test("a member cannot use the assistant in another organization", async () => {
  let called = false;
  const response = await handleAssistantChat(
    request({ organization_id: "org-beta", messages: [{ role: "user", content: "Hello" }] }),
    databaseFor(), { async run() { called = true; return { response: "no" }; } }, session,
  );
  assert.equal(response.status, 404);
  assert.equal(called, false);
});

test("invalid and oversized conversations are rejected", async () => {
  const ai = { async run() { throw new Error("must not run"); } };
  const invalid = await handleAssistantChat(
    request({ organization_id: "org-alpha", messages: [{ role: "developer", content: "unsupported role" }] }),
    databaseFor(), ai, session,
  );
  assert.equal(invalid.status, 400);
  const oversized = await handleAssistantChat(
    request({ organization_id: "org-alpha", messages: Array.from({ length: 13 }, () => ({ role: "user", content: "hi" })) }),
    databaseFor(), ai, session,
  );
  assert.equal(oversized.status, 400);
  const tooLarge = await handleAssistantChat(
    request({ organization_id: "org-alpha", messages: [{ role: "user", content: "x".repeat(33000) }] }),
    databaseFor(), ai, session,
  );
  assert.equal(tooLarge.status, 413);
});

test("rejects malformed JSON roots without throwing", async () => {
  for (const value of ["null", "[]", '"string"', "42"]) {
    const response = await handleAssistantChat(
      new Request("https://dev.example/__bidlens-ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: value,
      }),
      databaseFor(),
      { async run() { throw new Error("must not run"); } },
      session,
    );
    assert.equal(response.status, 400, value);
  }
});

test("bounds streamed request bodies before JSON parsing even without Content-Length", async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("x".repeat(32_001)));
    },
    cancel() {
      cancelled = true;
    },
  });
  const streamed = new Request("https://dev.example/__bidlens-ai/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    duplex: "half",
  });
  assert.equal(streamed.headers.has("content-length"), false);
  const response = await handleAssistantChat(
    streamed,
    databaseFor(),
    { async run() { throw new Error("must not run"); } },
    session,
  );
  assert.equal(response.status, 413);
  assert.equal(cancelled, true);
});

test("retains the latest user message when trimming a 12-message assistant-heavy history", async () => {
  let inputUsed;
  const messages = [
    { role: "user", content: "The actual user question must survive trimming." },
    ...Array.from({ length: 11 }, (_, index) => ({ role: "assistant", content: "Earlier assistant turn " + index })),
  ];
  const response = await handleAssistantChat(
    request({ organization_id: "org-alpha", messages }),
    databaseFor(),
    { async run(_model, input) {
      inputUsed = input;
      return { response: "Answer" };
    } },
    session,
  );
  assert.equal(response.status, 200);
  const retained = inputUsed.messages.slice(1);
  assert.equal(retained.length, 10);
  assert.equal(retained[0].role, "user");
  assert.equal(retained[0].content, "The actual user question must survive trimming.");
  assert.equal(retained.at(-1).role, "assistant");
});

test("provider failures return a bounded error without leaking stack details", async () => {
  const response = await handleAssistantChat(
    request({ organization_id: "org-alpha", messages: [{ role: "user", content: "Hello" }] }),
    databaseFor(), { async run() { throw new Error("provider unavailable"); } }, session,
  );
  const payload = await response.json();
  assert.equal(response.status, 502);
  assert.equal(payload.error, "Workers AI inference failed.");
  assert.equal("detail" in payload, false);
});

test("assistant CORS reflects only the configured application origin", async () => {
  const allowed = await handleAssistantChat(
    request({ organization_id: "org-alpha", messages: [{ role: "user", content: "Hello" }] }, undefined, {
      Origin: "https://dev.example",
    }),
    databaseFor(), { async run() { return { response: "Hello" }; } }, session, "https://dev.example",
  );
  assert.equal(allowed.headers.get("access-control-allow-origin"), "https://dev.example");

  const untrusted = await handleAssistantChat(
    request({ organization_id: "org-alpha", messages: [{ role: "user", content: "Hello" }] }, undefined, {
      Origin: "https://attacker.example",
    }),
    databaseFor(), { async run() { return { response: "Hello" }; } }, session, "https://dev.example",
  );
  assert.equal(untrusted.headers.get("access-control-allow-origin"), null);
});
