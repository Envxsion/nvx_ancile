# Events

Ancile streams with server-sent events (SSE) on two channels:

| Stream | URL | What | Persisted |
|---|---|---|---|
| Run stream | `GET /api/v1/runs/:id/stream` | Everything one run does: steps, tokens, tool calls, approvals, fallbacks | Yes, in `run_events` for 7 days after the run ends |
| Window stream | `GET /api/v1/events` | One per window: everything live that is not one run (the bus, below) | Durable topics for a short while, to resume |

Every run event has a monotonic `seq` (also sent as the SSE `id`) and an ISO `at`. Reconnect with `Last-Event-ID: <seq>` and the stream replays everything after it. That's why closing the tab mid-answer loses nothing. The schemas are in `packages/contracts/src/events.ts`.

## The bus and the window stream

Everything that says "something changed" in Core, Knowledge or the Controller is a message on one bus (`packages/contracts/src/bus.ts`, `services/core/src/events/bus.ts`). A message is an **envelope** (`id` ULID, `seq`, `at`, `kind`, `topic`, `v`, `trace_id`, `cause`, `correlation`, `principal`, `scope`, `privacy`, `trust`, `key`, `payload`) and says that something changed: its payload holds ids, numbers, enums and short labels, never content, and never more than 8 KB. A message is one of four kinds (`event`, `signal`, `command`, `query`); this release declares events.

- **Topics are declared once.** Each [Global event](#global-events) kind below is a topic of the same name (`run.state.changed` is a topic as well, see below). A topic declares its payload schema per version with an upcaster from the older ones (`{ type, seq, at }` is version 0), how bursts merge (`latest` by key, `count` by key, or none), which payload fields hold words a person wrote (`content`), whether it is `durable` or `ephemeral`, who may publish and who may subscribe. Publishing or subscribing to anything undeclared fails (`bus.topic_undeclared`), as does a payload that does not match (`bus.payload_invalid`) or is over 8 KB (`bus.too_large`).
- **The bus stamps privacy.** From the message's scope (a notebook, or a thread's notebook) the bus works out `private` or `standard`; a sender cannot lower it. A subscriber declares its reach: a private scope is never given to one that may send data off the machine, and a message for a standard scope reaches it without the fields the topic declares as `content`, unless the person granted them.
- **A slow subscriber only slows itself.** Each subscriber has one bounded queue that merges by the topic's rule, drops the oldest and counts it when full, and drains on its own turn. Publishing never waits on a subscriber and keeps no timer at rest.
- **Order** is guaranteed per key, never globally. `seq` is per Core process; every process also has a **boot id**.

`GET /api/v1/events` is the window stream, behind the browser session as before:

| Query | Means |
|---|---|
| `topics=a,b,trash.*` | The topics (or `prefix.*` patterns) the window wants. None: every topic a window may read. An undeclared one is a 400. |
| `after=N&boot=ID` | Continue after seq `N` of the Core process `ID`. Without `boot` (or with `Last-Event-ID`, which a script may send) a first connection starts from now. |
| `hidden=1` | Start in hidden mode. |

The stream opens with a **hello** frame `{ control: "hello", seq, boot, stream_id, topics, restart, gap, hidden, heartbeat_ms }`. `seq` is where the stream continues from. `restart` means the window knew another boot id (Core restarted), `gap` that Core no longer holds everything after `N`; either way the Cockpit asks again for everything on screen. Bus messages follow, each with its `seq` as the SSE `id`. If a window's queue overflowed it gets `{ control: "lagged", seq, dropped }` and asks again too.

