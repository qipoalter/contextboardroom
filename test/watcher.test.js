import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzePlain, makeHandoff, addVersion } from "../lib/core.js";
import {
  BOTS, proposedBots, normalizeBots, botFindings,
  normalizeWatcher, nextScanFrom, scanMemory,
  agentTokenUsage, tokenBudgetRows, normalizeBudgets, MEKO_FREE_QUOTA,
  validateCustomSchedule, scheduleLabel,
} from "../lib/watcher.js";
import { LocalStore } from "../lib/store.js";
import { makeMeeting, decideMeeting } from "../lib/boardroom.js";
import { agentConnections } from "../lib/connect.js";
import { createApp } from "../server.js";

const coding = [
  "Make mobile checkout faster for shoppers.",
  "Add one-tap payment and safe retry.",
  "Complete the unit tests for the payment flow.",
].join("\n");
function handoff(agent = "Claude", daysAgo = 0) {
  const h = makeHandoff({ title: "Mobile checkout", agent, text: coding, analysis: analyzePlain(coding), matches: [] });
  if (daysAgo) h.versions[0].createdAt = new Date(Date.now() - daysAgo * 864e5).toISOString();
  return h;
}

test("watcher: schedule normalization and next scan are honest", () => {
  assert.equal(normalizeWatcher({ interval: "bogus" }).interval, "1h");
  assert.equal(nextScanFrom({ enabled: false, interval: "1h" }), null);
  assert.equal(nextScanFrom(normalizeWatcher({ enabled: true, interval: "manual" })), null);
  const from = new Date("2026-12-16T00:00:00Z");
  assert.equal(nextScanFrom(normalizeWatcher({ enabled: true, interval: "15m" }), from), "2026-12-16T00:15:00.000Z");
  assert.equal(nextScanFrom(normalizeWatcher({ enabled: true, interval: "daily" }), from), "2026-12-17T00:00:00.000Z");
});

test("watcher: scan counts open, stale, waiting, and recent traps from real memory", () => {
  const fresh = handoff("Claude", 0);
  const stale = handoff("Gemini", 10);
  const continued = handoff("ChatGPT", 10);
  addVersion(continued, { agent: "Claude", note: "continued" });
  const fps = [
    { id: "a", lastSeenAt: new Date().toISOString(), seenCount: 2 },
    { id: "b", lastSeenAt: new Date(Date.now() - 30 * 864e5).toISOString(), seenCount: 1 },
  ];
  const f = scanMemory([fresh, stale, continued], fps);
  assert.equal(f.workItems, 3);
  assert.ok(f.openTasks > 0);
  assert.equal(f.staleItems, 1); // only the untouched 10-day-old item
  assert.equal(f.waitingVersions, 2); // fresh + stale single-version open
  assert.equal(f.recentTraps, 1);
  assert.match(f.summary, /open tasks/);
  // v13: named findings carry title, status, last agent, next step, id
  assert.equal(f.itemsTotal, 3);
  assert.equal(f.items[0].status, "stale"); // stale first
  assert.equal(f.items[0].title, "Mobile checkout");
  assert.equal(f.items[0].lastAgent, "Gemini");
  assert.ok(f.items[0].id);
  assert.match(f.items[0].nextStep, /checkout|payment/);
  assert.ok(f.items.some((i) => i.status === "waiting" && i.lastAgent === "Claude"));
  assert.ok(f.items.some((i) => i.status === "open" && i.lastAgent === "Claude")); // continued
});

test("token budgets: measured per agent, user budget, never provider credit", () => {
  const h = handoff("Claude");
  addVersion(h, { agent: "Gemini", note: "next" });
  const used = agentTokenUsage([h]);
  assert.ok(used.Claude > 0 && used.Gemini > 0);
  assert.equal(used.ChatGPT, 0);
  const rows = tokenBudgetRows([h], { Claude: 100 });
  const claude = rows.find((r) => r.agent === "Claude");
  assert.equal(claude.budget, 100);
  assert.equal(claude.percent, 100); // capped, used exceeds tiny budget
  assert.equal(normalizeBudgets({ Claude: -5 }).Claude, 10000);
  assert.equal(MEKO_FREE_QUOTA.tokens, 10_000_000);
  assert.equal(MEKO_FREE_QUOTA.usedTokens, null); // never invented
});

