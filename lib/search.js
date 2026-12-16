// Agent-first memory search: people ask an agent a direct question about a
// project or problem; they do not paste a wall of text. This ranks handoffs
// and trap fingerprints against a short question and drafts a plain answer
// from what shared memory actually holds. Deterministic, no LLM, no guessing:
// every sentence in the answer comes from a stored handoff or fingerprint.
import { phraseTokens } from "./core.js";

const FIELD_WEIGHTS = [
  ["title", 6], ["goal", 4], ["checklist", 3], ["evidence", 3],
  ["blockers", 2], ["nextSteps", 2], ["trace", 1], ["source", 1],
];

function handoffFields(h) {
  const p = h.versions[h.versions.length - 1];
  return {
    title: h.title,
    goal: p.goal,
    checklist: p.checklist.map((c) => c.text).join(" "),
    evidence: p.evidence.map((e) => `${e.label} ${e.quote}`).join(" "),
    blockers: p.blockers.join(" "),
    nextSteps: p.nextSteps.join(" "),
    trace: p.trace.map((t) => `${t.agent} ${t.action} ${t.detail}`).join(" "),
    source: h.sourceText || "",
  };
}

export function summarizeHandoff(h) {
  const p = h.versions[h.versions.length - 1];
  const done = p.checklist.filter((c) => c.done).length;
  const open = p.checklist.length - done;
  const bits = [`${p.verdict} · v${p.version} by ${p.authorAgent}`];
  if (p.checklist.length) bits.push(`${done}/${p.checklist.length} tasks done`);
  if (open > 0) bits.push(`${open} still open`);
  if (p.blockers.length) bits.push(`${p.blockers.length} blocker(s) recorded`);
  return bits.join(" · ");
}

// Rank handoffs for a question. Empty question = most recently updated first,
// so the home screen opens on live work, not a blank form.
const QUESTION_WORDS = new Set(
  "what which who whom when where why how did does do is are was were the last latest learn learned know about tell show find give me please any".split(" "));
function meetingFields(m) {
  const summary = m.resultSummary || {};
  return {
    title: m.title || "", brief: m.brief || "",
    headline: summary.headline || "", subline: summary.subline || "",
    combined: m.combined || "",
    lanes: (m.lanes || []).map((l) => `${l.agent} ${l.role} ${l.contribution}`).join(" "),
    decision: m.decision ? `${m.decision.decision} ${m.decision.note || ""}` : "",
    trace: (m.trace || []).map((t) => `${t.agent} ${t.action} ${t.detail}`).join(" "),
  };
}
export function summarizeMeetingMemory(m) {
  const summary = m.resultSummary || {};
  const agents = (m.lanes || []).filter((l) => l.role !== "Off").map((l) => l.agent);
  return [m.status, summary.headline, agents.length ? `team: ${agents.join(", ")}` : ""]
    .filter(Boolean).join(" · ");
}
export function searchMemory(query, handoffs, fingerprints, meetings = []) {
  const tokens = phraseTokens(query).filter((t) => !QUESTION_WORDS.has(t));
  const scored = handoffs.map((h) => {
    const fields = handoffFields(h);
    let score = 0;
    const matched = new Set();
    for (const [name, weight] of FIELD_WEIGHTS) {
      const fieldTokens = new Set(phraseTokens(fields[name]));
      for (const t of tokens) {
        if (fieldTokens.has(t)) { score += weight; matched.add(t); }
      }
    }
    // Verdict and agent names are searchable words too ("avoid", "claude").
    const p = h.versions[h.versions.length - 1];
    const meta = new Set(phraseTokens(
      `${p.verdict} ${h.versions.map((v) => v.authorAgent).join(" ")}`));
    for (const t of tokens) if (meta.has(t)) { score += 3; matched.add(t); }
    return { handoff: h, score, matched: [...matched] };
  });
  const ranked = (tokens.length
    ? scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score)
    : scored.sort((a, b) =>
        b.handoff.versions.at(-1).createdAt.localeCompare(a.handoff.versions.at(-1).createdAt))
  ).map((s) => ({ id: s.handoff.id, score: s.score, matched: s.matched,
    summary: summarizeHandoff(s.handoff) }));

  const trapHits = fingerprints
    .map((f) => {
      const ft = new Set(phraseTokens(`${f.label} ${f.evidence} ${f.domains.join(" ")}`));
      const hits = tokens.filter((t) => ft.has(t)).length;
      return { fingerprint: f, hits };
    })
    .filter((x) => tokens.length === 0 || x.hits > 0)
    .sort((a, b) => b.hits - a.hits || b.fingerprint.seenCount - a.fingerprint.seenCount)
    .map((x) => x.fingerprint);

  const approved = (meetings || []).filter((m) => m.status === "approved");
  const meetingRanked = approved.map((m) => {
    const fields = meetingFields(m); let score = 0; const matched = new Set();
    for (const [name, weight] of [["title",6],["headline",6],["brief",4],["subline",4],["combined",3],["lanes",2],["decision",3],["trace",1]]) {
      const fieldTokens = new Set(phraseTokens(fields[name]));
      for (const t of tokens) if (fieldTokens.has(t)) { score += weight; matched.add(t); }
    }
    if (tokens.some((t) => ["approved","approval","plan","vacation","japan","itinerary","budget"].includes(t))) score += 4;
    return { id: m.id, score, matched: [...matched], summary: summarizeMeetingMemory(m) };
  }).filter((x) => !tokens.length || x.score > 0)
    .sort((a,b) => b.score - a.score);
  return { query: String(query || ""), tokens, results: ranked, trapHits,
    meetingResults: meetingRanked,
    answer: draftAnswer(query, ranked, handoffs, trapHits, meetingRanked, approved) };
}

