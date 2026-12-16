// ContextBoardroom local server. Node stdlib only, no paid dependencies.
// Run: node server.js   (PORT env optional, default 4173)
// Binds 127.0.0.1 by default: this is a local single-user tool with no
// accounts, so it must not be reachable from the network unless the owner
// explicitly sets HOST. With MEKO_API_KEY set, evidence-backed findings sync
// to the Meko datapack. Without it, LOCAL MODE, clearly labelled.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  AGENTS, normalizeAgent, analyzePlain, fingerprintsFrom, matchFingerprints,
  makeHandoff, addVersion, pastePack, tokenMeterFor, boardroomStats, parsePastePack,
} from "./lib/core.js";
import { LocalStore } from "./lib/store.js";
import { searchMemory } from "./lib/search.js";
import { proposedBots, normalizeWatcher, nextScanFrom, scanMemory, botFindings, tokenBudgetRows, normalizeBudgets, MEKO_FREE_QUOTA, validateCustomSchedule, WATCHER_INTERVALS } from "./lib/watcher.js";
import { agentConnections, demoModeEnabled, applyDemoTokenSamples, normalizeAgentEnabled } from "./lib/connect.js";
import { mekoEnabled, mekoSyncVersion, mekoSyncMeeting, mekoRecallHits, mekoWorkspaces, KNOWN_WORKSPACES, DATAPACK_ID } from "./lib/meko.js";
import { TEAM_ROLES, VACATION_ROLES, ROLE_OPTIONS, TASK_ROLE_PRESETS, TASK_SIGNALS, makeMeeting, decideMeeting, meetingPack,
  normalizeAttachments, attachmentContext, addMeetingNote, titleFromBrief, summarizeMeeting } from "./lib/boardroom.js";

const root = dirname(fileURLToPath(import.meta.url));
const MAX_BODY = 256 * 1024; // task text is small; refuse anything bigger
const MAX_TEXT = 100_000;

