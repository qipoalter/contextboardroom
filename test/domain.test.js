import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server.js";
import { LocalStore } from "../lib/store.js";

test("domain v20: seed is universal work, not airdrop/opportunity led", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-domain-"));
  const server = createApp(new LocalStore(join(dir, "store.json")));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fetch(base + "/api/seed", { method: "POST",
      headers: { "Content-Type": "application/json" }, body: "{}" });
    const state = await (await fetch(base + "/api/state")).json();
    const titles = state.handoffs.map((h) => h.title);
    assert.ok(titles.some((t) => t.includes("Northbridge Supplies invoice")), titles.join(" | "));
    assert.ok(titles.some((t) => t.includes("BluePeak Office Supply invoice")));
    assert.ok(titles.some((t) => t.includes("coding task")));
    assert.ok(titles.some((t) => t.includes("research request")));
    assert.ok(titles.some((t) => t.includes("support ticket")));
    assert.ok(titles.some((t) => t.includes("operations request")));
    assert.ok(!titles.some((t) => /airdrop|points season|testnet/i.test(t)), titles.join(" | "));
    const byTitle = (part) => state.handoffs.find((h) => h.title.includes(part));
    const latest = (h) => h.versions[h.versions.length - 1];
    assert.equal(latest(byTitle("Northbridge")).verdict, "AVOID");
    assert.equal(latest(byTitle("BluePeak")).verdict, "AVOID");
    assert.ok(latest(byTitle("BluePeak")).recognizedTraps.length >= 1,
      "renamed vendor clone recognised from shared memory");
    assert.equal(latest(byTitle("coding task")).verdict, "CLEAN");
    assert.deepEqual(byTitle("coding task").versions.map((v) => v.authorAgent),
      ["ChatGPT", "Gemini"]);
    assert.equal(latest(byTitle("operations request")).verdict, "BE CAREFUL");
  } finally { server.close(); }
});

test("domain v20: main UI surface has no airdrop/opportunity examples", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.ok(!/airdrop|MegaYield|TurboHarvest|Nebula|Aurora/i.test(html));
  assert.ok(!/opportunit/i.test(html));
  for (const label of ["Vendor invoice trap", "Coding task", "Research request",
    "Support ticket", "Task / request / work item"])
    assert.ok(html.includes(label), label);
});
