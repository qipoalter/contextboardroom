import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  analyzePlain, fingerprintsFrom, matchFingerprints, makeHandoff,
  addVersion, pastePack, countTokens, tokenMeter,
} from "../lib/core.js";
import { LocalStore } from "../lib/store.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const trap = readFileSync(new URL("../fixtures/trap.txt", import.meta.url), "utf8");
const clean = readFileSync(new URL("../fixtures/safe.txt", import.meta.url), "utf8");

test("analyze: trap fixture is AVOID with quoted evidence", () => {
  const a = analyzePlain(trap);
  assert.equal(a.verdict, "AVOID");
  const detected = a.pageFlags.filter((f) => f.status === "detected");
  assert.ok(detected.length >= 4);
  assert.ok(detected.every((f) => f.evidence && trap.includes(f.evidence.split(" ").slice(0, 3).join(" "))));
});

test("analyze: clean fixture is CLEAN and negated traps are not flagged", () => {
  const a = analyzePlain(clean);
  assert.equal(a.verdict, "CLEAN");
  assert.equal(a.pageFlags.find((f) => f.id === "paid").status, "not detected");
  assert.ok(a.checklist.length >= 4);
});

test("fingerprint: only evidence-backed findings enter shared memory", () => {
  const a = analyzePlain(clean);
  assert.equal(fingerprintsFrom(a, clean, "hb_test").length, 0);
  const t = analyzePlain(trap);
  const fps = fingerprintsFrom(t, trap, "hb_test");
  assert.ok(fps.length >= 4);
  assert.ok(fps.every((f) => f.evidence && f.traceRef === "hb_test#v1"));
});

test("fingerprint: renamed clone is recognised from shared memory", () => {
  const t = analyzePlain(trap);
  const known = fingerprintsFrom(t, trap, "hb_first");
  const clone = trap.replaceAll("MegaYield", "TurboHarvest");
  const matches = matchFingerprints(analyzePlain(clone), clone, known);
  assert.ok(matches.length >= 3);
  assert.ok(matches.every((m) => m.traceRef === "hb_first#v1"));
});

test("handoff: versioning carries verdict and trace across agents", () => {
  const a = analyzePlain(clean);
  const h = makeHandoff({ title: "Aurora", agent: "Claude", text: clean, analysis: a, matches: [] });
  assert.equal(h.versions[0].verdict, "CLEAN");
  const checklist = h.versions[0].checklist.map((c, i) => ({ ...c, done: i === 0 }));
  const v2 = addVersion(h, { agent: "Gemini", checklist, note: "Did the first quest." });
  assert.equal(v2.version, 2);
  assert.equal(v2.authorAgent, "Gemini");
  assert.equal(v2.verdict, "CLEAN");
  assert.ok(v2.trace.some((t) => t.action === "picked up the work"));
  assert.ok(v2.trace.length > h.versions[0].trace.length);
  const pack = pastePack(h);
  assert.match(pack, /ContextBoardroom handoff/);
  assert.match(pack, /Decision trace/);
  assert.match(pack, /- \[x\]/);
});

test("token meter: boardroom pack is smaller than full history baseline", () => {
  const a = analyzePlain(trap);
  const h = makeHandoff({ title: "MegaYield", agent: "Claude", text: trap, analysis: a, matches: [] });
  addVersion(h, { agent: "DeepSeek", note: "Confirmed the trap, warned the group." });
  const m = tokenMeter({
    sourceText: h.sourceText,
    historyText: JSON.stringify(h.versions),
    pastePack: pastePack(h),
  });
  assert.ok(m.baselineTokens > m.packTokens);
  assert.ok(m.savedPercent > 0);
  assert.equal(countTokens(""), 0);
  assert.ok(countTokens("hello world") >= 2);
});

test("store: dedupe fingerprints and persist handoffs", () => {
  const dir = mkdtempSync(join(tmpdir(), "contextboardroom-"));
  const store = new LocalStore(join(dir, "store.json"));
  const t = analyzePlain(trap);
  const fps = fingerprintsFrom(t, trap, "hb_one");
  assert.equal(store.mergeFingerprints(fps).length, fps.length);
  assert.equal(store.mergeFingerprints(fps).length, 0);
  assert.ok(store.listFingerprints()[0].seenCount >= 2);
  const h = makeHandoff({ title: "MegaYield", agent: "ChatGPT", text: trap, analysis: t, matches: [] });
  store.addHandoff(h);
  const reopened = new LocalStore(join(dir, "store.json"));
  assert.equal(reopened.getHandoff(h.id).title, "MegaYield");
});
