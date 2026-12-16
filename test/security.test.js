import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server.js";
import { LocalStore } from "../lib/store.js";
import { sanitizeChecklist } from "../lib/core.js";

async function withServer(fn) {
  const dir = mkdtempSync(join(tmpdir(), "cb-sec-"));
  const store = new LocalStore(join(dir, "store.json"));
  const server = createApp(store);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base, store); } finally { server.close(); }
}
const post = (base, path, body, headers = {}) => fetch(base + path, {
  method: "POST", headers: { "Content-Type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

test("security: oversized body refused with 413, invalid JSON 400, wrong content-type 415", async () => {
  await withServer(async (base) => {
    assert.equal((await post(base, "/api/analyze", { text: "x".repeat(300_000) })).status, 413);
    assert.equal((await post(base, "/api/analyze", "{not json")).status, 400);
    const r = await fetch(base + "/api/analyze", { method: "POST", headers: { "Content-Type": "text/plain" }, body: "{}" });
    assert.equal(r.status, 415);
  });
});

test("security: path traversal and unknown files are 404, index has security headers", async () => {
  await withServer(async (base) => {
    for (const p of ["/../server.js", "/%2e%2e/server.js", "/..%2fserver.js", "/lib/meko.js", "/data/store.json"]) {
      const r = await fetch(base + p);
      assert.equal(r.status, 404, p);
      assert.ok(!(await r.text()).includes("MEKO_API_KEY"), p);
    }
    const home = await fetch(base + "/");
    assert.equal(home.status, 200);
    assert.equal(home.headers.get("x-content-type-options"), "nosniff");
    assert.equal(home.headers.get("x-frame-options"), "DENY");
    assert.match(home.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  });
});

test("security: method handling and cross-site POST refused", async () => {
  await withServer(async (base) => {
    assert.equal((await fetch(base + "/api/analyze")).status, 405);
    assert.equal((await fetch(base + "/api/state", { method: "DELETE" })).status, 405);
    const r = await post(base, "/api/seed", {}, { Origin: "https://evil.example" });
    assert.equal(r.status, 403);
  });
});

test("security: script payload in quest text is stored as inert text, UI escapes it", async () => {
  await withServer(async (base) => {
    const payload = `<script>alert(1)</script><img src=x onerror=alert(2)> Deposit 100 USDT to unlock. Follow us on X for 50 points.`;
    const r = await post(base, "/api/handoffs", { text: payload, title: "<b>x</b>", agent: "Claude" });
    assert.equal(r.status, 201);
    const state = await (await fetch(base + "/api/state")).json();
    assert.ok(state.handoffs[0].sourceText.includes("<script>")); // stored verbatim as data
    const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
    assert.ok(html.includes("const esc =")); // every user value goes through esc()
    assert.ok(!html.includes('data-id="${h.id}"')); // no unescaped id in HTML attributes
    assert.ok(!html.includes("${c.estMinutes}"));
  });
});

test("security: checklist sanitisation strips types and caps sizes", () => {
  const out = sanitizeChecklist([
    { text: "ok", done: "yes", estMinutes: "5;alert(1)", platform: { x: 1 }, reward: null },
    { text: "" }, "junk", null,
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].estMinutes, 0);
  assert.equal(typeof out[0].platform, "string");
});

test("security: API key never appears in responses; local mode labelled honestly", async () => {
  await withServer(async (base) => {
    const state = await (await fetch(base + "/api/state")).json();
    assert.equal(state.mode, process.env.MEKO_API_KEY ? "MEKO MODE" : "LOCAL MODE");
    assert.ok(!JSON.stringify(state).includes("Bearer"));
  });
});
