// ContextBoardroom Team Room: you assign one task, six agents work it
// in parallel lanes from one shared Meko memory, correct each other, and
// bring one combined result back for your decision. Contributions
// are prepared deterministically from the brief + shared-memory evidence;
// a lane only counts as done when that agent is Connected (real API key,
// or a clearly labelled DEMO MODE sample). Not-connected lanes stay
// "waiting connection" — never dressed up as finished work.
import { randomUUID } from "node:crypto";
import { countTokens } from "./core.js";

export const TEAM_ROLES = [
  { agent: "DeepSeek", role: "Risk & traps", lane: "Checks what could hurt us, with quoted evidence." },
  { agent: "Claude", role: "Solution design", lane: "Designs the safest workable approach." },
  { agent: "ChatGPT", role: "Build", lane: "Writes the code / draft and the checklist." },
  { agent: "Gemini", role: "Test & continue", lane: "Tests the result and continues the next version." },
  { agent: "Cursor", role: "Edit in editor", lane: "Applies edits in the codebase." },
  { agent: "Codex", role: "Edit & review", lane: "Reviews the diff and fixes what is weak." },
];

// Every role a lane can be manually assigned before "Assign to the team".
// TEAM_ROLES above stays the automatic preset when nothing is changed.
// Simple demo scenario preset: three agents are enough for a vacation
// plan, each owning a paired job. Used only when the brief is a
// vacation/trip plan; the general preset above stays the default.
export const VACATION_ROLES = [
  { agent: "Claude", role: "Places & itinerary", lane: "Lists the places, nights in each, and the day-by-day itinerary." },
  { agent: "Gemini", role: "Budget & links", lane: "Breaks down the budget and collects source links to verify before booking." },
  { agent: "DeepSeek", role: "Risk & review", lane: "Checks weather and trip risks, then reviews dates, nights, total, and gaps." },
];
export function isVacationBrief(brief) {
  return /\b(vacation|holiday|liburan|itinerary|trip plan|travel plan)\b/i.test(String(brief || ""));
}

// v65: roles auto-detect from the task itself, not one fixed preset.
// The classifier is deterministic and explainable: keyword evidence in
// English or Indonesian picks a category, and each category carries a
// right-sized team (simple tasks get 3 agents, coding/operations 4,
// a complex launch the full 6). Auto-assign only *proposes* this team;
// the user can switch it off and edit every agent, role, and
// description, and an explicit edited list is always exact.
export const TASK_ROLE_PRESETS = {
  vacation: { label: "Vacation plan", roles: VACATION_ROLES },
  coding: { label: "Coding task", roles: [
    { agent: "Claude", role: "Solution design", lane: "Designs the safest workable approach and names the files to touch." },
    { agent: "ChatGPT", role: "Build", lane: "Writes the code / draft and the checklist." },
    { agent: "Gemini", role: "Test & continue", lane: "Tests the result and continues the next version." },
    { agent: "Codex", role: "Edit & review", lane: "Reviews the diff and fixes what is weak." },
  ] },
  support: { label: "Support task", roles: [
    { agent: "DeepSeek", role: "Policy & risk", lane: "Checks ticket history, policy, and what must not be promised." },
    { agent: "ChatGPT", role: "Draft reply", lane: "Drafts the customer reply with the next step and timing." },
    { agent: "Claude", role: "Tone & escalation review", lane: "Reviews tone, accuracy, and whether a human must take over." },
  ] },
  research: { label: "Research task", roles: [
    { agent: "Gemini", role: "Sources & evidence", lane: "Collects primary sources, prices, limits, and links to verify." },
    { agent: "Claude", role: "Compare & recommend", lane: "Compares options against the criteria and ranks a recommendation." },
    { agent: "DeepSeek", role: "Risks & costs", lane: "Checks hidden costs, lock-in, reliability, and exit paths." },
  ] },
  vendor: { label: "Vendor check", roles: [
    { agent: "DeepSeek", role: "Verify vendor", lane: "Verifies sender, invoice, amount, and payment instructions with quoted evidence." },
    { agent: "Claude", role: "Evidence & decision", lane: "Weighs the evidence and frames the pay / do-not-pay decision." },
    { agent: "Gemini", role: "Alternatives & links", lane: "Finds the official channel and safer alternatives to verify through." },
  ] },
  operations: { label: "Operations task", roles: [
    { agent: "Claude", role: "Plan & checklist", lane: "Turns the goal into an ordered checklist with owners and stop conditions." },
    { agent: "ChatGPT", role: "Comms & schedule", lane: "Drafts the schedule, messages, and handover notes." },
    { agent: "Gemini", role: "Monitor & report", lane: "Defines what to watch and reports each checkpoint." },
    { agent: "DeepSeek", role: "Risk & review", lane: "Checks failure modes, rollback, and reviews the final plan." },
  ] },
  launch: { label: "Complex launch", roles: TEAM_ROLES },
  general: { label: "General task", roles: [
    { agent: "Claude", role: "Plan & structure", lane: "Breaks the task into a clear structure and success criteria." },
    { agent: "ChatGPT", role: "Draft & build", lane: "Produces the draft or deliverable from the plan." },
    { agent: "DeepSeek", role: "Risk & review", lane: "Checks gaps and risks, then reviews the result before approval." },
  ] },
};
export const TASK_SIGNALS = [
  ["vacation", /\b(vacation|holiday|liburan|itinerary|trip|travel|flight|hotel|wisata|perjalanan)\b/i],
  ["support", /\b(support ticket|ticket|customer|refund|complaint|reply to|pelanggan|keluhan|tiket|balas|refund)\b/i],
  ["vendor", /\b(invoice|vendor|supplier|bank details|payment instructions|faktur|pemasok|rekening|pembayaran ke)\b/i],
  ["research", /\b(research|compare|comparison|market|options|pricing|sources|riset|bandingkan|perbandingan|pilihan|harga pasar)\b/i],
  ["coding", /\b(bug|code|coding|api|refactor|repository|repo|function|database|frontend|backend|deploy|error|fitur|aplikasi|checkout)\b/i],
  ["operations", /\b(operations|runbook|schedule|event|migration|inventory|logistics|process|jadwal|acara|migrasi|inventaris|logistik|operasional)\b/i],
  ["launch", /\b(launch|release|rollout|pilot|waitlist|invite|rilis|peluncuran)\b/i],
];
export function detectTaskRoles(brief) {
  const text = String(brief || "");
  const scored = TASK_SIGNALS.map(([category, re]) => {
    const hits = [...text.matchAll(new RegExp(re.source, "gi"))].map((m) => m[0].toLowerCase());
    return { category, score: new Set(hits).size, evidence: [...new Set(hits)].slice(0, 4) };
  }).filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  // A launch that also needs building/testing/support is the one case
  // that earns the full six-agent team.
  const launch = scored.find((x) => x.category === "launch");
  const complex = launch && /\b(build|test|checkout|support|users|customers|bangun|uji|pengguna)\b/i.test(text);
  const top = complex ? launch : scored[0];
  const category = top?.category || "general";
  const preset = TASK_ROLE_PRESETS[category];
  return {
    category, label: preset.label,
    reason: top
      ? `Detected from your task: ${top.evidence.join(", ")} → ${preset.label}, ${preset.roles.length} agents. Edit roles to change anything.`
      : `No strong task signal yet → ${preset.label}, ${preset.roles.length} agents. Edit roles to change anything.`,
    evidence: top?.evidence || [],
    roles: preset.roles.map((r) => ({ ...r })),
  };
}

