# Configuration

Ancile is configured in two places:

- **`.env`:** how the services run (ports, database, secrets, retention). Read at boot.
- **`config/*.yaml` and `config/policies/*.cedar`:** how Ancile behaves (models, routing, tools, memory, automations). Written by the setup and Settings screens. Hand-editing is fine. Changes are picked up live, and invalid files are rejected with the exact key.

Both are validated by schemas in `packages/contracts/src/config.ts`, and by each service's `env.ts` / `settings.py`.

## Environment variables

### Core

| Variable | Default | Meaning |
|---|---|---|
| `ANCILE_HOST` | `127.0.0.1` | Bind address. A non-loopback address requires `ANCILE_PASSPHRASE_REQUIRED=true` (the boot test enforces this). |
| `ANCILE_PORT` | `7700` | Core API, and the built Cockpit. |
| `COCKPIT_PORT` | `7701` | Where the Cockpit's dev server listens. `pnpm start` sets it for every service it starts (the test profile uses `7801`). Core reads it so that no tool call may reach the Cockpit's port, as it may not reach its own (docs/permissions.md, Floors in every preset), and so that `pnpm pair` finds the Cockpit. Leave it unset unless you moved the Cockpit; then set it the same everywhere. |
| `ANCILE_PUBLIC_URL` | `http://localhost:7700` | The URL the browser uses: cookies, CORS, OAuth callbacks. |
| `ANCILE_SECRET_KEY` | none (required) | 32 random bytes, base64. Encrypts secrets at rest. |
| `ANCILE_PASSPHRASE_REQUIRED` | `false` | Require a passphrase to open the Cockpit. |
| `ANCILE_DATA_DIR` | `./data` | Memory repo, uploads, models cache, backups, exports. |
| `NODE_ENV` | `development` | `test` enables the fake provider and the `/__test` endpoints. |
| `ANCILE_LOG_LEVEL` | `info` | `trace`, `debug`, `info`, `warn` or `error`. |
| `ANCILE_BOOT_TESTS` | `strict` | `strict` blocks startup on failure, `warn` logs and continues, `off` skips. |

### Database

