import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  analyzePlain, makeHandoff, addVersion, pastePack, parsePastePack,
  tokenMeterFor, boardroomStats, matchFingerprints, fingerprintsFrom,
} from "../lib/core.js";
import { LocalStore } from "../lib/store.js";
import { createApp } from "../server.js";

const trap = readFileSync(new URL("../fixtures/trap.txt", import.meta.url), "utf8");
const clean = readFileSync(new URL("../fixtures/safe.txt", import.meta.url), "utf8");
const careful = [
  "Nebula Points Season",
  "Follow Nebula on X to earn 50 points.",
  "Join the Nebula Discord server for 50 points.",
  "Connect your wallet and sign the message to verify your points.",
  "Complete the quiz about Nebula to earn 100 points.",
  "Visit the Nebula website and read the guide for 20 points.",
  "Watch the launch video on YouTube for 30 points.",
].join("\n");

test("audit: BE CAREFUL verdict is reachable and plain", () => {
  const a = analyzePlain(careful);
  assert.equal(a.verdict, "BE CAREFUL");
  assert.ok(a.checklist.length >= 3);
  assert.ok(!/GO|CAUTION|SKIP/.test(a.reason.replace("BE CAREFUL", "")));
});

test("audit: seed phrase and send-funds are high severity", () => {
  const a = analyzePlain("Follow us on X for 10 points.\nEnter your seed phrase to claim rewards.\nSend 50 USDT to unlock your allocation.\nJoin our Discord for 10 points.");
  assert.equal(a.pageFlags.find((f) => f.id === "seed-phrase").severity, "high");
  assert.equal(a.pageFlags.find((f) => f.id === "send-funds").status, "detected");
  assert.equal(a.verdict, "AVOID");
});

test("audit: negation does not hide a separate trap in the same line", () => {
  const a = analyzePlain("Follow us on X for 10 points.\nNo purchase needed, but deposit 100 USDT to unlock rewards.\nJoin our Discord for 10 points.");
  assert.equal(a.pageFlags.find((f) => f.id === "deposit").status, "detected");
  const b = analyzePlain(clean);
  assert.equal(b.pageFlags.find((f) => f.id === "paid").status, "not detected");
});

test("audit: empty and odd input never crash, verdict stays honest", () => {
  for (const t of ["", "   ", "hello", "🎉🎉🎉", "a".repeat(5000)]) {
    const a = analyzePlain(t);
    assert.ok(["CLEAN", "BE CAREFUL", "AVOID"].includes(a.verdict));
    assert.notEqual(a.verdict, "CLEAN"); // no evidence is never a clean bill
  }
});

