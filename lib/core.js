// ContextBoardroom core: plain verdicts, trap fingerprints, versioned handoff
// packs, decision traces, paste packs, and an honest token meter.
// New work for ContextCon, built on the QuestProof deterministic engine.
import { createHash, randomUUID } from "node:crypto";
import { analyzeText } from "./analyze.js";

// Agents and tools that can join the team: the model chats and coding
// tools people recognise. Anything else from older data is grouped as
// "Other agent" and never shown in the relay or connect catalog.
export const AGENTS = ["Claude", "ChatGPT", "Gemini", "DeepSeek",
  "Cursor", "Codex", "Other agent"];
export const normalizeAgent = (a) => AGENTS.includes(a) ? a : "Other agent";

const PLAIN = { GO: "CLEAN", CAUTION: "BE CAREFUL", SKIP: "AVOID" };
export const plainVerdict = (v) => PLAIN[v] || v;

export function analyzePlain(text, meta = {}) {
  const r = analyzeText(text, meta);
  const verdict = plainVerdict(r.score.verdict);
  const reason = r.score.reason
    .replaceAll("SKIP", "AVOID").replaceAll("CAUTION", "BE CAREFUL").replaceAll("GO", "CLEAN");
  return {
    ...r,
    verdict,
    reason,
    quests: r.quests.map((q) => ({
      ...q,
      verdict: q.verdict === "do" ? "CLEAN" : q.verdict === "caution" ? "BE CAREFUL" : "AVOID",
    })),
    checklist: r.checklist.map((q) => ({ ...q, verdict: "CLEAN" })),
    skipped: r.skipped.map((q) => ({
      ...q,
      verdict: q.verdict === "caution" ? "BE CAREFUL" : "AVOID",
    })),
  };
}