- **Merging.** A burst for one key reaches the window as one message: the first arrival starts a ~16 ms timer, whatever arrives before it fires is merged by the topic's rule (a `count` topic says how many in `merged`), and the timer ends. Nothing ticks at rest.
- **`POST /api/v1/events/topics`** `{ stream_id, topics }` changes the topics in flight (a screen opens or closes); the Health page, for example, asks for `health.probed` only while it is open. **`POST /api/v1/events/visibility`** `{ stream_id, hidden }` tells Core the window is hidden: it then gets the latest message per key about once a second and nothing ephemeral, and when it is shown again, the latest state at once and not a backlog. An unknown stream id is `bus.stream_gone`, and so is a stream opened by another session: a stream belongs to the person and the credential (paired browser or install key) that opened it.
- **Heartbeat.** A comment line every 60 s when the window is on this computer with nothing between (loopback, no proxy headers), every 15 s otherwise. It exists for proxies.
- **Resume.** Core keeps the last 500 durable messages. Ephemeral ones (progress ticks, the activity count, health probes) are delivered live and not replayed, so a Cockpit topic that is ephemeral names the queries to ask again for when it reconnects.
- **Across processes** (IB1b): see [The outbox between services](#outbox). Knowledge no longer sends anything on `NOTIFY ancile_events`; the Controller still does, in today's flat shape, which Core reads through the topic's upcaster. A topic only Core publishes is delivered in-process.

The Cockpit keeps a typed table (`apps/cockpit/src/lib/events.ts`): for each topic, the queries its message makes stale and anything else it does. A topic added to the registry does not compile there until it has a line, and no screen polls for what a topic covers.

### The outbox between services {#outbox}

Core and Knowledge tell each other things through a **transactional outbox**, so a crash between "changed" and "told everyone" cannot happen (IB1 section 6.2). The Controller stays on its own contract.

- **Tables.** `core.bus_outbox` (migration 0070) and `knowledge.bus_outbox` (Alembic 0011), each written by its own service in the transaction of the change it describes. A row has `seq`, `txid` (the writing transaction), `id` (a ULID), `topic`, `v`, `key`, `scope`, `privacy`, `principal`, `trust`, `payload` and `at`. A topic that keeps only the latest per key (`merge: latest`) has one row per key (a partial unique index), so a burst is one row. Each service also has `bus_inbox` (consumer and message id, unique), `bus_parked`, `bus_counters`; Core has `bus_cursors`, Knowledge `bus_cursor`.
- **The relay.** Core is the only broker. `OutboxRelay` (`services/core/src/outbox/relay.ts`) reads both outboxes in `(txid, seq)` order and only below the oldest open transaction (so a writer that commits late is never stepped over), hands each row to the in-process bus (`bus.relay`, which checks it against its topic again and stamps privacy from the scope), and saves its cursor after each batch. `NOTIFY ancile_bus_core` and `NOTIFY ancile_bus_knowledge` carry no payload: they are doorbells. The relay sleeps on them, and a reconnect of its listener reads from the cursor, so a doorbell missed while disconnected is made up. The only timer is a short look-again while a row waits on an open transaction, or after a database error.
- **Knowledge subscribes through Core.** `GET /internal/v1/bus/stream?consumer=knowledge&after=<cursor>&topics=…` (service token) is an SSE stream of Core's outbox from a cursor (`txid.seq`, also the SSE `id`). The first frame is `hello` `{ gap, floor }`: `gap` means the outbox let go of rows the consumer had not seen (Core then sends the embedding config again over HTTP). Knowledge never reads Core's schema; Core only reads Knowledge's.
- **Applied once.** A durable consumer writes an inbox row (unique on consumer and message id) in the same transaction as its effect (`applyOnce` in Core, `bus.apply_once` in Knowledge). A replay finds the row and does nothing.
- **Poison messages.** A consumer tries a message three times with backoff (250 ms, 1 s), then parks it (`bus_parked`) and moves on. The "Message bus" entry in Health says how many are set aside; `POST /api/v1/system/bus/parked/:service/:id/retry|dismiss` answers them (browser session only).
- **Privacy.** The row keeps the stamp it was written with; the relay takes the stricter of that and what the scope says now. A private message never reaches a may-leave subscriber. A Knowledge row lists the notebooks of its source (`scope.notebooks`), and is private if any one is, or if the list was cut short.
- **Housekeeping.** Rows the relay has passed are removed after their topic's `retention_days`; Knowledge removes its own after the same. The cap is 50,000 rows: over it a new message is dropped and counted (the change still commits) and Health says the outbox is full.
- **Moved onto it.** From Knowledge: `source.progress`, `source.version.replaced`, `embed.progress`, `embed.reindex.started` (all four, through `pipeline.publish`). From Core: `embed.config.changed` (a change of meaning-search model, written in the same transaction as the choice).
- **Still to move** (each is a fact that crosses by HTTP or a timer today), marked `TODO(phase-5): IB1b` in the code: Core's start-up push of the embedding config and its 30-second retry timer (`knowledge/embedding.ts`), `notebook.deleted` to Knowledge (`notebooks/delete.ts`), and Core's stale-check command to Knowledge (`automations/jobs.ts`).

## Run events

| type | Payload | UI |
|---|---|---|
| `run.status` | `status` (queued, running, waiting_approval, waiting_compute, succeeded, failed, cancelled), `detail?` | Mark state, status bar |
| `step.started` / `step.finished` | `step`, `kind`, `label` / `ok`, `ms`, `summary?` | Progress line under the message ("Searching 3 sources…") |
| `memory.injected` | `files[{path, commit, entries, tokens}]`, `truncated` | Why panel |
| `retrieval.done` | `chunks`, `sources`, `ms` | Progress line, then the Why panel |
| `text.delta` | `message_id`, `delta` | Streamed text |
| `reasoning.delta` | `message_id`, `delta` | Collapsible "thinking" |
| `citation` | `message_id`, `part` (citation_ref) | Inline `[n]` markers |
| `tool.call` | `call_id`, `tool`, `args_preview`, `tier`, `title?` (what the step is doing in words, from `stepTitle` in contracts `steps.ts`, the same for every engine) | Tool step: the title, the raw command under it, a live timer |
| `tool.call.started` | `call_id`, `tool` | Sent when a model begins writing a call to a tool that draws something (today `surface_emit`), before its arguments are complete: the wireframe starts at once. Only from providers that stream a call's arguments; the `tool.call` with the same `call_id` follows and takes over |
| `tool.call.args` | `call_id`, `partial` | The first characters of that call's arguments so far (secrets masked, about five a second at most, none after 1,200 characters); the skeleton switches as soon as `"kind"` appears. Each replaces the one before |
| `tool.result` | `call_id`, `ok`, `preview` | Tool card result |
| `approval.required` | `approval_id`, `tool`, `action`, `resource`, `tier`, `suggestions[]` | Approval dialog; the mark closes |
| `approval.resolved` | `approval_id`, `decision` (`approved`, `denied`, `expired`, or `cancelled` when withdrawn because its turn ended or the model changed) | Dialog closes; the run resumes |
| `fallback` | `from_model`, `to_model`, `reason`, `detail` | Muted footer note: "answered by X · Y was unavailable" |
| `compute.waiting` | `node_id`, `eta_s`, `can_use_cloud` | "Waking your GPU node · about 80 s", with **Use a cloud model instead** |
| `usage` | `message_id`, `usage` | Footer tokens and cost |
| `activity` | `phase` (`hooks`, `compacting`, or `null` when it ended), `detail?` | The live footer's phase ("Running PostToolUse hooks") |
| `context.shared` | `message_id`, `engine`, `notice`, `turns`, `tokens`, `seeded_from_summary` | One line above the answer: some of the thread went to Claude Code (docs/engines.md) |
| `warning` | `code`, `message` | Inline notice |
| `error` | `code`, `title`, `hint`, `attempts[]`, `options[]?` (`model.pinned_unavailable`: models to try instead, `{model_id, name, price?}`) | Error block with **Copy debug info** |
| `done` | `message_id` | Stream ends |

## Global events

Each is a bus topic of the same name; on the window stream the fields below are the message's `payload`.

| type | Payload | UI |
|---|---|---|
| `notification` | `id`, `level`, `title`, `body?`, `action?` | Toast, plus the notification centre |
| `run.updated` | `run_id`, `status`, `thread_id` | Rail badges ("still answering") |
| `approval.requested` / `approval.resolved` | `approval_id`, … | Status bar counter |
| `source.progress` | `source_id`, `status`, `stage`, `done?`, `total?`, `message` | Source list progress: "Embedding 1,204 chunks · 38%" |
| `source.version.replaced` | `source_id`, `from_version`, `to_version`, `added_words?`, `removed_words?` | A replaced source's new version is ready ("Pump manual is now version 4"); Pro writes its "what changed" note from it |
| `embed.progress` | `status`, `target_model_key`, `done`, `total`, `percent`, `reason?` | Settings → Sources: re-embedding or filling in vectors, live |
| `embed.reindex.started` | `target_model_key`, `total` | A new embedding model started filling |
| `memory.proposal` | `proposal_id`, `target_path`, `auto_applied` | Toast with Undo, or the inbox count |
| `memory.entry.edited` | `op` (`edit`, `move`, `delete`), `path`, `to_path?`, `key`, `commit_sha` | A person changed one memory entry by hand: other windows refresh Memory |
| `node.operation` | `operation_id`, `node_id`, `action`, `status`, `detail` | The confirmation chain |
| `health.changed` | `service`, `status`, `detail?` | Status bar health dot, Health page |
| `notebook.deleted` | `notebook_id` | Recently deleted: a notebook went there (refetch the list, the rail and the notebooks) |
| `trash.restored` | `kind`, `id` | Something came back from Recently deleted (never a title) |
| `trash.purged` | `kind`, `count` | The daily pass or Delete now removed something for good |
| `history.entry.added` | `kind`, `object_id`, `version_id` | A version was added to an object's history (ids only, never content) |
| `history.purged` | `count`, `bytes` | A tidy-up removed history for good |
| `models.changed` | `what` (`watch` or `line`), `unseen` | Settings → Models badge: the daily model check found something, or a line's latest model moved |
| `mcp.server_changed` | `server_id`, `name`, `status` (connecting, connected, error, disabled, removed), `tools`, `detail?` | Settings → Extensions and automations server list; also sent when a server's tools change |
| `suggestion` | `kind` (branch, compact, model, duplicate_source, stale_source), `ref`, `message` | A quiet chip in context |
| `repo.changed` | `repo_id`, `branch`, `previous_branch?`, `ahead`, `behind`, `changed` | Status bar branch, Repo panel; a branch switch also sends a notification |
| `claude_code.changed` | `what` (install, auth, sessions, thread, limits, mcp), `thread_id?`, `detail?`, `progress?` | Settings → Claude Code, the session list and Settings → Usage. `limits`: Claude Code's plan limits moved (`GET /claude-code/plan-limits`). `mcp`: the list of Claude Code's own MCP servers moved (`GET /claude-code/mcp-servers`). `sessions` with `detail` `importing:<done>/<total>` and `progress` `{ done, total, project, paused }` while Auto-import runs (`paused` while you type), then `imported:<n>` with `progress: null` once at the end of every pass; no detail means the list changed. `thread` names a thread that was brought in or synced. `install` carries the install state, `sdk` or `verification` in `detail` |
| `activity.changed` | `running` | The status bar's count and the Activity panel (docs/activity.md): sent when the number of things running moves |
| `run.state.changed` | `run`, `seq` (the last event in the run's own log) | Nothing yet: the agent board and the run record read the log from `seq`. Not a flat event (its `seq` is the run's) |
| `task.state.changed` | `thread`, `run`, `rev` (the revision of that run's cached state) | The side panel's Task tab and the Merge dialog ask `GET /threads/:id/task-state` again; a second window learns its edit is out of date. Durable, latest per thread, session only, no content. Not a flat event (HO2b) |
| `automation.changed` | `automation_id` (null: the list), `what` (`run`, `config`) | Settings → Extensions and automations and the traces list ask again; sent when an automation starts, finishes or is edited |
| `compute.changed` | `what` (`status`, `nodes`, `costs`, `rules`) | Settings → Models and the model line "Waking your GPU node" ask again; sent when the Controller connects or drops and a node changes |
| `guard.changed` | `resource` (`memory`, `disk`, `strays`, `waiting`), `level`, `count` | The status bar's guard segment and the Compute screen's "This computer" ask again; sent when a memory or disk level moves, the strays list changes, or work starts waiting or goes on. Ids, enums and counts only |
| `fleet.session.changed` | `thread`, `open` (true: an engine session, Claude Code or an ACP engine, is open and waiting for the next message; false: it closed) | The agents board's Idle column asks again; sent when a turn ends and the session stays open, and when a session closes. A turn starting is `run.ledger.changed`. Durable, latest per thread, no content: no title, notebook or engine name (AB1b) |
| `thread.mail.sent` | `mail_id`, `from_thread`, `to_thread` | The mail rows, the sent notes and the sidebar's count ask again; the waker reads it once (the bus's applyOnce, keyed by the mail id) to start a turn in a thread that allows it, in Auto. Written to the outbox in the same transaction as the message (`core.thread_mail`). Durable, no merging, session only, trust `tool`, ids only: never the text, which is read from `GET /threads/:id/mail` (AM1) |
| `thread.mail.changed` | `mail_id`, `from_thread` (null once that thread is gone), `to_thread`, `state` (`waiting`, `delivered`, `returned`) | A message was read at a turn boundary, or came back because its thread was deleted. The same screens ask again. Durable, latest per message, session only, ids and an enum only (AM1) |
| `desktop.changed` | `what` (`state`, `offer`, `channel`) | The desktop app's window state, update offer (with its progress) or channel moved |
| `license.changed` | `what` (`activated`, `deactivated`, `updated`) | Settings → This computer and the Pro seam in other windows |
| `notebook.changed` | `notebook_id`, `what` (`privacy`, `scope`, `settings`, `merged`) | The notebook list and its scope; the bus forgets what it knew about the notebook's privacy |
| `health.probed` | `service`, `status`, `latency_ms` | The Health page's latency lines. Ephemeral, and only a window showing that page asks for it |
| `cache.prefix_break` | `thread`, `notebook`, `line`, `model`, `layer` (`tools`, `system`, `memory`, `history`), `reason` (one of the cache ledger's closed list), `index`, `expected`, `compared` | Nothing on screen yet. Sent before a chat request goes out when its start is not the bytes the last request on that thread sent (docs/prompt-caching.md, The prefix guard). `expected` is true when a new epoch started or another model answered. Ids, enums and counts only, never a word of the request |

## Client example

```ts
import { RunEvent } from '@nvx/contracts';

const es = new EventSource(`/api/v1/runs/${runId}/stream`, { withCredentials: true });
es.onmessage = (e) => {
  const ev = RunEvent.parse(JSON.parse(e.data));
  if (ev.type === 'text.delta') append(ev.delta);
  if (ev.type === 'done') es.close();
};
// EventSource sends Last-Event-ID on reconnect by itself.
```

## Track G additions

- `approval.batched` (run event) may carry `out_of_plan: true` and `plan_id`: an approved Auto plan is in force and this call fits none of its steps. The Cockpit shows "1 step outside your plan" with Approve once, Add to plan and Decline.
- `mcp.tools_changed` (global): an MCP server's tool list changed since it was approved (`state: "changed"`), or the new list was approved (`state: "approved"`). `key` is `<origin>:<server>`, `origin` is `host` or `claude_code`; `added`, `removed` and `changed` are counts. The diff itself is on `GET /mcp/approvals`. A `notification` (warn, category `health`, "Review the change") goes with each new change.
- `auto.reviewer` (global): Auto mode's reviewer went `offline` (rules only, asking more often) or came back `online`. Once per change, never per call. `reason` is `no_key`, `key_rejected`, `network` or `model_not_pulled`; `outage_id` is new for each outage; `local_only` says only local reviewers were allowed.
