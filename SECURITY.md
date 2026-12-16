# ContextBoardroom security

ContextBoardroom is a local, single-user tool for checking task/request text and
handing the work between agents. It is built so a judge or any user can run it
safely on their own machine.

## Threat model

- Untrusted input is the pasted task/request text. It is treated as inert
  text: analysed deterministically, stored as data, and HTML-escaped before
  it is ever rendered. There is no `eval`, no shell, and no dependency that
  could execute it.
- The server has no accounts and no authentication, so it binds
  `127.0.0.1` by default and refuses foreign `Host`/`Origin` headers
  (DNS-rebinding and cross-site POST protection). Setting `HOST` to a
  non-local address prints a loud warning; do not expose it to a network.
- Request bodies are capped (256 KB), must be JSON objects, and every field
  is type-checked and length-capped. Only one static file is served, so
  there is no path traversal. Errors never return stack traces or paths.

## Secrets

- The only secret is your own `MEKO_API_KEY`, read from the environment at
  runtime. It is never written to a file, log, response, or the local store,
  and it is only ever sent over HTTPS to `*.mekodata.ai` hosts (env
  overrides pointing elsewhere are ignored).
- ContextBoardroom never asks for passwords, seed phrases, private keys, wallet
  connections, or identity documents. **Never paste secrets into the task
  text box** — pasted text is stored in the handoff pack by design.

## What is stored, and where

- Locally: handoffs (including the pasted source text), evidence quotes,
  checklists, traces, and trap fingerprints in `data/store.json`
  (mode 0600, written atomically; a corrupt file is backed up, not wiped).
- In Meko (only when you set `MEKO_API_KEY`): per handoff version, a
  conversation turn with the decision trace, one memory (title, verdict,
  reason, quoted evidence, blockers, next steps), promotion to shared memory
  only for evidence-backed trap findings, the paste pack as a versioned
  artifact, and a token-usage record. Nothing else leaves the machine. Use
  synthetic or public task text, not private data.
- If Meko is unreachable or the key is wrong, the app keeps working in
  clearly labelled LOCAL MODE and says the sync failed. It never claims a
  sync that did not happen, and local data is never lost because of it.

## Running it safely (judges)

```bash
npm test          # core, security, and audit tests; no network needed
npm start         # http://127.0.0.1:4173, LOCAL MODE, no key required
MEKO_API_KEY=<your key> npm start   # optional: sync to your Meko datapack
```

Node.js >= 18, standard library only, zero dependencies to audit.
Apache License 2.0. Copyright 2026 Qipo Alter.
