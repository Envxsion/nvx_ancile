# Prompt caching: a request that starts the same way

Every provider caches a request by its exact start (Anthropic with markers; OpenAI, DeepSeek, Kimi, GLM and Gemini by themselves). Change anything near the top and every token after it is read again at full price. So NVX Ancile builds each request so that **turn N+1 starts with exactly the bytes of turn N**: tools, system prompt, then every earlier message as it was sent, with only new content added at the end.

Code: `services/core/src/conductor/epoch.ts` (epochs, tools block, context block), `conductor/pipeline.ts` (the turn), `gateway/convert.ts` (stored sent forms), `gateway/replay.ts` (reasoning, CA1), `gateway/cache.ts` (per-provider settings, CA5, and lifetimes, CA12), `threads/cache-state.ts` (CA12), `threads/compact.ts`, `conductor/overhead.ts` and `conductor/refit.ts` (HO1). Shapes: `packages/contracts/src/epochs.ts`, `cache.ts`. Tests: `test/conductor/epochs.test.ts`, `test/gateway/reasoning-replay.test.ts`, `test/gateway/cache-settings.test.ts`, `test/threads/cache-state.test.ts`, `test/threads/handover-levels.test.ts`, `test/conductor/handover-fit.test.ts`.

## Reasoning effort

A thread's reasoning effort (`low`, `medium`, `high`; `PATCH /threads/:id {effort}`, the chip beside the model chip, or `/effort`) rides on each request as a **request parameter in the provider's own words**, never as text in the prompt (`gateway/effort.ts`, the `reasoning.effort` section of each profile). It is **not** an epoch reason: changing it leaves the system prompt, tools and every earlier message byte for byte as they were, so the cached start of the conversation holds. Turning thinking itself on or off still starts an epoch (`thinking_toggled`).

| Provider | Sent as | Levels |
|---|---|---|
| Anthropic | `effort` option (`output_config.effort`) | low, medium, high |
| OpenAI (o-series, gpt-5) | `reasoning_effort` | low, medium, high |
| Google | `thinkingConfig.thinkingLevel` (Gemini 3 and later), `thinkingBudget` of 1,024 / 8,192 / 24,576 tokens (2.5) | low, medium, high |
| OpenRouter | `reasoning.effort` in the body | low, medium, high |
| xAI (`grok-*-mini`) | `reasoning_effort` | low, high |
| Ollama (gpt-oss) | `think` set to the level | low, medium, high |

Any other model takes none: the chip is not shown and a value sent anyway is dropped (other Ollama models only think or not; DeepSeek, Kimi, Qwen, GLM and the rest have no effort option in their profile yet). Higher effort can use more tokens, so the cost shown for a turn can change with it.

## Epochs

An **epoch** is the stretch of one thread branch where the start of the request does not change. It freezes:

- the system prompt (rules, the tools note, the pinned-memory snapshot, the thread's instructions, the model's display name);
- the tools block, as the exact text sent, and its SHA-256;
- the memory snapshot's commit, and which memory the model has been told about since.

It is stored in `core.prompt_epochs` (text columns, never jsonb, which would reorder keys). An answer records its epoch in `core.messages.epoch_id` and in `provenance.epoch`, so the epoch of a branch is found from the latest answer on its path. A fork inherits the epoch of the answers before it.

A new epoch starts only for one of these reasons (`EPOCH_REASONS`), logged as `prompt epoch started` with the reason:

| Reason | When |
|---|---|
| `new_thread` | The first turn of a thread, or of a branch with no earlier answer. |
| `compaction` | The compaction summary the path uses is not the one the epoch started with. |
| `model_family` | The model's family changed, it gained or lost the tools capability, or its family's switch below changed. |
| `tools_changed` | A tool the epoch declares has a new description or input schema (a log warning names its server). |
| `thinking_toggled` | `settings.thinking` changed (`PATCH /threads/:id` with `thinking`). |
| `memory_refresh` | The thread was idle longer than the provider's cache lifetime (the shortest `cache.ttl` in `gateway/profiles.ts`, five minutes when unpublished) and something frozen would read differently now: pinned memory, instructions, the model's name, the prompt template, or a tool that has appeared or gone. |

Nothing else starts one: not time passing, not the date, not memory written mid-thread, not an MCP server reconnecting or arriving.

## What varies goes at the end

Nothing that varies is in the system prompt. For the newest question, one delimited context block comes first in the same user message, then the question:

