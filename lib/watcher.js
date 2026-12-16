// Bot Watcher: a local scanner over shared memory, plus honest per-agent
// token budgets. The watcher only runs while the ContextBoardroom server is
// running (it is a timer in that process, not a cloud cron), and the token
// numbers are measured locally from the packs each agent authored — they
// are NOT provider balances; we have no access to Claude/ChatGPT/etc. credit.
import { AGENTS, normalizeAgent, countTokens, pastePack } from "./core.js";

export const WATCHER_INTERVALS = {
  manual: 0,
  "15m": 15 * 60 * 1000,
  "1h": 60 * 60 * 1000,
  daily: 24 * 60 * 60 * 1000,
  custom: null, // resolved from customSchedule below
};
export const CUSTOM_UNITS = {
  minutes: 60 * 1000,
  hours: 60 * 60 * 1000,
  days: 24 * 60 * 60 * 1000,
};
export const DEFAULT_CUSTOM_SCHEDULE = {
  mode: "interval", every: 2, unit: "hours", time: "09:00",
};
const MAX_CUSTOM_MS = 30 * CUSTOM_UNITS.days;

export function normalizeCustomSchedule(raw) {
  const mode = raw?.mode === "daily-time" ? "daily-time" : "interval";
  const unit = Object.hasOwn(CUSTOM_UNITS, raw?.unit) ? raw.unit : DEFAULT_CUSTOM_SCHEDULE.unit;
  const everyRaw = Number(raw?.every);
  const every = Number.isInteger(everyRaw) && everyRaw > 0 &&
      everyRaw * CUSTOM_UNITS[unit] <= MAX_CUSTOM_MS
    ? everyRaw : DEFAULT_CUSTOM_SCHEDULE.every;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(raw?.time || ""))
    ? String(raw.time) : DEFAULT_CUSTOM_SCHEDULE.time;
  return { mode, every, unit, time };
}

// Strict validation for API writes: a custom schedule the user typed must
// either be exactly what they asked for or be refused with a clear reason —
// never silently replaced by a different schedule.
export function validateCustomSchedule(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Error("Custom schedule needs a mode: every N minutes/hours/days, or daily at a time.");
  if (raw.mode === "daily-time") {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(raw.time || "")))
      throw new Error("Daily time must be HH:MM between 00:00 and 23:59.");
    return { ...normalizeCustomSchedule(raw), mode: "daily-time", time: String(raw.time) };
  }
  if (raw.mode !== "interval")
    throw new Error("Custom schedule mode must be interval or daily-time.");
  if (!Object.hasOwn(CUSTOM_UNITS, raw.unit))
    throw new Error("Custom unit must be minutes, hours, or days.");
  const every = Number(raw.every);
  if (!Number.isInteger(every) || every < 1)
    throw new Error("Custom interval must be a whole number of at least 1.");
  if (every * CUSTOM_UNITS[raw.unit] > MAX_CUSTOM_MS)
    throw new Error("Custom interval is too long: at most 30 days between scans.");
  return { ...normalizeCustomSchedule(raw), mode: "interval", every, unit: raw.unit };
}

export function customScheduleMs(schedule) {
  const s = normalizeCustomSchedule(schedule);
  return s.mode === "interval" ? s.every * CUSTOM_UNITS[s.unit] : null;
}

export function scheduleLabel(watcher) {
  if (watcher?.interval !== "custom") {
    return { manual: "Manual", "15m": "Every 15 min", "1h": "Hourly", daily: "Daily" }[watcher?.interval] || "Hourly";
  }
  const s = normalizeCustomSchedule(watcher.customSchedule);
  return s.mode === "daily-time"
    ? `Custom · daily at ${s.time}`
    : `Custom · every ${s.every} ${s.every === 1 ? s.unit.slice(0, -1) : s.unit}`;
}
export const DEFAULT_BUDGET = 10000; // measured pack tokens per agent, user-editable

// v76: bots are proposed from task context, never preloaded. The only
// contextual bot today is proposed after a travel plan is approved and
// still unbooked; before that context exists the Bots panel is empty.
export const BOOKING_BOT = {
  id: "booking-alert", name: "Approved plan booking alert",
  desc: "Alerts open booking tasks from approved plans in memory", source: "memory",
};
export const BOTS = [BOOKING_BOT];
export const BOT_IDS = BOTS.map((b) => b.id);