export function createApp(store) {
  const mode = () => (mekoEnabled() ? "MEKO MODE" : "LOCAL MODE");
  const demoMode = () => demoModeEnabled();
  const presentTokenBudgets = () => {
    const rows = tokenBudgetRows(store.listHandoffs(), store.getSettings().budgets);
    return demoMode() ? applyDemoTokenSamples(rows) : rows;
  };
  const presentConnections = () => agentConnections(
    process.env, mekoEnabled(), demoMode(), store.getSettings().agentEnabled);

  const meterFor = (handoff) => tokenMeterFor(handoff);
  const present = (h) => ({ ...h, tokenMeter: meterFor(h), pastePack: pastePack(h) });

  // Bot Watcher: timer in this server process. It only runs while the app
  // server is running — never claimed as a cloud schedule.
  const getBots = () => proposedBots(store.listMeetings());
  const getWatcher = () => {
    const w = normalizeWatcher(store.getSettings().watcher);
    if (!getBots().length) {
      // No task context, no bot: a stored switch from an earlier context
      // must not resurrect a bot or a schedule out of nowhere.
      return { ...w, enabled: false, bots: { "booking-alert": false }, nextScanAt: null };
    }
    return w;
  };
  function runScan() {
    const w = getWatcher();
    const findings = scanMemory(store.listHandoffs(), store.listFingerprints(), new Date(), store.listMeetings());
    findings.bots = botFindings(findings, w.bots);
    const now = new Date();
    const updated = { ...w, lastScanAt: now.toISOString(), lastFindings: findings,
      nextScanAt: nextScanFrom(w, now) };
    store.saveSettings({ watcher: updated });
    return updated;
  }
  const watcherTimer = setInterval(() => {
    try {
      const w = getWatcher();
      if (w.enabled && w.nextScanAt && Date.now() >= Date.parse(w.nextScanAt)) runScan();
    } catch (e) { console.error("Watcher scan failed:", e?.message || e); }
  }, 30_000);
  watcherTimer.unref?.();

  async function syncToMeko(handoff) {
    if (!mekoEnabled()) return { synced: false, reason: "LOCAL MODE: no MEKO_API_KEY set" };
    const pack = handoff.versions[handoff.versions.length - 1];
    try {
      const { steps } = await mekoSyncVersion({
        handoff, pack, pasteText: pastePack(handoff), meter: meterFor(handoff),
      });
      return { synced: true, datapackId: DATAPACK_ID, steps };
    } catch {
      // Degrade safely: the handoff is already saved locally. Never surface
      // raw upstream errors (they can echo request details) to the UI.
      return { synced: false, reason: "Meko sync failed; saved locally. Check the key and connection, then save a new version to retry." };
    }
  }

  async function syncMeetingToMeko(meeting) {
    if (!mekoEnabled()) return { synced: false, reason: "LOCAL MODE: no MEKO_API_KEY set" };
    try {
      const { steps } = await mekoSyncMeeting({ meeting, packText: meetingPack(meeting) });
      return { synced: true, datapackId: DATAPACK_ID, steps };
    } catch {
      return { synced: false, reason: "Meko sync failed; meeting saved locally. Check the key and connection, then decide again to retry." };
    }
  }
  const presentMeeting = (m) => {
    const resultSummary = summarizeMeeting(m);
    return { ...m, verdict: resultSummary.verdict, resultSummary, pack: meetingPack(m) };
  };

  const SECURITY_HEADERS = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
    // Inline script/style are the app itself; everything else is same-origin.
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  };
  function send(res, code, body, type = "application/json") {
    res.writeHead(code, { "Content-Type": type + "; charset=utf-8", ...SECURITY_HEADERS });
    res.end(type === "application/json" ? JSON.stringify(body) : body);
  }

  class HttpError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }

  async function readBody(req) {
    const type = String(req.headers["content-type"] || "");
    if (!type.startsWith("application/json")) throw new HttpError(415, "Expected a JSON request body.");
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) throw new HttpError(413, "Request body too large.");
      chunks.push(c);
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    if (!raw) return {};
    let parsed;
    try { parsed = JSON.parse(raw); } catch { throw new HttpError(400, "Request body is not valid JSON."); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new HttpError(400, "Request body must be a JSON object.");
    }
    return parsed;
  }

  const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
  function taskInput(body) {
    const text = str(body.text, MAX_TEXT);
    if (!text.trim()) throw new HttpError(400, "Paste the task or request text first.");
    return {
      text,
      title: str(body.title, 200) || undefined,
      goal: str(body.goal, 500) || undefined,
      agent: normalizeAgent(body.agent),
    };
  }

  // DNS-rebinding / CSRF guard for a localhost tool: only our own Host, and
  // cross-site POSTs are refused even though there are no cookies to steal.
  function guard(req) {
    const host = String(req.headers.host || "");
    if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host) && !process.env.HOST) {
      throw new HttpError(403, "Forbidden host.");
    }
    const origin = req.headers.origin;
    if (origin) {
      try {
        const o = new URL(origin);
        if (!["127.0.0.1", "localhost", "::1"].includes(o.hostname) && !process.env.HOST) {
          throw new HttpError(403, "Cross-site requests are not allowed.");
        }
      } catch (e) {
        if (e instanceof HttpError) throw e;
        throw new HttpError(403, "Bad origin.");
      }
    }
  }

  return createServer(async (req, res) => {
    try {
      guard(req);
      const url = new URL(req.url, "http://localhost");
      const path = url.pathname;
      const method = req.method || "GET";

      if (path === "/" || path === "/index.html") {
        if (method !== "GET") return send(res, 405, { error: "Method not allowed." });
        // The only static file. No directory serving, so no path traversal.
        return send(res, 200, readFileSync(join(root, "public", "index.html"), "utf8"), "text/html");
      }
      if (path === "/api/state") {
        if (method !== "GET") return send(res, 405, { error: "Method not allowed." });
        let workspaces = KNOWN_WORKSPACES, workspaceSource = "verified-owner";
        if (mekoEnabled()) {
          try { workspaces = await mekoWorkspaces(); workspaceSource = "meko-live"; }
          catch { workspaceSource = "verified-owner (live list failed)"; }
        }
        return send(res, 200, {
          mode: mode(), demoMode: demoMode(), datapackId: DATAPACK_ID, agents: AGENTS,
          workspaces, workspaceSource, workspaceCount: workspaces.length,
          handoffs: store.listHandoffs().map(present),
          fingerprints: store.listFingerprints(),
          stats: boardroomStats(store.listHandoffs(), store.listFingerprints()),
          watcher: getWatcher(), bots: getBots(),
          tokenBudgets: presentTokenBudgets(),
          mekoQuota: MEKO_FREE_QUOTA,
          connections: presentConnections(),
          teamRoles: TEAM_ROLES, vacationRoles: VACATION_ROLES, roleOptions: ROLE_OPTIONS,
          taskRolePresets: TASK_ROLE_PRESETS,
          taskSignals: TASK_SIGNALS.map(([category, re]) => ({ category, source: re.source })),
          meetings: store.listMeetings().map(presentMeeting),
        });
      }
      if (path === "/api/watcher") {
        if (method !== "POST") return send(res, 405, { error: "Method not allowed." });
        const body = await readBody(req);
        const proposed = getBots();
        if (!proposed.length)
          throw new HttpError(400, "No bot is proposed yet. Give the team a task and approve a plan first; bots are proposed from that context.");
        const cur = getWatcher();
        let bots = { ...cur.bots };
        if (body.bot && typeof body.bot === "object" && proposed.some((b) => b.id === body.bot.id)) {
          bots[body.bot.id] = Boolean(body.bot.enabled);
        }
        if (body.bots && typeof body.bots === "object") {
          for (const b of proposed) if (typeof body.bots[b.id] === "boolean") bots[b.id] = body.bots[b.id];
        }
        if (body.enabled !== undefined) { // legacy master switch: proposed bot
          for (const b of proposed) bots[b.id] = Boolean(body.enabled);
        }
        // Schedule writes are strict: an unknown preset or an invalid
        // custom schedule is refused (400), never silently swapped.
        let interval = cur.interval, customSchedule = cur.customSchedule;
        if (body.interval !== undefined) {
          interval = String(body.interval).slice(0, 10);
          if (!Object.hasOwn(WATCHER_INTERVALS, interval))
            throw new HttpError(400, "Schedule must be 15m, 1h, daily, manual, or custom.");
        }
        if (body.customSchedule !== undefined) {
          try { customSchedule = validateCustomSchedule(body.customSchedule); }
          catch (e) { throw new HttpError(400, e.message); }
          interval = "custom";
        } else if (interval === "custom" && body.interval !== undefined) {
          customSchedule = validateCustomSchedule(cur.customSchedule);
        }
        const w = normalizeWatcher({ ...cur, bots, interval, customSchedule });
        w.nextScanAt = nextScanFrom(w);
        store.saveSettings({ watcher: w });
        const watcher = body.scanNow ? runScan() : w;
        return send(res, 200, { mode: mode(), watcher, bots: getBots() });
      }
      if (path === "/api/connections") {
        if (method !== "POST") return send(res, 405, { error: "Method not allowed." });
        const body = await readBody(req);
        const agent = normalizeAgent(body.agent);
        const current = normalizeAgentEnabled(store.getSettings().agentEnabled);
        if (!Object.hasOwn(current, agent) || typeof body.enabled !== "boolean")
          throw new HttpError(400, "Choose an agent and an on/off value.");
        const agentEnabled = { ...current, [agent]: body.enabled };
        store.saveSettings({ agentEnabled });
        return send(res, 200, { mode: mode(), demoMode: demoMode(),
          connections: presentConnections(), tokenBudgets: presentTokenBudgets() });
      }
      if (path === "/api/budgets") {
        if (method !== "POST") return send(res, 405, { error: "Method not allowed." });
        const body = await readBody(req);
        const budgets = normalizeBudgets({ ...store.getSettings().budgets,
          ...(body.agent ? { [normalizeAgent(body.agent)]: Number(body.budget) } : {}) });
        store.saveSettings({ budgets });
        return send(res, 200, { mode: mode(), demoMode: demoMode(),
          tokenBudgets: presentTokenBudgets() });
      }
      if (path === "/api/ask") {
        if (method !== "POST") return send(res, 405, { error: "Method not allowed." });
        const body = await readBody(req);
        const query = str(body.query, 300);
        const found = searchMemory(query, store.listHandoffs(), store.listFingerprints(), store.listMeetings());
        let recallHits = [];
        if (query && mekoEnabled()) {
          try { recallHits = await mekoRecallHits(query); }
          catch { recallHits = []; } // recall is best-effort; local memory stands
        }
        return send(res, 200, { mode: mode(), ...found, recallHits });
      }
      if (path === "/api/analyze") {
        if (method !== "POST") return send(res, 405, { error: "Method not allowed." });
        const { text, title } = taskInput(await readBody(req));
        const analysis = analyzePlain(text, { title });
        const matches = matchFingerprints(analysis, text, store.listFingerprints());
        let recallHits = [];
        if (mekoEnabled()) {
          try { recallHits = await mekoRecallHits(title || text.slice(0, 120)); }
          catch { recallHits = []; } // recall is best-effort; analysis stands
        }
        return send(res, 200, { mode: mode(), analysis, matches, recallHits });
      }
      if (path === "/api/handoffs") {
        if (method !== "POST") return send(res, 405, { error: "Method not allowed." });
        const { text, title, goal, agent } = taskInput(await readBody(req));
        const analysis = analyzePlain(text, { title });
        const matches = matchFingerprints(analysis, text, store.listFingerprints());
        const handoff = makeHandoff({ title, goal, agent, text, analysis, matches });
        const existing = store.findByContentHash(handoff.contentHash);
        if (existing) {
          // Same source text saved twice (double click, second agent):
          // return the original instead of inflating memory sightings.
          return send(res, 200, {
            mode: mode(), duplicate: true, handoff: present(existing), matches,
            sync: { synced: false, reason: "Already saved as " + existing.id + "; no duplicate created." },
          });
        }
        store.addHandoff(handoff);
        const added = store.mergeFingerprints(fingerprintsFrom(analysis, text, handoff.id));
        const sync = await syncToMeko(handoff);
        return send(res, 201, {
          mode: mode(), handoff: present(handoff),
          matches, newFingerprints: added, sync,
        });
      }
      const versionMatch = path.match(/^\/api\/handoffs\/([^/]+)\/versions$/);
      if (versionMatch) {
        if (method !== "POST") return send(res, 405, { error: "Method not allowed." });
        const handoff = store.getHandoff(decodeURIComponent(versionMatch[1]));
        if (!handoff) return send(res, 404, { error: "Handoff not found." });
        const body = await readBody(req);
        addVersion(handoff, {
          agent: normalizeAgent(body.agent),
          goal: body.goal, checklist: body.checklist,
          blockers: body.blockers, nextSteps: body.nextSteps, note: body.note,
        });
        store.updateHandoff();
        const sync = await syncToMeko(handoff);
        return send(res, 201, { mode: mode(), handoff: present(handoff), sync });
      }
      const importMatch = path.match(/^\/api\/handoffs\/([^/]+)\/import$/);
      if (importMatch) {
        if (method !== "POST") return send(res, 405, { error: "Method not allowed." });
        const handoff = store.getHandoff(decodeURIComponent(importMatch[1]));
        if (!handoff) return send(res, 404, { error: "Handoff not found." });
        const body = await readBody(req);
        const parsed = parsePastePack(str(body.pack, MAX_TEXT));
        if (!parsed) throw new HttpError(400, "That does not look like a ContextBoardroom paste pack.");
        addVersion(handoff, {
          agent: normalizeAgent(body.agent),
          goal: parsed.goal, checklist: parsed.checklist,
          blockers: parsed.blockers, nextSteps: parsed.nextSteps,
          note: str(body.note, 500) || "Imported an edited paste pack back from a chat agent.",
        });
        store.updateHandoff();
        const sync = await syncToMeko(handoff);
        return send(res, 201, { mode: mode(), handoff: present(handoff), sync });
      }
      const pasteMatch = path.match(/^\/api\/handoffs\/([^/]+)\/paste$/);
      if (pasteMatch) {
        if (method !== "GET") return send(res, 405, { error: "Method not allowed." });
        const handoff = store.getHandoff(decodeURIComponent(pasteMatch[1]));
        if (!handoff) return send(res, 404, { error: "Handoff not found." });
        return send(res, 200, pastePack(handoff), "text/markdown");
      }
      if (path === "/api/meetings") {
        if (method !== "POST") return send(res, 405, { error: "Method not allowed." });
        const body = await readBody(req);
        const brief = str(body.brief, MAX_TEXT);
        if (!brief.trim()) throw new HttpError(400, "Give a task brief first.");
        const title = str(body.title, 200).trim() || titleFromBrief(brief, body.mode === "solo" ? "Solo task" : "Team task");
        let attachments;
        try { attachments = normalizeAttachments(body.attachments); }
        catch (e) { throw new HttpError(400, e.message); }
        // Text/data attachments join the task context the team analyzes.
        const contextText = [brief, attachmentContext(attachments)]
          .filter(Boolean).join("\n\n");
        const analysis = analyzePlain(contextText, { title });
        const matches = matchFingerprints(analysis, contextText, store.listFingerprints());
        let meeting;
        try {
          meeting = makeMeeting({ title, brief, analysis, matches,
            connections: presentConnections(), demoMode: demoMode(),
            assignments: body.assignments, attachments,
            autoAssign: body.autoAssign !== false,
            mode: body.mode, soloAgent: body.soloAgent });
        } catch (e) { throw new HttpError(400, e.message); }
        store.addMeeting(meeting);
        store.mergeFingerprints(fingerprintsFrom(analysis, contextText, meeting.id));
        const sync = await syncMeetingToMeko(meeting);
        return send(res, 201, { mode: mode(), demoMode: demoMode(),
          meeting: presentMeeting(meeting), matches, sync });
      }
      const decideMatch = path.match(/^\/api\/meetings\/([^/]+)\/decide$/);
      if (decideMatch) {
        if (method !== "POST") return send(res, 405, { error: "Method not allowed." });
        const meeting = store.getMeeting(decodeURIComponent(decideMatch[1]));
        if (!meeting) return send(res, 404, { error: "Meeting not found." });
        const body = await readBody(req);
        if (!["approve", "revise"].includes(body.decision))
          throw new HttpError(400, "Decision must be approve or revise.");
        decideMeeting(meeting, { decision: body.decision, note: str(body.note, 500) });
        store.updateMeeting();
        const sync = await syncMeetingToMeko(meeting);
        return send(res, 200, { mode: mode(), meeting: presentMeeting(meeting), sync });
      }
      const notesMatch = path.match(/^\/api\/meetings\/([^/]+)\/notes$/);
      if (notesMatch) {
        if (method !== "POST") return send(res, 405, { error: "Method not allowed." });
        const meeting = store.getMeeting(decodeURIComponent(notesMatch[1]));
        if (!meeting) return send(res, 404, { error: "Meeting not found." });
        const body = await readBody(req);
        try {
          addMeetingNote(meeting, { note: str(body.note, 1000),
            attachments: body.attachments });
        } catch (e) { throw new HttpError(400, e.message); }
        store.updateMeeting();
        const sync = await syncMeetingToMeko(meeting);
        return send(res, 200, { mode: mode(), meeting: presentMeeting(meeting), sync });
      }
      if (path === "/api/seed") {
        if (method !== "POST") return send(res, 405, { error: "Method not allowed." });
        await readBody(req);
        // Synthetic demo data only. Idempotent-ish: skips titles already present.
        const trap = readFileSync(join(root, "fixtures", "trap.txt"), "utf8");
        const clean = readFileSync(join(root, "fixtures", "safe.txt"), "utf8");
        const clone = trap.replaceAll("Northbridge Supplies", "BluePeak Office Supply")
          .replaceAll("INV-2041", "INV-7780");
        const have = new Set(store.listHandoffs().map((h) => h.title));
        const made = [];
        const seedOne = (title, text, agent, goal) => {
          if (have.has(title)) return;
          const analysis = analyzePlain(text, { title });
          const matches = matchFingerprints(analysis, text, store.listFingerprints());
          const h = makeHandoff({ title, agent, text, analysis, matches, goal });
          store.addHandoff(h);
          store.mergeFingerprints(fingerprintsFrom(analysis, text, h.id));
          made.push(h.id);
          return h;
        };
        // Simple demo scenario first: one vacation task, one clear job
        // per agent, honest demo estimates instead of live prices.
        seedOne("Vacation plan brief — 25 Dec 2026 to 5 Jan 2027 (synthetic demo)", [
          "Plan a vacation from 25 Dec 2026 to 5 Jan 2027 with a $10,000 budget.",
          "One agent lists the places, one collects source links, one builds the itinerary,",
          "one breaks down the budget, one checks risks and weather, one reviews the final plan.",
          "Demo estimates only: verify live prices at the sources before booking anything.",
        ].join("\n"), "Claude",
          "Bring back one vacation plan to approve: places, links to verify, itinerary, budget breakdown, risks, and final review.");
        // Universal work domains, same relay: a fake vendor invoice trap and
        // its renamed clone, then coding, research, and support work.
        seedOne("Northbridge Supplies invoice INV-2041 (vendor request)", trap, "DeepSeek",
          "Decide whether this vendor payment request is safe to act on, with quoted proof.");
        seedOne("BluePeak Office Supply invoice INV-7780 (vendor request)", clone, "Claude",
          "Check whether this renamed vendor request matches a known trap pattern.");
        const coding = seedOne("Make mobile checkout faster (coding task)", clean, "ChatGPT",
          "Fix the payment retry so it cannot create duplicate pending holds, tests included.");
        if (coding) {
          const cl = coding.versions[0].checklist.map((c, i) => ({ ...c, done: i < 2 }));
          addVersion(coding, { agent: "Gemini", checklist: cl,
            note: "Picked up from ChatGPT: profiling and one-tap payment done, tests next. No re-reading the whole repo history." });
          store.updateHandoff();
        }
        seedOne("Compare three storage vendors (research request)", [
          "Compare three storage vendors for the archive project.",
          "Read the pricing page of each vendor and note the limits.",
          "Complete the comparison table with cost per terabyte.",
          "Watch the vendor demo video and note the retention rules.",
          "Post the recommendation summary for the team.",
        ].join("\n"), "ChatGPT", "Recommend one storage vendor with costed evidence.");
        seedOne("Refund ticket #4821 (support ticket)", [
          "Customer asks for a refund on ticket 4821, order delivered late.",
          "Read the order timeline and note the delivery date.",
          "Complete the refund eligibility check against the policy.",
          "Post the reply draft for the support lead to approve.",
        ].join("\n"), "Gemini", "Resolve ticket 4821 fairly and leave a reply the lead can approve.");
        seedOne("New supplier onboarding request (operations request)", [
          "New supplier onboarding request for office equipment.",
          "Read the supplier proposal and note the delivery terms.",
          "Complete the onboarding form with the company details.",
          "Do not tell the finance team until the first order is placed.",
          "Visit the supplier warehouse and check the stock list.",
          "Post the onboarding summary for the operations lead.",
        ].join("\n"), "ChatGPT", "Onboard the supplier only after the clean checks are done.");
        // Demo memory only — never seed a team result. A result exists
        // only after the user assigns the exact roles they chose.
        return send(res, 201, { mode: mode(), seeded: made });
      }
      if (path.startsWith("/api/")) return send(res, 404, { error: "Unknown API route." });
      return send(res, 404, "Not found", "text/plain");
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.code, { error: err.message });
      // Never leak stack traces or filesystem paths to the client.
      console.error("ContextBoardroom error:", err?.message || err);
      return send(res, 500, { error: "Something went wrong. Check the server console." });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const store = new LocalStore(process.env.CONTEXTBOARDROOM_DATA || process.env.CONTEXTBATON_DATA || join(root, "data", "store.json"));
  const PORT = Number(process.env.PORT || 4173);
  const HOST = process.env.HOST || "127.0.0.1";
  if (HOST !== "127.0.0.1" && HOST !== "localhost") {
    console.warn(`WARNING: HOST=${HOST} exposes ContextBoardroom beyond this machine. ` +
      "It has no accounts or authentication; anyone who can reach it can read and edit handoffs.");
  }
  createApp(store).listen(PORT, HOST, () => {
    console.log(`ContextBoardroom running at http://${HOST}:${PORT} (${mekoEnabled() ? "MEKO MODE" : "LOCAL MODE"}${demoModeEnabled() ? ", DEMO MODE sample connections" : ""})`);
  });
}