```
Context for the latest question only. NVX Ancile added it; the user did not write it, and it is not a question to answer:

Today's date: 2026-10-19 (UTC).

Memory update (commit abc1234). This replaces the matching notes in the memory block of the system prompt:
...
Memory that may bear on this question:
...
Instructions update. These replace the instructions in the system prompt:
...
<compaction summary, or the engine's recall note>

Task state of this thread, kept by NVX Ancile. (HO2b: only for a thread whose state says more than its title, at most about 1,500 tokens; files, notes and sources sit inside a fence that says they are data. In a private notebook, or a scope that keeps data here, only for a model on this computer. Test: `test/conductor/task-state-slot.test.ts` changes the state between two turns and requires every byte of the cached start to be the same.)

Instructions for this answer only:
... (Beam fuse, judges, review)

Tools connected since this conversation began. Call them through mcp_call with the name and arguments:
- late__ping: ... arguments (JSON Schema): ...

<this turn's sources and linked summaries>

---

The latest question, to answer now:

<the question>
```

Pinned memory is a snapshot frozen with the epoch. Memory written mid-thread is told once, as "Memory update (commit <short sha>)", and remembered as told; the next cold point folds it into a new snapshot. The compaction summary is told once, in the turn that started its epoch.

Sources marked **Always include** (S2) are frozen the same way: their text sits in the system prompt between the rules and the memory snapshot, built from titles, versions and text only, in the order they were marked, so the same sources make the same bytes. When the marked sources change inside an epoch, the end of the request carries one "Always included sources update" with the full current text and it is remembered as told; the next cold point folds it into a new snapshot. Looking at sources with `list_sources`, `search_sources` and `read_source` (S1) changes no declared tool: the three are always in the tools block, and a notebook set to Read up front answers them with "the sources are already given". What they return rides in the conversation like any tool result.

## The tools block

