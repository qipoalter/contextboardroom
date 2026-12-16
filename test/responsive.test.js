import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const mobile = html.slice(html.indexOf("@media(max-width:860px)"),
  html.indexOf("@media (prefers-reduced-motion: reduce)"));

test("responsive: team rail moves below on tablet, desktop shows all", () => {
  assert.match(html, /.team-rail\{grid-column:1\/-1/);
  const beforeMobile = html.slice(0, html.indexOf("@media(max-width:860px)"));
  assert.ok(!/#wsFold,#botsFold/.test(beforeMobile),
    "secondary sections must not be hidden outside the mobile query");
});

test("mobile v35: one flow, archive tab, bots in secondary menu, no fold buttons", () => {
  assert.ok(!html.includes("fold-toggle"), "no Show/Hide fold buttons anywhere");
  assert.ok(!html.includes("initMobileFolds"), "no fold JavaScript");
  for (const sel of ["#wsFold", ".ws-rail .attrib", "#tagFold",
    ".team-rail"]) {
    assert.ok(mobile.includes(sel), sel + " hidden on mobile");
  }
  // v37: Team/Solo choice once at the top beside Memory archive;
  // Bots & tools lives in the secondary More menu / mobile drawer.
  for (const id of ["topNav", "tab-archive",
    "teamPanel", "archivePanel", "toolsPanel", "toolsMenuBtn", "drawerToolsBtn"]) {
    assert.ok(html.includes(`id="${id}"`), id + " present");
  }
  assert.ok(!html.includes('id="tab-tools"'), "no Bots & tools tab in main header");
  assert.match(html, /class="secondary-menu" aria-label="More"/);
  assert.match(html, /function setTab\(name\)/);
  assert.match(mobile, /\.tabs\{flex-wrap:nowrap;overflow-x:auto/);
  assert.match(mobile, /display:none!important/);
  // Core stays: Ask, plus button, work cards with Check details.
  assert.match(html, /Ask me anything about a project or problem/);
  assert.match(html, /id="plusBtn"/);
  assert.match(html, /id="cards"/);
  assert.match(html, /Check details/);
  assert.ok(!/#cardsFold[^{]*\{[^}]*display:none/.test(mobile),
    "work list must stay visible on mobile");
});

test("mobile v17: compact — hints, chips, card small print hidden", () => {
  assert.match(mobile, /\.suggest\{display:none!important\}/);
  assert.match(mobile, /\.card \.sum,\.card \.progress,\.card \.meta,\.card \.path\{display:none!important\}/);
  assert.match(mobile, /\.card \.next\{[^}]*white-space:nowrap[^}]*text-overflow:ellipsis/);
  assert.match(mobile, /h1\{font-size:25px/);
  // Desktop keeps the full card: small print only hidden in mobile query.
  const beforeMobile = html.slice(0, html.indexOf("@media(max-width:860px)"));
  assert.ok(!/\.card \.sum[^{]*\{[^}]*display:none/.test(beforeMobile));
  assert.ok(!/\.suggest\{display:none/.test(beforeMobile));
});

test("mobile v18: hamburger drawer with workspace, agents, tokens, bots", () => {
  assert.match(html, /id="menuBtn"[^>]*aria-haspopup="dialog"[^>]*aria-controls="mobileDrawer"/);
  assert.match(html, /☰/);
  assert.match(html, /id="mobileDrawer" role="dialog" aria-modal="true"/);
  for (const id of ["drawerWsList", "drawerAgentChips", "drawerConnectPanel", "drawerRailFoot",
    "drawerBotList", "drawerCloseBtn", "drawerBackdrop"]) {
    assert.ok(html.includes(`id="${id}"`), id + " in drawer");
  }
  assert.match(html, /function renderDrawer\(\)/);
  assert.match(html, /data-drawer-agent/);
  assert.match(html, /data-drawer-bot/);
  assert.match(html, /in the room|aria-pressed/);
  // Hamburger + drawer only exist visually on mobile; desktop unchanged.
  const beforeMobile = html.slice(0, html.indexOf("@media(max-width:860px)"));
  assert.match(html, /\.menu-btn\{display:none\}/);
  assert.match(html, /\.drawer,\.drawer-backdrop\{display:none\}/);
  assert.match(mobile, /\.menu-btn\{display:grid/);
  assert.match(mobile, /\.drawer\{display:flex[\s\S]*?transform:translateX\(-105%\)/);
  assert.match(mobile, /\.drawer\.open\{transform:none\}/);
});

test("v19/v71: creator credit in brand, mobile drawer, and left attribution (no footer)", () => {
  assert.match(html, /class="brand-copy"[\s\S]*?class="name">ContextBoardroom<\/span>[\s\S]*?class="creator-credit"[^>]*>by Qipo Alter<\/span>/);
  assert.match(html, /class="drawer-credit">ContextBoardroom by Qipo Alter/);
  assert.doesNotMatch(html, /<footer>/);
  assert.match(html, /class="attrib">[\s\S]*?by Qipo Alter/);
  assert.match(html, /\.creator-credit\{[^}]*color:#ffb59f/);
  assert.match(mobile, /\.creator-credit\{font-size:9\.5px/);
  assert.ok(!/\.creator-credit[^{]*\{[^}]*display:none/.test(mobile),
    "creator credit must stay visible on mobile");
});

test("v25/v71: attribution once in left rail, rail foot quota only, no fake data sources", () => {
  assert.match(html, /class="rail-foot" id="railFoot"/);
  assert.match(html, /class="rail-foot" id="drawerRailFoot"/);
  assert.match(html, /Meko by YugabyteDB/);
  assert.match(html, /[Pp]resented by Yugabyte/);
  assert.match(html, /host platform/);
  assert.match(html, /ContextBoardroom by Qipo Alter/);
  assert.match(html, /not endorsed by them/);
  assert.match(html, /href="https:\/\/mekodata\.ai"/);
  assert.match(html, /hackerearth\.com\/lp\/challenges\/contextcon/);
  assert.doesNotMatch(html, /CoinGecko|DexScreener/i);
  assert.doesNotMatch(html, /class="credits"|class="tokens"/);
  assert.match(html, /One memory\. Every agent\. One decision\. More efficient\./);
  assert.doesNotMatch(html, /Every agent runs/);
});

test("v49/v70: tagline lives in one center headline, not duplicated above it or in the agents rail", () => {
  const railStart = html.indexOf('<aside class="team-rail"');
  const railEnd = html.indexOf("</aside>", railStart);
  assert.ok(railStart >= 0 && railEnd > railStart, "agents rail exists");
  const rail = html.slice(railStart, railEnd);
  assert.doesNotMatch(rail, /One memory/i, "no tagline duplicate in the right rail");
  assert.match(html, /<h1>One memory\. Every agent\. <em>One decision\.<\/em><\/h1>/);
  assert.doesNotMatch(html, /class="eyebrow"/, "no duplicated eyebrow tagline above the headline");
});