function makeApprovedVacation() {
  const brief = "Plan a vacation from 25 Dec 2026 to 5 Jan 2027 with a $10,000 budget.";
  const m = makeMeeting({ brief, analysis: analyzePlain(brief), matches: [],
    connections: agentConnections({}, false, true), demoMode: true });
  decideMeeting(m, { decision: "approve", note: "" });
  return m;
}
const approvedVacation = makeApprovedVacation();

test("watcher + budgets: API persists settings and scans live", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-watcher-"));
  const store = new LocalStore(join(dir, "store.json"));
  store.addHandoff(handoff("Claude", 9));
  store.addMeeting(approvedVacation);
  const server = createApp(store);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body) => {
    const res = await fetch(base + path, { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  try {
    const on = await post("/api/watcher", { enabled: true, interval: "15m" });
    assert.equal(on.status, 200);
    assert.equal(on.data.watcher.enabled, true);
    assert.ok(on.data.watcher.nextScanAt);
    const scan = await post("/api/watcher", { scanNow: true });
    assert.ok(scan.data.watcher.lastScanAt);
    assert.equal(scan.data.watcher.lastFindings.staleItems, 1);
    assert.match(scan.data.watcher.lastFindings.items[0].title, /vacation/);
    assert.equal(scan.data.watcher.lastFindings.items[0].status, "booking");
    // v76: only the bot proposed from the approved plan exists
    assert.deepEqual(on.data.bots.map((b) => b.id), ["booking-alert"]);
    const bot = await post("/api/watcher", { bot: { id: "booking-alert", enabled: true } });
    assert.equal(bot.data.watcher.bots["booking-alert"], true);
    const scan2 = await post("/api/watcher", { scanNow: true });
    assert.equal(scan2.data.watcher.lastFindings.bots["booking-alert"].status, "ok");
    assert.match(scan2.data.watcher.lastFindings.bots["booking-alert"].topTitle, /vacation/);
    const off = await post("/api/watcher", { bot: { id: "booking-alert", enabled: false } });
    assert.equal(off.data.watcher.bots["booking-alert"], false);
    const bud = await post("/api/budgets", { agent: "Claude", budget: 5000 });
    assert.equal(bud.data.tokenBudgets.find((r) => r.agent === "Claude").budget, 5000);
    const state = await (await fetch(base + "/api/state")).json();
    assert.equal(state.watcher.interval, "15m");
    assert.ok(state.tokenBudgets.find((r) => r.agent === "Claude").used > 0);
    assert.equal(state.mekoQuota.usedTokens, null);
    // persisted to disk, survives a fresh store
    const reopened = new LocalStore(join(dir, "store.json"));
    assert.equal(reopened.getSettings().watcher.bots["booking-alert"], false);
    assert.equal(reopened.getSettings().budgets.Claude, 5000);
  } finally { server.close(); }
});

test("v14 UI: bots list is name, one-line desc, switch only", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(html, /🤖 Bots/);
  assert.match(html, /runs only while this app server is running/);
  assert.match(html, /Scan now/);
  assert.match(html, /15 min/);
  assert.match(html, /id="botList"/);
  assert.match(html, /data-bot=/);
  assert.match(html, /No bots yet/);
  assert.match(html, /Bots are proposed from your task context/);
  assert.doesNotMatch(html, /Scanner X feed|Scanner token|needs source/);
  assert.match(html, /data-bot-open/);
  // the old info dump is gone
  assert.doesNotMatch(html, /watcherItems|watcherFindings|watcherToggle|witem/);
  assert.match(html, /Local measured work/);
  assert.match(html, /not provider credit, balance, or quota/);
  assert.match(html, /usage not reported here/);
});

test("v76 bots: none before context, booking alert proposed from approved plan", () => {
  assert.deepEqual(BOTS.map((b) => b.name), ["Approved plan booking alert"]);
  assert.deepEqual(proposedBots([]), []);
  assert.deepEqual(proposedBots([{ ...approvedVacation, status: "awaiting your decision", decision: null }]), []);
  const proposed = proposedBots([approvedVacation]);
  assert.equal(proposed.length, 1);
  assert.equal(proposed[0].id, "booking-alert");
  assert.match(proposed[0].reason, /approved and not booked yet/);
  assert.deepEqual(proposedBots([{ ...approvedVacation, combined: "Booking confirmed." }]), []);
  const legacy = normalizeWatcher({ enabled: true, interval: "1h" });
  assert.equal(legacy.bots["booking-alert"], true);
  assert.equal(legacy.enabled, true);
  const f = scanMemory([], [], new Date(), [approvedVacation]);
  const bf = botFindings(f, { "booking-alert": true });
  assert.equal(bf["booking-alert"].count, 1);
  assert.equal(normalizeBots({ bogus: true }, false)["booking-alert"], false);
});

