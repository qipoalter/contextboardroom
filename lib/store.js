// Storage interface shared by local mode and Meko mode.
// Local mode: one JSON file. Meko mode: same local cache for the UI, plus
// evidence-backed findings and handoff summaries synced to the datapack.
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync, copyFileSync, chmodSync } from "node:fs";
import { dirname } from "node:path";

export class LocalStore {
  constructor(path) {
    this.path = path;
    this.mode = "LOCAL MODE";
    this.data = { handoffs: [], fingerprints: [], meetings: [], settings: {} };
    if (existsSync(path)) {
      try { this.data = JSON.parse(readFileSync(path, "utf8")); } catch { try { copyFileSync(path, path + ".corrupt-" + Date.now()); } catch {} /* backed up, start clean, never crash */ }
    }
    if (!this.data || typeof this.data !== "object") this.data = { handoffs: [], fingerprints: [], meetings: [], settings: {} };
    if (!this.data.settings || typeof this.data.settings !== "object") this.data.settings = {};
    // Tolerate hand-edited or older store files: drop malformed records
    // instead of crashing the UI for every judge who opens the app.
    this.data.handoffs = (Array.isArray(this.data.handoffs) ? this.data.handoffs : [])
      .filter((h) => h && typeof h.id === "string" && Array.isArray(h.versions) && h.versions.length);
    this.data.fingerprints = (Array.isArray(this.data.fingerprints) ? this.data.fingerprints : [])
      .filter((f) => f && typeof f.id === "string" && Array.isArray(f.tokens));
    this.data.meetings = (Array.isArray(this.data.meetings) ? this.data.meetings : [])
      .filter((m) => m && typeof m.id === "string" && Array.isArray(m.lanes) && Array.isArray(m.trace));
    // Migration: older data may name agents outside the current catalog,
    // and the same demo source was seeded twice under two titles, inflating
    // every statistic. Map removed agents to "Other agent" everywhere they
    // appear in visible text, and drop exact duplicate sources, keeping the
    // copy with the most versions (then the newest).
    for (const h of this.data.handoffs) {
      // Plain surface wording: older seed titles said "(coding handoff)" etc.
      if (typeof h.title === "string") h.title = h.title
        .replace("(coding handoff)", "(coding task)")
        .replace("(research handoff)", "(research request)")
        .replace("(support handoff)", "(support ticket)");
    }
    const allowedAgents = new Set(["Claude", "ChatGPT", "Gemini", "DeepSeek",
      "Cursor", "Codex", "Other agent"]);
    const removedAgents = new Set();
    for (const h of this.data.handoffs) for (const v of h.versions) {
      if (v.authorAgent && !allowedAgents.has(v.authorAgent)) removedAgents.add(v.authorAgent);
      for (const t of v.trace || [])
        if (t.agent && !allowedAgents.has(t.agent)) removedAgents.add(t.agent);
    }
    const scrubAgentText = (value) => {
      if (typeof value !== "string") return value;
      let out = value;
      for (const name of removedAgents) out = out.split(name).join("Other agent");
      return out;
    };
    for (const h of this.data.handoffs) {
      h.title = scrubAgentText(h.title);
      h.goal = scrubAgentText(h.goal);
      for (const v of h.versions) {
        if (!allowedAgents.has(v.authorAgent)) v.authorAgent = "Other agent";
        v.note = scrubAgentText(v.note);
        v.reason = scrubAgentText(v.reason);
        for (const t of v.trace || []) {
          if (!allowedAgents.has(t.agent)) t.agent = "Other agent";
          t.detail = scrubAgentText(t.detail);
          t.action = scrubAgentText(t.action);
        }
      }
    }
    if (this.data.settings.budgets && typeof this.data.settings.budgets === "object")
      this.data.settings.budgets = Object.fromEntries(
        Object.entries(this.data.settings.budgets).filter(([a]) => allowedAgents.has(a)));
    const bySource = new Map();
    for (const h of this.data.handoffs) {
      const key = String(h.sourceText || "").trim();
      if (!key) continue;
      const kept = bySource.get(key);
      if (!kept || h.versions.length > kept.versions.length) bySource.set(key, h);
    }
    if (bySource.size) {
      const keep = new Set(bySource.values());
      this.data.handoffs = this.data.handoffs.filter(
        (h) => !String(h.sourceText || "").trim() || keep.has(h));
    }
  }
  save() {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = this.path + ".tmp";
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    renameSync(tmp, this.path);
    try { chmodSync(this.path, 0o600); } catch { /* best effort */ }
  }
  listHandoffs() { return this.data.handoffs; }
  getHandoff(id) { return this.data.handoffs.find((h) => h.id === id) || null; }
  addHandoff(h) { this.data.handoffs.unshift(h); this.save(); return h; }
  findByContentHash(hash) {
    return hash ? this.data.handoffs.find((h) => h.contentHash === hash) || null : null;
  }
  updateHandoff() { this.save(); }
  listFingerprints() { return this.data.fingerprints; }
  listMeetings() { return this.data.meetings; }
  getMeeting(id) { return this.data.meetings.find((m) => m.id === id) || null; }
  addMeeting(m) { this.data.meetings.unshift(m); this.save(); return m; }
  updateMeeting() { this.save(); }
  getSettings() { return this.data.settings; }
  saveSettings(patch) { this.data.settings = { ...this.data.settings, ...patch }; this.save(); return this.data.settings; }
  // Only evidence-backed fingerprints reach shared memory; dedupe by id.
  mergeFingerprints(fps) {
    const added = [];
    for (const fp of fps) {
      const known = this.data.fingerprints.find((k) => k.id === fp.id);
      if (known) {
        known.seenCount += 1;
        known.lastSeenAt = new Date().toISOString();
      } else {
        this.data.fingerprints.push(fp);
        added.push(fp);
      }
    }
    this.save();
    return added;
  }
}
