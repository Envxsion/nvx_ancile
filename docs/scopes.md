# Scopes

A scope says what a notebook, or one thread in it, may use: which engines and models answer, whether anything leaves this machine, which sources, memory, tools, MCP servers and folders are in reach, and whether tools may use the network.

Scopes are floors. Permission presets, remembered grants and Auto mode's reviewer all work inside them and never past them.

## Fields

| Field | Meaning | Default |
|---|---|---|
| `engines` | Engines that may answer: `gateway_cloud`, `gateway_local`, `claude_code`, or another engine's id. `null` is any. | any |
| `models_allow` / `models_deny` | Model ids (globs, `/` separated, `**` for any depth). | any / none |
| `data_leaves_machine` | False: only local models, local reviewers and local tools. No cloud model, no Claude Code, no web, and no GPU node rented from a provider (a RunPod pod is someone else's machine; a node on your own network counts as local, `ModelConfig.runs_on`). A server you added counts as local only when you marked it "Only this computer or my network" and its address is on one, and an Ollama cloud model never does (docs/privacy.md). | true |
| `sources` | Source ids retrieval may read. `null` is every source in the notebook. | all |
| `context_links` | May context links (and context packs) from other threads and notebooks be read here (docs/notebooks.md). | true |
| `memory_read` / `memory_write` | May memory be read into a turn, and learned from after it. | true / true |
| `tools_allow` / `tools_deny` | Tool actions (globs, `.` separated, e.g. `fs.*`, `git.push*`). | any / none |
| `mcp_servers_allow` / `mcp_servers_deny` | MCP server names. | any / none |
| `folders` | Folders tools may touch. `null` leaves it to permissions. | workspace |
| `network` | May tools reach the network at all (including localhost). | true |
| `tool_preset` | A tool preset this level chose (below). `null` is none. | none |
| `local_hosts` | SC6: addresses on this computer or your network that tools may reach without the private-network ask (`localhost:3000`, `192.168.1.20`, `[::1]:8080`, `*.lan`). A name for this computer covers its other spellings; no port covers every port. A thread can only narrow its notebook's list. A cloud metadata address and Core's own API stay refused whatever it says (docs/permissions.md, Network floors). | none |

## Tool presets

A tool preset is a named set of tool rules (`tools_allow`, `tools_deny`, `mcp_servers_allow`, `mcp_servers_deny`, `network`) that a notebook or a thread chooses with `tool_preset`. Three ship with NVX Ancile and cannot be changed (`BUILTIN_TOOL_PRESETS` in `packages/contracts/src/scopes.ts`):

| Preset | Allows |
|---|---|
| `research` (Research) | Web search and fetch, sources, notebooks, memory (read and propose), reading files, flows, MCP servers. |
| `coding` (Coding) | Files, the shell, git and GitHub, source search, memory, web search and fetch, MCP servers. Never `git.push_force`. |
| `read_only` (Read only) | Reading files and folders, git status, log, diff and branches, source search, notebooks, reading memory. No MCP servers, no network. |

Every built-in preset also allows Claude Code's own bookkeeping (`claude_code.*`: todo lists, subagents, plan mode); each subagent's own tool calls are checked again.

Your own presets are kept in `core.tool_presets` (`POST /tool-presets`). How they compose:

- A preset **only narrows**. Its rules are a separate layer, not merged into the level's own fields: a call must pass the scope's fields and then every preset in force (`EffectiveScope.tool_presets`, notebook first). So a thread may always choose a preset, and choosing one never widens its notebook. The notebook's preset keeps applying to every thread in it.
- The editor still shows each level's own lists; the preset is shown beside them.
- A preset that is deleted or no longer readable fails closed: no tool runs until another is chosen. A preset still in use cannot be deleted (`409 tool_preset.in_use`).
- Permissions still decide every call a preset lets through. A preset never grants anything.

## Inheritance: a thread can only narrow

The effective scope is worked out in this order: defaults, the private-notebook floor, the notebook's patch, the floor again, then the thread's patch.

- A thread can turn things off, pick fewer engines, models, tools, servers, sources or folders, and add to deny lists. It can never allow more than its notebook.
- A thread PATCH that would widen is **refused** (`422 scope.widen`), naming the fields. We refuse rather than silently clamp, so what you saw is what you get.
- If the notebook is narrowed later, a thread value that is now wider is **clamped** to the notebook when the scope is read, and listed in `clamped`.
- Every field carries its provenance: `default`, `private`, `notebook` or `thread`, with a note where useful. The Cockpit uses it to say why something was refused ("Set on the notebook", "Private notebook: local models only, nothing leaves this machine").

## Private notebooks

A notebook marked private (`PATCH /notebooks/:id/scope { "private": true }`, stored as `core.notebooks.private`) keeps everything on this machine:

- `data_leaves_machine` is false and `engines` is local only. Claude Code is never used.
- This is a floor, not a default: a notebook patch cannot switch it back on (`422 scope.private_conflict`), and stored values are clamped anyway.
- Auto mode asks only local reviewers (a local model, or the rules).
- What a private notebook may use beyond this floor (hosted decision models, learning in passing, shared fact-check verdicts) is one policy, Settings → Private notebooks (docs/privacy.md).

## When the notebook is deleted

A thread takes its privacy from its notebook, so deleting the notebook first copies the notebook's limits onto every thread in it (live, archived and in the Trash): the private switch becomes "nothing leaves this machine, local models only" on the thread, and each field the notebook's own scope set is added to what the thread already set, the stricter value winning (docs/notebooks.md, Deleting a notebook). A thread that was private stays private after the notebook is gone, and after a trip to the Trash and back. The notebook's own scope row, grants and remembered image hosts are removed afterwards.

## Private after shared

Making a notebook private, or switching off data leaving the machine for a notebook or a thread, keeps everything here from then on. What went to cloud models before can't be called back, so NVX Ancile says plainly what it was.

- At the moment of the change, every answer in the notebook (all its threads) or the thread is grouped by its model and engine, from the answers' own records (`core.messages.model_id`, and Claude Code's provenance). Deleted answers count: they were sent all the same. Local models (Ollama, local, a node on your own network) are left out. TODO(phase-6): answers from a rented node (RunPod) are left out too, because a stored answer records only `node/<model>`, not where the node ran.
- The summary is kept in `core.scope_shared_history` and returned with the scope as `shared_before_local`: which engines and providers (a closed set: Claude Code, Anthropic, OpenAI, Google, OpenRouter, Mistral, Groq, DeepSeek, xAI, other cloud providers), how many answers, and the first and last date. No content, no titles and no model ids.
- The scope editor shows it as "Sent before it became private": "Before this notebook became private on 12 Oct 2026, 14 answers came from models off this computer: Anthropic (10), Claude Code (4), from 1 Oct 2026 to 9 Oct 2026. What was sent to them then can't be recalled from here." A thread shows its own records and its notebook's.
- Only a change that stops data leaving is recorded; narrowing anything else is not.

