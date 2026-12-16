// Meko adapter. The API key is read ONLY from the MEKO_API_KEY environment
// variable at runtime. It is never written to a file, log, or response.
// Without a key the app runs in clearly labelled LOCAL MODE.
// The key must only ever be sent to Meko's own HTTPS hosts. Env overrides
// pointing anywhere else are ignored, so a stray env var cannot exfiltrate it.
function mekoUrl(envValue, fallback) {
  try {
    const u = new URL(envValue || fallback);
    if (u.protocol === "https:" && (u.hostname === "mekodata.ai" || u.hostname.endsWith(".mekodata.ai"))) return u.href;
  } catch { /* fall through */ }
  return fallback;
}
const MCP_URL = mekoUrl(process.env.MEKO_MCP_URL, "https://mcp.mekodata.ai/mcp");
const REST_URL = mekoUrl(process.env.MEKO_REST_URL, "https://api.mekodata.ai/api/v1");
export const DATAPACK_ID = process.env.MEKO_DATAPACK_ID || "b9ea4033-4e23-4e6e-92de-603740325b73";

export const mekoEnabled = () => Boolean(process.env.MEKO_API_KEY);

async function rpc(method, params, sessionId) {
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json, text/event-stream",
      "Authorization": `Bearer ${process.env.MEKO_API_KEY}`,
      "User-Agent": "contextboardroom/1.0",
      ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
    signal: AbortSignal.timeout(15000),
  });
  const sid = res.headers.get("mcp-session-id") || sessionId;
  const text = await res.text();
  if (!res.ok) throw new Error(`Meko MCP ${method} failed: HTTP ${res.status}`);
  // Streamable HTTP may answer as JSON or as an SSE frame.
  const line = text.split("\n").find((l) => l.startsWith("data:"));
  let payload; try { payload = JSON.parse(line ? line.slice(5).trim() : text); } catch { throw new Error(`Meko MCP ${method}: unreadable response`); }
  if (payload.error) throw new Error(`Meko MCP ${method}: ${payload.error.message || "error"}`);
  return { result: payload.result, sessionId: sid };
}

export async function mekoTool(name, args) {
  const init = await rpc("initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "contextboardroom", version: "1.0.0" },
  });
  try {
    await fetch(MCP_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "Authorization": `Bearer ${process.env.MEKO_API_KEY}`,
        "User-Agent": "contextboardroom/1.0",
        ...(init.sessionId ? { "Mcp-Session-Id": init.sessionId } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      signal: AbortSignal.timeout(15000),
    });
  } catch { /* notification is best-effort */ }
  const { result } = await rpc("tools/call",
    { name, arguments: { datapack_id: DATAPACK_ID, ...args } }, init.sessionId);
  if (result?.isError) {
    throw new Error(`Meko ${name}: ${(result.content?.[0]?.text || "tool error").slice(0, 300)}`);
  }
  return result;
}

// Meko requires a conversation_id on memory/context calls (verified live
// 16 Dec 2026). One stable conversation per datapack, created idempotently
// via session_id, then cached for the process lifetime.
let conversationId = process.env.MEKO_CONVERSATION_ID || null;
export async function mekoConversation() {
  if (conversationId) return conversationId;
  const result = await mekoTool("conversation_create", {
    agent_id: "contextboardroom",
    // session_id is the stable pre-rename id, so the same conversation continues.
    session_id: "contextbaton-main",
    title: "ContextBoardroom team memory",
  });
  const text = result?.content?.[0]?.text || "{}";
  const parsed = JSON.parse(text);
  conversationId = parsed.id || parsed.conversation_id;
  if (!conversationId) throw new Error("Meko conversation_create returned no id");
  return conversationId;
}

export async function mekoRemember(text, agentId) {
  const conversation_id = await mekoConversation();
  return mekoTool("memory_add", { text, conversation_id, agent_id: agentId || "contextboardroom" });
}

