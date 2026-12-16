import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { agentConnections, AGENT_CONNECTIONS, demoModeEnabled, applyDemoTokenSamples, normalizeAgentEnabled } from "../lib/connect.js";

test("connect catalog covers all team agents with honest methods", () => {
  assert.deepEqual(AGENT_CONNECTIONS.map(c => c.agent),
    ["Claude","ChatGPT","Gemini","DeepSeek","Cursor","Codex"]);
  const rows = agentConnections({}, false);
  assert.ok(rows.every(r => r.status === "Not connected"));
  assert.ok(rows.every(r => r.methods.some(m => m.id === "paste-pack" && m.state === "ready")));
  assert.ok(rows.every(r => r.url.startsWith("https://")));
});

test("env key detection connects without exposing the value", () => {
  const rows = agentConnections({ ANTHROPIC_API_KEY: "secret-value", GEMINI_API_KEY: "x" }, true);
  const claude = rows.find(r => r.agent === "Claude");
  assert.equal(claude.status, "Connected");
  assert.match(claude.connectedVia, /API key/);
  assert.ok(!JSON.stringify(rows).includes("secret-value"));
  assert.equal(rows.find(r => r.agent === "Gemini").status, "Connected");
  assert.equal(rows.find(r => r.agent === "DeepSeek").status, "Not connected");
  assert.ok(claude.methods.some(m => m.id === "mcp" && m.state === "ready"));
});

test("v35 agents are visible one by one with switches, nothing hidden", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(html, /Connect your agents/);
  assert.match(html, /\$\{n\}\/\$\{rows\.length\} agents connected/);
  assert.match(html, /orange frame = switch on \+ role assigned/);
  assert.match(html, /data-select-agent/);
  assert.match(html, /aria-pressed="\$\{active\}"/);
  assert.match(html, /conn-row \$\{active \? "active" : "inactive"\}/);
  assert.match(html, /data-agent-switch/);
  assert.match(html, /role="switch"[\s\S]*?connection on or off/);
  assert.match(html, /\/api\/connections/);
  assert.match(html, /No fake login/);
  assert.match(html, /drawerConnectPanel/);
  // Switches are not hidden behind an expandable summary any more.
  assert.doesNotMatch(html, /connectExpanded|data-connect-summary|Show agents|Hide agents/);
  assert.doesNotMatch(html, /Sign in with (Claude|ChatGPT|Google)/);
});

test("v25 agent switch off means Off, token numbers only for on/connected", () => {
  const rows = agentConnections({ ANTHROPIC_API_KEY: "x" }, false, false,
    { Claude: false });
  const claude = rows.find(r => r.agent === "Claude");
  assert.equal(claude.available, true);
  assert.equal(claude.enabled, false);
  assert.equal(claude.status, "Off");
  assert.equal(claude.connectedVia, null);
  assert.deepEqual(normalizeAgentEnabled({ Claude: false, Nope: false }),
    { Claude: false, ChatGPT: true, Gemini: true, DeepSeek: true, Cursor: true, Codex: true });
  const demoOff = agentConnections({}, false, true, { Gemini: false })
    .find(r => r.agent === "Gemini");
  assert.equal(demoOff.status, "Off");
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(html, /Token numbers appear only for agents that are on and connected/);
  assert.match(html, /\$\{on && t \?/);
  assert.match(html, /not provider credit, balance, or quota/);
  assert.doesNotMatch(html, /Agent tokens · measured \/ budget/);
  assert.doesNotMatch(html, /drawerTokenRows|id="tokenRows"/);
});

test("demo mode is explicit, labelled sample, and off by default", () => {
  assert.equal(demoModeEnabled({}, []), false);
  assert.equal(demoModeEnabled({ CONTEXTBATON_DEMO: "0" }, []), false);
  assert.equal(demoModeEnabled({ CONTEXTBATON_DEMO: "1" }, []), true);
  assert.equal(demoModeEnabled({}, ["node", "server.js", "--demo"]), true);
  const rows = agentConnections({}, false, true);
  assert.ok(rows.every(r => r.status === "Connected" && r.sample === true));
  assert.ok(rows.every(r => /Sample connection \(demo mode\)/.test(r.connectedVia)));
  assert.ok(rows.every(r => r.methods.some(m => m.state === "sample" &&
    /no real provider account is connected/.test(m.detail))));
  const real = agentConnections({ ANTHROPIC_API_KEY: "x" }, false, true)
    .find(r => r.agent === "Claude");
  assert.equal(real.sample, false);
  const tokens = applyDemoTokenSamples([
    { agent: "Claude", used: 0, budget: 10000, percent: 0 },
    { agent: "Cursor", used: 0, budget: 10000, percent: 0 },
  ]);
  assert.ok(tokens.every(r => r.sample && r.used > 0 && r.percent > 0));
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(html, /DEMO MODE/);
  assert.match(html, /Sample connections for video only/);
  assert.match(html, /Connected · demo/);
  assert.match(html, /DEMO MODE sample connections/);
});

test("v27 agent details open from the info button, with no How button", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(html, /class="conn-info-btn" data-connect=/);
  assert.match(html, /class="conn-select" data-select-agent=/);
  assert.match(html, /connection details/);
  assert.match(html, /data-agent-switch/);
  assert.doesNotMatch(html, /conn-btn|open How|\$\{open \? "Hide" : "How"\}/);
});