export function approvedBookingMeetings(meetings = []) {
  return (meetings || []).filter((m) => {
    const text = `${m.title || ""} ${m.brief || ""} ${m.combined || ""}`;
    const approved = m.decision?.decision === "approved" || m.status === "approved";
    if (!approved || !/\b(vacation|trip|flight|hotel|booking|travel)\b/i.test(text)) return false;
    return !( /\b(booked|booking confirmed|reservation confirmed)\b/i.test(text) &&
      !/nothing is booked|not booked|before booking/i.test(text));
  });
}

export function proposedBots(meetings = []) {
  const plans = approvedBookingMeetings(meetings);
  if (!plans.length) return [];
  const plan = plans[0];
  return [{ ...BOOKING_BOT,
    contextId: plan.id || null,
    contextTitle: plan.title || "Approved plan",
    reason: `Proposed because “${plan.title || "your approved plan"}” is approved and not booked yet.`,
  }];
}

export function normalizeBots(bots, legacyEnabled) {
  return { [BOOKING_BOT.id]: typeof bots?.[BOOKING_BOT.id] === "boolean"
    ? bots[BOOKING_BOT.id] : Boolean(legacyEnabled) };
}
export const anyMemoryBotOn = (bots) => Boolean(bots?.[BOOKING_BOT.id]);

// Very compact findings for the one contextual bot. No other bot exists
// to report on, so nothing unrelated can enter the panel or the story.
export function botFindings(findings, bots) {
  const items = findings?.items || [];
  if (!bots?.[BOOKING_BOT.id]) return { [BOOKING_BOT.id]: { status: "off" } };
  const list = items.filter((i) => i.status === "booking");
  return { [BOOKING_BOT.id]: { status: "ok", count: list.length,
    topId: list[0]?.id || null, topTitle: list[0]?.title || null } };
}

export function normalizeWatcher(w) {
  const interval = Object.hasOwn(WATCHER_INTERVALS, w?.interval) ? w.interval : "1h";
  const bots = normalizeBots(w?.bots, w?.enabled);
  return {
    // enabled = at least one memory bot is on (the timer has real work).
    enabled: anyMemoryBotOn(bots),
    bots,
    interval,
    customSchedule: normalizeCustomSchedule(w?.customSchedule),
    lastScanAt: typeof w?.lastScanAt === "string" ? w.lastScanAt : null,
    nextScanAt: typeof w?.nextScanAt === "string" ? w.nextScanAt : null,
    lastFindings: w?.lastFindings && typeof w.lastFindings === "object" ? w.lastFindings : null,
  };
}

export function nextScanFrom(watcher, from = new Date()) {
  if (!anyMemoryBotOn(watcher.bots ?? normalizeBots(null, watcher.enabled))) return null;
  if (watcher.interval === "custom") {
    const s = normalizeCustomSchedule(watcher.customSchedule);
    if (s.mode === "daily-time") {
      // Daily at HH:MM in the server's local time (the same clock the
      // timer runs on). If today's time has passed, the next scan is
      // tomorrow at that time.
      const [hh, mm] = s.time.split(":").map(Number);
      const next = new Date(from);
      next.setHours(hh, mm, 0, 0);
      if (next.getTime() <= from.getTime()) next.setDate(next.getDate() + 1);
      return next.toISOString();
    }
    return new Date(from.getTime() + s.every * CUSTOM_UNITS[s.unit]).toISOString();
  }
  const ms = WATCHER_INTERVALS[watcher.interval] || 0;
  if (!ms) return null;
  return new Date(from.getTime() + ms).toISOString();
}