test("audit: duplicate save returns original, sightings not inflated", async () => {
  const dir = mkdtempSync(join(tmpdir(), "contextboardroom-"));
  const store = new LocalStore(join(dir, "store.json"));
  const app = createApp(store);
  await new Promise((r) => app.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${app.address().port}`;
  const post = (path, body) => fetch(base + path, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).then((r) => r.json());
  try {
    const first = await post("/api/handoffs", { text: trap, title: "MegaYield", agent: "Claude" });
    const seen = store.listFingerprints()[0].seenCount;
    const second = await post("/api/handoffs", { text: trap, title: "MegaYield again", agent: "Gemini" });
    assert.equal(second.duplicate, true);
    assert.equal(second.handoff.id, first.handoff.id);
    assert.equal(store.listHandoffs().length, 1);
    assert.equal(store.listFingerprints()[0].seenCount, seen);
  } finally { app.close(); }
});

test("audit: version diff is by text, survives add/remove/reorder", () => {
  const h = makeHandoff({ title: "Aurora", agent: "ChatGPT", text: clean,
    analysis: analyzePlain(clean), matches: [] });
  const items = h.versions[0].checklist;
  const edited = [
    { text: "Brand new task", done: true, platform: "Manual", estMinutes: 5, reward: "not stated" },
    { ...items[1], done: true },
    { ...items[0], done: false },
  ];
  const v2 = addVersion(h, { agent: "Gemini", checklist: edited, note: "Reordered." });
  const detail = v2.trace[v2.trace.length - 1].detail;
  assert.match(detail, /completed 2/);
  assert.match(detail, /added 1 checklist/);
  assert.equal(v2.traceStart, h.versions[0].trace.length);
});

test("audit: paste pack round-trips through an external edit", () => {
  const h = makeHandoff({ title: "Aurora", agent: "ChatGPT", text: clean,
    analysis: analyzePlain(clean), matches: [] });
  const pack = pastePack(h)
    .replace("- [ ]", "- [x]")
    .replace("## Blockers\n- None recorded.", "## Blockers\n- Waiting on the guide link.");
  const parsed = parsePastePack(pack);
  assert.ok(parsed);
  assert.equal(parsed.checklist.filter((c) => c.done).length, 1);
  assert.deepEqual(parsed.blockers, ["Waiting on the guide link."]);
  const v2 = addVersion(h, { agent: "ChatGPT", ...parsed, note: "Imported." });
  assert.equal(v2.version, 2);
  assert.equal(parsePastePack("not a pack"), null);
});

test("audit: token meter baseline counts each trace entry once", () => {
  const h = makeHandoff({ title: "MegaYield", agent: "Claude", text: trap,
    analysis: analyzePlain(trap), matches: [] });
  addVersion(h, { agent: "DeepSeek", note: "Confirmed." });
  addVersion(h, { agent: "Gemini", note: "Warned the group." });
  const m = tokenMeterFor(h);
  assert.ok(m.baselineTokens > m.packTokens);
  assert.ok(m.savedPercent > 0 && m.savedPercent < 90);
  const stats = boardroomStats([h], fingerprintsFrom(analyzePlain(trap), trap, h.id));
  assert.equal(stats.versions, 3);
  assert.ok(stats.tokensSaved > 0);
});

test("audit: match carries similarity, domain match is certain", () => {
  const known = fingerprintsFrom(analyzePlain(trap), trap, "hb_first");
  const clone = trap.replaceAll("MegaYield", "TurboHarvest");
  const matches = matchFingerprints(analyzePlain(clone), clone, known);
  assert.ok(matches.length >= 3);
  assert.ok(matches.every((m) => m.similarity > 0 && m.similarity <= 1));
});

test("audit: malformed store records are dropped, app still loads", () => {
  const dir = mkdtempSync(join(tmpdir(), "contextboardroom-"));
  const path = join(dir, "store.json");
  writeFileSync(path, JSON.stringify({
    handoffs: [null, { id: 5 }, { id: "hb_ok", versions: [{ version: 1 }] }],
    fingerprints: [null, { id: "fp_ok", tokens: [] }, { id: "fp_bad" }],
  }));
  const store = new LocalStore(path);
  assert.equal(store.listHandoffs().length, 1);
  assert.equal(store.listFingerprints().length, 1);
});

test("audit: import endpoint closes the chat-agent loop", async () => {
  const dir = mkdtempSync(join(tmpdir(), "contextboardroom-"));
  const store = new LocalStore(join(dir, "store.json"));
  const app = createApp(store);
  await new Promise((r) => app.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${app.address().port}`;
  const post = (path, body) => fetch(base + path, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  try {
    const created = await (await post("/api/handoffs",
      { text: clean, title: "Aurora", agent: "ChatGPT" })).json();
    const edited = created.handoff.pastePack.replace("- [ ]", "- [x]");
    const res = await post(`/api/handoffs/${created.handoff.id}/import`,
      { pack: edited, agent: "ChatGPT" });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.handoff.versions.length, 2);
    assert.equal(body.handoff.versions[1].authorAgent, "ChatGPT");
    const bad = await post(`/api/handoffs/${created.handoff.id}/import`,
      { pack: "hello", agent: "ChatGPT" });
    assert.equal(bad.status, 400);
    const state = await (await fetch(base + "/api/state")).json();
    assert.equal(state.stats.handoffs, 1);
    assert.ok(state.stats.agentsInvolved.includes("ChatGPT"));
  } finally { app.close(); }
});

test("stats: removed legacy agents group as Other agent, counted from live state", async () => {
  const { boardroomStats } = await import("../lib/core.js");
  const mk = (authorAgent) => ({ versions: [{ authorAgent, checklist: [{ done: true }],
    goal: "g", blockers: [], nextSteps: [], evidence: [], recognizedTraps: [],
    trace: [], note: "", verdict: "CLEAN", reason: "", version: 1,
    createdAt: new Date().toISOString() }], sourceText: "x" });
  const stats = boardroomStats([mk("Legacy Agent"), mk("Another Legacy"), mk("Claude")], []);
  assert.equal(stats.handoffs, 3);
  assert.equal(stats.versions, 3);
  assert.deepEqual([...stats.agentsInvolved].sort(), ["Claude", "Other agent"]);
  assert.equal(stats.tasksCompleted, 3);
});

test("store: exact duplicate sources and removed legacy agents are migrated once", async () => {
  const { LocalStore } = await import("../lib/store.js");
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "cb-store-"));
  const file = join(dir, "store.json");
  const h = (id, title, authorAgent) => ({ id, title, sourceText: "same source",
    versions: [{ authorAgent, checklist: [], trace: [{ agent: authorAgent }] }] });
  writeFileSync(file, JSON.stringify({
    handoffs: [h("a", "Aurora Testnet Quest", "Legacy Agent"), h("b", "Aurora Testnet Season", "Legacy Agent")],
    fingerprints: [] }));
  const store = new LocalStore(file);
  assert.equal(store.listHandoffs().length, 1);
  assert.equal(store.listHandoffs()[0].versions[0].authorAgent, "Other agent");
});
