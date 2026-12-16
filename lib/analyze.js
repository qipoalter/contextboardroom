// QuestProof deterministic rules engine.
// Honesty rules: every risk flag carries a quoted evidence snippet from the
// page text. No evidence => "not detected", never "safe".

const RISK_PATTERNS = [
  { id: "deposit", label: "Deposit required", severity: "high",
    re: /\b(deposit|stake|staking|lock(?:ing)? (?:up )?(?:funds|tokens?|usdt|eth|sol)|fund your (?:wallet|account)|minimum (?:deposit|balance)|top ?up)\b/i },
  { id: "paid", label: "Payment required", severity: "high",
    re: /\b(pay(?:ment)? (?:of|fee|\$)|purchase|buy (?:the|a|an|tokens?)|paid (?:plan|subscription|tier)|subscription fee|mint price|entry fee|\$\s?\d+(?:\.\d+)?\s*(?:fee|to (?:join|enter|unlock)))\b/i },
  { id: "kyc", label: "Identity KYC required", severity: "high",
    re: /\b(kyc|identity verification|verify your identity|passport|government(?:-issued)? id|driver'?s license|selfie verification|facial recognition)\b/i },
  { id: "seed-phrase", label: "Seed phrase / private key requested", severity: "high",
    re: /\b(seed phrase|private key|recovery phrase|mnemonic)\b/i },
  { id: "send-funds", label: "Send funds to claim", severity: "high",
    re: /\b(send|transfer)\s+(?:\d[\d,.]*\s*(?:usdt|usdc|eth|sol|bnb)?|usdt|usdc|eth|sol|bnb|crypto|tokens?)\b[^.]{0,60}\b(claim|unlock|activate|verify|receive)\b/i },
  { id: "wallet-risk", label: "Risky wallet action", severity: "medium",
    re: /\b(connect (?:your )?wallet|sign (?:the|a) (?:transaction|message)|approve (?:the )?(?:contract|spending|token)|import your wallet)\b/i },
  { id: "share-spam", label: "Share / spam task", severity: "low",
    re: /\b(share (?:on|to) (?:x|twitter|telegram)|retweet|repost|quote (?:tweet|post)|spam|post about us)\b/i },
  { id: "referral-only", label: "Referral-gated reward", severity: "medium",
    re: /\b(invite (?:\d+ )?friends?|refer (?:\d+ )?friends?|referral (?:required|only|link)|recruit)\b/i },
  { id: "payment-diversion", label: "Changed bank details / wire transfer", severity: "high",
    re: /\b(new bank details|changed bank (?:details|account)|update (?:our|the) bank (?:details|account)|wire transfer|bank transfer to (?:a )?(?:new|different) account)\b/i },
  { id: "credential-request", label: "Password or login code requested", severity: "high",
    re: /\b(share|send|enter|provide|confirm) (?:your )?(?:password|one-time code|login code|otp|verification code)\b/i },
  { id: "secrecy-pressure", label: "Secrecy / urgency pressure", severity: "medium",
    re: /\b(do not tell|don't tell|keep (?:this|it) secret|act immediately|urgent(?:ly)? (?:pay|send|transfer)|before (?:anyone|finance) (?:notices|finds out))\b/i },
];

const ACTION_RE = /\b(follow|join|like|retweet|repost|share|comment|subscribe|visit|complete|claim|mint|swap|trade|bridge|stake|deposit|invite|refer|verify|connect|sign|download|install|register|sign ?up|create|post|vote|play|test|submit|fill|watch|read|answer|quiz|check ?in|daily|review|pay|send|upload|approve|prepare|draft|schedule|update|fix|write|check|compare|resolve)\b/i;

const PLATFORMS = [
  ["X / Twitter", /\b(twitter|\bx\.com\b|tweet)\b/i],
  ["Discord", /\bdiscord\b/i],
  ["Telegram", /\btelegram\b/i],
  ["YouTube", /\byoutube\b/i],
  ["Galxe", /\bgalxe\b/i],
  ["Zealy", /\bzealy\b/i],
  ["GitHub", /\bgithub\b/i],
  ["Website", /\b(website|web ?app|platform|dashboard)\b/i],
];

function cleanLines(text) {
  return String(text || "")
    .split(/\r?\n|(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .map((s) => s.slice(0, 600)).filter((s) => s.length >= 8);
}

function rewardOf(line) {
  const m = line.match(/(\d[\d,.]*)\s*(points?|pts|xp|tokens?|usdt|usdc|\$|usd|credits?)/i)
    || line.match(/\$\s*(\d[\d,.]*)/);
  if (!m) return null;
  return m[0].trim();
}

function minutesOf(line) {
  if (/\b(daily|every day|streak)\b/i.test(line)) return 5;
  if (/\b(swap|trade|bridge|mint|stake|deposit|kyc|verify your identity)\b/i.test(line)) return 10;
  if (/\b(join|follow|like|retweet|repost|subscribe|visit|watch|read)\b/i.test(line)) return 2;
  if (/\b(quiz|answer|fill|submit|create|post|comment|download|install|register|sign ?up)\b/i.test(line)) return 5;
  return 3;
}

function platformOf(line) {
  for (const [name, re] of PLATFORMS) if (re.test(line)) return name;
  return "Not stated on page";
}

export function extractQuests(text) {
  const lines = cleanLines(text);
  const seen = new Set();
  const quests = [];
  for (const line of lines) {
    if (!ACTION_RE.test(line)) continue;
    // Skip pure marketing sentences without an imperative-ish action start or task marker.
    const looksLikeTask = /^([\-*•\d.)\s]*)?(follow|join|like|retweet|repost|share|comment|subscribe|visit|complete|claim|mint|swap|trade|bridge|stake|deposit|invite|refer|verify|connect|sign|download|install|register|create|post|vote|play|test|submit|fill|watch|read|answer|check|review|pay|send|upload|approve|prepare|draft|schedule|update|fix|write|compare|resolve)/i.test(line)
      || /\b(task|quest|mission|step \d|earn|reward|points?)\b/i.test(line);
    if (!looksLikeTask) continue;
    const key = line.toLowerCase().slice(0, 80);
    if (seen.has(key)) continue;
    seen.add(key);
    quests.push({
      name: line.replace(/^[\-*•\d.)\s]+/, "").slice(0, 120),
      action: (line.match(ACTION_RE) || ["task"])[0].toLowerCase(),
      platform: platformOf(line),
      estMinutes: minutesOf(line),
      reward: rewardOf(line), // null = not stated, never invented
      evidence: line,
    });
    if (quests.length >= 40) break;
  }
  return quests;
}

// Negated mentions ("no purchase needed", "deposit not required") are not traps.
const NEG_BEFORE = /\b(no|not|never|without|free of)\b[^,.;]{0,25}$/i;
const NEG_AFTER = /^[^,.;]{0,20}\b(not required|not needed|isn't required|is not required)\b/i;
function isTrapLine(p, l) {
  const m = p.re.exec(l);
  if (!m) return false;
  const before = l.slice(Math.max(0, m.index - 40), m.index);
  const after = l.slice(m.index + m[0].length, m.index + m[0].length + 40);
  return !(NEG_BEFORE.test(before) || NEG_AFTER.test(after));
}

export function flagRisks(text, quests) {
  const lines = cleanLines(text);
  const pageFlags = [];
  for (const p of RISK_PATTERNS) {
    const hit = lines.find((l) => isTrapLine(p, l));
    pageFlags.push({
      id: p.id, label: p.label, severity: p.severity,
      status: hit ? "detected" : "not detected",
      evidence: hit || null,
    });
  }
  for (const q of quests) {
    q.flags = RISK_PATTERNS
      .filter((p) => isTrapLine(p, q.evidence))
      .map((p) => ({ id: p.id, label: p.label, severity: p.severity, evidence: q.evidence }));
    q.verdict = q.flags.some((f) => f.severity === "high") ? "skip"
      : q.flags.length ? "caution" : "do";
  }
  return pageFlags;
}

export function score(quests, pageFlags) {
  const doable = quests.filter((q) => q.verdict === "do");
  const caution = quests.filter((q) => q.verdict === "caution");
  const skip = quests.filter((q) => q.verdict === "skip");
  const totalMinutes = quests.reduce((a, q) => a + q.estMinutes, 0);
  const doableMinutes = doable.reduce((a, q) => a + q.estMinutes, 0);
  const highFlags = pageFlags.filter((f) => f.status === "detected" && f.severity === "high");
  const rewardsStated = quests.filter((q) => q.reward).length;

  // Deterministic verdict with visible thresholds (shown in UI).
  const critical = pageFlags.filter((f) => f.status === "detected" &&
    (f.id === "seed-phrase" || f.id === "send-funds"));
  let verdict, reason;
  if (critical.length) {
    verdict = "SKIP";
    reason = `Critical trap detected (${critical.map((f) => f.label).join(", ")}). Never enter a seed phrase or send funds to claim.`;
  } else if (quests.length === 0) {
    verdict = "CAUTION";
    reason = "No structured tasks could be extracted from this text. Paste the task list manually to re-check.";
  } else if (doable.length === 0) {
    verdict = "SKIP";
    reason = "Every extracted task carries a risk flag; none can be done free and clean.";
  } else if (highFlags.length > 0 && doable.length < quests.length / 2) {
    verdict = "SKIP";
    reason = `Page-level trap detected (${highFlags.map((f) => f.label).join(", ")}) and fewer than half the tasks are clean.`;
  } else if (pageFlags.some((f) => f.status === "detected" && f.severity !== "low")
      || caution.length > doable.length) {
    verdict = "CAUTION";
    reason = "Some tasks are clean, but trap flags are present. Do only the checklist below, skip the flagged tasks.";
  } else {
    verdict = "GO";
    reason = "No high-severity trap detected in the text and most tasks are clean. 'Not detected' is not a guarantee — re-check before paying, sharing credentials, or acting on it.";
  }
  return {
    verdict, reason,
    counts: { total: quests.length, do: doable.length, caution: caution.length, skip: skip.length },
    totalMinutes, doableMinutes, rewardsStated,
    thresholds: "AVOID if 0 clean tasks, or a high-severity trap is detected and <50% of tasks are clean. BE CAREFUL if any high trap is detected or caution tasks outnumber clean ones. Otherwise GO.",
  };
}

export function analyzeText(text, meta = {}) {
  const quests = extractQuests(text);
  const pageFlags = flagRisks(text, quests);
  const s = score(quests, pageFlags);
  const checklist = quests.filter((q) => q.verdict === "do")
    .sort((a, b) => a.estMinutes - b.estMinutes);
  const skipped = quests.filter((q) => q.verdict !== "do");
  return { ...meta, quests, pageFlags, score: s, checklist, skipped };
}

export function toMarkdown(r) {
  const lines = [
    `# QuestProof report — ${r.title || r.source || "pasted text"}`,
    ``,
    `**Verdict: ${r.score.verdict}** — ${r.score.reason}`,
    `Tasks: ${r.score.counts.total} total · ${r.score.counts.do} clean · ${r.score.counts.caution} caution · ${r.score.counts.skip} skip · ~${r.score.doableMinutes} min for clean tasks`,
    ``,
    `## Checklist (clean tasks, fastest first)`,
    ...(r.checklist.length
      ? r.checklist.map((q) => `- [ ] ${q.name} (${q.platform}, ~${q.estMinutes} min, reward: ${q.reward || "not stated"})`)
      : ["- (none)"]),
    ``,
    `## Skip / caution`,
    ...(r.skipped.length
      ? r.skipped.map((q) => `- ${q.name} — ${q.flags.map((f) => f.label).join(", ")} · evidence: "${q.evidence}"`)
      : ["- (none)"]),
    ``,
    `## Page-level trap scan`,
    ...r.pageFlags.map((f) => `- ${f.label}: ${f.status}${f.evidence ? ` — "${f.evidence}"` : ""}`),
    ``,
    `_Engine: ${r.engine || "deterministic rules"}. "Not detected" means no evidence in the page text, not a safety guarantee._`,
  ];
  return lines.join("\n");
}
