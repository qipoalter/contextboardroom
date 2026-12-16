// Agent connection catalog. Honest by design: ContextBoardroom never fakes a
// provider OAuth/login. An agent is "Connected" only when its API key is
// present in the server environment (value never read into output), or it
// can use the shared Meko datapack through MCP / a paste pack.
export const AGENT_CONNECTIONS = [
  { agent: "Claude", env: ["ANTHROPIC_API_KEY"], mcp: true,
    url: "https://console.anthropic.com/settings/keys",
    steps: "Create an Anthropic API key, set ANTHROPIC_API_KEY in the server environment, then restart ContextBoardroom. Or add the Meko MCP datapack in your Claude tool, or paste a pack into chat." },
  { agent: "ChatGPT", env: ["OPENAI_API_KEY"], mcp: true,
    url: "https://platform.openai.com/api-keys",
    steps: "Create an OpenAI API key, set OPENAI_API_KEY in the server environment, then restart ContextBoardroom. Or paste a pack into ChatGPT and import the edited pack back." },
  { agent: "Gemini", env: ["GEMINI_API_KEY", "GOOGLE_API_KEY"], mcp: true,
    url: "https://aistudio.google.com/apikey",
    steps: "Create a Gemini API key in Google AI Studio, set GEMINI_API_KEY (or GOOGLE_API_KEY) in the server environment, then restart. Or paste a pack into Gemini." },
  { agent: "DeepSeek", env: ["DEEPSEEK_API_KEY"], mcp: false,
    url: "https://platform.deepseek.com/api_keys",
    steps: "Create a DeepSeek API key, set DEEPSEEK_API_KEY in the server environment, then restart ContextBoardroom. Or paste a pack into DeepSeek chat." },
  { agent: "Cursor", env: ["CURSOR_API_KEY"], mcp: true,
    url: "https://cursor.com",
    steps: "Add the Meko MCP datapack in Cursor settings so it reads shared memory directly. CURSOR_API_KEY in the server environment is detected here, never shown." },
  { agent: "Codex", env: ["OPENAI_API_KEY"], mcp: true,
    url: "https://platform.openai.com/api-keys",
    steps: "Sign in to Codex in its own tool, or set OPENAI_API_KEY in the server environment and restart. Add the Meko MCP datapack so Codex reads the same memory." },
];

// Explicit local demo mode for recording only. It is off by default and
// must be switched on with CONTEXTBOARDROOM_DEMO=1 (or --demo). Sample rows are
// labelled in the API and UI; they never claim a real provider account.
export function demoModeEnabled(env = process.env, argv = process.argv) {
  const flag = String(env.CONTEXTBOARDROOM_DEMO || env.CONTEXTBATON_DEMO || "").trim().toLowerCase();
  return ["1", "true", "yes", "on"].includes(flag) || argv.includes("--demo");
}

export const DEMO_TOKEN_SAMPLES = {
  Claude: 926, ChatGPT: 845, Gemini: 904, DeepSeek: 917,
  Cursor: 412, Codex: 386,
};

export function applyDemoTokenSamples(rows) {
  return rows.map((r) => {
    const sample = DEMO_TOKEN_SAMPLES[r.agent] || 0;
    const used = Math.max(Number(r.used || 0), sample);
    return { ...r, used, sample: true,
      percent: r.budget ? Math.min(100, Math.round((used / r.budget) * 100)) : 0 };
  });
}

export function normalizeAgentEnabled(value) {
  const out = {};
  for (const c of AGENT_CONNECTIONS)
    out[c.agent] = typeof value?.[c.agent] === "boolean" ? value[c.agent] : true;
  return out;
}

export function agentConnections(env = process.env, mekoOn = false, demoMode = false,
  enabledValue = null) {
  const enabledMap = normalizeAgentEnabled(enabledValue);
  return AGENT_CONNECTIONS.map((c) => {
    const envName = c.env.find((name) => Boolean(env[name])) || null;
    const sample = Boolean(demoMode && !envName);
    const available = Boolean(envName || sample);
    const enabled = enabledMap[c.agent];
    const methods = [
      { id: "api-key", label: "API key (server environment)",
        state: envName ? "connected" : sample ? "sample" : "not-connected",
        detail: envName ? `${envName} is set on the server. Value is never shown.`
          : sample ? "DEMO MODE sample connection for video only — no real provider account is connected."
          : `Set ${c.env.join(" or ")} in secure storage / environment, then restart.` },
      ...(c.mcp ? [{ id: "mcp", label: "Meko MCP datapack",
        state: mekoOn ? "ready" : "needs-meko-key",
        detail: mekoOn
          ? "Add https://mcp.mekodata.ai/mcp in the agent tool to read the shared datapack."
          : "Set MEKO_API_KEY on the server first, then add https://mcp.mekodata.ai/mcp in the agent tool." }] : []),
      { id: "paste-pack", label: "Paste pack", state: "ready",
        detail: "Copy a pack from any work item, paste it into the agent chat, import the edited pack back. No account link needed." },
    ];
    return { agent: c.agent, url: c.url, steps: c.steps, sample,
      available, enabled,
      status: available && enabled ? "Connected"
        : available ? "Off" : "Not connected",
      connectedVia: available && enabled
        ? envName ? "API key in server environment"
          : "Sample connection (demo mode)"
        : null,
      methods };
  });
}