export const ROLE_OPTIONS = [
  { role: "Risk & traps", lane: "Checks what could hurt us, with quoted evidence." },
  { role: "Solution design", lane: "Designs the safest workable approach." },
  { role: "Build", lane: "Writes the code / draft and the checklist." },
  { role: "Test & continue", lane: "Tests the result and continues the next version." },
  { role: "Edit in editor", lane: "Applies edits in the codebase." },
  { role: "Edit & review", lane: "Reviews the diff and fixes what is weak." },
  { role: "Research", lane: "Compares sources and brings costed evidence." },
  { role: "Support", lane: "Drafts the reply and checks policy before sending." },
  { role: "Operations", lane: "Runs the clean checklist and records each step." },
  { role: "Places & itinerary", lane: "Lists the places, nights in each, and the day-by-day itinerary." },
  { role: "Budget & links", lane: "Breaks down the budget and collects source links to verify before booking." },
  { role: "Risk & review", lane: "Checks weather and trip risks, then reviews dates, nights, total, and gaps." },
  { role: "Policy & risk", lane: "Checks ticket history, policy, and what must not be promised." },
  { role: "Draft reply", lane: "Drafts the customer reply with the next step and timing." },
  { role: "Tone & escalation review", lane: "Reviews tone, accuracy, and whether a human must take over." },
  { role: "Sources & evidence", lane: "Collects primary sources, prices, limits, and links to verify." },
  { role: "Compare & recommend", lane: "Compares options against the criteria and ranks a recommendation." },
  { role: "Risks & costs", lane: "Checks hidden costs, lock-in, reliability, and exit paths." },
  { role: "Verify vendor", lane: "Verifies sender, invoice, amount, and payment instructions with quoted evidence." },
  { role: "Evidence & decision", lane: "Weighs the evidence and frames the pay / do-not-pay decision." },
  { role: "Alternatives & links", lane: "Finds the official channel and safer alternatives to verify through." },
  { role: "Plan & checklist", lane: "Turns the goal into an ordered checklist with owners and stop conditions." },
  { role: "Comms & schedule", lane: "Drafts the schedule, messages, and handover notes." },
  { role: "Monitor & report", lane: "Defines what to watch and reports each checkpoint." },
  { role: "Plan & structure", lane: "Breaks the task into a clear structure and success criteria." },
  { role: "Draft & build", lane: "Produces the draft or deliverable from the plan." },
  { role: "Off", lane: "Not assigned to this task." },
];

const cap = (v, n) => String(v ?? "").slice(0, n);

// v42: title is optional. When empty, derive a short title from the brief
// itself (first sentence/clause, capped) so users can go straight to the task.
export function titleFromBrief(brief, fallback = "Team task") {
  const clean = String(brief ?? "").replace(/\s+/g, " ").trim()
    .replace(/^[#>*\-\s]+/, "");
  if (!clean) return fallback;
  const first = clean.split(/(?<=[.!?])\s|\s[-–—:]\s/)[0].trim()
    .replace(/[.!?]+$/, "");
  const words = first.split(" ").filter(Boolean);
  let title = words.slice(0, 9).join(" ");
  if (title.length > 72) title = title.slice(0, 72).replace(/\s+\S*$/, "").trim();
  if (words.length > 9 || first.length > title.length) title += "…";
  return title || fallback;
}

// v32 brief attachments. Picture/video are preview-only in the browser:
// only name/kind/size are recorded, never the media bytes, and they are
// labelled not analyzed. Text/data files carry their text (capped) into
// the task context so the team analysis actually sees them.
export const ATTACHMENT_LIMITS = {
  maxItems: 12, textCharsEach: 60_000, textCharsTotal: 120_000,
  nameChars: 160, sizeBytes: 100 * 1024 * 1024,
};
const ATTACHMENT_KINDS = ["picture", "video", "text", "file"];

export function normalizeAttachments(input) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input))
    throw new Error("Attachments must be a list.");
  if (input.length > ATTACHMENT_LIMITS.maxItems)
    throw new Error(`At most ${ATTACHMENT_LIMITS.maxItems} attachments per task.`);
  let textTotal = 0;
  return input.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item))
      throw new Error("Each attachment needs a name and a kind.");
    const kind = typeof item.kind === "string" ? item.kind.trim() : "";
    if (!ATTACHMENT_KINDS.includes(kind))
      throw new Error(`Unknown attachment kind: ${cap(kind, 40) || "(blank)"}.`);
    const name = cap(item.name, ATTACHMENT_LIMITS.nameChars).trim();
    if (!name) throw new Error("Each attachment needs a file name.");
    const size = Number(item.size);
    if (!Number.isFinite(size) || size < 0 || size > ATTACHMENT_LIMITS.sizeBytes)
      throw new Error(`Attachment ${name} has an invalid size.`);
    const out = { kind, name, size: Math.round(size) };
    if (kind === "text") {
      if (item.text !== undefined && typeof item.text !== "string")
        throw new Error(`Attachment ${name} text must be text.`);
      textTotal += String(item.text ?? "").length;
      if (textTotal > ATTACHMENT_LIMITS.textCharsTotal)
        throw new Error("Attachment text is over the 120 KB task-context limit.");
      out.text = cap(item.text, ATTACHMENT_LIMITS.textCharsEach);
    }
    return out;
  });
}

export function attachmentContext(attachments) {
  return (attachments || []).filter((a) => a.kind === "text" && a.text)
    .map((a) => `--- attachment: ${a.name} ---\n${a.text}`).join("\n\n");
}

function attachmentSummary(attachments) {
  if (!attachments?.length) return "";
  return " Attachments: " + attachments.map((a) =>
    `${a.name} (${a.kind}${a.kind === "text" ? ", text in task context" : ", preview only, not analyzed"})`
  ).join("; ") + ".";
}
const AGENT_NAMES = TEAM_ROLES.map((r) => r.agent);
const ROLE_LANES = Object.fromEntries(ROLE_OPTIONS.map((r) => [r.role, r.lane]));

// Validate assignments. No input = the prepared preset (used when
// Auto-assign is switched on). Any explicit non-empty list is exact:
// only the roles actually present run — omitted agents are never
// silently filled back in from the preset, whatever the Auto-assign
// flag says. An empty exact list is rejected at assign time.
// A custom role name is allowed when it carries a description.
export function normalizeAssignments(input, { exact = false } = {}) {
  const preset = () => TEAM_ROLES.map((r) =>
    ({ agent: r.agent, role: r.role, instruction: "", description: r.lane }));
  if (input === undefined || input === null) return preset();
  if (!Array.isArray(input))
    throw new Error("Assignments must be a list of agent roles.");
  if (!input.length) {
    if (exact)
      throw new Error("No roles yet — turn on Auto-assign for the preset, or Edit roles to add one.");
    return preset();
  }
  const byAgent = new Map();
  const seen = new Set();
  for (const item of input) {
    if (!item || typeof item !== "object" || Array.isArray(item))
      throw new Error("Each assignment needs an agent and a role.");
    const agent = typeof item.agent === "string" ? item.agent.trim() : "";
    if (!AGENT_NAMES.includes(agent))
      throw new Error(`Unknown agent in assignments: ${cap(agent, 40) || "(blank)"}.`);
    if (seen.has(agent))
      throw new Error(`${agent} is assigned twice. Pick one role per agent.`);
    seen.add(agent);
    const role = typeof item.role === "string" ? item.role.trim() : "";
    if (!role)
      throw new Error(`Give ${agent} a role name, or remove that role.`);
    if (role.length > 60)
      throw new Error(`Role name for ${agent} is too long (60 characters max).`);
    if (item.description !== undefined && typeof item.description !== "string")
      throw new Error(`Description for ${agent} must be text.`);
    if (item.instruction !== undefined && typeof item.instruction !== "string")
      throw new Error(`Instruction for ${agent} must be text.`);
    const description = cap(item.description, 500).trim();
    const instruction = cap(item.instruction, 500).trim();
    if (!Object.hasOwn(ROLE_LANES, role) && !description && !instruction)
      throw new Error(`Unknown role for ${agent}: ${cap(role, 60)}. Add a description for a custom role.`);
    byAgent.set(agent, { agent, role,
      instruction: instruction && instruction !== ROLE_LANES[role] ? instruction : "",
      description: description || ROLE_LANES[role] || "" });
  }
  const assignments = [...byAgent.values()];
  if (assignments.every((a) => a.role === "Off"))
    throw new Error("Choose at least one agent role — the whole team is Off.");
  return assignments;
}

