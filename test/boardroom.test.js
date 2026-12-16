import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzePlain } from "../lib/core.js";
import { TEAM_ROLES, ROLE_OPTIONS, normalizeAssignments, detectTaskRoles, TASK_ROLE_PRESETS, makeMeeting, decideMeeting, meetingPack,
  normalizeAttachments, attachmentContext, addMeetingNote, titleFromBrief, summarizeMeeting } from "../lib/boardroom.js";
import { agentConnections } from "../lib/connect.js";
import { LocalStore } from "../lib/store.js";
import { createApp } from "../server.js";

const brief = "Using the attached RoomPilot pilot report, decide whether we invite the next 300 waitlist users this Friday. Fix the payment-retry risk first, then bring me one combined go/no-go plan to approve.";
const pilotReport = readFileSync(new URL("../fixtures/roompilot-pilot-report.md", import.meta.url), "utf8");
const pilotAttachment = [{ kind: "text", name: "roompilot-pilot-report.md", size: pilotReport.length, text: pilotReport }];
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");

test("team roles: six agents, no Hermes, lanes by specialty", () => {
  assert.deepEqual(TEAM_ROLES.map((r) => r.agent),
    ["DeepSeek", "Claude", "ChatGPT", "Gemini", "Cursor", "Codex"]);
  assert.match(TEAM_ROLES[0].role, /Risk/);
  assert.match(TEAM_ROLES[1].role, /Solution/);
  assert.match(TEAM_ROLES[2].role, /Build/);
  assert.match(TEAM_ROLES[3].role, /Test/);
  assert.doesNotMatch(JSON.stringify(TEAM_ROLES) + html, /Hermes/);
});

test("meeting default: not-connected lanes wait, nothing claimed done", () => {
  const m = makeMeeting({ title: "RoomPilot pilot decision", brief,
    analysis: analyzePlain(brief, { title: "RoomPilot pilot decision" }), matches: [],
    connections: agentConnections({}, false, false), demoMode: false });
  assert.equal(m.lanes.length, 6);
  assert.ok(m.lanes.every((l) => l.status === "waiting connection" && l.tokens === 0));
  assert.equal(m.status, "waiting connection");
  assert.match(m.combined, /nothing is claimed done/);
  assert.equal(m.trace[0].agent, "You");
});

