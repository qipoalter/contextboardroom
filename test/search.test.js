import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzePlain, makeHandoff, fingerprintsFrom, AGENTS, normalizeAgent } from "../lib/core.js";
import { searchMemory } from "../lib/search.js";
import { createApp } from "../server.js";
import { LocalStore } from "../lib/store.js";

const coding = "Make mobile checkout faster for shoppers.\nAdd one-tap payment.\nComplete the unit tests.";
const trap = "MegaYield\nDeposit at least 100 USDT to unlock.\nFollow MegaYield on X to earn 50 points.";
function fixture() {
  const a1 = analyzePlain(coding, { title: "Mobile checkout" });
  const h1 = makeHandoff({ title: "Make mobile checkout faster", agent: "ChatGPT",
    text: coding, analysis: a1, matches: [] });
  const a2 = analyzePlain(trap, { title: "MegaYield" });
  const h2 = makeHandoff({ title: "MegaYield Airdrop", agent: "Claude",
    text: trap, analysis: a2, matches: [] });
  return { handoffs: [h1, h2], fingerprints: fingerprintsFrom(a2, trap, h2.id) };
}

test("search: a direct question finds the right project first", () => {
  const { handoffs, fingerprints } = fixture();
  const r = searchMemory("what did the last agent learn about mobile checkout?",
    handoffs, fingerprints);
  assert.equal(r.results[0].id, handoffs[0].id);
  assert.match(r.answer, /mobile checkout/);
});

test("search: trap question surfaces known pattern with evidence", () => {
  const { handoffs, fingerprints } = fixture();
  const r = searchMemory("which opportunities should we avoid, deposit traps?",
    handoffs, fingerprints);
  assert.ok(r.trapHits.length >= 1);
  assert.match(r.answer, /Known trap: Deposit required/);
});

test("search: unknown topic is answered honestly, never invented", () => {
  const { handoffs, fingerprints } = fixture();
  const r = searchMemory("quantum blockchain metaverse synergy", handoffs, fingerprints);
  assert.equal(r.results.length, 0);
  assert.match(r.answer, /Nothing in shared memory matches/);
});

test("search: empty question opens on most recent work", () => {
  const { handoffs, fingerprints } = fixture();
  const r = searchMemory("", handoffs, fingerprints);
  assert.equal(r.results.length, 2);
  assert.match(r.answer, /Shared memory holds 2 work items handed over/);
});

test("agents: only the six current agents are listed; unknown names group as Other", () => {
  assert.deepEqual(AGENTS, ["Claude", "ChatGPT", "Gemini", "DeepSeek", "Cursor", "Codex", "Other agent"]);
  for (const a of ["Claude", "ChatGPT", "Gemini", "DeepSeek", "Cursor", "Codex"])
    assert.ok(AGENTS.includes(a), a);
  assert.equal(normalizeAgent("Legacy Agent"), "Other agent");
  assert.equal(normalizeAgent("nonsense"), "Other agent");
});

test("api: /api/ask answers from seeded memory", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-ask-"));
  const server = createApp(new LocalStore(join(dir, "store.json")));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fetch(base + "/api/seed", { method: "POST",
      headers: { "Content-Type": "application/json" }, body: "{}" });
    const r = await (await fetch(base + "/api/ask", { method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "mobile checkout payment" }) })).json();
    assert.ok(r.results.length >= 1);
    assert.match(r.answer, /mobile checkout/);
    const state = await (await fetch(base + "/api/state")).json();
    assert.deepEqual(state.agents, ["Claude", "ChatGPT", "Gemini", "DeepSeek", "Cursor", "Codex", "Other agent"]);
    assert.ok(state.handoffs.some((h) => h.title.includes("support ticket")));
  } finally { server.close(); }
});

test("search: approved vacation plan is found in Memory archive", () => {
  const meeting = { id: "mt_vacation", status: "approved",
    title: "Plan a vacation from 25 Dec 2026 to 5 Jan 2027",
    brief: "Plan a vacation from 25 Dec 2026 to 5 Jan 2027 with a $10,000 budget.",
    combined: "Japan 11 nights $9,710 of $10,000",
    resultSummary: { headline: "Japan · 11 nights · $9,710 of $10,000",
      subline: "25 Dec 2026 – 5 Jan 2027 · Tokyo → Kyoto → Osaka" },
    lanes: [{ agent: "Claude", role: "Places & itinerary", contribution: "Tokyo Kyoto Osaka" }],
    decision: { decision: "approve", note: "" }, trace: [] };
  const r = searchMemory("What vacation plan did we approve?", [], [], [meeting]);
  assert.equal(r.meetingResults[0].id, "mt_vacation");
  assert.match(r.answer, /Approved plan found: "Japan/);
  assert.match(r.answer, /another agent can continue without starting from zero/);
});