export async function mekoRecall(query, agentId) {
  const conversation_id = await mekoConversation();
  return mekoTool("context_search", { query, conversation_id, agent_id: agentId || "contextboardroom", limit: 5 });
}

export async function mekoDatapack() {
  const res = await fetch(`${REST_URL}/datapacks/${DATAPACK_ID}`, {
    headers: {
      "Authorization": `Bearer ${process.env.MEKO_API_KEY}`,
      "User-Agent": "contextboardroom/1.0",
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Meko REST datapack failed: HTTP ${res.status}`);
  return res.json();
}

// Parse the JSON text payload MCP tools return; tolerate plain text.
export function parseToolJson(result) {
  const text = result?.content?.[0]?.text || "";
  try { return JSON.parse(text); } catch { return { text }; }
}

// Full Meko sync for one handoff version, using every context part that
// fits, quota-aware: one conversation turn (decision trace), one memory,
// one promote (only when evidence-backed traps exist, private -> shared),
// one versioned artifact (the paste pack), one token-usage record.
// Verified live 16 Dec 2026 against the project datapack.
export async function mekoSyncVersion({ handoff, pack, pasteText, meter }) {
  const conversation_id = await mekoConversation();
  const steps = [];
  const msg = await mekoTool("conversation_add_message", {
    conversation_id, agent_id: "contextboardroom",
    input: `Continue "${handoff.title}" (handoff ${handoff.id} v${pack.version}, by ${pack.authorAgent}). Goal: ${pack.goal}`,
    output: `Verdict ${pack.verdict}. ${pack.reason} Next: ${pack.nextSteps.join(" | ") || "none"}`,
    reasoning: pack.trace.slice(pack.traceStart || 0)
      .map((t) => `${t.agent} ${t.action}: ${t.detail}`).join(" "),
  });
  steps.push({ step: "conversation trace", ok: true, id: parseToolJson(msg).message_id || null });

  const mem = await mekoTool("memory_add", {
    conversation_id, agent_id: "contextboardroom",
    text: `ContextBoardroom handoff ${handoff.id} v${pack.version} "${handoff.title}" by ${pack.authorAgent}. ` +
      `Verdict ${pack.verdict}. ${pack.reason} Evidence: ` +
      (pack.evidence.map((e) => `${e.label}: "${e.quote}"`).join(" | ") || "none detected") +
      `. Blockers: ${pack.blockers.join(" | ") || "none"}. Next: ${pack.nextSteps.join(" | ")}`,
  });
  const memoryId = parseToolJson(mem)?.results?.[0]?.id || null;
  steps.push({ step: "memory", ok: true, id: memoryId });

  // Private -> shared only for evidence-backed trap findings.
  if (memoryId && pack.evidence.length) {
    await mekoTool("memory_promote", {
      conversation_id, agent_id: "contextboardroom", memory_ids: [memoryId],
    });
    steps.push({ step: "promoted to shared memory", ok: true, id: memoryId });
  }

  const art = await mekoTool("artifact_put", {
    conversation_id, agent_id: "contextboardroom",
    filename: `contextboardroom-${handoff.id}-v${pack.version}.md`,
    content_type: "text/markdown",
    content_base64: Buffer.from(pasteText, "utf8").toString("base64"),
  });
  steps.push({ step: "versioned artifact", ok: true, id: parseToolJson(art).artifact_id || null });

  await mekoTool("track_token_usage", {
    conversation_id, name: "contextboardroom-handoff",
    input_tokens: meter.packTokens, output_tokens: 0,
    total_tokens: meter.packTokens, model: "deterministic-rules",
  });
  steps.push({ step: "token usage", ok: true, id: null });
  return { conversationId: conversation_id, steps };
}

// Recall returns plain hits the UI can show, never raw MCP payloads.
export async function mekoRecallHits(query) {
  const raw = parseToolJson(await mekoRecall(query));
  const mem = raw?.results?.memory || raw?.results || [];
  return (Array.isArray(mem) ? mem : []).slice(0, 5).map((m) => ({
    id: m.id || null,
    text: String(m.memory || m.text || "").slice(0, 300),
  })).filter((m) => m.text);
}

// The user's Meko workspaces (datapacks), read live from REST when a key is
// present. Verified for the project owner 16 Dec 2026: contextbaton (active, datapack name unchanged)
// + meko_default_datapack, both owner grant.
export async function mekoWorkspaces() {
  const res = await fetch(`${REST_URL}/datapacks?limit=100`, {
    headers: { "Authorization": `Bearer ${process.env.MEKO_API_KEY}`,
      "User-Agent": "contextboardroom/1.0" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Meko datapacks failed: HTTP ${res.status}`);
  const body = await res.json();
  const items = body?.data?.items || [];
  return items.map((d) => ({
    name: d.datapack_name, id: d.datapack_id, grant: d.grant,
    active: d.datapack_id === DATAPACK_ID,
  }));
}
export const KNOWN_WORKSPACES = [
  { name: "contextbaton", id: DATAPACK_ID, grant: "owner", active: true },
  { name: "meko_default_datapack", id: "888bbff4-7a70-4034-95d6-6bfe5e4f67dc", grant: "owner", active: false },
];

// Team Room sync: one conversation turn (meeting trace), one memory
// (combined result + your decision), promote only evidence-backed traps,
// one versioned artifact (meeting pack), one token-usage record.
export async function mekoSyncMeeting({ meeting, packText }) {
  const conversation_id = await mekoConversation();
  const steps = [];
  const msg = await mekoTool("conversation_add_message", {
    conversation_id, agent_id: "contextboardroom",
    input: `Team task "${meeting.title}" (meeting ${meeting.id} round ${meeting.round}). Brief: ${meeting.brief.slice(0, 500)}`,
    output: `Verdict ${meeting.verdict}. ${meeting.combined} Status: ${meeting.status}.`,
    reasoning: meeting.trace.map((t) => `${t.agent} ${t.action}: ${t.detail}`).join(" ").slice(0, 4000),
  });
  steps.push({ step: "meeting trace", ok: true, id: parseToolJson(msg).message_id || null });
  const mem = await mekoTool("memory_add", {
    conversation_id, agent_id: "contextboardroom",
    text: `ContextBoardroom meeting ${meeting.id} "${meeting.title}" round ${meeting.round}. ` +
      `Verdict ${meeting.verdict}. Lanes: ` +
      meeting.lanes.map((l) => `${l.agent} (${l.role}) ${l.status}`).join(", ") +
      `. Combined: ${meeting.combined} Decision: ${meeting.decision ? meeting.decision.decision : "awaiting decision"}.`,
  });
  const memoryId = parseToolJson(mem)?.results?.[0]?.id || null;
  steps.push({ step: "memory", ok: true, id: memoryId });
  if (memoryId && meeting.evidence.length) {
    await mekoTool("memory_promote", { conversation_id, agent_id: "contextboardroom", memory_ids: [memoryId] });
    steps.push({ step: "promoted to shared memory", ok: true, id: memoryId });
  }
  const art = await mekoTool("artifact_put", {
    conversation_id, agent_id: "contextboardroom",
    filename: `contextboardroom-${meeting.id}-round${meeting.round}.md`,
    content_type: "text/markdown",
    content_base64: Buffer.from(packText, "utf8").toString("base64"),
  });
  steps.push({ step: "versioned artifact", ok: true, id: parseToolJson(art).artifact_id || null });
  const total = Object.values(meeting.tokensByAgent || {}).reduce((a, b) => a + b, 0);
  await mekoTool("track_token_usage", {
    conversation_id, name: "contextboardroom-meeting",
    input_tokens: total, output_tokens: 0, total_tokens: total, model: "deterministic-rules",
  });
  steps.push({ step: "token usage", ok: true, id: null });
  return { conversationId: conversation_id, steps };
}