test("meeting demo: sample lanes done, corrections, tokens, combined", () => {
  const m = makeMeeting({ title: "RoomPilot pilot decision", brief,
    analysis: analyzePlain(brief, { title: "RoomPilot pilot decision" }), matches: [],
    connections: agentConnections({}, false, true), demoMode: true });
  assert.ok(m.lanes.every((l) => l.status === "done" && l.sample && l.tokens > 0));
  assert.ok(m.corrections.length >= 2);
  assert.match(m.combined, /6\/6 lanes done.*DEMO MODE sample/);
  assert.equal(m.status, "awaiting your decision");
  assert.ok(Object.values(m.tokensByAgent).every((n) => n > 0));
  const pack = meetingPack(m);
  assert.match(pack, /ContextBoardroom meeting/);
  assert.match(pack, /One memory\. Every agent\. One decision\. More efficient\./);
  assert.doesNotMatch(pack, /ContextBaton|Hermes|\bCEO\b/);
  assert.match(pack, /## Your brief/);
  assert.match(pack, /## Your decision/);
});

test("manual roles: preset default, custom roles, Off lane, instruction saved", () => {
  assert.deepEqual(ROLE_OPTIONS.map((r) => r.role),
    ["Risk & traps", "Solution design", "Build", "Test & continue",
     "Edit in editor", "Edit & review", "Research", "Support", "Operations",
     "Places & itinerary", "Budget & links", "Risk & review",
     "Policy & risk", "Draft reply", "Tone & escalation review",
     "Sources & evidence", "Compare & recommend", "Risks & costs",
     "Verify vendor", "Evidence & decision", "Alternatives & links",
     "Plan & checklist", "Comms & schedule", "Monitor & report",
     "Plan & structure", "Draft & build", "Off"]);
  assert.deepEqual(normalizeAssignments(undefined).map((a) => a.role),
    TEAM_ROLES.map((r) => r.role));
  const m = makeMeeting({ title: "Vendor review", brief,
    analysis: analyzePlain(brief, { title: "Vendor review" }), matches: [],
    connections: agentConnections({}, false, true), demoMode: true,
    assignments: [
      { agent: "Claude", role: "Research", instruction: "Compare three vendors." },
      { agent: "Cursor", role: "Off" },
      { agent: "Gemini", role: "Support", instruction: "Draft the reply." },
    ] });
  const lane = (agent) => m.lanes.find((l) => l.agent === agent);
  assert.equal(lane("Claude").role, "Research");
  assert.match(lane("Claude").contribution, /Compare options.*primary sources.*Your instruction: Compare three vendors\./);
  assert.equal(lane("Cursor").status, "off");
  assert.equal(lane("Cursor").tokens, 0);
  assert.equal(lane("DeepSeek"), undefined); // omitted agent never refilled from preset
  assert.equal(m.lanes.length, 3);
  assert.match(m.combined, /2\/2 lanes done/);
  assert.equal(m.assignments.find((a) => a.agent === "Gemini").instruction, "Draft the reply.");
  assert.match(m.trace[0].detail, /Claude: Research \(instruction: Compare three vendors\.\)/);
  assert.match(m.trace[0].detail, /Cursor: Off/);
  const pack = meetingPack(m);
  assert.match(pack, /## Assignments/);
  assert.match(pack, /- Claude: Research — instruction: Compare three vendors\./);
  assert.match(pack, /- Cursor · Off · off/);
  // revise returns a revised result; Off stays off, done lanes stay done
  decideMeeting(m, { decision: "revise", note: "More evidence." });
  assert.equal(lane("Cursor").status, "off");
  assert.equal(lane("Claude").status, "done");
  assert.match(lane("Claude").contribution, /Revision round 2 addressed: More evidence\./);
  assert.match(m.combined, /Revised team result \(round 2/);
  assert.equal(m.status, "awaiting your decision");
});

test("manual roles validation: unknown, duplicate, all-Off rejected", () => {
  assert.throws(() => normalizeAssignments([{ agent: "Hermes", role: "Build" }]), /Unknown agent/);
  assert.throws(() => normalizeAssignments([{ agent: "Claude", role: "Boss" }]), /Unknown role/);
  assert.throws(() => normalizeAssignments([
    { agent: "Claude", role: "Build" }, { agent: "Claude", role: "Research" }]), /assigned twice/);
  assert.throws(() => normalizeAssignments(
    TEAM_ROLES.map((r) => ({ agent: r.agent, role: "Off" }))), /at least one agent role/);
  assert.throws(() => normalizeAssignments("Claude"), /must be a list/);
  assert.throws(() => normalizeAssignments([{ agent: "Claude", role: "Build", instruction: 7 }]),
    /must be text/);
  assert.equal(normalizeAssignments([{ agent: "Claude", role: "Build",
    instruction: "x".repeat(900) }])[0].instruction.length, 500);
});

test("approve decision and revise returns revised result with trace", () => {
  const m = makeMeeting({ title: "RoomPilot pilot decision", brief,
    analysis: analyzePlain(brief, { title: "RoomPilot pilot decision" }), matches: [],
    connections: agentConnections({}, false, true), demoMode: true });
  decideMeeting(m, { decision: "revise", note: "Add empty-row tests." });
  assert.equal(m.round, 2);
  assert.equal(m.status, "awaiting your decision");
  assert.ok(m.lanes.every((l) => l.status === "done"));
  assert.match(m.combined, /Revised team result \(round 2[\s\S]*Revision addressed: Add empty-row tests\./);
  assert.ok(m.trace.some((t) => t.action === "requested revision"));
  assert.ok(m.trace.some((t) => t.action === "revised result"));
  assert.equal(m.revisionHistory.length, 1);
  decideMeeting(m, { decision: "approve", note: "Ship it." });
  assert.equal(m.status, "approved");
  assert.ok(m.trace.some((t) => t.agent === "You" && t.action === "approved"));
  assert.throws(() => decideMeeting(m, { decision: "maybe" }), /approve or revise/);
});

test("rename surface: boardroom + natural decision language in UI and README", () => {
  assert.match(html, /ContextBoardroom — One memory\. Every agent\. One decision\. More efficient\./);
  assert.match(html, /Team Room — you decide/);
  assert.match(html, /Your agents, working as one team/);
  assert.match(html, /Your task — message your team…/);
  assert.match(html, /Assign to the team/);
  assert.match(html, /composer-roles-head/);
  assert.match(html, /Auto-assign roles/);
  assert.match(html, /Reset preset/);
  assert.match(html, /data-role-agent/);
  assert.match(html, /data-instruction-agent/);
  // v34: chat flow — timeline above, composer below; old work in archive tab.
  assert.ok(html.indexOf('class="chat-timeline" id="meetingBox"') <
    html.indexOf('id="meetingForm" class="chat-composer"'),
    "timeline renders above the composer");
  assert.match(html, /Chat with your team/);
  assert.match(html, /tap to change/);
  assert.match(html, /class="role-select"/);
  assert.match(html, /Memory archive/);
  assert.match(html, /Bots &amp; tools/);
  assert.ok(html.indexOf('id="teamPanel"') < html.indexOf('id="archivePanel"'),
    "team flow comes before the archive");
  assert.ok(html.indexOf("Combined team result") < html.indexOf("Agent lanes — who did what"),
    "combined result renders before lane detail");
  assert.doesNotMatch(html, /class="themes"/);
  assert.match(html, /collectAssignments/);
  assert.match(html, /Approve decision/);
  assert.match(html, /Request revision/);
  assert.doesNotMatch(html + readme, /\bCEO\b|I am CEO|My agents are the team/);
  assert.doesNotMatch(html, /ContextBaton/);
  assert.match(readme, /# ContextBoardroom/);
  assert.match(readme, /One memory\. Every agent\. One decision\. More efficient\./);
  assert.doesNotMatch(readme, /ContextBaton/);
});

test("API: user assigns meeting, decides, state carries it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cbr-"));
  const store = new LocalStore(join(dir, "store.json"));
  const server = createApp(store);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body) => fetch(base + path, { method: "POST",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  try {
    const created = await (await post("/api/meetings",
      { title: "Launch the app safely", brief })).json();
    assert.equal(created.meeting.lanes.length, 6);
    assert.match(created.meeting.pack, /ContextBoardroom meeting/);
    const decided = await (await post(`/api/meetings/${created.meeting.id}/decide`,
      { decision: "approve", note: "Go." })).json();
    assert.equal(decided.meeting.status, "approved");
    const bad = await post(`/api/meetings/${created.meeting.id}/decide`, { decision: "x" });
    assert.equal(bad.status, 400);
    const empty = await post("/api/meetings", { title: "x", brief: " " });
    assert.equal(empty.status, 400);
    const manual = await (await post("/api/meetings", { title: "Manual roles", brief,
      assignments: [{ agent: "ChatGPT", role: "Operations", instruction: "Run the checklist." },
        { agent: "Codex", role: "Off" }] })).json();
    assert.equal(manual.meeting.lanes.find((l) => l.agent === "ChatGPT").role, "Operations");
    assert.equal(manual.meeting.lanes.find((l) => l.agent === "Codex").status, "off");
    assert.match(manual.meeting.pack, /## Assignments/);
    const badRole = await post("/api/meetings", { title: "x", brief,
      assignments: [{ agent: "Claude", role: "Boss" }] });
    assert.equal(badRole.status, 400);
    const allOff = await post("/api/meetings", { title: "x", brief,
      assignments: TEAM_ROLES.map((r) => ({ agent: r.agent, role: "Off" })) });
    assert.equal(allOff.status, 400);
    const state = await (await fetch(base + "/api/state")).json();
    assert.equal(state.meetings.length, 2);
    assert.equal(state.teamRoles.length, 6);
    assert.equal(state.roleOptions.length, 27);
    assert.equal(state.vacationRoles.length, 3);
    // persisted across store reload
    const reloaded = new LocalStore(join(dir, "store.json"));
    assert.ok(reloaded.listMeetings().some((m) => m.status === "approved"));
    assert.ok(reloaded.listMeetings().some((m) =>
      m.assignments?.some((a) => a.agent === "Codex" && a.role === "Off")));
  } finally { server.close(); }
});

test("v32 attachments: validated, text joins context, media preview-only", () => {
  const attached = normalizeAttachments([
    { kind: "text", name: "roompilot-pilot-report.md", size: 20, text: "Pilot Friday, next 300 waitlist users." },
    { kind: "picture", name: "shot.png", size: 100, text: "must be dropped" },
    { kind: "video", name: "demo.mp4", size: 200 },
  ]);
  assert.equal(attached[1].text, undefined);
  assert.match(attachmentContext(attached), /roompilot-pilot-report\.md/);
  assert.throws(() => normalizeAttachments([{ kind: "exe", name: "x", size: 1 }]), /Unknown attachment kind/);
  assert.throws(() => normalizeAttachments(Array.from({ length: 13 },
    (_, i) => ({ kind: "file", name: "f" + i, size: 1 }))), /At most 12/);
  assert.throws(() => normalizeAttachments([
    { kind: "text", name: "a.txt", size: 1, text: "x".repeat(60_001) },
    { kind: "text", name: "b.txt", size: 1, text: "y".repeat(60_001) },
  ]), /120 KB/);
  const m = makeMeeting({ title: "RoomPilot pilot decision", brief, attachments: attached,
    autoAssign: false,
    assignments: [{ agent: "Claude", role: "Launch captain", description: "Own the Friday launch checklist." },
      { agent: "Gemini", role: "Test & continue" }],
    analysis: analyzePlain(brief, { title: "RoomPilot pilot decision" }), matches: [],
    connections: agentConnections({}, false, true), demoMode: true });
  assert.equal(m.autoAssign, false);
  assert.match(m.combined, /roompilot-pilot-report\.md \(text, text in task context\)/);
  assert.match(m.combined, /demo\.mp4 \(video, preview only, not analyzed\)/);
  assert.match(m.trace[0].detail, /roles set manually/);
  const pack = meetingPack(m);
  assert.match(pack, /## Attachments/);
  assert.match(pack, /## Assignments \(set manually\)/);
  assert.doesNotMatch(pack, /must be dropped/);
});

test("v32 follow-up note: + note/attachment appends to meeting, trace, pack", () => {
  const m = makeMeeting({ title: "RoomPilot pilot decision", brief,
    analysis: analyzePlain(brief, { title: "RoomPilot pilot decision" }), matches: [],
    connections: agentConnections({}, false, true), demoMode: true });
  assert.equal(m.autoAssign, true);
  addMeetingNote(m, { note: "Also check empty rows.",
    attachments: [{ kind: "picture", name: "bug.png", size: 10 }] });
  assert.equal(m.notes.length, 1);
  assert.equal(m.attachments.length, 1);
  assert.ok(m.trace.some((t) => t.action === "added a follow-up"));
  assert.match(meetingPack(m), /## Follow-up notes/);
  assert.throws(() => addMeetingNote(m, { note: " ", attachments: [] }),
    /Add a note or an attachment/);
});

test("v32 UI: brief + menu, auto-assign switch, result + follow-up", () => {
  for (const id of ["briefPlusBtn", "briefPlusMenu", "briefPictureInput",
    "briefVideoInput", "briefFileInput", "briefFolderInput", "briefAttach",
    "autoRolesSwitch", "followupPlusBtn", "followupNote", "followupAttachBtn"]) {
    assert.ok(html.includes(`id="${id}"`), id + " present");
  }
  assert.match(html, /Add a picture, video, file, or folder to this task/);
  assert.match(html, /accept="video\/\*"/);
  assert.match(html, /Auto-assign roles on or off/);
  assert.match(html, /Add note or attachment/);
  assert.match(html, /taskAttachmentPayload\(briefAttachments\)/);
  assert.ok(html.indexOf('id="briefPlusBtn"') < html.indexOf('id="meetingBrief"'),
    "+ sits with the Brief inputs");
});

test("v33/v39 UI: compact roles, full combined result, Show/Hide details", () => {
  assert.doesNotMatch(html, /Minimalist/);
  assert.match(html, /id="rolesToggle"[\s\S]*?>Edit roles</);
  assert.match(html, /toggle\.textContent = rolesView === "expanded" \? "Hide roles" : "Edit roles"/);
  assert.match(html, /class="role-setup minimal" id="roleSetup"/);
  assert.match(html, /let rolesView = "minimal"/);
  assert.match(html, /id="rolesSummary"/);
  assert.match(html, /\.role-setup\.minimal \.role-setup-head,\.role-setup\.minimal \.role-grid\{display:none\}/);
  assert.match(html, /\.chat-composer\{position:sticky;bottom:14px/);
  assert.match(html, /data-result-details aria-expanded="false" aria-controls="resultDetail">Show details</);
  assert.match(html, /el\.textContent = resultDetailsOpen \? "Hide details" : "Show details"/);
  assert.match(html, /let resultDetailsOpen = false/);
  assert.match(html, /class="result-screen" aria-label="\$\{solo \? "Solo agent result" : "Combined team result"\}"/);
  assert.match(html, /class="result-detail" id="resultDetail" hidden/);
  assert.ok(html.indexOf('resultSummaryHtml(m, solo)') < html.indexOf('id="resultDetail"'),
    "decision summary and cards lead, outside the details area");
  assert.ok(html.indexOf('id="resultDetail"') < html.indexOf('class="full-combined"'),
    "full combined text is folded inside Show details");
  assert.ok(html.indexOf('data-result-details') < html.indexOf('id="resultDetail"'),
    "Show details controls only the detail area below the result");
  assert.ok(html.indexOf('id="resultDetail"') < html.indexOf("<dt>Corrections</dt>"),
    "corrections live inside result details");
  assert.ok(html.indexOf('id="resultDetail"') < html.indexOf("Agent lanes — who did what"),
    "lanes live inside result details");
  assert.match(html, /\.chat-timeline\{overflow-y:auto;overscroll-behavior:contain/);
  assert.match(html, /\.result-screen \.combined p\{max-height:none;overflow:visible;white-space:pre-wrap/);
  assert.match(html, /\.result-screen \.lanes\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(html, /lastRenderedMeetingKey/);
  assert.match(html, /const combinedEl = box\.querySelector\("\.result-summary"\)/);
  assert.match(html, /box\.scrollTop \+=/);
  assert.match(readme, /decision summary — headline, the decision for you, then structured[\s\S]*cards/);
  assert.match(readme, /full combined text stays complete under \*\*Show details\*\*/);
  assert.match(readme, /\*\*Show details \/ Hide details\*\* only reveals/);
});

test("v34 UI: chat timeline above, composer with + and Assign send below", () => {
  assert.match(html, /class="chat-timeline" id="meetingBox"/);
  assert.match(html, /id="meetingForm" class="chat-composer"/);
  assert.ok(html.indexOf('id="meetingBox"') < html.indexOf('id="meetingForm"'),
    "result timeline is above the typing composer");
  assert.ok(html.indexOf('id="roleSetup"') < html.indexOf('class="composer-row"'),
    "roles sit above the composer row, not blocking the timeline");
  assert.ok(html.indexOf('id="briefPlusBtn"') < html.indexOf('id="meetingBrief"'),
    "+ upload sits in the composer");
  assert.ok(html.indexOf('id="meetingBrief"') < html.indexOf('id="meetingBtn"'),
    "Assign/send sits after the brief input");
  assert.match(html, /class="btn send-btn" type="submit" id="meetingBtn"/);
  assert.match(html, /chat-msg user/);
  assert.match(html, /chat-msg team/);
  assert.match(html, /Your agent team · combined result/);
  assert.match(html, /\.chat-composer \.brief-menu\{top:auto;bottom:calc\(100% \+ 10px\)\}/);
  assert.match(readme, /chat/i);
});

test("v35 UI: bots secondary, visible agent switches, bigger chat screen", () => {
  assert.ok(!html.includes('id="tab-tools"'), "Bots & tools is not a main header tab");
  assert.match(html, /id="toolsMenuBtn"/);
  assert.match(html, /id="drawerToolsBtn"/);
  assert.match(html, /id="toolsBackBtn"/);
  assert.match(html, /data-select-agent/);
  assert.match(html, /orange frame = switch on \+ role assigned/);
  assert.doesNotMatch(html, /Show agents|Hide agents|connectExpanded/);
  assert.match(html, /\.teamroom\{padding:24px;border-radius:26px;height:min\(900px,calc\(100vh - 36px\)\)/);
  assert.match(html, /\.chat-timeline\{gap:20px;margin-top:20px;min-height:0;flex:1;overflow-y:auto/);
  assert.match(html, /\.chat-composer\{position:relative;bottom:auto;flex:none\}/);
  assert.match(html, /\.shell\{grid-template-columns:208px minmax\(0,1fr\) 300px\}/);
  assert.match(html, /\.result-screen \.combined p\{font-size:clamp\(15px,1\.35vw,17px\)/);
});

test("v35 decision buttons only after assign with a combined result awaiting decision", () => {
  assert.match(html, /const awaitingDecision = m\.status === "awaiting your decision" && Boolean\(m\.combined\)/);
  assert.match(html, /decisionBar\.innerHTML = awaitingDecision \?/);
  // Empty state (before assign) renders no decision buttons at all.
  const empty = html.slice(html.indexOf("if (!m) {"), html.indexOf("const awaitingDecision"));
  assert.doesNotMatch(empty, /Approve decision|Request revision|data-decide/);
});

test("v36 solo agent: one lane, one result, honest waiting, pack mode", () => {
  const demo = makeMeeting({ title: "Solo launch", brief, mode: "solo", soloAgent: "Claude",
    analysis: analyzePlain(brief, { title: "Solo launch" }), matches: [],
    connections: agentConnections({}, false, true), demoMode: true });
  assert.equal(demo.mode, "solo");
  assert.equal(demo.soloAgent, "Claude");
  assert.equal(demo.lanes.length, 1);
  assert.equal(demo.lanes[0].agent, "Claude");
  assert.equal(demo.lanes[0].role, "Solution design");
  assert.equal(demo.status, "awaiting your decision");
  assert.match(demo.combined, /Solo result \(1\/1 lane done/);
  assert.deepEqual(demo.corrections, []);
  assert.match(meetingPack(demo), /## Mode: Solo agent — Claude/);
  assert.match(meetingPack(demo), /## Solo result/);
  const waiting = makeMeeting({ title: "Solo launch", brief, mode: "solo", soloAgent: "Gemini",
    analysis: analyzePlain(brief, { title: "Solo launch" }), matches: [],
    connections: agentConnections({}, false, false), demoMode: false });
  assert.equal(waiting.lanes.length, 1);
  assert.equal(waiting.status, "waiting connection");
  assert.match(waiting.combined, /Gemini is not connected/);
  assert.throws(() => makeMeeting({ title: "x", brief, mode: "solo",
    analysis: analyzePlain(brief), matches: [], connections: [] }), /Choose one solo agent/);
  assert.throws(() => makeMeeting({ title: "x", brief, mode: "crowd",
    analysis: analyzePlain(brief), matches: [], connections: [] }), /Mode must be team or solo/);
  const team = makeMeeting({ title: "Team launch", brief,
    analysis: analyzePlain(brief, { title: "Team launch" }), matches: [],
    connections: agentConnections({}, false, true), demoMode: true });
  assert.equal(team.mode, "team");
  assert.equal(team.lanes.length, 6);
});

test("v36 UI: Team / Solo agent mode menu above chat, switches stay visible", () => {
  assert.match(html, /class="mode-menu" role="group" aria-label="Task mode"/);
  assert.match(html, /data-task-mode="team" aria-pressed="true"><svg class="nav-ico"[\s\S]*?Team<\/button>/);
  assert.match(html, /data-task-mode="solo" aria-pressed="false"><svg class="nav-ico"[\s\S]*?Solo agent<\/button>/);
  assert.ok(html.indexOf('class="mode-menu"') < html.indexOf('id="meetingBox"'),
    "mode menu sits above the chat timeline");
  assert.match(html, /id="soloPicker"/);
  assert.match(html, /data-solo-agent/);
  assert.match(html, /Assign to \$\{esc\(currentAgent\)\}/);
  assert.match(html, /mode: taskMode/);
  assert.match(html, /soloAgent: solo \? currentAgent : undefined/);
  assert.match(html, /data-agent-switch/);
  assert.match(readme, /Team \/ Solo agent/);
});

test("v37 UI: mode choice once up top, icon rails, visual result cards", () => {
  // Exactly one Team/Solo choice, in the top nav beside Memory archive.
  assert.equal((html.match(/class="mode-menu"/g) || []).length, 1);
  assert.equal((html.match(/data-task-mode="(team|solo)"/g) || []).length, 2);
  assert.doesNotMatch(html, /id="tab-team"/);
  assert.ok(html.indexOf('class="mode-menu"') < html.indexOf('id="tab-archive"'),
    "Team/Solo choice sits beside Memory archive");
  assert.ok(html.indexOf('id="tab-archive"') < html.indexOf('id="teamPanel"'),
    "top nav sits above the result screen");
  // Either rail collapses to icons for a wide screen; choice persists.
  assert.match(html, /data-rail-toggle="left"/);
  assert.match(html, /data-rail-toggle="right"/);
  assert.match(html, /\.shell\.left-collapsed\.right-collapsed\{grid-template-columns:68px minmax\(0,1fr\) 76px\}/);
  assert.match(html, /cbr-rails/);
  assert.match(html, /#wide/);
  assert.match(html, /conn-initial/);
  // Result is visual cards/status/progress/evidence, not text alone.
  assert.match(html, /class="result-visual"/);
  assert.match(html, /class="progress-ring"/);
  assert.match(html, /class="metric-grid"/);
  assert.match(html, /class="agent-details/);
  assert.match(html, /<dt>Evidence<\/dt>/);
  assert.match(html, /class="lane-meter"/);
  assert.match(html, /lanes done/);
  assert.match(readme, /collapsible icon rail|collapse.*icon/i);
});

test("v38 UI: composer pinned to bottom, timeline scrolls above it", () => {
  assert.match(html, /\.shell\{height:100dvh;min-height:0;overflow:hidden\}/);
  assert.match(html, /\.center\{flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden/);
  assert.match(html, /#teamPanel\{flex:1;min-height:0;display:flex\}/);
  assert.match(html, /\.teamroom\{flex:1;min-height:0;height:auto/);
  assert.match(html, /\.chat-timeline\{flex:1;min-height:0;overflow-y:auto;margin-top:12px\}/);
  assert.match(html, /\.chat-composer\{position:sticky;bottom:0;flex:none;margin-top:12px\}/);
  assert.match(html, /#archivePanel,#toolsPanel\{flex:1;min-height:0;overflow-y:auto/);
  assert.ok(html.indexOf('id="meetingBox"') < html.indexOf('id="meetingForm"'),
    "scrolling timeline stays above the bottom composer");
});

test("v40 UI: team result then decision; agent cards only in Show details", () => {
  const combined = html.indexOf('class="combined"');
  const decide = html.indexOf('id="decisionBar"');
  const details = html.indexOf('id="resultDetail"');
  assert.ok(html.indexOf('id="meetingBox"') < decide, "decision bar outside timeline");
  assert.ok(html.indexOf('id="decisionBar"') < html.indexOf('id="meetingForm"'),
    "decision bar sits directly above the composer");
  assert.ok(decide < details, "decision controls stay outside details");
  for (const marker of ['class="result-visual"', 'class="agent-details', '<dt>Evidence</dt>',
    'class="followup"', "Agent lanes — who did what"]) {
    assert.ok(details < html.indexOf(marker), `${marker} lives only inside Show details`);
  }
  assert.match(readme, /decision bar directly above the composer/);
  assert.match(readme, /per-agent lane details[\s\S]*only inside \*\*Show details\*\*/);
});

test("v41 UI: small room title, Team label, visible Auto-assign switch in composer", () => {
  assert.match(html, /\.teamroom h2\{font-size:17px/);
  assert.match(html, /data-task-mode="team" aria-pressed="true"><svg class="nav-ico"[\s\S]*?Team<\/button>/);
  assert.doesNotMatch(html, />Team task<\/button>/);
  // Switch lives in the always-visible composer head, before the role panel,
  // so it can be pressed without opening Edit roles first.
  const head = html.indexOf('class="composer-roles-head"');
  const sw = html.indexOf('id="autoRolesSwitch"');
  const panel = html.indexOf('id="roleSetup"');
  assert.ok(head < sw && sw < panel, "Auto-assign switch is visible in the composer head");
  assert.equal((html.match(/id="autoRolesSwitch"/g) || []).length, 1);
  assert.match(html, /class="composer-auto"/);
  assert.match(html, /<strong>Auto-assign<\/strong>/);
  assert.match(html, /id="autoRolesState">Off<\/span>/);
  assert.match(html, /stateLabel\.textContent = autoAssignRoles \? "On" : "Off"/);
  assert.match(html, /setRolesView\(autoAssignRoles \? "minimal" : "expanded"\)/);
  assert.match(html, /\.composer-auto \.switch\{width:48px;height:28px/);
  assert.match(readme, /Team \/ Solo agent/);
});

test("v42 title optional: auto title from brief, label clear, details supporting", () => {
  assert.equal(titleFromBrief("Decide the RoomPilot pilot invite. Then post summary."), "Decide the RoomPilot pilot invite");
  assert.match(titleFromBrief("Compare three storage vendors with costed evidence and limits for the team"), /Compare three storage vendors/);
  assert.equal(titleFromBrief("   ", "Team task"), "Team task");
  const m = makeMeeting({ title: "", brief,
    analysis: analyzePlain(brief, {}), matches: [],
    connections: agentConnections({}, false, true), demoMode: true });
  assert.match(m.title, /Using the attached RoomPilot pilot report/);
  assert.doesNotMatch(m.title, /Untitled/);
  const solo = makeMeeting({ brief: "Review the refund ticket policy. Draft reply.",
    mode: "solo", soloAgent: "Claude",
    analysis: analyzePlain(brief, {}), matches: [],
    connections: agentConnections({}, false, true), demoMode: true });
  assert.equal(solo.title, "Review the refund ticket policy");
  assert.doesNotMatch(html, /id="meetingTitle"/);
  assert.doesNotMatch(html, /Title \(optional\)/);
  assert.match(html, /Show details/);
  assert.match(readme, /no title field/);
  assert.match(readme, /derived automatically from your brief/);
});

test("v43 UI: agent lane opens full detail, never DONE-only", () => {
  assert.match(html, /<details class="agent-lane"/);
  assert.match(html, /data-agent-lane=/);
  assert.match(html, /Open lane/);
  assert.match(html, /Tap an agent to open the full lane: role, task, contribution, evidence, corrections, tokens, and status/);
  for (const label of ["Role", "Task", "Contribution", "Evidence", "Corrections", "Tokens", "Status"])
    assert.match(html, new RegExp(`<dt>${label}</dt>`), `${label} shown in lane detail`);
  assert.match(html, /laneEvidence/);
  assert.match(html, /laneCorrections/);
  assert.match(html, /Sent to <strong>/);
  assert.match(html, /Received from <strong>/);
  assert.match(html, /measured tokens.*not provider credit/);
  assert.match(html, /Waiting connection — assignment is ready, nothing is claimed done/);
  assert.doesNotMatch(html, /class="agent-mini"/);
  assert.match(readme, /Tap any agent there to open its full lane/);
  assert.match(readme, /never a DONE-only card/);
});


test("v45 UI: no title column, long result scrolls above bottom composer", () => {
  assert.doesNotMatch(html, /meetingTitle/);
  assert.match(html, /id="meetingBrief" placeholder="Your task/);
  assert.match(html, /\{ brief: \$\("meetingBrief"\)\.value, assignments,/);
  assert.match(html, /\.chat-timeline\{overflow-y:auto;overscroll-behavior:contain/);
  assert.match(html, /\.chat-composer\{position:sticky;bottom:/);
  assert.match(html, /\.result-screen \.combined p\{max-height:none;overflow:visible;white-space:pre-wrap/);
  assert.match(readme, /no title field/);
  assert.match(readme, /derived automatically from your brief/);
});

test("v46 UI: decision bar stays above composer while long result scrolls", () => {
  const timeline = html.indexOf('id="meetingBox"');
  const bar = html.indexOf('id="decisionBar"');
  const composer = html.indexOf('id="meetingForm"');
  assert.ok(timeline < bar && bar < composer,
    "decision bar is outside the scrolling timeline, directly above composer");
  assert.match(html, /\.decision-bar\{flex:none/);
  assert.match(html, /\.decision-bar \.btn\.approve\{background:linear-gradient\(90deg,#16a34a,#22c55e\)/);
  assert.match(html, /\.decision-bar \.btn\.revise\{background:linear-gradient\(90deg,#f59e0b,#f97316\)/);
  assert.match(html, /class="btn approve" data-decide="approve"/);
  assert.match(html, /class="btn revise" id="requestRevisionBtn"/);
  assert.match(html, /\.chat-timeline\{flex:1;min-height:0;overflow-y:auto/);
  assert.match(html, /decisionBar\.hidden = !awaitingDecision/);
  assert.match(html, /decisionBar\.querySelectorAll\("\[data-decide\]"\)/);
  assert.match(readme, /only the result scrolls, the decision controls stay/);
});

test("v48 UI: orange frame logic — Team many active, Solo exactly one", () => {
  // Team: switch on + role other than Off lights the frame; off/Off stays dark.
  assert.match(html, /function agentIsActive\(agent\)/);
  assert.match(html, /return taskMode === "solo" \? agent === currentAgent : Boolean\(roleForAgent\(agent\)\) && roleForAgent\(agent\) !== "Off"/);
  assert.match(html, /if \(!c\?\.enabled\) return false/);
  assert.match(html, /class="conn-row \$\{active \? "active" : "inactive"\}" data-active="\$\{active\}"/);
  assert.match(html, /\.drawer>\*,\.team-rail>\*\{flex:none\}/);
  assert.match(html, /\.conn-row\.active\{background:rgba\(255,95,59,\.12\)/);
  assert.match(html, /\.conn-row\.inactive\{opacity:\.68\}/);
  assert.match(html, /in this team · orange frame = switch on \+ role assigned/);
  assert.match(html, /active agents? with orange frames work in parallel|active agent\$\{activeCount === 1/);
  // Solo: exactly one frame, tapping another agent moves it and switches it on.
  assert.match(html, /1 solo agent active · tap another agent to move the orange frame/);
  assert.match(html, /async function selectSoloAgent\(agent/);
  assert.match(html, /Solo agent: \$\{currentAgent\} — the only active frame/);
  assert.match(html, /ensureSoloSelection\(\)/);
  assert.match(html, /Solo needs one active agent/);
  assert.match(html, /Solo frame moved to \$\{soloReplacement\}/);
  assert.match(html, /\.solo-agents button\[aria-pressed="true"\]\{border-color:var\(--orange\)/);
  // Switch and roles stay in sync with the frames.
  assert.match(html, /function teamRoleIsActive\(a\)/);
  assert.match(html, /role-chip \$\{active \? "active" : "inactive off"\}/);
  assert.match(html, /data-role-card=/);
  assert.match(html, /syncRoleFrames\(\)/);
  assert.match(html, /role Off — frame dark, not used in this team task/);
  assert.match(html, /switched off — frame dark/);
  assert.doesNotMatch(html, /conn-selected|>selected<\/span>/);
  assert.match(readme, /orange frame means that agent is used/);
  assert.match(readme, /two agents used = two frames lit/);
  assert.match(readme, /exactly one frame is\s+lit/);
});

test("v50 UI: approve one tap, revision note only after Request revision", () => {
  // Approve sends immediately; its note is folded and optional.
  assert.match(html, /class="btn approve" data-decide="approve">Approve decision/);
  assert.match(html, /id="addApproveNoteBtn"[\s\S]*?Add note \(optional\)/);
  assert.match(html, /id="approveNotePanel" \$\{prevApproveNoteOpen \? "" : "hidden"\}/);
  // Request revision only reveals the note field; send/cancel live inside.
  assert.match(html, /class="btn revise" id="requestRevisionBtn"/);
  assert.match(html, /id="revisionPanel" \$\{prevRevisionOpen \? "" : "hidden"\}/);
  assert.match(html, /placeholder="What should the team revise\?"/);
  assert.match(html, /class="btn send-revision" data-decide="revise">Send revision/);
  assert.match(html, /class="btn cancel-revision" id="cancelRevisionBtn">Cancel/);
  assert.match(html, /\$\("requestRevisionBtn"\)\.onclick/);
  assert.match(html, /\$\("cancelRevisionBtn"\)\.onclick/);
  // Notes route to the right decision; the old always-visible field is gone.
  assert.match(html, /el\.dataset\.decide === "revise"\s*\n?\s*\? \$\("revisionNote"\)\.value : \$\("approveNote"\)\?\.value \|\| ""/);
  assert.doesNotMatch(html, /id="decisionNote"/);
  assert.match(readme, /Approve decision\*\* is one tap with no note required/);
  assert.match(readme, /revision\s+note field only appears after \*\*Request revision\*\*/);
});

test("v51 UI: composer +, task field, and Assign share one aligned height", () => {
  assert.match(html, /\.composer-row\{align-items:center;gap:9px\}/);
  assert.match(html, /\.chat-composer \.brief-plus\{width:48px;height:48px/);
  assert.match(html, /\.composer-inputs input\{height:48px;border-radius:14px;padding:0 16px/);
  assert.match(html, /\.send-btn\{height:48px;min-width:172px/);
  assert.match(html, /\.send-btn \.send-arrow\{display:inline/);
  assert.match(html, /\.chat-composer \.brief-plus\{width:46px;height:46px/);
  assert.match(html, /\.composer-inputs input\{height:46px/);
  assert.match(html, /\.send-btn\{width:104px;min-width:104px;height:46px/);
});

test("v67 UI: decision buttons compact, prominent by colour, result stays focus", () => {
  // Desktop: fixed compact pills on the right, never full-width giants.
  assert.match(html, /\.decision-bar \.decide-actions \.btn\{flex:none;width:auto;min-width:148px;height:38px/);
  assert.doesNotMatch(html, /\.decision-bar \.decide-actions \.btn\{flex:1;min-width:150px;height:44px/);
  assert.match(html, /\.decision-bar \.decide-label\{margin:0 auto 0 2px;font-size:13px/);
  assert.match(html, /\.decision-bar \.add-note\{flex:none;height:38px/);
  assert.match(html, /\.decision-bar \.note-panel \.btn\{height:38px/);
  // Mobile: two equal 40px tap targets, Add note folds to a small link row.
  assert.match(html, /\.decision-bar \.decide-actions \.btn\{flex:1;min-width:0;min-height:40px;height:40px/);
  assert.match(html, /\.decision-bar \.add-note\{flex-basis:100%;height:30px/);
});

test("v68 UI: compact header lets Team Room frame reach higher", () => {
  assert.match(html, /\.center\{position:relative;padding:6px 10px 6px\}/);
  assert.match(html, /\.center h1\{font-size:clamp\(20px,1\.8vw,25px\);line-height:1\.08\}/);
  assert.match(html, /\.center-head \.top-nav\{position:static;flex:none;margin:0\}/);
  assert.match(html, /\.status:empty\{display:none\}/);
  assert.match(html, /\.teamroom\{margin:6px 0 0;padding:10px 12px 9px;border-radius:20px\}/);
  assert.match(html, /\.chat-timeline\{margin-top:6px;gap:12px\}/);
  assert.match(html, /\.teamroom\{margin-top:5px;padding:8px 8px 7px;border-radius:17px\}/);
});

test("v69 UI: Team/Solo/Memory menu clear and prominent, result space kept", () => {
  // One unified segmented bar, bright inactive labels, glowing active state.
  assert.match(html, /\.top-nav\{gap:4px;padding:4px;border:1\.5px solid rgba\(255,95,59,\.65\)/);
  assert.match(html, /\.mode-menu button,\.tab-btn\{display:inline-flex;align-items:center;gap:6px;min-height:32px/);
  assert.match(html, /color:#e6efff;font-size:13\.5px;font-weight:900/);
  assert.match(html, /\.mode-menu button\[aria-pressed="true"\],\.tab-btn\[aria-pressed="true"\]\{/);
  assert.match(html, /box-shadow:0 0 18px rgba\(255,95,59,\.5\)/);
  // Icons for all three entries; archive count is a badge, hidden when empty.
  assert.equal((html.match(/class="nav-ico"/g) || []).length, 3);
  assert.match(html, /#archiveCount\{display:inline-grid;place-items:center;min-width:20px;height:20px/);
  assert.match(html, /#archiveCount:empty\{display:none\}/);
  assert.match(html, /archiveTotal = state\.handoffs\.length \+ approvedMeetings\(\)\.length/);
  // Compact height preserved; menu in flow beside headline (v71).
  assert.match(html, /\.center-head \.top-nav\{position:static;flex:none;margin:0\}/);
  assert.match(html, /\.teamroom\{margin:6px 0 0;padding:10px 12px 9px;border-radius:20px\}/);
  // Mobile: labels stay full-size and tappable, icons fold away to fit.
  assert.match(html, /\.mode-menu button,\.tab-btn\{min-height:34px;padding:6px 9px;font-size:12px;gap:4px\}/);
  assert.match(html, /\.nav-ico\{display:none\}/);
});

test("v70 UI: one headline only, active menu matches Assign gradient", () => {
  // No duplicated eyebrow tagline above the headline.
  assert.doesNotMatch(html, /class="eyebrow"/);
  assert.doesNotMatch(html, /\.eyebrow\{/);
  assert.equal((html.match(/<h1>/g) || []).length, 1);
  assert.match(html, /<h1>One memory\. Every agent\. <em>One decision\.<\/em><\/h1>/);
  // Active Team/Solo/Memory item: exact Assign-to-the-team gradient.
  assert.match(html, /\.send-btn\{[\s\S]*?background:linear-gradient\(90deg,var\(--violet\),var\(--orange\)\)\}/);
  assert.match(html, /\.mode-menu button\[aria-pressed="true"\],\.tab-btn\[aria-pressed="true"\]\{\s*background:linear-gradient\(90deg,var\(--violet\),var\(--orange\)\);color:#fff;/);
  assert.doesNotMatch(html, /linear-gradient\(90deg,var\(--cyan\),#7dd3fc 58%,#a78bfa\)/);
});

test("v53 UI: datapack explanation is one line, detail folded behind info", () => {
  assert.match(html, /<strong>Datapack<\/strong> = your team memory in Meko\./);
  assert.match(html, /id="wsInfoBtn" aria-expanded="false"\s*\n?\s*aria-controls="wsDetail" aria-label="About datapacks"/);
  assert.match(html, /id="wsDetail" hidden/);
  assert.match(html, /id="drawerWsInfoBtn" aria-expanded="false"/);
  assert.match(html, /id="drawerWsDetail" hidden/);
  assert.match(html, /is active and holds this project's memory/);
  assert.match(html, /default workspace that came with your Meko account/);
  assert.doesNotMatch(html, /datapack is your memory workspace in Meko<\/strong>\. " \+/);
});

test("v55 UI: one Auto-assign, folded roles, wider result area", () => {
  assert.equal((html.match(/id="autoRolesSwitch"/g) || []).length, 1);
  assert.doesNotMatch(html, /autoRolesNote|rolesHint/);
  assert.doesNotMatch(html, /Auto-assign on — preset|Auto-assign on<|Manual roles</);
  assert.match(html, /\.role-setup\.minimal\{display:none\}/);
  assert.match(html, /id="rolesToggle"[\s\S]*?Edit roles/);
  assert.match(html, /\.shell\{grid-template-columns:196px minmax\(0,1fr\) 272px\}/);
  assert.match(html, /#tagFold\{display:none\}/);
  assert.match(html, /\.center h1\{font-size:clamp\(22px,2\.2vw,30px\)/);
});

test("v56 UI: roles visible in one horizontal chip row, editor folded", () => {
  assert.match(html, /class="roles-summary" id="rolesSummary" aria-label="Current agent roles"/);
  assert.ok(html.indexOf('id="rolesSummary"') < html.indexOf('id="roleSetup"'));
  assert.match(html, /<b>\$\{esc\(a\.agent\)\}:<\/b> \$\{esc\(a\.role \|\| "New role"\)\}/);
  assert.match(html, /\.roles-summary\{flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden/);
  assert.match(html, /\.roles-summary>\*\{flex:none\}/);
  assert.match(html, /id="rolesToggle"[\s\S]*?Edit roles/);
  assert.match(html, /\.role-setup\.minimal\{display:none\}/);
  assert.match(html, /\.shell\{grid-template-columns:196px minmax\(0,1fr\) 272px\}/);
  assert.match(readme, /one compact horizontal chip row \(\*\*Agent: role\*\*/);
});

test("v57 roles: empty start, Auto-assign off, preset prepared, edit adds/changes", () => {
  // UI starts empty + off; preset only fills on toggle.
  assert.match(html, /let autoAssignRoles = false;/);
  assert.match(html, /let roleAssignments = \[\];/);
  assert.match(html, /aria-checked="false" aria-label="Auto-assign roles on or off"/);
  assert.match(html, /No roles yet — type a task to see a proposed team, or Edit roles to add one/);
  assert.match(html, /if \(autoAssignRoles\) roleAssignments = presetAssignments\(\);/);
  assert.match(html, /id="addRoleBtn"[\s\S]*?＋ Add role/);
  assert.match(html, /data-role-agent=/);
  assert.match(html, /data-role-name=/);
  assert.match(html, /data-role-desc=/);
  assert.match(html, /data-role-remove=/);
  assert.match(html, /Role name — pick or type your own/);
  assert.match(html, /Description — what this agent should do/);
  assert.doesNotMatch(html, /cb-auto-roles/);
  // Backend: exact manual list only, empty rejected, custom role+description works.
  assert.throws(() => normalizeAssignments([], { exact: true }), /No roles yet/);
  assert.deepEqual(normalizeAssignments([], {}).map((a) => a.role), TEAM_ROLES.map((r) => r.role));
  const m = makeMeeting({ brief, analysis: analyzePlain(brief, {}), matches: [],
    connections: agentConnections({}, false, true), demoMode: true, autoAssign: false,
    assignments: [{ agent: "Claude", role: "Launch captain", description: "Own the Friday launch checklist." }] });
  assert.equal(m.lanes.length, 1);
  assert.match(m.lanes[0].contribution, /Own the Friday launch checklist\. Own the go\/no-go gate/);
  assert.match(m.combined, /1\/1 lanes done/);
  assert.throws(() => makeMeeting({ brief, analysis: analyzePlain(brief, {}), matches: [],
    connections: [], autoAssign: false, assignments: [] }), /No roles yet/);
  // Example material is the grounded RoomPilot pilot, not a CSV export.
  assert.doesNotMatch(html, /CSV export/);
  assert.match(html, /Make mobile checkout faster/);
  assert.match(readme, /roles start empty/i);
});


test("v58 exact roles: 2 assigned agents = 2/2 result, lanes, tokens; seed makes no result", async () => {
  const two = [
    { agent: "DeepSeek", role: "Launch captain", description: "Own the Friday go/no-go checklist for the sourced 300-user invite batch." },
    { agent: "Claude", role: "Risk & traps", description: "Check what could hurt the launch, with quoted evidence." },
  ];
  // Even if a stale Auto-assign flag arrives, the explicit list wins.
  for (const autoAssign of [false, true]) {
    const m = makeMeeting({ brief, analysis: analyzePlain(brief, {}), matches: [],
      connections: agentConnections({}, false, true), demoMode: true,
      autoAssign, assignments: two });
    assert.deepEqual(m.assignments.map((a) => a.agent), ["DeepSeek", "Claude"]);
    assert.deepEqual(m.lanes.map((l) => l.agent), ["DeepSeek", "Claude"]);
    assert.match(m.combined, /2\/2 lanes done/);
    assert.deepEqual(Object.keys(m.tokensByAgent), ["DeepSeek", "Claude"]);
    assert.ok(Object.values(m.tokensByAgent).every((n) => n > 0));
    decideMeeting(m, { decision: "revise", note: "Verify the launch checklist." });
    assert.match(m.combined, /round 2, 2\/2 lanes done/);
    assert.equal(m.lanes.length, 2);
  }
  assert.match(html, /Not in this team.*no tokens for this task/);
  assert.match(html, /hydrateRolesFromLatestMeeting/);
  assert.match(html, /assigned lane/);
  // Seeding demo memory must not fabricate a 6/6 team result.
  const dir = mkdtempSync(join(tmpdir(), "cbr-seed-"));
  const store = new LocalStore(join(dir, "store.json"));
  const server = createApp(store);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const seeded = await fetch(base + "/api/seed", { method: "POST",
      headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(seeded.status, 201);
    const state = await (await fetch(base + "/api/state")).json();
    assert.equal(state.meetings.length, 0);
    assert.ok(state.handoffs.some(h => /Vacation plan brief/.test(h.title)));
    const created = await (await fetch(base + "/api/meetings", { method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ brief, assignments: two, autoAssign: false }) })).json();
    assert.equal(created.meeting.lanes.length, 2);
    assert.match(created.meeting.combined, /2\/2|No assigned lane is connected/);
  } finally { server.close(); }
});


test("v60 grounded result: RoomPilot figures trace to attached pilot report", () => {
  const m = makeMeeting({ brief, attachments: pilotAttachment,
    analysis: analyzePlain(brief + "\n" + pilotReport, {}), matches: [],
    connections: agentConnections({}, false, true), demoMode: true, assignments: [
      { agent: "DeepSeek", role: "Launch captain", description: "Own the Friday go/no-go checklist for the sourced 300-user invite batch." },
      { agent: "Claude", role: "Risk & traps", description: "Check payment-retry risk against the pilot report, with quoted evidence." },
    ], autoAssign: false });
  assert.match(m.combined, /Grounded in source data:[\s\S]*Active pilot users[\s\S]*86[\s\S]*waitlist: 1,248[\s\S]*next invite batch: 300/);
  assert.match(m.combined, /Plan by lane:[\s\S]*DeepSeek · Launch captain[\s\S]*Claude · Risk & traps/);
  assert.match(m.combined, /Risks & evidence[\s\S]*failed payments: 33 \(7\.4%\)[\s\S]*Duplicate pending holds[\s\S]*12 cases/);
  assert.match(m.combined, /Checklist:[\s\S]*failed-payment retry[\s\S]*sourced invite batch/);
  assert.match(m.combined, /Decision recommendation: Approve the staged launch plan for this Friday/);
  assert.doesNotMatch(m.combined, /10,000 users|proceed with the clean checklist only/);
});

test("v59 substantive result: general support task is not a generic verdict", () => {
  const text = "Resolve the refund support ticket. Draft the customer reply, check policy, and confirm the next step.";
  const m = makeMeeting({ brief: text, analysis: analyzePlain(text, {}), matches: [],
    connections: agentConnections({}, false, true), demoMode: true, assignments: [
      { agent: "ChatGPT", role: "Support" }, { agent: "Codex", role: "Edit & review" },
    ], autoAssign: false });
  assert.match(m.combined, /ChatGPT · Support: Draft the customer reply/);
  assert.match(m.combined, /Checklist:[\s\S]*Draft the customer reply[\s\S]*check policy/);
  assert.match(m.combined, /Decision recommendation:/);
});

test("v61/v64 vacation demo: three agents, itinerary, budget, honest placeholders", () => {
  const text = "Plan a vacation from 25 Dec 2026 to 5 Jan 2027 with a $10,000 budget. List places, find source links, build the itinerary, break down the budget, check risks and weather, and review the final plan.";
  const m = makeMeeting({ brief: text, analysis: analyzePlain(text, {}), matches: [],
    connections: agentConnections({}, false, true), demoMode: true });
  assert.deepEqual(m.assignments.map((a) => `${a.agent}:${a.role}`), [
    "Claude:Places & itinerary", "Gemini:Budget & links",
    "DeepSeek:Risk & review"]);
  assert.equal(m.lanes.length, 3);
  assert.ok(m.lanes.every((l) => l.status === "done" && l.tokens > 0));
  assert.deepEqual(Object.keys(m.tokensByAgent).sort(),
    ["Claude", "DeepSeek", "Gemini"]);
  assert.match(m.combined, /3\/3 lanes done/);
  assert.doesNotMatch(m.combined, /ChatGPT|Cursor|Codex/);
  assert.match(m.combined, /Tokyo 5 nights total, Kyoto 4 nights, Osaka 2 nights = 11 nights/);
  assert.match(m.combined, /25 Dec arrive Tokyo[\s\S]*1 Jan quiet Kyoto[\s\S]*5 Jan depart/);
  assert.match(m.combined, /total \$9,710 of the \$10,000 budget/);
  assert.match(m.combined, /flights \$2,400; hotels 11 nights \$2,860/);
  assert.match(m.combined, /demo placeholders, not live prices/);
  assert.match(m.combined, /nothing is booked/);
  assert.match(m.combined, /peak holiday season/);
  assert.doesNotMatch(m.combined, /RoomPilot|10,000 users|booking confirmed/i);
  assert.match(html, /taskRolePresets/);
  assert.match(html, /Load sample tasks<small>Synthetic examples for trying the app<\/small>/);
});

test("v62 result summary: decision first, structured cards, long text folded", () => {
  const text = "Plan a vacation from 25 Dec 2026 to 5 Jan 2027 with a $10,000 budget. List places, find source links, build the itinerary, break down the budget, check risks and weather, and review the final plan.";
  const m = makeMeeting({ brief: text, analysis: analyzePlain(text, {}), matches: [],
    connections: agentConnections({}, false, true), demoMode: true });
  const s = m.resultSummary;
  assert.equal(s.headline, "Japan · 11 nights · $9,710 of $10,000");
  assert.match(s.subline, /25 Dec 2026 – 5 Jan 2027 · Tokyo → Kyoto → Osaka/);
  assert.match(s.decision, /Approve this Japan route and \$9,710 planning budget/);
  assert.match(s.assumptions, /2 travelers/);
  assert.deepEqual(s.cards.map((c) => c.title),
    ["Places & itinerary", "Budget & links", "Risk & review"]);
  assert.deepEqual(s.cards.map((c) => c.agent),
    ["Claude", "Gemini", "DeepSeek"]);
  assert.deepEqual(s.cards.map((c) => c.sections[0].title),
    ["Itinerary", "Links to verify", "Final review"]);
  const places = s.cards[0];
  assert.deepEqual(places.items.map((x) => [x.label, x.amount]),
    [["Tokyo", 5], ["Kyoto", 4], ["Osaka", 2]]);
  const itinerary = s.cards[0].sections[0];
  assert.deepEqual(itinerary.items.map((x) => x.label),
    ["25–28 Dec", "29 Dec – 1 Jan", "2–3 Jan", "4–5 Jan"]);
  const budget = s.cards[1];
  assert.equal(budget.total, 9710);
  assert.equal(budget.limit, 10000);
  assert.equal(budget.headroom, 290);
  assert.equal(budget.items.reduce((n, x) => n + x.amount, 0), 9710);
  assert.match(s.cards[1].note, /Demo link placeholders, not live prices/);
  // UI: summary + cards render before Show details; full text folded inside.
  assert.match(html, /class="summary-decision"><b>Decision for you<\/b>/);
  assert.match(html, /data-result-card=/);
  assert.match(html, /class="budget-bar" role="progressbar"/);
  assert.match(html, /\.result-cards\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(html, /@media\(max-width:860px\)\{\s*\.result-cards\{grid-template-columns:1fr\}/);
  assert.ok(html.indexOf('resultSummaryHtml(m, solo)') <
    html.indexOf('class="details-toggle result-details-toggle"'),
    "summary and cards sit above Show details");
  assert.ok(html.indexOf('id="resultDetail"') < html.indexOf('Full combined result text'),
    "long combined text lives inside Show details");
  // Revision keeps the card structure and names the addressed note.
  decideMeeting(m, { decision: "revise", note: "Swap Hakone to 27 Dec." });
  assert.equal(m.resultSummary.round, 2);
  assert.match(m.resultSummary.revisionNote, /Swap Hakone to 27 Dec\./);
  assert.equal(m.resultSummary.cards.length, 3);
  // Generic tasks get Plan/Risks/Checklist cards, not a wall of text.
  const g = makeMeeting({ brief, analysis: analyzePlain(brief, {}), matches: [],
    connections: agentConnections({}, false, true), demoMode: true,
    attachments: pilotAttachment });
  assert.deepEqual(g.resultSummary.cards.map((c) => c.title),
    ["Plan by lane", "Risks & evidence (CLEAN)", "Checklist"]);
  assert.match(g.resultSummary.decision, /Approve the staged launch plan/);
});

test("v63 vacation decision flow: why Japan, alternatives, estimate, user steps", () => {
  const text = "Plan a vacation from 25 Dec 2026 to 5 Jan 2027 with a $10,000 budget. List places, find source links, build the itinerary, break down the budget, check risks and weather, and review the final plan.";
  const m = makeMeeting({ brief: text, analysis: analyzePlain(text, {}), matches: [],
    connections: agentConnections({}, false, true), demoMode: true });
  const f = m.resultSummary.decisionFlow;
  assert.equal(f.title, "How the team reached Japan");
  assert.deepEqual(f.steps.map((x) => x.label),
    ["Options compared", "Why Japan wins", "How $9,710 is formed", "Your move"]);
  assert.match(f.steps[0].detail, /Japan, South Korea, and Thailand/);
  assert.match(f.steps[1].detail, /Tokyo 5 · Kyoto 4 · Osaka 2/);
  assert.match(f.steps[2].detail, /\$2,400 \+ \$2,860 \+ \$650 \+ \$1,650 \+ \$900 \+ \$250 \+ \$1,000 = \$9,710/);
  assert.match(f.steps[3].detail, /Approve if it fits, or request a revision/);
  assert.deepEqual(f.detail.criteria.map((x) => x.label),
    ["Dates", "Budget", "Weather", "Access"]);
  assert.deepEqual(f.detail.alternatives.map((x) => x.name),
    ["Japan — recommended", "South Korea — backup", "Thailand — warm alternative"]);
  assert.match(f.detail.alternatives[1].budget, /Not priced in this demo/);
  assert.match(f.detail.estimate.join("\n"), /Hotels \$2,860 = \$260 per night × 11 nights/);
  assert.match(f.detail.estimate.join("\n"), /leaving \$290 unallocated/);
  assert.match(f.detail.userSteps.join("\n"), /Approve decision[\s\S]*Request revision/);
  // Full reasoning is also in the combined text folded under Show details.
  assert.match(m.combined, /Decision flow — how the team reached Japan/);
  assert.match(m.combined, /Alternatives compared \(qualitative screen; only Japan is priced/);
  assert.match(m.combined, /Your decision steps:/);
  // UI: compact flow before cards; detail table inside Show details.
  assert.match(html, /class="decision-flow" aria-label="Decision flow"/);
  assert.match(html, /class="decision-detail" aria-label="Decision flow detail"/);
  assert.ok(html.indexOf("${decisionFlowHtml(s)}") < html.indexOf('class="result-cards"'),
    "compact decision flow sits before the cards");
  assert.ok(html.indexOf('id="resultDetail"') < html.indexOf("${decisionFlowDetailHtml(m)}"),
    "decision detail lives inside Show details");
  assert.ok(html.indexOf("${decisionFlowDetailHtml(m)}") < html.indexOf('class="full-combined"'),
    "decision detail leads the folded area");
  assert.match(html, /\.decision-steps\{list-style:none;display:grid;grid-template-columns:repeat\(4/);
  assert.match(html, /@media\(max-width:860px\)\{\s*\.decision-steps\{grid-template-columns:1fr\}/);
  // Revision keeps the flow.
  decideMeeting(m, { decision: "revise", note: "Prefer warm weather." });
  assert.equal(m.resultSummary.decisionFlow.steps.length, 4);
  assert.match(m.combined, /round 2, 3\/3 lanes done/);
  assert.equal(m.lanes.length, 3);
  assert.deepEqual(Object.keys(m.tokensByAgent).sort(),
    ["Claude", "DeepSeek", "Gemini"]);
});

test("v65 roles auto-detect from the task, right-sized, still editable", () => {
  const cases = [
    ["Plan a vacation to Japan with hotels and flights", "vacation", 3],
    ["Fix the checkout bug in our API and test the refactor", "coding", 4],
    ["Draft a reply to this customer support ticket about a refund", "support", 3],
    ["Research and compare pricing options from primary sources", "research", 3],
    ["Check this vendor invoice and its bank details before payment", "vendor", 3],
    ["Plan the office move: schedule, inventory, logistics, runbook", "operations", 4],
    ["Launch to waitlist users: build onboarding, test checkout, prepare support", "launch", 6],
    ["Tolong buatkan rencana liburan dan itinerary hotel", "vacation", 3],
    ["Bantu susun proposal untuk klien minggu ini", "general", 3],
  ];
  for (const [text, category, count] of cases) {
    const d = detectTaskRoles(text);
    assert.equal(d.category, category, text);
    assert.equal(d.roles.length, count, text);
    assert.match(d.reason, /Edit roles/);
    const m = makeMeeting({ brief: text, analysis: analyzePlain(text, {}),
      matches: [], connections: agentConnections({}, false, true), demoMode: true });
    assert.equal(m.taskDetection.category, category);
    assert.equal(m.lanes.length, count);
    assert.equal(Object.keys(m.tokensByAgent).length, count);
  }
  assert.deepEqual(Object.keys(TASK_ROLE_PRESETS).sort(),
    ["coding","general","launch","operations","research","support","vacation","vendor"]);
  // Explicit edited roles stay exact even when detection differs.
  const edited = makeMeeting({
    brief: "Fix the checkout bug in our API",
    analysis: analyzePlain("Fix the checkout bug in our API", {}), matches: [],
    connections: agentConnections({}, false, true), demoMode: true,
    autoAssign: false,
    assignments: [{ agent: "Cursor", role: "Build", description: "Only Cursor." }] });
  assert.deepEqual(edited.assignments.map((a) => a.agent), ["Cursor"]);
  // UI: detected label, live re-detect while typing, editable via Edit roles.
  assert.match(html, /id="rolesDetected"/);
  assert.match(html, /function detectTaskRoles\(brief\)/);
  assert.match(html, /meetingBrief"\)\.addEventListener\("input"/);
  assert.match(html, /Detected: <b>/);
  assert.match(html, /approve or edit before assigning/);
});

test("v66 start flow: empty first, proposal after typing, approve/edit before assign", () => {
  // Initial state: no roles, Auto-assign off, proposal hidden in markup.
  assert.match(html, /let autoAssignRoles = false;/);
  assert.match(html, /let roleAssignments = \[\];/);
  assert.match(html, /class="roles-proposal hidden" id="rolesProposal"/);
  assert.match(html, /Start empty: no agent or role is selected/);
  assert.match(html, /No roles yet — type a task to see a proposed team, or Edit roles to add one/);
  // Proposal is gated on a typed task plus still-empty roles.
  assert.match(html, /const showProposal = Boolean\(brief\.trim\(\)\) && !autoAssignRoles &&\s+roleAssignments\.length === 0;/);
  assert.match(html, /panel\.classList\.toggle\("hidden", !showProposal\)/);
  assert.match(html, /Proposed team · Detected: <b>/);
  assert.match(html, /id="proposalChips"/);
  assert.match(html, /class="proposal-chip"><b>\$\{esc\(r\.agent\)\}:<\/b> \$\{esc\(r\.role\)\}/);
  // Typing only proposes; explicit approval/edit loads the team.
  assert.match(html, /id="useProposalBtn">Use this team<\/button>/);
  assert.match(html, /id="editProposalBtn">Edit roles<\/button>/);
  assert.match(html, /\$\("useProposalBtn"\)\.onclick = \(\) => approveRoleProposal\(false\);/);
  assert.match(html, /\$\("editProposalBtn"\)\.onclick = \(\) => approveRoleProposal\(true\);/);
  assert.match(html, /function approveRoleProposal\(editFirst\)/);
  assert.match(html, /setRolesView\(editFirst \? "expanded" : "minimal"\)/);
  // Assign is blocked until a team is approved or built manually.
  assert.match(html, /No team approved yet — type the task, then Use this team or Edit roles before assigning/);
  // The vacation example proposes exactly the three right-sized roles.
  const d = detectTaskRoles(
    "Plan a vacation from 25 Dec 2026 to 5 Jan 2027 with a $10,000 budget. " +
    "List places, find source links, build the itinerary, break down the budget, " +
    "check risks and weather, and review the final plan.");
  assert.equal(d.category, "vacation");
  assert.deepEqual(d.roles.map((r) => `${r.agent}: ${r.role}`), [
    "Claude: Places & itinerary",
    "Gemini: Budget & links",
    "DeepSeek: Risk & review",
  ]);
  assert.match(readme, /start empty with \*\*Auto-assign Off\*\*, no agent selected, and no roles/);
  assert.match(readme, /\*\*Use this team\*\* to approve it/);
});

test("v71 UI: attribution once in left rail, no footer, menu never overlaps frame", () => {
  assert.doesNotMatch(html, /<footer>/);
  const left = html.slice(html.indexOf('<aside class="ws-rail"'), html.indexOf("</aside>"));
  assert.match(left, /class="attrib">[\s\S]*?ContextBoardroom<\/strong> by Qipo Alter/);
  assert.match(left, /Presented by Yugabyte/);
  assert.match(left, /Meko by YugabyteDB/);
  assert.match(left, /host platform/);
  assert.match(left, /not endorsed by them/);
  // Agents rail foot keeps only quota/token note, no repeated credit.
  const foot = html.slice(html.indexOf("function railFootHtml"), html.indexOf("function renderConnections"));
  assert.doesNotMatch(foot, /ContextBoardroom by Qipo Alter|presented by Yugabyte|One memory/);
  assert.match(foot, /Meko Free plan limits/);
  // Header is one flex row: headline + menu in flow, clear of the frame.
  assert.match(html, /<div class="center-head">\s*<h1>One memory/);
  assert.match(html, /\.center-head\{display:flex;align-items:center;justify-content:space-between;/);
  assert.match(html, /\.center-head \.top-nav\{position:static;flex:none;margin:0\}/);
  assert.match(html, /\$\("topNav"\)\.classList\.toggle\("hidden", id !== "homeView"\)/);
});

test("v72 scene 10: approved vacation plan lives in Memory archive with handoff pack", () => {
  const brief = "Plan a vacation from 25 Dec 2026 to 5 Jan 2027 with a $10,000 budget. " +
    "List places, find source links, build the itinerary, break down the budget, " +
    "check risks and weather, and review the final plan.";
  const m = makeMeeting({ brief, analysis: analyzePlain(brief, {}), matches: [],
    connections: agentConnections({}, false, true), demoMode: true });
  decideMeeting(m, { decision: "revise",
    note: "Keep the same route, but move $300 from activities to the buffer." });
  decideMeeting(m, { decision: "approve", note: "" });
  assert.equal(m.status, "approved");
  assert.match(m.resultSummary.headline, /Japan · 11 nights/);
  const pack = meetingPack(m);
  assert.match(pack, /Japan/);
  assert.match(pack, /approve \(round 2\)/);
  assert.match(pack, /Claude: Places & itinerary/);
  assert.match(html, /Approved plans in shared memory/);
  assert.match(html, /data-copy-meeting/);
  assert.match(html, /Copy handoff pack/);
  assert.match(html, /#teamPanel\[hidden\],#archivePanel\[hidden\],#toolsPanel\[hidden\]\{display:none!important\}/);
  assert.match(html, /What vacation plan did we approve\?/);
  assert.match(readme, /approved plan stays there with its owners/);
});

test("v73 top menu active state is exact to the visible view", () => {
  assert.match(html, /let currentTab = "team";/);
  assert.match(html, /function renderTopNavActive\(\)/);
  assert.match(html, /\$\("tab-archive"\)\.setAttribute\("aria-pressed", String\(currentTab === "archive"\)\)/);
  assert.match(html, /String\(currentTab === "team" && el\.dataset\.taskMode === taskMode\)/);
  assert.match(html, /function setTab\(name\) \{\s+currentTab = name;/);
  assert.match(html, /\$\("toolsPanel"\)\.hidden = !tools;\s+renderTopNavActive\(\);/);
  // Refresh/render paths must not relight Team/Solo while Archive is visible.
  const apply = html.slice(html.indexOf("function applyTaskMode()"),
    html.indexOf("function renderChips()"));
  assert.match(apply, /renderTopNavActive\(\);/);
  assert.doesNotMatch(apply, /el\.dataset\.taskMode === taskMode/);
});

test("v74 scene 9: Solo reviews the same approved Japan plan, no new topic", () => {
  const soloBrief = "Review our approved Japan vacation plan and tell me the biggest risk before booking.";
  const m = makeMeeting({ brief: soloBrief, mode: "solo", soloAgent: "DeepSeek",
    assignments: [{ agent: "DeepSeek", role: "Risk & traps", instruction: "" }],
    analysis: analyzePlain(soloBrief, {}), matches: [],
    connections: agentConnections({}, false, true), demoMode: true, autoAssign: false });
  assert.equal(m.mode, "solo");
  assert.deepEqual(m.lanes.map((l) => `${l.agent}:${l.role}:${l.status}`),
    ["DeepSeek:Risk & traps:done"]);
  assert.equal(m.resultSummary.headline,
    "Biggest risk before booking: peak-season sell-outs");
  assert.match(m.resultSummary.subline,
    /Approved Japan plan · 25 Dec 2026 – 5 Jan 2027 · Tokyo → Kyoto → Osaka · nothing booked yet/);
  assert.match(m.resultSummary.decision, /Do not book yet: verify live flight and hotel/);
  assert.deepEqual(m.resultSummary.cards.map((c) => c.title),
    ["Biggest risk", "Other risks to plan around", "Before booking checklist"]);
  assert.ok(m.resultSummary.cards.every((c) => c.agent === "DeepSeek"),
    "every Solo card is owned by the one solo agent");
  assert.equal(m.resultSummary.decisionFlow, undefined,
    "no team decision flow is replayed for a solo review");
  assert.match(m.combined, /Solo result \(1\/1 lane done, DEMO MODE sample connections\)/);
  assert.match(m.combined, /Reviewing the same approved Japan vacation plan from shared memory/);
  assert.match(m.combined, /Biggest risk before booking: peak-season sell-outs/);
  assert.doesNotMatch(m.combined,
    /supplier|Destination was not specified|team proposes Japan|Alternatives compared|South Korea|Thailand/i);
  // A stored pre-v74 summary for this brief is rebuilt, not replayed.
  const stale = JSON.parse(JSON.stringify(m));
  stale.resultSummary = { headline: "Japan · 11 nights · $9,710 of $10,000",
    cards: [{}, {}, {}] };
  delete stale.briefContext.approvedJapanReview;
  assert.equal(summarizeMeeting(stale).headline,
    "Biggest risk before booking: peak-season sell-outs");
  // The team vacation plan itself is unchanged.
  const teamBrief = "Plan a vacation from 25 Dec 2026 to 5 Jan 2027 with a $10,000 budget. " +
    "List places, find source links, build the itinerary, break down the budget, " +
    "check risks and weather, and review the final plan.";
  const team = makeMeeting({ brief: teamBrief, analysis: analyzePlain(teamBrief, {}),
    matches: [], connections: agentConnections({}, false, true), demoMode: true });
  assert.equal(team.resultSummary.headline, "Japan · 11 nights · $9,710 of $10,000");
  assert.deepEqual(team.resultSummary.cards.map((c) => c.agent),
    ["Claude", "Gemini", "DeepSeek"]);
});


test("v75 UI: clean sample labels, contextual chips, Auto-assign semantics", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(html, /Load sample tasks<small>Synthetic examples for trying the app<\/small>/);
  assert.doesNotMatch(html, /Load demo memory|Vacation plan, vendor trap, coding, support/);
  const suggestions = html.slice(html.indexOf("const SUGGESTIONS"),
    html.indexOf("let state = null"));
  assert.match(suggestions, /What vacation plan did we approve\?/);
  assert.match(suggestions, /What booking task is still open\?/);
  assert.doesNotMatch(suggestions, /mobile checkout|refund ticket|vendor requests|ChatGPT hand to Gemini/);
  assert.match(html, /autoAssignRoles = !editFirst;/);
  assert.match(html, /Use this team accepts the system proposal, so Auto-assign turns On/);
  assert.match(html, /Manual roles — Auto-assign off/);
  assert.match(html, /Auto-assign On\. Assign to the team/);
});
