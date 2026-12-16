# ContextBoardroom

[![Meko context](https://raw.githubusercontent.com/yugabyte/meko/main/assets/badges/meko-context-dark.svg)](https://mekodata.ai)

**One memory. Every agent. One decision. More efficient.**

ContextBoardroom is the boardroom where your AI agents work as one team.
You set the direction: give one task and six agents work it at the same time in
parallel lanes — DeepSeek checks risk and traps, Claude designs the
solution, ChatGPT builds, Gemini tests and continues, Cursor and Codex
edit and review. They read and write one shared Meko memory, correct each
other, and bring you one combined result to approve or send back for
revision, with the full meeting trace. Work also continues between tools
through versioned handoff packs, and trap patterns are remembered with
quoted evidence, so the same trap is never checked twice.

Built for **ContextCon: Remember Everything**, presented by **Yugabyte**, powered by **Meko by YugabyteDB**, and hosted on **HackerEarth**.
Primary theme: **7 · Show Your Work**. Supporting proof: Theme 1 (one memory,
every agent), Theme 2 (never solve it twice), Theme 3 (remember the
attacker), Theme 8 (fewer tokens, measured).

## Safety

Never paste secrets (passwords, API keys, seed phrases, private keys, ID documents) into ContextBoardroom: it never needs them, and pasted text is stored in the handoff pack. The server binds 127.0.0.1 by default. See `SECURITY.md`.

## What it does

1. **Team / Solo agent — you decide.** A single mode choice at the top, beside **Memory archive**,
   switches between **Team** (six agents in parallel) and **Solo agent**
   (pick one agent; the brief goes to that agent alone, one lane, one result,
   same shared memory; Approve appears only after a result). Team flow:
   **Brief → Roles → Assign → Combined result**, arranged like a chat: the team timeline
   (your brief bubble, then the wide combined-result card) sits above, and
   the timeline scrolls inside the full-height chat screen while the composer
   stays pinned to the bottom of the screen, holding Roles, the **＋** upload
   button, the brief input, and the **Assign to the team** send button. Roles
   start empty with **Auto-assign Off**, no agent selected, and no roles:
   type the task and only then does a **proposed team** appear. The app
   **auto-detects its type** (vacation, coding, support, research, vendor,
   operations, complex launch, or general — English or Indonesian keywords),
   showing "Proposed team · Detected: … · N agents" with the evidence words
   and every proposed **Agent: role**. Nothing is applied yet: press
   **Use this team** to approve it (Auto-assign turns **On**, because the
   system proposed the roles), or **Edit roles** to load it into the
   editor with Auto-assign **Off** for manual control and add a role, change its agent, and edit its role name and
   description (custom roles included) before assigning. Turning
   Auto-assign on instead applies the right-sized team directly (3 agents
   for simple tasks, 4 for coding/operations, 6 only for a complex launch)
   and re-detects live as you type.
   Assigned roles stay visible as one compact horizontal chip row (**Agent: role**,
   scrollable sideways) above the composer, while the full
   editor stays behind **Edit roles / Hide roles**, so **Assign to the team**
   stays close and the
   result keeps its wide area. The **Combined team result** leads with a
   decision summary — headline, the decision for you, then structured
   cards (for a vacation plan: Places & itinerary, Budget & links with
   visual amounts, and Risk & review, each owned by
   its agent) — so the answer reads at a glance instead of one long wall
   of text. Before the cards, a compact **decision flow** shows how the
   team reached the recommendation (options compared, why the winner
   wins, how the estimate is formed, and your approve/revise move); the
   full criteria, alternatives table, estimate arithmetic, and decision
   steps live under **Show details**, and the full combined text stays complete under **Show details**.
   When a decision is awaiting, **Approve decision / Request revision** stay
   pinned in a decision bar directly above the composer, outside the
   scrolling timeline — only the result scrolls, the decision controls stay
   visible. **Approve decision** is one tap with no note required (an
   optional note stays folded behind **Add note (optional)**); the revision
   note field only appears after **Request revision** is tapped, with
   **Send revision / Cancel**. Sending a revision returns a revised result
   from the same lanes and shared memory, with the decision bar back for a
   fresh Approve / Request revision. **Show details / Hide details** only reveals or hides the
   full combined result text, supporting progress/status cards, expandable
   agent lanes with evidence and corrections, follow-ups, and meeting trace. Approved team plans and old work items live in the **Memory archive**
   tab: an approved plan stays there with its owners, Ask can find it later,
   and **Copy handoff pack** lets another agent continue it without starting
   from zero (Ask, totals, and trap patterns live there too), while **Bots & tools** lives
   in the secondary **More** menu (and the mobile drawer), never in the
   main header. Bot scan schedules are presets (15 min / Hourly / Daily /
   Manual) or **Custom**: set it yourself — every N minutes, hours, or
   days, or one scan daily at a set time (server local time, at most
   30 days between scans, validated and saved; **Scan now** always works). The Connect rail lists every agent one by one with its
   on/off switch always visible. The orange frame means that agent is used
   for the current task: in **Team**, every switched-on agent with a role
   other than Off is framed (two agents used = two frames lit; switched-off
   or Off-role agents stay dark); in **Solo agent**, exactly one frame is
   lit and tapping another agent moves it there. Tap an agent's info button
   for honest connection steps. The chat result screen fills
   the center column. The main view stays clean: decision summary and
   result cards first, then the decision controls. Visual progress/status/evidence cards and
   per-agent lane details live only inside **Show details**, not under the
   main result. Tap any agent there to open its full lane — role, task,
   contribution, evidence, corrections, measured tokens, and status —
   never a DONE-only card. Either side rail collapses to a
   collapsible icon rail (arrow at its top; choice persists, `#wide`
   opens both collapsed) so the result screen goes wide, and expands
   back the same way. There is **no title field** — go straight to the task; the title is derived automatically from your brief. Assign one task brief; the assigned lanes
   contribute at once from the shared Meko datapack. Roles start empty and
   **Auto-assign** starts Off with no agent selected and no roles. After
   you type a task, the auto-detected team is proposed first — for example
   a coding task proposes Claude solution, ChatGPT build, Gemini test,
   Codex review (4 agents), while a support ticket proposes policy/risk,
   draft reply, and tone review (3 agents). **Use this team** approves the
   proposal and turns Auto-assign **On**; **Edit roles** opens it with
   Auto-assign **Off** for changes to agent, name, and
   description — preset names (Risk & traps, Solution design, Build,
   Test & continue, Edit in editor, Edit & review, Research, Support,
   Operations, Off) or your own custom role with a description. The **＋** beside the Brief attaches a picture,
   video, file/data, or folder (max 12): text/data joins the task context
   the team analyzes (120 KB total), while picture/video preview locally
   only and are never analyzed or stored. Assignments and attachments are
   saved in the meeting, trace, and meeting pack. The result, lanes,
   tokens, and orange frames follow exactly the roles assigned —
   two roles means a 2/2 result, never a refilled preset. Lanes correct each
   other and produce one combined result — Plan by lane, Risks & evidence, Checklist, and a Decision recommendation — with
   per-agent measured tokens; a small **＋ Add note or attachment** under
   the result appends a follow-up without a new workflow. You approve or request revision; the
   decision and meeting trace are saved to shared memory. A lane only
   counts as done when that agent is Connected (real API key, or a
   clearly labelled DEMO MODE sample) — not-connected lanes stay
   "waiting connection", never dressed up as finished work.
3. **Ask the shared memory.** In the Memory archive tab, one question box —
   "What did the last agent learn about this project?" A deterministic
   search ranks handoffs and trap patterns and answers from stored records
   only — if memory holds nothing relevant, it says so. Pick which agent or
   tool you are continuing as (Claude, ChatGPT, Gemini, DeepSeek, Cursor,
   Codex), open a handoff card, and continue the work.
2. **Import a task (secondary path).** The one place a longer text belongs:
   any task, request, or work item — a vendor invoice,
   grant, offer, support ticket, or coding task. A deterministic rules engine
   extracts tasks and flags traps — deposit, payment, identity KYC,
   risky wallet actions, referral gates, share spam. Every flag carries a
   quoted evidence line. The verdict is plain: **CLEAN**, **BE CAREFUL**, or
   **AVOID**. "Not detected" means no evidence in the text, never a safety
   guarantee. Negated mentions ("no purchase needed") are not flagged.
4. **Handoff pack, versioned.** Goal, verdict, evidence, blockers, clean
   checklist (fastest first), next steps, author agent, and a decision trace
   are saved as v1.
5. **Next agent continues and edits.** Pick a different agent, tick or add
   checklist items, edit goal/blockers/next steps, add a note, save v2. The
   verdict and evidence carry forward; the trace records who picked up the
   work and what changed.
6. **Trap fingerprints.** Only findings with quoted evidence enter shared
   memory. A renamed request with the same pattern (same risk type, similar
   wording, or same domain) is recognised and linked back to the original
   decision trace.
7. **Token meter, measured.** Baseline (full source text + full version
   history) vs the compact boardroom pack, counted with the same disclosed
   counter on both sides. No vendor claims.
8. **Paste pack, both ways.** A markdown handoff for chat tools without MCP,
   with copy and download buttons. When a chat agent edits the pack, paste it
   back and it becomes the next version — the loop closes. MCP tools read the
   same datapack directly.
9. **No duplicates, honest totals.** Saving the same source text twice returns
   the original handoff instead of inflating memory. The header shows live
   totals: handoffs, versions, trap fingerprints, agents involved, and tokens
   saved (measured).

## Run it locally (no key needed)

Requires Node.js 18+. No dependencies, nothing paid.

```bash
cd app
npm test        # analyze, fingerprint, versioning, token meter, store,
                # security, and audit regression tests
npm start       # http://localhost:4173
```

Without a Meko key the app runs in clearly labelled **LOCAL MODE** with a
JSON store at `data/store.json`, using the same storage interface. Click
**Load sample tasks** for synthetic examples across domains. The main
team scenario is simple: "Plan a vacation from 25 Dec 2026 to 5 Jan 2027
with a $10,000 budget." Auto-assign uses three agents, each with a
paired job — Claude owns places & itinerary, Gemini owns budget &
links, and DeepSeek owns risk & review. The result, orange IN TEAM
frames, lanes, and measured tokens therefore stay exact at 3/3. The result is a proposed Japan
route with a day-by-day itinerary and a $9,710 planning-estimate budget;
link placeholders and estimates are labelled honestly, with no booking
or live price claimed.
Other examples include a fake vendor invoice trap, its renamed clone, a
coding task continued by a second agent, research, and support.

## Connect your agents

The team rail starts with one compact line — for example
**6/6 agents connected** — and expands to Claude, ChatGPT, Gemini,
DeepSeek, Cursor, and Codex, each with an on/off switch and an honest
**Connected / Off / Not connected** status. Local measured token numbers
appear only inside rows that are on and connected. There is no fake
provider login, and there are three real ways in:

- **API key** — set the provider key (`ANTHROPIC_API_KEY`,
  `OPENAI_API_KEY`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY`, and so on) in
  secure storage / the server environment and restart. The app only
  detects that the variable is set; the value is never shown or stored.
- **Meko MCP datapack** — add `https://mcp.mekodata.ai/mcp` in an
  MCP-capable agent tool so it reads the same shared memory.
- **Paste pack** — copy a pack into any chat agent and import the edited
  pack back. No account link needed.

Memory can start empty: connect one agent, save the first work item, and
the next agent continues from shared memory instead of zero.

## Demo mode for recording

For a video walkthrough, run `CONTEXTBOARDROOM_DEMO=1 npm start` (or
`node server.js --demo`). Agents then show **Connected · demo** with sample
measured tokens so the team flow is visible. A **DEMO MODE** banner states
that these are sample connections for video only and no real provider
account is connected. Demo mode is off by default; without it, agents stay
honestly **Not connected** until a real API key, MCP datapack, or paste
pack connects them.

## Run it with Meko

```bash
MEKO_API_KEY=<your key> MEKO_DATAPACK_ID=<your datapack id> npm start
```

The key is read only from the environment at runtime — never written to a
file, log, or response. In Meko mode each handoff version syncs every context
part that fits, quota-aware — never one call per task, never for unproven
findings:

- `conversation_add_message` — the decision trace as a conversation turn,
  with reasoning.
- `memory_add` — the handoff summary with quoted evidence.
- `memory_promote` — private to shared, only when evidence-backed trap
  findings exist. Unproven guesses are never promoted.
- `artifact_put` — the paste pack as a versioned markdown artifact.
- `track_token_usage` — the measured pack token count.

Analysis first recalls with `context_search` and shows the hits. A stable
conversation (`contextboardroom-main`) is created idempotently because Meko
requires a `conversation_id` on memory/context calls. REST datapack reads use
`https://api.mekodata.ai/api/v1`.

Verified live on 16 Dec 2026 against the project datapack: MCP initialize,
`conversation_create`, `conversation_add_message`, `memory_add`,
`memory_promote`, `artifact_put`, `track_token_usage`, and `context_search`
all succeeded with synthetic data, and the test handoff was recalled.

## Architecture

```
public/index.html   agent-first memory console: ask, open a card, continue
server.js           Node stdlib HTTP server + JSON API (no dependencies)
lib/analyze.js      QuestProof deterministic engine (see honesty note)
lib/search.js       agent-first memory search + honest answer drafting
lib/core.js        plain verdicts, fingerprints, handoff versioning,
                    decision traces, paste packs, token meter
lib/boardroom.js   Team Room: your brief, six parallel lanes, corrections,
                    combined result, your decision, meeting trace
lib/store.js        storage interface; local JSON implementation
lib/meko.js         Meko MCP/REST adapter, env-only API key
lib/connect.js      agent connection catalog, honest env detection
test/               node:test suites (core, security, audit)
fixtures/           synthetic trap and clean examples
```

API: `GET /api/state`, `POST /api/ask`, `POST /api/analyze`, `POST /api/handoffs`,
`POST /api/handoffs/:id/versions`, `POST /api/handoffs/:id/import`,
`GET /api/handoffs/:id/paste`, `POST /api/meetings`,
`POST /api/meetings/:id/decide`, `POST /api/seed`.

## Honesty note

The deterministic trap-detection engine in `lib/analyze.js` is an earlier
foundation (QuestProof, built before ContextCon). Everything else — the
Team Room with parallel agent lanes and your recorded decisions, versioned handoff packs, trap fingerprints with
recognition, decision traces across agents, paste packs, the token meter,
the Meko adapter, and this UI — is new work built for ContextCon. Only
synthetic data is ever sent to the datapack. Token savings are measured with
a disclosed counter, not copied from vendor marketing.

## License

Apache License 2.0. Copyright 2026 Qipo Alter. See `LICENSE`.


## Attribution

ContextBoardroom is an independent entry by Qipo Alter for ContextCon:
Remember Everything, presented by Yugabyte and hosted on HackerEarth.
It is powered by Meko by YugabyteDB as its context layer. Meko,
YugabyteDB, and HackerEarth are trademarks of their respective owners;
this project is not endorsed by them. The official Meko context badge
above is provided by the Meko project for projects whose context is
stored in Meko.


Bots are proposed from task context, never preloaded: with no context the
Bots panel is empty (**No bots yet**). An approved travel plan that is not
booked yet proposes the **Approved plan booking alert**, which reads shared
memory and alerts the open booking task (verify live flight/hotel
availability and prices). You switch it on and set its schedule; it does
not check live prices itself. No generic scanner list exists.