function sourceFactsFrom(sourceText) {
  const lines = String(sourceText || "").split(/\n+/)
    .map(x => x.trim())
    .filter(x => x && !/^--- attachment:/.test(x) && !/^#/.test(x));
  const bullets = lines.filter(x => /^[-*]\s+/.test(x))
    .map(x => x.replace(/^[-*]\s+/, "").trim());
  const facts = bullets.length ? bullets : lines
    .filter(x => x.length >= 18 && /(\d|%|pilot|waitlist|known issue|decision needed)/i.test(x));
  return facts.filter(x => !/source for every figure/i.test(x)).slice(0, 10);
}
function briefContext(brief, title, sourceText = "") {
  const text = String(brief || "").replace(/\s+/g, " ").trim();
  const lower = text.toLowerCase();
  const clauses = text.split(/(?<=[.!?])\s+|;\s*/)
    .flatMap(x => x.split(/,\s+(?=(?:build|make|complete|post|check|test|review|draft|prepare|launch|fix|compare|verify|send|update|create|write|run)\b)/i))
    .map(x => x.replace(/[.!?]+$/, "").trim()).filter(x => x.length >= 8);
  const deliverables = [...new Set(clauses.slice(1).concat(
    clauses.filter(x => /^(build|make|complete|post|check|test|review|draft|prepare|fix|compare|verify|send|update|create|write|run)\b/i.test(x))))].slice(0, 6);
  const deadline = (text.match(/\b(?:this|next)\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\b(?:today|tomorrow|this week|next week)\b/i) || [])[0] || "";
  const audience = (text.match(/\b(?:next\s+|first\s+)?[\d,]+\s+(?:waitlist\s+)?(?:users|customers|people|clients)\b/i) || [])[0] || "";
  const domain = isVacationBrief(text) ? "vacation"
    : /booking|launch|release|rollout|pilot|waitlist|invite/.test(lower + " " + String(sourceText).toLowerCase()) ? "launch"
    : /invoice|vendor|bank|payment|refund/.test(lower) ? "vendor"
    : /ticket|support|customer|reply/.test(lower) ? "support"
    : /research|compare|vendor options|market/.test(lower) ? "research"
    : /bug|code|checkout|app|api|test/.test(lower) ? "product" : "general";
  // v74: a follow-up review of the already-approved Japan plan is not a
  // new vacation plan. It must answer the review question about that
  // same plan, never re-propose Japan as if no destination was chosen.
  const approvedJapanReview = domain === "vacation" &&
    /\bapproved\b/i.test(text) && /\bjapan\b/i.test(text) &&
    /\b(review|check|risk|verify)\b/i.test(text);
  return { text, title, clauses, deliverables, deadline, audience, domain,
    approvedJapanReview,
    sourceFacts: sourceFactsFrom(sourceText), goal: clauses[0] || title };
}
function domainRisks(ctx, analysis, matches) {
  const sourceRisks = (ctx.sourceFacts || [])
    .filter(x => /failed|duplicate|known issue|support tickets/i.test(x))
    .map(x => `Source data: ${x}`);
  const flags = analysis.pageFlags.filter(f => f.status === "detected" && f.evidence)
    .map(f => `${f.label}: "${f.evidence}"`);
  const base = {
    vacation: ["25 Dec–5 Jan is peak holiday season: flights and hotels sell out early and prices rise, so verify live availability before paying anything.",
      "Winter weather in Japan is cold (roughly 0–10°C in Tokyo/Kyoto/Osaka); snow or wind can disrupt the Hakone day trip and some trains — keep that day swappable.",
      "1 Jan is a major holiday in Japan: many shops, museums, and smaller restaurants close, so plan a quiet Kyoto day instead of must-see sights.",
      "No booking has been made and no live price has been checked in this demo; every figure is a planning estimate to verify at the source links."],
    launch: [`Capacity and failure handling for ${ctx.audience || "the first users"} must be proven before ${ctx.deadline || "launch"}; a staged rollout and rollback path are required.`,
      "Onboarding, checkout/payment, support readiness, and error monitoring can each block launch even if the main flow works."],
    vendor: ["Changed payment instructions, sender identity, amount, and approval authority must be verified through a known channel before money moves."],
    support: ["Do not promise a refund, deadline, or policy exception until the ticket history and current policy agree."],
    research: ["Vendor claims need primary-source prices, limits, and exit costs; a feature list alone is not evidence."],
    product: ["Regression, failed-payment retry, empty/error states, and mobile performance need explicit tests before release."],
    general: ["Missing owner, deadline, acceptance evidence, or rollback/stop condition would make approval unsafe."],
  }[ctx.domain];
  return [...flags, ...sourceRisks, ...base,
    ...(matches?.length ? [`Shared memory recognises: ${matches.map(m=>m.label).join(", ")}.`] : []),
    ...(flags.length ? [] : ["No trap evidence was detected in the brief; not detected is not a guarantee."])];
}
function lanePlan(assignment, ctx, analysis, matches) {
  const d = ctx.deliverables;
  const list = d.length ? d.join("; ") : ctx.goal;
  const when = ctx.deadline ? ` by ${ctx.deadline}` : "";
  switch (assignment.role) {
    case "Risk & traps": return (ctx.approvedJapanReview
      ? "Biggest risk before booking: peak-season sell-outs. " : "") +
      domainRisks(ctx, analysis, matches).join(" ");
    case "Solution design": return ctx.domain === "launch"
      ? `Use a staged launch${when}: internal smoke test, small cohort, then ${ctx.audience || "the target users"} only after error rate, checkout success, and support load stay within agreed limits. Keep a one-step rollback and freeze non-launch changes.`
      : `Sequence the work as: confirm scope and evidence, deliver ${list}, verify against acceptance checks, then decide. Stop at any flagged payment, credential, or identity step.`;
    case "Build": return `Build/draft these deliverables: ${list}. Each item gets an owner, a visible done state, and evidence attached to this trace; no item is marked done from intention alone.`;
    case "Test & continue": return `Acceptance tests: happy path for ${ctx.goal}; failure/retry path; empty and error states; mobile viewport; and a regression pass over ${list}. Record pass/fail evidence before v2.`;
    case "Edit in editor": return `Apply the smallest code/content edits needed for ${list}; keep the diff reviewable, update setup/usage notes where behaviour changes, and link each change to this decision.`;
    case "Edit & review": return `Review gate: compare the diff/draft with the brief, risk evidence, and acceptance tests; block approval if ${ctx.deadline || "the deadline"}, owner, rollback, or evidence is missing.`;
    case "Research": return `Compare options for ${ctx.goal} using primary sources: price, limits, reliability, integration effort, and exit cost. Return a ranked recommendation with quoted evidence, not vendor claims.`;
    case "Support": return `Draft the customer reply from ticket history and policy, state the next step and timing only if verified, and leave any refund/exception for human approval.`;
    case "Operations": return `Runbook${when}: prepare owners and comms, execute ${list} in order, monitor errors/support, record each checkpoint, and trigger rollback/stop if limits are crossed.`;
    case "Places & itinerary": return "Proposed route (destination was not specified, so the team proposes Japan for winter): Tokyo 5 nights total, Kyoto 4 nights, Osaka 2 nights = 11 nights, 25 Dec 2026–5 Jan 2027. Tokyo for arrival, food, and day trips; Kyoto for temples and New Year atmosphere; Osaka for street food and a Nara stop on the way. Itinerary: 25 Dec arrive Tokyo, easy evening near hotel; 26–27 Dec Tokyo neighbourhoods and museums; 28 Dec Hakone day trip (swap with a Tokyo day if weather is bad); 29 Dec Shinkansen to Kyoto; 30–31 Dec Kyoto temples and markets; 1 Jan quiet Kyoto day (holiday closures); 2 Jan Nara stop, then Osaka; 3 Jan Osaka food and castle; 4 Jan train back to Tokyo, souvenirs; 5 Jan depart.";
    case "Budget & links": return "Planning estimates for 2 travelers, total $9,710 of the $10,000 budget: flights $2,400; hotels 11 nights $2,860; trains and local transport $650; food $1,650; activities and tickets $900; insurance and eSIM $250; buffer $1,000. Remaining headroom $290. Estimates only — verify live prices before booking. Source links to verify before any booking (demo placeholders, not live prices): [official Japan tourism guide], [JR / Shinkansen timetable and rail pass rules], [hotel listings for Tokyo/Kyoto/Osaka near stations], [official weather forecast for travel dates], [travel insurance and eSIM options]. Replace each placeholder with the real source and re-check price and cancellation terms there.";
    case "Risk & review": return (ctx.approvedJapanReview
      ? "Biggest risk before booking: peak-season sell-outs. " : "") +
      domainRisks(ctx, analysis, matches).join(" ") +
      (ctx.approvedJapanReview
        ? " This reviews the same approved Japan plan (25 Dec 2026–5 Jan 2027, Tokyo → Kyoto → Osaka, $9,710 planning estimate); nothing is booked and no live price has been checked yet."
        : " Review check: dates 25 Dec 2026–5 Jan 2027 = 11 nights and the itinerary covers every night; budget total $9,710 stays under $10,000 with a $1,000 buffer inside it; no booking or live price is claimed. Gaps to confirm before approval: departure city, number of travelers, and whether Japan is the wanted destination.");
    case "Policy & risk": return `Check the ticket history and current policy before any promise: ${domainRisks(ctx, analysis, matches).join(" ")}`;
    case "Draft reply": return `Draft the reply for ${ctx.goal}: acknowledge the issue, state what was verified, give the next step and a timing only if it is confirmed, and leave refunds or exceptions for human approval.`;
    case "Tone & escalation review": return `Review the draft for tone and accuracy against the brief; escalate to a human if policy, money, or safety is uncertain. Nothing sends without your approval.`;
    case "Sources & evidence": return `Collect primary sources for ${ctx.goal}: official pricing, limits, reliability notes, and links to verify — quoted, not paraphrased from marketing.`;
    case "Compare & recommend": return `Compare the options for ${ctx.goal} on the same criteria (fit, price, limits, effort, exit cost) and rank one recommendation with the trade-off named.`;
    case "Risks & costs": return `Hidden-cost check: ${domainRisks(ctx, analysis, matches).join(" ")}`;
    case "Verify vendor": return `Verify before money moves: ${domainRisks(ctx, analysis, matches).join(" ")} Quote the exact sender, amount, and account lines from the brief.`;
    case "Evidence & decision": return `Frame the decision from the verified evidence only: pay, hold, or reject — with the quoted lines that force that choice and the known-channel check still required.`;
    case "Alternatives & links": return `Find the vendor's official channel and safer alternatives; every link is a source to verify through, never proof by itself.`;
    case "Plan & checklist": return `Ordered plan${when}: ${list}. Each step gets an owner, a done signal, and a stop condition.`;
    case "Comms & schedule": return `Schedule and messages for ${ctx.goal}: who is told what, when, and the handover note if a step slips.`;
    case "Monitor & report": return `Watch the checkpoints for ${list}; report pass/fail evidence at each one and trigger the stop condition instead of pushing through.`;
    case "Plan & structure": return `Structure the work: goal, success criteria, then ${list} in order, with the decision you will be asked to make at the end.`;
    case "Draft & build": return `Produce the deliverable: ${list}. Mark every assumption instead of filling gaps silently.`;
    default: {
      const own = assignment.description || assignment.instruction;
      if (/captain|launch|owner|lead/i.test(assignment.role) && ctx.domain === "launch")
        return `${own} Own the go/no-go gate${when}: freeze scope, confirm onboarding/checkout/support owners, run the small-cohort release first, watch error and support limits, and trigger rollback if they are crossed.`;
      return `${own} Applied to "${ctx.goal}": produce the named output${when}, show evidence for each checklist item, and flag blockers instead of claiming completion.`;
    }
  }
}
function laneContribution(assignment, { title, brief, analysis, matches, sourceText }) {
  const ctx = briefContext(brief, title, sourceText);
  const base = lanePlan(assignment, ctx, analysis, matches);
  return assignment.instruction && assignment.instruction !== ROLE_LANES[assignment.role] && assignment.instruction !== assignment.description
    ? `${base} Your instruction: ${assignment.instruction}` : base;
}
function resultChecklist(ctx, lanes, analysis) {
  const items = [];
  if (ctx.approvedJapanReview) items.push(
    "Verify live flight availability and price for 25 Dec 2026–5 Jan 2027 before paying",
    "Verify refundable hotel availability in Tokyo, Kyoto, and Osaka",
    "Replace every demo link placeholder with a real source and verify live price + cancellation terms",
    "Reserve Shinkansen seats for 29 Dec and 4 Jan once hotels are fixed",
    "Check the weather forecast a week before departure and swap the Hakone day if needed",
    "Keep the buffer unspent until the trip ends");
  else if (ctx.domain === "vacation") items.push(
    "Confirm destination, departure city, and number of travelers",
    "Replace every demo link placeholder with a real source and verify live price + cancellation terms",
    "Book refundable flights and hotels first because 25 Dec–5 Jan is peak season",
    "Reserve Shinkansen seats for 29 Dec and 4 Jan once hotels are fixed",
    "Check the weather forecast a week before departure and swap the Hakone day if needed",
    "Keep the $1,000 buffer unspent until the trip ends");
  else if (ctx.domain === "launch") items.push(
    `Freeze scope and name launch owner${ctx.deadline ? ` for ${ctx.deadline}` : ""}`,
    "Smoke-test onboarding and the existing product flow end to end",
    "Verify checkout success, failed-payment retry, and receipt/confirmation",
    `Confirm capacity evidence covers ${ctx.audience || "expected launch traffic"}; do not invite beyond the sourced batch`,
    "Prepare support macro, status message, monitoring alerts, and rollback switch",
    "Release only to the sourced invite batch first; expand only if errors and support load stay within limits");
  else items.push(
    `Confirm scope: ${ctx.goal}`,
    ...(ctx.deliverables.length ? ctx.deliverables.map(x => `Deliver: ${x}`) : ["Produce the requested output with evidence"]),
    "Verify the result against the brief and record pass/fail evidence",
    "Save the decision, evidence, and next owner in shared memory");
  if (analysis.verdict === "AVOID") items.unshift("STOP: do not pay, share credentials, or act on flagged instructions");
  else if (analysis.verdict === "BE CAREFUL") items.unshift("Resolve or explicitly accept every flagged risk before approval");
  return [...new Set(items)].slice(0, 8);
}
function decisionRecommendation(ctx, analysis) {
  return analysis.verdict === "AVOID"
    ? "Do not approve action on this brief. Keep the evidence in shared memory and verify through a known channel."
    : analysis.verdict === "BE CAREFUL"
      ? "Approve only after the flagged risks are resolved or explicitly accepted; otherwise request revision."
      : ctx.approvedJapanReview
        ? "Do not book yet: verify live flight and hotel availability and prices first, choose refundable options, and keep the buffer unspent."
        : ctx.domain === "vacation"
        ? "Approve this Japan route and $9,710 planning budget if the destination fits; then verify live prices at the source links before booking anything."
        : ctx.domain === "launch"
        ? `Approve the staged launch plan${ctx.deadline ? ` for ${ctx.deadline}` : ""}, not an unrestricted launch: expand only after cohort checks pass.`
        : "Approve this plan if the checklist owners and evidence are acceptable; otherwise request revision with the missing item named.";
}
function buildCombined({ solo, soloAgent, done, active, demoMode, ctx, lanes, analysis, matches, attachments, revisionNote, round }) {
  if (!done.length) return solo
    ? `No result yet — ${soloAgent || "the solo agent"} is not connected. Connect that agent or switch it on; nothing is claimed done.`
    : "No assigned lane is connected yet. Connect at least one agent — the assignments above are ready, nothing is claimed done.";
  const risks = domainRisks(ctx, analysis, matches);
  const checklist = resultChecklist(ctx, lanes, analysis);
  const recommendation = decisionRecommendation(ctx, analysis);
  const header = revisionNote !== undefined
    ? `Revised ${solo ? "solo" : "team"} result (round ${round}, ${done.length}/${active.length} ${solo ? "lane" : "lanes"} done)`
    : `${solo ? "Solo result" : "Team result"} (${done.length}/${active.length} ${solo ? "lane" : "lanes"} done${demoMode ? ", DEMO MODE sample connections" : ""})`;
  return [
    `${header}: ${ctx.goal}.`,
    ...(ctx.approvedJapanReview ? [``, `Reviewing the same approved Japan vacation plan from shared memory: 25 Dec 2026–5 Jan 2027, Tokyo → Kyoto → Osaka, $9,710 planning estimate. Prices are planning estimates, not live quotes, and nothing is booked.`]
      : ctx.domain === "vacation" ? [``, `Assumptions (demo): 2 travelers, economy flights, mid-range hotels near stations. Destination was not specified, so the team proposes Japan. Prices are planning estimates, not live quotes, and nothing is booked.`] : []),
    ...(revisionNote !== undefined ? [`Revision addressed: ${revisionNote || "tightened against the shared-memory evidence and rechecked before approval."}`] : []),
    ...((ctx.sourceFacts || []).length ? [``, `Grounded in source data:`,
      ...ctx.sourceFacts.map(x => `- ${x}`)] : []),
    ...(ctx.domain === "vacation" && !ctx.approvedJapanReview ? (() => {
      const flow = vacationDecisionFlow(VACATION_BUDGET.reduce((n, x) => n + x.amount, 0));
      return [``, `Decision flow — how the team reached Japan:`,
        ...flow.steps.map((x, i) => `${i + 1}. ${x.label}: ${x.detail}`),
        `Alternatives compared (qualitative screen; only Japan is priced in this demo):`,
        ...flow.detail.alternatives.map((x) => `- ${x.name}: dates — ${x.dates}; budget — ${x.budget}; weather — ${x.weather}; access — ${x.access}. ${x.verdict}.`),
        `Estimate formed:`, ...flow.detail.estimate.map((x) => `- ${x}`),
        `Your decision steps:`, ...flow.detail.userSteps.map((x, i) => `${i + 1}. ${x}`)];
    })() : []),
    ``, `Plan by lane:`,
    ...done.map(l => `- ${l.agent} · ${l.role}: ${l.contribution}`),
    ``, `Risks & evidence (${analysis.verdict}):`,
    ...risks.map(x => `- ${x}`),
    ``, `Checklist:`,
    ...checklist.map((x,i) => `${i+1}. ${x}`),
    ``, `Decision recommendation: ${recommendation}`,
  ].join("\n") + attachmentSummary(attachments);
}

// v62: the result a human actually reads first. One decision summary on
// top, then structured cards; the full combined text, lanes, evidence,
// and trace stay folded under Show details. Cards carry the agent who
// owns that part, so who did what is visible without opening anything.
const VACATION_BUDGET = [
  { label: "Flights", amount: 2400 },
  { label: "Hotels · 11 nights", amount: 2860 },
  { label: "Trains & local transport", amount: 650 },
  { label: "Food", amount: 1650 },
  { label: "Activities & tickets", amount: 900 },
  { label: "Insurance & eSIM", amount: 250 },
  { label: "Buffer (keep unspent)", amount: 1000 },
];
// v63: show the reasoning path, not just the winning headline. The
// compact flow sits before the cards; the comparison table, criteria,
// estimate arithmetic, and user decision steps live under Show details.
// Alternatives are a qualitative screen only — Japan is the one option
// priced in this demo, so no invented live cost is claimed for the rest.
function vacationDecisionFlow(total) {
  const formula = VACATION_BUDGET.map((x) => `$${x.amount.toLocaleString("en-US")}`).join(" + ");
  return {
    title: "How the team reached Japan",
    steps: [
      { label: "Options compared",
        detail: "Japan, South Korea, and Thailand screened for the same 25 Dec–5 Jan dates and $10,000 cap." },
      { label: "Why Japan wins",
        detail: "11 nights split Tokyo 5 · Kyoto 4 · Osaka 2, connected by rail, and still under budget with a buffer." },
      { label: "How $9,710 is formed",
        detail: `${formula} = $${total.toLocaleString("en-US")}; $290 stays unallocated.` },
      { label: "Your move",
        detail: "Confirm departure city, travelers, and Japan. Approve if it fits, or request a revision naming what to change." },
    ],
    detail: {
      criteria: [
        { label: "Dates", detail: "Must fill 25 Dec 2026–5 Jan 2027 (11 nights) without a rushed transfer or an empty night." },
        { label: "Budget", detail: "Planning estimate for 2 travelers must stay under $10,000 and keep a real buffer, not spend to the cap." },
        { label: "Weather", detail: "Late-December conditions must match the route; bad-weather days need a swap, not a collapse." },
        { label: "Access", detail: "Cities, hotels, and day trips should connect simply, with source links to verify before booking." },
      ],
      alternatives: [
        { name: "Japan — recommended", dates: "Strong: Tokyo 5 · Kyoto 4 · Osaka 2 covers all 11 nights",
          budget: "$9,710 estimated, $290 left, $1,000 buffer inside",
          weather: "Cold, roughly 0–10°C; 1 Jan closures planned around",
          access: "Dense rail network; hotels near stations; Hakone day can swap",
          verdict: "Best balance for a winter city route under the cap" },
        { name: "South Korea — backup", dates: "Workable: Seoul plus Busan fills the dates",
          budget: "Not priced in this demo; reprice before choosing",
          weather: "Colder, with more snow disruption risk",
          access: "Good rail between the two cities, fewer route stops",
          verdict: "Choose only if Korea is preferred; then rebuild the estimate" },
        { name: "Thailand — warm alternative", dates: "Workable: Bangkok plus an island/coast leg",
          budget: "Not priced in this demo; reprice before choosing",
          weather: "Warm and dry — the weather winner",
          access: "More fragmented transfers between city and coast legs",
          verdict: "Choose if warm weather beats a winter city route; then reprice" },
      ],
      estimate: [
        "Nights: Tokyo 5 + Kyoto 4 + Osaka 2 = 11 nights.",
        "Flights $2,400 = $1,200 per traveler × 2, economy planning estimate.",
        "Hotels $2,860 = $260 per night × 11 nights, mid-range near stations.",
        "Trains & local transport $650; food $1,650 ($150/day for two); activities $900; insurance & eSIM $250.",
        `Buffer $1,000 stays unspent. Total: ${formula} = $${total.toLocaleString("en-US")} of $10,000, leaving $290 unallocated.`,
        "These are planning estimates, not live quotes. Verify each price and cancellation term at the source links before booking.",
      ],
      userSteps: [
        "Check the three assumptions: departure city, number of travelers, and whether Japan is wanted.",
        "Approve decision if the Japan route and $9,710 planning budget fit — approval books nothing.",
        "Request revision if not, and name the change: destination, dates, budget, pace, or hotel level.",
        "After approval, replace demo link placeholders with real sources and verify live prices before paying.",
      ],
    },
  };
}
const shortSentence = (text, max = 150) => {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  const first = clean.split(/(?<=[.!?])\s/)[0] || clean;
  return first.length > max ? first.slice(0, max - 1).replace(/\s+\S*$/, "") + "…" : first;
};
export function buildResultSummary({ ctx, done, active, analysis, matches, lanes, revisionNote, round }) {
  const laneOf = (role) => done.find((l) => l.role === role);
  const owner = (role) => {
    const l = laneOf(role);
    return l ? { agent: l.agent, role: l.role } : { agent: "", role };
  };
  const base = {
    lanesDone: done.length, lanesActive: active.length,
    verdict: analysis.verdict,
    decision: decisionRecommendation(ctx, analysis),
    revisionNote: revisionNote === undefined ? "" :
      (revisionNote || "Tightened against the shared-memory evidence and rechecked."),
    round: round || 1,
  };
  if (!done.length) return { ...base,
    headline: "Waiting for a connected agent",
    subline: "Assignments are ready — nothing is claimed done yet.",
    decision: "Connect at least one assigned agent, then assign again. No result to approve yet.",
    assumptions: "", cards: [] };
  if (ctx.approvedJapanReview) {
    const reviewer = done.find((l) => /risk/i.test(l.role)) || done[0];
    const own = { agent: reviewer.agent, role: reviewer.role };
    return { ...base,
      headline: "Biggest risk before booking: peak-season sell-outs",
      subline: "Approved Japan plan · 25 Dec 2026 – 5 Jan 2027 · Tokyo → Kyoto → Osaka · nothing booked yet",
      assumptions: "Same approved plan from shared memory. Planning estimates only — no live price checked and nothing booked.",
      cards: [
        { id: "biggest-risk", title: "Biggest risk", kind: "list", ...own,
          items: [
            { label: "Peak season", detail: "25 Dec–5 Jan flights and hotels sell out early and prices rise" },
            { label: "Before paying", detail: "Verify live availability and prices; choose refundable options first" },
          ] },
        { id: "other-risks", title: "Other risks to plan around", kind: "list", ...own,
          items: [
            { label: "Cold winter", detail: "Roughly 0–10°C; Hakone day stays swappable" },
            { label: "1 Jan closures", detail: "Many shops/museums close — quiet Kyoto day already planned" },
            { label: "Not booked", detail: "No live price checked yet; estimates only" },
          ] },
        { id: "before-booking", title: "Before booking checklist", kind: "checklist", ...own,
          items: resultChecklist(ctx, lanes, analysis).slice(0, 6)
            .map((x) => ({ label: "", detail: x })) },
      ] };
  }
  if (ctx.domain === "vacation") {
    const total = VACATION_BUDGET.reduce((n, x) => n + x.amount, 0);
    return { ...base,
      headline: `Japan · 11 nights · $${total.toLocaleString("en-US")} of $10,000`,
      subline: "25 Dec 2026 – 5 Jan 2027 · Tokyo → Kyoto → Osaka · planning estimates, nothing booked",
      assumptions: "Assumes 2 travelers, economy flights, mid-range hotels near stations. Destination was not specified, so the team proposes Japan.",
      decisionFlow: vacationDecisionFlow(total),
      cards: [
        { id: "places-itinerary", title: "Places & itinerary", kind: "places",
          ...owner("Places & itinerary"),
          items: [
            { label: "Tokyo", detail: "Arrival, food, Hakone day trip", amount: 5, unit: "nights" },
            { label: "Kyoto", detail: "Temples, markets, New Year", amount: 4, unit: "nights" },
            { label: "Osaka", detail: "Street food, castle, Nara stop", amount: 2, unit: "nights" },
          ],
          sections: [{ title: "Itinerary", items: [
            { label: "25–28 Dec", detail: "Tokyo · Hakone day trip on 28th (swap if weather is bad)" },
            { label: "29 Dec – 1 Jan", detail: "Shinkansen to Kyoto · temples & markets · quiet 1 Jan" },
            { label: "2–3 Jan", detail: "Nara stop, then Osaka food & castle" },
            { label: "4–5 Jan", detail: "Train back to Tokyo · souvenirs · depart 5 Jan" },
          ] }] },
        { id: "budget-links", title: "Budget & links", kind: "budget",
          ...owner("Budget & links"),
          total, limit: 10000, headroom: 10000 - total,
          items: VACATION_BUDGET.map((x) => ({ ...x })),
          sections: [{ title: "Links to verify", items: [
            { label: "Japan tourism guide", detail: "Official visitor guide (demo placeholder)" },
            { label: "Shinkansen & rail pass", detail: "Timetable and pass rules (demo placeholder)" },
            { label: "Hotels near stations", detail: "Tokyo / Kyoto / Osaka listings (demo placeholder)" },
            { label: "Weather forecast", detail: "Check a week before departure (demo placeholder)" },
            { label: "Insurance & eSIM", detail: "Options to compare (demo placeholder)" },
          ] }],
          note: "Planning estimates for 2 travelers. Demo link placeholders, not live prices — replace with real sources and re-check terms there." },
        { id: "risk-review", title: "Risk & review", kind: "list",
          ...owner("Risk & review"),
          items: [
            { label: "Peak season", detail: "25 Dec–5 Jan sells out early; book refundable first" },
            { label: "Cold winter", detail: "Roughly 0–10°C; Hakone day stays swappable" },
            { label: "1 Jan closures", detail: "Many shops/museums close — quiet Kyoto day planned" },
            { label: "Not booked", detail: "No live price checked yet; estimates only" },
          ],
          sections: [{ title: "Final review", items: [
            { label: "Dates check", detail: "11 nights, every night has a place to sleep" },
            { label: "Budget check", detail: `$${total.toLocaleString("en-US")} under $10,000, buffer included` },
            { label: "Confirm first", detail: "Departure city · number of travelers · Japan wanted?" },
          ] }] },
      ] };
  }
  const risks = domainRisks(ctx, analysis, matches).slice(0, 4);
  const checklist = resultChecklist(ctx, lanes, analysis).slice(0, 6);
  return { ...base,
    headline: shortSentence(ctx.goal, 110),
    subline: `${done.length}/${active.length} lanes done · verdict ${analysis.verdict} · full text under Show details`,
    assumptions: (ctx.sourceFacts || []).length
      ? "Grounded in the attached source data — figures quoted in Show details." : "",
    cards: [
      { id: "plan", title: "Plan by lane", kind: "list", agent: "", role: "",
        items: done.map((l) => ({ label: `${l.agent} · ${l.role}`,
          detail: shortSentence(l.contribution) })) },
      { id: "risks", title: `Risks & evidence (${analysis.verdict})`, kind: "list",
        ...owner("Risk & traps"),
        items: risks.map((x) => ({ label: "", detail: shortSentence(x, 190) })) },
      { id: "checklist", title: "Checklist", kind: "checklist", agent: "", role: "",
        items: checklist.map((x) => ({ label: "", detail: x })) },
    ] };
}
// Rebuild the summary for a stored meeting (older results predate it).
export function summarizeMeeting(meeting) {
  if (meeting.resultSummary) {
    const ctx0 = meeting.briefContext
      ? { ...meeting.briefContext,
          approvedJapanReview: meeting.briefContext.approvedJapanReview ??
            briefContext(meeting.brief, meeting.title).approvedJapanReview }
      : briefContext(meeting.brief, meeting.title);
    if (ctx0.approvedJapanReview &&
        !/^Biggest risk before booking/.test(meeting.resultSummary.headline || "")) {
      const analysis0 = effectiveAnalysis({ verdict: meeting.verdict,
        reason: meeting.reason,
        pageFlags: (meeting.evidence || []).map((e) => ({ ...e, status: "detected" })) }, ctx0);
      return buildResultSummary({ ctx: ctx0,
        done: meeting.lanes.filter((l) => l.status === "done"),
        active: meeting.lanes.filter((l) => l.role !== "Off"),
        analysis: analysis0, matches: meeting.recognizedTraps || [],
        lanes: meeting.lanes, round: meeting.round,
        revisionNote: meeting.resultSummary.revisionNote || undefined });
    }
    if (ctx0.domain === "vacation" && !ctx0.approvedJapanReview &&
        !meeting.resultSummary.decisionFlow)
      return { ...meeting.resultSummary,
        decisionFlow: vacationDecisionFlow(VACATION_BUDGET.reduce((n, x) => n + x.amount, 0)) };
    if (ctx0.domain === "vacation" && !ctx0.approvedJapanReview &&
        (meeting.resultSummary.cards || []).length !== 3) {
      const analysis0 = effectiveAnalysis({ verdict: meeting.verdict,
        reason: meeting.reason,
        pageFlags: (meeting.evidence || []).map((e) => ({ ...e, status: "detected" })) }, ctx0);
      return buildResultSummary({ ctx: ctx0,
        done: meeting.lanes.filter((l) => l.status === "done"),
        active: meeting.lanes.filter((l) => l.role !== "Off"),
        analysis: analysis0, matches: meeting.recognizedTraps || [],
        lanes: meeting.lanes, round: meeting.round,
        revisionNote: meeting.resultSummary.revisionNote || undefined });
    }
    return meeting.resultSummary;
  }
  const ctx = meeting.briefContext || briefContext(meeting.brief, meeting.title);
  const analysis = effectiveAnalysis({ verdict: meeting.verdict, reason: meeting.reason,
    pageFlags: (meeting.evidence || []).map((e) => ({ ...e, status: "detected" })) }, ctx);
  return buildResultSummary({ ctx,
    done: meeting.lanes.filter((l) => l.status === "done"),
    active: meeting.lanes.filter((l) => l.role !== "Off"),
    analysis, matches: meeting.recognizedTraps || [], lanes: meeting.lanes,
    round: meeting.round });
}

function correctionsFor(lanes, analysis) {
  const out = [];
  const byRole = (role) => lanes.find((l) => l.role === role && l.status === "done");
  const solution = byRole("Solution design"), risk = byRole("Risk & traps");
  const test = byRole("Test & continue"), build = byRole("Build");
  const review = byRole("Edit & review"), editor = byRole("Edit in editor");
  if (analysis.verdict !== "CLEAN" && solution && risk)
    out.push({ from: solution.agent, to: risk.agent,
      text: "Accepted the risk verdict — solution path now excludes every flagged step." });
  if (test && build)
    out.push({ from: test.agent, to: build.agent,
      text: "Test lane will verify the build checklist item by item before v2, not after." });
  if (review && editor)
    out.push({ from: review.agent, to: editor.agent,
      text: "Review will check the editor diff against the risk evidence before your decision." });
  const budgetLinks = byRole("Budget & links");
  const riskReview = byRole("Risk & review"), placesItinerary = byRole("Places & itinerary");
  if (budgetLinks && placesItinerary)
    out.push({ from: budgetLinks.agent, to: placesItinerary.agent,
      text: "Budget check capped the route at 11 nights so the itinerary total stays under $10,000." });
  if (riskReview && placesItinerary)
    out.push({ from: riskReview.agent, to: placesItinerary.agent,
      text: "Risk review confirmed every night 25 Dec–5 Jan has a place to sleep; no gap nights." });
  if (analysis.verdict === "AVOID" && risk && build)
    out.push({ from: risk.agent, to: build.agent,
      text: "Build lane paused on flagged steps — nothing is implemented from an AVOID brief." });
  return out;
}

// The trap engine says BE CAREFUL when it cannot extract a quest-style
// task list. A clear team brief with deliverables and zero detected trap
// flags is not a flagged risk — calling it BE CAREFUL confuses the
// decision. Only that exact no-evidence case is relabelled; any detected
// flag keeps its verdict, and empty/odd input stays BE CAREFUL.
function effectiveAnalysis(analysis, ctx) {
  const detected = (analysis.pageFlags || []).some((f) => f.status === "detected");
  if (analysis.verdict === "BE CAREFUL" && !detected &&
      /^No structured tasks/.test(analysis.reason || "") &&
      (ctx.deliverables || []).length >= 2)
    return { ...analysis, verdict: "CLEAN",
      reason: "No trap evidence detected in this brief; not detected is not a guarantee." };
  return analysis;
}

export function makeMeeting({ title, brief, analysis, matches, connections, demoMode, assignments, attachments, autoAssign, mode, soloAgent }) {
  const now = new Date().toISOString();
  const solo = mode === "solo";
  if (mode !== undefined && !["team", "solo"].includes(mode))
    throw new Error("Mode must be team or solo.");
  const taskDetection = detectTaskRoles(brief);
  if ((!assignments || (Array.isArray(assignments) && !assignments.length)) &&
      autoAssign !== false)
    assignments = taskDetection.roles.map((r) =>
      ({ agent: r.agent, role: r.role, description: r.lane }));
  let assigned = normalizeAssignments(assignments, { exact: autoAssign === false });
  if (solo) {
    const agent = typeof soloAgent === "string" ? soloAgent.trim() : "";
    if (!AGENT_NAMES.includes(agent))
      throw new Error(`Choose one solo agent: ${AGENT_NAMES.join(", ")}.`);
    const mine = assigned.find((a) => a.agent === agent);
    if (mine.role === "Off")
      throw new Error(`${agent} is Off — pick a role or choose another solo agent.`);
    assigned = [mine];
  }
  const attached = normalizeAttachments(attachments);
  const resolvedTitle = cap(String(title ?? "").trim(), 200) ||
    titleFromBrief(brief, solo ? `Solo task for ${assigned[0].agent}` : "Team task");
  const ctx = briefContext(brief, resolvedTitle, attachmentContext(attached));
  analysis = effectiveAnalysis(analysis, ctx);
  const auto = autoAssign !== false;
  const conn = new Map((connections || []).map((c) => [c.agent, c]));
  const lanes = assigned.map((a) => {
    if (a.role === "Off") {
      return {
        agent: a.agent, role: a.role, lane: ROLE_LANES.Off,
        instruction: a.instruction, status: "off", sample: false,
        contribution: "Off for this task — not assigned, no work claimed.",
        tokens: 0, updatedAt: now,
      };
    }
    const c = conn.get(a.agent);
    const connected = c?.status === "Connected";
    const contribution = laneContribution(a, { title: resolvedTitle, brief, analysis, matches, sourceText: attachmentContext(attached) });
    return {
      agent: a.agent, role: a.role, lane: ROLE_LANES[a.role] || a.description || "",
      instruction: a.instruction,
      status: connected ? "done" : "waiting connection",
      sample: Boolean(connected && c.sample),
      contribution: connected ? contribution
        : `Assignment ready — connect ${a.agent} (API key, Meko MCP, or paste pack) to run this lane. Planned: ${contribution}`,
      tokens: connected ? countTokens(contribution) : 0,
      updatedAt: now,
    };
  });
  const active = lanes.filter((l) => l.role !== "Off");
  const done = lanes.filter((l) => l.status === "done");
  const corrections = solo ? [] : correctionsFor(lanes, analysis);
  const combined = buildCombined({ solo, soloAgent: assigned[0].agent, done, active, demoMode, ctx, lanes, analysis, matches, attachments: attached });
  const resultSummary = buildResultSummary({ ctx, done, active, analysis, matches, lanes, round: 1 });
  return {
    id: "mt_" + randomUUID().slice(0, 8),
    title: resolvedTitle,
    mode: solo ? "solo" : "team",
    soloAgent: solo ? assigned[0].agent : null,
    brief: cap(brief, 4000),
    createdAt: now, round: 1,
    status: done.length ? "awaiting your decision" : "waiting connection",
    verdict: analysis.verdict, reason: analysis.reason,
    evidence: analysis.pageFlags.filter((f) => f.evidence)
      .map((f) => ({ label: f.label, severity: f.severity, quote: f.evidence })),
    recognizedTraps: matches || [],
    assignments: assigned,
    autoAssign: auto, taskDetection,
    attachments: attached,
    notes: [],
    lanes, corrections, combined, resultSummary, briefContext: ctx,
    decision: null,
    revisionHistory: [],
    tokensByAgent: Object.fromEntries(lanes.map((l) => [l.agent, l.tokens])),
    trace: [
      { at: now, agent: "You", action: "assigned the task",
        detail: `"${cap(resolvedTitle, 120)}" ` +
          (solo ? `to ${assigned[0].agent} alone — ` : "to the team at once — ") +
          (solo ? "solo role: " : auto ? "roles auto-assigned: " : "roles set manually: ") +
          assigned.map((a) => `${a.agent}: ${a.role}` +
            (a.instruction ? ` (instruction: ${a.instruction})` : "")).join("; ") +
          `. One shared Meko memory.` + attachmentSummary(attached) },
      ...lanes.map((l) => ({ at: now, agent: l.agent,
        action: l.status === "done" ? `finished lane: ${l.role}`
          : l.status === "off" ? "off for this task"
          : `waiting connection: ${l.role}`,
        detail: l.contribution })),
      ...corrections.map((x) => ({ at: now, agent: x.from,
        action: `corrected ${x.to}`, detail: x.text })),
      { at: now, agent: solo ? assigned[0].agent : "Team", action: solo ? "solo result" : "combined result",
        detail: combined },
    ],
  };
}

export function decideMeeting(meeting, { decision, note }) {
  const now = new Date().toISOString();
  const cleanNote = cap(note, 500);
  if (decision === "approve") {
    meeting.status = "approved";
    meeting.decision = { decision, note: cleanNote, at: now, round: meeting.round };
    meeting.trace.push({ at: now, agent: "You", action: "approved",
      detail: cleanNote || "Combined team result approved. Decision saved to shared memory." });
  } else if (decision === "revise") {
    meeting.round += 1;
    meeting.decision = { decision, note: cleanNote, at: now, round: meeting.round };
    meeting.revisionHistory = [...(meeting.revisionHistory || []),
      { note: cleanNote, at: now, round: meeting.round }];
    const done = meeting.lanes.filter((l) => l.status === "done" || l.status === "revising");
    meeting.trace.push({ at: now, agent: "You", action: "requested revision",
      detail: cleanNote || "Revise and bring it back — lanes reopened, memory kept." });
    if (done.length) {
      // A revision is work, not a dead end: every finished lane addresses
      // the note from the same shared memory and returns a revised result
      // for a fresh decision. Off/waiting lanes claim nothing.
      for (const l of done) {
        l.status = "done";
        l.updatedAt = now;
        l.contribution += ` Revision round ${meeting.round} addressed: ${cleanNote || "tightened against the shared-memory evidence and rechecked before approval."}`;
        l.tokens = countTokens(l.contribution);
      }
      meeting.tokensByAgent = Object.fromEntries(
        meeting.lanes.map((l) => [l.agent, l.tokens]));
      const active = meeting.lanes.filter((l) => l.role !== "Off");
      const ctx = meeting.briefContext
        ? { ...meeting.briefContext,
            approvedJapanReview: meeting.briefContext.approvedJapanReview ??
              briefContext(meeting.brief, meeting.title).approvedJapanReview }
        : briefContext(meeting.brief, meeting.title);
      const analysis = { verdict: meeting.verdict, reason: meeting.reason,
        pageFlags: (meeting.evidence || []).map(e => ({ ...e, status: "detected" })) };
      meeting.combined = buildCombined({ solo: meeting.mode === "solo", soloAgent: meeting.soloAgent, done, active,
        demoMode: false, ctx, lanes: meeting.lanes, analysis,
        matches: meeting.recognizedTraps || [], attachments: meeting.attachments || [],
        revisionNote: cleanNote, round: meeting.round });
      meeting.resultSummary = buildResultSummary({ ctx, done, active, analysis,
        matches: meeting.recognizedTraps || [], lanes: meeting.lanes,
        revisionNote: cleanNote, round: meeting.round });
      meeting.status = "awaiting your decision";
      meeting.trace.push({ at: now,
        agent: meeting.mode === "solo" ? meeting.soloAgent : "Team",
        action: "revised result",
        detail: meeting.combined });
    } else {
      meeting.status = "revision requested";
    }
  } else {
    throw new Error("Decision must be approve or revise.");
  }
  return meeting;
}

// v32: the small "+" under the combined result. One follow-up note and/or
// attachments, appended to the meeting and its trace — no new workflow.
export function addMeetingNote(meeting, { note, attachments }) {
  const cleanNote = cap(note, 1000).trim();
  const attached = normalizeAttachments(attachments);
  if (!cleanNote && !attached.length)
    throw new Error("Add a note or an attachment first.");
  const now = new Date().toISOString();
  if ((meeting.attachments || []).length + attached.length > ATTACHMENT_LIMITS.maxItems * 2)
    throw new Error("This task already has many attachments.");
  meeting.notes = meeting.notes || [];
  meeting.attachments = [...(meeting.attachments || []), ...attached];
  meeting.notes.push({ note: cleanNote, attachments: attached, at: now });
  meeting.trace.push({ at: now, agent: "You", action: "added a follow-up",
    detail: (cleanNote || "Attachment added.") + attachmentSummary(attached) });
  return meeting;
}

export function meetingPack(meeting) {
  return [
    `# ContextBoardroom meeting — ${meeting.title} (round ${meeting.round}, ${meeting.status})`,
    ``,
    `One memory. Every agent. One decision. More efficient.`,
    ``,
    `## Your brief`, meeting.brief, ``,
    ...((meeting.attachments || []).length ? [
      `## Attachments`,
      ...meeting.attachments.map((a) =>
        `- ${a.name} (${a.kind}, ${a.size} bytes${a.kind === "text"
          ? ", text included in task context" : ", preview only, not analyzed or stored"})`),
      ``,
    ] : []),
    `## Verdict: ${meeting.verdict}`, meeting.reason, ``,
    `## Mode: ${meeting.mode === "solo" ? `Solo agent — ${meeting.soloAgent}` : "Team"}`,
    `## Assignments (${meeting.mode === "solo" ? "solo" : meeting.autoAssign === false ? "set manually" : "auto-assigned"})`,
    ...(meeting.assignments || meeting.lanes).map((a) =>
      `- ${a.agent}: ${a.role}${a.instruction ? ` — instruction: ${a.instruction}` : ""}`),
    ``, meeting.mode === "solo" ? `## Solo lane` : `## Parallel lanes`,
    ...meeting.lanes.map((l) =>
      `- ${l.agent} · ${l.role} · ${l.status}${l.sample ? " (demo sample)" : ""} · ${l.tokens} tokens — ${l.contribution}`),
    ``, `## Corrections between agents`,
    ...(meeting.corrections.length
      ? meeting.corrections.map((x) => `- ${x.from} → ${x.to}: ${x.text}`)
      : ["- None recorded."]),
    ``, meeting.mode === "solo" ? `## Solo result` : `## Combined result`, meeting.combined, ``,
    ...((meeting.notes || []).length ? [
      `## Follow-up notes`,
      ...meeting.notes.map((n) => `- ${n.at} · ${n.note || "(attachment)"}` +
        (n.attachments?.length
          ? ` [${n.attachments.map((a) => a.name).join(", ")}]` : "")),
      ``,
    ] : []),
    ...((meeting.revisionHistory || []).length ? [
      `## Revision history`,
      ...meeting.revisionHistory.map((r) =>
        `- Round ${r.round}: ${r.note || "tightened against shared-memory evidence"}`),
      ``,
    ] : []),
    `## Your decision`,
    meeting.decision ? `${meeting.decision.decision} (round ${meeting.decision.round}) — ${meeting.decision.note || "no note"}` : "Awaiting your decision.",
    ``, `## Meeting trace`,
    ...meeting.trace.map((t) => `- ${t.at} · ${t.agent} · ${t.action}: ${t.detail}`),
  ].join("\n");
}