test("v76 API: empty context has no bots and refuses watcher writes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-nobots-"));
  const store = new LocalStore(join(dir, "store.json"));
  store.saveSettings({ watcher: { bots: { "booking-alert": true }, interval: "15m" } });
  const server = createApp(store);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const state = await (await fetch(base + "/api/state")).json();
    assert.deepEqual(state.bots, []);
    assert.equal(state.watcher.enabled, false);
    assert.equal(state.watcher.bots["booking-alert"], false);
    const res = await fetch(base + "/api/watcher", { method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bot: { id: "booking-alert", enabled: true } }) });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /No bot is proposed yet/);
  } finally { server.close(); }
});

test("store migration: pre-v12 store without settings still loads", async () => {
  const { writeFileSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "cb-old-"));
  const path = join(dir, "store.json");
  writeFileSync(path, JSON.stringify({ handoffs: [], fingerprints: [] }));
  const store = new LocalStore(path);
  assert.deepEqual(store.getSettings(), {});
  store.saveSettings({ watcher: { enabled: true } });
  assert.equal(new LocalStore(path).getSettings().watcher.enabled, true);
});

test("v44 custom schedule: every N units or daily at a set time", () => {
  const from = new Date("2026-12-16T00:00:00Z");
  const every45 = normalizeWatcher({ enabled: true, interval: "custom",
    customSchedule: { mode: "interval", every: 45, unit: "minutes", time: "09:00" } });
  assert.equal(nextScanFrom(every45, from), "2026-12-16T00:45:00.000Z");
  assert.equal(scheduleLabel(every45), "Custom · every 45 minutes");
  const every2d = normalizeWatcher({ enabled: true, interval: "custom",
    customSchedule: { mode: "interval", every: 2, unit: "days", time: "09:00" } });
  assert.equal(nextScanFrom(every2d, from), "2026-12-18T00:00:00.000Z");
  assert.equal(scheduleLabel(every2d), "Custom · every 2 days");
  // daily at: later today stays today, a passed time rolls to tomorrow
  const at930 = normalizeWatcher({ enabled: true, interval: "custom",
    customSchedule: { mode: "daily-time", every: 2, unit: "hours", time: "09:30" } });
  const morning = new Date(2026, 11, 16, 8, 0, 0);
  const expectedToday = new Date(2026, 11, 16, 9, 30, 0);
  assert.equal(nextScanFrom(at930, morning), expectedToday.toISOString());
  const evening = new Date(2026, 11, 16, 20, 0, 0);
  const expectedTomorrow = new Date(2026, 11, 17, 9, 30, 0);
  assert.equal(nextScanFrom(at930, evening), expectedTomorrow.toISOString());
  assert.equal(scheduleLabel(at930), "Custom · daily at 09:30");
  // strict validation: typed values are kept exactly or refused
  assert.deepEqual(validateCustomSchedule({ mode: "interval", every: 3, unit: "hours", time: "09:00" }),
    { mode: "interval", every: 3, unit: "hours", time: "09:00" });
  assert.throws(() => validateCustomSchedule({ mode: "interval", every: 0, unit: "hours" }), /at least 1/);
  assert.throws(() => validateCustomSchedule({ mode: "interval", every: 1.5, unit: "hours" }), /whole number/);
  assert.throws(() => validateCustomSchedule({ mode: "interval", every: 31, unit: "days" }), /30 days/);
  assert.throws(() => validateCustomSchedule({ mode: "interval", every: 2, unit: "weeks" }), /minutes, hours, or days/);
  assert.throws(() => validateCustomSchedule({ mode: "daily-time", time: "24:00" }), /HH:MM/);
  assert.throws(() => validateCustomSchedule({ mode: "weekly" }), /interval or daily-time/);
  // stored junk normalizes to a sane default instead of crashing the timer
  assert.deepEqual(normalizeWatcher({ interval: "custom", customSchedule: { mode: "x" } }).customSchedule,
    { mode: "interval", every: 2, unit: "hours", time: "09:00" });
});