| Variable | Default | Meaning |
|---|---|---|
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | `ancile` / (generated) / `ancile` | Used by the compose Postgres. |
| `POSTGRES_PORT` | `5433` | Host port. 5433 avoids clashing with a local Postgres. |
| `DATABASE_URL` | none (required) | Connection string used by every service. |
| `DATABASE_POOL_MAX` | `40` (Core) | Pool size per service. Core's is larger: a burst of answers reads and writes in parallel. |
| `ANCILE_PG_BIN` | (found) | The folder holding `pg_dump` and `pg_restore`, for the backup Core takes before every update. Without it Core uses the Postgres that pg0 installed (`~/.pg0/installation/<version>/bin`, the server's major version), then `PATH`. |
| `ANCILE_KNOWLEDGE_MIGRATIONS_DIR` | (found) | Knowledge's Alembic `versions` folder, so Core can tell a Knowledge schema newer than this build. The desktop app sets it; a checkout finds `services/knowledge/alembic/versions`. |
| `ANCILE_CONTROLLER_MIGRATIONS_DIR` | (found) | The Controller's `migrations` folder, likewise: when the Controller keeps its schema in this database, its pending migrations are backed up first too, and a newer Controller schema stops Core. |
| `ANCILE_APP_VERSION` | the package version | Which NVX Ancile this is. Recorded beside each migration and backup; the desktop app sets it. |
| `ANCILE_ALLOW_NEWER_DATABASE` | `false` | Development only, ignored in a release build: start on a database another branch migrated further, with a warning, instead of stopping with `system.database_newer`. Nothing runs backwards either way. |
| `ANCILE_RUNTIME` | unset | `desktop` when the desktop app runs Core: after a restore from the start-up screen it starts every service again. |

### Agent engine and integrations

```dotenv
# --- Agent engine (opencode fork, lab lane) ---
AGENT_ENGINE_URL=http://localhost:7730
AGENT_ENGINE_PORT=7730
# Shared secret between Core and the engine.
AGENT_ENGINE_TOKEN=
# The only directory tree the engine may work in. Each lab gets a subfolder.
AGENT_WORKSPACE_ROOT=./data/labs
# none | sandbox-runtime | docker-gvisor
AGENT_SANDBOX=sandbox-runtime

# --- Integrations (each behind a compose profile; empty = disabled) ---
RESEARCH_URL=        # gpt-researcher, profile "research"
CRAWL4AI_URL=        # Crawl4AI, profile "crawl"
DOCLING_SERVE_URL=   # docling-serve, profile "docling"
SPEECH_URL=          # Speaches STT/TTS, profile "speech"
```

Secrets at rest (provider keys, tokens) are encrypted with AES-256-GCM under `ANCILE_SECRET_KEY`.

### Knowledge

| Variable | Default | Meaning |
|---|---|---|
| `KNOWLEDGE_URL` / `KNOWLEDGE_PORT` | `http://localhost:7710` / `7710` | |
| `KNOWLEDGE_HOST` | `127.0.0.1` | Where `python -m ancile_knowledge.main` listens: this computer only, by default (the dev runner and the desktop always bind `127.0.0.1`). |
| `ANCILE_SERVICE_TOKEN` | none (required) | Shared secret between Core and Knowledge. |
| `KNOWLEDGE_EMBED_MODEL` | `BAAI/bge-small-en-v1.5` | Local CPU embedder. Changing it re-embeds in the background. It reads English best. |
| `KNOWLEDGE_MULTILINGUAL_EMBED_MODEL` | `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2` | The multilingual embedder offered when a notebook's sources mix languages (about 50 languages, Apache-2.0, shipped by fastembed). To use it, set `KNOWLEDGE_EMBED_MODEL` to this value; the Sources panel's hint copies the line for you. |
| `KNOWLEDGE_RERANK_MODEL` | `BAAI/bge-reranker-v2-m3` | Local cross-encoder. |
| `KNOWLEDGE_MODEL_CACHE` | `./data/models` | Model weights cache. |
| `KNOWLEDGE_USE_DOCLING` | `true` | Layout-aware PDF parsing: slower, much better tables. |
| `KNOWLEDGE_OCR` | `false` | Not read: OCR is a setting now (Settings → Sources, `PUT /knowledge/ocr`). |
| `KNOWLEDGE_CHUNK_TOKENS` / `KNOWLEDGE_CHUNK_OVERLAP` | `512` / `64` | Chunking. |
| `KNOWLEDGE_CONTEXTUAL_CHUNKS` | `true` | Add context to each chunk before indexing: its title and heading, and, while Settings → Extensions and automations → "Situate passages" is on, a line a model on this computer writes. |
| `KNOWLEDGE_PROMPTS_DIR` | empty | Where Knowledge reads its prompt files (the passage context prompt). Empty: `./prompts`, then the checkout, then `/app/prompts`. |
| `SEARXNG_URL` | empty | Web search for fact-checks (SearXNG, JSON). Empty: web checks use a model's own web search through a key you already have (Gemini, OpenRouter or Anthropic), within `web_daily_cap_usd` (docs/factcheck.md). Used for a claim a notebook's sources do not cover, unless the notebook switched the web off, and never for a private notebook unless Settings → Private notebooks allows it (docs/factcheck.md). |

#### Changing the embedding model

Choose it in **Settings → Sources → Meaning search**: the default model on this computer, a multilingual one (MiniLM multilingual, or BGE-M3 if Ollama has pulled it), or any other embedding model Ollama has. It is one choice for the whole install: a source's vectors are shared by every notebook that uses it, so a notebook cannot choose its own. `KNOWLEDGE_EMBED_MODEL` is only the model a fresh install starts with, until a model is chosen here. Choosing a model starts a re-embed of every current passage, in the background, one batch at a time between new sources:

- **Search never goes blind.** It keeps reading the old model's vectors, embedding queries with the old model, until every passage has a new vector. Then it swaps to the new model in one step, and the old vectors and their index are deleted. Vectors of different sizes (384 and 1,024 dimensions, say) live side by side, each model with its own index; a model above 2,000 dimensions is indexed as half precision, and one above 4,000 is refused.
- **Sources added meanwhile** are embedded with both models, so they are found before and after the swap. That costs nothing but time for a model on this computer; the estimate says what it costs for a provider.
- **Ollama stops, or a model is not pulled yet.** The job pauses ("Waiting for Ollama. Search still uses BGE small.") and carries on by itself within a minute; it does not fail. A new source is ready for keyword search at once, and its vectors are filled in when the model answers. A search that needs the model while it is down answers by keywords and says so.
- **Cancel and resume.** Cancel stops the job and keeps the vectors made so far for 14 days, so choosing the same model again carries on from where it stopped. Choosing the model that is already in use cancels a re-embed that has not finished.
- **Progress:** `GET /api/v1/knowledge/embeddings` and the events `embed.progress` / `embed.reindex.started` (`EmbeddingStatus` in `packages/contracts/src/knowledge.ts`).
- **Private notebooks.** A notebook that is private, or that keeps its data on this computer, is never sent to a model that is not on this computer or your own network. When the main model is one of those (a provider or a GPU node, which is Pro), its sources are embedded with the model on this computer instead (the private companion), and its searches use only those vectors. Core checks this on every call (docs/privacy.md). An Ollama at a public address counts as not on your network; local addresses are `localhost`, loopback, 10.x, 172.16 to 172.31, 192.168.x, link-local, Tailscale's 100.64 to 100.127, IPv6 private ranges and names ending `.local`, `.lan` or `.home.arpa`.
- **A provider or a GPU node** is Pro (`embed_remote`). Core shows an estimate first: passages, tokens, extra disk, the price, and what new sources add while it runs. Nothing is switched without it.

The state is one row in `knowledge.embed_index` (Knowledge migrations `0004_embed_index`, `0008_embeddings`); the code is `services/knowledge/ancile_knowledge/ingest/reembed.py`. Core keeps the choice in `core.settings` (`embedding.config`) and sends Knowledge the whole config at start and after every change (`services/core/src/knowledge/embedding.ts`).

##### Passage context

A built-in automation (Settings → Extensions and automations → "Situate passages", `chunk_context`) has a small model on this computer write one or two sentences saying where each passage sits in its document, which is added to the passage's index text (never shown as the passage, never sent to a model as a source). It runs only when nothing else does, uses only a model on this computer (the `knowledge.context` task class is `local_only`), stops at its daily limit (3,000 passages by default) and does nothing, quietly, when no such model is ready. It never holds up reading a source. Each updated passage is re-embedded in place, so it never drops out of search meanwhile.

### Controller

| Variable | Default | Meaning |
|---|---|---|
| `CONTROLLER_URL` / `CONTROLLER_PORT` | `http://localhost:7720` / `7720` | Leave `CONTROLLER_URL` empty to run without remote compute. |
| `CONTROLLER_HOST` | `127.0.0.1` | Where the Controller listens: this computer only, by default. A node's heartbeats are optional (the Controller polls the provider without them), so set `0.0.0.0` only on purpose, and then behind something that checks the token over TLS. |
| `CONTROLLER_TOKEN` | none (required with a Controller) | Core → Controller auth. |
| `RUNPOD_API_KEY` | empty | Pod read/write scope. Used only by the Controller. Optional: Settings → Models → Accounts and keys → RunPod saves the key in the app instead, and Core gives it to the Controller each time it starts. Empty and not connected: no provider (sample nodes only with `CONTROLLER_PROVIDER=fake`). |
| `RUNPOD_API_BASE` | `https://api.runpod.io` | REST v2. v1 is retired on 15 Nov 2026. |
| `CONTROLLER_COST_CAP_USD` | `150` | Default hard monthly cap across nodes. |
| `CONTROLLER_QUEUE_DEADLINE_S` | `240` | How long a request waits for a waking node. |
| `CONTROLLER_NODE_TOKEN` | empty | The shared key between the Controller and its nodes: the Controller sends it to each node's model server, and nodes use it for heartbeats. A pod you set up by hand needs the same value as `ANCILE_NODE_API_KEY` and `CONTROLLER_NODE_TOKEN`; pods created from the app get it automatically. Creating a pod from the app without it fails with `node.needs_token`. |

### Providers

`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY` and `OPENROUTER_API_KEY` are imported into the secrets store on first boot. `OLLAMA_BASE_URL` defaults to `http://localhost:11434`.

### API keys {#api-keys}

**Settings → Models → Accounts and keys** is where every credential is added, replaced and removed without editing a file. Each value is checked before it is saved, encrypted with `ANCILE_SECRET_KEY`, and never sent back to the browser: a row shows only **Saved · ends in 4f2a** (the last four characters, and nothing for a value shorter than 12) or **Not set**.

| Row | Environment variable | Checked by |
|---|---|---|
| Anthropic, OpenAI, Google, OpenRouter | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENROUTER_API_KEY` | One short request to the provider's cheapest configured model (the setup test). A first key switches that provider's models on; a replacement leaves your choices alone. |
| DeepSeek, Moonshot (Kimi), MiniMax, Z.ai (GLM), Qwen (Alibaba Model Studio), xAI, Mistral | `DEEPSEEK_API_KEY`, `MOONSHOT_API_KEY`, `MINIMAX_API_KEY`, `ZAI_API_KEY`, `DASHSCOPE_API_KEY`, `XAI_API_KEY`, `MISTRAL_API_KEY` | The same short request. Their models are in `config/models.yaml` with no `base_url`: the address comes from the provider's profile and the region saved beside the key (below). |

**Plan keys.** A plan is a separate wallet from pay-as-you-go. An Alibaba Coding Plan or Token Plan key starts `sk-sp-`, works only at its own plan address, and never falls back to pay-as-you-go when the plan is spent (the Token Plan is sold in the Beijing region only, and the new-user free quota applies to Singapore only). MiniMax subscription keys (`sk-cp-`) and pay-as-you-go keys (`sk-api-`) are not interchangeable either. A Z.ai GLM Coding Plan key only works in the plan's supported tools. Plan keys are for interactive coding tools: use a pay-as-you-go key for flows that run unattended.

**Regions.** Moonshot, MiniMax, Qwen and Z.ai issue keys per region, and a key does not work in the other one. Pick the region when adding the key (`PUT /api/v1/credentials/{id}` takes an optional `region`: Moonshot and MiniMax `global` or `china`; Qwen `singapore`, `beijing` or `us`; Z.ai `international` or `china`). It is kept beside the key as `MOONSHOT_REGION`, `MINIMAX_REGION`, `DASHSCOPE_REGION` or `ZAI_REGION`, and an environment variable of the same name wins. Without one the first region listed is used. `GET /api/v1/providers` lists every provider with its regions, what its key looks like and the page where you make one, so the Cockpit does not hard-code them.

**Anthropic personal keys.** A key that starts `sk-ant-usr-` belongs to a person, not a workspace, so Anthropic asks every call to name the workspace it bills. Pasting one opens a **Workspace ID** field (copy it from the Claude Console, Settings → Workspaces; it starts `wrkspc_`). The ID is kept beside the key and sent as the `anthropic-workspace-id` header on every Anthropic call, the key test included. Saving an organisation key (`sk-ant-api…`) clears it, and removing the key removes it. With the key in the environment, set `ANTHROPIC_WORKSPACE_ID` beside `ANTHROPIC_API_KEY`.
| RunPod | `RUNPOD_API_KEY` | The Controller, which asks RunPod before Core saves it; Settings → Models → Connect RunPod opens this row. Saving it connects the Controller at once, and Core gives it back to the Controller whenever it restarts without it. Unavailable when Core has no `CONTROLLER_URL`. |
| Hugging Face | `HF_TOKEN` | Hugging Face's `whoami`. For gated models on GPU nodes. |
| GitHub | `GITHUB_TOKEN` | GitHub's `/user`. Used by Repositories when the `gh` command is not signed in. |
| Memory backup | `ANCILE_MEMORY_REMOTE` | Its shape only: an address git can push to (`git@host:path`, `https://`, `ssh://`, `file://`); Settings → Extensions and automations → Back up memory → Edit has **Test push** to try it. Read by the hourly memory backup each time it runs, so a change needs no restart. |

**The environment wins.** When one of these variables is set where Core starts, Core uses it instead of the saved value, and its row says **Set in the environment** and is read-only. Change or remove the variable and restart. The routes are `GET /api/v1/credentials`, `PUT /api/v1/credentials/{id}` with `{ "value": "…" }`, and `DELETE /api/v1/credentials/{id}`, behind the same auth as every other route; errors are listed under [Credentials](errors.md#credentials).

The Hugging Face token is stored and checked here, but is not yet handed to new GPU nodes by the Controller; until then set `HF_TOKEN` on the pod as well.

### Self-healing, memory, observability, licence

| Variable | Default | Meaning |
|---|---|---|
| `ANCILE_RESTART_ADAPTER` | `none` | `none`, `process` or `docker`. `docker` needs the socket mounted (opt-in). |
| `ANCILE_RESTART_AFTER_FAILURES` | `3` | Consecutive failed probes before an automatic restart. |
| `ANCILE_HEALTH_INTERVAL_S` | `15` | Probe interval. |
| `ANCILE_APPROVAL_TTL_AUTOMATION_S` | `86400` | Expiry for approvals raised by unattended automations. |
| `ANCILE_MEMORY_REMOTE` | empty | Git remote for memory backups. Can also be set in Settings → Models → Accounts and keys; this variable wins. |
| `ANCILE_MEMORY_AUTHOR_NAME` / `_EMAIL` | `NVX Ancile` / `memory@ancile.local` | Author of automatic memory commits. |
| `ANCILE_GIT` | empty | The git program memory, notes and Undo use, when it is not on `PATH` or where git installers put it. Empty: the git on `PATH`, then the usual install places, then a copy NVX Ancile fetched itself. |
| `ANCILE_GIT_FETCH` | on | `0` or `off`: never download a portable git when none is found (for a computer that must not download programs). Windows only: elsewhere `git.missing` says how to install it. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | empty | Optional OTLP export, for example to Phoenix. |
| `ANCILE_LOG_RETENTION_DAYS` / `_SPAN_` / `_RUN_EVENT_` | `14` / `30` / `7` | Retention. |
| `NVX_TIER` | empty | Running from source only: `free` never loads Pro; `pro` loads it from `pro/`. Empty: Pro when `pro/` is present, free otherwise. Release builds ignore it: their edition is what was bundled. |
| `NVX_LICENSE_URL` | `https://ancile.nvx.sh/api/license` | Licence activation and the daily refresh. Tokens are checked offline. |
| `NVX_LICENSE_KEYS` | nvx.sh's public keys | Licence public keys, `{"kid":"<base64url Ed25519 key>"}` or `kid:key,kid:key`. Running from source only, to test with your own signing key. Release builds ignore it and trust only the keys built in (`OFFICIAL_LICENSE_KEYS`). |
| `NVX_TELEMETRY_URL` | official builds: `https://ancile.nvx.sh/api/telemetry`; from source: empty | Anonymous usage statistics endpoint, `https://` only. Nothing is sent unless you turn statistics on in Settings → Privacy. Running from source with this empty, nothing is ever sent. See [telemetry](telemetry.md). |

## config/ files

### models

`config/models.yaml` lists every model. The fields:

| Key | Example | Notes |
|---|---|---|
| `id` | `anthropic/claude-sonnet-5-5` | `provider/model`, lowercase provider. Referenced by routing. |
| `provider` | `anthropic`, `openai`, `google`, `openai-compatible`, `controller`, `local` | Selects the Gateway adapter. |
| `provider_model` | `claude-sonnet-5-5` | The id the provider expects. For `controller`, it's the route alias. |
| `display_name` | `Claude Sonnet 5.5` | Shown in the UI. |
| `via` | `direct` or `controller` | |
| `family` | `anthropic` | Fact-check verifiers prefer a different family from the generator. |
| `context_window`, `max_output` | `200000`, `64000` | Drive the context meter and compaction. |
| `capabilities` | `[tools, vision, reasoning, json, embeddings, rerank, audio]` | Used when switching models mid-thread. |
| `price` | `{input_per_mtok, output_per_mtok, cached_per_mtok, cache_write_per_mtok}` | USD per million tokens; cost display and budgets. Cache reads cost `cached_per_mtok` and cache writes `cache_write_per_mtok` (Anthropic: 1.25× input); each falls back to the input price. Every provider's counts are read the same way: input is every prompt token, cache reads and writes included, whatever the provider calls them (DeepSeek's `prompt_cache_hit_tokens`, Anthropic's `cache_read_input_tokens`). Core logs the first raw usage each provider sends (numbers only), to check this against what the provider really reports. |
| `enabled` | `true` | |
| `base_url` | `http://localhost:11434/v1` | Any OpenAI-compatible endpoint. |
| `secret` | `ANTHROPIC_API_KEY` | Name in the secrets store. |

Example: adding a vLLM server you run yourself, without the Controller:

```yaml
  - id: lab/llama-4-70b
    provider: openai-compatible
    provider_model: meta-llama/Llama-4-70B-Instruct
    display_name: Llama 4 70B (lab box)
    family: llama
    context_window: 131072
    max_output: 8192
    capabilities: [tools, json]
    base_url: http://10.0.0.12:8000/v1
    secret: LAB_VLLM_KEY
```

### routing

`config/routing.yaml` maps task classes to fallback chains. See [self-healing.md](self-healing.md).

### Model aliases and `prices_as_of`

A routing chain may name a model line instead of one model: `<provider>/<line>:latest`, for example `anthropic/sonnet:latest`, `anthropic/opus:latest`, `anthropic/haiku:latest`, `openai/gpt:latest` or `google/gemini-pro:latest`. It means the line's current model, which is the newest stable model in your list until the daily check or you move it (docs/models.md, Lines and tiers). Boot checks accept an alias when a model in `models.yaml` belongs to that line, and name the key when none does. A literal model id still works and is never rewritten.

`prices_as_of` at the top of `models.yaml` is the date the prices below it were last checked by hand (`YYYY-MM-DD`). Live prices from the daily check lay over them; the date is shown beside any price that is still the shipped one.


You can change a chain without the file in **Settings → Models**: drag models into order (or use each model's menu: **Move up**, **Move down**, **Remove from chain**), and **Add model** from your switched-on chat models. The order is saved in Core settings (`routing.chains` in `core.settings`) and wins over the YAML for that task class; **Reset to default** goes back to the file, with Undo. Flags in the YAML, such as `prefer_different_family`, still apply to a saved order. `embed` and `rerank` run in Knowledge on this computer and are not edited there.

| Task class | Used for |
|---|---|
| `chat.default` | Normal turns |
| `chat.deep` | "Think harder", research synthesis |
| `utility` | Titles, tags, memory capture, summaries, claim extraction. Wants a small model (`want: { tier: small, floor: tiny }`), after the chain's own pins |
| `embed` / `rerank` | Knowledge |
| `factcheck.verify` | Claim verification. `want: { tier: standard, distinct_family: generator }` with `escalate: true`: the best ready model of the tier a claim needs, from another family when one is ready, in any provider (docs/factcheck.md). |

A class may say what it needs instead of (or as well as) listing models. `want` takes `tier` (`tiny`, `small`, `standard` or `frontier`), an optional `floor` it never goes below, `distinct_family: generator`, `needs` (`vision`, `tools`, `json`) and `ctx_tokens`. `chain` then holds pins, tried first. `escalate: true` lets fact-checking step up a tier on doubt. A model's tier is worked out for it, or pinned with `tier:` in `models.yaml` (docs/models.md, Tiers).

`resilience` sets the retry (`base_ms`, `factor`, `cap_ms`, `max_attempts`) and breaker (`window_s`, `failure_rate`, `min_calls`, `consecutive`, `half_open_s`) defaults. `compute_wait_max_s` bounds waiting for a GPU node.

### tools

`preset`, `workspace_root`, and `tools.<namespace>.<action>: {tier, disabled, destructive}`. See [permissions.md](permissions.md).

### memory

`budget` (`share_of_context`, `max_tokens`), `capture` (`propose_all`, `auto_confident` or `off`), `remote`, and `types.<name>: {path, scope, priority, budget_share, auto_apply, top_k}`. See [memory.md](memory.md).

### mcp

`servers[]`, each with:
- `stdio`: `command`, `args`, `env_secrets`
- `http`: `url`, `oauth`

Both take `enabled` and per-tool `tools` overrides. See [plugins.md](plugins.md).

Servers in this file are read-only in **Settings → Extensions and automations**; tool tiers and switches changed there are kept in Core's settings, on top of this file. Servers you add in the app live in Core's database (`core.mcp_servers`), with their secrets in the encrypted secret store. A name in this file wins over an app server with the same name.

### panels

`panels[]: {id, title, placement: drawer|admin, plugin, entry, capabilities}`.

### Automations {#automations}

Every job: `enabled`, optional `cron`, `config`.

This file is the default. In **Settings → Extensions and automations** every built-in job has a switch, and its settings are a form (no JSON): a scheduled job's schedule too, and Reset to default puts its schedule and settings back to this file. Those changes are kept in Core's database (`core.automations`), never written back here, because the file is read-only in the desktop app. A job you changed keeps your change when this file changes, until you reset it.

Every setting below is read where the job runs: by the job itself, by the feature an event-driven job serves (through `BuiltinSettings`, which re-reads the database after each change and once a minute), or, for the three knowledge jobs, by the knowledge service. Core sends it their switches and settings (`PUT /kn/v1/maintenance/automations`, the `KnowledgeAutomations` contract) at start and after every change, and again every 30 seconds until it has them; the knowledge service keeps the last set it was sent. A job nobody configured is on, with the defaults below.

| Job | When | Settings (Settings → Extensions and automations) |
|---|---|---|
| `auto_title`, Name new threads | a new thread's first message | none: off leaves new threads as "New thread" |
| `auto_tag_sources`, Tag sources | a source is read | `max_tags` (1 to 20, default 5). Off: no automatic tags; tags you set are never touched |
| `stale_sources`, Check links for changes | weekly cron, and the knowledge service's own sweep every `KNOWLEDGE_STALE_CHECK_HOURS` | `url_stale_after_days` (1 to 365, default 7), `force` (check every link, not only those due). Off: neither runs; Run now still checks |
| `draft_autosave`, Save drafts | as you type | `server_every_s` (1 to 60, default 3). Off: drafts stay on this device only |
| `cleanup`, Clean up old records | nightly cron | `logs_days`, `spans_days`, `run_events_days` (default to the retention variables below) |
| `tidy_storage`, Tidy storage | weekly cron (Sunday 03:30), off until switched on | none. Takes a database backup, removes duplicate chunks and identical old versions of sources, then vacuums. Runs only after 10 minutes with no run, and is skipped (not failed) while anything is running. Also a button in Settings → Health. docs/storage.md |
| `memory_backup`, Back up memory | hourly cron | none. Off, and not run, until it has a remote: set it in its Edit dialog (with **Test push**), in Settings → Models → Accounts and keys, as `remote` in `memory.yaml`, or `ANCILE_MEMORY_REMOTE` |
| `duplicate_sources`, Spot duplicate sources | a source is read | `near_duplicate_percent` (50 to 100, default 90). Off: no duplicate suggestions; content hashes are still kept for refetch checks and merges |
| `branch_suggestions`, Suggest a branch | after you send | `max_shared_percent` (1 to 50, default 10): suggests when a message shares less than this share of its words with your recent questions |
| `context_overflow_warn`, Watch the context window | before each turn | `warn_at_percent` (default 80), `compact_at_percent` (default 95; the warning must come first). Off: the meter still shows how full it is, but nothing warns and nothing is compacted for you |
| `memory_capture`, Learn from corrections | after a turn | `mode`: what it keeps. Its switch and mode are memory capture's own (Settings → Knowledge and memory): off is mode off, and on again brings the mode back |

A push to the memory remote never prompts for a password (on a terminal, in a credential manager or over ssh): it fails and says why, and a remote's credentials (`https://user:token@…`) never appear in Admin.

**Your own automations** are made in Settings → Extensions and automations → New automation and live only in the database:

| Kind | What it does | Config |
|---|---|---|
| Ask a model (`ask_model`) | Sends your message and keeps the answer where `output` says | `prompt`, `notebook_id` (optional), `model` (optional; the default model otherwise), `output`, `only_if_changed` |
| Run a flow (`run_flow`) | The same, answered through a flow | `flow_id`, `prompt`, `notebook_id` (optional), `output`, `only_if_changed` |
| Re-check links (`recheck_sources`) | Checks one notebook's web sources for changes | `notebook_id` |
| Remind me (`notify`) | Puts a reminder in your notifications | `title`, `body` (optional) |

`output` is `{ "kind": "new_thread" }` (the default: a thread for every run), `{ "kind": "one_thread", "thread_id": null }` (every run adds to one thread, made on the first run; if it is deleted the next run starts a new one and says so) or `{ "kind": "notebook_note", "notebook_id": "…" }` (each run files its answer as a note, working inside that notebook so a private notebook keeps its limits; if the notebook is deleted the next run answers in a new thread and says so). `only_if_changed` makes a run whose answer matches the last one add nothing. A run that is still waiting for an approval makes the next run wait and say so; runs never stack.

They run through the same scheduler and history as the built-in jobs. Schedules are five-field cron, read in the server's time zone (the card and the picker name it), at most every 5 minutes. The weekday field also takes `1#1` (the first Monday of the month) and `5#L` (the last Friday). A fixed time of day runs once through a daylight saving change: in the hour that repeats it runs the first time, in the hour that is skipped it runs when the clock jumps; a repeating schedule follows the real clock. A run missed because the computer was asleep or NVX Ancile was closed runs once when it wakes, and its card says so. **Settings → Extensions and automations** lists everything due in the next 24 hours under "Coming up" (automations, link checks, backups and node schedules; node schedules show as unknown when the Controller cannot be reached). A run is unattended, so any tool call it makes with side effects is critical and waits for your yes (`base.escalate-automations` in `policies/base.cedar`); those approvals expire after `ANCILE_APPROVAL_TTL_AUTOMATION_S`.

### factcheck

`weights` (`support`, `agreement`, `retrieval`; these sum to 1), `thresholds` (`contradict`, `verified`), `web_search`. See [factcheck.md](factcheck.md).

### retrieval {#retrieval}

`k` (passages given to one answer, default 8) and `per_source_max` (at most this many from any one source, default 4). The cap keeps the ranking and fills the rest from other sources, so one huge source (a 2,000-page PDF, a repo dump) cannot fill every turn. Core's conductor, the Claude Code `search` tool and Ancile's own MCP server all apply it; each asks the knowledge service for three times `k` so the cap can still fill `k`. The file is optional.

## The offline model, the workspace and the lab

```bash
# The test models (Offline test model, Offline echo): answer without a key
# or a network, for trying NVX Ancile out and for tests. They don't use AI.
# `pnpm start` and the desktop app turn them on. The model switcher and
# pickers hide them once a real model is ready, and show them again only if
# none can answer (there is no setting for this).
ANCILE_OFFLINE_MODELS=1

# Where the file tools and the lab work. Models see it as /workspace.
# Default: $ANCILE_DATA_DIR/workspace
# ANCILE_WORKSPACE_DIR=

# The built Cockpit that Core serves when NODE_ENV=production. The desktop
# app points it at its bundled copy. Default: apps/cockpit/dist
# ANCILE_COCKPIT_DIST=

# The lab's key to Core. Accepted for /internal/v1/openai/* (model calls)
# only. Generated into .ancile/secrets.json by `pnpm start`.
# AGENT_GATEWAY_TOKEN=
```

Provider keys (`ANTHROPIC_API_KEY` and the others) are copied into Core's encrypted store the first time Core sees them, and are read from the store after that. While the variable is still set, though, it wins over the saved key (see [API keys](#api-keys)); remove it from `.env` to manage the key in Settings → Models → Accounts and keys.

## Requests, approvals and sources

```dotenv
# --- Core: request safety, approvals, the lab ---
# Extra origins allowed to write to /api/v1 (comma-separated). The Cockpit
# (localhost/127.0.0.1 on 7700 and 7701), ANCILE_PUBLIC_URL and the Tauri
# origins are always allowed.
ANCILE_ALLOWED_ORIGINS=
# An approval nobody answers expires after this many seconds (24 h).
ANCILE_APPROVAL_TTL_S=86400
# A lab run that has not finished after this many seconds is stopped (30 min).
ANCILE_LAB_TIMEOUT_S=1800
# Runs one Core executes at once (answers, fact-checks, lab runs). Most of a
# run is waiting on a provider, so this can be generous.
ANCILE_RUN_CONCURRENCY=64

# --- Knowledge: sources, ingestion, search ---
# Where originals and extracted text are kept (default <ANCILE_DATA_DIR>/knowledge).
KNOWLEDGE_DATA_DIR=
# Largest file that can be added as a source, and largest page fetched for a link.
KNOWLEDGE_MAX_UPLOAD_MB=200
KNOWLEDGE_MAX_FETCH_MB=50
# Let links point at private network addresses (off: blocks SSRF to your LAN).
KNOWLEDGE_ALLOW_PRIVATE_URLS=false
# Run the ingestion worker inside the knowledge service.
KNOWLEDGE_WORKER=true
# How often the stale check runs; each URL source is re-checked when it falls due.
KNOWLEDGE_STALE_CHECK_HOURS=6
# Allow downloading embedding and rerank weights on first use.
KNOWLEDGE_MODEL_DOWNLOAD=true
# Passages embedded per batch.
KNOWLEDGE_EMBED_BATCH=64
# The reranker; fastembed does not support bge-reranker-v2-m3.
KNOWLEDGE_RERANK_MODEL=Xenova/ms-marco-MiniLM-L-6-v2
```

## Remote compute

With none of the compute settings set, a development install shows two sample GPU nodes (no GPU, no cost) so Settings → Models and the wake path can be tried end to end.

```dotenv
# --- Controller: GPU nodes ---
# runpod: pods in your RunPod account (needs RUNPOD_API_KEY)
# local:  OpenAI-compatible servers on your network (CONTROLLER_LOCAL_NODES)
# fake:   sample nodes, for tests and trying it out. runpod with no key
#         manages nothing until one is given here or in Settings → Models → Accounts and keys.
CONTROLLER_PROVIDER=runpod
RUNPOD_API_KEY=
# Machines on your network running Ollama, vLLM or LM Studio, as a JSON list:
# [{"name":"Desk 3090","url":"http://192.168.1.20:11434/v1","gpu":"RTX 3090"}]
CONTROLLER_LOCAL_NODES=
# How often node state is re-read from the provider, in seconds.
CONTROLLER_RECONCILE_S=30
# Where the Controller keeps nodes, operations, usage and rules (memory loses them on restart).
CONTROLLER_STORE=postgres
```

Core waits up to 5 minutes for a waking node before answering with the next model in the chain; "Use a cloud model instead" skips the wait at any time.

### Self-healing, logs, the MCP server and the licence

All are optional; the defaults suit `pnpm start`.

```dotenv
# --- Self-healing ---
# How failed services are brought back: process (the pnpm start runner; set
# automatically by pnpm start), docker (the Docker Engine API; mount the socket
# into Core), or none (tell you only).
ANCILE_RESTART_ADAPTER=
# Docker adapter only: the compose project prefix of the containers
# (nvx-ancile- gives nvx-ancile-knowledge-1 and so on). DOCKER_HOST is honoured.
ANCILE_DOCKER_PREFIX=nvx-ancile-

# --- Memory backup (the "Back up memory" automation) ---
# A git remote the memory folder is pushed to every hour (or remote in
# config/memory.yaml, or one saved in Settings → Extensions and automations or Settings → API
# keys). Empty: no backup, and Settings shows it as off and "Not set up".
ANCILE_MEMORY_REMOTE=

# --- Editions and statistics ---
# Empty: Pro when pro/ (a private submodule) is present, free otherwise.
NVX_TIER=
# Release builds set the licence keys and the statistics endpoint.
NVX_LICENSE_KEYS=
NVX_TELEMETRY_URL=
```

`pnpm start` also passes `ANCILE_CONTROL_URL` and `ANCILE_CONTROL_TOKEN` to Core (a loopback endpoint with a token made fresh each start, used to restart services); do not set them yourself. Retention for Settings → Health → Activity and Traces uses `ANCILE_LOG_RETENTION_DAYS` (14), `ANCILE_SPAN_RETENTION_DAYS` (30) and `ANCILE_RUN_EVENT_RETENTION_DAYS` (7), applied nightly by the "Clean up old records" automation.

Apps that only speak MCP over stdio can use the bridge: `pnpm --filter @nvx/ancile-core exec tsx src/mcp/stdio.ts`, with `ANCILE_MCP_TOKEN` set to the token from Settings → Extensions and automations (and `ANCILE_MCP_URL` if Core is not on `http://127.0.0.1:7700/mcp`).

## Settings that stay on this device {#device-settings}

Settings save as you change them, to this browser and to Core, and follow you to your other computers (with Pro sync). A few belong to the device instead, because they depend on its screen, hardware or browser, or could change how it shows a permission request. They stay in this browser: they are never sent to Core, synced, or written to `ancile-settings.json`, and importing a settings file leaves them as they are.

| Setting | Where |
|---|---|
| Zoom | Settings → Appearance |
| Sidebar shown or hidden, sidebar width, side panel width | Settings → Layout |
| Browser shortcut fixes | Settings → Keyboard |
| Effects | Settings → Advanced |
| Custom CSS | Settings → Advanced → Custom style |

The list is `DEVICE_PREFS` in `packages/contracts/src/prefs.ts`.

### Custom CSS {#custom-css}

Your own CSS is applied after everything else, on this device only.

- **The first time** you apply CSS on a device, NVX Ancile asks first ("Apply custom CSS on this device?"). CSS saved before this (or by an older version) waits, unapplied, until you confirm it there.
- **While it is in force,** the status bar shows **Custom CSS on**; it opens Settings → Advanced.
- **Permission requests are protected.** Approval dialogs and the dialogs that edit or revoke a remembered permission render in their own layer, above everything else, and your CSS is switched off while one is open (it comes back as it was when it closes). A visibility check confirms the request can be seen and is not covered; until it can, its answers are paused and the dialog says so.
- **Safe mode.** Open NVX Ancile with `?safe=1` to start without it.