One sorted superset of the tools the notebook may use (never another notebook's: `ToolSpec.notebookId`), schemas serialised with sorted keys, `toolChoice` fixed at `auto`. Permissions decide what may **run**, never what is declared: a subagent, or a model without permission, sees the same list, and a call that is not allowed is refused with a reason at the moment it runs (`permissions/decide`, on the real arguments). A model without the tools capability is its own lane and is declared none.

- A server reconnecting with the same tools changes nothing.
- A tool from a server that connected mid-epoch is not declared. The block always declares one `mcp_call` tool (`name`, `arguments`), and the context block lists what it reaches. The call is checked, approved and run as the tool it names, with its real arguments; `mcp_call` reaches MCP tools only. At the next epoch the tool becomes native.
- A tool removed mid-epoch stays declared. A call to it is refused with "is not available now".
- **Tools on demand (MC4, TD1).** Above a cap (30 tools from connectors, or 24,000 bytes of their schemas, whichever comes first; both are the person's to change) the tools of MCP servers and plugins are left out of the block, and it declares `find_tools`, `load_tools` and the `mcp_call` bridge in their place. Built-in tools and pinned connectors stay declared. A one-line index of the connectors (the person's own line, or one made from the tools' names) is told once per epoch in the context block, and again when a line changes. A tool the thread loads joins the end of the tool list, in the order it was loaded, read back from the thread's own `load_tools` results, so the start of the request stays the same bytes. A loaded tool that is gone, or whose description or schema is not what was loaded, is refused with what to do. Claude Code threads use Claude Code's own tool search and never see these tools.

## Stored as sent

`core.messages.sent` holds each message exactly as it was sent, as text: a question with its context block (and so its source passages), an answer as the provider messages it expands to (the model's own tool arguments, results in call order, continuation text after them). It is written once and used as stored on every later turn, so a later caption, a rule change or a changed part never rewrites what a provider already saw. Messages without one (older ones, images, files, flow answers, other engines) are rebuilt from their parts, as before. Step durations and approval expiries live on the part, never in a tool result the model reads.

A steering note (CH7) is part of the answer it was added to: it is stored at the part where it was taken (`provenance.steered[].part`), sits between the work before and after it in every later round, and an answer that took notes stores its sent form with the notes in place, so the next turn sends the same bytes. Without a stored form it is rebuilt the same way from parts and provenance (`spliceNotes`).

Stored passages stay in the history, so a long grounded thread grows by its passages each turn. They are pruned only at an epoch. TODO(phase-0.2.0): CA9 prunes old passages at a new epoch.

## Small models and the per-family switch

Some small models follow instructions at the end of a request less well than at the top. The layout is behind a switch per model family, **on by default**. Setting `cache.end_context` to `{ "<family>": false } ` keeps the date, memory, notes and this answer's instructions in the system prompt for that family, as before. Tools are still one canonical block, and sent forms are still stored. The Flow lab's evals use it to compare. Turning it off or on starts a new epoch (`model_family`).

## Reasoning is kept and sent back by each provider's rule (CA1)

Reasoning is stored exactly as it arrived, as parts (`ReasoningPart.provider_meta` holds what a provider signed; `ToolCallPart.provider_meta` holds a thought signature) and inside the stored sent form. What goes back is decided per call from the provider's `reasoning` section in `gateway/profiles.ts` (`replayFor`):

| Provider | Sent back | Across a change of epoch | A cancelled stream |
|---|---|---|---|
| DeepSeek (with tools) | every earlier `reasoning_content`, on the message it came from | kept (DeepSeek wants all of it) | kept as far as it got |
| Kimi, MiniMax (always), GLM, Qwen (with tools) | `reasoning_content` as above | kept | kept as far as it got |
| Anthropic | each thinking block with its signature, unchanged, before its tool call | **not sent** from another epoch (its signature belongs to that epoch's thinking settings) | a block with no signature is dropped whole |
| Gemini | the thought signature on each function call; no reasoning text | kept | n/a (the signature rides on the call) |
| OpenRouter | `reasoning_details` on the assistant message, as received (streamed pieces are joined by index) | not sent from another epoch for a Claude model behind it | no details, nothing sent |
| OpenAI, xAI, Mistral, Groq, Ollama, Cohere, unknown, your own server | none | n/a | n/a |

A provider's own signatures never travel to another provider. An answer stored before reasoning was kept is rebuilt from its parts for a provider that wants reasoning: the same bytes every turn after that, but one miss at the switch. Plain text cannot be rejected for being short, and DeepSeek may refuse a missing block, so those providers keep what arrived; a signed block that was cut off would be rejected, so it is dropped whole.

Reasoning that is sent back counts in the context budget (`threads/compact.ts`, `partsText`); reasoning that is not sent does not.

## Per-provider cache settings (CA5)

Every request carries a `cache` scope: thread, branch, epoch, and a shard for calls that run side by side (Beam members, judges). The **cache key** is `nvx-` plus the first 32 hex characters of SHA-256 over those ids: the same for every turn of a branch in an epoch, different across branches, epochs and shards, never random. The branch is the first message after the nearest fork on the path (an edited question or a regenerated answer), or the first message of the thread.

| Provider | Setting |
|---|---|
| Anthropic | At most four `cache_control` markers (5 minute lifetime; the 1 hour option costs twice on writes and waits for CA11): after the rules, after the snapshot (the system prompt goes as two blocks, split by the epoch), and rolling on the last two messages, so each turn finds the last turn's marker inside the 20 block lookback. With no split, on the last tool and the system prompt instead. A marker whose prefix is under the model's minimum (512, 1024, 2048 or 4096 tokens by model line, 4096 when unknown) is left off. |
| OpenAI | `prompt_cache_key` is the key. |
| Mistral | `prompt_cache_key` is the key. |
| xAI | `x-grok-conv-id` is the key. Fireworks and Cloudflare get `x-session-affinity` from their profiles. |
| OpenRouter | `session_id` is the key; `transforms: []` (middle-out squeezing would rewrite the prompt); `cache_control` for Claude models (unconfirmed). Once a call has written or read the cache, the next go to the same upstream (`order`, `only`, `allow_fallbacks: false`) with the routing that warmed it, so the choice is not made again each call. The pin lapses after ten quiet minutes. If the pinned upstream is down (a transient or capacity error, or a 404, 502, 503 or 504 before any output) the call is asked again unpinned, logged as `pinned OpenRouter provider failed` and recorded in `provenance.cache_resets`. |
| Kimi | Nothing yet: its TTL option costs extra on writes (CA11). |

Markers and keys are functions of the request, so a retry (the Gateway asking the same model again after a short rate limit) sends the same bytes. Models go out under the id the catalogue holds; dated ids are the catalogue's business (MD4, MD5).

## Which models have this thread cached (CA12)

`GET /api/v1/threads/:id/cache-state`, for the model picker. Built from the per-call usage on each answer (`Usage.calls`: when it began, how long it took, what it read and wrote) and the provider's cache lifetime.

```
{
  items: [{
    model_id,        // concrete id
    provider,
    warm_until,      // ISO, or null when cold
    prefix_tokens,   // what the next call would read from cache if warm
    cold_cost_usd,   // prefix_tokens at the fresh input rate now (off-peak applies); null on a plan
    reported,        // false: the provider reports no cache figures, so this is a guess from its last call
    plan?, local?,   // plan: no per-token cost. local: cost 0, only time
    ttl_assumed?     // the lifetime is a lower bound, not a published figure
  }],
  thread_tokens,     // the newest call's prompt plus its answer
  candidate?: { model_id, warm, prefix_tokens, cold_cost_usd, plan?, local? }   // with ?candidate=<model id>; an alias is resolved
}
```

A model is warm while its last cache-touching call plus its lifetime is still ahead. A provider that reports figures and read or wrote nothing is cold. Lifetimes are the shortest in the profile: Anthropic 5 minutes (what is asked for), OpenAI 5 minutes (in-memory is 5 to 10 of quiet), Kimi and Qwen 5 minutes, Gemini 1 hour (unconfirmed), Groq 2 hours, Together 1 hour (unconfirmed), DeepSeek 1 hour (assumed; its docs say "a few hours to a few days"), and 5 minutes, assumed, for any provider that lists none. Epoch cold points (`cacheTtlMs`) keep their own, longer, figure for OpenAI. An unknown candidate is a 404. Answers stored before per-call usage have no calls and are left out.

## The cache ledger (CA7)

Every model call the gateway finishes, chat answers included, leaves one row in `core.cache_ledger` (migration 0059, `usage/cache-ledger.ts`): hit, write and miss tokens, input and output tokens, the cost, the **cost if cold** (the same call priced with nothing read from or written to cache, by the one price lookup, `priceOf`, at the call's time), where the price came from (`provider` when the provider billed it, as OpenRouter does, else `list`), the thread, notebook, epoch and run it belongs to (run and thread are null for a call outside them, which is normal), and an empty `saved` field for the savers (SV1: input folding, output style, memory). One-hour cache writes have their own column (CA13; none are asked for until CA11) and the price list's version is null until the catalogue carries one. Claude Code turns are left out: it builds its own prompt, so Ancile's prefix says nothing about its cache.

A provider that reports no cache figures (Ollama, some OpenAI-compatible servers) is outcome `not_reported`, with null hit, write and miss counts, never zeros, and Usage leaves it out of the hit rate and says so. Otherwise the outcome is `hit` (read at least half of what the line's last call had sent, or anything on a first call), `partial` (read something, less than that) or `miss` (read nothing).

**Why a call missed is worked out, not guessed.** A call belongs to a **line**: its thread, branch, shard and purpose; a call outside a thread (a title, a fact-check step) is on the line of its purpose, notebook and rules, so two different tasks are two prefixes, not one that changed. Calls on one line are recorded one after another, and each is compared with the previous row on the line, from memory or the database (so a restart is not mistaken for cold). The row keeps a fingerprint: SHA-256 (16 hex characters) of the tools, the system prompt's rules and its snapshot, and each message as converted for that model (so a field only Ancile sees, such as a step's duration, changes nothing). For a partial or a miss, the first of these the evidence shows is the reason:

| Reason | Evidence |
|---|---|
| `cold` | No earlier row on the line. |
| `below_minimum` | The prompt is shorter than the provider's published minimum (`cache.minTokens`; Anthropic by model). |
| `expired` | The time from the last call's end to this call's start is longer than the provider's cache lifetime (`warmWindow`). A normal miss after idle, not a fault. |
| `fallback` | A model further down the chain answered, and it is not the model the line last used. |
| `model_switched` | The line's last call went to another model. |
| `upstream_changed` | OpenRouter served the same model from another upstream, or the pinned upstream was down and the call left its pin. |
| `tools_changed` | The tools hash differs. |
| `system_changed` | The rules hash differs. |
| `snapshot_changed` | The snapshot hash differs (the system prompt went as two blocks). |
| `window_moved` | The last call's messages from some point on are this call's start (older turns dropped or summarised; at least one message shared). |
| `history_rewritten` | The last call's messages are not this call's start in any other way. |
| `concurrent` | Another call on the line had started and not finished when this one started. |
| `unexplained` | None of these. Never forced into a named reason. |

A new epoch is compared with the last call of the old one (the evidence names the earlier epoch), so a planned epoch change (CA9's compaction) shows as what changed, not as cold. The words for each reason are `CACHE_REASON_WORDS` in contracts, used by Usage; telemetry, CA6's prefix breaks and SV1 use the same closed list.

Rows are kept 90 days. The daily **cleanup** automation prunes them with the logs and spans; the ledger has no timer of its own and writes nothing at rest.

`GET /api/v1/usage/cache?range=day|week|month&tz=<zone>` (default `week`) answers a `CacheReport`: totals, the busiest notebooks and models (eight each) with hit rate and saving, and the five miss reasons that covered the most calls. Settings → Models → Spend and limits shows it as **Prompt cache**. TODO(phase-6): Pro seam.

## The prefix guard (CA6a)

The ledger says why a call missed after the fact. The guard says, before the request goes out, whether its start is still the bytes the last request on that conversation sent. It is how we know a feature that adds to a request (the context compiler, a handoff pack, a persona, the code tools' offer) did not break caching.

Code: `services/core/src/cache/prefix/` (`chain.ts`, `guard.ts`), called once per attempt from `gateway/gateway.ts` (`prefixGuard`), wired by `wiring/ca6a.ts`. Topic: `cache.prefix_break` (`packages/contracts/src/cache-topics.ts`). Tests: `test/cache/prefix/` (`guard`, `ledger.pg`, `wiring`, `features`, `golden`).

- **What is hashed.** The request's stable layers in the order a provider reads them: the tools, the rules, the frozen snapshot (pinned memory and the thread's instructions; empty when the system prompt goes whole), then each message as converted for the model. These are the ledger's own fingerprint hashes (`fingerprintOf`), folded into a chain: link n covers chunk n and every link above it. One chain is kept per ledger line (thread, branch, shard, purpose), in memory, at most 2,000 lines, oldest forgotten first. Only hashes are kept, never text.
- **What is checked.** Chat answers on a thread's line. A title, a fact-check, a compaction or a call outside a thread is its own task with its own messages, and a flow has a start of its own (TODO(phase-5)). A request that is only a shorter start of the last one is not a break.
- **What a break says.** `layer` (`tools`, `system`, `memory`, `history`), `reason` from the ledger's closed list (`tools_changed`, `system_changed`, `snapshot_changed`, `window_moved` when older turns were dropped from the start, `history_rewritten`), `index` (the message's place in the history; 0 for the other layers), `compared` (how many chunks of the last request were compared) and `expected`: true when a new epoch started or another model answered since the last request, so the loss was planned and something else (the epoch's reason, the model seam) says why. Never a word of the request.
- **Where it goes.** The bus topic `cache.prefix_break` (scope: the thread and its notebook; session subscribers only); the call's cache ledger row (`evidence.prefix_break`, whatever the provider's figures said); a warning in the log when it was not expected; and the cache report: `GET /usage/cache` `totals.prefix_breaks` counts the breaks nothing explained, and Settings, Models, Spend and limits, Prompt cache shows a "Start changed" figure only when that count is above zero.
- **It never gets in the way.** The check runs before the stream opens, changes nothing in the request, and cannot throw: a request that cannot be hashed or a listener that fails leaves the send as it was. After a restart the first request on a thread is compared with nothing; the ledger's reasons still cover it.
- **The order it holds to.** Tools (sorted by name, then any the thread loaded), the rules, the frozen snapshot, every earlier message exactly as it was sent, then the newest question with everything that varies in front of it in one context block: the date, a memory update, the notes ranked for this question, an instructions update, the task state, instructions for this answer, the tool index, connectors reached through the bridge, and this turn's passages. A feature that needs a new kind of volatile text puts it in that block; a feature that needs new stable text puts it in the epoch's frozen text, so it changes only when a new epoch starts.
- **Golden bytes.** `test/cache/prefix/golden/` holds the request a model is sent for the everyday chat, a deep turn, a tool turn and a turn with a persona, and the tools block, rendered by `test/cache/prefix/wire.ts`. A change to any of them fails `golden.test.ts` with the file to read. To accept one on purpose: `ANCILE_GOLDEN=update pnpm --filter @nvx/core exec vitest run test/cache/prefix/golden.test.ts`, then read the diff. Ids, git commits and the nonce on an `<untrusted>` block are replaced by a fixed token (they differ every run and are stored with the message, so the next turn repeats them).
- **Known gap.** A question with an image or a file has no stored sent form (`conductor/pipeline.ts` stores one only for text), so it is rebuilt from its parts on the next turn without the context block that rode on it. The guard reports that turn as `history_rewritten`, not expected. Fixing it means storing a sent form for such questions, which changes what is sent; it is not done here.

## Changing model: what the new model reads (HO1)

A thread is not rewritten when the model changes; what changes is what the next model is shown of it. The original messages are never touched.

- **A summary is kept at three sizes.** A compaction saves the same cut as a `page` (about 1,500 tokens, written by the utility model), a `paragraph` (about 400) and a `line` (about 80), in `core.summaries` (`level`, and `for_window`, the window class of the model it was made for; migration 0044). The two smaller ones are cut from the page by a fixed rule (`shrinkSummary`: the first line of every section, then the rest in order), so they cost no model call and read the same every time. TODO(phase-5): model-written paragraph and line.
- **Each model reads the finest size its window holds.** `chooseCompaction` (`threads/compact.ts`): every turn while they stay under the warning line (80% of the window); else the finest summary of any cut that fits under the compaction line (95%); else every turn if they still fit; else the smallest summary there is, and a compaction is made for that window. A summary made for a smaller window does not shrink what a bigger one reads, and going back to the smaller model reads it again.
- **Windows are compared by class** (8k, 16k, 32k, 64k, 128k, 200k, 400k, 1M, 2M: the largest class a window reaches), so a 131k and a 128k model choose alike and the request stays the same turn to turn. A summary counts as made for "a window like this one" when its class is the same or larger, or was not recorded; then the summary applies even while every turn would fit (a Compact now you asked for is honoured). With "Watch the context window" off, nothing is chosen for a model: the newest summary applies, as before.
- **The budget counts the real request.** `conductor/overhead.ts` counts the system prompt (rules, tools note, the thread's instructions), the tools block (the canonical JSON the epoch declares) and the memory pack, in the turn and in `GET /threads/:id/context-budget`. The old flat 600 tokens for all three was about 1,000 in the offline test lineup (system 531, tools 473) and is far more with many tools connected.
- **Before a switch.** `GET /threads/:id/context-budget?model=<id>` carries `fit`: `needs_summary`, `tokens_now`, `tokens_after` (null when no summary can make it fit), `level` (`full`, `page`, `paragraph`, `line`) and `summary_ready`. The Cockpit asks it when you pick a model and, when it says `needs_summary`, waits for Switch and summarise (`POST /threads/:id/compact {model}` makes the summary for that window, then the switch) or Pick another. If the request fails, the switch goes ahead.
- **A fallback with a smaller window.** The turn is built for the first model of the chain. Before each model is asked (`Gateway.stream` `opts.fit`), a request that is over that model's window is rebuilt for it (`conductor/refit.ts`): the epoch's system text and tools stay as they are, the summary note and the turns it replaces are swapped for the size that window reads (a new compaction if none fits), and a stored sent form carrying the old note is rebuilt from parts so the note is told once. The answer records it as `provenance.refit`. If even the smallest summary cannot fit, the model is skipped: a `fallback` event with reason `context_overflow` and "<Model>'s 32k window cannot hold this thread, so it was skipped."; the last model in the chain failing that way ends the turn as before. A different model has a different cache anyway, so nothing cached is lost. Not done for a mixed thread's engine-fitted history, or while the watch is off.
- **Tool results cut for a model without tools** keep their start and end and say `[cut: N characters left out]` (`gateway/convert.ts`, `cutMiddle`).
- **Citations in earlier turns.** `[n]` numbers restart each turn, so an answer stored from now on has each marker written as the source it named (`[Pump manual, p. 12]`), in its stored sent form, in a history rebuilt from parts and in the text a summary is made from. `citation_ref` parts keep the page. Sent forms stored before this are not rewritten (that would break the cached start of every old thread).
- **Claude Code as a model** gets the same: its window is the lineup's, at most 200k, less 20k for its own setup (docs/engines.md).

## Not covered

Claude Code engine turns (Mode A and B) keep their own session and note (docs/claude-code.md). A mixed thread's fitted history (docs/engines.md) changes from turn to turn by design, so its start is not stable. A custom `prompts/system/base.md` that writes `{{now}}` outside a `{{#now}}` section gets no date in its system prompt; the date is in the context block.
