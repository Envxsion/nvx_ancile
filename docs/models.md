# Models

NVX Ancile talks to models through APIs. There are four ways to connect one, and you can mix them freely: a flow can send writing to Claude, code to a model on your own GPU, and everything else to something cheap on OpenRouter.

| Way in | What you need | Good for |
|---|---|---|
| A provider key | An API key from Anthropic, OpenAI or Google | The big models, billed by the provider |
| OpenRouter | One OpenRouter key | Hundreds of models from one bill; trying models quickly |
| Your own server | The address of any OpenAI-compatible server (`/v1/chat/completions`) | Ollama, LM Studio, vLLM on a machine on your network |
| A GPU node | A RunPod pod or a LAN machine, added under Settings → Models | Large or specialised open models on hardware you rent or own |

## Adding a model

**Settings → Models → Add a model** (also at the foot of every model picker in the flow editor) has three tabs:

- **OpenRouter.** Search the catalogue (browsing needs no key) and add a model. The first time you add one without an OpenRouter key, the dialog asks for it and tests it.
- **Your server.** Give the base URL (for example `http://192.168.1.20:11434/v1` for Ollama, or `https://<pod-id>-8000.proxy.runpod.net/v1` for vLLM on RunPod) and a key if the server wants one. Then say where it sends prompts: **A cloud service** (the default) or **Only this computer or my network**. Press **List its models**, then add the ones you want, or type a model id yourself.
  A server you add counts as a cloud service until you say otherwise, even at a local address, because a gateway or relay on your network can pass prompts on to a cloud service. Private notebooks only use a server marked "Only this computer or my network" whose address is on this computer or your network (docs/privacy.md). You can change the answer later under **Edit** on the model's row; Ollama, LM Studio and vLLM at a local address need no answer, apart from Ollama's cloud models.
- **A provider.** Pick Anthropic, OpenAI or Google and type a model id the provider publishes (for example `claude-opus-5-5`) when it is newer than the built-in list.

A model you add whose id `config/models.yaml` also ships (a release adds a starter you had already added) is not lost and does not crash anything: the shipped model wins, your on or off choice for it is kept in the on/off store, and the redundant copy is dropped from what is saved. A colour you gave it stays; a name or window you edited gives way to the shipped one.