// A short, honest answer built only from stored records. If memory holds
// nothing relevant, it says so instead of inventing an answer.
export function draftAnswer(query, ranked, handoffs, trapHits, meetingRanked = [], meetings = []) {
  const q = String(query || "").trim();
  if (!q) {
    if (!handoffs.length && !meetings.length) return "Shared memory is empty. Import a task to start the first team task.";
    if (meetings.length) {
      const latestMeeting = meetings[0];
      const headline = latestMeeting.resultSummary?.headline || latestMeeting.title;
      return `Shared memory holds ${meetings.length} approved plan${meetings.length === 1 ? "" : "s"} and ${handoffs.length} work item${handoffs.length === 1 ? "" : "s"}. Latest approved: "${headline}". Ask about the approved plan, or copy its handoff pack for another agent.`;
    }
    const latest = [...handoffs].sort((a, b) =>
      b.versions.at(-1).createdAt.localeCompare(a.versions.at(-1).createdAt))[0];
    return `Shared memory holds ${handoffs.length} work item${handoffs.length === 1 ? "" : "s"} handed over between agents. Most recent: ` +
      `"${latest.title}" — ${summarizeHandoff(latest)}. Ask about a project, ` +
      `a problem, an agent, or a trap pattern.`;
  }
  if (!ranked.length && !trapHits.length && !meetingRanked.length) {
    return `Nothing in shared memory matches "${q}" yet. No agent has recorded ` +
      `work on it — import the task and the next agent will find it here.`;
  }
  const lines = [];
  if (meetingRanked.length) {
    const topMeeting = meetings.find((m) => m.id === meetingRanked[0].id);
    if (topMeeting) {
      const summary = topMeeting.resultSummary || {};
      lines.push(`Approved plan found: "${summary.headline || topMeeting.title}" — ${summary.subline || topMeeting.brief}`);
      lines.push(`Saved in Memory archive after your approval. Copy its handoff pack and another agent can continue without starting from zero.`);
    }
  }
  if (ranked.length && !meetingRanked.length) {
    const top = handoffs.find((h) => h.id === ranked[0].id);
    const p = top.versions[top.versions.length - 1];
    lines.push(`Best match: "${top.title}" — ${summarizeHandoff(top)}.`);
    lines.push(`Goal: ${p.goal}`);
    const openItems = p.checklist.filter((c) => !c.done).slice(0, 3);
    if (openItems.length) lines.push(`Still open: ${openItems.map((c) => c.text).join("; ")}.`);
    if (p.nextSteps.length) lines.push(`Next: ${p.nextSteps[0]}`);
    if (ranked.length > 1) lines.push(`${ranked.length - 1} more relevant handoff${ranked.length === 2 ? "" : "s"} below.`);
  }
  if (trapHits.length && /\b(trap|deposit|kyc|pay|wallet|scam|avoid|risk)/i.test(q)) {
    const f = trapHits[0];
    lines.push(`Known trap: ${f.label} — "${f.evidence}" (seen ${f.seenCount}×, trace ${f.traceRef || "shared memory"}).`);
  }
  return lines.join(" ");
}