// Scan the real memory: open work, stale work nobody continued, versions
// waiting for a next agent, and trap patterns seen recently.
export function scanMemory(handoffs, fingerprints, now = new Date(), meetings = []) {
  const DAY = 24 * 60 * 60 * 1000;
  let openTasks = 0, staleItems = 0, waitingVersions = 0, avoidItems = 0;
  const staleTitles = [], waitingTitles = [], items = [];
  for (const h of handoffs) {
    const p = h.versions[h.versions.length - 1];
    const openItems = p.checklist.filter((c) => !c.done);
    const open = openItems.length;
    openTasks += open;
    if (p.verdict === "AVOID") avoidItems += 1;
    const ageDays = (now - new Date(p.createdAt)) / DAY;
    const stale = open > 0 && ageDays >= 7;
    const waiting = open > 0 && h.versions.length === 1;
    if (stale) { staleItems += 1; staleTitles.push(h.title); }
    if (waiting) { waitingVersions += 1; waitingTitles.push(h.title); }
    // Named findings, not just counts: every item needing attention carries
    // the project/request title, its status, the last agent, and the next
    // step, so the watcher list reads like the user's actual work.
    const status = stale ? "stale"
      : p.verdict === "AVOID" ? "trap"
      : waiting ? "waiting"
      : open > 0 ? "open" : null;
    if (status) items.push({
      id: h.id, title: h.title, status,
      lastAgent: normalizeAgent(p.authorAgent),
      nextStep: openItems[0]?.text || p.nextSteps?.[0] || "",
      openTasks: open, version: p.version, updatedAt: p.createdAt,
      _age: ageDays,
    });
  }
  // Contextual alert: an approved plan that is not booked yet leaves a
  // real open booking task in shared memory. This bot only reads that
  // memory; live price/availability checks need an external source.
  let bookingTasks = 0;
  for (const m of approvedBookingMeetings(meetings)) {
    bookingTasks += 1;
    items.push({
      id: m.id, title: m.title || "Approved plan", status: "booking",
      lastAgent: m.assignments?.at(-1)?.agent || "Team",
      nextStep: "Verify live flight and hotel availability and prices before booking.",
      openTasks: 1, version: m.round || 1, updatedAt: m.createdAt || now.toISOString(),
      _age: 0,
    });
  }
  const rank = { booking: 0, stale: 1, trap: 2, waiting: 3, open: 4 };
  items.sort((a, b) => rank[a.status] - rank[b.status] || b._age - a._age);
  for (const it of items) delete it._age;
  const recentTraps = fingerprints.filter(
    (f) => f.lastSeenAt && (now - new Date(f.lastSeenAt)) / DAY <= 7).length;
  const findings = {
    scannedAt: now.toISOString(),
    workItems: handoffs.length, openTasks, bookingTasks, staleItems, waitingVersions,
    avoidItems, trapPatterns: fingerprints.length, recentTraps,
    staleTitles: staleTitles.slice(0, 5), waitingTitles: waitingTitles.slice(0, 5),
    items: items.slice(0, 20), itemsTotal: items.length,
  };
  findings.summary =
    `${findings.workItems} work items · ${openTasks} open tasks · ` +
    `${waitingVersions} waiting for a next agent · ${staleItems} stale (7d+) · ` +
    `${fingerprints.length} trap patterns (${recentTraps} seen this week)`;
  return findings;
}

// Measured tokens per agent: the paste-pack tokens of every version that
// agent authored, same disclosed counter as the token meter. Budget is a
// local, user-set ceiling for that measured usage — never a provider saldo.
export function agentTokenUsage(handoffs) {
  const used = Object.fromEntries(AGENTS.map((a) => [a, 0]));
  for (const h of handoffs) {
    h.versions.forEach((v, i) => {
      const agent = normalizeAgent(v.authorAgent);
      used[agent] += countTokens(pastePack({ ...h, versions: h.versions.slice(0, i + 1) }));
    });
  }
  return used;
}

export function normalizeBudgets(b) {
  const out = {};
  for (const a of AGENTS) {
    const n = Number(b?.[a]);
    out[a] = Number.isFinite(n) && n > 0 ? Math.min(100_000_000, Math.round(n)) : DEFAULT_BUDGET;
  }
  return out;
}

export function tokenBudgetRows(handoffs, budgets) {
  const used = agentTokenUsage(handoffs);
  const norm = normalizeBudgets(budgets);
  return AGENTS.filter((a) => a !== "Other agent" || used[a] > 0).map((agent) => ({
    agent, used: used[agent], budget: norm[agent],
    percent: norm[agent] ? Math.min(100, Math.round((used[agent] / norm[agent]) * 100)) : 0,
  }));
}

// Known Meko Free quota from the owner's verified dashboard (16 Dec 2026).
// Usage inside Meko is not exposed to this app, so used stays null — shown
// as "usage not reported here", never invented.
export const MEKO_FREE_QUOTA = {
  tokens: 10_000_000, datapacks: 10, turns: 1000, memoryAdds: 10000,
  memorySearches: 1000, storageMB: 100, usedTokens: null,
  note: "Meko Free quota verified on the owner's dashboard. Meko usage is not reported to this app, so no used figure is shown.",
};