Keys are encrypted at rest with `ANCILE_SECRET_KEY` and never shown again. Add, replace or remove any of them in **Settings → Models → Accounts and keys** (see [configuration](configuration.md#api-keys)). Once it can answer (its key is saved), an added model appears everywhere a model can be chosen: the model picker (`m`), `@model` in the composer, and every Model, Router and Manager node in a flow.

OpenRouter models are added one by one: nothing lists OpenRouter's catalogue in a picker, and a first OpenRouter key switches on only the models you added (see [OpenRouter](openrouter.md#adding-openrouter-models)).

## Which models a picker offers

Every picker lists only models that can answer now: the model picker (`m`) and the palette, `@model` in the composer, **Answer this again with**, the flow editor's model pickers, and **Add model** in Settings → Models. A model can answer when it is:

- a provider's model (Anthropic, OpenAI, Google, OpenRouter, your own server) that is switched on and whose key is saved;
- an Ollama model that Ollama has pulled (see [Ollama](#ollama));
- a model served by a GPU node the Controller knows (`node/<model>`);
- Claude Code, when it is installed and usable on this computer.

The [test models](#test-models) leave the pickers once a real model can answer, and come back only if none can. Picking an Ollama model starts loading it (see [Loaded now](#loaded-now)).

A model that cannot answer is never offered: one that needs its key, is switched off, or is not in Ollama. **Settings → Models** lists only what is real (MD2):

- a provider appears once its key is saved, and then starts with its **lineup** (see [The lineup](#the-lineup)): every line's current model and the generation before it. They come from the provider's live model list when the daily check has read it, and from the list that ships with NVX Ancile (dated by `prices_as_of` in `config/models.yaml`) when it has not or the call failed; a model the provider retired steps aside;
- **Add more models** shows the rest of what the provider offers, one **Show** at a time (`POST /models/shown`); a model you showed stays, and one you hide goes back;
- Claude Code's models show only while Claude Code is signed in; node models only when a node serves them; Ollama's only once pulled; any you added always show;
- a key you remove later hides the provider again, and a flow that used one of its models shows a warning on that step.

`GET /models` marks each model `listed` and, when it is not, `unlisted_reason` (`no_key`, `not_pulled`, `no_node`, `signed_out`, `more`, `retired`). Settings → Models keeps such a model in a chain, marked, and routing skips it.

When Claude Code cannot answer (not installed, or its install could not be verified), the picker shows no Claude Code model. A separate **Set up Claude Code** row says why and opens Settings → Claude Code. It is an action, not a model, so it can never be chosen to answer a message.

## Meaning search

Search by meaning needs an embedding model, chosen in Settings → Sources (docs/configuration.md, Changing the embedding model). The default runs on this computer's processor. Any embedding model Ollama has pulled is listed beside it as `ollama/<name>`; they never answer a chat turn. **BGE-M3** reads about 100 languages and long passages, so a notebook that mixes languages is searched properly; **Nomic Embed Text** is small and fast for English. Settings → Models → Download a local model offers both. A model that wants an instruction in front of a query or a passage (Nomic, mxbai, EmbeddingGemma) gets it from Core; a model of your own can say so in an `embedding:` block (`dim`, `max_tokens`, `query_prefix`, `document_prefix`) in `models.yaml`. A provider or a GPU node can embed too, with Pro; Core shows the cost first.

## Download a local model

**Settings → Models → Download a local model** offers a short list of models that run on this computer, so nothing you ask them leaves it. The list is `config/local-models.yaml`. Each entry gives the download size, the memory it needs (and the graphics memory to run fully on a graphics card), its licence with a link, and what it is good for.

Before anything downloads, NVX Ancile checks this computer and says plainly whether each model fits:

- **Fits well:** it fits on your graphics card (found with `nvidia-smi`), or in Apple silicon's shared memory.
- **Fits, but slow:** there is enough memory, but it would run on the processor.
- **Won't fit:** not enough memory (you can still choose **Download anyway**), or not enough free disk where Ollama keeps models (`OLLAMA_MODELS`, else `~/.ollama/models`). A full disk is never overridden.
- **Cannot check:** Ollama runs on another computer (`OLLAMA_BASE_URL`), so its memory and disk can't be read from here.

Chat models download through [Ollama](https://ollama.com), using its own pull. You see progress, can **Cancel**, and **Resume** carries on from what Ollama already has. When Ollama confirms the model is there, the model is switched on, or added as `ollama/<tag>` with the details from the list (its window and tools), in every model picker, ready.

If Ollama is missing, NVX Ancile never installs it for you. The dialog links to the official download page for your system (on Linux it shows the official install command to copy). If it is installed but not running, open it and press **Check again**.

The search embedder (BGE small) downloads through the knowledge service, with fastembed's own downloader into `KNOWLEDGE_MODEL_CACHE`. It needs `KNOWLEDGE_MODEL_DOWNLOAD` left on (`embed.download_off`).

## Ollama

NVX Ancile asks Ollama (`OLLAMA_BASE_URL`, else `http://localhost:11434`) for its list of pulled models (`/api/tags`) at most every 30 seconds, and again as soon as a download finishes or setup finds Ollama.

- **Pulled models are found by themselves.** Every chat model Ollama has is listed as `ollama/<name>` (`ollama/llama3.2` for `llama3.2:latest`), ready, with no need to add it. Embedding models are left out. What Ollama says a model can do (`/api/show`: tools, vision, thinking, its context length) is used when Ollama says it; otherwise the model is listed without tools, with an 8,192-token window. A model you pull with `ollama pull` shows up within 30 seconds, and leaves the list when you remove it (`ollama rm`).
- **Never twice.** A name that a model in `config/models.yaml` or one you added already serves is not listed again. A download from the list saves its details under the same id, which then replaces the one that was found.
- **Yours to switch off.** A found model can be switched off and given a colour in Settings → Models, and stays off. It cannot be edited or removed there (`model.from_ollama`): remove it in Ollama.
- **Only what Ollama has.** An Ollama model in `config/models.yaml` or one you added answers only once Ollama has said it has it: until then it shows as **Not pulled** (`not_pulled` in `GET /models`), no picker offers it, and routing skips it. That includes the time before Ollama first answers. If Ollama stops answering, what it said last stands. Finding Ollama during setup switches on only the models it has, wherever they are configured to be served from.

## Test models

Before you connect a model, the switcher offers two built-in **test** models: **Offline test model** and **Offline echo** (the backup it falls back to). They don't use AI: they stream, call tools, ask for permission and fail on request, so you can see how NVX Ancile behaves with nothing installed. They are on when `ANCILE_OFFLINE_MODELS=1`, which `pnpm start` and the desktop app set.

Once any real model is ready, the model switcher and the flow pickers stop listing them, and routing no longer falls back to them: a real model that fails says so, instead of being answered by a model that does not use AI. They come back if no real model can answer, and setup then points you to adding one. There is no setting for this (TO2). In the test profile (`pnpm start:e2e`) the Controller's sample nodes are test models too, so they do not count as a real model. Settings → Models always lists them, and a model asked for by name still answers, so `/say`, `/slow` and `/fail` keep working. A dev build started with `VITE_ANCILE_TEST_MODELS=1` keeps them in the pickers next to a real model. A flow saved with a test model keeps working and its step says so, with a **Choose a model** fix.

## Loaded now

Settings → Models opens with a **Loaded now** strip when Ollama has models in memory (LM1): each model, how much memory it uses, when Ollama will unload it, with **Unload** and **Keep loaded** (`keep_alive` 0 and -1 through Ollama's own API). Only models NVX Ancile lists can be changed; anything else Ollama has loaded is shown and left alone. Picking an Ollama model in the switcher asks Ollama to load it (`POST /local-models/warm`), with a small dot until it is in memory; a newer pick cancels an older load, nothing loads early while the computer runs on its battery, and a note says when two models will not fit together. An Ollama older than 0.1.33 cannot list what is loaded and the strip says so; Ollama on another computer works the same, without memory figures. Pro adds per-notebook keep-alive and context-length presets with a memory forecast: a notebook can keep a model loaded for a time you choose, or until you unload it, and load it with a shorter or longer context. The preset rides on each chat request, so it applies from the first message.

## Editing and removing a model

Each row in **Settings → Models** has a "⋯" menu:

- **Edit.** For a model you added: its name, context window, chip colour and whether it is on. A model on your own server also takes a new address, the name of a stored key to use instead (empty for none), or a replacement key. A model from `config/models.yaml` takes only its colour and on/off here; change the rest in the file.
- **Turn on / Turn off.** Routing and every picker skip a model that is off.
- **Remove** (models you added only). It asks first, then shows an Undo for ten minutes that brings the model and its stored key back. A server's key goes with its last model. Models from `config/models.yaml` cannot be removed (`model.not_custom`); turn them off instead. A model found in Ollama leaves when you remove it in Ollama (`model.from_ollama`).

The chip colour is one of the identity hues; **Follow the family** goes back to the default for its provider family.

## GPU nodes

A GPU node is a machine the Controller can start and stop. Add one under **Settings → Models**: a RunPod pod by id (once a RunPod key is saved in Settings → Models → Accounts and keys, or `RUNPOD_API_KEY` is set), or a machine on your network running Ollama, vLLM or LM Studio (`CONTROLLER_LOCAL_NODES`). Its models are listed as `node/<model>`. If the node serves an OpenAI-compatible API you can reach directly, you can also add it under **Your server**, but then NVX Ancile cannot wake it for you.

When a message needs a node that is stopped, the answer shows **Waking your GPU node** with the start-up chain lighting as it goes; **Use a cloud model instead** answers straight away from the cloud. Rules stop idle nodes and cap spending; see [compute](compute.md).

## Monthly API credit

Max and Team plans include a monthly API credit: Max 5x $100, Max 20x $200, Team $20 or $100 a seat (pooled, capped at $500). It lands in one Claude Console organisation that you link to your plan, and any API key from that organisation spends it, including the Agent SDK and `claude -p` run with that key. Signed in with the plan login instead, the Agent SDK uses the plan's usage limits, not the credit. The credit covers the Messages and Batches APIs, the Playground, Managed Agents and the Agent SDK; it does not cover interactive Claude Code, extra usage, or Bedrock, Vertex and Foundry. When it is gone, API requests stop until the next cycle and are never charged to your plan. Unused credit expires at the end of each cycle, and monthly credit is spent before any credit you bought. ([Anthropic's article](https://support.claude.com/en/articles/17154008), read 20 October 2026.)

**Turning it on.** In **Settings → Models → Accounts and keys → Anthropic**, switch on **Spends my included monthly credit first** and give the amount and the day of the month it resets (`PUT /credentials/anthropic/plan-credit`, saved as `plan_credit: { enabled, monthly_usd, resets_on_day }`; the cycle is cut at local midnight in your time zone, and day 31 means the last day of a short month). Use a key from the organisation that holds the credit.

**What changes.**

- Models served through that key report billing `credit` ("Your plan's monthly API credit", tag **Included credit**), not `key`. A receipt says "Paid from your included monthly credit" and prices the answer like a key's, because it spends real dollars.
- Each Claude Code model gets a twin, **Claude Code (monthly credit)**, id `claude-code/<model>@credit`. It starts the Claude Code session with `ANTHROPIC_API_KEY` set to your Anthropic key, in that one child process only: the key is read from the secret store when the session opens, goes to the bridge in that session's `env`, and is never logged or written to disk (the bridge's own environment stays an allow-list without it). The plain `claude-code/<model>` keeps using your plan login and keeps the **Plan** tag. Both show in the picker, and a session started one way never resumes the other way: asking for the other starts a new session, given the thread so far, and the thread remembers how it last ran (`claude_code.pay`).
- `GET /providers/anthropic/credit` answers this cycle's `spent_usd`, `left_usd` and `cycle_ends`. It is **Ancile's own count**, the sum of `billed_usd` (else `cost_usd`) over answers recorded with billing `credit`. Anthropic's real balance needs an Admin key, which Ancile never asks for, so spend made with the same key elsewhere is not seen. The meter shows on the key card and in Settings → Usage (`GET /usage` carries `credit`).
- At 80% spent, a notification says so, once a cycle.
- When Anthropic answers that the credit is gone (`provider.credit_exhausted`), models paid from it show status `credit_out` and are skipped until the cycle ends, or until you save the credit settings again. Nothing is retried; the chain moves on with a note.

**Spend expiring credit first** (Settings → Models, shown once the credit is set up; `GET` and `PUT /routing/credit-first`, `{ spend_credit_first, last_days }`, off by default, 5 days). In the last `last_days` of a cycle, with credit left, a model paid from the credit goes ahead of an earlier model of the same Claude line (Opus, Sonnet, Haiku, Fable) on another bill. A model you chose for the message stays first.

## Payment sources

The same model can be paid for several ways: your Claude plan through Claude Code, the included monthly credit (an Anthropic key from the linked organisation), a key paid per use, OpenRouter credit, an engine that bills its own plan or key, a GPU node by the hour, or your own machines for free. NVX Ancile keeps all of them in one fabric, and every model choice reads it: the model chip's route, routing tiers, decision models, automations, Beam, flows and Keystone's estimator.

- **Settings › Models › Spend and limits › Payment sources** lists, for each family you can pay for two or more ways, the sources in the order they are used. Drag them, or move one with Alt+Up and Alt+Down. Give each a limit: a share of a plan window ("stop at 80% of my weekly limit") or dollars ("up to $200 a cycle", "up to $20 a month"). Each limit has a meter that says where its number comes from.
- **Where numbers come from.** Claude's plan windows come only from Claude Code's own reports (the Agent SDK's rate-limit events and its usage report). Dollars are NVX Ancile's own count of its receipts, so the room left may be lower when the same key is used elsewhere; the meter says so. Nothing reads a sign-in token or calls a private endpoint, and a test fails the build if any code writes a credential file outside an allow-list or names a vendor's sign-in file.
- **Five states.** A reading is healthy, approaching (80% or more), exhausted (the vendor itself said no more), unavailable (the vendor offers no reading) or unknown (none is fresh: none yet, or its window has reset since). Only exhausted stops a source. A limit you set with no reading yet never stops one either.
- **At your limit** the next source in your order answers and the thread says so in one line ("Claude Max plan reached your limit (80% of the weekly limit), so Included credit answers from here."). **When all are at their limits** NVX Ancile does what you chose: waits (a turn you send stops and names when the first comes back), asks, or uses a cheaper model at or below the same tier. Background work never stops on a soft limit; it takes the cheaper way.
- **The ladder.** A plan the vendor says has run out is stepped past until its reset, then used again, even before its next report arrives. A provider that answers "no credit" is stepped past for an hour, or until a fresh reading.
- **One request at a time.** A source whose terms allow only so many requests at once queues the rest ("Queued for Kimi Code, 1 ahead"), never fails them. No source declares a limit yet; PV2 adds them per plan.
- **Private notebooks** route only to sources on this computer or your own network.
- **Nothing quietly lost.** When the answer moves to another source, a model that can use the tools, see the pictures and hold the context the first one would have had goes ahead of one that cannot.
- **Equal models only.** Your order swaps sources among models of one class (the same family and line, such as Claude Sonnet through the plan, the credit, the key or OpenRouter). It never puts a different model in place of the one routing chose; the "cheaper model" choice is the one exception, and its seam names the model.
- **Pins.** A flow node or a call can pin one source ("Haiku · Included credit"); at your limit it follows its fallback and says so. TODO(phase-5): the model chip and Beam offer the pin (MO1, PV2); flow nodes follow their fallback edge with FX2.

## Subscriptions are not API keys

Claude Pro or Max and ChatGPT Plus or Pro are subscriptions to the providers' own apps. They are not API credentials, and the providers do not offer them for other apps to call, so NVX Ancile cannot route through them. Use an API key, OpenRouter, or a model you run yourself.

## Routing chains

When nothing more specific chooses a model, the task class's fallback chain does: the first model in it that can answer is tried first, then the next. Change a chain in **Settings → Models**.

### Pinned models and fallbacks

A model you choose for a message or a thread is *pinned*. If it cannot answer (the provider says it is unavailable, your quota is zero, it is blocked), NVX Ancile falls back only to a model **no dearer than the pinned one**: both its input and its output price per million tokens must be no higher. The search covers **every ready chat model**, not only the task class's chain: the class's own cheaper models come first, then any other ready model no dearer than the pin (up to four), the same or a lower tier before a higher one, cheapest first. A model must also be able to do what the turn needs (see images, hold the conversation). Local models and models on a plan count as $0, but only when they are already switched on and able to chat. A subscription engine (Claude Code) is never a fallback for an API model unless a chain you saved in Settings → Models names it.

A dropped connection (nothing came back) is not a model failing: the same model is asked again after 0.4 s and 1.2 s before any fallback, and if it still cannot be reached the message says it had a temporary problem, never that it is unavailable. When no model that cheap can answer, the turn stops with `model.pinned_unavailable` and offers **Try with** the cheaper models not yet tried first, then the dearer models the default route would have used, **Pick another model** and **Try again**; nothing dearer is used unasked. Turns with no pinned model keep their whole chain. Either way, when a different model answers than the one asked for, the message carries a short line saying who answered and why ("Answered by Llama 3.3 70B: Gemini 2.5 Flash-Lite isn't available to new users."). Other notes on a message, each shown only when it applies: "Cut off at the length limit" with **Continue**; a note that images were not shown to a model that cannot see them (the model is told too, as "[image: photo.png, not shown to this model]"); and "about" before the tokens of a turn you stopped, whose usage is an estimate because the provider never reported it.

New flows start on the cheapest ready chat models that fit each role, with a cost cap of $0.25 a run. Drag a model by its grip, or open its **⋯** menu for **Move up**, **Move down** and **Remove from chain**; **Add model** offers the chat models that can answer now. Every change saves at once and applies to the next turn. A model without its key, or switched off, stays in the chain but is skipped. **Reset to default** goes back to `config/routing.yaml`, and offers Undo.

## Which model answers

The most specific choice wins:

1. `@flow` on the message
2. a model picked for the message (`@model`, or **Just the next message** in the model switcher): it answers alone, instead of any flow
3. the thread's flow, or flows turned off for the thread
4. the notebook's flow, then the workspace's flow
5. with no flow: the thread's model, then your default model

Your default model is the one you chose; until you choose, it is the routing default (the first ready model of `chat.default`), and failing that the cheapest ready **standard**-tier chat model, then the cheapest small one. It is never the first model in a list: a lineup that lists its dearest model first does not make that the default. A GPU-node model is never picked for you, and a plan engine only when nothing else can answer.

A thread's model is the model for plain chat in that thread. It does not override a flow: to use it instead of the notebook's flow, choose **This thread instead of the flow** when you switch. If a thread's model loses its key or is removed, your default answers instead and the Why panel says so.

The Why panel (`w`) names the model that answered, who chose it, the route a flow took, any flow that was set aside, and any fallback. See [flows](flows.md#changing-the-model-while-a-flow-answers).

## Staying current: the daily model check

Once a day, 60 seconds after NVX Ancile starts, and when the computer wakes from sleep, NVX Ancile reads the live model list of every provider you have a key for (Anthropic, OpenAI, Google, OpenRouter, and DeepSeek, Moonshot, Mistral, xAI and similar providers you added as an endpoint). It does this to keep prices, context sizes and abilities true, to offer new models, and to tell you when a model is going away. What it found is listed under **Settings → Models**.

**What is checked.** Each model's id, its context window and output limit, the abilities the provider reports (tools, images, reasoning, JSON), and whether the provider has deprecated or retired it. Providers differ. Anthropic's list has limits, abilities and retirement dates but no prices. OpenAI's list has ids only. Google's has limits. OpenRouter's has prices, limits and abilities. Z.ai has no model list, so nothing is checked there and the page says so.

**The first check.** Saving a provider's key (in setup or Settings → Models → Accounts and keys) reads that provider's list straight away, in the background, instead of waiting for the next daily run. Two saves close together make one check, and a provider read in the last minute is not read again. A failure is logged and tried again by the daily schedule; it never stops the save.

**The lineup.** See [The lineup](#the-lineup).

**A model that cannot answer.** Right after a key is saved, one cheap model of each line is tried with one token (at most six for a provider, three for OpenRouter), and so is any cheap model you add from the check's list. A dear model (above $1 in or $5 out per million tokens) is never tried on its own, so a lineup with Opus-class and Pro-class tiers costs a few fractions of a cent to check. If the provider refuses a model for good (for example "no longer available to new users"), the model shows **Not available** with the provider's reason, and no picker offers it; a line that was answering with it moves to the newest model of the line that can. A rate limit, an outage or a bad key says nothing about the model and changes nothing. Saving the key again forgets the refusal and tries once more.

**Abilities.** Where a list carries them (Anthropic, OpenRouter) they are used. Google's carries none, so a table by model family fills in what is known (Gemini 2.5 and later: tools, images, reasoning, JSON; Gemma 3: images only). A model of an unknown family is added with no abilities claimed, not with tools by default.

**When.** Each provider is checked when its last good check is over 24 hours old. A failed check is tried again after 1 hour, then 2, 4, 8 and so on, up to 24 hours. **Check now** asks a provider at most once a minute. Only one check runs at a time.

**A key that cannot list models** is not a rejected key. Some keys are allowed to answer but not to list. The page says "This key can't list models" (`models.list_forbidden`), your answers carry on as before, and prices and lists for that provider stay as shipped.

### The lineup

Every provider ships each of its **lines** (a tier family such as Claude Opus, GPT Sol, Gemini Flash or Llama large) with its **current** model and the generation **before** it. Saving a key switches both on, in every tier, dear ones included: you chose to have the whole range. The current generation is a line's newest stable version (a size or variant beside it, such as Gemma 4 31B and 26B, comes with it); the previous is the next version down. A preview joins only a line that has no stable model (Gemini Pro exists only as a preview, so it comes on; Mistral Large 4, in public preview beside the stable Large 3, stays off).

What ships, checked on each provider's own pages on 2026-10-20 (the page is named beside each provider in `config/models.yaml`):

| Provider | Line: current, previous |
|---|---|
| Anthropic | Fable: 5.1, 5. Opus: 5.5, 5. Sonnet: 5.5, 5. Haiku: 5.5, 4.5 |
| OpenAI | Astra: 6 (new, so no earlier model). Sol: 6.1, 6. Luna: 6, 5.6 |
| Google | Argon: 4 (new). Pro: 3.1 preview (the only Pro). Flash: 3.8, 3.6. Flash-Lite: 3.5, 3.1 |
| xAI | Grok: 4.7, 4.6 |
| Mistral | Large: 3 (4 is a preview). Medium: 3.5. Small: 4 (the earlier ones are retired by Mistral) |
| DeepSeek | Pro: V4. Flash: V4.1 (the API serves one generation of each) |
| Moonshot | Kimi: K3, K2.6 |
| MiniMax | MiniMax: M3, M2.7. Fast: M3.1 Flash, M2.7 Highspeed |
| Qwen | Max: 3.8, 3.7. Plus: 3.7. Flash: 3.8, 3.7 |
| Z.ai | GLM: 5.3, 5.2. Flash: 5.3, 4.7. FlashX: 5.3 |

Where a line has one model, the provider's own pages list no earlier one that still answers; none is invented. Names from memory may not exist: there is no Llama 4 Behemoth (Meta announced it and has not released it), no Llama 3.1 405B or Llama 3.2 11B and 90B in OpenRouter's catalogue now, and Gemini 3.7 Flash is deprecated by Google.

**OpenRouter.** One key reaches every company, so OpenRouter's lineup is the same idea across Anthropic, OpenAI, Google (including Gemma), Meta (Llama 4 Maverick and Scout, Llama 3.3 70B and 3.2 3B), Mistral, DeepSeek, Qwen, xAI, Moonshot, Z.ai, MiniMax, Cohere and NVIDIA. Each model in `config/models.yaml` carries a `line:` block (id, name, tier, version, company) because OpenRouter ids carry a vendor and their own spellings. Models whose id ends in `:free` are never shipped: free endpoints may log prompts.

**What the pickers show.** The model picker (`m`), the palette and the flow editor's pickers list each line's current model once ("Latest"), under a heading for its provider (and, inside OpenRouter, its company: "OpenRouter · Meta"). The previous generation waits behind one quiet **Older** row (a submenu in the model picker, a row in the flow picker; typing a search shows older models at once). The model a thread already uses is never folded away. Settings → Models lists each key's models by company with the previous generations under a closed **Older**. `GET /models` marks them `older`, and OpenRouter's lineup models carry `company`.

**What stays quiet.** A saved key does not change where a message goes. `config/routing.yaml` names the models for each task class (`chat.default` starts on `anthropic/sonnet:latest`, `utility` on `anthropic/haiku:latest`), and a model added to the lineup is never put in a chain by being added. A dear tier is never a fallback for a cheaper model you pinned: the [price rule](#pinned-models-and-fallbacks) allows only models no dearer than the pinned one.

**Installs that saved keys earlier.** A lineup is switched on when a key is saved, so an install that saved its keys before a release shipped a lineup would never get it. Once per lineup version (the setting `models.lineup_version`), 90 seconds after start (and again from **Check now**, `POST /models/watch/check`), NVX Ancile: switches on the lineup of every provider with a saved key, leaving alone anything you turned off and turning nothing off; tries with one token each cheap model that is on and has never been tried (a few per provider, never a dear one), so a model its provider refuses (an old Gemini, a blocked Gemma) says so; and moves a line that was pinned to a model that turned out unavailable onto the newest model of the line that can answer. A try that could not be read (offline, a limit) is repeated five minutes later, and on the next hourly check, up to three times.

### Where prices come from

1. The provider's own live price, when its list has one (OpenRouter).
2. OpenRouter's public list, for direct providers whose lists carry no price (Anthropic, OpenAI, Google, DeepSeek, Moonshot, Mistral, xAI, Qwen, Z.ai, MiniMax). A model is matched by vendor and name, lowercased, with dots turned into dashes and any date at the end removed. Only an exact match counts, so a model that is merely similar never borrows a price.
3. The prices shipped in `config/models.yaml`, which carry a date (`prices_as_of`) shown beside them.

A live price replaces the shipped one for costs and for Usage. When one differs from what was in use, a **Price** change shows the old and new price per million tokens. The setting **Check prices against OpenRouter** (on by default) turns step 2 off. When it is off, OpenRouter's list is never fetched unless you have an OpenRouter key, and prices from OpenRouter already stored are dropped so the shipped ones apply again.

**Privacy.** The price lookup fetches OpenRouter's public list with no key and nothing about you. Your provider keys are sent only to that provider's own address, to read its model list. Keys and responses are never logged.

### Off-peak prices

A model's `price` can carry an `off_peak` block: a second set of rates that applies inside weekly windows, in UTC (no daylight saving), and the normal `price` at every other time. Each window lists weekdays (`mon` to `sun`) and a `from` and `to` as `HH:MM`, from the start up to but not including the end; `24:00` ends a day, and a window never crosses midnight (write two). A rate the off-peak block leaves out keeps the normal one. DeepSeek charges half price outside 01:00 to 04:00 and 06:00 to 10:00 UTC on Monday to Friday, so its off-peak windows are every other hour plus Saturday and Sunday; Chinese public holidays are also off-peak and are not modelled. Every call is priced at the rate in force when it began, and the receipt shows the rate that applied. A live price that comes out lower than the shipped off-peak rate drops the off-peak block, rather than make off-peak dearer than normal.

### Lines and tiers

A **line** is one family of a provider's models that gets newer versions, such as Claude Opus, Claude Sonnet, GPT, GPT mini or Gemini Flash. Each line has a tier:

| Tier | Examples |
|---|---|
| Best | Claude Fable and Opus, GPT Astra, Gemini Argon and Pro, DeepSeek Pro, Kimi, Grok, GLM, Qwen Max, Mistral Large |
| Balanced | Claude Sonnet, GPT Sol, Gemini Flash, Qwen Plus, Mistral Medium |
| Fast | Claude Haiku, GPT Luna, Gemini Flash-Lite, DeepSeek Flash, GLM Flash, Qwen Flash, Mistral Small |

A line's id is `<provider>/<line>`, for example `anthropic/opus`, and its alias is `anthropic/opus:latest`. The alias works anywhere a model id does: in routing chains, a thread's model, a flow step, an automation or a persona. It answers with the line's **current model**. Before any check, that is the newest stable model in your model list. A dated snapshot such as `gpt-5.5-2026-08-01` is the same version as `gpt-5.5`, never newer, and the undated id is preferred. A preview, experimental or beta model is never the newest stable one.

An answer records the model that actually answered. The message keeps the alias you asked for as the model you requested, so the Why panel can say "asked for Claude Opus (latest), answered by Claude Opus 5.5".

A model that matches no line (an unknown name) can still be offered as new and added, but it is never followed.

### Tiers

Every model has a tier, so a task can say what it needs ("a small model", "a standard one from another company") and Core finds the best ready model for it in any provider. You never have to list models by hand for that to work.

| Tier | Meant for | Examples |
|---|---|---|
| Frontier | Long, mission-critical or hard work | Claude Opus, GPT Astra, Gemini Pro |
| Standard | Checking numbers, dates and citations; ordinary reasoning | Claude Sonnet, GPT Sol, Gemini Flash |
| Small | Titles, summaries, memory, ordinary claims | Claude Haiku, GPT Luna, Qwen3 14B |
| Tiny | Obvious claims and quick sorting | GPT nano, Gemini Flash-Lite, a 3B local model |

Core stores them as `best`, `balanced`, `fast` and `tiny`; `models.yaml` and `routing.yaml` accept either set of names. The mapping is `best` = Frontier, `balanced` = Standard, `fast` = Small, `tiny` = Tiny. `GET /models` returns the stored word in `tier` and the plain word in `tier_label` (`frontier`, `standard`, `small`, `tiny`) on every model. A model's tier is worked out in this order, and Settings → Models shows it quietly beside the model with where it came from:

1. **Set by you.** `tier:` in `models.yaml`, or the model's menu in Settings → Models (Tier). "Work it out again" removes it.
2. **Its line.** Opus is frontier, Sonnet standard, Haiku small; nano and Flash-Lite are tiny. An OpenRouter id such as `anthropic/claude-sonnet-4.5` is read through its company's rules, and a `line:` block in `models.yaml` wins.
3. **Its size**, when the name carries one: 10B or less is tiny, up to 40B small, above that standard. A mixture of experts counts its active size, so `qwen3-30b-a3b` is tiny. A name with `mini`, `nano` or `lite` and no size is tiny.
4. **Its price**, per million output tokens: $15 or more frontier, $2 standard, $0.25 small, below that tiny. Free models have no price to read.
5. **Not known**, which is small. A guess is never frontier except by price.

A task asks for a tier with `want` in `config/routing.yaml` (`tier`, `floor`, `distinct_family`, `needs`). Core takes ready chat models that have what the task needs, orders them by how close their tier is, then by price (a Claude Code plan engine goes after paid keys at the same tier, because its limit is shared with your own work), and widens in a fixed order instead of failing: another family, then one tier up or down, then any ready chat model. It says where it settled for less. Models listed in `chain` are tried first. The only failure is no ready chat model at all, which says to add a key in Settings → Keys (`routing.no_chat_model`). A `floor` is never crossed.

### What NVX Ancile learns (IL1a)

NVX Ancile keeps a record of how each model, helper model, tool and connected tool server has done for you, and uses it within a tier. Counts and scores only, never what was written (DESIGN.md §11.7, `packages/contracts/src/signals.ts`).

- **What is counted:** a fact check of an answer passed or failed; you asked again (regenerate) or edited your question; you picked another model (an override, counted for the model you chose); a helper model's pick held up, or you routed or asked again within ten minutes; a judge's verdict held up (it found a problem and you asked again) or was overturned (it sealed an answer you then did not keep); a tool or tool server worked or failed; how long each call took and what it cost. Thumbs-down has no control yet, so nothing counts it.
- **How it is used:** when a task says what it wants (`want` in `config/routing.yaml`: small jobs, fact checks), models of the same tier are ordered by your payment order, then by their record, then by price. A record counts only once it has 20 outcomes; before that, its tier and published price decide, as they always did. A pin (a model you or the task named) always goes first.
- **Fading and limits:** each count halves every 30 days. One day adds at most 8 of one kind for one model and task, so one bad day cannot sink a model. Test notebooks ("Live tests (safe to delete)"), live test runs and Flow lab trials are not counted.
- **Private notebooks:** what is learned in a private notebook stays in that notebook unless Settings › Privacy and permissions › Private notebooks › Share what NVX Ancile learns is on. Every other notebook counts both for itself and everywhere.
- **Trying others:** about 3% of routine work (small jobs and ordinary fact checks, never a critical one, never in a private notebook, at most 20 a day) goes to another model of the same tier with the least record, so a model routing stopped picking still gets a fair chance. The answer's receipt says so.
- **A model that changed:** when the daily model check sees a model's window or abilities change under the same id, its record starts again: the old record described a different model.
- **Where to see it:** Settings › Models › What NVX Ancile has learned lists each record, where each number came from, and Reset per model. The receipt of an answer has one line on the model's record. In Keystone, "which model is best" (or "best model for fact checks") answers with the records.

### How NVX Ancile saves effort (RF1a)

Three things act on what NVX Ancile already records (DESIGN.md §11.8). Ideas and thresholds from TokenEconomizer (Apache-2.0, see NOTICE.md).

- **The stuck check.** When an answer keeps hitting the same kind of failure, even through different tool calls (the same error once file paths and numbers are set aside), or fails 8 times in 18 calls, NVX Ancile checks whether it is going round in circles. A free check comes first; then, at most every 5 to 20 calls, a small helper model is asked (it sees only counts and tool names, never your words or the output). At 70% sure, the answer gets one short note asking it to step back and try a different approach, and you see a quiet line saying so. If it is still stuck after that, you are told, and the answer carries on: it is never stopped on a guess. An unsure check leaves it alone. In a private notebook only a helper model on this computer is asked. The check's own calls show in Usage as "Efficiency checks". The repeated-call stop (the same call failing three times) is still there as the backstop.
- **Lean context.** In a notebook, a tool that has gone unused for 10 prompts across 2 threads, or in 5 threads, is left out of new threads (three times that for a tool that changes things; files, the terminal, sources and memory are never left out). It waits until the notebook has rested an hour, so a warm prompt cache is never thrown away, and an existing thread never changes. find_tools still finds a left-out tool, and using it brings it back. In Auto this happens by itself, with Undo; in Balanced and Manual, and in any private notebook, it is proposed (`/notebooks/:id/lean-context`). The answer's receipt says which tools a thread started without and the tokens that saved.
- **The value map.** Settings › Models › Spend and limits › Value by model: one dot per model and effort level, time per task across, cost per task up (as billed, cache reads and off-peak prices included, each answer at the price of its day), and a ring for how often answers were kept. A hollow dot has fewer than 10 tasks and suggests nothing yet. Tasks are compared by length. Test notebooks, live tests and Flow lab trials are left out; private notebooks are counted on this computer.

### Follow latest

Each line has **Follow latest**, off until you turn it on. When it is on and a newer stable model appears:

1. NVX Ancile sends a **test call** through the normal model path: "Reply with the single word: ready", at most 16 tokens, no tools, with 30 seconds to answer. The call is billed like any other.
2. If it comes back with some text and no error, the line moves to the new model. The new model is added to your list, and the change shows in the feed.
3. If it fails, the line stays where it is, the page says why, and the check is tried again at the next daily run.

Following never goes to a preview. With Follow off, a newer model is only offered. You can always choose a model of the line yourself (**Use this one**): that moves at once, with no test call, and previews are allowed because you chose it. **Go back** returns to the model the line used before its last move, and a second **Go back** returns again.

### Retirements

When a provider marks a model deprecated or retired, a **Retired** change says so. A model that is missing from three successful checks in a row is treated as retired too. A retired model stays in your list, and its id keeps working: a call to it is answered by its line's current model, with a note. If the line's current model is the retired one, the line moves to the newest stable model of the line (after a passing test call, when you are following). Nothing is ever deleted.

### New abilities

Models also gain abilities over time. When a model you have gains or loses an ability NVX Ancile uses, a **Capability** change says so and the live list is used from then on. When it gains one NVX Ancile does not use yet (reading PDFs, say), a separate change says that, so you know without anything being switched on.

### Changes and the first check

Changes are kept as a feed of the newest 200. Seen ones older than 30 days are dropped. A provider's first check records every model quietly and only mentions the newest stable model of a line you already use, so adding a key does not open with a hundred "new" models. OpenRouter's list never offers new models: the catalogue in **Add a model** does that.

### Free models (FR1)

Free models appear, change their limits and vanish every week, so the same daily check keeps one list of them: **Settings, Models, Spend and limits, Free models**. It reads OpenRouter's public list (models priced at zero) and models.dev (the same), adds each provider's official free tier from a table that names the page and the day it was read, the models on this computer, and the plans you already pay for. It sends this computer's address and the app's name to OpenRouter and models.dev and nothing else; **Check every day** turns it off.

Each row shows what the offer allows (a figure the provider's page does not give is "not stated", never a guess), the window of the free variant, a badge for how the provider treats what you send (not kept, kept up to 30 days, may be read by people, may train on it, or unknown, which counts as may train), and since when it has been listed. Details give the end date when one is known, the terms page and the offer page with the day each was read, and who listed it. NVX Ancile keeps its own first and last seen dates, because neither OpenRouter nor models.dev records them.

An offer is **usable** only when the provider's own answer backs it (OpenRouter's list for its own models, or the provider's page in the table) or two outside sources agree; models.dev alone leaves it **waiting for a second source**. When a provider's own list prices a model, that wins over models.dev. If an offer's terms get worse, or a limit gets tighter, it is **paused** until you press **Use it again**. A model whose name imitates another maker's (a "Claude" from a host that is not Anthropic) is **quarantined** and stays out of use. A model with no named owner is marked, and an offer that only works inside another company's app, such as OpenCode's free tier or GitLab Duo, is never listed. A paid plan that models.dev lists at zero per token because the plan includes it (a Token Plan, a Coding Plan) is not a free offer and is left out, and a provider running on this computer is left to the local models. A private notebook uses only models on this computer, so none of these reaches it. An offer that is no longer listed stays for 30 days as "no longer listed".

**Routing reads this list (FR1b).** A model you have added that is priced at zero and that the list knows (an OpenRouter model whose id ends in `:free`, say) is judged by the list every time a chain is built: only a **usable** offer is used. A paused, quarantined, waiting or no-longer-listed offer is left out, as is one whose free version holds fewer tokens than the request needs, and a private notebook never gets a cloud offer or a model with no named owner. When the offer that would have answered is left out, the thread says so in one sentence, and the Why panel of that answer names who answered instead. Until the first check has finished nothing is judged, so routing is as it was. A model that is not a free offer (a paid model, a model on this computer) is not the list's to judge.

If a free offer answers "not found" or "no endpoints" in the middle of a request, or says its free quota is used (a 429 that asks for more than ten seconds, or says so), the request moves to the next model in the chain, once, and the offer is marked **Stopped answering** or **Out of quota** in the list. A marked offer is left out of the next requests, and the next check (brought forward, but never more than once an hour) looks at it again: a quota mark ends at the time the provider gave (an hour when it gave none), and a "stopped answering" mark ends when the provider's own list still names the offer. A short rate limit, a server error and a stop are not marks. When a free offer wrote an answer, the Why panel says "a free offer" with the provider's data terms as they were when it answered. Nothing adds a free offer to a chain you did not build, and nothing picks a free model for you: that is the Free choice (FR2).


## Your own model list

For any OpenAI-compatible gateway, **Add a model, Your server, Import a model list** takes JSON in the OpenRouter shape (`{ "data": [ { "id": "...", "pricing": { "prompt": "0.000001", "completion": "0.000002" } } ] }`, or a bare array). Check it first; nothing is added until you pick entries. Each entry is checked on its own and says what is wrong in a sentence. A file that is not JSON says the line and column. A repeated id counts once. An entry with no price can be added; its cost shows as unknown, never as free.

Prices from a list show as **From your list**. They are not used for spending limits or caps until **Check the prices** confirms them against the gateway's own list or the OpenRouter catalogue; until then a limit counts such a model at the dearest rates in common use, so a wrong low price can only make a limit trip early.

## Will it fit

Before you download a local model the download dialog says **Fits**, **Tight** or **Won't fit** for each precision, with the numbers, and suggests the most precise one that fits. **Compute, Will a model fit a GPU?** does the same for a pod: model size, precision, card and number of cards. A card's own memory counts in full. Apple silicon and an integrated card share the computer's memory, so only part of it counts (two thirds to three quarters on Apple silicon, half on an integrated card, 80% on the processor alone), less what loaded models hold. These are estimates: weights plus room for the window and the runtime.

## Every route priced

One model can be reached directly, through OpenRouter, or through Hopscotch (`https://api.hopscotchlabs.ai/v1`). **Routes and prices** in Settings → Models lists each way with its price per million tokens in and out, the gateway's fee on top, where the price came from, and whether the gateway lists the name now. Names are read from each gateway's `/v1/models` with your key. Two routes are the same model only when a rule says so (the maker's own name, or a table of names read from a listing), never by a guess. **Use this route** pins one; **Let NVX Ancile choose** goes back to the cheapest that works. Hopscotch counts as cloud for private notebooks.

## Background jobs (SK1)

Work NVX Ancile does without being asked has one row each in Settings › Models › Background jobs: **Search bar answers**, **Fact check**, **Thread titles**, **Memory learning**, **Triage and decisions** and **Web lookups**. Each row shows the model or route it uses now and lets you choose.

- **Automatic (by tier)** is the default, and it is the routing described under Tiers above, unchanged. The row names the model it is picking and says what it aims at, and when the signal layer has a record for that model on that kind of work it adds that line, in the words of the answer's Why line.
- **A tier** replaces the job's own aim. For a fact check it moves the whole ladder the check climbs (obvious claims low, numbers and dates higher, a step up on doubt) by the distance from Standard, so Small checks one tier lower everywhere.
- **A model** is tried first, with the same "no dearer than the pick" fallback any pick has. A model that is not ready is skipped, and Automatic answers until it is back: a job never stops because of a choice.
- **Triage and decisions** and **Web lookups** take a route instead: the decision route, or the model route for a lookup, tried first. Privacy, free allowances and daily caps still apply.
- **Search bar answers**: the model that answers a question typed into the search bar (Ctrl+K) and draws its card. Automatic uses a fast, cheap model that can draw cards; choose a tier or a model for better answers and cards at a higher cost. A private notebook still uses only models on this computer. Each answer names its model, and **Change model** beside the name opens this row.
- **Thread titles**: while Automatic, a new thread is named from the first words of its first message and no model is called. Choose a tier or a model and that model writes a short title instead; a name you typed is never replaced. "Name new threads" in Automations still switches naming on or off.

The choice is held in Core (`jobs.models`), changes are recorded and can be undone, and only the paired browser can make them, because a job's model decides which provider sees your text. Task classes: `utility.keystone`, `factcheck.verify`, `utility.title` and `utility.memory` (the last three fall back to the `utility` class, so a chain you saved for Utility is still what Automatic follows).

### Cheaper turns (RF1b)

- **Planned compaction.** A long thread is summarised when that costs less than carrying it, not only near the end of the window. The moment is worked out per model: summarising pays once rounds x (before - after) is more than K x after, where K is the model's cache write price over its cache read price (1 with no cache price). It never waits past 60% of the window, is not planned when the summary would cost more than 50 cents, and after one the next waits four turns and a quarter of the line in new tokens. The summary is added to the earlier one and the old branch is left alone. A private notebook summarises with models on this computer only. Switch: Settings, Models, Spend and limits, Summarise long threads early.
- **Project facts.** A command that worked in three threads (for facts about code, three threads that edited different files) is proposed as a memory lesson with a check and two cited threads. One failure outweighs five successes, and a command fact retires after two failures in a row. A lesson reaches a model only while it held in at least 40% of at least 4 threads that touched it. Auto applies it with Undo; Balanced and Manual propose it; a fact from a page, mail or a source is only ever proposed. Switch: Learn project commands.
- **Plan, Build, Review and Budget.** Settings, Models, Spend and limits, Cheaper routes. Three pills, each with a model and how it is billed; a stuck builder is handed to the reviewer. Budget points fact check, titles and memory learning at cheap tiers, and Undo puts them back.

### Off-peak, the weekly card and earlier turns (RF1c)

- **Wait for off-peak hours.** An ask or flow automation you marked to wait stays due through a provider's published peak hours and runs once when they end, never more than 12 hours late. Run now, anything urgent and built-in jobs never wait, and a provider that publishes no hours is not covered. The rules are in `contracts/retro.ts` (`OFF_PEAK_RULES`) with the day each was read and where; the receipt already shows the off-peak price a call was billed at.
- **What I'd change.** Settings, Models, Spend and limits. Once a week, rules over your own answers suggest a few changes with the numbers behind each: summarise long threads early, put background jobs on cheap models, and advice about a model that is often corrected. Under 10 tasks, nothing. Test notebooks, live tests, Flow lab trials and private notebooks are left out. Accept applies one (in Auto, a safe one is applied for you); Undo takes it back; one that turns out worse after 10 tasks is rolled back and not offered again. No model is asked, so it costs nothing.
- **Earlier turns.** After a long thread has been summarised, a message that points back finds the matching old turns again from short fixed-length snapshots, without a model and without resending the thread.
- **The stuck check, and a restart.** The same call that worked, repeated with nothing changed, and A, B, A, B cycling now count as repeats unless you asked for a retry, a watch or a poll. After a crash, a step is run again only if it is a read or idempotent (a whole-file write); any other tool is checked with a read or the person is asked.