test("v44 custom schedule: API saves, validates, persists, Scan now still works", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-custom-"));
  const store = new LocalStore(join(dir, "store.json"));
  store.addHandoff(handoff("Claude", 9));
  store.addMeeting(approvedVacation);
  const server = createApp(store);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (body) => {
    const res = await fetch(base + "/api/watcher", { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  try {
    await post({ enabled: true });
    const saved = await post({ interval: "custom",
      customSchedule: { mode: "interval", every: 45, unit: "minutes", time: "09:00" } });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.watcher.interval, "custom");
    assert.deepEqual(saved.data.watcher.customSchedule,
      { mode: "interval", every: 45, unit: "minutes", time: "09:00" });
    assert.ok(saved.data.watcher.nextScanAt);
    const dailyAt = await post({ customSchedule: { mode: "daily-time", time: "07:15" } });
    assert.equal(dailyAt.status, 200);
    assert.equal(dailyAt.data.watcher.customSchedule.mode, "daily-time");
    assert.equal(dailyAt.data.watcher.customSchedule.time, "07:15");
    // invalid custom values are refused, and the saved schedule is untouched
    for (const bad of [
      { mode: "interval", every: 0, unit: "hours" },
      { mode: "interval", every: 90, unit: "days" },
      { mode: "daily-time", time: "9am" },
      { mode: "weekly" },
    ]) {
      const refused = await post({ interval: "custom", customSchedule: bad });
      assert.equal(refused.status, 400, JSON.stringify(bad));
      assert.ok(refused.data.error);
    }
    const bogus = await post({ interval: "fortnightly" });
    assert.equal(bogus.status, 400);
    const scan = await post({ scanNow: true });
    assert.equal(scan.status, 200);
    assert.ok(scan.data.watcher.lastScanAt);
    assert.equal(scan.data.watcher.interval, "custom"); // scan does not reset schedule
    const reopened = new LocalStore(join(dir, "store.json"));
    assert.equal(reopened.getSettings().watcher.interval, "custom");
    assert.equal(reopened.getSettings().watcher.customSchedule.time, "07:15");
  } finally { server.close(); }
});

test("v44 UI: Custom option with manual fields on desktop and mobile drawer", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(html, /<option value="custom">Custom…<\/option>/);
  assert.match(html, /id="customSched"/);
  assert.match(html, /id="drawerCustomSched"/);
  assert.match(html, /Custom schedule/);
  assert.match(html, /id="customEvery"/);
  assert.match(html, /id="customUnit"/);
  assert.match(html, /id="customTime"/);
  assert.match(html, /id="drawerCustomEvery"/);
  assert.match(html, /Save schedule/);
  assert.match(html, /daily at a set time/);
  assert.match(html, /At most 30 days between scans/);
  assert.match(html, /Scan now still works any time/);
  assert.match(html, /wireCustom\("", "watcherInterval"\)/);
  assert.match(html, /wireCustom\("drawer", "drawerWatcherInterval"\)/);
});

test("v74 UI: Custom schedule save sends modes the API accepts", () => {
  const ui = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(ui, /customSchedule: time \? \{ mode: "daily-time", time \} : \{ mode: "interval", every, unit \}/);
  assert.doesNotMatch(ui, /mode: "daily", time|mode: "every", every/);
  // The exact payload the Scene 11 direction saves (every 45 minutes):
  assert.deepEqual(validateCustomSchedule({ mode: "interval", every: 45, unit: "minutes" }),
    { mode: "interval", every: 45, unit: "minutes", time: "09:00" });
});


test("v75 booking alert: approved vacation plan leaves an open booking task", () => {
  const meeting = {
    id: "mt_japan", title: "Plan a vacation from 25 Dec 2026 to 5 Jan 2027",
    brief: "Plan a vacation with a $10,000 budget.",
    combined: "Japan · 11 nights · $9,710 of $10,000. Nothing is booked yet.",
    status: "approved", decision: { decision: "approve" }, round: 2,
    createdAt: "2026-12-16T00:00:00Z",
    assignments: [{ agent: "DeepSeek", role: "Risk & review" }],
  };
  const f = scanMemory([], [], new Date("2026-12-16T00:00:00Z"), [meeting]);
  assert.equal(f.bookingTasks, 1);
  const bf = botFindings(f, { "booking-alert": true });
  assert.equal(bf["booking-alert"].count, 1);
  assert.match(bf["booking-alert"].topTitle, /vacation/);
  assert.deepEqual(Object.keys(bf), ["booking-alert"]);
  const booked = scanMemory([], [], new Date(), [{ ...meeting,
    combined: "Booking confirmed for the Japan vacation." }]);
  assert.equal(booked.bookingTasks, 0);
});