## Where scopes are enforced

Always at execution time, from the scope as it is now:

- **Every tool call**, in every preset, in the permission gate before `decide()` (`permissions/gate.ts`): tools, MCP servers, folders, network, data leaving the machine and memory tools. A refusal is a gate decision with `via: "scope"` and a `scope.*` code, logged as `policy_deny` with the field as its policy id.
- **Auto mode** checks the scope again after its reviewer answers.
- **Retrieval** (`conductor/pipeline.ts`): only sources in the scope are searched; when none are, the turn goes ungrounded.
- **Memory**: not read into a turn when `memory_read` is off, not learned from when `memory_write` is off.
- **Engines and models**: engine selection calls `checkEngineAllowed(scope, { engine, modelId, local })` from `services/core/src/scopes`.
- **Images** (docs/images.md): an attached image goes wherever its turn goes, so the engine and model check covers it. `image_generate`'s resource is its provider's URL, so a cloud provider is data leaving the machine; where nothing may leave, only a provider on this computer runs. Remote images in answers are never loaded there.

What the Why view shows: the thread's effective scope, and for each tool decision refused by a scope, the field and the level that set it.

- **Flows** (`flows/turn.ts`, `makeTurnRuntime`): read again before every step, so a scope narrowed while a flow runs applies to its next step. Each model in a step's chain passes `checkEngineAllowed`; a refused one is skipped for the next (a `fallback` event gives the reason), and a step with none left stops with the scope's own error, before anything is sent. Retrieve steps and "named sources" edges search only the sources the scope allows, plus linked notebooks as the links service allows them now; "retrieved passages" edges get the turn's own retrieval, already scoped.
- **Context links and context packs** (`scopes/combine.ts`, `checkLinkRead`): every read across a link passes the reading side's scope and the linked side's. The reader must allow `context_links`; a private or local-only place is read only where nothing leaves this machine (never by Claude Code, never where a cloud model may answer); the linked side may not allow fewer engines or models than the reader; only the sources its scope lets retrieval read are searched. Checked when a link is made (403 with the scope's code) and again on every read.
- **Encrypted sync** (Pro, below): read on every sync, from the scopes as they are then.

## Sync (Pro)

Encrypted sync carries notebooks, flows, threads, messages, notes and your preferences between your computers. A place that keeps data on this machine (a private notebook, or `data_leaves_machine` off on a notebook or thread; `keepsLocal` in `scopes/combine.ts`) stays out of it:

- **Never sent.** Core's sync source (`services/core/src/pro/sync-source.ts`) hands such items to Pro as `local`, without their data: the notebook, every thread in it, their messages, its notes, and the flows that answer there. A thread can only narrow its notebook, so every thread in a local notebook is local too.
- **Never written from elsewhere.** A change from another computer to anything in such a place is not applied here, by its own place or by the copy here.
- **Taken back.** When a place starts keeping data here, everything in it this computer had synced (sent or received) is withdrawn: the relay deletes every record of it and holds back other computers' copies, and each other computer empties and deletes its copy, with everything it holds inside that notebook or thread. A copy there that this computer never had (an edit made there before it heard) is kept aside on that computer (Settings → Sync), to put back there only. Scopes themselves do not sync, so the computer where you made the change decides.
- **Sent again.** When the place may share again, everything in it goes again as it is now, including what was made while it was local.
- Checked at the start of every sync (every 30 seconds) and for every item; nothing is cached.

Cockpit settings that belong to a device (zoom, panel widths, browser-safe keys, performance, custom CSS: `DEVICE_PREFS` in `packages/contracts/src/prefs.ts`) never sync either, and UI state other than preferences and help progress (scroll positions, open panels) stays on the computer it is about.

## Where two scopes meet: a notebook merge

The merged notebook takes the narrower value of every field and private wins: switches only if both are on, deny lists combined, allow lists only what both allow, and each notebook keeps its own limit on its own sources. A second, different tool preset is folded into the notebook's own tool fields. See docs/notebooks.md.

## For code

```ts
import { getEffectiveScope, checkEngineAllowed, checkToolCall } from '../scopes';

const scope = await getEffectiveScope(sql, { threadId }); // or a ScopeStore
const ok = checkEngineAllowed(scope, { engine: 'gateway', modelId: 'ollama/llama3', local: true });
if (!ok.ok) throw /* an AncileError with ok.code and ok.reason */;
```

A thread's notebook is always read from the thread, so a caller cannot dodge the notebook's scope by leaving it out.

API: see docs/api.md (Scopes). Errors: docs/errors.md (Scopes).