const STOP = new Set("the a an and or to of for your you our with on in at is are be will this that from by as it its".split(" "));
export function phraseTokens(s) {
  return [...new Set(String(s || "").toLowerCase().replace(/[^a-z0-9.\s-]/g, " ")
    .split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)))];
}
export function domainsOf(text) {
  const found = String(text || "").toLowerCase()
    .match(/\b(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+\.(?:com|io|xyz|app|ai|net|org|gg|finance|site|online|top|click))\b/g) || [];
  return [...new Set(found.map((d) => d.replace(/^https?:\/\//, "").replace(/^www\./, "")))];
}

// A fingerprint is only created from a detected flag WITH quoted evidence.
// "Not detected" findings never enter shared memory.
export function fingerprintsFrom(analysis, sourceText, handoffId) {
  const domains = domainsOf(sourceText);
  return analysis.pageFlags
    .filter((f) => f.status === "detected" && f.evidence)
    .map((f) => ({
      id: "fp_" + createHash("sha256")
        .update(f.id + "|" + phraseTokens(f.evidence).sort().join(" "))
        .digest("hex").slice(0, 12),
      riskId: f.id,
      label: f.label,
      severity: f.severity,
      phrase: f.evidence,
      tokens: phraseTokens(f.evidence),
      domains,
      evidence: f.evidence,
      firstSeenHandoffId: handoffId || null,
      traceRef: handoffId ? `${handoffId}#v1` : null,
      seenCount: 1,
      firstSeenAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
    }));
}

export function matchFingerprints(analysis, sourceText, known) {
  const domains = domainsOf(sourceText);
  const matches = [];
  for (const f of analysis.pageFlags.filter((x) => x.status === "detected" && x.evidence)) {
    const tokens = new Set(phraseTokens(f.evidence));
    for (const k of known) {
      if (k.riskId !== f.id) continue;
      const overlap = k.tokens.filter((t) => tokens.has(t)).length;
      const sharedDomain = k.domains.some((d) => domains.includes(d));
      const ratio = k.tokens.length ? overlap / k.tokens.length : 0;
      if (sharedDomain || ratio >= 0.35) {
        matches.push({
          fingerprintId: k.id, riskId: f.id, label: f.label,
          evidence: f.evidence, knownEvidence: k.evidence,
          traceRef: k.traceRef, firstSeenHandoffId: k.firstSeenHandoffId,
          seenCount: k.seenCount, sharedDomain,
          similarity: sharedDomain ? 1 : Math.round(ratio * 100) / 100,
          matchBasis: sharedDomain ? "same domain + same risk type" : "same risk type + similar wording",
        });
        break;
      }
    }
  }
  return matches;
}

// Rough, disclosed token estimate: word/punctuation tokens. Same counter on
// both sides, so the comparison is fair even if a vendor tokenizer differs.
export function countTokens(text) {
  const m = String(text || "").match(/[A-Za-z0-9]+|[^\sA-Za-z0-9]/g);
  return m ? m.length : 0;
}

export function tokenMeter({ sourceText, historyText, pastePack }) {
  const baseline = countTokens(sourceText) + countTokens(historyText);
  const packTokens = countTokens(pastePack);
  const saved = Math.max(0, baseline - packTokens);
  return {
    baselineTokens: baseline,
    packTokens,
    savedTokens: saved,
    savedPercent: baseline ? Math.round((saved / baseline) * 100) : 0,
    method: "Same disclosed word/punctuation counter on both sides. Baseline = full source text + full version history. Boardroom pack = the compact handoff pack the next agent actually receives.",
  };
}

export function makeHandoff({ title, goal, agent, text, analysis, matches }) {
  const id = "hb_" + randomUUID().slice(0, 8);
  const now = new Date().toISOString();
  const blockers = analysis.pageFlags
    .filter((f) => f.status === "detected" && f.severity === "high")
    .map((f) => `${f.label}: "${f.evidence}"`);
  const pack = {
    version: 1,
    authorAgent: agent || "Claude",
    createdAt: now,
    goal: goal || (analysis.verdict === "CLEAN"
      ? `Finish the remaining work on "${title || "this task"}" and hand it on with proof.`
      : `Decide whether "${title || "this request"}" is safe to act on, and finish only the clean tasks.`),
    verdict: analysis.verdict,
    reason: analysis.reason,
    evidence: analysis.pageFlags.filter((f) => f.evidence)
      .map((f) => ({ label: f.label, severity: f.severity, quote: f.evidence })),
    recognizedTraps: matches || [],
    blockers,
    checklist: analysis.checklist.map((q) => ({
      text: q.name, done: false, platform: q.platform,
      estMinutes: q.estMinutes, reward: q.reward || "not stated",
    })),
    skipped: analysis.skipped.map((q) => ({
      text: q.name, verdict: q.verdict,
      flags: q.flags.map((f) => f.label), evidence: q.evidence,
    })),
    nextSteps: analysis.verdict === "AVOID"
      ? ["Do not pay, send funds, share credentials, or verify identity for this one.", "Keep the trap fingerprint so the next agent recognises this pattern."]
      : ["Work the clean checklist fastest-first.", "Re-check before paying or sharing credentials; 'not detected' is not a guarantee."],
    note: "First pass by " + (agent || "Claude") + ".",
    trace: [
      { at: now, agent: agent || "Claude", action: "analyzed", detail: `Verdict ${analysis.verdict}. ${analysis.reason}` },
      ...((matches || []).map((m) => ({
        at: now, agent: agent || "Claude", action: "recognized known trap",
        detail: `${m.label} matches shared memory (${m.matchBasis}); first seen in ${m.traceRef || "an earlier handoff"}.`,
      }))),
      { at: now, agent: agent || "Claude", action: "handed off", detail: "Handoff pack v1 saved. The next agent can continue from here without re-checking." },
    ],
  };
  return {
    id, title: title || "Untitled work item", createdAt: now, sourceText: text,
    contentHash: createHash("sha256").update(String(text || "").trim().toLowerCase()).digest("hex").slice(0, 16),
    versions: [{ ...pack, traceStart: 0 }],
  };
}

const capStr = (v, n) => String(v ?? "").slice(0, n);
const capList = (v, n, len) => Array.isArray(v) ? v.slice(0, n).map((x) => capStr(x, len)).filter(Boolean) : undefined;
export function sanitizeChecklist(v) {
  if (!Array.isArray(v)) return undefined;
  return v.slice(0, 100).map((c) => ({
    text: capStr(c?.text, 300), done: Boolean(c?.done),
    platform: capStr(c?.platform || "Manual", 60),
    estMinutes: Math.min(10000, Math.max(0, Number(c?.estMinutes) || 0)),
    reward: capStr(c?.reward || "not stated", 80),
  })).filter((c) => c.text);
}
export function addVersion(handoff, { agent, goal, checklist, blockers, nextSteps, note }) {
  agent = capStr(agent || "Other agent", 60);
  goal = goal === undefined ? undefined : capStr(goal, 500);
  checklist = sanitizeChecklist(checklist);
  blockers = capList(blockers, 50, 500);
  nextSteps = capList(nextSteps, 50, 500);
  note = note === undefined ? undefined : capStr(note, 500);
  const prev = handoff.versions[handoff.versions.length - 1];
  const now = new Date().toISOString();
  // Diff by checklist text, not index: agents may add, remove, or reorder.
  const prevDone = new Set(prev.checklist.filter((c) => c.done).map((c) => c.text));
  const nextChecklist = checklist ?? prev.checklist;
  const newlyDone = nextChecklist.filter((c) => c.done && !prevDone.has(c.text)).map((c) => c.text);
  const addedItems = nextChecklist.filter((c) => !prev.checklist.some((x) => x.text === c.text)).length;
  const changes = [];
  if (newlyDone.length) changes.push(`completed ${newlyDone.length}: ${newlyDone.join("; ")}`);
  if (addedItems) changes.push(`added ${addedItems} checklist item(s)`);
  if (goal !== undefined && goal !== prev.goal) changes.push("edited the goal");
  if (blockers !== undefined && blockers.join("|") !== prev.blockers.join("|")) changes.push("edited blockers");
  if (nextSteps !== undefined && nextSteps.join("|") !== prev.nextSteps.join("|")) changes.push("edited next steps");
  const pack = {
    ...structuredClone(prev),
    version: prev.version + 1,
    authorAgent: agent || "Other agent",
    createdAt: now,
    goal: goal ?? prev.goal,
    checklist: nextChecklist,
    blockers: blockers ?? prev.blockers,
    nextSteps: nextSteps ?? prev.nextSteps,
    note: note || `Continued by ${agent || "the next agent"}.`,
    traceStart: prev.trace.length,
    trace: [
      ...prev.trace,
      { at: now, agent: agent || "Other agent", action: "picked up the work",
        detail: `Read handoff v${prev.version} from ${prev.authorAgent}; verdict ${prev.verdict} carried forward, no re-check needed.` },
      { at: now, agent: agent || "Other agent", action: "edited and handed off",
        detail: `${changes.length ? changes.join("; ") + "." : "No checklist changes."} ${note || ""}`.trim() },
    ],
  };
  handoff.versions.push(pack);
  return pack;
}

export function pastePack(handoff) {
  const p = handoff.versions[handoff.versions.length - 1];
  const lines = [
    `# ContextBoardroom handoff — ${handoff.title} (v${p.version}, by ${p.authorAgent})`,
    ``,
    `You are continuing work another agent started. Do not restart from zero.`,
    ``,
    `## Goal`,
    p.goal,
    ``,
    `## Verdict: ${p.verdict}`,
    p.reason,
    ``,
    `## Evidence (quoted)`,
    ...(p.evidence.length ? p.evidence.map((e) => `- ${e.label} (${e.severity}): "${e.quote}"`) : ["- No trap evidence detected in the source text. Not detected is not a guarantee."]),
    ...(p.recognizedTraps && p.recognizedTraps.length
      ? [``, `## Known traps recognised from shared memory`,
         ...p.recognizedTraps.map((m) => `- ${m.label}: matches an earlier finding (${m.traceRef || "shared memory"}). Earlier evidence: "${m.knownEvidence}"`)]
      : []),
    ``,
    `## Blockers`,
    ...(p.blockers.length ? p.blockers.map((b) => `- ${b}`) : ["- None recorded."]),
    ``,
    `## Checklist`,
    ...(p.checklist.length
      ? p.checklist.map((c) => `- [${c.done ? "x" : " "}] ${c.text} (${c.platform}, ~${c.estMinutes} min, reward: ${c.reward})`)
      : ["- (no clean tasks)"]),
    ``,
    `## Next steps`,
    ...p.nextSteps.map((s) => `- ${s}`),
    ``,
    `## Decision trace`,
    ...p.trace.map((t) => `- ${t.at} · ${t.agent} · ${t.action}: ${t.detail}`),
    ``,
    `When you finish or edit anything, hand back an updated version of this pack with your agent name, what changed, and the next steps.`,
  ];
  return lines.join("\n");
}

export function tokenMeterFor(handoff) {
  // Fair baseline: without shared memory, the next agent must re-read the full
  // source text plus every earlier version's full pack to reconstruct where
  // the work stands. With the boardroom pack it reads only the latest compact pack.
  // Each trace entry is counted once per pack that carries it, exactly as a
  // receiving agent would read it; nothing is double-counted beyond that.
  const priorPacks = handoff.versions.slice(0, -1)
    .map((v) => pastePack({ ...handoff, versions: handoff.versions.slice(0, v.version) }))
    .join("\n");
  const m = tokenMeter({
    sourceText: handoff.sourceText, historyText: priorPacks,
    pastePack: pastePack(handoff),
  });
  return { ...m, method: "Same disclosed word/punctuation counter on both sides. " +
    "Baseline = full source text + every earlier version's full pack, what an agent " +
    "without shared memory must re-read. Boardroom pack = only the latest compact pack." };
}

export function boardroomStats(handoffs, fingerprints) {
  const agents = new Set();
  let versions = 0, saved = 0;
  for (const h of handoffs) {
    versions += h.versions.length;
    saved += tokenMeterFor(h).savedTokens;
    for (const v of h.versions) agents.add(normalizeAgent(v.authorAgent));
  }
  const tasksCompleted = handoffs.reduce((a, h) =>
    a + h.versions[h.versions.length - 1].checklist.filter((c) => c.done).length, 0);
  return {
    handoffs: handoffs.length, versions, tasksCompleted,
    trapFingerprints: fingerprints.length,
    trapSightings: fingerprints.reduce((a, f) => a + (f.seenCount || 1), 0),
    agentsInvolved: [...agents], tokensSaved: saved,
  };
}

// Parse a paste pack that a chat agent edited and handed back, so the loop
// closes: copy out -> any chat tool edits -> paste back -> new version.
export function parsePastePack(text) {
  const t = String(text || "");
  if (!/Context(?:Boardroom|Baton) handoff/.test(t)) return null; // legacy packs still import
  const section = (name) => {
    const m = t.match(new RegExp(`## ${name}\\n([\\s\\S]*?)(?=\\n## |$)`));
    return m ? m[1].trim() : "";
  };
  const checklist = section("Checklist").split("\n")
    .map((l) => l.match(/^- \[(x| )\] (.+?)(?: \(([^,]+), ~?(\d+) min, reward: (.+)\))?$/))
    .filter(Boolean)
    .map((m) => ({ done: m[1] === "x", text: m[2].trim(),
      platform: m[3] || "Manual", estMinutes: Number(m[4]) || 5, reward: m[5] || "not stated" }));
  const list = (name) => section(name).split("\n")
    .map((l) => l.replace(/^- /, "").trim())
    .filter((l) => l && !/^None recorded\.?$/.test(l) && !/^\(no clean tasks\)$/.test(l));
  const by = t.match(/\(v\d+, by ([^)]+)\)/);
  return {
    goal: section("Goal") || undefined,
    checklist: checklist.length ? checklist : undefined,
    blockers: list("Blockers"),
    nextSteps: list("Next steps"),
    editedBy: by ? by[1].trim() : undefined,
  };
}
