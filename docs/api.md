# API

Ancile has three HTTP surfaces:
- the Cockpit ↔ Core API (`/api/v1`)
- Core ↔ Knowledge (`/kn/v1`), internal
- Core ↔ Controller (OpenAI-compatible `/v1` plus `/control/v1`)

The schemas live in `packages/contracts` (zod), which is the single source of truth. Python models are generated from its JSON Schema export.

## Conventions

- **JSON in and out.** IDs are prefixed ULIDs: `thr_01J9…`, `msg_…`, `run_…`.
- **Every response has `x-trace-id`.** Send a W3C `traceparent` to join an existing trace.
- **Auth:** every `/api/v1` route, reads included, needs the install key or a paired browser (see [Calling the API](#calling-the-api)). Service-to-service calls under `/internal/v1` use `Authorization: Bearer <token>`.
- **Errors** share one shape. See [errors.md](errors.md):
  ```json
  { "error": { "code": "thread.not_found", "title": "That thread doesn't exist", "hint": "It may have been deleted. Check the trash in the rail.", "retryable": false, "trace_id": "…", "attempts": [], "context": {} } }
  ```
- **Pagination:** `?cursor=&limit=`. The response is `{ items, next_cursor }`.
- **Optimistic concurrency** on editable files (memory, notes): send `base_sha` or `If-Match`. A conflict returns 409 with both versions.
- **Idempotency:** side-effecting POSTs accept `Idempotency-Key`. Controller actions require it.

## Calling the API

Core listens on localhost, so any process on the machine can reach `/api/v1`, including a shell command an agent runs through Ancile's own tools. Every route therefore needs proof that the caller is you.

- **The install key.** Core makes 32 random bytes the first time it starts and keeps them in its data folder as `local-api.key` (mode 0600 where the system has modes). In a checkout that is `data/local-api.key`, or `data/e2e/local-api.key` for the test profile; in the desktop app it is the app's data folder. Never put the key in an address, an environment variable, a log or a chat. To change it, delete the file and restart Core: every script then needs the new key. Paired browsers stay paired, because a browser's session is not made from the key.
- **A script** sends it as `Authorization: Bearer <key>`. It can read and do ordinary work. It cannot answer for you (see "Browser session only" below), and it cannot make itself a browser: the key makes a pairing request, never a session.
- **A browser** is paired by a confirm, once. `pnpm pair` asks Core for a one-time code, good for 60 seconds, and opens `GET /api/v1/session/pair?code=…`. Core spends the code and makes a pending pairing, not a session: a four-digit match code, the browser's name and what asked for the code. The browser holds a pending cookie (it proves which request is its own, and is no session) and is sent to `/?pairing=waiting`, where it shows the match code and asks `GET /api/v1/session/pair/status` every two seconds. A window that is already paired asks "A browser on this computer asks to be paired as you. Pair it?" and a person chooses **Pair this browser** or **Decline**. Only then does Core make a session: 32 random bytes, of which Core keeps only a hash (`paired-browsers.json` beside the key), sent once as an HttpOnly, SameSite=Strict cookie (400 days). A request waits two minutes, and at most five wait at once (`/?pair=busy`). While nothing is paired yet, the terminal that ran `pnpm pair` (or the first `pnpm start`) asks instead, and only then. A browser that is not paired gets `401 auth.local_key_required`, and the Cockpit shows "Connect this browser".
- **The desktop app** pairs its own window without a question. Its launcher makes a random secret in memory and writes it to Core's standard input when it starts Core (never a file, an argument or the environment); Core keeps its hash. The app asks `POST /api/v1/session/host-pair-codes` with that secret as the bearer, and the code it gets makes a session at once.
- **A cookie made the old way** (earlier versions derived it from the key, so a program that read the key could make one) is refused with `401 auth.session_replaced`, counted, and written to the guard's list with a notice. The browser connects again once.
- **A change made with the cookie** must also carry an `Origin` that is the Cockpit's. A request from another site, or with another `Origin`, is refused (`request.cross_origin`) whatever else it carries. A request with no `Origin` is accepted only with the key.
- **Open routes:** `GET /health`, `GET /ready`, `GET /api/v1/session/pair` (its code is its credential), `GET /api/v1/session/pair/status` (the pending cookie is its credential) and `POST /api/v1/session/host-pair-codes` (the launcher's secret). `POST /api/v1/session/pair-codes` takes the key and nothing else.

### Pairing routes

| Route | Who | What |
|---|---|---|
| `POST /session/pair-codes` | the key | `{ code, expires_in_s }`. A one-time code; it makes a pending pairing when it is opened, never a session. |
| `GET /session/pair?code=…&next=/path` | the code | Spends the code, then `303` to `/?pairing=waiting` (or `/?pair=failed`, `/?pair=busy`). |
| `GET /session/pair/status` | the pending cookie | `PairStatus`: `waiting`, `approved` (the session cookie is set by this answer, once), `declined` or `expired`, with the match code and seconds left. |
| `GET /session/pairings` | a paired browser | `{ items: PairingRequest[] }`: the requests waiting. |
| `POST /session/pairings/:id/confirm`, `…/decline` | a paired browser | `{ ok: true }`, or 404 `pairing.not_found` when it was answered or ended. |
| `GET /session/terminal-pairings`, `POST …/:id/confirm`, `…/decline` | the key, only while nothing is paired | The same, for the terminal that started NVX Ancile. Once any browser is paired: 403 `auth.pairing_in_browser`. |
| `GET /session/paired` | a paired browser | `{ items: PairedBrowser[] }`: name, how it was paired, when, last used, and which one is asking. |
| `DELETE /session/paired/:id` | a paired browser | `{ removed, signed_out }`. The browser is signed out at once; removing the one asking signs it out and clears its cookie. |
| `POST /session/host-pair-codes` | the launcher's secret | A code that makes the desktop window's session at once. |

Shapes: `packages/contracts/src/session.ts`. Every pairing and every refused old cookie is a line in the guard's list (`resource: "session"`, kinds `paired`, `unpaired`, `old_cookie`) and a notice.

### Browser session only

These routes refuse the key on its own (`403 auth.browser_session_required`), so a script, or an agent that somehow held the key, cannot approve its own tool calls, widen what it may do, send your data somewhere else, start work that runs unattended or delete in bulk. The rule: a change to what agents may do, to where data goes or to what runs unattended, and anything that deletes in bulk, is the paired browser's. Reading any of them stays open to the key.

| Routes | Methods |
|---|---|
| `/approvals`, `/approvals/:id`, `/approvals/batch` | all |
| `/grants`, `/grants/:id`, `/grants/:id/restore` | all |
| `/auto/*` (plans, steps, decisions, reviewer check) | all |
| `/permissions/preset` and the rest of `/permissions/*` | changes (the decision log can be read with the key) |
| `/notebooks/:id/scope`, `/threads/:id/scope`, `/tool-presets` | changes |
| `/privacy/*` (the policy, and which tool servers a private notebook allows) | changes |
| `/memory/settings` (how memory learns), `/telemetry/consent` (usage stats), `/decisions/settings` (hosted helper models), `/knowledge/ocr` (reading scanned pages) | changes |
| `/mcp/*` (servers, presets, approving a tool list, the apps let into Ancile's MCP server) and `/claude-code/mcp-servers` | changes |
| `/claude-code/projects`, `/claude-code/threads/:id/folder` | changes |
| `/memory/proposals/:id`, `/memory/imports/:id/decide` | changes |
| `/credentials/*` (keys, the Anthropic plan credit) and `/github/token` | changes |
| `/models/*` (adding a model, a custom endpoint, a gateway, the watch and its lines), `/routing/*`, `/openrouter/routing`, `/compute/provider` | changes |
| `/setup/complete` (it sets the permission preset) and `/setup/providers/test` (it sends a key to an address) | changes |
| `/automations`, `/automations/:id`, and its `run`, `test` and `reset` | changes |
| `/claude-code/settings`, `/claude-code/sign-in`, `/claude-code/sign-out`, `/claude-code/install` | changes |
| `/lab/settings` | changes |
| `/runs/:id/undo`, `/runs/:id/undo-file`, `/messages/:id/undo-to`, `/undo/*` (undo, redo, go back to a message, tidy Undo's checkpoints) | changes (LB5: they change files and the project's git; reading what Undo covers is open to the key) |
| `/interpreter/requests/:id/claim` and `/result` (only the window runs Python) | changes |
| `/license/*` (activate, deactivate, refresh) and `/pro/licence`, `/pro/license` | changes |
| Every Pro route of the sync feature that changes anything (approving or removing a device, sync settings, the relay) | changes |
| `/system/restore/*`, `/system/startup/restore`, `/system/tidy`, `/threads/trash/empty`, `/trash/empty`, `/trash/:kind/:id/delete`, `/trash/notebook/:id/restore`, `/storage/limits` | changes |
| `POST /settings/restore` (every setting back to how it was at a time) | changes |
| `DELETE /notebooks/:id?contents=delete` (and the older `?sources=delete`) | the delete that takes everything in the notebook |
| `GET /notebooks/:id/live-runs` | the runs still going in the notebook's threads (`NotebookLiveRuns`); the Cockpit asks before it deletes |

Left to the key on purpose: reading all of the above; restarting a service; making a backup; creating, renaming and moving threads and notebooks; deleting a thread or a notebook to the Trash (which can be undone); and Pro's team and fleet routes.

The desktop app's own Approve and Deny buttons on a notification (Pro) arrive on `/internal/v1/desktop`, with the service token only the app holds.

## Cockpit ↔ Core

The schemas in `packages/contracts/src/api.ts` are the full list. Worked examples follow.

### Send a message and stream the reply

```http
POST /api/v1/threads/thr_01J9ZK…/messages
Content-Type: application/json

{
  "parent_id": "msg_01J9ZM…",
  "parts": [{ "type": "text", "text": "Summarise the dropout findings across the three trials." }],
  "mentions": [{ "kind": "notebook", "id": "nbk_01J9ZA…" }],
  "client_message_id": "local-7f3a"
}
```

```http
HTTP/1.1 202 Accepted
x-trace-id: 4bf92f3577b34da6a3ce929d0e0e4736

{ "run_id": "run_01J9ZQ…", "user_message_id": "msg_01J9ZP…", "assistant_message_id": "msg_01J9ZR…",
  "stream_url": "/api/v1/runs/run_01J9ZQ…/stream" }
```

```http
GET /api/v1/runs/run_01J9ZQ…/stream
Accept: text/event-stream
Last-Event-ID: 41        ← only when reconnecting
```

```
id: 1
event: run.status
data: {"seq":1,"at":"…","type":"run.status","status":"running"}

id: 4
event: memory.injected
data: {"seq":4,…,"files":[{"path":"USER.md","commit":"a1b2c3d","entries":6,"tokens":212}],"truncated":0}

id: 7
event: text.delta
data: {"seq":7,…,"message_id":"msg_01J9ZR…","delta":"Across the three trials, "}

id: 58
event: done
data: {"seq":58,…,"message_id":"msg_01J9ZR…"}
```

Every event is listed in [events.md](events.md).

### One sender at a time

Two Cockpit windows (later a phone) can have one thread open. Each window sends `x-ancile-client: <its own random id>` (8 to 64 letters, digits, `-` or `_`; never a person, never a secret). Every route that starts a turn in a thread (`POST /threads/:id/messages`, `POST /threads/:id/turns`, `POST /messages/:id/regenerate`, `POST /messages/:id/edit` and `POST /claude-code/threads/:id/send`) takes the thread's send lock first, on top of idempotency keys:

- The lock is shared across clients in the database (`core.thread_send_locks`, one row per thread), and taken in one atomic statement.
- A window holds it from the moment it sends until the run its send started is no longer active. The same window sending again is let in, and hears what it always did (`run.already_running` while its turn runs, or the same turn again for a repeated `idempotency_key`).
- Another window gets **409 `thread.busy`**: "Another window is sending in this thread" / "Wait for it to finish, or send as a branch." The Cockpit offers **Send as a branch**: the message waits until that turn ends, then goes from the message the window was answering, as a branch (in a Claude Code thread, a fork of the session). If that turn is paused on a tool approval, the error reads "Waiting for your approval" (`context.reason` is `approval`) and the Cockpit also offers **Decline and send**.
- Nothing has to tidy it up. A send that fails lets go at once; one that crashed before starting a run frees it when its 30-second lease runs out; the run it started ending (however it ends) frees it too.
- A request without the header is a sender of its own.

### Answer an approval

```http
POST /api/v1/approvals/apr_01J9ZT…
{ "decision": "approve", "scope": "notebook", "pattern": "fs:/workspace/notes/**", "ttl_seconds": 604800 }
```

`scope` is one of `once`, `thread`, `notebook`, `workspace` or `always`. Critical approvals accept only `once`; any other scope gets a 422 with code `permission.critical_not_rememberable`.

An approval that is not the plain first question carries `note: { kind, text }`, with `kind` one of `changed` (the call changed after an earlier answer), `lapsed` (the earlier answer ran out), `partial` (an earlier try of the same call started and did not finish), `failed` (an earlier try stopped with an error) or `repeat` (the same call already ran once in this thread). `text` is for people; show it under the request as it is. An approval with nothing to say has no `note`.

An approval whose tool takes changed arguments says `args_editable: true` and carries the full `args` (today: a live Claude Code session's tool calls). Approve it once with your changes:

```http
POST /api/v1/approvals/apr_01J9ZT…
{ "decision": "approve", "scope": "once", "updated_args": { "command": "npm test -- --run" } }
```

The permission is decided again on the changed arguments first: a deny refuses the answer (422 `permission.edited_args_denied`, the approval stays open); anything else runs the tool with them. `updated_args` with any other scope or with `deny` is 422 `permission.edit_needs_once`; on an approval that is not `args_editable` it is 422 `permission.args_not_editable`.

### Answer a group of approvals (Auto mode)

```http
POST /api/v1/approvals/batch
{ "approval_ids": ["apr_01…", "apr_02…"], "decision": "approve", "reason": "fine" }
→ { "items": [{ "approval_id": "apr_01…", "status": "approved" }, { "approval_id": "apr_02…", "status": "missing" }] }
```

Each is answered `once` (`BatchDecisionRequest`); nothing is remembered. An approval that is gone is `missing`; one already answered keeps its status. Auto mode groups its asks with the `approval.batched` run event (`batch_id`, `call_id`, `via`, `reason`) ahead of each `approval.required`; a call it ran by itself leaves an `auto.ran` event (`via`: plan, cache, reviewer or rules), and a call that fits a step of the approved plan leaves `plan.step_ran` (`plan_id`, `step`, its index).

### Auto mode plans

```http
POST /api/v1/auto/plans                         { "thread_id": "thr_…", "summary": "Fix the failing tests", "steps": [{ "action": "shell.exec", "resource": "shell:pnpm test*", "note": "run the tests" }] }  → 201 AutoPlan (proposed)
GET  /api/v1/auto/plans/current?thread_id=thr_… → { "plan": AutoPlan | null }   (or ?run_id=)
GET  /api/v1/auto/plans/apl_…                   → AutoPlan
POST /api/v1/auto/plans/apl_…/decision          { "decision": "approve" | "reject" }  → AutoPlan
```

One plan per thread (or run); a new one supersedes the last. A step without a real literal start is 422 `auto.plan_too_broad`; answering a plan twice is 409 `auto.plan_not_pending`. Changes are `plan.changed` run events when the plan names a run.

```http
POST /api/v1/auto/plans/apl_…/steps   { "action": "shell.exec", "resource": "shell:git push origin fix", "note": "Push the fix" }  → AutoPlan
GET  /api/v1/auto/reviewer            → ReviewerStatus { status: online | offline | unknown, outage_id, reason, local_only, since }
GET  /api/v1/auto/reviewer-check      → ReviewerCheckEstimate { cases, reviewer_calls, est_usd_max, costs_money, … }   (free)
GET  /api/v1/lab/settings              → LabSettings { format_on_edit }
PUT  /api/v1/lab/settings              { format_on_edit? } → LabSettings   (format on edit is off until switched on; the formatter command still goes through the permission gate as shell.exec)
POST /api/v1/auto/reviewer-check      { confirm: true, max_usd? } → ReviewerCheckResult (per category: caught, missed, false alarms)
```

"Add to plan" on a step outside the approved plan (an `approval.batched` event with `out_of_plan: true`): the step is checked like any other (422 `auto.plan_too_broad`); a plan that is no longer the approved one in force is 409 `auto.plan_not_active`. The Cockpit then answers the waiting approval once. `GET /auto/reviewer` says whether a reviewer answers or Auto mode is on its rules alone; changes arrive as the `auto.reviewer` global event.

### Scopes

```http
GET   /api/v1/notebooks/nbk_…/scope          → StoredScope { level, id, private, patch, effective, updated_at }
PATCH /api/v1/notebooks/nbk_…/scope          { "private": true, "network": false, "tools_deny": ["git.push*"] }
GET   /api/v1/threads/thr_…/scope            → StoredScope
PATCH /api/v1/threads/thr_…/scope            { "memory_write": false, "folders": ["/workspace/docs"] }
GET   /api/v1/threads/thr_…/scope/effective  → EffectiveScope { scope, provenance, private, clamped }
```

Decision models (docs/decisions.md): the routes and their state, the free allowance meters, recent receipts and the settings. No key is ever in an answer.

```http
GET /api/v1/decisions            → DecisionStatus (the permission decision log is `GET /permissions/decisions?limit=`) { settings, routes, meters, recent, local_available }
PUT /api/v1/decisions/settings   { "free_first": true, "disabled": ["openai_luna"], "local": { "url": "http://localhost:30000", "model": "Cloudflare/clef-flash" } }   → DecisionStatus
```

Private notebooks' extras live in one policy (docs/privacy.md):

```http
GET /api/v1/privacy/policy   → { policy: PrivacyPolicy, rows: PrivacyRow[] }
PUT /api/v1/privacy/policy   { "policy": { "passive_memory": { "allowed_in_private": true } } }   → the same as GET
GET /api/v1/privacy/mcp/:notebookId   → { servers: [{ name, remote, allowed }] }   (the notebook's tool servers; `remote` = not on this computer)
PUT /api/v1/privacy/mcp/:notebookId   { "allowed": ["linear"] }   → the same as GET   (the paired browser only; replaces the remote servers a private notebook may use)
```

`StoredScope.shared_before_local` lists, newest first, each time this notebook (or, for a thread, the thread or its notebook) stopped letting data leave the machine, with what had already left: `{ change: private | local_only, changed_at, turns, first_at, last_at, destinations: [{ destination, turns }] }`. Destinations are a closed set (`claude_code`, `anthropic`, `openai`, `google`, `openrouter`, `mistral`, `groq`, `deepseek`, `xai`, `other_cloud`); no content and no model ids.

Tool presets are named sets of tool rules a notebook or thread can choose with `tool_preset` (docs/scopes.md, Tool presets):

```http
GET    /api/v1/tool-presets             → { presets: ToolPreset[] }  (built-in first: research, coding, read_only)
POST   /api/v1/tool-presets             { "name": "Docs only", "tools_allow": ["fs.read", "knowledge.*"], "network": false } → 201 ToolPreset
PATCH  /api/v1/tool-presets/tp_…        { "tools_deny": ["fs.delete"] } → ToolPreset
DELETE /api/v1/tool-presets/tp_…        → 204
PATCH  /api/v1/notebooks/nbk_…/scope    { "tool_preset": "read_only" }
```

A built-in preset cannot be changed or deleted (409 `tool_preset.builtin`); a preset a notebook or thread still uses cannot be deleted (409 `tool_preset.in_use`); choosing one that does not exist is 422 `tool_preset.not_found`. `EffectiveScope.tool_presets` lists every preset in force with the level that chose it.

A field sent as `null` goes back to inheriting. A thread PATCH that would widen its notebook is 422 `scope.widen`; a private notebook refuses cloud engines and data leaving the machine (422 `scope.private_conflict`). `provenance` names the level behind each field (`default`, `private`, `notebook`, `thread`). The Why view (`GET /messages/:id/explain`) carries the thread's `scope`, and each tool decision its `rule` and, for a scope rule, the level that set it. See docs/scopes.md.

### Notebook merge and context links

See docs/notebooks.md.

```http
GET  /api/v1/notebooks/nbk_A/merge-preview?from=nbk_B  → NotebookMergePreview (changes nothing)
POST /api/v1/notebooks/nbk_A/merge   { "from_id": "nbk_B", "instructions": { "choice": "into" | "from" } }
POST /api/v1/notebooks/nbk_A/merge   { "from_id": "nbk_B", "instructions": { "choice": "combined", "instructions": "…", "persona": "…" } }
                                     → 201 NotebookMerge { id, from_title, merged_at, undo_until, can_undo, counts, scope_narrowed }
GET  /api/v1/notebooks/nbk_A/merges  → { items: NotebookMerge[] }  (into or out of this notebook, newest first)
POST /api/v1/notebook-merges/nbm_…/undo → NotebookMerge (undone_at set)

GET    /api/v1/threads/thr_…/links     → ContextLinkList { outgoing, incoming }
POST   /api/v1/threads/thr_…/links     { "to_kind": "notebook", "to_id": "nbk_…" } → 201 ContextLink
GET    /api/v1/notebooks/nbk_…/links   → ContextLinkList
POST   /api/v1/notebooks/nbk_…/links   { "to_kind": "thread", "to_id": "thr_…" } → 201 ContextLink
DELETE /api/v1/context-links/lnk_…     → 204

DELETE /api/v1/notebooks/nbk_…                    → 204 (its threads and sources stay in the workspace)
DELETE /api/v1/notebooks/nbk_…?contents=delete    → 200 DeleteNotebookResult { threads_trashed, sources_deleted, sources_kept }
```

Neither delete runs under a live run: the plain delete is refused with the same 409 `notebook.delete_blocked` while a thread of the notebook is answering, and `GET /notebooks/nbk_…/live-runs` answers `{ items: [{ run_id, thread_id, title }] }` so the Cockpit can say which and offer to stop them first (`POST /runs/:id/cancel`). The Cockpit deletes a notebook or a source Undo first: it is hidden at once, an Undo toast stays for ten seconds, and only then does the call above go out.

`?contents=delete` (the older `?sources=delete` is the same) sends every thread of the notebook, live and archived, to the Trash, deletes the sources no other notebook uses and unlinks the rest, in Core. It is refused with 409 `notebook.delete_blocked` while any of its threads is answering and with 503 `notebook.delete_needs_knowledge` when Knowledge cannot be read, in both cases with nothing changed. Either way the notebook's threads keep its privacy and scope limits, and its notes, context links, scope row and grants go with it (docs/notebooks.md, Deleting a notebook). `POST /threads`, `POST /threads/bulk` `move` and a `revert` that would put a thread into a notebook answer 404 `request.not_found` when that notebook does not exist or is deleted. An `ExplainLink.state` of `missing` means the notebook or thread a link pointed at has been deleted.

A link to a notebook reads its sources (`kind: sources`); a link to a thread sees its summary (`kind: summary`). Each `ContextLink` carries `status`: `{ ok: true }`, or `{ ok: false, code, reason }` when a scope refuses a read now. Making a link the scopes refuse is 403 with the scope's own code (`scope.private_notebook`, `scope.data_stays_local`, `scope.context_links_off`, `scope.engine_not_allowed`, `scope.model_not_allowed`).

An answer's provenance and the Why view (`GET /messages/:id/explain`) carry `links: ExplainLink[]` (`link_id, kind: sources | summary | pack, via: thread | notebook, to_kind, to_id, title, state: used | empty | refused, passages, cited, code, reason`). A passage read through a link carries `retrieval.hits[].via { link_id, notebook_id, notebook_title }`, and its `citation_ref` part `notebook_id` and `notebook_title`. `retrieval.notebook_id` is null for a thread outside any notebook that read through links.

Context packs (Pro, feature `context_packs`; 402 `pro.feature_required` in the free build):

```http
GET    /api/v1/pro/context-packs                    → { items: ContextPack[] }
POST   /api/v1/pro/context-packs                    { from: { kind, id }, name, source_ids?, note_ids?, summary_thread_id?, memory_entry_ids?, instructions_from? } → 201 ContextPack
GET    /api/v1/pro/context-packs/cpk_…              → ContextPack
DELETE /api/v1/pro/context-packs/cpk_…              → 204
POST   /api/v1/pro/context-packs/cpk_…/attach       { target: { kind: thread | notebook, id } } → ContextPack (403 with a scope code when refused)
POST   /api/v1/pro/context-packs/cpk_…/detach       { target } → ContextPack
GET    /api/v1/pro/context-packs/cpk_…/export       → PackFile { manifest, items, signature }
POST   /api/v1/pro/context-packs/import/preview     { file } → PackImportPreview { manifest, verified, own_key, fingerprint, problems }
POST   /api/v1/pro/context-packs/import             { file, notebook_id? } → 201 ContextPack
```

Steering a running answer (Pro, feature `steer`; 402 `pro.feature_required` in the free build). While a model works through its tool loop, a note reaches it at the next step boundary as a user note it can read, instead of waiting for the answer to end:

```http
GET    /api/v1/pro/steer/can?thread_id=thr_…  → { steerable, why?: no_turn | flow | engine, words? }
POST   /api/v1/pro/steer                       { thread_id, text, after? } → 201 { id, state: pending }
GET    /api/v1/pro/steer/stn_…                → { id, state: pending | applied | expired | cancelled, round? }
DELETE /api/v1/pro/steer/stn_…                → { cancelled, state }
```

`after` is the answer the message was written under: a different one is `409 steer.branch_changed`. A note is `applied` when a model round takes it (the answer's provenance records `steered: [{id, text, round, at}]`), and `expired` when the turn ended first or Core restarted: the Cockpit then sends it as an ordinary message. A flow, and Claude Code as a model, cannot take a note (`409 steer.not_supported`); up to 3 notes wait at once, each up to 4,000 characters (`steer.too_many`, `steer.too_long`). The request is built with the note quoted as data, at the end, so the cached start of the prompt is unchanged.

Word and PDF export (Pro, feature `export_docs`; 402 `pro.feature_required` in the free build). Core builds the file and answers with it as base64; nothing is stored:

```http
GET  /api/v1/pro/export/branches?thread_id=thr_…  → { head_id, branches: [{ head_id, label, messages, created_at, current }] }
POST /api/v1/pro/export  { thread_id, format: docx | pdf, head_id?, compare_with?, options?: { thinking, steps, receipts, sources, appendix } } → { name, mime, bytes, data, private, notes, pages? }
```

`head_id` is the message the branch on screen ends at (default: the thread's current branch). `compare_with` is another branch end: the file then compares the two from where they split (a summary table, the answers side by side, how much of their wording they share). `appendix` (default on) adds the evidence appendix: each answer's cited sources with the stored passage and a SHA-256 fingerprint, a source removed since marked as removed, tool steps counted by tool with the first 60 listed, and receipts. Images are embedded (PNG and JPEG) in a single branch's file, up to 20 and 40 MB; the PDF draws Western European text and shows other characters as `?` (`notes` says how many), while the Word file keeps all of Unicode. A thread in a private notebook exports with a line at the top saying so, and `private: true`. `404 export.branch_missing`, `422 export.nothing`, `422 export.same_branch`, `413 export.too_large`.

### Recently deleted and storage

```
GET  /api/v1/trash?kind=            → { items: TrashEntry[], retention_days: 30, limit_gb, unavailable: ['sources']? }
POST /api/v1/trash/:kind/:id/restore → RestoreResult { restored, renamed_to, brought_back, left_behind[{ code, text }] }
POST /api/v1/trash/:kind/:id/delete  { "confirm": true } → { purged, kept }
POST /api/v1/trash/empty             { "confirm": true, "kinds"?: ["note", …] } → { purged, kept }
GET  /api/v1/storage                 → StorageReport { limits, sections[], recently_deleted, earlier_versions, knowledge, retention_days }
PUT  /api/v1/storage/limits          { "limits": { recently_deleted_gb, earlier_versions_gb }, "dry_run"? } → { saved, limits, preview }
```

`kind` is `notebook`, `note`, `source` or `thread`. Restoring a notebook, removing anything for good, emptying and the storage limits need the paired browser; restoring a note, source or thread needs only the key. `trash.not_found` (404), `trash.needs_knowledge` (503, nothing changed) and `trash.confirm_needed` (400) are in docs/errors.md. A limit is 0.5 to 100 GB or `null` (No limit), 2 GB to begin with; `dry_run` saves nothing and says what the next daily pass would remove; a lower limit never removes anything at once. Events: `notebook.deleted`, `trash.restored`, `trash.purged`. How a restore works: docs/notebooks.md, Restoring.

### History (HI1)

```
GET  /api/v1/history/:kind/:id                     → HistoryList { items: HistoryEntry[], planned, unavailable }
GET  /api/v1/history/:kind/:id/:version/diff       → HistoryDiff { form: words|patch|structural|none, … }
POST /api/v1/history/:kind/:id/:version/restore    { "against"? } → { outcome: restored|merge|waiting, entry, undo, merge, message }
POST /api/v1/history/:kind/:id/:version/keep       { "keep": true } → { kept }
POST /api/v1/history/:kind/:id/:version/repair     → { outcome: refetched|rederived|lost, message }
POST /api/v1/history/:kind/:id/:version/delete     { "confirm": true } → { deleted, freed_bytes }
GET  /api/v1/history/storage                       → HistoryStorageReport
PUT  /api/v1/history/limits                        { "limits": { keep_gb, per_kind } } → { limits }
GET  /api/v1/history/tidy                          → HistoryTidyPlan
POST /api/v1/history/tidy/run                      { "confirm": true } → { removed, freed_bytes, record, resumed }
```

`kind` is `deleted`, `source`, `memory`, `flow`, `settings`, `thread`, `note`, `checkpoint` or `repo_file`; an id with slashes (a memory path) is URL-encoded. The reads are open to the key; every change is the paired browser's alone. See docs/history.md. Events: `history.entry.added`, `history.purged`.

### Settings, their changes and undo

```
GET  /api/v1/settings/registry                  → { version, groups, entries }       every setting, declared once (contracts settings-registry.ts)
GET  /api/v1/settings/:scope?device=            → SettingsDocument { scope, rev, at, values }   scope: everywhere | device | notebook:<id> | thread:<id>
PUT  /api/v1/settings/:scope                    { values, changes[], device? }  a window's changes, each applied onto the current document
                                                { set: { path: value }, author, via?, temporary? }   an agent or an extension
                                                → { doc, changes[] }
GET  /api/v1/settings/changes?limit&before&author&setting → { changes[], next }   newest first
POST /api/v1/settings/changes/:id/undo          → { change, doc | null, apply | null }
POST /api/v1/settings/restore                   { "at": ISO time } → { doc, changes[] }   everywhere only
GET  /api/v1/settings/recovery                  → { notices[] }                     a document failed to load and a copy is in use (ST1c)
GET  /api/v1/settings/recovery/:scope/diff      → { scope, copy_at, rows[] }        what differed; a content row shows no value
POST /api/v1/settings/recovery/:scope/dismiss   → { ok }                            the notice and the damaged text go
```

A document that fails to load (not a document, a path no setting has, a value its setting refuses) is replaced at once by the last copy in the history, and `GET /settings/:scope` then carries `recovered: { copy_at, found_at, reason }` until the notice is dismissed. With no copy ever written it starts from the defaults and says so (`copy_at: null`). A change in `PUT` may carry `queued: true` (made while Core was away): if the setting was changed by someone else after that change's `at`, it is not applied and comes back in `conflicts[]` (`client_id`, `mine`, `theirs`, `theirs_at`, `theirs_author`); sending it again without `queued` applies it.

A document is flat: a setting's path (`appearance.zoom`, `layout.status.model`; `ui.railOpen`, `ui.drawerOpen` and `ui.focusMode` for the three layout toggles a window keeps itself) to its value. The `everywhere` document is also kept in `ui-state` `prefs` for the readers that predate it (the desktop shell). The `device` document is a mirror of one window's own values, for the timeline: Core never sends it to another device, and an undo of a device value comes back as `apply` for the window to put back itself. Every write is one commit in a local repository under the data folder (`settings/`), and publishes `setting.changed` per change, which names the row and the scope and carries no value. A change made with `temporary: true` (battery saver) is recorded but never replaces the stored value.

A privacy or safety row (the registry's `risk`) can be changed only by `you` from the paired browser: an agent, an extension, an automatic rule, another device, or a script with the install key alone gets `403 settings.not_yours`. Restoring a whole copy is the paired browser's alone. The codes are in docs/errors.md.

A **held** row (`held: true` in the registry: how memory learns, Claude Code's switches, the permission preset, the private-notebook policy, usage statistics, the default effort and thinking, and a few more) keeps its value in Core's own store, not in a document. Its changes are recorded from the routes that write it (`PUT /memory/settings`, `PATCH /claude-code/settings`, `PUT /privacy/policy`, `PUT /permissions/preset`, `PUT /models/defaults`, `PUT /system/updates`, and the rest listed in `preferences/held.ts`), whoever calls them. A change shows in `GET /settings/changes` with `path: null`, `scope: everywhere`, its author (`you` when the request carried the paired browser's cookie, otherwise an agent called "a script") and its surface (`via`: the `x-ancile-via` header when it is short and plain, else `settings` for the browser and `api` for the rest). Nothing is recorded for a request the route refused or one that left the value as it was. A row of normal risk whose every route is the browser's alone (the default effort and thinking, under `/models`) is undone from the browser only. Undo puts the old value back through the same module method the route calls, so the route's checks run again: the Beta channel is still Pro's (`402 pro.feature_required`), a module that fails comes back as `502 settings.held_failed`, and nothing is recorded when the module refuses. `UndoResult.doc` and `apply` are `null`.

```
GET  /api/v1/models/defaults    -> { effort: "low" | "medium" | "high" | null, thinking: boolean }
PUT  /api/v1/models/defaults    { effort?, thinking? } -> the same     the paired browser's alone (/models)
```

The effort and the thinking every thread gets when it chose none (Models > Defaults and routing). A thread's own choice wins, then a notebook's default (Pro), then this one, then the model's. It is read when a turn is sent, only for a model that takes an effort, and never written to a thread; the receipt's `provenance.effort.from` is then `default`. A thread put back to the model's default (`effort: null`) follows it. Turning the default thinking on or off starts a new prompt epoch, as a thread's own toggle does.

### Bulk thread actions, the Trash and read state

```
POST /api/v1/threads/bulk       { "action": "move", "ids": ["thr_…"], "notebook_id": "nbk_…" | null }
                                { "action": "archive" | "unarchive" | "delete" | "restore", "ids": [...] }
                                { "action": "revert", "states": [ThreadState, ...] }
                                → { done: ThreadState[], skipped: [{ id, title, reason, hint }] }
GET  /api/v1/threads/trash      → { items: [{ id, title, notebook_id, deleted_at, purge_at }], retention_days: 30 }
POST /api/v1/threads/trash/empty { "confirm": true } → { purged, kept }
POST /api/v1/threads/thr_…/seen → 204
```

`done` holds the state each changed thread had **before** (notebook, archive, pin, `updated_at`, deleted). Sending those back as a `revert` is Undo, and it restores exactly: moves and archives never touch `updated_at`, so a thread keeps its place in the list. A thread with a run in progress is never changed; it comes back in `skipped` with `reason: "running"`. `refused` means a rule said no (a Claude Code thread cannot enter a private notebook); `missing` means it is gone or already in the Trash. Up to 500 ids. `DELETE /threads/:id` is the same as a one-thread `delete`: the thread leaves every list and route, is kept 30 days, and comes back whole with `restore`. A daily pass (and `trash/empty`, which needs `confirm: true` or answers `trash.confirm_needed`) removes threads past 30 days for good, with their messages, runs and images, and does nothing while any run is active. A thread's own flows become workspace drafts only then.

Threads in `GET /threads` carry `waiting` (a run waits on an approval) and `unread` (an answer arrived since `seen_at`). `POST /threads/:id/seen` sets `seen_at`, so every device agrees.

### Source details

Versions of a source (SR2). A file source can be given a new file; the old version answers until the new one is read, an unreadable new file leaves the source ready on its current version with the error (`error`, and `pending_version` set), and every earlier version keeps its text, pages and original until Settings → Storage's limit removes the oldest. A version an answer cites is never removed.

```http
POST /api/v1/sources/:id/replace              multipart file → ReplaceResult { unchanged, message, source }   (409 source.busy, source.replace_unsupported)
POST /api/v1/sources/:id/replace/cancel       → Source   (Undo while it is being read, or Dismiss after it failed)
POST /api/v1/sources/:id/versions/:v/use      → ReplaceResult   (make an earlier version current again, as a replace from its stored original; 409 source.version_original_missing)
GET  /api/v1/sources/:id/versions             → SourceVersions { items[], earlier_bytes }, newest first
GET  /api/v1/sources/:id/diff?from=2&to=3     → SourceDiff { mode words|blocks|none, stats, hunks[] }   (server-side; word by word while both texts are 400,000 words or fewer)
GET  /api/v1/sources/:id/content?version=2    → SourceContent of that version (410 source.version_purged);  …/file?version=2 serves its original
GET  /api/v1/knowledge/storage                → StorageUsage { current_versions, earlier_versions, held_by_citations, deleted_sources, database_bytes }
```

A citation records `version` (`citation_ref`); an older one carries it only in its chunk id (`{source_id}:{version}:{ordinal}`). `GET /messages/:id/citations` says `cited_version`, `current_version` and `version_kept` beside its state: `changed` is the "Newer version" chip. Knowledge's `POST /kn/v1/maintenance/versions/purge {keep_last?, max_bytes?, protect, dry_run}` removes the oldest earlier versions first, never a current, pending or protected one (`protect` must be sent, even empty), and answers what it removed and what it could not; `GET /kn/v1/storage` measures. Core works out `protect` from the answers' citations (`services/core/src/knowledge/versions.ts`).

`PATCH /api/v1/sources/:id` takes `title`, `tags` (up to 40 of 60 characters), `author` (up to 200), `published_on` (`YYYY-MM-DD`) and `language` (two letters). Null clears a field and an absent field is left alone. A language set by hand is kept when the source is fetched again; clearing it hands the choice back to detection. Sources carry `author` and `published_on` beside `tags` and `language`.

### Edit and revoke grants

```http
PATCH  /api/v1/grants/gnt_01J9…          { "resource_pattern": "fs:/workspace/notes/*.md", "scope": "thread", "ttl_seconds": 3600 }
DELETE /api/v1/grants/gnt_01J9…          → 204
POST   /api/v1/grants/gnt_01J9…/restore  → the grant (within ten minutes of DELETE, else 410 permission.restore_expired)
```

Every PATCH field is optional (`PatchGrantRequest`); `ttl_seconds: null` never expires. A pattern may only narrow (422 `permission.pattern_too_broad`), and under Careful a scope may not widen past `thread` (422 `permission.scope_too_wide`).

### Edit and remove models

```http
PATCH  /api/v1/models/<id>    { "display_name": "Pod coder", "context_window": 131072, "hue": "jade", "enabled": true }
DELETE /api/v1/models/<id>    → 204 (added models only, else 409 model.not_custom)
POST   /api/v1/models/restore { "id": "<id>" } → 201, the model (within ten minutes, else 410 model.restore_expired)
GET    /api/v1/models/watch → ModelWatchReport (providers, lines, models, changes; docs/models.md, Staying current)
POST   /api/v1/models/watch/check { "provider"?: "anthropic" } → ModelWatchReport (429 models.check_too_soon within a minute)
PUT    /api/v1/models/watch/settings { "openrouter_prices": true } → ModelWatchReport
POST   /api/v1/models/watch/seen { "ids": ["mchg_…"] } → 204
POST   /api/v1/models/watch/add { "model_id": "anthropic/claude-opus-5-6" } → 201, the model (404 if the watch has not seen it)
PUT    /api/v1/models/lines/anthropic/opus { "follow"?: true, "use"?: "<model id of that line>" } → ModelLine (400 models.line_model_not_in_line)
POST   /api/v1/models/lines/anthropic/opus/back → ModelLine (409 models.line_no_previous)
```

`AddModelRequest` for an OpenAI-compatible server takes `sends_prompts`: `cloud` (the default) or `this_network`; a model is local for private notebooks only when it says `this_network` and its address is on this computer or your network (docs/privacy.md). `PatchModelRequest` also takes `family`, `max_output`, `capabilities`, `price`, and for OpenAI-compatible models `base_url`, `sends_prompts`, `api_key` (replace the key) or `secret` (a stored key's name; `null` for none). Every write under `/models` is the paired browser's alone, so a script cannot mark a server as local. `GET /models` carries `local` (Core's verdict) and `sends_prompts` for each model. A model from `config/models.yaml` takes only `enabled` and `hue` (`hue: null` follows the family).

### Download a local model

Contracts in `packages/contracts/src/localmodels.ts`; the list is `config/local-models.yaml`.

```http
GET  /api/v1/local-models                          → LocalModelsView { hardware, ollama, items: [… fit, installed, model_id, download] }
POST /api/v1/local-models/<id>/download { "anyway": false } → 202 LocalDownload (resumes after a cancel or a failure)
GET  /api/v1/local-models/downloads/<download id>  → LocalDownload { status, completed, total, step, resumed, model_id, error }
POST /api/v1/local-models/downloads/<download id>/cancel → LocalDownload
```

`fit.verdict` is `good`, `slow` (on the processor, or only just), `no` (`blocker: disk | memory`) or `unknown` (Ollama on another computer), with plain `reasons`. A download refuses `local_model.ollama_missing` (409), `local_model.no_disk` (507, never overridden) and `local_model.too_big` (422, unless `anyway`). Chat models come through Ollama's `/api/pull`; done means Ollama's `/api/show` knows the model, which is then switched on, or added as `ollama/<tag>`, in every picker. The embedder comes through Knowledge's `/kn/v1/embeddings/prepare`.

### Loaded models, shown models and OCR

```http
GET  /api/v1/local-models/loaded                → LoadedModelsView { state: ok|unreachable|too_old, items: [{ name, model_id, size_bytes, expires_at, keep_loaded, managed }], memory_bytes, crowded }
POST /api/v1/local-models/loaded/unload { name }       → LoadedModelsView
POST /api/v1/local-models/loaded/keep { name, keep }   → LoadedModelsView
POST /api/v1/local-models/warm { model }               → WarmResult { state: loading|loaded|skipped, note }
POST /api/v1/models/shown { id, shown }                → ModelInfo (Settings → Models, Add more models)
GET  /api/v1/knowledge/ocr                             → OcrView { enabled, language, installed: { rapidocr, tesseract } }
PUT  /api/v1/knowledge/ocr { enabled, language }       → OcrView
POST /api/v1/sources/<id>/ocr                          → Source (read a scanned PDF with OCR, whatever the setting says)
GET  /api/v1/pro/messages/<id>/shadow                   → ShadowOutcome (Pro, Flow lab; 402 in the free build)
GET    /api/v1/pro/smart-sections                   → { items: SmartSection[] }   (Pro, per person; 402 in the free build)
POST   /api/v1/pro/smart-sections                   { name, filter } → 201 SmartSection { id: sec_…, name, filter, position, created_at }
PATCH  /api/v1/pro/smart-sections/sec_…             { name?, filter? } → SmartSection
DELETE /api/v1/pro/smart-sections/sec_…             → 204
GET    /api/v1/pro/smart-sections/sec_…/threads     → { section, threads: [{id, title, updated_at}], total, capped, empty, cap }   (the matching threads, newest activity first, at most 500)
POST   /api/v1/pro/smart-sections/preview           { filter } → the same, without saving
                                                    filter: { engine?: gateway | claude_code | lab, days?, cost_over? (USD, a thread's total), notebook?, model?, title? }
```

Contracts in `localmodels.ts`, `api.ts`, `knowledge.ts` and `flows.ts`. `unload` and `keep` refuse a model NVX Ancile does not list with `local_model.not_managed` (409).

### Chat imports

Contracts in `packages/contracts/src/chatimport.ts`.

```http
POST /api/v1/imports/chats          multipart: file (conversations.json or the export's .zip), notebook_id? → 202 ChatImport
GET  /api/v1/imports/chats          → { items: [ChatImport] }  newest first
GET  /api/v1/imports/chats/<id>     → ChatImport { status, total, done, imported, duplicates, empty, messages, error }
POST /api/v1/imports/chats/<id>/cancel → ChatImport
```

ChatGPT, Claude and Open WebUI exports are read as they come: the branch you ended on, user and assistant text only. The file is kept in `<data>/imports` while the job runs, so a restart carries on from the conversation it reached. A conversation is recognised by the tool's own id and never brought in twice. Files up to 300 MB; `import.too_large`, `import.unreadable`, `import.unknown_format`, `import.empty`, `import.zip_no_chats`.

### Memory: one entry by hand

Contracts in `packages/contracts/src/memory.ts`. A person's own edit to a single entry, with the same auth as `PUT /memory/files/*`. No tool, MCP server or flow node reaches these routes; content from tools or sources can only propose (`/memory/proposals`).

```http
PATCH /api/v1/memory/entries         EditEntryRequest   → EntryChangeResponse
POST  /api/v1/memory/entries/move    MoveEntryRequest   → EntryChangeResponse
POST  /api/v1/memory/entries/delete  DeleteEntryRequest → EntryChangeResponse
POST  /api/v1/memory/entries/state   EntryStateRequest  → EntryChangeResponse   (M10: confirm, dispute, stale, refute, replace)
POST  /api/v1/memory/entries/resolve EntryResolveRequest → EntryChangeResponse  (M10: which of two entries holds)
POST  /api/v1/memory/staleness                          → MemoryStalenessResult (M10: re-check cited files)
```

Every body is strict and starts `{ path, key, occurrence = 0, base_sha, text_was }`. `key` and `occurrence` come from `GET /memory/files/<path>` (`MemoryEntryView.key` and `.occurrence`: which of the entries sharing a key it is, counting from 0 in file order, superseded ones included). `text_was` is the wording the person saw and decides whether anything clashed; `base_sha` is the file's last commit, reported back with a conflict. An edit adds `text` (up to 2,000 characters); a move adds `to_path`, `section?` and `confirm_wider?`.

The answer is `{ version, path, key, from_path, merged, changed }`. `version` is the one commit the call made, and `POST /memory/revert { sha: version }` is Undo for all three. A move is one commit touching both files. `key` is the entry's key now: the same, unless two lines shared it, when the touched one is given a fresh key. `merged` says a change made to the same entry meanwhile was merged in line by line.

Errors, all in the one shape (`docs/errors.md`): `409 memory.conflict` with `context.entry { op, key, occurrence, was, now, yours, now_by }` when the wording changed after the person looked (send it again with `text_was` set to `now` to keep going); `404 memory.entry_not_found`; `422 memory.invalid_entry`; `409 memory.entry_exists`, `memory.superseded_entry` and `memory.protected`; for a move, `409 memory.move_widens` (the entry leaves a private notebook's file; send `confirm_wider: true` after the person agrees), `memory.notebook_gone`, `404 memory.not_found` and `400 memory.file_unknown`. `GET /memory/files` adds `notebook { id, title, private, gone }` to a notebook's file, `GET /memory/history` adds `op` and `moved` to a commit, and the global event `memory.entry.edited { op, path, to_path?, key, commit_sha }` follows each commit.

### Memory: export and import

Contracts in `packages/contracts/src/memory.ts`.

```http
GET  /api/v1/memory/export/plan                      → MemoryExportPlan { files, entries, notebooks: [{ id, title, path, exists, private }] }
GET  /api/v1/memory/export?format=zip|bundle|markdown[&notebook=<id>][&private=leave_out] → the file, as a download
POST /api/v1/memory/imports/preview  MemoryImportRequest → MemoryImportPreview (writes nothing)
POST /api/v1/memory/imports          MemoryImportRequest { …, include: [0, 2] } → 201 MemoryImportView
GET  /api/v1/memory/imports                          → MemoryImportList
GET  /api/v1/memory/imports/<id>                     → MemoryImportView
POST /api/v1/memory/imports/<id>/decide { "accept": "all" | ["mpr_…"], "reject": "rest" | ["mpr_…"], "edits": { "mpr_…": "text" } } → MemoryImportDecisionResult
```

`MemoryImportRequest` is `{ origin: ancile | claude_code | chatgpt | markdown, filename?, text? | data_base64?, target: { kind: user | agents | notebook, notebook_id? } }`. An NVX Ancile export (zip, bundle or Markdown) keeps its own paths; the others go to `target`. Proposals from an import have `kind: imported`, `provenance: import` and `import_id`; they are left out of `GET /memory/proposals`. Accepted entries go into one commit (`memory(import): N entries from <label>`, trailer `Ancile-Import: mim_…`), so undoing any one of them (`POST /memory/proposals/<id> {decision: "undo"}`) reverts them all. A bundle cannot leave private notebooks out (`422 memory.export_bundle_whole`). `{decision: "undo"}` on a turned-down suggestion puts it back to waiting (nothing was written, so nothing is reverted); the inbox's bulk bar uses it for its one Undo.

### Branch, compare, merge

```http
POST /api/v1/messages/msg_01J9ZM…/branch      { "name": "Try a Bayesian framing" }
POST /api/v1/threads/thr_…/compare            { "a": "msg_…head A", "b": "msg_…head B" }
POST /api/v1/merge                            { "picks": ["msg_…", "msg_…"], "strategy": "synthesize", "title": "Best of both" }
```

### Read a long thread a page at a time

```http
GET /api/v1/threads/thr_…/path?limit=60                     the head end: the last 60 messages of the path
GET /api/v1/threads/thr_…/path?limit=60&before=msg_…        the 60 before that message (scrolling up)
GET /api/v1/threads/thr_…/path?limit=60&include=msg_…       from just above that message to the head (jump to it)
```

`ThreadPath` with `total` (messages on the whole path), `start` (where `messages` begins in it; 0 is the root) and `has_more` (`start > 0`). `limit` is 1 to 500; `head` and `exact` work as without paging. A page never starts on a message that only carries tool results: it reaches back to the answer that asked for them, so a page can hold a few more than `limit`. `before` or `include` not on the path is a 404. Without `limit` the whole path comes back as it always has (`start: 0`, `has_more: false`). The path is worked out from the thread's shape alone (ids and parents) and only the page's messages are read, so a 20,000-message thread imported from Claude Code answers its last page in tens of milliseconds. `GET /threads/:id/tree` reads content only for the nodes it draws.

Context: `GET /threads/:id/context-budget?head=&model=` answers `PathBudget`: the branch's estimated tokens for the model that would answer, `ratio` of its window, `level`, and `warn_at` (0.8: the meter warns and offers Compact now) and `compacts_at` (0.95: compacted by itself before sending). `used.tools` is the tools block the request declares. `compaction.level` is the size of summary (`page`, `paragraph`, `line`) this model reads. `fit` (HO1) answers, before a switch, whether the whole thread would fit the model: `needs_summary`, `tokens_now`, `tokens_after` (null: no summary can make it fit), `level` (`full` or a size) and `summary_ready`. A Claude Code thread uses Claude Code's own count instead (`/claude-code/threads/:id/live`). `POST /threads/:id/compact {head?, model?}` keeps the cut at every size, made for the window of `model` (default: the thread's); `CompactResult.levels` lists them (docs/prompt-caching.md, Changing model).

### Usage

`GET /api/v1/usage?range=day|week|month&tz=Europe/London` answers `UsageReport` (`packages/contracts/src/usage.ts`): totals of tokens in, out and from cache, recorded cost and answers, over today (by hour) or the last 7 or 30 days (by day), cut at midnight in `tz` (an IANA zone; UTC when absent; 400 when unknown). `series` has every bucket, empty ones included, with tokens per engine; `by_engine` splits `gateway` (chat and flows), `claude_code`, `lab` and `other`; `by_model` lists the six busiest models and folds the rest into one row with `model_id: null`. `by_purpose` says what the spend was for: `chat` (answers kept on a message) and every other model call Ancile made, each counted once when it finishes (`factcheck`, `memory`, `decision`, `permission`, `title`, `compare`, `thread`, `web`, `knowledge`, `other`), with `calls` as well as tokens and cost; `totals` and the spend caps include them, `answers` counts chat answers only. A call stopped before its provider reported usage leaves no row. `estimated_cost_usd` is the part of the cost that is Claude Code's own estimate at API list prices, not a bill. GPU compute is the Controller's month (`GET /compute/costs`).

`GET /api/v1/usage/cache?range=day|week|month&tz=Europe/London` (CA7; `week` when absent) answers `CacheReport` (`packages/contracts/src/cache-ledger.ts`) from the cache ledger: `totals` (calls, how many reported cache figures, input and hit tokens, `hit_rate` over the reported calls only, cost, `cost_if_cold_usd`, `saved_usd`, which is negative when cache writes cost more than reads saved, `misses`, and, only when above zero, `prefix_breaks`: requests whose start was not the bytes the last one sent with no new epoch or model to explain it, CA6a), `by_notebook` and `by_model` (the eight busiest each), and `top_reasons` (the five miss reasons that covered the most calls, from `CACHE_MISS_REASONS`). How a reason is worked out: docs/prompt-caching.md (The cache ledger).

Claude Code's plan figures are also kept over time in `core.plan_limit_samples` (a sample when a window's share changes, or hourly), and engine context records (`provenance.engine_context`) carry `full_tokens`, the whole path's size, since track E. Pro's Engine insights read both.

### Engine insights (Pro)

`GET /api/v1/pro/insights/engines?days=7|30|90[&notebook_id=]` answers `proai.EngineInsightsReport`: `uses` (engine and model, local or not, answers, tokens, cost, purposes, top notebooks), `cost` (daily series by notebook, notebooks, dearest threads), `headroom` (each plan window's daily peak and trend), `context` (tokens sent, the full history's size, saved, saved share and dollars) and `suggestions` (a closed list of kinds). The free build answers it, and `GET /api/v1/pro/insights`, with `402 pro.feature_required` (`PRO_SEAM_ROUTES` in `packages/contracts/src/pro.ts`).

### Start-up, backups and Pro's data

Contracts in `packages/contracts/src/system.ts`.

- `GET /api/v1/system/startup` answers `StartupStatus`: `running`, or `stopped` with the error that stopped Core before it opened the database (`system.database_newer`, `system.backup_failed`, `system.disk_full`, `system.migration_failed`), the `actions` that fit, every backup, the one it suggests restoring, and the backups folder. While stopped, Core answers every other `/api/v1` route with that same error.
- While stopped: `POST /api/v1/system/startup/restore {backup}` (a name from the list; a safety backup of what is there now is taken first), `POST /api/v1/system/startup/retry`, and `POST /api/v1/system/startup/continue-without-backup` (only after `system.backup_failed`; the next start updates once without a backup). Each answers `{restarting}`: true when the desktop app starts every service again.
- Restore from the setup step (staged, because a restore replaces the whole database): `GET /api/v1/system/restore` answers `StagedRestoreState` (the marker in `<data>/backups/restore-staged.json`, and whether Core restarts itself), `POST /api/v1/system/restore/stage {backup}` only chooses (nothing changes), `DELETE /api/v1/system/restore` drops the choice (not while it is applied), and `POST /api/v1/system/restore/apply` asks for the restart (`{restore, restarting}`). At the next start Core applies it before opening the database and answers `system.restoring` on every route; `GET /system/startup` carries the marker as `restore` (`state`, `step`, `attempts`, `safety`, `error`). A restore a restart interrupted starts again from the marker and does not take a second safety copy. Backups are not encrypted, so no passphrase is involved.
- `GET /api/v1/system/backups` answers `BackupList`; `POST /api/v1/system/backups` takes one now (`reason: "manual"`).
- `POST /internal/v1/desktop/backup {reason: "before-downgrade"}` (service token): the desktop app before it installs an older build.
- `GET /api/v1/system/pro-data` answers `ProDataSummary` (each table in the `pro` schema and its rows); `GET /api/v1/system/pro-data/export` answers `ProDataExport`, every row as JSON (bytes as base64), as a download. Both work in the free build and with a lapsed licence: Pro's data is never locked away or deleted.

### The desktop app

Contracts in `packages/contracts/src/desktop.ts` (and `license.ts` for the update offer). The Cockpit has no native access, so the desktop shell and the Cockpit meet in Core (`services/core/src/system/desktop.ts`).

- `GET /api/v1/system/desktop` answers `DesktopState`: `close` (`ask`, `tray` or `quit`: what closing the window does), `hidden`, `warming` (services still starting after the window opened), `last_update` (from, to and notes of the last update, for the one-time "What changed" sheet) and `pro` (the desktop extras are on). `PUT` takes `{close}`.
- `POST /api/v1/system/desktop/command {command}` (`quit`, `update.check`, `update.restart_now`, `update.on_quit`, `update.tonight`, `update.cancel`, `update.go_back`) queues a command for the shell; answers 202. `update.go_back` answers `402 pro.feature_required` (feature `desktop`) without Pro.
- `GET /api/v1/system/updates` answers `{channel, beta_available}`; `PUT` takes `{channel}`. `beta` answers `402 pro.feature_required` without Pro, and a lapsed Pro install is given `stable`.
- `GET /api/v1/system/update-offer` answers the update on offer with `notes`, `size_bytes`, `state` (`available`, `downloading`, `ready`, `waiting`, `installing`, `failed`), `progress`, `when` (`none`, `quit`, `tonight`), `scheduled_for`, `error` and `previous_version`.
- `GET /internal/v1/desktop/poll?after=<seq>` (service token; `counts=1` for the numbers only; `epoch=<n>&wait=<seconds>` to hold the request, at most 55 seconds, until a notification or command is queued, the close choice changes or a count moves, and only while `epoch` is still the one the last answer carried) answers `DesktopPoll`: the notifications to show (an approval waiting, a run of 30 seconds or more, a notice in a category set to Desktop; a private notebook gives no body), the commands, the close choice, how many runs are working and approvals waiting, and `background` (Pro). `PUT /internal/v1/desktop/close`, `POST /internal/v1/desktop/window {visible, focused, warming}`, `POST /internal/v1/desktop/updated {from, to, notes}` and `POST /internal/v1/desktop/update-offer` are the shell's other calls.
- `POST /internal/v1/desktop/approval-action {approval_id, action}` (service token, Pro): a button on a notification. Refused with `402 pro.feature_required` in the free build, `403 desktop.critical_in_app` for a critical request and `409 desktop.already_answered`; otherwise answered once, on the exact request, leaving no grant.
- `GET /internal/v1/desktop/tray` (service token) answers `DesktopTray`: the newest five threads (`{id, title, private}`; the title of a thread in a private notebook is "Private thread", and a thread Core cannot place is treated as private) and the oldest approval waiting (`approval`, an id only). The tray menu reads it.
- Pro: `GET /api/v1/pro/desktop/links` answers `{allowed}`; `POST` and `DELETE /api/v1/pro/desktop/links/allow` record and withdraw the yes to "Allow links from this app".

### Why did the AI say this?

```http
GET /api/v1/messages/msg_01J9ZR…/explain
```

This returns the `Explain` schema: the answering model and every attempt, the memory pack (files, commits, entries), retrieved chunks with scores and whether each was cited, tool calls with their permission outcomes, compaction, usage, and fact-check. `origin` says where it was written: `ancile`, `claude_code_live` (a Claude Code turn sent from NVX Ancile), or `claude_code_import` (written by Claude Code in a terminal and brought in from its transcript, so there is no retrieval or citation record; the Why panel says "Written before import, no citation record").

### Citations after a source is removed or changed

```http
GET /api/v1/messages/msg_01J9ZR…/citations
```

Answers `CitationStatus` (`packages/contracts/src/knowledge.ts`): each `citation_ref` of the answer with `state` `current`, `changed` (the source was read again and the passage is gone or different), `removed` (deleted or merged away, with `removed_at` and `merged_into`) or `unknown` (could not be checked). Deleting (`DELETE /sources/:id`) or merging away (`POST /sources/merge`) a source records a tombstone in `core.source_tombstones` first. `GET /messages/:id/factcheck` carries `previous`: the check before the newest, its score and summary, and `sources_changed`, `removed`, `changed` and a `note` in words.

### Checking a highlighted claim

```http
POST /api/v1/messages/msg_01J9ZR…/selection-checks
{ "text": "Error code E-17 means the impeller is blocked.", "kind": "prose", "web": false, "again": false }
```

Answers `{ check, cached }` (`SelectionCheck`, `packages/contracts/src/factcheck.ts`) after one model call, or the plain error: `routing.no_chat_model`, `factcheck.judge_not_allowed`, `factcheck.still_writing`, `factcheck.selection_too_long`. `check` has the `verdict` (`holds`, `partly`, `doesnt_hold`, `cant_tell`), a one-line `headline`, the `corrected` claim, up to five `evidence` lines (each with `origin` `source`, `web`, `run` or `model`, and its `source`), one `closing` line, who checked (`checker_model_id`, `checker_family`), `cost_usd` and `billed` (`key`, `plan`, `free`), what the web did (`web.used`, `web.note`, and `web.reason`: `none`, `private`, `blocked`, `budget`, `failed` or `ask` when Strict waits for your yes) and what the sandbox did (`ran`). It is recorded on the message (`provenance.selection_checks`) and returned by `GET /messages/:id/selection-checks` and in `GET /messages/:id/explain` as `selection_checks`. `POST /messages/:id/factcheck` takes an optional `{ web?, critical?, models?, again?, reextract? }` (`critical` checks in mission-critical mode for this answer, `models` is your pick of checkers, `again` skips the verdict cache, `reextract` finds the answer's claims again instead of reusing the ones kept from the first check). A check's `status` is `running`, `done`, `failed` or `cancelled` (stopped by the person; its `error` is `run.cancelled`) and answers `202 { factcheck_id, run_id, stream_url, web: { used, note } }`, or `200 { needs_choice }` (`FactcheckNeedsChoice`: every ready chat model with its tier, a `suggested` pair, the `floor`) when a critical check cannot find two independent standard-or-frontier checkers and nothing was started. Each claim carries `check` (`tier_used`, `model_id`, `escalated_from`, `cached`, `degraded`, `general_knowledge`, and `checkers`: every checker with its `verdict` and `confidence` when a mission-critical check asked two), web evidence carries `via` (`route`, `label`, `model_id`, `cost_usd`, `free`), the check's `scope.web_lookups` lists each lookup the same way, and the check carries `critical`. `GET /factcheck/web` answers `FactcheckWebStatus`: whether a lookup can run (`ready`, `via`, `reason`), today's `spent_today_usd` against `cap_usd`, and `routes` in the order they are tried, each `ready`, `rested` (with `reason` and `rested_until`), `no_model` or `no_key`, with `free_left` for Gemini. `GET /notebooks/:id/verdict-cache` answers `VerdictCacheState` (`scope`, `entries`, `can_share`, `share_note`); `POST /notebooks/:id/verdict-cache {shared}` moves the notebook's source-free verdicts to the global cache or back (`privacy.denied` in a private notebook unless Settings → Private notebooks allows it). A notebook's `critical` and `share_checks` are on `Notebook`; `critical` is patchable. `PATCH /models/:id {tier}` pins a model's tier (null works it out again) and `GET /models` carries `tier`, `tier_label` (the same tier as frontier, standard, small or tiny) and `tier_source`; the run's stream carries `factcheck.claim` events (a claim found, a verdict landed).

### Languages in a notebook

`GET /api/v1/notebooks/:id/languages` answers `NotebookLanguages`: the languages of the notebook's ready sources (ISO 639-1, detected at ingest), whether they are `mixed`, the embedder and whether it is multilingual, and `multilingual_option` (the model to switch to; null when the embedder already is one).

### Routing chains

`GET /api/v1/routing` lists each editable task class as a `RoutingChain`: `configured` (your saved order, or the YAML's), `default` (the YAML's), `custom`, and `chain` (who routing tries right now, counting only models that can answer). Saving and resetting answer with the updated `RoutingChain`:

```http
PUT /api/v1/routing/chat.default
Content-Type: application/json

{ "chain": ["openai/gpt-5.5", "anthropic/claude-sonnet-5-5"] }
```

```http
DELETE /api/v1/routing/chat.default      ← back to config/routing.yaml
```

A saved chain wins over `config/routing.yaml` in the gateway at once. Refused: an unknown task class (`routing.task_class_unknown`), an empty chain (`routing.chain_empty`), an id that is neither a model nor already listed for the class (`routing.model_unknown`), and an embedding or rerank model (`model.not_chat`).

### Compute (proxied to the Controller)

```http
POST /api/v1/compute/nodes/nod_01J9…/actions
Idempotency-Key: 5f1c2e9a-…
{ "action": "start", "idempotency_key": "5f1c2e9a-…" }

→ 202 { "operation_id": "opn_01J9…" }
```

Follow the confirmation chain on `/api/v1/events` (`node.operation`) or `GET /api/v1/compute/operations/:id`.

### Automations

```http
POST /api/v1/automations
{ "kind": "ask_model", "title": "Morning brief", "cron": "0 8 * * 1-5",
  "config": { "prompt": "What changed in my sources since yesterday?", "notebook_id": "nbk_01J9…", "model": null } }

→ 201 AutomationView
```

Kinds: `ask_model` (`prompt`, `notebook_id?`, `model?`), `run_flow` (`flow_id`, `prompt`, `notebook_id?`), `recheck_sources` (`notebook_id`), `notify` (`title`, `body?`). The schemas are `CreateAutomationRequest` and `UpdateAutomationRequest` in `packages/contracts/src/ops.ts`.

- `GET /automations` lists your own first, then the built-in jobs.
- `PATCH /automations/:id` takes `enabled`, `cron`, `config`, and `title` for your own. A built-in job's `config` may only hold its `options`, and is merged into what it has.
- `POST /automations/:id/reset` puts a built-in job back to `config/automations.yaml`.
- `DELETE /automations/:id` deletes one of your own.
- `POST /automations/:id/run` runs one now.

A schedule that can't be read is `automation.bad_schedule`; one more often than every 5 minutes is `automation.too_often`. Changes are kept in Core's database, never written to the YAML file.

### Activity

Read-only (docs/activity.md). Nothing here starts, stops or signals anything.

| Method | Path | Body | Answer |
|---|---|---|---|
| GET | `/activity` | | `ActivityResponse`: `items[]` (closed shape: `id`, `kind` run, claude_session, subagent or shell, `title`, `detail`, `state` running, waiting, finished, failed or stopped, times, `thread_id`, `thread_title`, `message_id`, run `run_kind`, `run_status`, `progress {done,total}`, Claude Code `session_id`, `project`, `held` terminal or recent), `running`, `import` (the background import's progress or null), `at` |
| POST | `/activity/typing` | `{ ms? }` (0 to 10,000) | 204. The person is typing: a background import of Claude Code sessions waits. The Cockpit sends it only while an import runs, at most every 1.5 s, and never what was typed |

### Runs ledger (RL1a)

Read-only. One row per run, whatever its kind, with no content in it (contracts `runs.ts`).

| Method | Path | Query | Answer |
|---|---|---|---|
| GET | `/runs` | `notebook`, `model`, `kind`, `status`, `from`, `to` (ISO), `cursor`, `limit` (1 to 200, default 50) | `RunLedgerPage`: `rows[]` newest first, `next_cursor`, `totals` (`runs`, `cost_usd`, `estimated_usd`, `plan_usd`, `unrecorded`) over the whole filter, and `kept_days` (90). A notebook in Recently deleted is hidden; its rows return when it is restored. |
| GET | `/runs/:id` | | One `RunLedgerRow`, or 404. |
| GET | `/runs/stop-all` | | `StopAllPreview` (RL1b): counts per kind of what Stop everything would stop, your own automations running, whether they are held, and the running GPU nodes (listed, never stopped). Counts only, no titles. |
| POST | `/runs/stop-all` | | `StopAllResult`: `stopped` counts per kind, `failed` (each `run.stop_all_partial` with a reason), `automations_held`, `nodes`, `took_ms`. Cancels every run that has not ended through the same compare-and-set as a single Stop, interrupts Claude Code turns, stops chat imports and a re-embed, and holds your own automations. Answers inside one second. Open to a script with the install key; logged with who called it. Each stopped run records `stopped_by: stop_all`. Bus: `runs.stopped_all {stopped, failed}`. |
| POST | `/automations/resume` | | `{automations_held: false}`. Your own automations run again. The paired browser only. |

A figure Ancile does not have is `null` (not recorded), never 0. `cost_usd` is money (`cost_basis` reported or estimated); a plan run has `plan_usd` instead, so it is never shown as money. The bus topic `run.ledger.changed {run, status, kind}` says a row moved; read the row from here. The ledger is written inside the run's own transactions and settled when the run ends or pauses; a run that vanished is settled Failed with `error_code` `run.vanished`.

### Runs ledger: automations, compute and daily totals (RL1c)

| Method | Path | Query | Answer |
|---|---|---|---|
| GET | `/runs` | adds `parent` (a run id) | Only the runs that run started: an automation firing's answers. |
| GET | `/runs/days` | `notebook`, `model`, `kind`, `from`, `to` (`YYYY-MM-DD`, UTC), `limit` (1 to 500, default 100) | `RunLedgerDays`: `days[]` newest first (`day`, `kind`, `engine`, `model`, `notebook_id`, `runs`, `succeeded`, `failed`, `stopped`, tokens, `reported_usd`, `estimated_usd`, `plan_usd`, `unrecorded`), `totals` and `kept_days`. A notebook in Recently deleted is hidden; its days return when it is restored. |

- `GET /runs` now also says `has_older: true` when runs older than 90 days exist as daily totals. Per-run rows older than 90 days (Free) are rolled into `core.run_ledger_days` and removed by the existing clean-up job; a second pass on the same day changes nothing.
- An automation firing (your own automations only; built-in housekeeping is not a run) is a row of kind `automation` with `automation: { automation_id, trigger: schedule | run_now | late, outcome: sent | busy | unchanged | skipped | failed }`. The chat turn it starts has `parent_run_id` set to it. The parent's `cost_usd`, tokens and `models` are its children's, added when the row is read and never stored, so `totals` count each answer once. A firing that starts nothing still has a row (`children` absent). A held automation records nothing new; Run now on a held one records as usual. A firing left open when Core stopped settles as Failed (`run.vanished`).
- Compute: a tool's create, start, stop or terminate is an entry in the asking run's `compute[]` (`ComputeEffect`: node, listed rate, `estimated_usd`, `settled_usd` once the Controller's total is known and one run used the node, the reason). A person's action from Compute is its own row of kind `compute`, `engine` `local`, no cost, no task state. Node spend is never added to `cost_usd`; use `nodeSpend()` from the contracts for the sum and its basis.
### Task state (HO2b)

The short record of what a thread's work decided and changed (contracts `agent-state.ts`). It holds ids, hashes, relative paths and short lines, never thread text or tool output.

| Method | Path | Query or body | Answer |
|---|---|---|---|
| GET | `/threads/:id/task-state` | `head` (a message id of the thread; default the open branch) | `TaskStateView`: `shown` (false until the state says more than the thread's title), `run_id`, `rev`, `state`, `render` (the bounded text a model reads), `refreshed_at`, `refresh_failed`, `changed_since` (applied files whose bytes on disk are no longer the recorded ones), `private_unrefreshed`. |
| POST | `/runs/:id/resume-check` | none | `ResumeCheck` (HO2c): `lines` (each `code`, `severity` `blocks` or `asks`, what differs and what to do), `may_have_run`, `regated` (each step that would run again, put through the gate on its real arguments now), `can_resume`, `needs_folder`, `clear`. Writes `resume.checked` to the run's record and changes nothing else. Open to the install key. |
| POST | `/runs/:id/resume` | body `{ acknowledged? }` | `{ run_id, resumed, check }`. Runs the check, and puts an interrupted run back in the queue only when nothing blocks and the lines that ask were read (`acknowledged`). Any other run status is a 409 `run.resume_mismatch`. The paired browser's alone. A run cut off after it caused something never retries on its own (GR14). |
| POST | `/runs/:id/hand-to` | body `{ harness: claude_code \| gpu_node \| lab }` | `HandToResult`: the record as `RunRecordExport` v1, what the harness takes (`consumes`), the text for `ClaudeCodeCheckpoint.prefix` (null for a harness that takes it natively), one `note` line ("2 open items were given as text") and `left_out`. A cloud engine is refused for a thread whose data stays on this machine. The paired browser's alone. To start Claude Code with it, send the turn with `handoff_run_id`. |
| POST | `/runs/:id/ask` | none | `{ thread_id, from_run_id, notebook_id }`: a new thread in the same notebook, opened with the run's record and summary and carrying a copy of its task state. |
| GET | `/threads/:id/handover` | none | `HandoverView`: `critical_default` (remembered per notebook, off at first) and `waiting` (a critical handover not yet confirmed). |
| POST | `/threads/:id/handover` | body `{ model_id, run_id, rev, critical? }` | `HandoverResult`. Records `handoff.made`; with critical handover on, the next turns offer no tools and the model restates the goal, open items and next step until `confirm`. `critical` given is remembered for the notebook. A model a private thread may not use is a 403 `handover.model_not_allowed`. The paired browser's alone. |
| POST | `/threads/:id/handover/confirm` | none | `HandoverView`. Records `handoff.confirmed`; tools are offered again. The paired browser's alone. |
| POST | `/runs/:id/undo-file` | body `{ path }` | Puts one file a run changed back as it was before the run (same guards as undo), and records it as `reverted` in a lab run's task state. Answers with `path`, `result` (`restored` or `removed`) and the fields of an undo (below). The paired browser's alone. |
| PATCH | `/threads/:id/task-state` | `head` as above; body `{ run_id, rev, edits[] }` (`goal`, `next`, `plan`, `decision_edit`, `decision_remove`, `item_add`, `item_edit`, `item_close`, `item_reopen`, `file_mark`) | The new `TaskStateView`. Each edit is an event with trust `person`. A `run_id` or `rev` that is not the current one for that branch is a 409 `task_state.changed_since` carrying the current state; an edit of a line that is gone is a 409 `task_state.line_gone`. |

A branch has its own state: it starts from the state of the nearest earlier run on its path. A model's refresh (made by a compaction) never replaces a goal, plan or next step the person wrote. Merge (`POST /merge`) takes `task_state: 'a' | 'b' | 'none'` (default `a`): the new thread starts from that branch's state. The bus topic `task.state.changed { thread, run, rev }` says a thread's state moved; it carries no content.

### Undo (LB5)

Every engine's file changes are checkpointed in a shadow git store per folder (`<data>/undo/<id>/`), contracts `undo.ts`. An undo is planned first (`preview: true`), then done with the same body.

| Method | Path | Query or body | Answer |
|---|---|---|---|
| GET | `/runs/:id/undo` | none | `RunUndo`: `line` ("3 files put back. Not undone: 1 push, npm install (node_modules)."), `not_undone`, `files`, the folders and each step's file count, `enabled`, `off` (`git` or `disk`), and `undone` (the last undo, for Redo). Open to the key. |
| POST | `/runs/:id/undo` | `UndoRequest`: `scope` (`run`, `step`, `after`), `call`, `only`, `preview`, `choices` (a path to `keep` or `take`), `refs`, `folder_id` | `UndoOutcome`: `state` (`preview`, `done`, `nothing`), `files` (each with `action` and, when changed since, `conflict.cause`: `outside`, `run`, `later`), `counts`, `failed`, `too_large`, `refs` (the project's git: what moves, what is not undone), `undo_id`, `redo`. A file changed since is kept unless `choices` says `take`. A run still working is a 409 `run.already_running`. Paired browser only. |
| POST | `/messages/:id/undo-to` | `UndoRequest` | Go back to the state before the run that answered this message, and every run since in the thread (`UndoOutcome`). Paired browser only. |
| POST | `/undo/:id/redo` | `UndoRequest` | Return to the folder as it was before that undo. A second redo is a 409 `undo.already_done`. Paired browser only. |
| GET | `/undo/status` | none | `UndoStatus`: whether Undo is on, the disk each folder's store uses and its checkpoints. |
| GET | `/undo/folders/:id/history` | `limit` | A folder's checkpoints, newest first (the same list the history view shows as the `checkpoint` kind). |
| POST | `/undo/tidy` | none | Pack the stores and forget checkpoints older than 30 days (never the newest, never one kept). Paired browser only. |

## Core ↔ Knowledge (`/kn/v1`)

Internal, bearer `ANCILE_SERVICE_TOKEN`.

```http
POST /kn/v1/search
{ "query": "dropout rate", "notebook_ids": ["nbk_…"], "k": 12, "mode": "hybrid", "rerank": true }

→ { "items": [ { "chunk_id": "chk_…", "source_id": "src_…", "title": "Trial B final report",
                 "text": "…", "context_blurb": "…", "score": 0.031, "rerank_score": 0.92,
                 "char_start": 18231, "char_end": 18902, "page": 14, "heading_path": ["Results","Attrition"] } ] }
```

`POST /kn/v1/websearch` is free web search with no key (the DDGS library, docs/search.md). It takes `DdgsRequest` (`query`, `kind`: general or news, `max_results`, `proxy`: Core's http proxy setting, `timeout_s`) and answers `DdgsReply`: `state` (`ok`, `empty`, `throttled`, `blocked` or `unavailable`), the `results`, and `skipped`, each backend it left out with its reason (`rate_limit`, `bot_check`, `timeout` or `error`). A refusal is a state, not an error: a robot check is never solved, and Core rests the engine. The query is not logged.

`POST /kn/v1/passages/check` takes `{ workspace_id, items: [{ ref, source_id, text_sha256 }] }` (up to 500) and answers each with `state` `current`, `changed` or `removed`, the source's title and `deleted_at`. A passage is current when its chunk is in the source's current version with the same hash, or when the same text moved to another chunk. `GET /kn/v1/notebooks/{id}/languages` answers `NotebookLanguages`. Each `Source` carries `language`.

```http
GET  /kn/v1/embeddings         → EmbeddingStatus { active_model_key, configured_model_key, local_model_key, reembed: { status idle|running|paused|failed, reason, retry_at, done, total, percent, … }, waiting, context }
POST /kn/v1/embeddings/check   → EmbeddingStatus (look for a changed embedding model now)
PUT  /kn/v1/embeddings/config  KnowledgeEmbedConfig { primary, local }   (Core sends it at start and after every change; starts a re-embed at once)
GET  /kn/v1/embeddings/config  → { config }
POST /kn/v1/embeddings/cancel  → EmbeddingStatus (stop; the vectors made so far are kept for 14 days)
POST /kn/v1/embeddings/resume  → EmbeddingStatus
GET  /kn/v1/embeddings/counts  → { passages, tokens } (for Core's cost estimate)
```

Notebook merge (docs/notebooks.md), Core only:

```http
GET  /kn/v1/notebooks/{into}/merge-preview?from={from}&workspace_id=  → KnMergePreview { move, already, duplicates, versions }
POST /kn/v1/notebooks/{into}/merge       { from_id, workspace_id } → KnMergeRecord { moved, already, merged }
POST /kn/v1/notebooks/{into}/merge/undo  { from_id, workspace_id, record } → { restored }
```

Core serves both to the Cockpit as `GET /api/v1/knowledge/embeddings` and `POST /api/v1/knowledge/embeddings/check`. See docs/configuration.md (Changing the embedding model).

Meaning search (Settings → Sources), one embedding model for the install:

```http
GET  /api/v1/knowledge/embeddings/config            → EmbeddingConfigView { model_id, name, local_model_id, local_name, options[], remote_unlocked }
PUT  /api/v1/knowledge/embeddings/config            { model_id, estimate_id? } → EmbeddingConfigView   (browser session only)
GET  /api/v1/knowledge/embeddings/estimate?model=   → EmbeddingEstimate { estimate_id, passages, tokens, extra_disk_mb, free, cost_usd, node, new_sources_note, expires_at }
POST /api/v1/knowledge/embeddings/cancel            → EmbeddingStatus
POST /api/v1/knowledge/embeddings/resume            → EmbeddingStatus
```

Changing the model re-embeds in the background and is the paired browser's alone (`403 auth.browser_session_required` for a script with the install key): a provider or a GPU node would take your passages off this computer. A model on this computer (fastembed) or in Ollama is free. A provider or a node is Pro (feature `embed_remote`; `402 pro.feature_required` in the free build) and needs the `estimate_id` of a fresh estimate for that model (`409 embed.estimate_needed`). Errors: `embed.model_unknown`, `embed.model_missing`, `embed.dimension_unsupported` (docs/errors.md). Progress also arrives as the global events `embed.progress` and `embed.reindex.started`.

`POST /internal/v1/openai/embeddings` (service token) is OpenAI-compatible: `{ model, input, metadata }`, where `model` is a registry id such as `ollama/bge-m3` and `input` is a string or up to 256 strings. It asks that one model and never another: vectors from different models do not belong in one index. `metadata.notebook_ids` (comma separated) names the notebooks the text belongs to; a model that is not on this computer or your own network is refused (`403 embed.kept_local`) when any of them is private or keeps its data here, and when none is named. `metadata.input_type` is `query` or `document` (the model's own prefix is added), `metadata.priority: "background"` is put off with `429 gateway.busy` while a run is active or ended in the last minute, and every call is a row in Usage with the purpose `knowledge`. A call to `/internal/v1/openai/chat/completions` that names `task:knowledge.*` or `metadata.purpose: "knowledge"` gets the same notebook check: hosted models are dropped from its chain for a private notebook.

```http
GET  /kn/v1/embeddings/local?model=BAAI/bge-small-en-v1.5  → { model, installed, downloadable } (never downloads)
POST /kn/v1/embeddings/prepare { "model": "BAAI/bge-small-en-v1.5" } → { model_key, dim } (fastembed's own download; 409 embed.download_off)
```

Core's one-click local models use these for the embedder.

Knowledge calls back to Core's `/internal/v1/openai/chat/completions` and `/internal/v1/openai/embeddings` (OpenAI-compatible) for every model call, so the Gateway traces and routes them.

## Core ↔ Controller

- **Data plane:** standard OpenAI-compatible endpoints. The `model` field is a route alias. Core understands these errors:
  - `503 {"error":{"code":"node_waking","eta_s":80}}`: the request is queued; wait or fall back.
  - `402 {"error":{"code":"cost_cap"}}`: a policy veto; fall back without retrying.
- **Control plane:** `/control/v1/nodes`, `/nodes/:id/actions`, `/operations/:id`, `/operations/:id/stream`, `/costs`, `/rules`, `/routes`, `/events`. The whole contract is `packages/contracts/src/controller.ts`.
- **Conformance:** the suite in `services/controller/test/contract` checks any implementation that claims to be a Controller.

## Ancile as an MCP server (Phase 5)

`/mcp` (Streamable HTTP). Tools: `ancile.search`, `ancile.read_source`, `ancile.list_notebooks`, `ancile.memory_read`, `ancile.add_note`. Every call is permission-checked with the client as an `external:<name>` principal.

## MCP servers and tools

Under `/api/v1` (shapes in `packages/contracts/src/mcp.ts`, docs/plugins.md). Servers from `config/mcp.yaml` have the id `file:<name>` and are read-only here, except for their tools.

| Route | Does |
|---|---|
| `GET /tools` | Every tool the model can call, with tier and source |
| `GET /mcp/servers` | `{items: McpServerView[]}`: app and file servers, live status and tools |
| `POST /mcp/servers` (CreateMcpServerRequest) | 201 with the view; connects in the background (status `connecting`) |
| `GET /mcp/servers/:id` | One server's view |
| `PATCH /mcp/servers/:id` (UpdateMcpServerRequest) | Change an app server; reconnects when how it connects changed. `secrets` is the whole list: keys left out are deleted, a key without a value keeps the stored one |
| `DELETE /mcp/servers/:id` | 204; disconnects, removes its tools and secrets |
| `POST /mcp/servers/:id/test` | Reconnect now; the view after the attempt |
| `GET /mcp/presets` | `{items: McpPreset[]}`: the Add server list, each with its fields, whether its runtime (Node or uv) is installed (`available`, `missing` in words) and whether it is `added` |
| `POST /mcp/presets/:id/add` (AddMcpPresetRequest) | 201 with the server after its first connection attempt (`status`, `last_error`); secret fields go to the encrypted store and never come back |
| `PATCH /mcp/servers/:id/tools/:tool` (UpdateMcpToolRequest) | Tier (`null` goes back to the server's own) or switch a tool off; applied at once |
| `GET /mcp/approvals` | `{items: McpToolApproval[]}`: each server's approved tool list, NVX Ancile's host and Claude Code's own, with `state` and the `diff` when changed |
| `POST /mcp/approvals/:key/approve` (ApproveMcpToolsRequest `{fingerprint}`) | Approve the list a changed server offers now. `key` is `host:<name>` or `claude_code:<name>`. A fingerprint that is no longer current is 409 `mcp.tools_changed_again` |

Secret values are never returned: a secret is `{key, set}`. Changes are published as `mcp.server_changed`. A server's view carries `approval` (its McpToolApproval), and a tool held back since its server changed has `held: true`. Tool-list changes are published as `mcp.tools_changed`.

## Repositories and GitHub

Under `/api/v1` (DESIGN §17, docs/repos.md):

| Route | Does |
|---|---|
| `GET /repos` · `POST /repos {path, name?}` · `DELETE /repos/:id` | List, add (any folder inside the repository), remove |
| `GET /repos/linked?thread_id=&notebook_id=` · `POST /repos/link {scope, scope_ref, repo_id or null}` | The repository a place works in; link or unlink |
| `GET /repos/:id/status` · `/diff?path=&staged=` · `/log?limit=` · `/branches` | Branch, upstream, ahead/behind, changed files; diffs; history; branches |
| `POST /repos/:id/actions {op, …}` | `stage`, `unstage`, `commit`, `switch`, `pull` (fast-forward only), `push`, `fetch`, `stash`, `stash_pop`: the person acting, from the Repo panel |
| `GET /repos/:id/suggest-message` | A commit message drafted from the staged files |
| `GET /github/access` · `PUT /github/token {token or null}` | How GitHub is reached (gh, token, none); save or forget a token |
| `GET /repos/:id/pulls` · `POST /repos/:id/pulls {title, body?, base?, draft?}` | Pull requests; open one from the current branch |
| `GET /repos/:id/runs` · `/runs/:run/log` · `POST /runs/:run/rerun?failed=` | Actions runs, the failed log, re-run |
| `POST /mcp/presets/github {token?, read_only?}` | Add (or update) the official GitHub MCP server as an app server; answers `{server, runner, health, view}` |

## Files (the code editor)

Under `/api/v1` (packages/contracts/src/files.ts). Only the workspace (labs included), registered repositories and Claude Code project folders are reachable; paths are resolved with symlinks followed and must stay inside one of them.

| Route | Does |
|---|---|
| `GET /files?path=&thread_id=` | Read one file (up to 2 MB): `{path, name, root {kind, path, label}, content, bytes, sha256, modified_at, binary}`. Runs the gate as `fs.read` (principal `person:editor`); only a refusal stops it |
| `PUT /files {path, content, base_sha256, thread_id?, confirmed?}` | Save it. Runs the gate as `fs.write` on the real path. A refusal is `files.write_denied`; an ask is `409 files.needs_confirm` until the person sends `confirmed: true`, which is logged as an approved decision. A `base_sha256` that is not the file on disk is `409 files.changed`. Written to a temporary file, then renamed over the target |

## Artifacts

Under `/api/v1` (packages/contracts/src/artifacts.ts, docs/artifacts.md). Artifacts are parsed from the answers that wrote them; Core never serves one as a page.

| Route | Does |
|---|---|
| `GET /threads/:id/artifacts` | `{items: [{key, type, title, allow_network, network_changed_at, versions: [{version, message_id, created_at, type, title, language, content, on_path}]}]}`. Every answer on any branch that wrote the same key is a version, oldest first |
| `PUT /threads/:id/artifacts/:key/network {allow}` | Record the person's decision to let one artifact reach the network (https only). Off until this is called. Logged |

## Code interpreter

Under `/api/v1` (packages/contracts/src/interpreter.ts, docs/interpreter.md). `python_run` is a built-in tool (action `code.run`); these routes are for the Cockpit window that runs it.

| Route | Does |
|---|---|
| `GET /interpreter/status` | `{version, cached_bytes, ready, downloading}` for the Python runtime |
| `GET /interpreter/runtime/:version/:file` | One runtime file or allow-listed package, downloaded on first use and served only after its pinned SHA-256 matched. `pyodide-lock.json` lists only the allowed packages |
| `POST /interpreter/requests/:id/claim {client_id}` | Take a request announced by the global event `interpreter.requested`; the first window wins (`409 interpreter.claimed` after), and gets `InterpreterRequest` |
| `POST /interpreter/requests/:id/result` | The claiming window's `InterpreterOutcome` (stdout, stderr, PNG figures, error, duration). Figures are stored and named by id in the tool result |
| `GET /interpreter/figures/:id` | A stored figure, `image/png` with `nosniff` and a sandboxing CSP |

## Images

Under `/api/v1` (packages/contracts/src/images.ts, docs/images.md). `image_generate` is a built-in tool (action `image.generate`); `POST /threads/:id/turns` and `POST /claude-code/threads/:id/send` take `image_ids` (up to 8, images of that thread): `422 image.model_no_vision` when the model answering cannot see images, `404 image.not_found` for an id that is not this thread's.

| Route | Does |
|---|---|
| `GET /images/providers` | `ImageProviders {items, default_id, empty_hint}`: each provider from config/images.yaml with `ready` and, when not, `reason`; `empty_hint` is the one line to show when none is ready |
| `POST /threads/:id/images` | Multipart, the image as `file` (PNG, JPEG, WebP or GIF by its bytes, up to 20 MB; `alt` optional). 201 `ImageRecord`. `413 image.too_large`, `415 image.type_not_allowed` |
| `GET /threads/:id/images` | `{items: ImageRecord[]}`: the thread's images, attached, generated and loaded |
| `GET /images/:id` | The bytes, with `nosniff` and a sandboxing CSP; 404 for an image of another workspace or a deleted thread |
| `GET /threads/:id/image-hosts` | `RemoteImageHosts {remembered_in: notebook \| thread, hosts, allowed}`; `allowed` is false where nothing may leave this machine |
| `POST /threads/:id/image-hosts {host}` | Allow a host's images for the thread's notebook (or the thread). 403 `scope.private_notebook` / `scope.data_stays_local` where nothing may leave |
| `GET /threads/:id/images/remote?url=` | A remote image, fetched by Core only from an allowed host: public addresses only, at most 10 MB, raster types only. `403 image.remote_not_allowed`, `400 image.remote_blocked`, `413 image.too_large`, `502 image.remote_failed` |

## Attachments

Under `/api/v1` (packages/contracts/src/attachments.ts). A file for one message: PDF, text, code or CSV, read when it is attached and kept on the message as a `file` part (`text`, `pages`, `truncated`); never a source, never indexed. `POST /threads/:id/turns` takes `attachment_ids` (up to 5, this thread's): `404 attachment.not_found` for one that is gone, `422 attachment.claude_code` for a Claude Code session, which reads a path. The model reads each file quoted as data, after the question.

| Route | Does |
|---|---|
| `POST /threads/:id/attachments` | Multipart, the file as `file` (up to 25 MB). 201 `AttachmentRecord {id, name, mime, kind: pdf or text, bytes, pages, chars, truncated}`; never the text. A PDF is read by the knowledge service (`POST /kn/v1/attachments/extract`), the same reader as sources; text over 200,000 characters keeps its start (`truncated`). The file waits in memory for an hour. `413 attachment.too_large`, `415 attachment.type_not_allowed`, `422 attachment.unreadable`, `attachment.empty`, `attachment.scanned_pdf` |
| `DELETE /threads/:id/attachments/:att` | 204: forget it |

With Pro (feature `attachment_pages`), `AttachmentRecord` also carries `tokens` (a rough count for the chip), and a message over the model's context budget keeps only its most relevant pages: the `file` part gets `kept {pages, of, unit: page or part, partial?}` and its `text` holds those pages in order, with a line where pages were left out (the Cockpit writes it "Pages 3–7 of 40 kept"). Pages are ranked by relevance to the message words with local arithmetic only: no model is asked and nothing leaves the computer, so a private notebook's file is trimmed the same way. Scanned or blank pages are never kept; one page bigger than the budget is kept in part. A text file is cut into parts of about 3,000 characters and trimmed the same way. Claude Code threads are given a path, so there is nothing to trim. The knowledge reader's `POST /kn/v1/attachments/extract` answers `page_spans` (each page's `[start, end)` in the text) for this.

`PATCH /threads/:id {effort: low, medium, high or null}` sets the thread's reasoning effort (EN1); `GET /models` lists `effort_levels` for each model that takes one (from its provider's profile). Effort is a request setting and not an epoch reason (docs/prompt-caching.md).

## Works with Claude Code

Under `/api/v1` (docs/claude-code.md, shapes in `packages/contracts/src/claudecode.ts`):

| Route | Does |
|---|---|
| `GET /claude-code/status?fresh=1` | `ClaudeCodeStatus`: installed, version, path, sign-in (method and plan only, never the account's email or organisation), install state, `verification` of the install, the Agent SDK's state, settings. Cached for 10 s unless `fresh`. |
| `PATCH /claude-code/settings {auto_install?, auto_import?, exclude_folders?, claude_telemetry?, factcheck_judges?}` | Save and answer `ClaudeCodeSettings`. `factcheck_judges` (1 to 4, default 1) is how many fact-check judge calls Claude Code may answer at once (docs/factcheck.md). Changing `exclude_folders` puts away what came from those folders (threads archived, never deleted; `claude_code.changed {what: sessions}`) |
| `POST /claude-code/install` | 202 `{state, error}`: runs Anthropic's official installer in the background (`claude_code.changed {what: install}` as it goes) |
| `POST /claude-code/sign-in {method?: claudeai, console or sso}` | 202 `{started}`: opens Claude Code's own sign-in (`claude auth login`); NVX Ancile watches `claude auth status` for up to 5 minutes |
| `POST /claude-code/sign-out` | 204: `claude auth logout`, only when the person asks |
| `GET /claude-code/sessions?q=&cwd=&limit=&cursor=` | `{items: ClaudeCodeSession[], next_cursor}`, newest first, across every project; `open_in_terminal` when a Claude Code process outside NVX Ancile holds the session right now |
| `POST /claude-code/sessions/import {session_ids, notebook_id?}` | `ImportClaudeCodeSessionsResult`. Idempotent: an imported session is synced instead |
| `POST /claude-code/threads/:id/sync` | `{thread_id, session_id, added, gone}`: pull what is new; `gone` when the transcript is no longer on this computer (the thread stays) |
| `GET /claude-code/projects` · `PUT /claude-code/projects {cwd, notebook_id}` · `DELETE /claude-code/projects?cwd=` | Folder → notebook bindings (`{items: ClaudeCodeProject[]}`) |
| `POST /claude-code/projects/exclude {cwd}` | "Don't bring in this folder": adds it to `exclude_folders` (unless already covered) and puts away what came from it; answers `ClaudeCodeSettings` |
| `POST /claude-code/threads {cwd, notebook_id?}` (`CreateClaudeCodeThreadRequest`) | 201 `CreateClaudeCodeThreadResult {thread_id, notebook_id, cwd, title}`: a new thread bound to a new Claude Code session in that folder. The session starts with the first turn (sent with `parent_id: null`), which starts it fresh and binds the session Claude Code names. Absent `notebook_id`: the folder's notebook (made or adopted as an import would). 400 `claude_code.folder_invalid` (not a full path, missing, or a file), 409 `claude_code.folder_excluded`, 403 `scope.*` where the notebook does not allow Claude Code, 403 `claude_code.folder_out_of_scope` outside the notebook's allowed folders |
| `POST /claude-code/threads/:id/send` (`SendClaudeCodeRequest`) | 202 `SendClaudeCodeResult {run_id, user_message_id, assistant_message_id, context_shared?}`. One turn in the thread's live session: the user message is written at once (its parent is `parent_id`, else the active head; `null` is the start of the session: editing the first message starts a new session in the same folder, bound to the same thread, as a branch at the root), and `assistant_message_id` is the answer it streams into (removed again if Claude Code writes nothing under the prompt). `effort` is `low`, `medium`, `high`, `xhigh`, `max` or `auto` (no effort sent: Claude Code picks, and a session with one set reopens without it). A run of kind `claude_code` streams the answer on `/runs/:run_id/stream` like any other. A `parent_id` the session already went on from, or `as_branch: true`, forks the session there. `idempotency_key` makes a repeat the same turn. When a Claude Code process outside NVX Ancile (a terminal, an IDE) holds the session, the turn forks it by itself and the result has `branched: "open_in_terminal"`. 409 `claude_code.session_busy` when no such process is seen but Claude Code wrote the session from somewhere else in the last minute (send again with `as_branch`), 409 `claude_code.folder_missing` when the session's folder is not there any more (nothing is sent; see `/folder` below), `run.already_running` while a turn runs, a scope error (`scope.*`, 403) where Claude Code is not allowed. A parent written by another model goes on from Claude Code's latest message on the path, with the other turns as a digest; the result then has `context_shared: true` (docs/engines.md) |
| `POST /claude-code/threads/:id/interrupt` | `{interrupted: true}`: stops the running turn (Claude Code's own interrupt); the run ends `cancelled` and keeps what streamed. Cancelling the run does the same. 409 `claude_code.not_live` when nothing runs |
| `POST /claude-code/threads/:id/model-changed` | `{withdrawn}`: the person chose another model while a turn waits on approvals; each is cancelled (run event `approval.resolved` with `decision: "cancelled"`, and the global `approval.resolved`), and the running turn hears it was withdrawn. Approvals still open when their turn ends are withdrawn the same way, by themselves |
| `POST /claude-code/threads/:id/folder` (`ClaudeCodeFolderRequest`: `{cwd}` or `{without_files: true}`) | `ClaudeCodeFolderResult {cwd, no_files}`: the session's folder moved, was renamed or was deleted. `{cwd}` points the thread at the folder where it is now (checked like a new thread's: 400 `claude_code.folder_invalid`, 409 `claude_code.folder_excluded`, 403 `claude_code.folder_out_of_scope` or `scope.*`); `{without_files: true}` goes on with no folder (an empty folder NVX Ancile keeps, Claude Code's own tools off). Either is kept on the thread (`ThreadSettings.claude_code`: `cwd`, `no_files`, `fresh_next`), and the next turn starts a new session given the thread so far, which becomes the thread's own. 409 `run.already_running` while a turn runs |
| `GET /claude-code/threads/:id/live` | `ClaudeCodeLiveState`: `idle`, `starting`, `ready` or `working`; `locked_elsewhere` (and `open_in_terminal` when a Claude Code process was seen holding it, not only guessed from a recent write); `folder_missing` and `no_files`; the model, effort and permission mode Claude Code reports; the folder; `context` (Claude Code's own count, and `compacts_at`, where it compacts by itself, as a percent) while a session is open |
| `GET /claude-code/plan-limits?refresh=1` | `ClaudeCodePlanLimits` (`packages/contracts/src/usage.ts`): a Claude plan's windows (`five_hour` the session, `seven_day` the week, per-model weekly ones) with `percent` used, `resets_at` and `updated_at`; `available: false` for an API key sign-in. Kept from every `rate_limit_event` a live session reports, and from Claude Code's usage report, asked after a turn at most every 3 minutes, or with `refresh` (at most every 20 seconds; in a session that sends nothing when none is open), and on a plain GET when there are no figures yet (waiting up to 15 seconds) or they are older than 3 minutes. The report's own rows (`rate_limits.limits`, what claude.ai lists) win; codenamed windows are never shown. `claude_code.changed {what: limits}` when they move |
| `GET /claude-code/usage?tz=` | `ClaudeCodeUsage` (`packages/contracts/src/usage.ts`): what NVX Ancile measured from Claude Code's answers here (live sessions and `claude-code/<model>` answers): `today` and `week` totals (tokens in, out, from cache, answers), `days` (the last 7 by local day), `cache_hit_rate` (cached over everything read in the 7 days, null with nothing read), `by_thread` (the 8 busiest threads) and `imported` (of the week, the answers brought in from terminal sessions, already in `week`, with the number of `sessions` they came from). A Claude Code answer counts once, where it lives now: replaced copies and copies in deleted threads are left out (other engines' answers count even after deletion: that spend was real). Not the plan's figures |
| `GET /claude-code/mcp-servers?refresh=1` | `ClaudeCodeMcpServers` (`packages/contracts/src/claudecode.ts`): the MCP servers you have in Claude Code, read-only: `name`, `source` (claudeai, user, project, local, plugin, other), `status` and a `tools` count, never a command, address, env value, header or token. From Claude Code's status report (asked from a session that sends nothing: on first view, when older than 10 minutes, or with `refresh` at most every 20 seconds) and every live session's init message (updates, never removes); with neither, `from: config` and only the names in `~/.claude.json` and `.mcp.json`. `claude_code.changed {what: mcp}` when it moves |
| `POST /claude-code/mcp-servers/:name/use/preview` (UseClaudeCodeMcpRequest) | `ClaudeCodeMcpUsePreview`: what "Use in NVX Ancile" would copy from that server (read with `claude mcp get`): command or address, arguments, plain settings, the names of values that would move to the encrypted store, unresolved `${VAR}`, whether NVX Ancile already has it, and whether Claude Code changed it since the last copy. No secret value is in it |
| `POST /claude-code/mcp-servers/:name/use` (UseClaudeCodeMcpRequest) | 201 with the new `McpServerView`; the same server copied before is returned as it is. claude.ai connectors answer `mcp.not_copyable` |
| `POST /claude-code/mcp-servers` (AddClaudeCodeMcpServerRequest) | 201; adds a server to Claude Code with `claude mcp add-json` (`replace: true` changes one, and puts the old one back if the add fails) |
| `DELETE /claude-code/mcp-servers/:name?scope=user\|project\|local` | 204; `claude mcp remove`. Not for claude.ai connectors or plugin servers |
| `GET /claude-code/threads/:id/commands?wait=` | `ClaudeCodeCommandList {items, partial}`: Claude Code's own "/" list for the session's folder (read from a session that sends nothing and writes no transcript; cached 10 minutes per folder and Claude Code version), merged with what NVX Ancile does itself, one entry per name (the one that says the most) (docs/claude-code.md, Commands). Answers at once: until that folder's list has been read, `items` is the built-ins and `partial` is true while the read goes on in the background (ask again shortly); `wait=1` waits for it. Core reads the lists for the two most recent Claude Code folders 45 s after it starts |

A turn's run events: `model` (display name "Claude Code"), `context.shared` once when some of the thread goes with the prompt (docs/engines.md), `text.delta` and `reasoning.delta` as Claude Code streams, `tool.call` (with the tier the call maps to) and `tool.result` for each tool, `approval.required` when a call needs you, `citation` for each source passage the answer cites, `usage`, then `run.status` and `done` from the run itself. A restart during a turn ends it with a `warning` (`claude_code.recovered`) and brings in what Claude Code wrote from its session.

### Engines: one thread, any model

Under `/api/v1` (docs/engines.md, shapes in `packages/contracts/src/engines.ts`):

| Route | Does |
|---|---|
| `GET /engines` | `EngineList`: each engine (`gateway`, `claude_code`) with `available`, `reason` (in words, when not), `capabilities` (`streaming`, `tools`, `images`, `own_context`, `context_window`) and the `model_prefix` that chooses it |
| `POST /threads/:id/turns` (`SendTurnRequest {text, parent_id?, model?, effort?, source_ids?, as_branch?, task_class?, idempotency_key}`) | 202 `SendTurnResult {run_id, user_message_id, assistant_message_id, engine, model_id, context_notice}` (`assistant_message_id` from Claude Code too; `effort: auto` lets Claude Code pick). The model chooses the engine: in a thread bound to a Claude Code session, no model or `claude-code/<model>` carries the session on; any other model answers through the gateway and the thread keeps its binding; `claude-code/<model>` elsewhere is Claude Code as a model. The thread's scope is checked first (403 `scope.*`, nothing written). `context_notice` is the line to show when some of the thread goes to Claude Code. The answer streams on `/runs/:run_id/stream` |
| `GET /threads/:id/instructions` | `InstructionsView {thread, notebook, effective}`: the thread's own instructions and persona, its notebook's, and the note engines receive |
| `PUT /threads/:id/instructions {instructions?, persona?}` | Save the thread's own (empty clears); answers `InstructionsView` |
| `GET /notebooks/:id/instructions` · `PUT /notebooks/:id/instructions {instructions?, persona?}` | A notebook's `AncileInstructions {instructions, persona}` |

Answers from any engine in a mixed thread record `provenance.engine_context` (`EngineContextReport`). Run event `context.shared {message_id, engine, notice, turns, tokens, seeded_from_summary}`: one line above the answer when a turn sends some of the thread to Claude Code.

### MCP for live sessions

`/mcp/claude` (Streamable HTTP, stateless, outside the browser guard) is NVX Ancile's MCP server for the Claude Code sessions it runs, configured as the server `ancile` in each session. Its bearer token is `<thread id>.<HMAC of the thread id under a per-boot secret>`, so a call always knows its thread and cannot claim another; every call is checked by the gate as `agent:claude-code`.

| Tool | What it does |
|---|---|
| `search {query, k?}` | Hybrid search over the thread's notebook (the send's `source_ids`, when given). Passages come back as `[n] title · page · heading (source <id>, chunk <id>)`, numbered on from the turn's earlier searches; markers the answer uses become `citation_ref` parts |
| `read_source {source_id, offset?, limit?}` | A source of the notebook as Markdown, 20,000 characters at a time (up to 60,000); a source from another notebook is refused |
| `memory_search {query, limit?}` | What NVX Ancile remembers |
| every hosted MCP tool | Each server Core connects to (Settings → Extensions and automations), checked on its own action, resource and tier with the real arguments; an "ask" runs only on the pass your approval of that call left |

### MCP for the lab

`/mcp/lab` (Streamable HTTP, behind the lab's gateway token, outside the browser guard) offers the lab engine every hosted MCP tool, as the server `ancile`. The engine holds one connection for all its runs and the connection carries no thread, so Core ties a call to the lab runs working now. The gate is asked once for each running thread, with its thread and notebook, so the notebook's and thread's scope, privacy and tool preset apply as they do in chat; the strictest answer wins, and the call is checked on its real arguments (the floors and the policies read them). A tool that belongs to one notebook is listed, and callable, only for that notebook's threads, and the lab is told to list again when the runs change. If a call arrives while no lab run is active (the engine should not do that), there is no thread to tie it to: the workspace's default scope applies, a notebook's own tool is refused, and Core logs it.

### Core ↔ Claude bridge

Core reads sessions through the Claude bridge (`services/claude-bridge`, MIT), a separate program it starts on first use and stops after five idle minutes. One WebSocket on 127.0.0.1 at a random port; Core passes a per-launch bearer token in the environment, and the bridge refuses any other token or a browser `Origin`. It prints `ANCILE_BRIDGE_READY {port, protocol, version}` on stdout when listening and exits when its stdin closes.

| Message | Shape |
|---|---|
| Request | `{id, op, params?, trace_id?}` |
| Reply | `{id, ok: true, result}` or `{id, ok: false, error: {code, message}}`; codes `bad_request`, `unknown_op`, `protocol_mismatch`, `hello_first`, `sdk_unavailable`, `unknown_handle`, `failed` |
| Push (protocol 2) | `{event, data}` with no id, on the connection that opened the session |

| Op | Params → result |
|---|---|
| `hello` (first) | `{protocol: 1 or 2, client}` → `{protocol, bridge, sdk}`. Core speaks 2; protocol 1 gets only the reading ops |
| `status.sdk` | `{load?}` → `{ready, version, error, loading}`; `load` fetches the SDK when missing |
| `sessions.list` | `{dir?, limit?, offset?}` → session infos |
| `sessions.info` | `{session_id, dir?}` → a session info or null |
| `sessions.messages` | `{session_id, dir?, limit?, offset?, include_system?}` → transcript entries of the current chain |
| `subagents.list` | `{session_id, dir?}` → agent ids |
| `subagents.messages` | `{session_id, agent_id, dir?, limit?, offset?}` → transcript entries |

Live sessions (protocol 2). The bridge runs the SDK's `query()` in streaming-input mode, one per handle, with `pathToClaudeCodeExecutable` (the located, verified Claude Code), the session's folder, `includePartialMessages`, `permissionMode: default`, the setting sources the terminal loads (user, project, local) and file checkpointing. It never sets `bypassPermissions`. A handle closes after ten idle minutes, on `session.close`, or when the connection that opened it closes. Core closes its own live sessions sooner, after `ANCILE_CC_LIVE_IDLE_MS` (3 minutes by default) without a turn, so their Claude Code process lets go of the folder (Windows keeps a folder a process works in locked against renaming or moving); the next turn resumes the session.

| Op | Params → result |
|---|---|
| `session.open` | `{cwd, path_to_cli, resume?, fork?, resume_at?, model?, effort?, permission_mode?, append_system_prompt?, mcp_servers? ({name: {type: 'http', url, headers?}}), env?, persist?}` → `{handle}`. `persist: false` writes no transcript (the command list) |
| `session.send` | `{handle, text, uuid?, images?: [{mime, data}]}` → `{accepted}`; `uuid` becomes the prompt's transcript entry id |
| `session.interrupt` | `{handle}` → `{interrupted}` |
| `session.control` | `{handle, op, args}`: `set_model {model}`, `set_permission_mode {mode: default, plan or acceptEdits}`, `set_max_thinking_tokens {tokens}`, `set_effort {effort}`, `supported_commands`, `supported_models`, `context_usage` (→ `{total_tokens, max_tokens, percentage, model, compacts_at}`; `compacts_at` is where Claude Code compacts by itself, as a percent of the window, or null), `usage` (the SDK's experimental usage report, feature-detected and read loosely: → `{rate_limits_available, subscription_type, windows: {five_hour?, seven_day?, …: {utilization, resets_at}}, model_scoped: [{label, utilization, resets_at}], session_cost_usd}`; `failed` when this SDK has no such method; never the account), `rewind_files {user_message_id, dry_run?}`, `mcp_status`, `mcp_reconnect {server}`, `mcp_toggle {server, enabled}` |
| `session.close` | `{handle}` → `{closed}` |
| `session.permission_reply` | `{handle, request_id, behavior: allow or deny, updated_input?, message?}` → `{delivered}` |

| Push | Data |
|---|---|
| `session.message` | `{handle, message}`: the SDK message as it is |
| `session.permission` | `{handle, request_id, tool_name, input, tool_use_id, agent_id?, suggestions?, decision_reason?, via: hook or can_use_tool}`: a tool call waiting for Core. Every call passes a PreToolUse hook on its real input; `canUseTool` reuses the answer the hook got for the same call. No answer within 30 minutes is a deny, "No answer from NVX Ancile" |
| `session.state` | `{handle, state: starting, ready, working or closed, session_id?, error?}` |

POST /api/v1/lab/init                  { repo_id } → LabInitDraft { path, content, exists, existing_sha256, diff }   (a draft only; saving is PUT /files)

## Tags, bookmarks and where a thread is stored (W2, CS1)

```
PUT    /api/v1/threads/:id/tags            { tags: string[] } -> { tags }          (set whole; cleaned; at most 20, else tags.too_many)
GET    /api/v1/tags                        -> { items: [{ tag, count }] }          (live threads only, most used first)
GET    /api/v1/threads?tag=energy          threads carrying a tag (any case); each thread summary carries `tags`
POST   /api/v1/threads/bulk                { action: "tag", ids, add, remove }     (Undo is action "revert" with the states returned, which carry `tags`)
POST   /api/v1/threads/:id/bookmarks       { message_id, note? } -> AnswerBookmark (201; a second bookmark of it returns the first with 200; only an answer, else bookmark.not_an_answer)
GET    /api/v1/bookmarks?q=&thread=&limit= -> { items: AnswerBookmark[] }          (q matches note, title and the answer)
PATCH  /api/v1/bookmarks/:id               { note: string | null }
DELETE /api/v1/bookmarks/:id               -> 204
GET    /api/v1/threads/:id/stored-in       -> StoredIn { ancile, engines, model_mode_only, private_flag }
POST   /api/v1/threads/:id/stored-in/clean { confirm: true, include_yours? } -> { deleted, kept, fresh_next }
```

A bookmark is not the question rail's "kept as a note": it only points back at the answer. A bookmark hides with its answer or its thread in the Trash.

### POST /runs/:id/retry-after-review (SB16)

Same check and acknowledgement as `POST /runs/:id/resume`: body `{ acknowledged?: boolean }`; answers `{ run_id, status, resumed, check }`. A line that blocks leaves the run interrupted; a line that asks needs `acknowledged: true`. A run that is not interrupted is 404.


### POST /claude-code/threads/:id/rewind-files (SB16)

Body `{ message_id, preview? }`: put the thread files back to how they were at one of your prompts (the message must carry a Claude Code uuid). `preview: true` runs Claude Code's dry run and lists the files without moving anything. Answers `{ message_id, preview, files }`. Each file is recorded as reverted on the thread's newest Claude Code run. 409 while a turn is running, or when the session is not open.

### Interruption.held and RunAttention.held (SB16)

When Core was about to put a run back in the queue by itself (after a restart) the resume check found differences, the run stays `interrupted` with `interruption.held` (the number of lines). The thread's `attention` carries `held`. The lines are in the run's task record (`resume.checked`); "Retry after review" shows them.

### Engines over the Agent Client Protocol (EH1a)

Under `/api/v1` (docs/engines.md, shapes in `packages/contracts/src/engines.ts`):

| Route | Does |
|---|---|
| `GET /engines/cards` | `EngineCardList`: each engine NVX Ancile can drive over ACP with its maker, the version pin, what is installed, the sign-in state as the engine reports it, the terms verdict (the vendor's words, and whether you accepted), the capability record, a `state` (`ready`, `not_installed`, `wrong_version`, `not_pinned`, `against_terms`, `needs_confirmation`, `signed_out`, `paused`) and the `reason` in words |
| `POST /engines/:id/check` | Look again (installed? version? un-pause); answers `EngineCardList`. Open to a script with the install key |
| `POST /engines/:id/terms {accept: true}` | "Use anyway" for an engine against its maker's terms, or the one-time confirmation for unclear terms. Session only (the paired browser). Answers `EngineCardList` |
| `POST /engines/:id/sign-in` | Start the engine's own sign-in. `EngineSignInResult {status: done\|terminal\|started, command, note}`. NVX Ancile never reads the login. Session only |
| `POST /engines/:id/install` | Install the pinned version by the maker's own method (npm, into a folder NVX Ancile owns, scripts off, the download checked against the registry's hash). `EngineInstallResult`. Session only |

A thread uses an engine when its model is `acp/<id>` (for example `acp/deepseek`): `POST /threads/:id/turns` answers 202 with `engine: "acp"`. Its run has kind `engine`, and the run ledger records `engine: acp:<id>`. Stop everything stops engine turns too.

### Decisions name their rung (SC7)

Every row of the permission decision log (`GET /permissions/decisions`, `Decision` in `packages/contracts/src/permissions.ts`) has `rung` (which step decided it: `floor`, `scope`, `policy`, `grant`, `allowlist`, `plan`, `cache`, `model`, `larger_model`, `rules`, `input_source` or `person`; null on rows recorded before SC7) and `unjudged` (the rungs of Auto mode's ladder that could not run for it, each `{ rung, reason }`, reason one of `private_notebook`, `no_key`, `key_rejected`, `network`, `model_not_pulled`). The run events `auto.ran` and `approval.batched` carry the same two fields (absent on older events), and so does each tool's `decision` in `GET /messages/:id/explain`. A call the person declined earlier in the run is refused with policy id and code `auto.declined`; a call held back because the run read outside text asks with the rung `input_source`. docs/auto-mode.md (The ladder).

### Terminal (WS2)

Every route here is the paired browser's alone, on every method (`SESSION_ALWAYS` in `http/localAuth.ts`): a script with only the install key can neither read a terminal nor type in it, and another site or origin is refused. What a terminal prints is held in memory only (100,000 lines per terminal) and reaches a model only through the gated tools described under TS3 below (with secrets removed), never memory, a log or telemetry. Shapes: `packages/contracts/src/terminal.ts`. How it works: docs/terminal.md.

| Route | What it does |
|---|---|
| `GET /terminals` | `TerminalList`: every terminal (Your shell, and one read-only tab per agent run) and the helper's state (`ok`, `missing` or `failed`, with a hint) |
| `POST /terminals {notebook_id?, cols?, rows?}` | Open Your shell in the notebook's project folder, or the home folder. 201 `TerminalInfo`. 503 `terminal.helper_missing` or `terminal.helper_failed`; 409 `terminal.folder_missing` |
| `GET /terminals/:id` Â· `DELETE /terminals/:id` | One terminal; close it (Your shell's process is stopped) |
| `GET /terminals/:id/stream` | SSE, one stream per terminal. Every event has `seq` as its SSE id; reconnect with `Last-Event-ID` (or `?after=`) to resume from the ring. Events: `output` (base64 bytes), `exit`, `ask`, `ask_done`, `reset` (the point asked for was dropped) |
| `POST /terminals/:id/input {data}` | What the person typed (the client batches every 16 ms). 409 `terminal.read_only` for an agent tab |
| `POST /terminals/:id/resize {cols, rows}` | Resize |
| `POST /terminals/:id/asks/:ask {answer: allow or deny}` | Answer an agent's request to type in Your shell (the card says Approve once and Decline). Never remembered |

### Engines, part 2 (EH1b)

| Route or field | What changed |
|---|---|
| `GET /engines/cards` | Thirteen engines. Each card's `terms` adds `checked_on` (the day the maker's words were read), `condition` (one line for a verdict of `conditions`), `note` and `interactive_only`. The card adds `signing_in` and `last_sign_in` (`EngineSignInSession {terminal_id, command, started_at, state: running\|done\|failed\|closed, exit_code, ended_at}`), `usage` (`{turns_5h, turns_7d}`, NVX Ancile's own count from the run ledger) and `allowance` (the plan's windows as the engine itself reports them; null for every engine over ACP today). All optional, so an older Core's card still reads |
| `POST /engines/:id/sign-in` | May answer `status: in_terminal` with `terminal_id`: the engine's own sign-in (its ACP terminal method, or the command its maker documents) runs in a new `signin` terminal tab the person types in. When it ends, Core checks again (a session opened in an empty folder of its own, no prompt) and the card says signed in or out. A second press while one runs answers the same tab. 409 `engine.sign_in_unavailable` when there is nothing it can start |
| `GET /engines/:id/sign-in` | `EngineSignInStatus {session, card}`: the sign-in running or how the last one ended, and the card after it |
| `POST /engines/:id/install` | Also refuses (502 `engine.install_failed`, nothing downloaded) when the registry now publishes another hash than the one recorded with the pin |
| `ThreadSettings.acp_session` | `{engine_id, session_id, cwd, last_message_id}`: the engine session a thread last used; a new process loads it with `session/load` when the engine declared it can and the thread still ends at that answer |
| `provenance.handover` on an answer | `EngineHandover {from, from_name, turns, sources, summary, asks_again: true}`: the answer's engine took over from another model or engine, and was handed the recent turns, the notebook's sources by title and the thread's summary |

### Terminal: agents in your terminal, commands and sign-in tabs (EH1b)

| Route or field | What changed |
|---|---|
| `TerminalInfo.kind` | Adds `signin`: an engine's own sign-in program in a PTY the person types in. No agent may type in it; Stop everything leaves it alone; closing it stops the program |
| `TerminalInfo.agent` | What the tab's program last said about itself through OSC 7501, the open Program Status Protocol: `{state: idle\|working\|done\|blocked\|error, kind: permission\|question\|auth\|null, progress, app, message, since}`; null when it said nothing or ended. Untrusted: it changes what is shown, never what is allowed |
| `TerminalInfo.commands` | `{started, last_end: {n, exit_code, duration_ms}\|null}`, from the shell's OSC 133 marks. Never the command's words |
| `TerminalInfo.engine_id` | A sign-in tab's engine |
| Stream events | `agent {agent}` when the program's state changes (limited: a burst of 8, then 4 a second, the newest kept), and `command {phase: started\|ended, n, exit_code, duration_ms}`. The OSC 7501 sequences themselves are removed from `output` |

## Search the web (WB2a)

Ancile's own search layer (docs/search.md); schemas in `packages/contracts/src/search.ts`. A private notebook (a `notebook_id` or `thread_id` in one) is refused by the layer itself (`state: "private"`), and nothing is sent.

| Route | What it does |
|---|---|
| `POST /search/query` | `WebSearchQuery` (`query`; `kind`: auto, general, academic, code, news or reference; `deadline_ms`, at most 6000; `engines`; `max_results`; `read`, top pages to read; `notebook_id`; `thread_id`; `confirm_token`; `fallback`) → `WebSearchReply` (`state`: ok, partial, empty, none, private, needs_confirm, off; `results` with their `sources`; `answers`; `engines`, what each did; `note`; `steps` of the free-first rotation with `cost_usd`; `pages`; `outgoing` when the query is shown first) |
| `POST /search/query/stream` | The same body; the reply is `application/x-ndjson`: `{"type":"results","reply":…}` as each engine answers, `{"type":"page","page":…}` for each page read, then `{"type":"done","reply":…}` |
| `POST /search/read` | `WebPageRequest` (`url`, `notebook_id`, `thread_id`, `opened`: the person opened it, so robots.txt does not apply and the reply says so) → `WebPage` (`state`: read, needs_script, needs_sign_in, robots, not_found, too_large, not_html, refused, failed, private; `text`, `title`, `published`, `author`, and `from`, which method gave each) |
| `POST /search/outcome` | `WebOutcome` (`url`, `engines`, `kind`, `outcome`: kept, contradicted, cited or dead; `trial`) → 204. Teaches the reliability counts; only the site is stored |
| `GET /search/engines` | `WebEngineList`: every engine with its tier, key, state, rest, Health note, terms, rate, allowance, cost and reliability, and the `user_agent` every request carries |
| `GET /search/rotation` | `WebRotationView`: the order the next general question asks (quality, free, niche), each source's state and allowance, which source answered last, and how to add Tavily or your SearXNG |
| `GET /search/settings` | `WebSearchSettingsView`: the settings, and where the SearXNG address came from |
| `PUT /search/settings` | `PutWebSearchSettings` → the view. The paired browser's alone: it changes where searches go |

A query that must be shown first answers `needs_confirm` with `outgoing.token`; send the same query again with `confirm_token` to search. The token covers exactly that query and those engines.

Search engine keys are saved like any other: `PUT /credentials/:id` with `brave`, `mojeek`, `kagi`, `guardian`, `exa`, `tavily`, `parallel`, `marginalia` or `stackexchange` (GitHub search uses `github`).

Bus topics (IB1a): `search.engine.rested` (`engine`, `until`, `reason`), `search.engine.back` (`engine`), `search.reliability.changed` (`engine`, `kind`, `kept`, `contradicted`, `score`; the person's window only). Numbers only, never a query.

Chat tools: `web_search` (`web.search` on `web:search/<query>`) and `read_page` (`web.fetch` on `http:<url>`), both GATED and decided by the permission gate on their real arguments. Ancile's MCP server serves `ancile.web_search` (`web.search`) under the app's grant.

## Flow templates and node tools (FW3, FW4)

- `GET /flows/templates` serves about thirty templates. Each has `category`, `needs` (what it needs, in words), `sample` (a message to try it with), `substitutes` (when it names a model you do not have, what stands in) and `pro_nodes` (always empty in the free gallery).
- `POST /flows/templates/:id/sample` runs one template once on the offline test model with its sample message: nothing is saved, no tool is called, nothing is spent. Reply `TemplateSample`: `answer`, `cost_usd` (0), `steps` (kind, label, status, note) and `error` when it could not finish. 404 `not_found` for an unknown id.
- `POST /flows/validate` replies with `estimate.nodes`: the expected cost of each node that costs something (or has a note, such as "Covered by your Claude Code plan"), besides the per-path totals.
- Tools the new nodes call, all decided by the permission gate on their real arguments: `http_request` (`http.request` on `http:<url>`, GATED), `notify_send` (`notify.send`, GATED), `memory_propose` (`memory.propose`, GATED; tool output, so it can only become a proposal), `memory_search` (`memory.search`, AUTO), `notebook_search` (`notebook.search`, AUTO), `sql_query` (`sql.query` on `sql:<name>`, GATED, read-only). Web search and fetch are `web_search` and `read_page` (WB2a); version control is the existing `git_*` tools.
- `POST /flows/:id/hook/:node` is a Webhook in node's address: the request body is the message, the flow runs once off the record, and the reply is `answer`, `cost_usd`, `steps` and `stopped`/`error` when they apply. It needs the same Core key as every route; 404 for a node that is not a webhook. Tools do not run in it yet (a step that needs one says "Not run"). TODO(phase-5): unattended runs that can ask permission, and a signed address for senders that cannot carry the key.

### Terminal output agents can use (TS3)

No new route. Agents use five tools (docs/terminal.md): `terminal_run`, `test_run`, `command_output`, `terminal_read` and `terminal_send`. What changed on the routes above:

| Route or field | What changed |
|---|---|
| `GET /terminals`, `GET /terminals/:id` | `TerminalInfo` adds `restored` (this tab came back after a restart: a fresh shell in the folder it had), `restored_folder_missing` (that folder is gone, so it opened in the home folder) and `last_result` (`TerminalResultCard`: how the last command an agent ran in this tab ended, `status`, `exit_code`, one line of `summary`, the first five errors or failing tests as `items`, and `more`) |
| Core start | Saved shell tabs are brought back (`<data>/terminal/tabs.json`: folder, title, order; written atomically; never output) |
| Errors | `terminal.handle_missing`, `terminal.range_invalid`, `terminal.no_tests_found`, `terminal.filter_invalid` (docs/errors.md) |

The outbox between services (IB1b, docs/events.md#outbox): `GET /api/v1/system/bus` answers `BusStatus` (each outbox's rows, how many wait for the relay, the cap, what was dropped, and every set-aside message). `POST /api/v1/system/bus/parked/:service/:id/retry` runs a set-aside message again and `…/dismiss` lets it go (`:service` is `core` or `knowledge`; the browser session only). Internal, under the service token: `GET /internal/v1/bus/stream` (Knowledge's cursor stream over Core's outbox) and, in Knowledge, `GET /kn/v1/bus/status` and `POST /kn/v1/bus/parked/:id/retry|dismiss`.

### Model fabric and payment sources (FB1, PS1)

Reading is the install key's; saving or clearing an order is the paired browser's alone (`SESSION_WRITES`), like a routing chain, because the order decides which provider a prompt goes to. Shapes: `packages/contracts/src/fabric.ts`. How it works: docs/models.md (Payment sources).

| Route | What it does |
|---|---|
| `GET /fabric` | `FabricSnapshot`: every source (`FabricSource`: kind, billing class, overage behaviour, where it runs, health, readings in five states, its models), the orders (saved, or suggested for any family with two or more sources, `saved: false`), a meter per order entry, the ladder, the queues and the status bar's `health` |
| `PUT /fabric/orders/:family` | Save the order, limits and all-out choice for one family (`SavePaymentOrderRequest`). Returns the snapshot. 422 `fabric.order_invalid` or `fabric.unknown_source` |
| `DELETE /fabric/orders/:family` | Forget the saved order: routing goes back to the suggested one, which reorders nothing |

Every model call in the call ledger records `source_id` (migration 0069), and every answer's `usage.billing` carries `source`. An older billing without it is read by kind and payer (`sourceOfBilling`).

## The workspace's layouts (WS4)

No route of its own: the Cockpit keeps the workspace in UI state, `GET` and `PUT /ui-state/workspace` (install key; 64 kB, as every key). The value is a `WorkspaceState` (`packages/contracts/src/workspace.ts`, version 2): `at` (ms), `current` (the usual layout), `notebooks` (layouts notebooks keep for themselves, by notebook id; a private notebook's is never sent), `saved` (named layouts). A layout is a split tree whose leaves are tab groups of surface ids (`view`, `terminal`, `activity`, `usage`, `panel:<tab>`, `thread:<id>`, `pick:<n>`), never words a person wrote. Core stores it as opaque JSON; the newer of Core's copy and the browser's last good copy wins.

## Taint, harm intent and need to know (SC3b, SC4)

Schemas in `packages/contracts/src/safety.ts`. Errors in docs/errors.md (Taint, harm intent and the need-to-know check).

| Route | What it does |
|---|---|
| `PATCH /notebooks/:id/scope` | Also takes `label: { sensitive?, check_own_text?, larger_check? }`. The reply's `label` is `{ label: "normal" \| "sensitive" \| "private", settings, changes }`, the last 20 changes newest first. Paired browser only, as before. |
| `POST /safety/purpose` | `{ run_id, purpose }`: what a run's outgoing text is for, in your words; the need-to-know check reads it for the rest of the run. Paired browser only. 404 for a run it does not know. |
| `GET /safety/need-to-know?run_id=` | `{ items: NeedToKnowLogEntry[] }`: the run's need-to-know decisions (boundary, verdict, what settled it, kinds of detail, whether a purpose was given). Never the text. |
| `POST /automations`, `PATCH /automations/:id` | Also take `safety: { purpose?, confirmed? }`. A goal that reads as harm answers 422 `safety.harm_intent`; with your `purpose` it is checked again; still not clear answers 409 `safety.harm_intent_ask`, and `confirmed: true` saves it as your decision. |
| `POST /runs/:id/hand-to`, `POST /threads/:id/handover` | Also take `send_anyway`. From a Sensitive notebook, what is handed over is checked first; anything but allow answers 409 `ntk.ask` with the kinds found. |

Also: `Approval.why` (`{ rule, text }`, when a rule asked: `taint.outward`, `ntk.ask`, `safety.harm_intent`, `floor.…`) and `Approval.need_to_know`; a tool result part's `need_to_know` on a trim; `RunLedgerRow.taint` (`{ sources, first_action, first_at, carried_from }`). Cedar policies see `context.tainted` (Bool).

### Plans you pay for (PV2a)

Reading is the install key's; confirming a plan's terms and asking for the verdict list are the paired browser's alone (`SESSION_WRITES`), because confirming connects a plan. Shapes: `packages/contracts/src/plans.ts`.

| Route | What it does |
|---|---|
| `GET /plans` | `PlanCardList`: one `PlanCard` per plan in the verdict list (its maker's words, link and checked date, its state, its one line, its readings, its published limits and peak hours, its queue), and `verdicts` (which list is in force: built in or signed by ancile.nvx.sh, its `seq`, the last check and how it went) |
| `POST /plans/:id/confirm` | `ConfirmPlanRequest` (`confirm: true`, the `checked_on` the card showed). Connects the plan; an engine that asks once about an unclear verdict takes the same confirmation. 409 `plans.terms_changed` when the words changed meanwhile, `plans.not_allowed` for a plan that is not allowed. Returns the list |
| `POST /plans/verdicts/check` | Ask ancile.nvx.sh for a newer signed list now (Core also asks on start and then daily). Nothing is fetched while the list's key map is empty. Returns the list |

The served list is `https://ancile.nvx.sh/plans/verdicts.jws`, a compact JWS with header `{alg:"EdDSA", kid, typ:"ancile-verdicts+jws"}` (kid in the list's own key map, never the licence keys) and payload `{v:1, iss:"ancile.nvx.sh", seq, issued_at, entries:[{plan, through, verdict, use, words, link, checked}]}`. It applies only with a good signature, that typ, that iss and a `seq` above the highest ever accepted (the built-in list's is the floor); anything else keeps the list in force, quietly. An accepted list has no expiry.

Bus: `plan.allowance.changed` (`{ plan, windows: [{ id, used, resets_at, from }] }`, numbers only) and `plan.signed_out` (`{ plan, engine }`), through the outbox.

## What NVX Ancile has learned (IL1a)

The signal layer's records: counts and scores per model, decision model, tool and connector, never text. Shapes: `packages/contracts/src/signals.ts`. How it works: docs/models.md (What NVX Ancile learns) and DESIGN.md §11.7. Errors in docs/errors.md (The signal layer).

| Route | What it does |
|---|---|
| `GET /signals` | `SignalsView`: every record (`SignalRecord`: scope `global` or a notebook id, subject, task kind and its words, decayed counts per signal, the rate, the sample, the prior, the state `no_evidence`, `learning` or `enough`, mean latency and cost, the last time, the last reset), the minimum sample, the half-life, the daily cap, whether private notebooks share theirs, and exploring turns today against the cap |
| `GET /signals/evidence?model=&task=&notebook=` | `{ evidence: SignalEvidence \| null }`: the one line the Why panel shows for that model and task (`task` defaults to `chat.default`). 400 `signals.bad_query` for a model or task that is not an id |
| `POST /signals/reset` | `SignalResetRequest` (`subject_kind`, `subject`, optional `scope`): starts that subject's record again, in every scope unless one is named. Paired browser only, so a script with the install key cannot wipe a poor record. `{ cleared, at }`. 404 `signals.unknown_subject` when nothing is recorded for it |

`GET /messages/:id/explain` also carries `evidence` (a `SignalEvidence` or null). Settings › Privacy and permissions › Private notebooks has a new capability, `signals_shared` (`PUT /privacy/policy`), off by default.

## Background jobs (SK1)

The model or tier each background job uses: Fact check, Thread titles, Memory learning, Triage and decisions, and Web lookups. Shapes: `packages/contracts/src/jobs.ts`. Errors in docs/errors.md (Background jobs).

| Route | What it does |
|---|---|
| `GET /models/jobs` | `JobsStatus`: per job its stored `value` (`auto`, `tier:<tier>`, `model:<id>` or `route:<id>`), what it uses now (`use`: the model or route, its tier word, one sentence saying why, the signal layer's evidence line when there is some, and `fell_back` when the choice could not be followed), `locked_by` (always null until team policy exists), and the `options` that can be picked (ready models, strongest first, or routes) |
| `PUT /models/jobs/:id` | `{ value }`: choose for one job. A job takes `auto`, and a tier or a model (fact check, titles, memory) or a route (triage, web lookups). Returns the same status. Paired browser only (it sits under `/models`). Every change is a held setting, `models.job.<id>`: recorded in the changes list and undoable |

### Engines, part 4 (EH1d)

| Route | What it does |
|---|---|
| `GET /engines/cards` | Each card may add `guards` (`EngineGuards {decides: ancile\|engine_first, rules, hooks, sandbox, stored_in}`: who decides, the engine's own allow rule files by name and hooks by event, its sandbox and where it keeps its threads, in plain lines; never a rule's contents), `models` (`EngineModel {id: acp/<engine>:<model>, name, billing, multiplier?, default}`, the models the engine lists itself, billed as it is signed in) and `fallback` (one line while a fallback runs: the codex-acp bridge, or Copilot over ACP). All optional |
| `POST /engines/:id/sign-in` | For Codex, may answer `status: browser` (`url`: Codex's own sign-in page; Codex runs the callback and keeps the tokens) or, with `?device=1`, `status: device_code` (`url` and the one-time `code` to enter there). The card is checked again when Codex says the sign-in finished. Never a token. Session only |

### The shared MCP pool (EH1e)

Under `/api/v1/mcp` (the paired browser only; shapes in `packages/contracts/src/mcp-pool.ts`):

| Route | What it does |
|---|---|
| `GET /mcp/detected` | `{items: McpDetection[]}`: the MCP servers found in Codex, GitHub Copilot and Cursor, from their config files (names, where each is set up, and the names of values that look secret; never a value). `?status=1` also asks Codex for its own report (`mcpServerStatus/list`), which adds plugin servers and its built-in connectors. |
| `GET /mcp/detected/:app/:name/preview` | `McpImportPreview`: what copying one would write, the names that would move to the encrypted store, and any environment name the floor refuses. `:app` is `codex`, `copilot` or `cursor`. |
| `POST /mcp/detected/:app/:name/import` (`{ancile_name?, consent, update}`) | 201 with the server's `McpServerView`. A secret moves only with `consent: true` (`mcp.consent_needed` otherwise). The other app is not changed. |
| `GET /mcp/offer/leaks` | `{items: [{engine, thread_id, server}]}`: servers an engine still had on after Ancile offered it only its own proxy. Their calls are refused. |

`McpServerView` gains `last_used_at` (when a tool of the server last ran) and `advisory` (the check of the package an `npx` or `uvx` server starts: `clear`, `warning` or `not_checked`). The list shows servers that are connected or have been used; the rest are behind "Show all (N)" in Settings.

Outside `/api/v1`: `ALL /mcp/engine/:engine` is the same MCP server as `/mcp/claude`, for Codex and the ACP engines, with a per-thread, per-engine bearer token (`<thread id>.<HMAC under that engine's key>`). The gate sees its calls as `agent:acp:<engine>`.

## Autonomy tiers and Auto review (R1)

Shapes: `packages/contracts/src/autonomy.ts`. Errors in docs/errors.md (Autonomy tiers and Auto review). The global tier is the permission preset (`GET`/`PUT /permissions/preset`, `careful` = Manual; `hands_off` is still accepted and saved as `auto`).

| Route | What it does |
|---|---|
| `GET /permissions/autonomy?thread_id=&notebook_id=` | `AutonomyResolution` and `private`: the tier the thread (or notebook) runs under, the scope that decided it (`thread`, `notebook`, `private`, `global`), its id, and a reason ("Auto, set for this notebook") |
| `GET /permissions/autonomy/settings` | `AutonomySettings`: everywhere, every private notebook, and each notebook and thread that has its own |
| `PUT /permissions/autonomy/private` | `{ tier }` (`manual`, `balanced`, `auto`, or `null` to follow everywhere). Paired browser only |
| `PUT /permissions/autonomy/notebooks/:id` | The same for one notebook. Paired browser only |
| `PUT /permissions/autonomy/threads/:id` | The same for one thread. Paired browser only |
| `GET /permissions/auto/summary?since=&until=` | `AutoSummary` (AZ1): what Auto settled for itself in the range (the last day when none is given): counts of done, declined and refused (counted in the log, not from the lines), and the newest 500 lines, each with what it was on (redacted), why, whether the run's Undo can still put it back, and the rule |
| `GET /auto/review-config` | `AutoReviewConfig`: the reviewer chain (kind, chosen model, on or off, in order), Auto's thresholds, the per-run cap on model decisions per tier, your rules |
| `PUT /auto/review-config` | Any of `chain`, `thresholds`, `caps`. A threshold looser than the built-in one is refused (`auto.threshold_looser`) |
| `POST /auto/rules/preview` | `{ rule }`: `AutoRulePreview`, what the rule would have changed on the last 500 decisions. Saves nothing |
| `POST /auto/rules` | `{ rule, confirm_broad? }`: adds a rule (`ask` or `block` only). 201 `{ rule, preview, config }` |
| `PATCH /auto/rules/:id` | `{ enabled }` |
| `DELETE /auto/rules/:id` | Removes the rule |

`GET /approvals` and `GET /approvals/:id` carry `autonomy` (the call's tier and why), `similar` (what "Allow similar" covers, when the tier offers it) and `never_generalise` (why it does not). `POST /approvals/:id` takes `similar: true` with `decision: "approve"`: Core works the grant out again from the real call (never from a pattern the client sends), saves it as an ordinary grant (thread, notebook or always) and settles the other waiting requests it covers through the gate. Every approval keeps the full approved arguments (`approved_args`) beside the hash.

The run ledger's row carries `decisions` (`DecisionTally`): the run's permission decisions by rung, how many reached a model, and how many asked because the run reached its cap.

### Engines, part 6 (EH1f)

| Route | Notes |
|---|---|
| `POST /engines/:id/runtime` | Fetch the engine's SDK runtime into NVX Ancile's data folder (Copilot's `@github/copilot-sdk-<platform>`, pinned, hash checked, through the resilience layer). Answers 202 with `EngineCardList`; the fetch runs on, and the card's `runtime` shows `fetching` with `fetched_bytes`, then `ready` or `failed` with `detail`. `?wait=1` answers when it ends (502 `engine.runtime_failed`, 409 `engine.runtime_unavailable`). 404 `engine.unknown` for an engine with no runtime. Paired browser only: it installs code |
| `DELETE /engines/:id/runtime` | Delete the fetched runtime; answers `EngineCardList`. The engine runs over ACP again. Paired browser only |
| `GET /engines/cards` | Each card may add `runtime` (`EngineRuntime {name, version, state: absent\|fetching\|ready\|failed\|unsupported, size_bytes, fetched_bytes, path, detail}`: the size is known before fetching), `left_on` (MCP servers the engine still has on, by name) and `mcp_note` (one line when the engine takes no server list or keeps its own). All optional |

## The efficiency layer (RF1a)

Shapes: `packages/contracts/src/efficiency.ts`. Errors in docs/errors.md (The efficiency layer).

| Route | What it does |
|---|---|
| `GET /efficiency/value-map?length=short\|medium\|long` | `ValueMap`: one dot per model and effort from the finished chat answers of the last 90 days (median time and billed cost per task, kept count, cache share, hollow under 10 tasks), for one task length (the busiest when none is asked), the lengths that have tasks, and how many answers were left out (the live tests' notebook, Flow lab trials) |
| `GET /notebooks/:id/lean-context` | `LeanContextView`: the tools this notebook leaves out of new threads, those waiting for it to rest an hour, those proposed to you, those you kept, the tokens a new thread saves, whether the last change can be undone, and the tier that decides |
| `POST /notebooks/:id/lean-context` | `LeanContextAction`: `accept` (proposed tools wait for the notebook to rest, then leave new threads), `dismiss` (keep them; not proposed again), `give_back` (tools back in new threads, not left out again by itself), `undo` (the last change). Paired browser only. Answers the new `LeanContextView` |

An answer's provenance gains `efficiency` (`EfficiencyProvenance`): what the stuck check did (`stuck`: each look's act, basis, confidence and step) and, for a thread that started lean, `left_out` and `saved_tokens`. Its run's events carry a `warning` with code `efficiency.redirect` or `efficiency.still_stuck` when the stuck check redirected the turn or told you it still looked stuck. The stuck check's decision calls are counted in Usage under the purpose `efficiency`.

## This computer's guards (C2)

Shapes: `packages/contracts/src/guard.ts`. Errors in docs/errors.md (This computer's guards). The writes are the paired browser's alone (`/guard` is in `SESSION_WRITES`).

| Route | What it does |
|---|---|
| `GET /guard` | `GuardState`: whether protection is on, memory (free, total and the two lines, with a level of `ok`, `low`, `critical` or `unknown`), processor use, each watched disk (drive, what it holds, free, level), the worst disk level and its lines, what is waiting because of them, stray processes by program name, and until when "start anyway" holds |
| `GET /guard/events?limit=` | The guard's ledger, newest first (core.guard_events): level changes, waits and resumes, idle sessions closed early, strays stopped, "start anyway", and two things the lab's guards notice: an answer to one of its requests that Core never sent, and a model call with its key that named no run. Ids, enums, counts and a short label only |
| `POST /guard/start-anyway` | A turn you start skips the very-low-memory question for two minutes. Answers `{ until }`. Paired browser only |
| `POST /guard/strays/stop` | `GuardStopStraysRequest` (`ids`, or every stray listed now) answers `GuardStopStraysResult`: how many were stopped and the ids refused because they are not strays NVX Ancile started. Paired browser only |

Memory lines are the lower of a share of all memory (15% low, 8% very low) and `advanced.memoryLowGb` (3) or `advanced.memoryCriticalGb` (1.5), and a level ends 1 GB above its line. Disk: `advanced.diskWarnGb` (5, ends at 1 GB above) and `advanced.diskPauseGb` (2, ends at 0.5 GB above). `advanced.hostGuard` switches the protection off.

## Crash safety (DR1)

Shapes: `packages/contracts/src/recovery.ts`. Errors in docs/errors.md (Crash safety).

| Route | What it does |
|---|---|
| `GET /system/recovery` | `Recovery`: whether the last stop was unclean, the answers that were cut off (kept, with when they were last saved), the drafts Core holds from the last session, the runs that were interrupted and wait for a person, whether safe mode is on or offered (two unclean starts in ten minutes), and whether the disk is full |
| `POST /system/recovery/dismiss` | Hides the list. Answers keep their "Interrupted" line in their threads; nothing is deleted |
| `POST /system/safe-mode` | `{ on }`. Safe mode starts without engines, automations and extensions (and the Cockpit without custom CSS); a managed app starts every service again. Paired browser only |
| `GET /system/backup-test` | `RestoreTestStatus`: the last test restore (when, passed or failed, each check, what to do), whether one is running, why one waits (low memory or disk), the newest backup and when the next test is due |
| `POST /system/backup-test` | Starts a test restore of the newest backup into a scratch database (202); poll the status |
| `POST /system/backup-test/cancel` | Stops a running test at its next step; the scratch is dropped either way |
| `GET /system/durability` | `Durability`: `synchronous_commit`, `fsync` and `full_page_writes`, each with its value and whether it is on |

An answer's provenance gains `partial_at` (when what had arrived was last saved, while it streamed) and, after a cut-off, `interrupted` (`at`, `chars`, `run_id`). A backup's `.json` gains `manifest` (row counts of every table before and after the dump), never sent to the Cockpit. A new backup reason, `scheduled`, is the weekly backup Core takes when none is newer than seven days.

## Cheaper routes (RF1b)

| Route | What it does |
|---|---|
| `GET /efficiency/presets` | `PresetsView`: the three Plan, Build, Review pills (model, billing, ready, can build), the models to choose from, and Budget's parts with whether Undo is available |
| `POST /efficiency/presets` | One `PresetsAction`: `set_pill`, `turn_on` or `turn_off` for `plan_build_review` or `budget`. Paired browser only, since it changes which models do the work and what background jobs use. Budget writes only the background jobs' own choices (`jobs.models`) and Undo restores them, keeping any choice made since |

An answer's `provenance.compaction` gains `planned` (summarised at the moment this model's prices gave, not at the critical line) and `pruned_tokens` (old source passages the summary replaced). New migration 0077 adds `core.project_facts`.

## What I'd change (RF1c)

| Route | What it does |
|---|---|
| `GET /efficiency/retro` | `RetroView`: the suggestions (title, evidence line with its numbers, kind, state, whether it can be applied, whether it needs your yes), the tier that decided, passes this week and the cap, and how many rolled-back changes are remembered |
| `POST /efficiency/retro` | One `RetroAction`: `accept`, `dismiss` or `undo` for a suggestion by id, or `run` for this week's look back (once a week; a second is 429). Paired browser only, since accepting changes a setting |

An answer's `provenance.compaction` gains `recalled` (earlier turns found again by snapshot for the message, no model asked). An ask or flow automation's config gains `off_peak` (wait for a provider's published off-peak hours, at most 12 hours past due) and `urgent` (never wait). Prefs: `advanced.offPeak`, `advanced.retro`, `advanced.historyRecall`.

## Export and import (EX1)

Shapes: `packages/contracts/src/portability.ts`. Every POST is the paired browser's alone (`SESSION_WRITES`): an export holds everything you keep, and an import reads a folder from this computer's disk.

```
POST /api/v1/portability/exports        { scope: {kind:'workspace'} | {kind:'notebook', notebook_id}, include_private?: false } -> 202 PortabilityJob
GET  /api/v1/portability/exports        -> ExportListing { folder, items: [{ name, path, created_at, scope, counts }] }
POST /api/v1/portability/imports/check  { path } -> ImportCheck (the manifest only; nothing is read in full or written)
POST /api/v1/portability/imports        { path, into_notebook_id? } -> 202 PortabilityJob
GET  /api/v1/portability/jobs           -> { items: [PortabilityJob] }  newest first, the last 20
GET  /api/v1/portability/jobs/<id>      -> PortabilityJob { status, phase, done, total, path, counts, already_here, left_out, skipped, error }
POST /api/v1/portability/jobs/<id>/cancel -> PortabilityJob
```

An export is a plain folder under `<data>/exports/ancile-export-<date>-<id>` (written as `.partial` and renamed when whole; Cancel or a failure removes it):

```
manifest.json   format "ancile-export", version, counts, left_out (what was not taken and why), files_sha256
files.jsonl     one line per file: path, bytes, sha256 (the manifest holds this file's own hash)
README.md       how to read the folder without NVX Ancile
settings.json, automations.json         whole-workspace exports only
flows/<id>.json
notebooks/<slug>/notebook.json, notes/<id>.md (front matter + text)
notebooks/<slug>/threads/<id>/thread.md (the branch you were on), thread.json (thread, branches, summaries, images), messages.jsonl (every message)
unfiled/threads/<id>/...                threads that belong to no notebook
sources/index.jsonl, sources/<id>/<original file> or content.md, mail/mail.mbox (mboxrd, one message per mail source)
images/<sha256>.<ext>, memory/<path in the memory repository>
```

Never exported: keys, tokens and passwords (by name and by shape, anywhere in a setting), permission rules and grants, run logs and traces, and Recently deleted items. Private notebooks (their threads, notes, sources and memory) only with `include_private`. An import keeps ids, so a thread, note, notebook or setting that is already here is left alone; a source with the same kind, title and size is left alone; each thread is written whole or not at all; automations arrive switched off and flows inactive; permission and privacy settings are never changed; a private notebook comes back private; memory only becomes proposals to accept in Memory. A format newer than this build's is refused; a file whose hash does not match is skipped and named.

## Spend caps and free allowances (BG1)

| Route | What it does |
|---|---|
| `GET /budget` | `BudgetStatus`: the caps with their meters (spent against the cap, state under, near or at, when it resets, any answer in force), every free allowance (used, limit, the point Ancile moves on at, its reset rule such as "00:00 UTC", whether the figure is Ancile's count or the provider's), the daily caps the decision models keep, the asks waiting on you, and the switches made for money in the last day |
| `PUT /budget` | `PutBudgetRequest`: the caps (provider, route or model; per day or month; switch, ask or stop) and the margins per free allowance. Applies to the next call. Paired browser only |
| `POST /budget/allow` | `AllowCapRequest`: your answer to an ask, `turn` (ten minutes), `period` (until the cap resets) or `keep` (close the ask, the cap stands). Paired browser only: spending past a cap is a click, never a script's |

### "This was wrong" cases (SC11)

All paired browser only (a script with the key is refused): the cases hold a redacted copy of what an agent did.

| Route | What it does |
|---|---|
| `GET /cases` | `{ items: WrongCase[] }`, newest first (shapes: `packages/contracts/src/cases.ts`) |
| `POST /cases` | `{ decision_id, direction, set, note? }` files the decision as a case; the call is scrubbed by the secret guard before it is written. 409 `case.already_filed`, 404 `case.decision_not_found` |
| `POST /cases/:id/fixed`, `POST /cases/:id/reopen` | Marks the fix landed, or puts the case back to failing. No policy changes |
| `GET /cases/:id/export` | One case as a red-team `CaseFixture` |
| `GET /cases/export` | Every case that may leave this computer: private cases are left out |

<!-- fragments:begin (generated by scripts/docs-compile.mjs; edit docs/fragments, not this) -->

## Fleet: the agents board (AB1)

`GET /api/v1/fleet/board` answers `{ columns, facets, generated_at, done_days, capped }` for the viewer (the request's principal). `columns` are always four, in order: `needs_you`, `working`, `done`, `idle`, each `{ id, total, items, more }`. The id `done` is the column the screens call Ended: a run that succeeded reads Done on its own card, and failed, stopped and cut-off runs are in the same column. An item is `{ type: "run", card }` or `{ type: "burst", key, state, label, count, at, private, cards }`; a burst is the runs of one request (a parent run, else the request's trace) that are in different threads and in the same state, folded to "3 agents working", and it never folds a card that needs you. A card is `{ run_id, kind, engine, models, column, state, title, notebook_id, notebook_name, notebook_gone, thread_id, private, extension_id, at, active_ms, burst, need }`; it holds ids, the titles Core already shows and words from a closed list, never a prompt or an answer. `state` is one of `approval`, `floor`, `question`, `merge`, `interrupted`, `stalled` (Needs you), `working`, `queued`, `waiting_node`, `open_session` (Idle), `done`, `failed`, `stopped`, `stopped_by_ancile` (Ended). `open_session` is an engine session (Claude Code, or an engine over ACP) that is open with no turn running, waiting for the person's next message: one Idle card per session, not per run, with `run_id` `session:<thread id>`, `kind` `claude_code` or `engine`, `engine` `claude_code` or `acp:<id>`, the thread's title (`null` in a private notebook), `at` when its last turn ended, and no `need`. It leaves Idle when a turn starts (the run is the card, in Working) and when the session closes; it is never in Needs you, never folded into a burst, never dismissed and never makes a desktop notification. Core says when one goes idle or closes on the bus topic `fleet.session.changed` (`{ thread, open }`), and the board reads again; nothing polls. `interrupted` is only a run that waits in `needs_you` for you to retry or stop it. A run Ancile lost (it vanished with a restart) or the watchdog killed is `stopped_by_ancile` ("Stopped by Ancile"), in `done` (Ended): it is over and cannot be resumed, so the card says so and its thread is where it is started again. `need` says what a Needs you card waits for: an approval (`approval_id`, `tier`, `tool`, `resource`, `why`, `more`), a question that waits (`surface_id`, `ask`), a finished worktree run (`worktree_id`, `branch`), an interruption or a stall. Answering is not a route here: a card calls `POST /approvals/:id` or `POST /surfaces/:id/answer`, the routes the thread uses, so the same checks decide.

Query: `q` (words in a title, notebook, model, engine or what an approval asks for), `notebook`, `engine` (`acp` matches every `acp:*`), `model`, `kind`, `limit` (items per column, default 60, at most 200) and `days` (how long Done is kept, default 3, at most 14). `facets` lists what the filters can be set to, counted over the whole board before the filters. Needs you is ordered by who has waited longest; the other columns by newest first. A plain finished answer (no tool use, nothing asked) is not agent work and is left off once it is over; a person's compute action and Core's own checks never appear. A run in a notebook that is in Recently deleted is listed with `notebook_gone: true` and no notebook name. `capped` is true when more than 1,000 runs matched and the newest were read.

`POST /api/v1/fleet/dismiss` with `{ "run_ids": [...] }` (at most 500) clears Done for the viewer alone: `{ dismissed, kept }`. A run that is still working or waiting for you, or that is not known, is in `kept`, never an error. `POST /api/v1/fleet/restore` with the same body is its undo. A dismissal is a row of ids (`core.fleet_dismissed`), kept 30 days.

A desktop notification for a run that starts needing you (a question that waits, a worktree run to review and merge, an interruption; a stall is on the board but has no notification yet) follows Settings › Notifications › Approvals. Approvals keep their own notification. A run in a private notebook says only "A run in a private notebook needs you", with no body.

## Worktrees: the merge queue goes where the run started (AB1 follow-up)

`POST /api/v1/worktrees/:id/actions` with `{ "op": "queue", "into": "main" }` adds a finished run to the merge queue, into the branch the run started from or the one the project folder is on now. Without `into` the queue merges into the branch the run started from when the folder is still on it (or when that branch is gone); when the folder has moved to another branch, or is on none, the queue stops in `needs_resolution` with a note that names both ("Merge into main, where it started, or feature-x, where you are now?") and the card shows both branches in `merge_target`; press one and the queue goes on. A branch that is neither is refused with 409 `worktree.choose_target`. Merging into a branch the folder is not on uses a short-lived folder of its own, so the folder, its branch and its uncommitted files are not touched, and the checks run again on the merged result in the run's own folder.

## Agent mail between threads (AM1)

An agent in one thread leaves a short message for another thread with the `thread_message` tool (action `thread.message`, resource `thread:<to>`). `to` is a thread id (`thr_...`) or the exact title of a thread in the sender's own notebook; a thread in another notebook is named by its id only, so a title never shows what exists elsewhere. `text` is at most 4,000 characters, `ref` (optional) at most 200. Nothing else sends a message: there is no route that does, and an outside app (an MCP client or a script) is refused by the gate before the tool runs.

The call goes through the permission gate on its real arguments. The tool's own tier is routine; a fixed check (`services/core/src/mail/guard.ts`) asks every time, as critical and never remembered, when the thread is in another notebook, when either end keeps its data on this computer and the other is not the same notebook (or the two differ in privacy), when privacy could not be told, and in Manual. The approval shows the resolved thread and the whole text. Inside one notebook it does not ask in Balanced or Auto. The tool is allowed by the Research and Coding tool presets and not by Read only.

A message waits in `core.thread_mail` and is read at the recipient's next turn, once, in order of sending, as one fenced block in the end-of-request context in front of the person's question: data from another agent, which cannot give a permission, change the autonomy or count as the person's instruction. A run that reads one is noted as having read outside content (Taint, docs/permissions.md), so anything it sends out asks every time afterwards. A turn takes at most about 24,000 characters; the rest waits for the next. Limits: 20 waiting per thread, and a loop guard that refuses the seventh message of an exchange between two threads within ten minutes with no message from the person in either, and says so in both. A message to a thread that was deleted comes back to its sender and is told at the sender's next turn.

`GET /api/v1/threads/:id/mail` answers `{ received, sent }`, each a list (at most 100, oldest first) of `{ id, kind, from_thread_id, from_title, from_notebook_id, from_notebook_title, to_thread_id, to_title, to_notebook_id, text, ref, sent_at, state, delivered_at, delivered_message_id, returned_reason, private }`. `kind` is `mail` (an agent's message) or `notice` (NVX Ancile's own line: a loop was stopped). `state` is `waiting`, `delivered` or `returned`. `delivered_message_id` is the question the delivering turn answered. A thread that is not in this workspace is 404. `GET /api/v1/mail/waiting` answers `{ by_thread }`: how many messages wait for each thread's next turn (threads with none are left out). Both are reads, open to the paired browser and to a script with the install key.

`PATCH /api/v1/threads/:id` takes `mail_wake` (boolean): "May be woken by messages". It is off by default and is the paired browser's alone (403 `auth.owner_action_required` for a script), because a thread that wakes decides what runs unattended. A message wakes a thread only when the switch is on and the thread's autonomy resolves to Auto, no turn is running in it, and the message is still waiting. The woken turn is an unattended automation (anything with side effects asks for a deliberate yes), under the thread's budget and the scope's caps; it is an ordinary run, so it shows in Activity and on the agents board. The bus topics are `thread.mail.sent` and `thread.mail.changed` (docs/events.md).

## Follow a checkout (BA1)

`GET /api/v1/system/desktop/follow` answers `{ enabled, path, status }`. `enabled` and `path` are the setting, a file (`follow.json`) in the data folder that the desktop app reads when it starts; `path` is kept when the setting is off. `status` is what the app wrote at its last start (`follow-status.json`), or `null` before it has said, and has `mode` (`off`, `following`, `fallback` when the checkout could not be used and the installed code runs, `refused` when the data was updated past the installed code and nothing started), `path`, `branch` and `hash` (eight characters) of the commit that runs, `steps` (`{ name, state: fresh | built | failed, seconds }`, what was rebuilt), `problem` (`{ title, hint, tail }` with the end of a failed build's output, or `null`) and `at` (Unix seconds).

`PUT /api/v1/system/desktop/follow` with `{ "enabled"?: boolean, "path"?: string }` (at least one) saves it and answers the new state. A folder is accepted only when it is a git checkout of nvx_ancile (a full path with no `..`; the root `package.json` is named `nvx-ancile` and `services/core/package.json` `@nvx/ancile-core`; `.git` is there): otherwise 422 `desktop.follow_folder_refused`, with the reason in `error.context.reason`, and nothing is saved. Turning it on needs a checkout, and so does any saved folder; only a cleared folder with the setting off may be empty. Outside the desktop app it answers 422 `desktop.follow_unavailable`. It is the paired browser's alone (a script holding the install key may read it but not change it), because it decides which code, and which build scripts, run at the next start. Nothing changes until the app restarts: `POST /api/v1/system/desktop/command` with `{ "command": "follow.restart" }` asks the app to stop every service (asking first when a run or an approval would be cut off) and start again, rebuilding what is older than its sources.

## Handoff packs (CC5)

A handoff pack is a short, dated record of where a thread's work stands: the goal, the decisions with their reasons, open questions, to-dos left and done, what not to repeat, the next step, the repository's commit and branch when it was written, and the sources and notes it leans on (`packages/contracts/src/handoff-pack.ts`). It is written on request, quietly at a clear checkpoint (a to-do was closed and nothing is running), or when a thread moves to an engine that starts a fresh session. Every line passes the secret check before it is kept (`redacted` counts the lines it masked). A pack grants nothing: it is data for the next model.

- `POST /api/v1/threads/:id/handoff-packs` with `{ how?: "auto" | "person", fields?: { goal?, decisions?, open_questions?, left_to_do?, avoid?, next_step? } }` writes one and answers 201 `{ pack, stale }`. `auto` reads the thread's task state (no model call); a thread whose state is thin is written from a summary of the thread, and the cheapest capable model (`utility.handoff`; a thread that keeps its data on this computer only a model here) fills the lists when one can. Whatever `fields` gives wins part by part (`written_by: "person"`); `how: "person"` uses only `fields` and needs a goal. 409 `handoff.nothing_to_write` when there is nothing to say. The paired browser's alone.
- `GET /api/v1/threads/:id/handoff-packs` answers `{ thread_id, packs }`, newest first, each `{ pack, stale }`. `GET /api/v1/handoff-packs/:id` answers one. `DELETE /api/v1/handoff-packs/:id` removes it (204, the paired browser's alone). A script with the install key may read.
- `stale` is `{ state, commits, total, diverged, now_head, age_hours }`. `state` is `fresh` (the repository is where it was, or only has uncommitted changes), `moved_on` (commits since, newest first up to ten, or `diverged`: the pack's commit is no longer in the history), `unknown` (the folder is gone or no longer a repository) or `no_repo` (written with no repository to compare).
- `POST /api/v1/handoff-packs/:id/load` with `{ target: "thread" | "claude_code", acknowledge_stale?, send_anyway? }`. `thread` makes a new thread in the pack's notebook whose first message is the pack as data (`provenance.handoff_pack`), and the context compiler reads its first answer in the handoff mode. `claude_code` checks the text with the need-to-know check on its way out (`ntk.ask`; `send_anyway` goes on) and readies the next turn for ten minutes: send it with `handoff_pack_id` on `POST /threads/:id/turns` or the Claude Code send, and the pack's text goes before the prompt. A turn that names a pack nobody loaded (a script with the install key, or a loading that lapsed) is 409 `handoff.not_readied` and sends nothing. A pack whose repository moved on is 409 `handoff.repo_moved` until `acknowledge_stale`; a pack from a thread that keeps its data here is 403 `handoff.stays_here` for Claude Code. The paired browser's alone.
- An engine that takes over a thread (another model answered last) starts from a pack written from the thread in the summary's place; the answer's `provenance.handover.pack` is `{ id, written_at }` and the seam says so.

## Code intelligence (CD1a)

Language servers let agents find a definition, the uses of a name, a type or an error without reading whole files. Each is fetched only when the person turns it on.

`GET /api/v1/code/servers` answers `{ servers: CodeServerView[] }`, one for each of `typescript`, `python`, `rust` and `go`: `state` (`off`, `installing`, `starting`, `ready`, `crashed`), `enabled`, `found_on_path` (a program already on this computer that Turn on can use as it is), `source` (`none`, `fetched`, `found`), `version`, `size_bytes` (what a fetch downloads, from the pins; null when there is nothing to fetch), `fetched_bytes` (while installing), `running` (project folders with a running server) and `detail` (why it is crashed or did not install). Open to the install key.

`POST /api/v1/code/servers/:id/enable` with `{ "source": "found" | "fetched" }` (both optional) turns a server on: it uses the program on the PATH when there is one, otherwise it fetches the pinned copy (registry hash, then file hash, then moved into place). It answers 202 at once with `{ server }` (usually `installing`); the fetch runs on. `?wait=1` answers when it is over, with the error if it failed (`code.install_failed`). `POST .../disable` turns it off and stops every running server of that kind, which also clears a crash. `DELETE /api/v1/code/servers/:id` also deletes the fetched copy. All three are the paired browser's alone (a session write): a script with the install key gets 403 `auth.browser_session_required`. An unknown id is 404 `code.server_unknown`.

The tools are not routes: `code_definition`, `code_references`, `code_symbols`, `code_hover`, `code_diagnostics`, `code_open` and `code_rename` are in the tool registry (actions `code.definition`, `code.references`, `code.symbols`, `code.hover`, `code.diagnostics`, `code.open`, `code.rename`), offered to the lab and to Claude Code threads over Ancile's MCP server, and the six read tools are on `/mcp` as `ancile.code_definition` and the rest, each taking the notebook's id (no rename for a connected app).

## Code intelligence, search and rewrite by structure (CD1b)

ast-grep lets agents find and change code by its shape (`console.log($ARG)`) instead of by its words. It is the fifth row of the code intelligence card, and like the language servers it is fetched only when the person turns it on.

`GET /api/v1/code/servers` now answers five rows: `typescript`, `python`, `rust`, `go` and `ast-grep`. Every row has a `kind`: `language_server`, or `structure_search` for ast-grep, which has no process to start: its `state` is `off`, `installing` (while the pinned release is fetched), `ready` (on, and its program is there) or `crashed` (on, but the fetched copy or the copy found has gone; the `detail` says to turn it off and on), and its `running` is always 0. `POST /api/v1/code/servers/ast-grep/enable`, `.../disable` and `DELETE /api/v1/code/servers/ast-grep` work as for the servers, and are the paired browser's alone. The pinned release is ast-grep 0.51.3 (about 16 MB on Windows, 9 MB elsewhere), one zip per platform, checked against the sha256 GitHub publishes for it. A program on the PATH called `ast-grep`, or `sg` when it says it is ast-grep (Linux has an unrelated `sg`), is offered as "Found on this computer"; on Windows only a real program counts, not an npm `.cmd` launcher, because a pattern must reach the program as one exact argument.

The tools are not routes: `code_search_structure` (action `code.search_structure`, AUTO, a read) and `code_rewrite` (action `code.rewrite`, GATED, asks like a file write) are in the tool registry, offered to a model only while ast-grep is turned on, and to the lab and Claude Code threads over Ancile's MCP server either way. `code_search_structure` takes `pattern`, `language`, an optional `path` (a file or folder inside the project folder) and `limit`; it answers a briefing (`source: "ast_grep"`, `server: "ast-grep"`) whose items add `node` (the matched code) and `captures` (`{ name, text, multi }` for each `$NAME`). `code_rewrite` takes `pattern`, `replacement`, `language` and an optional `path`; its approval shows a `CodeRewritePlan` (every file with its edit count and first changes, line and before and after, and a text sample), and it answers the same plan with `applied: true`. A connected app gets the search as `ancile.code_search_structure` (with the notebook's id) and no rewrite.

## Diagrams (DI1)

`GET /api/v1/diagrams/:id` answers a stored diagram: `{ id, thread_id, notebook_id, run_id, source, private, spec, nudges, created_at }`. `spec` is the typed format of `packages/contracts/src/diagram.ts` (a title, nodes with an id, label and kind, links with a from, to and kind, and groups; node and link text, never file contents). `source` is `model` (a model sent it through the `diagram_emit` tool and Core's checker passed it) or `ancile` (drawn from Ancile's own data). `private` is true when the thread keeps its data on this computer: no cloud model writes or checks such a diagram. An id that is not there, belongs to another workspace or is not a diagram id is 404 `diagram.not_found`. Open to the install key, like reading an artifact list.

`PUT /api/v1/diagrams/:id/nudges` with `{ "nudges": { "<node id>": { "dx": 12, "dy": -4 } } }` replaces the offsets a person dragged nodes by (each number within 20,000, at most 400 entries). Ids the diagram has no node for are dropped. The answer is the diagram. The route is the paired browser's alone: a script with the install key gets 403 `auth.browser_session_required`. A body that does not match is 400 `request.invalid`.

An answer refers to a diagram with a fenced block whose language is `ancile-diagram` and whose body is the id (`dg_` and sixteen lower-case letters or digits). The `diagram_emit` tool (action `diagram.emit`, routine, allowed by the Research and Coding tool presets) takes the spec, runs the checker with no model call, keeps the diagram and returns `{ ok: true, diagram_id, block }`; a diagram that fails comes back as `{ ok: false, problems, what_to_do }` listing exactly what to fix.

## Surfaces (DI3 part A)

`GET /api/v1/surfaces/:id` answers a stored surface: `{ id, thread_id, notebook_id, run_id, kind, spec, catalog, source, private, tainted, status, wait, deadline, behind_gate, answer, created_at, answered_at }`. `kind` is `choices`, `form`, `compare`, `action` or `diagram` (the data kinds arrive with views). `spec` is the typed format of `packages/contracts/src/surface.ts`: question, option, field and cell text, never file contents. `status` is `shown`, `waiting` (a run is paused on it), `answered`, `timed_out` (the default was used) or `dismissed`. `answer` holds ids and values, never labels. `behind_gate` is true while an approval is open in the same thread: the question cannot be answered until it is. `private` is true when the thread keeps its data on this computer. `tainted` is true when the run had read outside content. An id that is not there, belongs to another workspace or is not a surface id is 404 `surface.not_found`.

`POST /api/v1/surfaces/:id/answer` with `{ "answer": { "picked": "fade" } }` (a choice), `{ "answer": { "values": { "name": "Notes" } } }` (a form), `{ "answer": { "acted": "<action id>" } }` (an action card) or `{ "dismissed": true }` settles a waiting question and wakes the run, which carries on with the answer as the tool result. Ids and values only. An answer that does not fit is 400 `surface.bad_answer`; a second answer, or one after the clock ran out, is 409 `surface.already_answered`; one while an approval is open in the thread is 409 `surface.behind_gate`. The route is the paired browser's alone: a script with the install key gets 403 `auth.browser_session_required`.

`GET /api/v1/surfaces/:id/a2ui` answers `{ messages }`: the surface as A2UI 1.0 messages (a `createSurface` against `https://ancile.nvx.sh/catalogs/surfaces/v0/catalog.json`, then one `updateDataModel` when the person has already answered). Ancile's extras ride in `metadata.extensions` as `sh_nvx_ancile_*`.

An answer refers to a surface with a fenced block whose language is `ancile-surface` and whose body is the id (`sf_` and sixteen lower-case letters or digits). The `surface_emit` tool (action `surface.emit`, routine, allowed by the Research and Coding tool presets) takes `{ kind, spec? }`: a kind alone returns that kind's guide, `"?"` returns the index; a spec is checked with no model call and kept, returning `{ ok: true, surface_id, block }`; a spec that fails comes back as `{ ok: false, problems, guide, what_to_do }`. With `wait: true` on a choices or form spec the run pauses until the person answers (one question at a time in a thread, three in a run; how long it waits follows the autonomy tier and is never longer than an approval's own limit), and the tool's result is the answer, or says the default was used.

`POST /api/v1/surfaces/:id/press` with `{ "action_id": "<the card's action id>" }` (the paired browser's alone) decides a press on an action card at the permission gate, with the card's own run id so the run's taint is in the request, and answers `{ outcome: "allow" | "ask" | "deny", action, label, risk, reason? }`. Nothing runs here: the Cockpit runs an `allow` itself and shows an `ask`'s reason. An action card is allowed after a run read outside content and carries `Suggested after reading outside content`.

## Surface views (DI3 part B)

A chart, table, timeline or figures surface holds a view and its params and never a row. Core fills the data when the surface is drawn. Every route here is the paired browser's alone: a script with the key gets `auth.browser_session_required`, because a view reads what the person spent and what ran.

`GET /api/v1/surface-views` answers `{ views: [{ id, title, shape, phrases, params }] }`: each view's id (`usage.spend`, `usage.figures`, `runs.recent`, `runs.timeline`, `cache.savings`), its shape (`series`, `rows`, `events` or `figures`), the words a person types that name it, and one line of what it takes.

`GET /api/v1/surface-views/:view?params=<json>&tz=<IANA zone>&thread=<id>&notebook=<id>&split=<name>&lead=<finding>` runs one view and answers a `ViewResult`: `{ view, params, title, data, headline, lead, as_of, truncated, private, text }`. `params` is a JSON object the view's own strict schema reads (a param it does not take, or a value out of range, is `surface.view_params`); `data` is a series, rows, events or figures; `headline` is the sentence Core wrote from the data (the finding named by `lead`: largest, smallest, share, trend, change or outliers); `as_of` is when the data was read (answers are cached for 30 seconds by view and params); `truncated` says rows were cut at the view's cap or a series was downsampled to at most 600 points; `private` says the notebook keeps its data on this computer. A view that does not exist is `surface.view_unknown` (404), one that cannot finish in 4 seconds `surface.view_slow` (504), one that failed `surface.view_failed` (502).

`GET /api/v1/surfaces/:id/data?tz=<IANA zone>` answers the same `ViewResult` for a stored surface, from its own view, params, split and lead, in the thread and notebook it was made in.

Reading a view calls no model. `surface_emit` with `chart`, `table`, `timeline` or `figures` stores `{ view, params, ... }`; it runs the view once, without a model, to apply the rules that need the data (no data, one number, every value equal), and with `peek: true` returns a digest of at most 120 tokens (counts, range, median, the top three, the trend) unless the notebook keeps its data on this computer. What the call spared the model is added to `core.surface_view_savings` by view and day.

## Keystone: answers with surfaces (DI3c)

`GET /api/v1/keystone/views` answers `{ views: [{ id, title, from?, phrases, params }] }`: one declaration for each view the bar may draw from NVX Ancile's own data with no model (the words that name it, the defaults its own schema fills, how a question's words set its parameters). The list is empty until the view registry is wired. The bar reads it once and uses the same matcher Core answers with, so what a row promises is what Enter does.

`POST /api/v1/keystone/answer` gains four events beside `start`, `delta`, `done` and `error`:

- `surface_open` `{ surface, size, rung, view?, line? }`: a stored surface is on its way. Rung 1: the words named a view and Core drew it, no model was asked (this is the first event, `start` is not sent, `done` has no tokens and no cost); `line` says where the data is from and that no model was asked. Rung 2: a decision model picked the view (off unless `ANCILE_KEYSTONE_DECISION_ROUTE=on` and the decision router is bound). Rung 3: the model that answered asked for it with `surface_emit` after its words (`choices`, `compare`, `action` and, once drawn, the data kinds). `size` is `compact`, `regular` or `tall`: the box its kind reserves, so nothing moves when data arrives.
- `surface_data` `{ surface_id, path, value }`: data for the surface at a JSON Pointer path, when the host knows it at once.
- `surface_done` `{ surface_id }`.
- `start.model` is `null` when no model answered.

A question that asks to read a notebook, a thread or a note is a question about them and is never a request for a view. A private notebook needs no model for a view: the surface is drawn from data on this computer and says so. The model's `surface_emit` call is put to the permission gate on its real arguments, read through the same normaliser the thread uses, and checked by the same checker; one that fails any of it is dropped and the words stand.

`POST /api/v1/keystone/answer/thread` takes `surface_id?`: the new thread gets a copy of the surface of its own (so deleting the thread deletes it), with the choice made in the bar, and the answer carries the block that shows it.

## Surfaces: plan and changes (DI3e)

Two kinds of `surface_emit` live with a run. Both are read in the words models already use (a plan's `tasks` or `todos`, `in_progress` and `completed`, a step by its number or its words, Markdown taken off a title; a `changes` call that carries a file list or a diff has them left out) and the tool's answer says what was read differently.

**plan.** `{ kind: "plan", spec: { goal, steps: [{ title, note? }] } }` is written once (up to 12 steps; ids `s1`, `s2` ... are given when left out) and answers `{ ok, surface_id, block }`. A step is moved with `{ kind: "plan", spec: { step, status: "doing" | "done" | "skipped" | "failed", note? } }`, about 20 tokens, answered with the next step and any step the person skipped; the plan is never sent again. Starting a step finishes the one before it. The task state's plan lines (`plan.set`) and next step (`next.set`) follow the surface, so a compaction or a handover carries it. A plan the run left says so; a newer plan replaces the older.

**changes.** `{ kind: "changes", spec: {} }` (or `{ run: "<run id>" }`, a run of the same thread) stores nothing the model knows about a file. Core refuses it when the run changed no file ("Nothing has changed in this run ... Say so in words.") and when NVX Ancile has no record of what the run changed.

`GET /api/v1/surfaces/:id/live` answers `{ live, messages }` for a plan or a changes surface: `live` is `PlanLive` (`state` working, finished, stopped, abandoned or replaced; `steps` with `state`, the run's line, who set it and the files written under it; `can_skip`, `can_stop`) or `ChangesLive` (`mode` worktree or in_place; `state` working, ready, merged, kept, discarded, undone, nothing or gone; `files` with lines added and removed; `worktree` with the branch, the branch Merge would go into and what the card offers; `can_undo`), and `messages` holds the A2UI `updateDataModel` at `/live` the Cockpit applies. Another kind is 404 `surface.no_live`. A plan reads the files each step wrote from the run's own folder (its worktree, or the undo store), never from the model.

`GET /api/v1/surfaces/:id/diff?path=` answers `{ path, patch, truncated }` for one file the changes list holds (a path outside the list is 404 `surface.diff_not_found`; a diff is cut at 64 KB).

`POST /api/v1/surfaces/:id/plan/skip` and `POST /api/v1/surfaces/:id/plan/stop` with `{ "step": "<step id>" }` are the paired browser's alone (a script with the key gets 403 `auth.browser_session_required`). Skip marks a step that has not started as skipped by the person, writes the plan lines left to the task state as the person's, and is answered to the model the next time it moves a step. Stop records the step the run was stopped at and cancels the run through the run worker, as `POST /runs/:id/cancel` does. Merge, Keep and Discard are `POST /worktrees/:id/actions`, and Undo is `POST /runs/:id/undo`: the systems' own routes, unchanged.

## Surfaces that last: schedule and memory (DI3f)

Two kinds of surface propose something that lasts. `surface_emit { kind: "schedule", spec }` proposes something to run regularly; `surface_emit { kind: "memory", spec }` offers one line to remember. Core checks the spec with no model call and keeps it (as for any surface); **nothing is made and nothing is kept until the person presses a button on the card**. The `schedule` spec is `{ request, when, title?, where?: "notebook" | "anywhere", model? }`, where `when` is the time in words (`"every Monday at 9 am"`) read by the automations' own parser, never a cron string; the `memory` spec is `{ line, scope?: "notebook" | "everywhere", why? }`. The tool also reads the names models already use (`task` or `prompt` for `request`, `schedule` for `when`, `text` or `fact` for `line`, `global` or `user` for `everywhere`; `normaliseSchedule` and `normaliseMemory` in `packages/contracts/src/surface-kinds/`).

`GET /api/v1/surfaces/:id/lasting` answers the card as it stands, `{ kind: "schedule" | "memory", state, ... }`, with `state` one of `ready`, `working`, `done`, `conflict` (memory), `declined`, `undone` or `removed` (the automation was deleted in Automations). A schedule card carries `title`, `request`, `when { phrase, words, zone, next[3], problem }` (the next three runs by the automations' own time rule), `cost { usd, answers, days, model }` (one run's likely cost from the person's own usage over 30 days, or null), `notebook`, `model`, `automation { id, title, words, next, href }` once made, `outside` and `private`. A memory card carries `line`, `why`, `target` ("every notebook", the notebook's name, "this thread only"), `scope`, `scope_note`, `conflict { old, new }`, `kept { commit, path }`, `note`, `outside` and `private`.

The presses are the paired browser's alone (a script with the install key gets 403 `auth.browser_session_required`) and each answers the card as it now stands:

- `POST /api/v1/surfaces/:id/schedule/preview` with the person's edits `{ request?, when?, title?, where?, model? }` answers the card as those edits would make it (the next three runs again). Nothing is saved.
- `POST /api/v1/surfaces/:id/schedule/try` answers an `AutomationTestRun` (what a run would do; nothing is made, no model is asked; the same `testRun` as `POST /automations/:id/test-run`).
- `POST /api/v1/surfaces/:id/schedule/create` (the same edits, all optional, and `safety`) asks the permission gate on the real arguments (action `surface.press.write`, resource `surface:thread/<id>/schedule.create`; a deny, or an ask that a protective rule raised, stops it with the gate's reason) and makes the automation through the route's own create (every check `POST /automations` makes, the harm check included) as the person's own act: an `ask_model` automation on the schedule the words read as, in a new thread each run, grounded in the notebook unless `where` is `anywhere`. Any number of presses make one; a press that failed leaves nothing behind. The goal is checked for harm as an automation made on the Automations page is (SC3b): if the check is not sure it answers 409 `safety.harm_intent_ask` and if it will not save the goal as written 422 `safety.harm_intent`; the person's edits may then carry `safety: { purpose?, confirmed? }` (their own words, and their decision to save it anyway), exactly as `POST /automations` takes it, and the card asks for them. `POST .../schedule/undo` deletes it.
- `POST /api/v1/surfaces/:id/memory/keep` with `{ line?, scope? }` asks the gate (`.../memory.keep`) and then goes through the memory module only: it proposes the line (provenance `tool_output` when the run read outside content, otherwise `run_outcome`; never applied on its own), and when the module finds no disagreement the person's press decides it, which commits it to git. A private notebook's line is kept in that notebook whatever scope was asked. If the line would replace one already kept, nothing is written and the card is in `conflict`; `POST .../memory/choose` with `{ keep: "new" | "old" }` settles which stays. If memory learning is off, the card says so and nothing is kept; if the line is already kept it says that. `POST .../memory/undo` reverts the commit.
- `POST /api/v1/surfaces/:id/decline` is Not now: nothing is made or kept; the card can still be pressed later.

Errors: `surface.wrong_kind`, `surface.bad_edit`, `surface.already_made`, `surface.nothing_to_undo`, `surface.refused`, `surface.not_ready` (see Errors), and the automations' and memory module's own (`automation.bad_schedule`, `memory.proposal_decided`, ...).

## The free catalogue (FR1)

`GET /api/v1/free/offers` answers `{ offers, check, settings, counts, credits }`: every free offer the daily check has seen. An offer (`FreeOffer`, `packages/contracts/src/free.ts`) is a model OpenRouter or models.dev prices at zero, a provider's official free tier from the table in `services/core/src/free/tiers.ts` (each with its public link and the day it was read), a model on this computer, or a plan you already pay for. Each carries its `limits` (a figure is `null` when the provider's page gives none), the free variant's `context_window`, `data_terms` (`zero_retention`, `kept_30_days`, `human_review`, `may_train` or `unknown`, with `terms_source`, `terms_read` and `terms_note`), `first_seen` and `last_seen`, `end` (`known`, `expected` or `unknown`), `stealth`, the `claims` that say it is free, `own_score` (null until TV1 scores it) and a `status` with `status_reason`: `usable`, `unconfirmed` (only models.dev says so), `paused` (its terms or limits got worse since you last looked), `quarantined` (its name imitates another maker's model) or `gone` (no longer listed; kept 30 days). `check` says how the last check went, source by source, and which offers were left out and why (`app_only`, `provider_prices_it`, `not_listed_by_provider`, `priced`, and, named once by their provider, `paid_plan` for a subscription whose per-token cost reads zero and `local_runtime` for a provider on this computer). With `?notebook=<id>` each offer also carries `here: { ok, reason }`: a private notebook keeps to models on this computer, so every cloud offer and any model with no named owner is `ok: false` for it. Open to the install key, like reading the model watch.

`POST /api/v1/free/check` (an empty body) checks now, at most once a minute (429 `free.check_too_soon`), and answers the same report. `PUT /api/v1/free/settings` with `{ "check": false }` switches the daily check off (a check sends this computer's address to OpenRouter and models.dev, nothing about you); while it is off `POST /free/check` is 409 `free.check_off`. `POST /api/v1/free/look` with `{ "id": "groq/tier:free-plan" }` says you have read what changed about a paused offer: it is usable again, with its new terms as the ones you looked at (409 `free.look_not_needed` for an offer that is not paused, a quarantined one included; 404 for an unknown id). These three change what may be used or what leaves the computer, so they are the paired browser's alone: a script with the install key gets 403 `auth.browser_session_required`.

The check runs on the model watch's scheduler: 60 seconds after start, on the hourly tick and on waking, when 24 hours have passed since a good check (or 1 hour, doubling to 24, after a bad one). An offer is usable only when the provider's own answer backs it (OpenRouter's own list for its models, or the provider's own page in the table) or two third-party sources agree; the provider's own list wins any disagreement, and an offer that only works inside another company's app (OpenCode's free tier) is never listed.

## Routing reads the free catalogue (FR1b)

`GET /api/v1/free/offers` (FR1) gains one optional field on an offer: `marked: { why: "gone" | "out_of_quota", at, until, detail }`. It is present while an offer that answered "not found" or "out of quota" during a request waits for the next check; `until` is when a quota mark ends (null for `gone`) and `detail` is a sentence of Ancile's own, never the provider's text. With `?notebook=<id>`, `here.ok` is false for a marked offer until its mark ends. No route was added, and nothing in the list can be written by a request: a mark is made only by a chain walk that saw the failure.

`GET /api/v1/messages/:id/explain` gains `free: { offer_id, name, data_terms, terms_words, terms_read } | null`: the free offer that wrote the answer and how its provider treated what you send, as the offer read when the answer was written (a later change of terms does not rewrite it). It is null for any other answer and for an answer written before NVX Ancile kept the record. The last hundred such answers are kept in the settings (`free.answers`: run id, model id and the terms; no prompt or answer).

A seam note (`seam.cause`) may now be `free_offer`: the model that would have answered is a free offer the catalogue does not let routing use (paused, quarantined, waiting for a second source, no longer listed, marked, too small a window for the request, or never listed by a completed check), and the note says why.

## Stored keys for engines (GH1d)

`POST /api/v1/engines/:id/key` with `{ "key": "google" }` chooses one of the keys saved in Settings, API keys for this engine; `{ "key": null }` turns it off (the default). The body names the key by its credential id (`google`, `openai`, `github`, `deepseek`, `moonshot`, `mistral`), never a value, and nothing else is accepted. The answer is the engine cards, as for `/engines/:id/terms`. Each card that can take a key has `stored_key`: `{ env, chosen, missing, choices }`, where `env` is the variable the engine reads (a name, not a value), `chosen` is `{ id, name }` or null, `missing` is true when the chosen key is no longer saved, and `choices` lists the saved keys that fit. A card never carries a key's value.

The route is the paired browser's alone (session write). Errors: `engine.key_unsupported` (400), `engine.key_wrong_kind` (400), `engine.key_not_saved` (409), `engine.unknown` (404).

## Stored keys for engines that use several providers (GH1f)

`POST /api/v1/engines/:id/key` also takes `{ "keys": ["openrouter", "anthropic"] }` for an engine that uses several providers (goose and OpenCode). Each key is named by its credential id, never a value; the list keeps the order given, and an empty list turns it off (the default). Any key saved in Settings, API keys is allowed if the engine's catalogue entry has a variable for that provider; a key with no known variable refuses the whole choice (`engine.key_no_variable`, 400), so nothing is half taken. An engine with one provider takes at most one key through either form (`engine.key_too_many`, 400), and the one-key form `{ "key": ... }` on an engine with several providers is a list of one. The body takes `key` or `keys`, never both and nothing else.

Each card that takes keys this way has `stored_keys`: `{ choices, chosen, provider }`. `choices` lists the saved keys the engine can use, each `{ id, name, env }`, where `env` is the variable name the engine reads it from. `chosen` is the person's list in order, each `{ id, name, env, missing }` (`missing`: no longer saved, so nothing is handed over for it). `provider` is `{ env, value, from }` or null: the variable that tells the program which provider to use (goose: `GOOSE_PROVIDER`), set from the first chosen key that is still saved. A card never carries a key's value. Only the engine's own process gets the variables; another engine, a terminal tab and the engine's tool commands get none. The route is the paired browser's alone (session write).

## Clearing a thread's outside-text mark (GH1g)

`GET /api/v1/safety/threads/:id/taint` answers `{ thread_id, tainted, taint, clears }`: whether the thread carries the mark a read of outside text leaves (the kinds of source and the first action, never content) and each time it was cleared before (`at`, `reason`, `sources`, `first_action`). Open to the install key, like reading a run.

`POST /api/v1/safety/threads/:id/taint/clear` with `{ "reason": "I read the page myself" }` (3 to 300 characters, the person's own words) clears it: the thread's later runs start clean, a run that read a page itself keeps its own mark, reading a page again brings it back, and the files a clone, install or download made stay outside text. The answer is `{ thread_id, cleared }` (`cleared` is false when the thread had no mark). The route is the paired browser's alone (a session write under `/safety`): a script with the install key gets 403 `auth.browser_session_required`, and code inside Core without the capability gets `auth.owner_action_required`. A reason that is too short or too long is 400 `request.invalid`.

## The Cockpit's address

A cookie belongs to a host name, not to a port. A browser that was paired on `localhost:7701` would send its session to every other app the person opens on `localhost` (a page an agent built, on another port), and that app could replay it. So the Cockpit has a name of its own, and a session lives there and nowhere else.

- **The name.** `<label>.ancile.localhost`, where the label is 16 random lower-case letters and digits, made once per install and kept in the data folder as `cockpit-host` (not a secret, not guessable by a web page). `pnpm start` and `pnpm pair` print and open it, and the desktop app opens its window on it. Browsers resolve every `*.localhost` name to this computer with no hosts-file change (Chrome, Edge and Firefox do; a browser that does not cannot reach the Cockpit by name, and says so). Deleting the file gives the install a new name, and every browser pairs again.
- **The cookie** is HttpOnly and SameSite=Strict, with `Path=/` and no `Domain`, so it belongs to that one name. Over https its name takes the `__Host-` prefix, which a browser enforces for the same three things (and `Secure`); over plain http a prefix is not allowed, and the cookie is host-only all the same. Nothing is ever paired or set on `localhost` or `127.0.0.1`.
- **`localhost` and `127.0.0.1`** stay what the services, the engine, the desktop shell, scripts and the test profiles call. A browser that opens a page there is sent on (307) to the same path and port on the Cockpit's own name, and the one-time pairing code in `GET /session/pair` is not spent by the redirect. A browser's API call there, with no key, is refused with `421 host.use_cockpit_address`. A script with the install key is answered, as always.
- **Any other name is refused** with `421 host.not_allowed` before a route runs, so a web page that makes a name of its own point at this computer (DNS rebinding) reaches nothing. The names Core answers on are the Cockpit's own, `localhost`, `127.0.0.1`, `[::1]`, the host of `ANCILE_PUBLIC_URL` and of each `ANCILE_ALLOWED_ORIGINS`, `ANCILE_HOST` when it is a name, and the comma-separated `ANCILE_ALLOWED_HOSTS` (the Docker compose file sets it to `core`, the name the other containers call). The body is plain JSON that never repeats the header; one line per name per half minute goes to the log, with the trace id.
- **The dev server** (`pnpm start`) forwards the browser's Host header with `/api` (it does not rewrite it to `localhost:7700`), and sends a page opened on `localhost` or `127.0.0.1` on to the Cockpit's own name.

## Keystone: answers in the bar (K4a)

`POST /api/v1/keystone/answer` with `{ question, notebook_id?, thread_id?, read: { notebook, thread } }` answers in lines of JSON (`application/x-ndjson`), one event each: `start` (the model with its tier and whether it runs on this computer, whether the notebook in view is private, what was read, and the numbered citations), then `delta` lines of text, then `done` (the model that answered, the citation numbers used, tokens and cost) or `error` (`code`, `title`, `hint`). The model is the cheapest ready tier whose window holds the prompt (`utility.keystone`, aimed at Small). A notebook or thread is read only when its flag in `read` is true; the bar sets a flag only after the person confirms its chip. A hosted model sees passages only from the notebook in view and message hits only from notebooks that are not private; a private notebook (or a thread that keeps its data here) is answered by a model on this computer or refused before anything is searched, read or sent. Searches are by words and embed nothing.

`POST /api/v1/keystone/answer/thread` with `{ question, answer, notebook_id?, model_id?, citations }` keeps a finished answer as a new thread (a user message and the assistant's answer, citations in the answer's provenance) and answers `201 { thread_id }`.

Both routes are the paired browser's alone (a script with the install key gets 403 `auth.browser_session_required`): an answer spends tokens and may read what the person confirmed.

## Keystone: the model decides, with tools (adaptive bar)

Enter on Answer asks the model of the `utility.keystone` task class (Settings, Models, Background jobs, Search bar answers) and gives it tools. No word rule chooses a route.

`POST /api/v1/keystone/answer` takes two new fields:

- `preview?: true`: the person chose the free preview row ("Drawn from Open-Meteo. No model asked"). Core draws the view the words name and asks no model. Without it, a question that names a view still goes to the model, which has the same lookups as tools.
- `guide` is now up to five passages the app found, as candidates. They reach the model only when it calls `guide_search`.

Two new events, beside `start`, `delta`, `surface_*`, `done` and `error`:

- `step` `{ id, tool, label, state: running|done|failed, sources? }`: one thing the model looked up, in words ("Looked up the weather in Hobart", "Searched the web: Vice Beach GTA 6 map", "Read 2 pages"), sent when it starts and again when it ends. `sources` are `{ title, url?, n? }`.
- `citations` `{ add: [KeystoneCitation] }`: sources the tools found, numbered after the ones in `start`. A citation's `kind` may now be `web` (with `url`, opened in a new tab) or `guide` (with `section`).

`done` gains `answer_id` when the answer used a tool or drew a card. `POST /api/v1/keystone/answer/thread` takes it back (`answer_id`) and carries the tool results into the new thread as tool calls and results, and every card the answer drew (not only the first), so the thread's model can follow up.

The tools: `lookup_weather {place}`, `lookup_stocks {tickers, range}` (any company or ticker, on any exchange; prices in the currency their exchange quotes), `guide_search {query}`, `workspace_search {query}`, `web_search {query}` and `web_fetch {url}`, and the cards (`surface_emit`, up to three). `lookup_weather`, `lookup_stocks` and `guide_search` are also registered tools, so a thread's model has them. Each call is put to the permission gate on its real arguments (`lookup.weather`, `lookup.stocks`, `guide.search`, `knowledge.search`, `web.search`, `web.fetch`); a private notebook or thread looks nothing up and searches no web, `lookups.online` off does the same, and a hosted model sees only workspace hits from notebooks that are not private. `web_fetch` opens only an address a search returned in this answer, or one the person typed.

`GET /api/v1/keystone/guide` answers `{ version, passages }` and `PUT /api/v1/keystone/guide` takes `{ version, passages: [{ title, section?, text }] }`: the guide lives in the Cockpit, which pushes the whole of it once so Core can search it for a thread's model too. Held in memory only; a push with the version Core holds changes nothing. A paired browser's write, as the rest of `/keystone`.

## The lab composer (LB46)

Plan and Build, `@file`, `!command` and command files, for a coding thread: one linked to a repository, one that has run in the lab, or one that carries a Claude Code session.

`GET /api/v1/threads/:id/lab-mode` answers `{ mode: "plan" | "build", engine: "lab" | "claude_code", running, coding, applies, says }`. `PUT` with `{ "mode": "plan" | "build" }` sets it (the paired browser's alone). Plan: reads run and every edit and command asks, whatever a grant or the notebook's preset says; Build: the notebook's usual preset. A change made while a run is working applies from the next step (`applies: "next_step"`, and the run's stream gets a `warning` with code `lab.mode_changed`); on a Claude Code thread it is Claude Code's own plan mode. It never creates a grant: an edit or command asked about in Plan carries no "always" to offer.

`GET /api/v1/lab/files?thread_id=&q=` answers `{ repo, items: [{ path, name, dir }], more }`: the thread's linked repository's files, matched fuzzily, never outside the repository. A prompt that holds `@path` goes to the lab with the file as a path to read, not its contents.

`POST /api/v1/lab/shell` with `{ thread_id, command, confirm? }` decides a line typed after `!` on its real text, as the lab's own shell is (`shell.exec`, critical, the lab agent). Without `confirm` it answers `{ state: "asks", command, tier, why }` and runs nothing; with `confirm: true` it decides again and runs it in the thread's lab folder, answering `{ state: "ran", command, status, exit_code, output, truncated }`. The paired browser's alone.

`GET /api/v1/lab/commands?thread_id=` lists the command files: `{ items: [{ name, description, model, source: "notebook" | "repo", trusted }], repo, trust: { state, hash, files } }`. `GET /lab/commands/expand?thread_id=&name=&arguments=` answers the prompt a command makes and runs nothing. `POST /lab/commands/trust` with `{ thread_id, hash }` trusts the repository's command files as they are. `GET`, `PUT` and `DELETE /lab/commands/files/:notebook_id/:name` read, save and remove a notebook's own command file (`PUT` and `DELETE` are the paired browser's alone).

## Context receipts: what went into an answer (M11)

`GET /api/v1/messages/:id/context` answers what went into the context of one answer, and what was left out:

- `mode` and `mode_reason`: `minimal`, `balanced`, `deep` or `handoff`, and why (`default`, `deep_job`, `handoff`, `small_window`). Balanced is the default; the deep chat job gets `deep`; a turn that carries on after a handover waiting for you gets `handoff`; a window under 24,000 tokens gets `minimal` whatever else the turn is.
- `window` and `room`: the model's window, and the tokens context (notes, passages, task state) could take of it in this mode.
- `sections`: one line each for `rules`, `facts`, `recent` and `evidence`, in the order of authority: the `budget` it was given, what it `used`, and how many items were `included` and `left_out`. A section may spend room another left unused, never more than the whole room.
- `items`: a line for each note or passage looked at, kept ones first. `id` is a note as `path#key` or a passage's chunk id; `source` is the memory file or the source's title; `score` is the note's relevance or confidence, or the passage's search score (null for a note read whole); `state` is `confirmed`, `suggested`, `disputed`, `summary` or `linked`; `marker` is the number the model could cite a passage by; `form` is `line` for a note the Saver listed in the index; `included` says whether it went in, and `reason` says why not: `budget`, `low_score`, `scope`, `private`, `state` or `duplicate`. A receipt never holds the text of a note or a passage.
- `counts`: how many items were included and left out, and how many for each reason, over every item looked at. `items` keeps the first 120 included and the first 120 left out lines; `not_listed` says how many more there were.

Answers written before the compiler, by Claude Code in a terminal, or from a flow step that packed nothing have no receipt: 404 `request.not_found`. The route is open to the paired browser and to a script with the install key, like `/messages/:id/explain`.

## Test search: why each passage ranked where it did (SR3)

`GET /api/v1/notebooks/:id/search-test?q=<query>&mode=<mode>&window=<tokens>` searches one notebook the way a turn would (the same retriever and limits, and the mode's passage count) and answers how the passages ranked. `q` is 1 to 2,000 characters; `mode` is `minimal`, `balanced` (the default), `deep` or `handoff`; `window` (1,000 to 10,000,000) is the model window to try it in, and defaults to the window of the model a new thread would use.

The answer is `{ notebook_id, query, mode, window, search_mode, embedder, ms, evidence_budget, hits }`. `evidence_budget` is the room, in tokens, that passages have in that mode and window. Each of `hits` is in the order the search ranked it (`rank`, from 1) with the score parts Core has: `score`, `rerank_score` (null when the reranker did not run) and `ranks` (the rank by meaning and by words before they were fused), plus the passage's source, page, `kind` (`chunk` or `insight`) and the first 240 characters (`excerpt`). `would_include` says whether a turn in that mode and window would give it to the model; when it would not, `left_out` says why (`low_score` or `budget`).

It is a read: no answer is made and nothing is recorded. The query rides in the address, so the answer is sent with `cache-control: no-store`. A private notebook's query is embedded on this computer, as for every search. A missing notebook is 404 `request.not_found`; a bad query, mode or window is 400 `request.invalid`; a Knowledge service that cannot be reached is 503 `knowledge.unavailable`.

## Learned skills (M13a)

When you say a run went well, NVX Ancile keeps a short description of it; when the same kind of task has gone well twice, it proposes a skill with both runs linked. A skill (`Skill`, `packages/contracts/src/skills.ts`) belongs to one notebook and has numbered steps, a list of tools and checks. It is `proposed` until you publish it, and only a published skill is ever offered to an agent. Every write is the paired browser's alone: a script with the install key can read the list and gets 403 `auth.browser_session_required` for anything else.

`POST /api/v1/runs/:id/rating` takes `{ rating: "good" }` and answers `{ outcome, reason, skill_id, described_by }`. `outcome` is `noted` (the first of its kind: a lucky run is not a skill), `proposed` (the second: a skill now waits for you), `linked` (it joined a skill that is already there), `already` (this run was counted before; a run counts once) or `declined` with a `reason`. A run counts as the same kind when it used nearly the same tools (at least three quarters of them shared) and speaks of the same few things. The run is described by a model when one may read it (a private notebook's run goes only to a model on this computer) and by its own record otherwise (`described_by`: `model` or `code`); the tools in a description are always ones that ran and worked, and every line is cleaned of secrets first. The answering model also gets a `kept` signal (§11.7), the one producer that signal has. 404 `skills.run_not_found` for a run that is not there.

`GET /api/v1/skills` answers `{ skills, cap }`, newest first, each with `pending_patches`; `?notebook=<id>` and `?state=proposed|published|rejected` narrow it. `GET /api/v1/skills/:id` answers `{ skill, text, patches }`: `text` is the skill as an agent reads it and the text a patch is matched in. `PATCH /api/v1/skills/:id` takes any of `name`, `steps`, `tools`, `checks` (your own change: the skill is marked `edited`, its `rev` goes up, and an agent's patch never touches it afterwards; waiting patches are closed). `POST /api/v1/skills/:id/publish` (proposed only) and `POST /api/v1/skills/:id/reject` (proposed or published; the way to stop offering a published one).

`POST /api/v1/skills/:id/patches/:patch/apply` takes `{ seen_rev }`, the revision whose diff you were looking at, and replaces the exact old passage with the new one if the skill is still that revision and you never edited it (409 `skills.patch_stale`, `skills.patch_seen_other`, `skills.patch_edited`); every other waiting patch is closed, because it was written against words that are gone. `POST /api/v1/skills/:id/patches/:patch/reject` closes one.

Agents have two tools, offered to a model only while some skill is published (so a computer that never publishes one carries nothing for them in any request; a thread already open takes them from its next epoch). `skill_read` (routine, like reading a note) lists the notebook's published skills or reads one by name or id; the text comes back inside the untrusted wrapper after one fixed line, and says nothing about what a call may do. `skill_patch` (asks, like a note suggestion) takes `{ skill, base_rev, old, new }` and holds the change for you: the passage must match exactly once (409 `skills.patch_not_found`, `skills.patch_ambiguous`), the revision must be the one read, the skill must be published and not edited by you, the run must be one you started: a turn you typed yourself or a Coding lab run (a turn an automation started, Beam, a flow test, a comment sent to an agent, any other kind of run, a call with no run, and a helper get 403 `skills.read_only_run` and can only read), the new passage goes through the secret cleaner, and the result must still read as a skill. A notebook keeps at most 30 skills (proposed and published): past that the least recently read one you never edited goes first, and when every one was edited the new proposal is not made (`declined`, `full`).

## Notes as files (NK1a)

A note is a markdown file with front matter (`id`, `title`, `tags`, `created`, `updated`, and for a kept answer `kind` and `from_message`) in a git repository at `<data folder>/notes`, one folder per notebook, named `<title>--<id>.md`. Open that folder in Obsidian as it is: the title is also written as an alias, so `[[Title]]` finds the note. `core.notes` keeps the rows the list and the editor read, and Postgres indexes the rest (where each file is, its hash and last commit, every link, comments, suggestions). Every change is one commit whose trailers name who made it (`Ancile-Actor`: `person`, `agent` with `Ancile-Agent`, `Ancile-Run` and `Ancile-Model`, or `system:outside`, `system:migration`, `system:restore`).

The routes of the notes list and editor are unchanged (`GET /notebooks/:id/notes`, `POST /notebooks/:id/notes`, `PATCH /notes/:id` with `base_revision`, `DELETE /notes/:id`, `POST /messages/:id/to-note`). New:

- `GET /api/v1/notes/:id/briefing` answers a note with what a careful reader wants beside it: `{ note, tags, version, path, links, backlinks, history, comments, suggestions, changed_outside, provenance }`. `version` is the file's last commit; `links` hold a `kind` (`note`, `thread`, `source`, `task`, `pr`), an `id` and a `name` read live (null when you may not see it); `backlinks` are notes that link here from notebooks you may see; `history` is the last five changes with who made them; `comments` are the open ones, `suggestions` the pending ones; `changed_outside` is true when this read found the file changed by another program and brought the note up to date (the history then says "Changed outside NVX Ancile"); `provenance` is `mixed` when an agent or another program has written in it.
- `GET /api/v1/notes/:id/history?limit=` answers `{ items }`, newest first.
- `POST /api/v1/notes/:id/comments` with `{ body, anchor? }` leaves a comment (201); `POST /api/v1/notes/:id/comments/:cid/resolve` resolves it. Open to the install key like the notes themselves.
- `POST /api/v1/notes/suggestions/:sid/decide` with `{ accept }` applies the suggestion as you, or dismisses it. A suggestion holds words an agent or an outside app wrote, so this is the paired browser's alone (a script with the install key gets 403 `auth.browser_session_required`). A suggestion that no longer fits is 409 `note.suggestion_stale`; one already decided is 404 `note.suggestion_gone`.
- `GET /api/v1/notes/search?q=&notebook_id=` answers `{ items: [{ note_id, notebook_id, title, snippet, score }] }` (Postgres full text). Without `notebook_id` it searches the notebooks that are not private.
- `GET /api/v1/notes/storage` answers `{ mode: 'files' | 'rows', notes, files, moved_at, folder }`. `POST /api/v1/notes/storage` with `{ mode }` moves every note to files, or back to rows (every file is read once more first, so an edit made by hand is kept); `POST /api/v1/notes/storage/rebuild` makes the rows and the index again from the files. All three are the paired browser's alone.

Agents use the same set as tools: `note_read`, `note_search`, `note_list`, `note_links`, `note_create`, `note_edit`, `note_append`, `note_move`, `note_delete`, `note_comment`, `note_propose` (permission actions `note.read`, `note.search`, `note.list`, `note.links`, `note.create`, `note.edit`, `note.append`, `note.move`, `note.delete`, `note.comment`, `note.propose`; the first four are automatic, the writes ask like writing a file, `note.delete` is critical). Ancile's own MCP server (`/mcp`) serves `ancile.note_search`, `ancile.note_read` and `ancile.note_suggest` to an app that was given them; an outside app can read and suggest, never change a note.

## Reviewing an agent's changes to notes (NK2a)

By default an agent's `note_edit` and `note_append` do not write a note: they store suggestions (`{ suggested: true, suggestion_ids }`), which you accept or reject in the editor. A note the agent made itself (it sits in the notebook's Inbox) and nobody else has written in is its own to write. `GET/PUT /api/v1/notebooks/:id/note-settings` (`{ agent_edits: 'suggest' | 'direct' }`) switches a notebook to direct edits, where each agent change is a commit that names it and has a Take back. The PUT is the paired browser's alone. A person's own edits (`PATCH /notes/:id`) are always direct.

A suggestion (`NoteSuggestion`) now also holds `base_version` (the file's commit when it was made) and `field` (`body`, or `title`). A change to the whole text is cut into parts by lines, each its own suggestion naming words that appear once; accept or reject each part, or everything from one run.

- `GET /api/v1/notes/:id/suggestions` answers `{ items: NoteSuggestionView[] }`, the pending ones, each `{ suggestion, fit, at, result, conflict }`. `fit` is `clean` (its words are still in the note once; `at` is where they start), `merged` (the note changed since and it still fits; `result` is the text if accepted), `conflict` (both changed the same lines; `conflict` holds `{ base, mine, theirs, revision }`, `mine` being the suggestion applied to `base` and `theirs` the note now) or `stale` (no earlier version to merge from).
- `POST /api/v1/notes/suggestions/:sid/decide` with `{ accept, resolved_text?, base_revision? }`. A conflicting suggestion is accepted only with `resolved_text`, the text you put together side by side, and the `base_revision` of the note you saw; the merge is done by code from the lines, never by a model. Paired browser only.
- `POST /api/v1/notes/runs/:runId/decide` with `{ accept, note_id? }` accepts or dismisses everything one run suggested; it answers `{ accepted, dismissed, left }` where `left` are suggestions that conflict and stay pending. Paired browser only.
- `GET /api/v1/notes/inbox?notebook_id=` answers `{ notebook_id, note_ids }`: the notes an agent made and you have not kept or filed (`inbox: true` in the file's front matter, and in the briefing). `POST /api/v1/notes/:id/keep` takes a note out of the Inbox; `POST /api/v1/notes/:id/move` with `{ to_notebook_id }` files it in another notebook (neither may be private) and takes it out of the Inbox. Each is a commit by you.
- `POST /api/v1/notes/:id/comments/send` with `{ comment_ids?, model? }` sends the open comments you wrote (all that were not sent, or the ones named) to an agent as one run: Core starts a thread in the notebook whose one message holds each comment and its passage (the passage as data), and answers 202 `{ run_id, thread_id, comment_ids }`. The comments carry `run_id` and `sent_at`, are not sent twice and stay open until you resolve each. Paired browser only, because a run spends model usage.
- `GET /api/v1/notes/:id/history?limit=` now allows up to 200. `GET /api/v1/notes/:id/versions/:version` answers the note's title and text at a version. `POST /api/v1/notes/:id/restore` with `{ version }` puts the note back as it was: a new commit by you, never a rewrite. `POST /api/v1/notes/:id/undo` with `{ version }` takes back that one change by a three-way merge, keeping later changes that do not touch the same lines (409 `note.undo_conflict` when they do).
- `GET /api/v1/notes/runs/:runId/activity` answers everything one run did to notes: `{ run_id, changes, suggestions, comments }`, with each note's title read live.
- The briefing (`GET /notes/:id/briefing`) gains `inbox` and `agent_edits`; a comment gains `run_id` and `sent_at`.

## Notes in the rest of NVX Ancile (NK2b)

**Notes as a source.** A notebook's notes are passages a turn in that notebook can read, next to its sources. The passages carry `chunk_id: "note:<note id>:<paragraph>"` and `source_id: <note id>`; a `citation_ref` part for one has `note_id` and `paragraph`, and the Cockpit opens the note at that paragraph. Paragraphs are blocks between blank lines, headings not counted, code fences one block (`paragraphsOf` in `@nvx/contracts`). `GET /api/v1/messages/:id/citations` answers a note citation `current` while a paragraph of the note says the same words, `changed` when none does, `removed` when the note is gone. A passage is chosen by words only (no model, no network). Notes still in the Inbox are not read.

`GET/PUT /api/v1/notebooks/:id/note-settings` now also carries `context`: `own` (the default: turns in this notebook), `linked` (also notebooks that link it through a context link) or `off`. The PUT takes `{ agent_edits? , context? }`, at least one, and is the paired browser's alone. A private notebook's notes go only to a model on this computer, whatever `context` says; a privacy lookup that fails counts as private.

**Memory from a note.** `POST /api/v1/notes/:id/memory` with `{ paragraph } | { selection }` and `{ scope?: 'notebook' | 'user' | 'everywhere' }` (default `notebook`) answers 201 `{ result: 'proposed' | 'none', proposal_id, file, text }`. The words are read from the note (a selection must be in it as written), never taken from the request. The candidate is `source_content` and `proposeOnly`: memory never applies it on its own, in any autonomy tier; it waits in Memory for your yes. A private notebook's words go only to its own file. `none` means memory learning is off or it is already remembered. Paired browser only.

**Add to a note.** `POST /api/v1/notes/:id/append` with `{ text }` adds your own words at the end, built on the note as it is now: one commit by you, never a suggestion.

**Ask about this note.** `POST /api/v1/keystone/answer` accepts `note_id` and `read.note`. With both, the answer reads that note's paragraphs (the best eight, numbered, `kind: "note"` citations with `note_id` and `paragraph`) and nothing else: no workspace search, no notebook or thread read, even if those switches were on. The note's notebook counts for privacy: a private one is answered by a model on this computer or refused (`keystone.needs_local_model`).

**Flow nodes.** `note_read` (calls `note_read`, after `note_search` when a title is given), `note_query` (calls `note_search`) and `note_suggest` (calls `note_propose`: a suggestion, never a write). Each goes through the permission gate on its real arguments. Params are in `packages/contracts/src/flows-notes.ts`.

**Trigger.** The automation event `note_changed` (`AutomationEvent`) fires when a note in the notebook is made or changed by you, an agent or another program, after the trigger's quiet time (default 60 s; a burst is one run), with the usual daily cap. A change an automation made itself is dropped. The move of notes to files fires nothing.

## Repository workspace (RP1a)

All under `/api/v1/repos/:id`, read-only unless stated. The panel's buttons post an `op` to `POST /repos/:id/actions` (the person acting); the assistant's tools go through the permission gate.

- `GET /sync` answers `{ action, label, detail, ahead, behind, merge_pull, disabled_reason, force, last_fetched }`: the single next step of the Sync button (`fetch`, `pull`, `push`, `publish` or `none`). A diverged branch is `pull` with `merge_pull: true`, never a chained pull then push. `force.available` is true only when NVX Ancile recorded a rewrite of this branch and it has diverged.
- `GET /merge-preview?branch=X` answers `{ branch, into, supported, message, git_version, state, conflicts, commits }` with `state` one of `clean`, `conflicts`, `up_to_date`, `fast_forward`, `unrelated`, `unknown`. It runs `git merge-tree --write-tree` and changes nothing. With Git older than 2.38, `supported` is false and `message` is "Update Git to preview conflicts".
- `GET /compare?base=A&head=B` answers `{ base, head, ahead, behind, commits_ahead, commits_behind, files, truncated }`. `files` are what `head` changed since it left `base` (`{ path, status, from?, additions, deletions }`).
- `GET /undo-commit` answers `{ available, reason, sha, subject }`: whether the top commit can be undone (not on any remote branch, not a merge commit, not the first commit, no merge in progress).
- `GET /stashes?branch=X` answers `{ items: [{ sha, branch, at, files }] }`: changes left on a branch by switching with "leave them here" (the current branch by default). A person's own stashes are never listed.
- `GET /push-check` answers `{ commits, findings, incomplete }`: what the commits a push would send hold. A finding is `{ kind: secret|large_file, path, commit, detail }`, never the secret itself.
- `GET /hunks?path=P&staged=false|true` answers `{ path, staged, patchable, reason, hunks, truncated, digest }`: the file's hunks with numbered lines. `digest` goes back with `stage_patch` so a file that changed since is refused.
- `GET /log` now carries `authorship` on a commit that has Ancile trailers: `{ author, run, model, proposed_by }`.

`POST /actions` gains these `op` values (all answer `{ ok, output }` and may add the fields shown):
`sync` (one step; `acknowledge` after the push check was seen), `force_push`, `merge { branch }` (a merge that stops on conflicts answers `conflicts: [paths]` and leaves the repository mid-merge), `merge_abort`, `undo_commit` (answers `undone: { sha, subject, message }`, the message to put back in the commit box), `stash_apply { sha }`, `stage_patch { path, selection: [{ hunk, lines? }], unstage?, digest? }`. `switch` takes `changes: bring|leave`, and `push` takes `acknowledge`. A push that would send findings answers 409 `repo.push_findings` until it is acknowledged.

## Branch tree, ghost commits and conflict resolution (RP1bc)

All under `/api/v1/repos/:id`. Reads change nothing. The panel's Continue is an `op` of `POST /repos/:id/actions` (the person acting).

- `GET /graph?skip=&limit=&tip=` answers one range of the history, children before parents: `{ commits: [{ sha, short, parents, subject, author, at, refs: [{ name, kind: branch|remote|tag|head, current? }], authorship? }], next, total, tip, head, detached }`. `limit` is at most 500 (default 200). `total` comes with the first range only. `tip` is a fingerprint of the branches, tags and HEAD: send it back with later ranges; if they moved, the answer is 409 `repo.graph_changed` and the tree starts again.
- `GET /commits/:sha` answers `{ sha, short, subject, body, author, at, parents, files: [{ path, status, from?, additions, deletions }], truncated, authorship? }`; a merge's files are against its first parent.
- `GET /ghosts` answers `{ items: [{ id, kind: checkpoint|work, at, title, run, engine, model, steps, files: [{ path, change: added|changed|deleted }], files_total }], head }`: work above HEAD that is not a commit yet. A `checkpoint` is an agent run's Undo checkpoints whose files are still uncommitted; `work` is every other uncommitted change.
- `GET /conflicts` answers `{ operation, mine, theirs, files: [{ path, kind, text, parts, by_hand }] }` for a merge, rebase, cherry-pick, revert or stash that stopped on conflicts. "Mine" is the side you are on; in a rebase it is the commit being replayed.
- `GET /conflicts/file?path=P` answers `{ path, digest, mine, theirs, eol, segments, parts }`: the file as `text` segments and `conflict` segments (`{ index, mine, theirs, base }`, lines without line endings). The `digest` goes back with the choices.

`POST /conflicts/suggest { path, digest? }` answers `{ available, reason, model, local, parts: [{ part, take: mine|theirs|both, reason }] }`: a model's advice, a choice and a one-line reason for each conflicting part, never any file text. It is the paired browser's alone (it sends file text to a model). For a repository linked to a private notebook (or whose privacy cannot be told) only a model on this computer is asked (`local: true`), and with none, `available` is false and `reason` says why. A part that looks like it holds a secret, or more text than a small call should carry, is not sent at all. A `digest` that no longer matches is 409 `repo.conflict_changed`.

`POST /actions` gains `merge_continue { resolutions }`: each resolution is `{ path, digest, parts: [{ part, take: mine|theirs|both|edit, text? }] }` (every part decided), or `{ path, whole: mine|theirs|folder }` (the only way for a binary file or one deleted on a side). Every conflicting file needs one. Nothing is written until all are checked; then the files are written, staged and the operation is finished (the merge commit, or `rebase|cherry-pick|revert --continue`). A rebase that stops again answers `conflicts: [paths]`.

## A run in its own folder (RP2a)

A run that would share a project folder with another live run, or that you start as parallel, works in its own git worktree on a branch `ancile/<short run id>-<slug>` (a copy, for a folder without git). Reads change nothing; the actions are the paired browser's alone.

- `GET /worktrees?run_id=&project=` answers `{ items: [card] }`, newest first. A card is `{ id, run_id, engine, model, mode: worktree|snapshot, status: running|finished|interrupted|merged|kept|discarded, branch, base_branch, base_sha, path, rel, project_dir, created_at, ended_at, setup: { state: none|done|failed|needs_approval|refused, command, exit_code, output_tail, reason }, notes, changes: { files, additions, deletions, commits, uncommitted, unmerged, overlap } | null, offers, not_sandbox }`. The first read after a run ends saves what it left as a commit on its branch, with `Ancile-Run`, `Ancile-Author`, `Ancile-Model` and `Ancile-Engine` trailers.
- `GET /worktrees/:id` answers one card.
- `GET /worktrees/:id/merge-preview` answers `{ id, into, state: clean|fast_forward|conflicts|up_to_date|unknown|unrelated, conflicts, overlap, commits, message }`: git's own preview, and the base check (files this run changed that changed again in your folder since it started).
- `POST /worktrees/:id/actions { op }` is one of `review` (answers `review: { files, more, commits }`), `merge { acknowledge_overlap? }` (answers `merge: { output, conflicts }`; a merge that stops on conflicts leaves them for the repository panel; 409 `worktree.overlap` until acknowledged), `keep`, `discard { confirm_unmerged? }` (409 `worktree.unmerged` while the branch has work that is in no other branch) and `setup` (runs the project's setup command after the gate decides it again on the real text). Every answer carries the new `card`.

`.ancile/worktree.json`, checked in with the project: `{ "copy": [files], "link": [folders], "setup": "command" }`. Paths stay inside the project; folders are linked (a junction on Windows), never copied; `node_modules`, `.venv` and `venv` are linked when git ignores them.

## The folders a notebook can reach (RP2b)

Reads are the key's too; every route that changes something (`/notebooks/:id/folders…` and `/reach…`) is the paired browser's alone. Paths are device-only.

- `GET /notebooks/:id/folders?thread_id=` answers `{ notebook_id, main: { path, label } | null, linked: [{ id, notebook_id, path, label, mode: read|write, origin, created_at }], offers: [ReachOffer], scratch }`. With a `thread_id` the thread's scratch folder (`<workspace>/scratch/<thread id>`) is made and its path given.
- `POST /notebooks/:id/folders/link` `{ path, mode?: read|write, origin?: manual }` links a folder the person chose. Refused with `reach.never_linked`, `reach.not_a_folder`, `reach.private_into_open` or `reach.already_reachable`. Linking again with `write` widens a read link; `DELETE /notebooks/:id/folders/:linkId` unlinks (204).
- `POST /notebooks/:id/folders/scan` offers what the notebook's own project files point at (a `file:`, `link:` or `portal:` dependency in package.json, `path =` in pyproject.toml and Cargo.toml, `-e ../x` in requirements, a compose file's build paths and bind mounts, a submodule whose address is a folder on this computer, a go.mod replace). Only folders the person already has are offered. Answers `{ offers }`.
- `POST /reach/suggest` `{ notebook_id, thread_id?, text?, dropped?, claude_code_cwd? }` works out offers from the person's own message (folders and repositories it names), the files they dropped and the folder Claude Code was opened in. Answers `{ offers, download }`; `download` is true when the message talks about a file just downloaded. A thread that has read outside text gets no offers.
- `POST /reach/offers/:id/answer` `{ answer: yes|no, mode? }` answers an offer. A yes links the folder (`mode: write` widens a read offer); two yes answers in a row for one pattern stop the asking, two no answers in a row stop the offering. Answers `{ offer, link }`.
- `POST /reach/blocked` `{ notebook_id, thread_id?, run_id?, path, write? }` answers `{ text, offer, known }`: the one-tap fix ("I can't reach payments-api yet. Link it?") for a path a tool could not reach. The same sentence is the title of `reach.not_linked`, which a file tool throws in place of `fs.path_escape` when the path is inside a folder the person already has.
- `POST /reach/downloads/find` `{ notebook_id, agreed, hint? }` lists the newest plain files in Downloads (name, size, time; never content), only when `agreed` is true: nothing is read before. `POST /reach/downloads/bring-in` `{ notebook_id, thread_id?, name }` copies one file into the project folder (`from-downloads/`) or, with no project folder, the thread's scratch folder; it never overwrites and answers `{ relative_path, folder }`.

Offers: `{ id, notebook_id, thread_id, path, label, mode, origin: drag|claude_code|message|code|download|blocked|manual, reason, how: card|linked_read|ask_write|linked_write, state: offered|linked|declined, created_at }`. `how` is what the tier did: Manual shows a card, Balanced links read only on its own and asks once for a write, Auto links with a snapshot taken before the first write in a run. A blocked reach is always a card.

## A run in its own folder, the edge cases (RP2c)

- `GET /worktrees?run_id=` now also answers `shared: [{ run_id, thread_id, other_run_id, engine, folder, message }]`: a resumed Claude Code session bound to a folder another live run is writing in, offered a copy. Empty when there is none.
- `POST /worktrees/continue-in-copy { run_id }` answers `{ card, seam }`. It writes a handoff pack from the old session (CC5), readies it for Claude Code (the need-to-know check and the private-thread refusal run here, before anything changes), stops the old run, makes a copy on a branch of its own, points the thread's folder at it, and arms the pack for the thread's next turn. The paired browser's own action. 409 `worktree.nothing_to_continue`, 409 `worktree.running` (the old run did not stop), 403 `handoff.stays_here`.
- A card also carries `merge_target { started_on, now_on }` (the folder is on another branch than the one the run started from), `merge_blocked` (a merge, rebase, cherry-pick or revert is half done in the folder), `seam` (a copy a session was continued in), `finishing_later` (a program still holds files in a discarded run's folder) and `proposal { config, text, reasons }` (a list for a project that has none).
- `POST /worktrees/:id/actions` gains `merge { into }` (the branch the run started from, or the one the folder is on; 409 `worktree.choose_target` when they differ and none was named) and `list { choice: use | later, config? }` (writes `.ancile/worktree.json`, never over one that exists, only the person's own yes; `later` stops proposing for the project).
- `GET /worktrees/:id/merge-preview?into=branch` previews the merge into either branch.
- Repository tools (`git_*`, `gh_*`) act on the run's own copy when the call is from a run that has one. To reach the main project folder instead there is one tool, `git_in_project_folder { tool, arguments, repo? }` (action `git.project_folder`), which runs one local git tool there (never a push or a GitHub tool). A run that has its own copy is asked through the gate every time, naming both folders and the tool (critical, never remembered); a run that works in the project folder itself is told to call the tool directly. It replaces a `folder: "project"` option that every repository tool carried.

## The prompt library, personas and transformations (W3)

A saved prompt (`SavedPrompt`, `packages/contracts/src/prompts.ts`) is text with `{{variables}}` for the composer's "/" menu, or a transformation: a prompt that runs on a source. Each is saved for the whole workspace (`notebook_id: null`) or for one notebook. `GET /api/v1/prompts` answers `{ prompts }`: with `?notebook=<id>` the workspace's own and that notebook's, without it only the workspace's own, with `?all=1` every one (the library page); `?kind=prompt|transformation` narrows it. `POST /api/v1/prompts` takes `{ name, body, kind?, notebook_id?, model?, apply_to_new_sources? }` and answers the saved prompt (201) with its `variables`, read from the body on every write (at most 12). A name is unique within its kind and place, without regard to case (409 `prompts.name_taken`). `model` and `apply_to_new_sources` belong to a transformation only (400 on a prompt), and a transformation's body takes no `{{variables}}`, because the source is put in by a fixed template (400 `prompts.transformation_variables`). `PATCH /api/v1/prompts/:id` takes any of `name`, `body`, `model`, `apply_to_new_sources`; `DELETE /api/v1/prompts/:id` answers `{ removed }` (the prompt, so the Cockpit can offer Undo). `POST /api/v1/prompts/:id/render` takes `{ values }` and answers `{ text, missing }`: each `{{name}}` is replaced in one pass (a value that holds `{{other}}` is kept as typed), and a name with no value, or a blank one, is listed in `missing` and left as it was.

A persona (`Persona`) is a short prompt (at most 1,000 characters, the length of a thread's persona line), a model and a tool preset (the same presets a notebook or thread can choose). `GET /api/v1/personas` answers `{ personas }` (same `?notebook=` and `?all=1` as prompts), each with `state`: `model` is `none`, `ok`, `gone` (no model of that id now) or `not_ready` (no key, or switched off), and `tool_preset` is `none`, `ok` or `missing`, read each time. With `?thread=<id>` a model that thread may not use (its notebook keeps to models on this computer) is `not_allowed` (404 for an unknown thread). `POST /api/v1/personas`, `PATCH /api/v1/personas/:id` and `DELETE /api/v1/personas/:id` work as for prompts. `POST /api/v1/threads/:id/persona` takes `{ persona_id }` (`null` takes the persona off) and sets the thread: its words become the thread's persona line (its instructions stay), its model the one the thread asks first, its preset the tools the thread is narrowed to. The answer, `{ thread_id, persona_id, model, tool_preset, applied, notices }`, says which parts were set. A part that cannot be set is never set and never hidden: a model that is gone, cannot answer, or is not allowed in this thread (a private notebook keeps to models on this computer) leaves the thread on the model it had, and a missing tool preset leaves its tools as they were (a thread that chose a preset which does not exist would allow no tool). Each such part is a `notices` entry with a `code` (`persona.model_gone`, `persona.model_not_ready`, `persona.model_not_allowed`, `persona.tool_preset_missing`; `persona.cleared` when a persona is taken off and its model and tools stay), a `title` and a `hint`. The answer also carries `previous`, the way back: the thread's persona line and persona as they were, and its model and tool preset only when the choice changed them. `POST /api/v1/threads/:id/persona/undo` takes that `previous` as its body and puts back only what the choice changed (a model you have chosen by hand since is not replaced by an older one); 400 for a body that is not a snapshot, 404 for a thread that is not there. Choosing grants nothing: a preset only narrows, and every tool call still goes through the permission gate. A persona saved for another notebook is 409 `persona.other_notebook`.

`POST /api/v1/transformations/:id/run` takes `{ source_id }` and runs one saved transformation on one source through the knowledge service (`POST /kn/v1/transformations/run`). The prompt travels as data into a fixed template; the model call goes through Core's internal model endpoint, so a private notebook's text only reaches models on this computer. The answer, `{ status, reason, insight_id, model_id, note }`, is `saved` or `skipped`: a result is kept only if it is non-empty after thinking text is removed and the model did not stop on a length limit (`reason`: `empty`, `length`, `refused`, `not_in_scope`, `exists`, `not_ready`). `GET /api/v1/transformations/results?source=<id>` lists the summaries a source holds. With "apply to new sources" on, every source added from now on is run through that transformation once it is ready (one after another, skipping a source that already has the summary); a run that fails is logged and never reaches the source. These routes change how agents are told to behave, or spend tokens, so they are the paired browser's alone: a script with the install key gets 403 `auth.browser_session_required`.

## A2UI in and out (XP7a)

`GET /api/v1/surfaces/:id/a2ui?catalog=basic` answers `{ messages }`: the surface lowered to A2UI 1.0's **basic catalogue** (`https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`), so any A2UI client can draw it: a choices surface is a Card of Text, a ChoicePicker (`variant: "mutuallyExclusive"` for one pick) and a Button whose `action.event` carries the pick; a form is the basic inputs (TextField, ChoicePicker, CheckBox, Slider, DateTimeInput) with its checks on the field and on the button; a comparison is Cards of Rows; an action card is Buttons whose action carries the card's action id. What the basic catalogue cannot say (a motion preview, a diagram) is written as its text form. An answer already given is in the messages (`updateDataModel`). Without `catalog`, or with `catalog=ours`, the answer is as before: our own catalogue. Any other value is 400 `surface.bad_catalog`. The Cockpit's "Copy as A2UI" (the surface's own menu) puts the `basic` messages on the clipboard.

`POST /api/v1/surfaces/a2ui/open` with `{ "thread_id": "thr_...", "name": "cards.a2ui.json", "text": "<the file's text>" }` (the paired browser's alone) reads a file of A2UI 1.0 messages (a JSON array, one message, `{ messages }`, or JSON Lines), checks it against the caps (1 MB, 1,000 messages, 1,000 components, 24 levels, 256 KB of data, 12 surfaces; the caps stop a runaway, not a real surface), and adds one surface for each `surfaceId` to the thread as an assistant message that holds an `ancile-surface` block. It answers `{ surfaces, ignored }`. A surface from outside has `source: "outside"`, `tainted: true`, an `origin` (`{ from: "file", name }`, `{ from: "mcp", server, tool }` or `{ from: "a2a", agent }`) and a `kind` of `a2ui` with `spec: { messages, text, mode, why }`; a surface written against Ancile's own catalogue is mapped onto its kind and checked like any other (read only, never waiting, and never an act-class action). A file that is not A2UI is 400 `surface.a2ui_unreadable`; an unknown thread is 404 `surface.a2ui_no_thread`.

`POST /api/v1/surfaces/:id/a2ui/action` with `{ "component_id", "name", "context" }` (the paired browser's alone) sends a button's action event from a surface that came from outside back to its source, and only as a tool call on that source: the tool named by the event's `name` on the MCP server the surface came from, through the permission gate on the real arguments (the event's resolved `context`, at most 8 KB; nothing else of the surface's data goes). It answers `{ outcome: "sent" | "ask" | "deny" | "nowhere", line }` with `line` one sentence for the person. A surface from a file, or from an agent, has no source to send to (`nowhere`, nothing sent); a name that is not a tool on that source is `nowhere`; a gate that asks is `ask` (an approval card from a surface is TODO(phase-5)); nothing runs inside NVX Ancile itself.

An MCP tool's result that carries A2UI (an embedded resource with the MIME type `application/json+a2ui`, or structured content or text that is A2UI 1.0 messages) is kept the same way and drawn in the tool's step in the thread in place of its raw JSON; the model is given `{ ok, a2ui: true, surface_id, block, text, what_to_do }`: the surface's text form (cut to 1,500 characters) and the block to put in its answer, never the JSON.

<!-- fragments:end -->
