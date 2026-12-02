# Error codes

Every error from every service has the same shape (`packages/contracts/src/errors.ts`): a stable dotted `code`, a plain `title`, what happened (`detail`), what to do (`hint`), whether retrying can help, the trace id, and any attempts made. The interface shows `title`, `detail` and `hint`, with **Copy debug info** for everything else.

Rules for new codes:
- Add the code here in the same change.
- The title says what happened, in one sentence, without apologising.
- The hint names a concrete action and where to do it.

## Catalogue

### Requests

| Code | HTTP | Title / hint |
|---|---|---|
| `request.invalid` | 400 | "That request isn't valid." / Names the field and what was expected. |
| `request.unauthenticated` | 401 | "Sign in to continue." / Enter your passphrase. |
| `request.not_found` | 404 | "That doesn't exist." / It may have been deleted. |
| `request.conflict` | 409 | "This changed while you were editing." / Review both versions and choose. |
| `request.rate_limited` | 429 | "Too many requests at once." / Wait a moment; Ancile retries by itself. |
| `request.cross_origin` | 403 | "This request came from another site." / Open NVX Ancile from its own address; add another origin to `ANCILE_ALLOWED_ORIGINS` if you serve the Cockpit elsewhere. |
| `request.unsupported_type` | 415 | "Ancile only accepts JSON here." / Send the body as `application/json` with a matching Content-Type header. |
| `request.too_large` | 413 | "That request is too large." / Send less at once: the limit is 25 MB. |
| `not_implemented` | 501 | "<Feature> is not built yet." / Names the release it arrives in. |
| `auth.local_key_required` | 401 | "This browser or tool is not connected to NVX Ancile." / In a browser, run `pnpm pair` in the NVX Ancile folder, or open the desktop app. A script sends its install key as `Authorization: Bearer <key>` (the key is in `local-api.key` in the data folder). Raised for every `/api/v1` route when the request carries no key or session, a wrong key, or a session from another install; `error.detail` says which. The Cockpit answers with its "Connect this browser" screen (docs/api.md, Calling the API). |
| `auth.browser_session_required` | 403 | "Only the paired browser can do that." / Answer approvals and change permissions, scopes or privacy in the NVX Ancile app. A script with the install key can read and work, but cannot answer for you. Raised when the key alone reaches a route that decides what an agent may do (the table in docs/api.md), or a change to one comes with no `Origin`. |
| `auth.session_replaced` | 401 | "This browser needs to be connected again." / One time only. Run `pnpm pair` in the NVX Ancile folder, or open the desktop app, then confirm in a window that is already connected (or in the terminal, if none is). Earlier versions made a browser's sign-in from the install key, so any program that could read the key file could make one; those are no longer accepted. Each refusal is counted, written to the guard's list (`session`, `old_cookie`) and shown as a notice, because it is either your own browser, once, or a program trying to act as you. The Cockpit's "Connect this browser" screen says why. |
| `auth.pairing_in_browser` | 403 | "A browser is already paired." / Confirm the request in NVX Ancile, in the browser or desktop window that is already connected. The terminal may confirm a pairing only while nothing is paired, so a program that holds the key cannot approve its own. |
| `pairing.not_found` | 404 | "That request is gone." / It was answered, or it waited its two minutes. Ask again from the browser you want to connect (`pnpm pair`). |
| `auth.service_token` | 401 | "This endpoint is for Ancile services only." / Check that `ANCILE_SERVICE_TOKEN` matches across services. |
| `http.unexpected` | any | "The server answered <status> without an explanation." / Copy the debug info and check the logs for this trace. The Cockpit's words for an error answer with no error body. |
| `cockpit.offline` | none | "<What> could not be loaded." / NVX Ancile is not answering. Check that it is running, then try again. The Cockpit's words when Core never answered a read; a panel shows it with Try again, never an empty list (docs/ux.md). |
| `cockpit.link_unavailable` | none | "You can’t open this link." / What it points to is private, outside your access, or gone for good. NVX Ancile doesn’t say which, so nothing about it is shown. Ask whoever sent it, or search for what you need. The Cockpit’s words for a link to a thread or notebook that Core answers "not found" or "not allowed" to, when it is not in Recently deleted. It never carries the object’s id or name, and a "not allowed" answer is never looked up in Recently deleted. A link to something that *is* in Recently deleted is not an error: the page shows its entry with Restore (`apps/cockpit/src/shell/LinkGone.tsx`). |
| `cockpit.load_failed` | none | "<What> could not be loaded." / Try again. If it keeps failing, copy the debug info and report it. An answer the Cockpit could not read; what went wrong goes only into the debug info. |

### Providers and models (Gateway)

| Code | HTTP | Title / hint |
|---|---|---|
| `provider.auth_failed` | 502 | "<Provider> rejected the API key." / Update it in Settings → Models → Accounts and keys → <Provider>. Only raised when the provider answers 401 or 403 with a body that sounds like authentication (or a bare 401); a 403 that is throttling or quota is not a bad key, and a signal the research could not confirm is never proof of one (gateway/provider-errors.ts); any other failed key test is `provider.unavailable`, with the provider's own explanation (the key scrubbed out) in `detail`. |
| `provider.no_credit` | 502 | "<Provider> says your account is out of credit." / Top up at <Provider>, or pick another model. Raised when the provider's own words say so, whatever the HTTP status: a 402 (DeepSeek, OpenRouter, Google prepaid, Together, Cerebras, Anthropic `billing_error`), a 429 with a code (OpenAI `credit_balance_exhausted`, `*_spend_limit_exceeded`, `insufficient_quota`; Kimi `exceeded_current_quota_error`; Z.ai 1113 and the plan limits 1308 to 1321), a 400 (Anthropic spend limit, Qwen `Arrearage`) or a 403 (Qwen `AllocationQuota.FreeTierOnly`). Some shapes keep the code but change the title and hint, because the fix is not "top up": Anthropic's tier spend cap (a 429 `rate_limit_error` with `details.error_code` `enforced_spend_limit_reached` and no `retry-after`: "has stopped requests at your monthly spend cap", never retried, resets 00:00 UTC on the 1st), a limit you set yourself (a 400 "You have reached your specified API usage limits") and a billing problem (a 402); Z.ai 1113, whose hint also says a Coding Plan key used from a tool the plan does not cover is reported the same way, and 1310, 1316 and 1317 (the plan's caps: wait, the plan never draws on the balance); MiniMax 2056 (the plan's window is spent: wait, a plan key never spends the pay-as-you-go balance); OpenRouter 402 (a balance below zero blocks free models too; a 402 whose reason is `in_flight_budget_exhausted` is transient instead). Kimi's out-of-balance and rate-limit errors are both 429: `error.type` tells them apart. Permanent for that provider: it is not retried, and the chain moves to the next model at once. A key test that hits it saves nothing. |
| `provider.credit_exhausted` | 502 | "Your plan's monthly API credit is used up." / It renews at the start of the next cycle. Until then this model is skipped: pick another, or buy credit in the Claude Console. Raised instead of `provider.no_credit` only on an Anthropic key that is marked as drawing on the plan's monthly credit (Settings → Models → Accounts and keys → Anthropic), and for a Claude Code session or model run on that key (`claude-code/<model>@credit`) whose result says the credit balance is too low. Anthropic documents HTTP 402 `billing_error` for billing problems (platform.claude.com/docs/en/api/errors); the "credit balance is too low" wording of a 400 `invalid_request_error` is read as a spent credit only on a marked key. A tier spend cap (429) and a limit you set (400) are documented and are never read as the credit running out. Permanent: never retried, the chain moves on and the answer's fallback note names it. It marks the credit spent until the cycle ends, or until you save the credit settings again (for example after buying credit). |
| `provider.wrong_region` | 502 | "<Provider> says this key is for another region." / Names the other regions ("Try China (Beijing)"): change the region beside the key in Settings → Models → Accounts and keys. Moonshot, MiniMax, Qwen and Z.ai keys only work in the region they were made in. Raised when the body says so, and for OpenAI's "country, region, or territory not supported" (then the hint says to use another provider). A wrong-region 401 on those providers is otherwise `provider.auth_failed` with a hint about the region. Kimi's international (`platform.kimi.ai`) and China (`platform.moonshot.cn`) keys are separate. The Alibaba Token Plan is sold in the Beijing region only and the free quota applies to Singapore only. |
| `provider.model_not_permitted` | 502 | "<Provider> says this key can't use <model>." / Pick another model, or check that your plan or project at the provider includes it. For Anthropic 403 `permission_error`, Qwen `Model.AccessDenied`, Z.ai 1311 (the plan lacks the model, sent as a 429) and Kimi's 404 for a model you may not use. OpenRouter "All providers have been ignored" (or "No allowed providers are available") has its own words, because the fix is a setting: "Your OpenRouter privacy settings block every provider for this model" / "Allow a provider in your OpenRouter privacy settings (openrouter.ai/settings/privacy), or pick another model." A model refused this way, on a test or on a real call, becomes unavailable for this account: it is left out of every routing and fallback chain with the provider's words and that hint, and is tried again with one token when a key is saved and once a day. |
| `provider.model_not_offered` | 502 | "<Provider> accepted the key, but <model> isn't offered to it." / The key was not the problem, and nothing was saved. The provider does not serve that model to this key: check that your plan or project there includes it, or add another model in Settings → Models, then test again. Raised by a key test when the provider answers 404 or says the model is not found or not supported (Google: "models/… is not found for API version v1beta, or is not supported for generateContent"). Where the provider's own model list can be read with the key, that list is used instead, so a model it does not offer is only left off and the key is saved. |
| `setup.no_test_model` | 422 | "NVX Ancile has no <Provider> model to test the key with." / The provider has no way to check a key without a model (its model list is public, missing or undocumented) and none is configured for it. Add a model for it in Settings → Models, then test again. Nothing is saved. |
| `provider.workspace_needed` | 400 | "Anthropic needs to know which workspace this key bills." / A personal key (`sk-ant-usr-`) is not tied to a workspace: copy the workspace's ID (`wrkspc_…`) from the Claude Console, Settings → Workspaces, and paste it beside the key. Raised before any call when a personal key comes without one, and when Anthropic itself asks for the `anthropic-workspace-id` header. Nothing is saved. |
| `provider.unavailable` | 503 | "<Model> is unavailable." / Ancile fell back where it could; check Health for the provider's status. In a key test it reads the failure three ways, each with the provider's own explanation (key scrubbed) below: "<Provider> didn't answer the test" with "Check your connection" only for a real network failure (no DNS answer, a refused or dropped connection, a timeout); "<Provider> turned the test down" when it answered with a refusal that is not a bad key, no credit, a wrong region, a rate limit or a missing model; and "<Provider> had a problem answering the test" for its own 5xx. Nothing is saved. |
| `provider.refused` | 502 | "<Model> declined to answer." / Another model answered if one was available. Rephrase, or pick a model in the switcher. |
| `provider.context_overflow` | 413 | "This conversation is too long for <model>." / Compact it, or switch to a model with a larger window. |
| `model.context_truncated` | (warning) | "This local model only read part of the conversation." / Sent as a `warning` event, once per thread and model, when Ollama reports reading far fewer prompt tokens than were sent. Raise the model's context length in Ollama, or choose a model with a larger window. |
| `model.chain_exhausted` | 503 | "No model could answer." / Each attempt and its reason are listed. Check your keys and Health. |
| `model.not_configured` | 422 | "<Model> isn't set up." / Add a key in Settings → Models. |
| `model.not_chat` | 422 | "<Model> can't answer messages." / It is an embedding or rerank model; pick a chat model in the model switcher. |
| `model.gone` | 409 | "<model> is no longer available." / It was removed or renamed; pick another model and send again. Raised when a message, edit or regenerate names a model that is no longer in the list. `error.context` has `model_id` and `suggested_model` (the thread's model, else the default route's first), and the Cockpit offers a model picker on the error, preset to it. |
| `model.unknown` | 404 | "There is no model called <id>." / Check the id in Settings → Models, or pick a model from the switcher. Raised when a message, edit or regenerate names an id that Ancile has never listed (a typo, or a model from another install); a model that was listed and then removed is `model.gone`. `error.context` has `model_id` and `suggested_model`. |
| `model.pinned_unavailable` | (run error) | "<Model> could not answer." / Says why in plain words (the provider's own text is in the attempts, not here; a dropped connection reads "had a temporary problem"). A model you chose falls back only to models no dearer than it, searched across every ready chat model (docs/models.md, Pinned models); none could answer, so the turn stopped. The error carries `options` (up to three models, the cheaper untried ones first, with their prices) and the Cockpit shows each as **Try with <model>**, beside **Pick another model** and **Try again**. |
| `model.exists` | 409 | "<id> is already in your models." / Edit the one you have, or remove it first. |
| `model.not_custom` | 409 | "<Model> comes from models.yaml." / Only models you added in Settings → Models can be edited or removed; you can still switch it on or off and change its colour. |
| `model.from_ollama` | 409 | "<Model> comes from Ollama." / It is listed because Ollama has it pulled (docs/models.md, Ollama). To take it off the list, remove it in Ollama (`ollama rm <name>`); you can still switch it on or off and change its colour. Raised when a model found in Ollama is edited or removed. |
| `model.needs_base_url` | 400 | "An OpenAI-compatible model needs the server address." / Give its base URL ending in /v1, for example https://abc123-8000.proxy.runpod.net/v1. |
| `models.list_forbidden` | 502 (shown on the provider's check) | "This key can't list models at <host>." / The key still works for answers. Prices and new models for this provider stay as shipped. A key allowed to list models, or a different key, turns the daily check on. Never reported as a rejected key. |
| `models.list_unavailable` | 502 (shown on the check) | "<Host> did not give its model list." / It answered with an error or was busy (429, 5xx). NVX Ancile asks again later: after 1 hour, then 2, 4, 8, up to 24. |
| `models.list_failed` | 502 (shown on the check) | "The model list from <host> could not be read." / Check your connection, or the address in Settings → Models, then Check now. Asked again later. |
| `models.check_too_soon` | 429 | "<Provider> was checked a moment ago." / Each provider can be checked once a minute (POST /models/watch/check). |
| `models.line_model_not_in_line` | 400 | "<id> is not a model of <line>." / Pick one of the models listed for the line (PUT /models/lines/:provider/:line, `use`). |
| `models.line_no_previous` | 409 | "There is no earlier model to go back to." / A line remembers the model it used before its last move; it has not moved yet. |
| `routing.task_class_unknown` | 404 | "There is no task class called <class>." / Pick one of the task classes listed in Settings → Models. |
| `routing.chain_empty` | 400 | "A chain needs at least one model." / Add a model before saving, or reset the chain to its default. |
| `routing.model_unknown` | 400 | "<id> isn't one of your models." / Add it in Settings → Models first, or pick a model from the list. |
| `model.not_endpoint` | 409 | "<Model> is not on your own server." / Only OpenAI-compatible models have an address and a key to change in Settings → Models; provider keys live in Settings → Models. |
| `model.secret_missing` | 422 | "No key called <name> is stored." / Check the name, or paste the key itself instead. |
| `model.restore_expired` | 410 | "Too late to undo that removal." / Undo works for ten minutes, and not across a restart; add the model again from Settings → Models. |
| `model.catalogue_failed` | 502 | "Could not list the models <source> offers." / For OpenRouter, check your connection (you can still add a model by its id); for a server, check the address, key, and that it answers GET /models. |
| `local_model.not_managed` | 409 | "<model> was not loaded by NVX Ancile." / Only models listed in Settings → Models can be unloaded or kept from Loaded now. Use Ollama itself for the rest. |
| `local_model.ollama_silent` | 503 | "Ollama is not answering." / Open Ollama (or run `ollama serve`), then try again. Raised by Unload and Keep loaded; the Loaded now strip itself just hides. |
| `import.too_large` | 413 | "That file is too large to import." / Imports hold up to 300 MB. Open the export's zip and bring in conversations.json on its own, or export fewer conversations. |
| `import.unreadable` | 422 | "That file is not a chat export." / Pick conversations.json from your ChatGPT or Claude export (or the .zip it came in), or the chats file Open WebUI exports. |
| `import.unknown_format` | 422 | "NVX Ancile does not recognise those chats." / It reads exports from ChatGPT, Claude and Open WebUI. Check you picked the conversations file. |
| `import.empty` | 422 | "That file has no conversations." / Export again from the tool, then pick the new file. |
| `import.zip_no_chats` | 422 | "That zip has no conversations in it." / Pick the zip the export came in, or conversations.json from inside it. |
| `import.not_found` | 404 | "That import does not exist." / Start a new import. |
| `import.failed` | (job) | "The import stopped part way." / Start it again with the same file: conversations already brought in are skipped. Shown on the import, not as a response. |
| `local_model.unknown` | 404 | "That model is not in the list of local models." / Pick one from Settings → Models → Download a local model. |
| `local_model.ollama_missing` | 409 | "Ollama is not installed" (or "installed but not running", or "Ollama at <url> is not answering") / Install it from its official page (never done for you), or open it, then try again. `error.context.ollama` and `download_url` say which. |
| `local_model.no_disk` | 507 | "Not enough disk for <model>." / Says how much it needs and how much is free, and where. Never overridden. |
| `local_model.too_big` | 422 | "<Model> needs more memory than this computer has." / Says how much it needs; pick a smaller model, or start it anyway (`anyway: true`). |
| `local_model.quant_unavailable` | 400 | "<Model> is not offered at <precision>." / Choose one of the precisions listed for it (its `quant_tags` in config/local-models.yaml), or the default. |
| `openrouter.endpoints_unavailable` | 502 | "Could not read this model's providers from OpenRouter." / Check the connection and try again. Only when nothing was saved before: once read, the list is kept for offline use (docs/openrouter.md). Routing never fails on it; it builds without the endpoint exclusions. |
| `openrouter.model_invalid` | 400 | "That is not an OpenRouter model id." / Use the form author/model, for example qwen/qwen3-coder. |
| `local_model.embedder_unavailable` | 503 | "The knowledge service is not connected." / Start NVX Ancile with its knowledge service, then try again. |
| `local_model.download_not_found` | 404 | "That download is not running." / It may have finished before NVX Ancile last restarted. Start it again to carry on. |
| `local_model.pull_failed` | 502 | "The download of <model> stalled" (or "stopped") / Check your connection, then press Resume: Ollama carries on from what it already has. Shown on the download, not as a response. |
| `local_model.pull_refused` | 502 | "Ollama would not download <model>." / Quotes Ollama's reason; check the name or update Ollama. Shown on the download. |
| `local_model.not_verified` | 502 | "<Model> downloaded but Ollama does not list it" (or the embedder did not load) / Start the download again; Ollama keeps what it already has. Shown on the download. |
| `e2e.real_model_blocked` | 403 | "The test profile blocked a call to <model>" (or "blocked Claude Code") / Tests may only use the offline models (`offline/echo`, `offline/test`). Raised in the test profile only (`ANCILE_PROFILE=e2e`), before any network, key or CLI is touched, at the two lowest points a model call passes (`RoutingClient.stream` and `languageModelFor`) and at the Claude bridge and CLI. Allowed: the built-in fake provider and models on the Controller (forced to its fake provider in that profile). Also raised in a live test run (`ANCILE_LIVE_ALLOW` set, `pnpm test:live`, [testing.md](testing.md)): "The live test run blocked a call to <model>", for every model that is not on the run's list, for Claude Code (Mode A and B), and for the direct calls that bypass the gateway (image providers, the Jev reviewers). Not a fallback: the chain stops. Never raised in the everyday stack. |
| `live.cap_reached` | 403 | "The live test cap was reached before a call to <model>" / The run may spend at most the cap (`ANCILE_LIVE_CAP_USD`, default $2). Core adds up what every call billed in this process (`billed_usd`, else `cost_usd`) and refuses a call when that total, the calls still running and an estimate of this one (its whole prompt at the fresh input price plus a full answer) would pass the cap. Nothing was sent. Raised only in a live test run. Not a fallback: the chain stops, and background work that meets it skips. |

### Permissions

| Code | HTTP | Title / hint |
|---|---|---|
| `permission.policy_denied` | 403 | "A policy blocks this." / Names the policy id; edit it in `config/policies/`. |
| `permission.denied` | 403 | "You declined this action." / (Given to the model as a tool result.) |
| `permission.critical_not_rememberable` | 422 | "Critical actions can't be remembered." / Approve this once instead. |
| `permission.scope_too_wide` | 422 | "Careful remembers answers for this thread only." / Choose "In this thread" or "Just this once", or switch to Balanced in Settings → Privacy and permissions. |
| `permission.pattern_too_broad` | 422 | "That pattern is wider than this tool allows." / Choose a suggested pattern or a narrower one. Also when the pattern doesn't cover what was asked, and when editing a saved permission would widen its pattern ("That pattern is wider than the one you granted"). |
| `permission.restore_expired` | 410 | "Too late to undo that revocation." / Undo works for ten minutes after revoking; the agent will ask again next time. |
| `permission.edit_needs_once` | 422 | "Changed arguments can only be approved once." / Choose "Just this once" to run it with your changes, or approve the original. |
| `permission.args_not_editable` | 422 | "This tool's arguments can't be changed." / Approve or decline it as it is. |
| `permission.edited_args_denied` | 422 | "Your changes are not allowed." / Names the policy or your deny; undo the change, or decline it. The approval stays open. |

### Scopes {#scopes}

What a notebook or thread may use (docs/scopes.md). The `scope.*` refusals marked "–" are not HTTP errors: they are the `code` on a gate decision (`via: "scope"`), given to the model as the tool result and shown in the Why view, and what `checkEngineAllowed` returns. The decision log records them as `policy_deny` with the field as the policy id (`scope.network`).

| Code | HTTP | Title / hint |
|---|---|---|
| `scope.widen` | 422 | "A thread can only narrow its notebook." / Names the fields; change the notebook's scope first, or choose less. |
| `scope.private_conflict` | 422 | "A private notebook keeps everything on this machine." / Turn off "Private" for the notebook first. |
| `privacy.denied` | 403 | "This notebook is private, so that stayed on this computer." / Allow it in Settings → Private notebooks, or use a model on this computer. For a floor (cloud models, Claude Code, the web, hosted Auto reviewers) turn off Private for the notebook. Raised by `PrivacyPolicies.require` (docs/privacy.md); the capability is in the context. |
| `decisions.local_url_invalid` | 422 | "That isn't an address a decision server can have." / `PUT /decisions/settings` was given a local server address that does not start with http:// or https://. Use one such as http://localhost:30000. Nothing was saved. |
| `privacy.locked` | 422 | "That cannot be switched on for private notebooks." / `PUT /privacy/policy` named a capability that is a fixed floor, or one that does not exist. Only `decisions_off_machine`, `passive_memory` and `verdict_cache_global` can be switched. |
| `privacy.mcp_remote` | 403 | "The <server> tool server is not on this computer, and this notebook keeps its data here." / Allow that server for the notebook in its privacy settings (`PUT /privacy/mcp/:notebookId`, the browser only), or turn off Private. Raised by the permission gate for an `mcp.<server>.<tool>` call from a private notebook (or a thread that left one) to a server that is not a command on this computer or a loopback address. |
| `privacy.mcp_notebook` | 404 | "That notebook was not found." / `GET` or `PUT /privacy/mcp/:notebookId` named a notebook that is not in this workspace. |
| `scope.engine_not_allowed` | – | "<Engine> is not allowed here." / Change the notebook's or thread's engines. |
| `scope.model_not_allowed` | – | "<Model> is blocked here" or "is not one of the models allowed here." / Pick an allowed model, or change the scope. |
| `scope.data_stays_local` | – | "Nothing may leave this machine here." / Use a local model, or allow data to leave in the scope. |
| `scope.remote_ollama` | 403 | "This Ollama is on another network, so private notebooks can't use it." (a notebook that keeps its data on this computer without being private says "…so a notebook that keeps its data on this computer can't use it") / Point NVX Ancile at an Ollama on this computer or your own network, with a local address such as 192.168.1.20 (`OLLAMA_BASE_URL`), or turn off Private for the notebook. Local addresses are `localhost`, loopback, 10.x, 172.16 to 172.31, 192.168.x, link-local, Tailscale's 100.64 to 100.127, IPv6 private ranges, and names ending `.local`, `.lan` or `.home.arpa`; NVX Ancile never asks DNS what a name points at. |
| `scope.ollama_cloud` | 403 | "This is an Ollama cloud model, so private notebooks can't use it." (a notebook that keeps its data on this computer says "…so a notebook that keeps its data on this computer can't use it") / Ollama runs its cloud models on its own servers. Pick a model you have downloaded to this computer, or turn off Private for the notebook. A model counts as an Ollama cloud model when its name ends `-cloud` or `:cloud` (for example `gpt-oss:120b-cloud`), or when Ollama's details for it carry `remote_host` or `remote_model`. |
| `scope.unproven_local` | 403 | "This endpoint isn't marked as local." / Private notebooks only use models proven to stay on this computer or your network. Open Settings, Models, and choose where it sends prompts. A server you added is a cloud service until you say "Only this computer or my network", and then its address must be on this computer or your network too; an address alone proves nothing, because a gateway or relay on localhost or the LAN can pass prompts on to a cloud service. |
| `scope.private_notebook` | – | "This notebook is private, so only local models answer here" (never Claude Code). / Turn off "Private" if it should. |
| `scope.tool_not_allowed` | – | "<action> is blocked here" or "is not one of the tools allowed here." / Change the scope's tools. |
| `scope.mcp_server_not_allowed` | – | "The <server> MCP server is not allowed here." / Change the scope's MCP servers. |
| `scope.folder_not_allowed` | – | "<path> is outside the folders allowed here." / Add the folder to the scope. |
| `scope.network_off` | – | "The network is off here." / Turn the network on in the scope. |
| `scope.web_search_off` | – | "Web search is off for this thread. Switch it on in Settings, under Web search in answers, or in this thread's quick settings." (or, when the setting cannot be read, "NVX Ancile could not read the Web search setting, so nothing was searched.") / Raised by the permission gate for a call to `web_search` or `read_page` made for a thread or notebook whose Web search value (its own, its notebook's, or everywhere) is Off, or cannot be read. A setting, not an approval: the model is told so and carries on without the web. Recorded as the rule `scope.web_search`. The fact-check's lookups and the search bar follow their own settings. |
| `scope.memory_read_off` / `scope.memory_write_off` | – | "Memory is off here" / "Nothing may be written to memory here." / Change the scope's memory switches. |
| `scope.source_not_allowed` | – | Reserved: retrieval skips sources outside the scope rather than failing. |
| `scope.context_links_off` | 403 / – | "Context links are switched off here." / Turn context links on in this notebook's or thread's scope. Also the code on a link the Why view lists as not read. |
| `tool_preset.not_found` | 422 | "That tool preset does not exist." / Choose another preset, or none. A preset deleted after it was chosen fails closed: `scope.tool_not_allowed` with the field `tool_preset`. |
| `tool_preset.builtin` | 409 | "Built-in tool presets cannot be changed." / Make your own preset instead. |
| `tool_preset.in_use` | 409 | "This tool preset is still in use." / Says how many notebooks and threads use it; choose another preset there first. |

A refusal by a tool preset uses the same `scope.tool_not_allowed`, `scope.mcp_server_not_allowed` or `scope.network_off` codes with the field `tool_preset`, so the decision log records it as `scope.tool_preset` and the reason names the preset ("fs.write is not in the Read only tool preset").

### Auto mode {#auto-mode}

docs/auto-mode.md. A floor's refusal is a gate decision with `via: "floor"` and the rule as its `code` and policy id (`floor.fork_bomb`, `floor.recursive_delete_root`, `floor.protected_path`, `floor.secret_in_call`, …). These floors run in every preset, with Auto mode on or off: `floor.core_api` (a call that reaches NVX Ancile's own API), `floor.install_key` (a call that names the install key's file), and the block floors `floor.disk_format`, `floor.disk_write`, `floor.fork_bomb`, `floor.power`, `floor.chmod_root`, `floor.recursive_delete_root` and `floor.protected_path` (a write to a file that holds secrets). All are refused with a reason and never asked about (docs/permissions.md, Floors in every preset). The rest (`floor.secret_in_call`, …) run only in Auto mode. A floor or reviewer that asks gives its reason on the `approval.batched` run event.

| Code | HTTP | Title / hint |
|---|---|---|
| `auto.plan_too_broad` | 422 | "A plan step must say what it touches." / Name a folder or command, such as fs:/workspace/src/** or shell:pnpm test*. |
| `auto.plan_not_pending` | 409 | "This plan was already answered." / A newer plan may have replaced it; refresh to see the current one. |
| `auto.plan_not_active` | 409 | "This plan is no longer the approved one." / A newer plan may have replaced it, or it was declined. Approve the step once instead. (Add to plan, `POST /auto/plans/:id/steps`.) |
| `auto.check_not_confirmed` | 400 | "The check has not been started." / Choose Run the check in Settings, Auto mode. Nothing runs and nothing is spent until you do. (`POST /auto/reviewer-check` without `confirm: true`.) |
| `auto.check_running` | 409 | "The check is already running." / Wait for it to finish, then run it again if you need to. |

### Runs

| Code | HTTP | Title / hint |
|---|---|---|
| `run.already_running` | 409 | "This thread is already answering." / Wait for it, or stop it first. One thread has one live run at a time. |
| `run.cancelled` | 499 | "Stopped." / (Informational.) |
| `lab.unavailable` | 503 | "The lab isn't running." / It needs Bun; install it, then restart with `pnpm start`. |
| `lab.timed_out` | 504 | "The lab did not finish within N minutes." / It was stopped; check what it changed, then run a smaller task. The limit is `ANCILE_LAB_TIMEOUT_S`. |
| `lab.failed` | 502 | "The lab stopped with an error." / The message names what went wrong; try again. |
| `lab.unmatched_call` | 403 | "This call does not belong to a lab run." / The lab's key only buys model calls for a lab run NVX Ancile is following. Nothing was spent. Raised on `/internal/v1/openai` when a call with the lab's key names no lab session Core follows (the engine sends it in `x-opencode-session-id`). It is also a line in the guard's ledger and a notice, "A model call used the lab's key without a lab run". |
| `lab.foreign_answer` | none | Not an error answer: a notice, "The lab was answered without you", a log line and a ledger line. Raised when the engine reports an answer to one of its permission requests that Core did not send (or sent otherwise). The question waiting for you is withdrawn, the answer is never recorded as yours, and the session is stopped (the run ends with "The lab was stopped"). |
| `fs.path_escape` | 403 | "That path leaves the folder this agent may use." / Use a path inside the notebook or lab folder. Links and junctions that point elsewhere are not followed. (A write, rename or delete through a symlink, junction or `..`; the lab answers the engine with a reject and this reason.) When the path is refused only because NVX Ancile could not tell whether the drive treats capital letters as different, the hint is instead "NVX Ancile could not tell whether this drive treats capital letters as different, so it matched folder names exactly. Type the folder with its exact capitals." |
| `run.crashed` | 500 | "This run stopped unexpectedly." / Try again. If it keeps happening, the trace has the details. Also when a run stopped its worker five times and Ancile gave up. |
| `run.step_changed` | 409 | "A saved step belongs to a different call." / Nothing was run. Ask for it again if it is still needed. (A run's saved step is found for a step number that a different tool call now uses; the model is told, and nothing is run.) |
| `request.nonce_invalid` | 400 | "That request carries a malformed nonce." / A nonce is 16 to 64 letters, digits, "-" or "_". Make a new one for each thing you start. |
| `request.nonce_interrupted` | 409 | "The first try was cut off, so this was not done again." / NVX Ancile restarted while it was handling that request. Check the thread, then send it again if it is not there. |
| `run.permission_lost` | (event) | "This run was stopped because it is no longer allowed to go on." / A warning on the run's stream, not an HTTP error. The run stops like a Stop. |
| `run.approved_unrun` | 409 | "Something you approved was not run." / The run ended before the approved call ran. Nothing was run in its place. Ask again if it is still needed. (HD1: a run never ends as a success with an approved call left unrun.) |
| `run.step_uncertain` | 409 | "A tool may or may not have run before a restart." / Check the result, then ask again if it is needed. Reads run again by themselves; anything else is never repeated without a person. |

### Branches

| Code | HTTP | Title / hint |
|---|---|---|
| `branch.streaming` | 409 | "That reply is still being written." / Wait for it to finish or stop it, then branch. Branching from the message before it works now. |
| `message.confirm_delete` | 409 | "This removes N messages." / Confirm with the number of messages (`?confirm=N`; `context.subtree` has it). Undo works for 30 seconds. |
| `message.undo_expired` | 410 | "It is too late to undo that delete." / Undo works for 30 seconds after a delete. |
| `message.restore_parent_first` | 409 | "Undo the later delete first." / These messages hang from one deleted afterwards; undo that delete, then this one. |
| `thread.nothing_to_compact` | 409 | "This path is already short." / Compaction keeps the latest 4 messages verbatim; there is nothing older to summarise yet. |
| `thread.merge_no_model` | 503 | "No model could write the combined answer." / Pick the messages to keep yourself, or add a model in Settings → Models. |
| `thread.busy` | 409 | "Another window is sending in this thread." / Wait for it to finish, or send as a branch. Another Cockpit window (by its `x-ancile-client` id) holds the thread's send lock: from its send until the run it started ends. The Cockpit offers **Send as a branch**, which sends once that turn ends. When that turn is paused on a tool approval, the title is "Waiting for your approval" (context `reason: "approval"`) and the Cockpit also offers **Decline and send**. docs/api.md, One sender at a time. |
| `trash.confirm_needed` | 400 | "Emptying the Trash needs your confirmation." / Confirm in the Trash view, or send `confirm: true` to `POST /threads/trash/empty`. Nothing was removed. |

### Memory

| Code | HTTP | Title / hint |
|---|---|---|
| `memory.conflict` | 409 | "This file changed while you were editing it." / Both versions are shown with conflict markers (`error.context.merged_with_markers`); keep the lines you want and save again. A change on different lines is merged without asking. For one entry (`error.context.entry { op, key, occurrence, was, now, yours, now_by }`): "This entry changed while you were editing it" (or "…before you moved it", "…before you removed it", "That entry changed since this was suggested") / Both wordings are shown; keep one, or combine them, then save again. A change to different lines of the entry is merged without asking. For a suggestion that was made from older words, the card now shows how the entry reads today; keep it again to replace that, or turn it down. |
| `memory.bad_path` | 400 | "That is not a memory file." / Memory files are markdown files inside the memory folder, like `USER.md` or `PROJECTS/grant.md`. |
| `memory.not_found` | 404 | "That memory file does not exist." / Open Memory to see the files there are, or create it. |
| `memory.protected` | 409 | "AGENTS.md can't be deleted" (or USER.md, or a guide file) / Every answer is built around it. Edit it instead, or clear the entries you no longer want. For an entry call on a guide file: "<path> is a guide, not memory" / Guide files explain the folder and hold no entries. |
| `embeddings.unavailable` | 503 | "No local embedding model is ready" / Memory matching uses word overlap until one is installed (Settings, Sources). |
| `memory.entry_not_found` | 404 | "That entry is no longer in this file" / It was changed or removed in the file. Reload it; what you typed is still in the box. (A line with no `m:` key has its words as its key, so rewording it in the file makes it a different entry.) For a suggestion: "The entry this would change is gone" / Keep it again to add it as a new entry, or turn it down. |
| `memory.entry_exists` | 409 | "That file already says this" / Remove this copy instead, or change the wording so the two differ. (An edit that would copy another entry in the file, or a move onto words the target already has.) |
| `memory.move_widens` | 409 | "This would share a private notebook's entry more widely" / Moving it to <file> lets other notebooks use it, including ones that use models off this computer. Confirm to move it (`confirm_wider: true`). `error.context {from, to}`. A deleted notebook's file counts as private. |
| `memory.superseded_entry` | 409 | "An earlier belief is kept as it was" / Remove it, or edit the entry that replaced it. |
| `memory.unknown_version` | 404 | "That version of memory does not exist." / Pick a version from the file history. |
| `memory.revert_conflict` | 409 | "That change cannot be undone automatically." / Later edits touched the same lines; change the file by hand. (Undo of an older change, such as a learned entry that has since been edited, moved or removed, is refused rather than half done: undo the later change first, in History.) |
| `memory.proposal_not_found` | 404 | "That memory suggestion does not exist." / Reload the inbox. |
| `memory.proposal_decided` | 409 | "That memory suggestion was already dealt with." / Reload the inbox to see where it stands. |
| `memory.scope_fixed` | 400 | "That kind of note stays in its own file" / Lessons and model quirks are kept by topic. Choose a file instead, or approve it as it is. |
| `memory.scope_unavailable` | 409 | "This was not learned in a notebook" (or "The thread this came from is gone") / Keep it for you or everywhere instead, or choose a file. |
| `memory.notebook_gone` | 409 | "That notebook no longer exists" / Keep it for you or everywhere instead, or choose a file. Nothing is written. |
| `memory.file_unknown` | 400 | "<path> is not a memory file" / Choose USER.md, AGENTS.md, a notebook file under PROJECTS, or a topic under FAILURES. |
| `memory.thread_not_found` | 404 | "That thread does not exist" / It may have been deleted. Open another thread and try again. (Hindsight pass.) |
| `memory.hindsight_unavailable` | 503 | "The review could not be done" / No model answered, or its answer could not be read. Check that a utility or default model is set up, then try again. Nothing was saved. |
| `memory.message_not_found` | 404 | "That message does not exist" / It may have been deleted. Pick another message. (Compare with a standard, Update memory.) |
| `memory.no_standard` | 404 | "There is no standard to compare with yet" / Show NVX Ancile an example of work you want to match ("this is how my manager writes updates") and keep the standard it suggests. |
| `memory.nothing_to_compare` | 422 | "That message has no text to compare" / Pick a message with the work in it, or attach the file to it. |
| `memory.compare_unavailable` | 503 | "The comparison could not be done" / The hint says why: no model set up, no answer, or a reply that could not be read after one repair retry. Try again, or pick a different default model. |
| `memory.nothing_to_save` | 422 or 409 | "There is nothing in that message to save" / Say what is true now ("I use US-style dates") and it will be saved. 409 "That is already what memory says": nothing needed changing. (Update memory.) |
| `memory.repo_corrupt` | 500 | "The memory repository failed its integrity check." / See docs/runbooks/restore-backup.md. |
| `memory.invalid_entry` | 422 | "Some lines couldn't be read as memory entries." / Names the lines; keep one idea per bullet. For one entry written by hand it is never cut to fit: "An entry can't be empty" / Write the entry, or remove it instead; "That entry is too long" / An entry can be up to 2,000 characters; split it into two; "That entry has comment markers in it" / Take out `<!--` and `-->`; "An entry can't start and end with ~~" / Struck-through lines are earlier beliefs; "That entry is already in that file" / Pick another file to move it to; "That would have changed more than the one entry" / Nothing was saved (the write is read back before it is made). |
| `memory.export_bundle_whole` | 422 | "A git bundle always holds all of memory." / A bundle carries every file and its history, private notebooks included. Choose a zip or Markdown to leave some out. |
| `memory.import_unreadable` | 422 | "That file is not a zip file" (or a git bundle, or an NVX Ancile memory export) / Pick the file NVX Ancile exported (a .zip, a .bundle or a .md), or paste the text instead. |
| `memory.import_too_large` | 413 | "That archive is too large to import." / Memory imports hold up to 5,000 files and 64 MB once opened. Import the files you need on their own. |
| `memory.import_empty` | 422 | "Nothing to import." / Every entry is already in memory, or none was ticked (or no entries were found: imports read bullets and paragraphs). |
| `memory.import_not_allowed` | 409 | "“<Notebook>” does not let memory learn." / Its scope has memory writing switched off. Turn it on in the notebook's scope, or import into About you instead. `error.context.notebook_id` names it. |
| `memory.import_not_found` | 404 | "That import does not exist." / Open Memory → Import and export to see your imports. |

### Notebooks and context links {#notebooks-and-context-links}

Merging notebooks and context links (docs/notebooks.md). A link refused by a scope answers 403 with the scope's own code (Scopes above).

| Code | HTTP | Title / hint |
|---|---|---|
| `notebook.merge_self` | 422 | "A notebook cannot be merged into itself." / Choose another notebook to merge. |
| `notebook.merge_conflict` | 409 | "One of the notebooks changed while merging." / Nothing was merged. Look at both notebooks again and try once more. On undo: "This merge cannot be undone now" / The notebook it was merged into has been deleted. Restore it first. |
| `notebook.merge_undone` | 409 | "This merge was already undone." / Nothing to do. |
| `notebook.merge_expired` | 409 | "This merge can no longer be undone." / A merge can be undone for 7 days. Move threads and sources back by hand instead. |
| `notebook.delete_blocked` | 409 | "A thread in this notebook is answering." (or "N threads in this notebook are answering.") / Stop them or wait for them to finish, then delete the notebook again. Nothing was changed. The detail names the threads. (Deleting a notebook with everything in it.) |
| `notebook.delete_needs_knowledge` | 503 | "The sources could not be checked, so nothing was deleted." / Deleting a notebook with its contents needs the knowledge service. Check Health, then try again. Nothing was changed. |
| `note.stale_revision` | 409 | "This note changed while you were editing it." / Nothing was overwritten. Your text and the newer text are both kept: merge them, then save again. A note's words are saved from the revision the writer read (`base_revision`); from an older one Core refuses and changes nothing, for a person's save and an agent's alike. `error.context.note` is the note as it is now, and `base_revision` and `current_revision` say how far apart they are. A stale save of words the note already has is not refused (NB3). |
| `note.base_revision_required` | 428 | "The note was not saved because the request did not say which version it was based on." / Read the note first and send its `revision` as `base_revision`. Changing a note's title or text needs it; pinning does not. This is likely a bug in the client. |
| `trash.not_found` | 404 | "That item was already removed or restored." / Refresh the list. |
| `trash.needs_knowledge` | 503 | "The sources could not be reached, so nothing was removed." (or "…restored") / Check Health, then try again. Nothing was changed. |
| `trash.confirm_needed` | 400 | "Emptying the Trash needs your confirmation" (also for Delete now and Delete all now) / Confirm in Recently deleted, or send `confirm: true`. |
| `project_folder.not_found` | 422 | "That folder does not exist." / Check the path, or reconnect the drive it is on. (A path that is not a full path says so in the detail.) |
| `project_folder.not_a_folder` | 422 | "That path is a file." / Choose the folder that contains it. |
| `project_folder.unreadable` | 403 | "NVX Ancile cannot open that folder." / Check its permissions, then try again. |
| `project_folder.unreachable` | 503 | "That folder did not answer." / If it is on a network drive, check the connection. (The disk gets 2 seconds; a drive that is not there counts as unreachable, not missing.) |
| `project_folder.too_broad` | 422 | "That folder is too broad." / Choose the folder for one project, such as ~/code/my-app, not a drive or your home folder. |
| `project_folder.protected` | 422 | "That folder holds or sits inside NVX Ancile's own data." or "That folder is one you took out of Claude Code." / Choose a folder for your project that is not NVX Ancile's data folder; or add it back in the Claude Code settings first. |
| `project_folder.outside_scope` | 409 | "That folder is outside what this notebook's scope allows." / Choose Allow this folder to add it to the notebook's folders, or choose a folder inside them. At run time, when the scope was narrowed later: "This notebook's project folder is outside the folders its scope allows." |
| `project_folder.private_overlap` | 409 | "A private notebook cannot share a folder with one that is not private." / Choose another folder, or make both notebooks private. |
| `project_folder.not_set` | 404 | "This notebook has no project folder." / Set a project folder in this notebook's menu, or use a path in /workspace. |
| `link.self` | 422 | "A thread or notebook cannot link to itself." / Choose another notebook or thread to draw on. |
| `link.own_notebook` | 422 | "This thread already reads its own notebook's sources." / Link it to another notebook instead. |
| `link.exists` | 409 | "<The notebook or thread> is already linked here." / It is in the list of links already. |

Context packs (Pro):

| Code | HTTP | Title / hint |
|---|---|---|
| `pack.empty` | 422 | "A context pack needs at least one item." / Choose sources, notes, a summary, memory or instructions. |
| `pack.no_notebook` | 422 | "This thread is not in a notebook, so it has no sources or notes." / Make the pack from a notebook instead. |
| `pack.source_not_here` | 422 | "One of the sources is not in that notebook." / Pick sources from the notebook the pack is made from. `error.context.source_id` names it. |
| `pack.no_summary` | 422 | "That thread has no summary yet." / Ask something in it first, or leave the summary out. |
| `pack.bad_file` | 422 | "That is not a context pack file" (or from a version this one cannot read, or incomplete). / Choose a file exported from NVX Ancile. |
| `pack.unverified` | 422 | "This file does not verify, so nothing was added." / The first problem found (changed after it was signed, an item not what the manifest lists). |
| `pack.needs_notebook` | 422 | "This pack holds sources." / Choose a notebook to add its sources to. |

Attaching a pack where a scope says no answers 403 with the scope's own code (`scope.data_stays_local`, `scope.private_notebook`, …). In the free build every pack route answers 402 `pro.feature_required` with `error.context.feature` `context_packs`.

### Knowledge

| Code | HTTP | Title / hint |
|---|---|---|
| `source.extract_failed` | 422 | "Couldn't read <file>." / e.g. "This PDF is scanned. Enable OCR in Settings → Sources." |
| `source.fetch_failed` | 502 | "Couldn't fetch <url>." / Gives the HTTP status; check the link or try again later. |
| `source.too_large` | 413 | "<file> is larger than the limit." / Split it, or raise the limit in Settings → Sources. |
| `source.duplicate` | 409 | "You already have this source." / Open the existing one, or keep both. |
| `knowledge.unavailable` | 503 | "Source search is unavailable." / Answers continue without sources; see Health. |
| `notebook.unavailable` | 503 | "The notebook engine is not answering." / It starts with `pnpm start`; if it keeps failing, check "notebook" in Settings → Health. |
| `source.not_ready` | 409 | "This source is still being read." / Wait until it is ready, then open it again. |
| `source.not_failed` | 409 | "Only a failed source can be retried." / This one has not failed. |
| `source.busy` | 409 | "This source is still being read." / Wait until it is ready, then fetch it again or replace its file. |
| `source.refetch_unsupported` | 409 | "Only web pages can be fetched again." / Use Replace file on the source to update it. |
| `source.edit_unsupported` | 409 | "Only pasted text can be edited." / Files can be replaced, and a web page has Fetch again. |
| `factcheck.correct_none` | 404 | "That claim is not in the latest check." (or the answer was not found) / Check the answer again, then correct the claim. |
| `factcheck.correct_nothing` | 409 | "Nothing to correct here." / Only a claim the evidence contradicts, or supports in part, can be corrected. |
| `factcheck.correct_moved` | 409 | "That sentence is no longer in the answer." / The answer changed since it was checked. Check it again. |
| `factcheck.correct_code` | 422 | "This claim is in code." / Ancile does not rewrite code. Edit it yourself, using the evidence shown. |
| `factcheck.correct_table` | 422 | "This claim is in a table." / Ancile does not rewrite table cells. Edit the cell yourself. |
| `factcheck.correct_span` | 422 | "That sentence runs across two parts of the answer." / Edit it yourself, using the evidence shown. |
| `factcheck.correct_no_evidence` | 409 | "The evidence for this claim has been removed." or "There is no evidence to correct this from." / Add the sources back, or check the answer again with the web allowed. |
| `factcheck.correct_unsure` | 422 | "The evidence does not settle a correction." / Edit the sentence yourself, or add a source that covers it. Nothing is written. |
| `source.replace_unsupported` | 409 | "Only files can be replaced." / A web page has Fetch again; pasted text can be added again. |
| `source.not_replacing` | 409 | "This source is not being replaced." / There is nothing to undo or dismiss. |
| `source.version_original_missing` | 409 | "The original of that version was removed to save space." / Replace the file with a copy of it instead. |
| `source.version_purged` | 410 | "That version was removed to save space." / Only its date and size are kept. A version an answer cites is never removed. |
| `source.no_original` | 404 | "There is no original file for this source." / Only uploaded files keep an original; open the extracted text instead. |
| `extract.url_blocked` | 422 | "This URL points somewhere Ancile will not fetch from." / Names why (private, loopback, link-local address or a non-http scheme); use a public link or paste the text. |
| `extract.fetch_failed` | 502 | "The page could not be fetched." / Check the link opens in a browser, or paste the text instead. Detail gives the HTTP status. |
| `extract.scanned_pdf` | 422 | "This PDF has no text layer." / It looks scanned. Turn on OCR in Settings → Sources, or choose Read with OCR on this source. |
| `extract.ocr_unavailable` | 422 | "OCR is not installed." / Install RapidOCR (`uv pip install rapidocr-onnxruntime`) or Tesseract on this computer, then retry. Languages other than Latin letters and Chinese need Tesseract with that language's data. |
| `source.ocr_unsupported` | 409 | "Only PDF files can be read with OCR." / Paste a page of text, or put an image in a PDF first. |
| `extract.pdf_unreadable` | 422 | "This PDF could not be opened." / It may be damaged or password protected; save a fresh copy and add that. |
| `extract.unsupported` | 422 | "This file type cannot be read yet." / Convert it to PDF, DOCX or text and add it again. |
| `extract.engine_missing` | 501 | "The <engine> extractor is not installed." / Install it with `uv sync --extra <extra>`, or use the Docker image. |
| `extract.failed` | 422 | "The text could not be read from this source." / Check the file opens normally; if it does, convert it and add it again. |
| `extract.empty` | 422 | "No text was found in this source." / Check it has readable text; for scans, turn on OCR in Settings → Sources. After OCR it reads "OCR found no text in this PDF": the scan may be too faint, rotated or handwritten, which OCR reads poorly. |
| `extract.original_missing` | 422 | "The uploaded file is missing." / Upload the file again. |
| `embed.unavailable` | 503 | "The embedding model is unavailable." / Retry, or change the embedder in Settings. Text search still works meanwhile. A re-embed that meets it does not fail: it pauses ("Waiting for Ollama") and carries on by itself. A new source finishes ready for keyword search and is given its vectors later. |
| `embed.kept_local` | 403 | "A private notebook stays on this computer, so that model was not used." / Choose a model on this computer for private notebooks, or turn off Private for the notebook. Checked by Core on every call, for embeddings and for the chunk context job; a call that names no notebook is refused for a model that is not on this computer or your network. The error's `context.reason` is `unproven_local` (a server you added that is not marked as local), `ollama_cloud` or `remote_ollama` when that is why, and the hint then names the fix (Settings, Models, where it sends prompts). Knowledge reads only the code. |
| `embed.model_missing` | 409 | "<Model> is not available." / Ollama has not pulled it: pull it in Settings → Models, then choose it again. |
| `embed.model_unknown` | 404 | "That is not an embedding model NVX Ancile knows." / Choose one from the list in Settings → Sources. |
| `embed.dimension_unsupported` | 422 | "<Model> makes vectors too large to index." / Choose a model with 4,000 dimensions or fewer. |
| `embed.estimate_needed` | 409 | "See what this will cost first." / Ask for the estimate for this model, then confirm the switch within ten minutes. A provider or a GPU node is Pro (`pro.feature_required`, feature `embed_remote`). |
| `embed.input_too_long` | 422 | "A passage is longer than <model> reads." / Choose a model with a longer window, or lower `KNOWLEDGE_CHUNK_TOKENS`. |
| `embed.provider_unsupported`, `embed.runs_in_knowledge` | 422 | "<Model> cannot embed through the gateway." / Use an OpenAI-compatible provider, Ollama or a GPU node; a model on this computer (fastembed) runs inside the knowledge service. |
| `model.not_embedding` | 422 | "<Model> cannot embed text." / Choose an embedding model in Settings → Sources. |
| `gateway.busy` | 429 | A background call (the chunk context job) was put off because something else is running. It carries `Retry-After` and is asked again by itself; never shown. |
| `embed.download_off` | 409 | "Downloading models is switched off for the knowledge service." / Set KNOWLEDGE_MODEL_DOWNLOAD=true, or put the model in KNOWLEDGE_MODEL_CACHE yourself. |
| `ingest.crashed` | 500 | "Ingestion stopped unexpectedly." / Retry. If it stops again, open Settings → Health → Activity and filter by this source. |

### Retrieval across stores (RX1)

Never thrown to a caller: a store that is slow or down is left out and the answer comes from the rest. The two are the words the answer's receipt (`retrieval.stores[].error`) carries for that store, and an answer's `provenance.retrieval_error` when it is the sources that were left out.

| Code | HTTP | Title / hint |
|---|---|---|
| `retrieval.store_slow` | – | "<Store> took too long, so it was left out of this answer." / The answer used the other places it looked. Ask again to try it once more; if it keeps happening, open Health. `error.context` has `store` and `deadline_ms`. Each store has its own deadline (memory 0.6 s, other threads 0.9 s, skills 0.4 s, what has been learned 0.2 s, sources 6 s) and all together answer to one of 7 s. |
| `retrieval.store_unavailable` | – | "<Store> could not be searched, so it was left out of this answer." / The answer used the other places it looked. Open Health to see what is not running, then ask again. For sources the answer's provenance carries the search's own error instead when it has one (for example `knowledge.unavailable`). |

### Fact-checking

| Code | HTTP | Title / hint |
|---|---|---|
| `factcheck.not_answer` | 409 | "Only a finished answer can be fact-checked." / Wait for the answer to finish, then fact-check it. |
| `factcheck.none` | 404 | "This answer has not been fact-checked." / Press F on the answer, or choose Fact-check under it. |
| `routing.no_chat_model` | 422 | "No model is ready yet." / Add a key in Settings → Models → Accounts and keys, set up Claude Code in Settings → Models → Claude Code, or pull a model with Ollama. The one case routing by need cannot get around: not one chat model is ready (any provider). Replaced `factcheck.no_model`. |
| `factcheck.needs_choice` | 200 | "Choose the models to check this with." / Not an error: the answer to a mission-critical fact-check that cannot find two independent standard or frontier models. Nothing ran. Lists every ready chat model, the writer's provider included, and suggests two; send the request again with `models` to run the check on your pick. Replaced `factcheck.no_other_family`. |
| `factcheck.model_not_ready` | 422 | "That model cannot check this now." / A model you picked for a critical check is not ready, or this notebook's scope does not allow it. Pick one from the list. |
| `factcheck.judge_not_allowed` | 422 | "No allowed model can fact-check this here." / The scope keeps every ready judge out (a private notebook, or nothing may leave the machine, so only a local model judges). Says each reason. Allow a model in this notebook's scope, or add a local model. |
| `factcheck.still_writing` | 409 | "The answer is still being written." / Wait until it is done, then highlight the claim again. |
| `factcheck.selection_too_long` | 413 | "That is too much to check at once." / Highlight up to 2,000 characters, one passage at a time. |
| `factcheck.web_unavailable` | 503 | "The web search did not answer." / The check went on with your sources only. Check the key you use for web search in Settings → Models, or the SearXNG address (`SEARXNG_URL`) and that it is running. |
| `factcheck.limit` | 200 | "The fact-check reached its limit." / Not shown as an error on a claim: that claim reads "Not checked: <reason>" and the others go on. It fails the run only when the limit (model calls, minutes or spend, `limits` in `config/factcheck.yaml`) is reached before the claims were found. Try again, or raise the limits. |
| `factcheck.web_budget` | 429 | "The daily web budget is reached." / The check went on without the web. Raise `web_daily_cap_usd` in `config/factcheck.yaml`, or try again tomorrow. |
| `factcheck.unavailable` | 503 | "Highlighted claims cannot be checked here." / Core was started without the fact-check service. Restart NVX Ancile. |
| `factcheck.bad_output` | 502 | "No model returned a usable fact-check." / Try again, or add a stronger model for the utility and fact-check tasks. Every model in the chain answered, but not in the shape asked for, even after being asked again once. In a whole-answer check the claim reads "Not checked: no checker gave a reply that could be read" and the run goes on; it is an error only for a highlighted claim. |
| `factcheck.evidence_unavailable` | 503 | "Your sources could not be searched." / Knowledge did not answer; check it in Settings → Health, then fact-check again. |
| `factcheck.message_gone` | 404 | "The answer was deleted." / There is nothing left to check. |

### Flows

| Code | HTTP | Title / hint |
|---|---|---|
| `flow.not_found` | 404 | "That flow does not exist." / It may have been deleted. Pick another flow, or make a new one. |
| `flow.conflict` | 409 | "This flow changed while you were editing it." / Version N was saved in the meantime; reload it, then make your change again. `error.context.latest_version` names it. |
| `flow.version_missing` | 404 | "There is no version N of this flow." / Pick a version from its history. |
| `flow.invalid` | 422 | "This flow has problems to fix first." (or "This flow cannot run as drawn.") / Open it in the editor: each problem is marked on its node or connection. `error.context.issues` lists them. A draft with problems can be saved, but not activated, published, tried or routed through. |
| `flow.model_unknown` | 422 | "There is no model called X." / Open the flow and pick a model this workspace has. |
| `flow.model_unready` | 422 | "X needs its key" or "X is switched off" / Add the key or switch it on in Settings → Models, or pick another model for this step. |
| `flow.no_model_ready` | 422 | "None of this flow's models can answer yet." / Add a key in Settings → Models, or choose models you have set up, then turn the flow on. Returned when turning on a flow; the editor shows the same as a warning. |
| `flow.bad_output` | 502 | "<Node> did not answer in the expected shape." / Try a stronger model for this node, or tighten its instructions. A router, manager, judge or loop needs a JSON answer. |
| `flow.node_failed` | 502 | "<Node> failed." / The model's own error. Check its model and settings ("Run only this" in the editor). |
| `flow.retrieve_unavailable` | 422 / 502 | "This chat has no notebook to search", "Source search is not running" or "Searching your sources failed" / A Retrieve step searches a notebook's sources. Move the chat into a notebook, start the knowledge service, or remove the step. It no longer passes on an empty result. |
| `flow.factcheck_unavailable` | 422 | "<Node> cannot check facts here" / Fact-checking needs the knowledge service and a notebook with sources. A check that runs but cannot decide takes the "unsure" route instead of passing. |
| `flow.human_timeout` | 408 | "Nobody answered the question in time" / Send the message again and answer when asked, or remove the Human step. It no longer passes "Nobody answered" on as if it were your answer. |
| `flow.failed` | 500 | "The flow could not finish." / Check the node that failed in the teamwork view. |

These are not errors but endings, written into the answer instead: `flow.budget` (the flow reached its cost cap for one message), `flow.steps` (it reached its step limit) and `flow.timeout` (it ran longer than its time limit). The answer keeps what was produced and says which limit to raise in the flow's settings. When trying a message, a Tool or Human node is skipped and a `flow.try_paused` warning says so.

Validation issues (shown in the editor, not as HTTP errors): `flow.no_input`, `flow.no_output`, `flow.many_inputs`, `flow.many_outputs`, `flow.cycle`, `flow.no_path`, `flow.duplicate_id`, `flow.edge_dangling`, `flow.unreachable`, `flow.dead_end`, `flow.route_mismatch`, `flow.route_unconnected`, `flow.route_unused`, `flow.model_unknown`, `flow.model_unready`, `flow.no_model_ready`, `flow.gpu_node`, `flow.gpu_no_fallback`, `flow.manager_alone`, `flow.judge_missing`, `flow.tool_unknown`, `flow.tool_args`, `flow.subflow_missing`, `flow.subflow_self`, `flow.loop_body`, `flow.loop_uncapped`, `flow.factcheck_unsure`, `flow.context_too_big`, `flow.secret_in_prompt`, `flow.pinned_published`.


### Compute (Controller)

| Code | HTTP | Title / hint |
|---|---|---|
| `compute.node_waking` | 503 | "Your GPU node is waking up." / Wait about N s, or use a cloud model. |
| `compute.node_stopped` | 409 | "Your GPU node is stopped." / Start node to wake it (usually a minute or two), then try again. Shown on the answer, with a Start node button, when the thread's model runs on a stopped node and no route can answer meanwhile. While a woken node's server is still loading its model, the Controller answers `node_waking` with `phase: "loading"`, never the proxy's own 502 or 404 page. |
| `compute.cost_cap` | 402 | "This month's compute cap is reached." / Raise it in Settings → Models → Where models run, or use cloud models. |
| `compute.no_capacity` | 502 | "RunPod has no capacity for this GPU here." / Try another region with your volume's datacentre, or another GPU type. |
| `compute.invalid_transition` | 409 | "The node can't <action> while <state>." / Wait for the current operation to finish. |
| `compute.provider_auth` | 502 | "RunPod rejected the API key." / Update RUNPOD_API_KEY with pod read/write scope. |
| `provider.auth` | 422 | "RunPod did not accept that key." / RunPod's own reason. Only RunPod answering and refusing the key; Core then stops offering that key until it changes, and Compute leads to Settings → Models → Accounts and keys. |
| `provider.unreachable` | 503 | "RunPod could not be reached." / Connecting a key while RunPod (or the network) does not answer. Not a refusal: Core keeps the saved key, Compute says so, and it is tried again each minute. |
| `compute.controller_unreachable` | 503 | "The Controller isn't responding." / Node models are queued; see Health and docs/runbooks/service-down.md. |
| `compute.unavailable` | 503 | "The Controller is not answering." / It starts with NVX Ancile; check "Controller" in Settings → Health. |
| `compute.not_configured` | 503 | "Remote compute is not set up." / Set `CONTROLLER_URL` and `CONTROLLER_TOKEN` in .env, then restart. |
| `node.not_found` | 404 | "No such node." / Refresh the node list. |
| `node.needs_token` | 422 | "The Controller has no node key to give the new node." / Set CONTROLLER_NODE_TOKEN in .env, restart the Controller, then create the node again. |
| `provider.cannot_create` | 501 | "The <provider> provider cannot create nodes." / Create the machine yourself, then add it by its id or address. |
| `node.busy` | 409 | "This node has an operation in progress." / Wait for it to confirm or time out, then remove the node. |
| `provider.manual_node` | 422 | "<Machine> is a machine on your network; NVX Ancile cannot <action> it." / Turn it on and start Ollama or vLLM on it; NVX Ancile notices within a minute. |
| `provider.<code>` (adding a node) | 422 | RunPod's own words (`not_found`, `auth`, `capacity_unavailable`, `billing`…) / The matching fix, e.g. "Create a key with pod read/write scope and set RUNPOD_API_KEY." |
| `operation.idempotency_conflict` | 409 | "That idempotency key was already used for a different action." / Generate a new key for each distinct request. |

Node actions never fail with an HTTP error once accepted: they answer 202, and a failure lands on the operation as `{code, provider_message, suggestion}` (codes: `capacity_unavailable`, `billing`, `volume_busy`, `auth`, `not_found`, `invalid_state`, `rate_limited`, `provider_unavailable`, `unreachable`, `manual_node`, `node_terminated`, `operation_in_progress`, `node_error`). The Cockpit shows the provider's message under the failed link of the confirmation chain, with the suggestion.

### Maintenance

| Code | HTTP | Title / hint |
|---|---|---|
| `maintenance.busy` | 409 | "Storage can't be tidied while something is running" / A run is in progress; wait for it to finish, or stop it, then try again. Also "NVX Ancile was used a moment ago" (the Tidy storage automation waits for 10 quiet minutes, then tries again at its next time), "A run started while the backup was being taken" (nothing was changed; the backup is kept) and, from the knowledge service, sources still being read or the embedding model being changed. Nothing is changed in any case. |

Tidy storage also ends with `system.disk_full` (checked before the backup) or `system.backup_failed` (nothing is removed without a backup), documented below.

### System

| Code | HTTP | Title / hint |
|---|---|---|
| `system.boot_test_failed` | none | (At boot only.) Names the test and its remediation. |
| `config.invalid` | exit 78 | "Configuration is not valid:" / Open the file and key named above (the detail lists them as `file → key: message`). Settings → Models rewrites these files for you, or restore them from git. Raised by `config/load.ts` at boot for a missing required file, broken YAML, a value the contracts refuse or a routing chain that names an unknown model. |
| `config.policies_missing` | exit 78 | "NVX Ancile's policy files are missing" / Restore the policies folder (`base.cedar` and the preset files) from the installer or the repository's `config/policies`, then start again. Core fails closed: it never falls back to the built-in rules without the folder or without `base.cedar` (review 16 Nov, A13). |
| `config.policies_tampered` | exit 78 | "NVX Ancile's policy files have been changed" / A policy file differs from the one that was installed. If you changed it on purpose, delete `policies/manifest.json`; otherwise reinstall NVX Ancile and check this computer. Raised when `policies/manifest.json` (written by the desktop bundle, `{ "sha256": { "<file>": "<hex>" } }`) lists a file whose SHA-256 differs, is missing, or when a `.cedar` file is present that the manifest does not list. |
| `system.service_down` | 503 | "<Service> is down." / Ancile is restarting it; if it keeps failing, see the runbook. |
| `system.disk_low` | 507 | "Disk space is low." / Free space or move ANCILE_DATA_DIR. |
| `system.disk_full` | 507 | "Not enough free disk space: needs ~X, Y free on drive Z" (on macOS and Linux, "on the disk holding <folder>") / Free some space there (empty the Recycle Bin, Bin or trash, remove large downloads), then try again. Nothing was changed. Checked before a backup, before a migration, and before a source is added; `error.context` has `need_bytes`, `free_bytes`, `drive` and `for`. The need includes 256 MB kept free for the database. |
| `system.database_newer` | 409 | "Your data was updated by NVX Ancile <version>, which this version cannot read." / Restore the backup taken before that update, or install that version again. Nothing has been changed. Core never runs a migration backwards: it stops and shows the start-up screen. `error.context` has `expected`, `newer`, `newer_by` and `restore` (the suggested backup). The desktop preflight exits with code 3. |
| `system.backup_failed` | 503 | "The database could not be backed up." with pg_dump's words / Your data was not changed. Try again, or continue without a backup if you keep your own copy. When pg_dump is missing: set `ANCILE_PG_BIN` to the folder holding it. No migration runs without a backup unless the database is empty. |
| `system.migration_failed` | 500 | "The database update did not finish, so it was undone." with the file and the reason / Your data is as it was before the update. Try again; if it fails again, copy the debug info and report it. Each migration is one transaction. |
| `system.restore_failed` | 500 | "The backup could not be restored." / Names the safety backup of the data as it was before the restore, and docs/runbooks/restore-backup.md. |
| `system.backup_not_found` | 404 | "There is no backup by that name." / Pick one from the list of backups. |
| `system.restoring` | 503 | "Restoring your backup." / This can take a while for a large backup. If NVX Ancile is closed, it carries on the next time it starts. Every route answers this while a restore chosen in setup is applied; the start-up screen shows its steps. |
| `system.restore_not_staged` | 409 | "No restore is waiting." / Choose a backup first, then restart to restore it. |
| `system.restore_in_progress` | 409 | "A restore is already under way." / Wait for it to finish. It carries on by itself if NVX Ancile is restarted. |
| `system.restart_needed` | 503 | "The backup was restored." / NVX Ancile is starting again (desktop), or restart it with `pnpm start`. Every route answers this until Core restarts. |
| `desktop.critical_in_app` | 403 | "A critical request can only be answered in NVX Ancile." / Open the request in the app to read what it will do, then decide there. A notification button (Pro) never answers a critical request, and Core refuses one even if Pro were asked. |
| `desktop.already_answered` | 409 | "That request was already answered." / Nothing more to do. A button on a notification (Pro) found the request answered elsewhere. |
| `internal.bug` | 500 | "Something went wrong inside Ancile." / Copy debug info and report it; the trace has the details. |
| `health.cannot_restart` | 422 | "<Service> can't be restarted from here." / Start NVX Ancile with `pnpm start` (or set ANCILE_RESTART_ADAPTER), or follow the service's fix. |

### Bus (events and topics) {#bus}

Everything that says "something changed" goes through one bus (`packages/contracts/src/bus.ts`, `docs/events.md`). These are about a topic or a message, and are mostly bugs in the code that sent or asked for it: a person only sees them as a window that does not update, and the log has the topic.

| Code | HTTP | Title / hint |
|---|---|---|
| `bus.topic_undeclared` | 400 | "There is no bus topic called <name>." / Declare the topic in `packages/contracts/src/bus.ts` before publishing or subscribing to it. Raised at publish, at subscribe, and when a window asks for a topic (`GET /events?topics=`, `POST /events/topics`). A name or a `prefix.*` pattern that matches no topic is refused. |
| `bus.payload_invalid` | 500 | "A <topic> message did not match its schema." / Check what was sent against the topic in `packages/contracts/src/bus.ts`; `detail` has the first fields that were wrong. Nothing is delivered. |
| `bus.version_unknown` | 400 | "<topic> has no version <n>." / The service that sent it is newer or older than this copy of NVX Ancile reads. Update it. |
| `bus.too_large` | 500 | "A <topic> message was too large to send." / A payload is at most 8 KB: send ids, numbers and short labels, and let the reader ask for the content. Refused at publish, in development and in a release build (the release build also logs it); nothing is delivered. `error.context` has `bytes` and `limit`. |
| `bus.topic_not_allowed` | 403 | "<Subscriber> may not read <topic>." / The topic is for the person's own window and Ancile's services (or needs a grant). Raised when an extension subscribes to a `session` topic, or to a `granted` one without the person's grant. |
| `bus.stream_gone` | 404 | "That window is not connected." / The window's event stream is not open (Core restarted, or the connection was lost). The Cockpit connects again by itself and sends its topics with the new connection. Raised by `POST /events/topics` and `POST /events/visibility` for a stream id Core does not hold, and for one that another session opened (a stream belongs to the person and the credential that opened it, so a stream id tells nothing to anyone else). |
| `bus.outbox_full` | none | "The message bus is full." / Not raised to anyone: the change is saved, the message is dropped and counted, and Health shows "The Core outbox is full" (or Knowledge's). Restart the service that is not reading it. |
| `bus.parked` | 409 | "That message still could not be applied." / The set-aside message stays set aside. Dismiss it, or update NVX Ancile and try again. |
| `bus.parked_not_found` | 404 | "That set-aside message is gone." / It may have been retried or dismissed already. Reload the Health page. Raised by Knowledge; Core answers a missing one with `not_found`. |
| `bus.publisher_not_allowed` | 403 | "Knowledge may not publish <topic>." / Only the service a topic names as its publisher may write it to its outbox. The message is set aside, not delivered. |

### Operations (logs, replay, automations, licence)

| Code | HTTP | Title / hint |
|---|---|---|
| `replay.not_rerunnable` | 422 | "Only an answer in a thread can be re-run." / Open a chat answer's run and choose Re-run there. |
| `replay.run_active` | 409 | "That run has not finished yet." / Wait for it to finish, or stop it, then re-run it. |
| `replay.bad_step` | 422 | "There is no step N in that run." / Pick a step from the replay. |
| `automation.event_driven` | 422 | "<Automation> runs as part of another feature." / It has no schedule to change; switch it off or change its settings instead. Raised for a schedule sent to an event-driven job. |
| `automation.no_test` | 422 | "<Automation> has no test." / Run it now instead, and read what it did on its card. Only Back up memory has one (Test push). |
| `automation.busy` | 409 | "It is running already." / Wait for it to finish. |
| `automation.bad_schedule` | 422 | "That schedule can't be used." / A schedule has five fields: minute, hour, day of month, month and weekday, for example "0 9 * * 1-5". `error.context` has `cron` and `problem` (what is wrong, or that it never comes round). |
| `automation.too_often` | 422 | "That schedule runs more often than every 5 minutes." / Pick a schedule with at least 5 minutes between runs. |
| `automation.not_set_up` | 422 | "<Automation> is not set up." / What it needs, for example a git remote for memory backups. Run now and switching it on are refused, and the schedule waits, until it is set up; meanwhile it reads as off. |
| `automation.no_default` | 422 | "Only built-in automations have a default." / Edit this one instead, or delete it. |
| `automation.builtin` | 422 | "<Automation> is built in and can't be deleted." / Switch it off instead, or reset it to default. |
| `license.unreachable` | 503 | "nvx.sh could not be reached." / Check your connection; once Pro is on, it keeps working offline until its token expires. |
| `license.rejected` | 422 | nvx.sh's own words / Check the key (NVX-XXXX-XXXX-XXXX) in your NVX purchase email. Lost it? Get it again at ancile.nvx.sh/recover. |
| `license.invalid` | 422 | Why the token did not unlock anything: not a token from nvx.sh, issued for another computer, signed by a key this version does not know, for another NVX product, or expired / Turn Pro on here with your key, or update NVX Ancile. In the free build, anything but a key: "Enter your licence key here." / Copy the key (NVX-XXXX-XXXX-XXXX) from your nvx.sh account. Pro then arrives as an update. |
| `license.free_build` | 422 | No longer used: the free build takes a key, and Pro arrives as an update (docs/desktop.md). |
| `license.seat_taken` | 409 | "This key is already on as many computers as it allows." / Choose Move it here; the one used least recently goes back to the free edition. `error.context` has `devices` and `max_devices`. |
| `license.transfer_limit` | 409 | "This key has moved too many times recently." / Wait a few days, or ask nvx.sh support to move it. |
| `license.not_found` | 404 | "There is no licence with that key." / Copy the key again from your NVX purchase email. Lost it? Get it again at ancile.nvx.sh/recover. |
| `license.paused` | 410 | "This licence is paused." / Contact NVX support (support@nvx.sh) to resume it. A paused licence keeps its key; Pro comes back when it is resumed. |
| `license.expired` | 410 | "This licence has ended." / Renew it from the link in your NVX receipt email, then check again. |
| `license.revoked` | 410 | "This licence was revoked." / Contact nvx.sh support. The key is forgotten on this computer. |
| `license.released` | 410 | "This computer was released from the licence." / Turn Pro on again with your key to take a seat here. The key is forgotten on this computer. |
| `license.bad_token` | 401 | "nvx.sh did not accept this licence." / Enter your key again in Settings → This computer. The token is cleared; the key, if held, is kept. |
| `license.rate_limited` | 429 | "Too many tries just now." / Wait a minute, then try again. |
| `license.bad_proof` | 401 | "nvx.sh did not accept this computer's proof." / The licence is tied to another key. Turn Pro on again on this computer with your licence key to take it over. If the clocks are over 120 seconds apart the title is "This computer's clock is out" and the hint says by how much: set the date and time to update automatically. On a refresh it arrives with `updates: "halt"`, which is kept as before. |
| `license.bad_device` | 400 | "This computer's licence key was not accepted." / Turn Pro on again here with your licence key. If it keeps happening, contact NVX support. |
| `update.bad_proof` | 403 | nvx.sh refused the download's device proof (shell only; the update stays offered, nothing alarming is shown). / The licence is tied to another key: turn Pro on again on this computer. Clock skew gives the same answer; see `license.bad_proof`. |
| `update.no_licence` | 409 | "No licence is held for this download." / Turn Pro on in Settings, then check for updates again. From `POST /internal/v1/desktop/download-proof`, service token only. |
| `pro.feature_required` | 402 | "<Feature> is part of NVX Ancile Pro." / Turn on Pro in Settings → This computer. Everything else keeps working on the free edition. `error.context.feature` names it. Also returned when the free edition already has one GPU node and another is added (GPU fleet). The desktop extras (feature `desktop`) answer it too: choosing the Beta update channel, going back to the previous version, and Approve or Deny on a notification. |
| `pro.core_too_old` | 501 | "This part of Pro needs a newer NVX Ancile." / Update NVX Ancile, then try again. Pro is newer than the Core it runs in. |
| `pro.seat_required` | 403 | "<Feature> needs a Pro seat." / Pro is on in this workspace, but your account has no Pro seat. Ask the workspace's owner for one in Settings → This computer. A team member the owner has not given a seat is a free member; the licence's `member_seats` sets how many there are (the owner alone without it). `error.context.feature` names it. Also returned for a second GPU node. |
| `pro.bad_request` | 400 | "“<field>” is required" (or must be text, a number, one of…) / Check the request and send it again. `error.context.field` names it. Pro's own checks use it too, with their own words (an email, an address). |
| `pro.not_found` | 404 | "<Thing> is not there." / Refresh the page. |
| `pro.not_started` | 503 | "Pro is still starting." / Try again in a moment. |
| `pro.search_name_taken` | 409 | "There is already a saved search called “<name>”." / Pick another name, or rename the other one first. Names are compared without regard to capitals, per person. |
| `pro.search_limit` | 409 | "You can keep 50 saved searches." / Delete one you no longer use, then save this one. |
| `pro.search_slow` | 503 | "Searching every branch took too long." / Use longer words, or find in this branch only. Raised by Pro's "All branches" in the find bar after 6 seconds. Pro's Ctrl+K search never raises it: a kind of result that runs out of time is named in the answer (`incomplete`) and the rest still arrive. |
| `beam.members` | 400 | "Pick between 2 and 6 models or flows" (or "The same pick is in there twice") / Beam asks several at once, so it needs at least two, each once. |
| `beam.not_ready` | 422 | "<Model> cannot answer." / Add its key or switch it on in Settings → Models, or pick another. Nothing was asked. |
| `beam.no_fuser` | 422 | "No model can fuse the answers." / Add a key in Settings → Models, or turn fusing off. |
| `beam.busy` | 409 | "An answer is still being written here." / Wait for it to finish, or stop it, then ask again. |
| `beam.not_a_question` | 422 | "Only a question can be beamed." / Pick the message you asked. Raised when Beam this question names an answer, not a question. |
| `steer.not_running` | 409 | "No answer is being written here." / The turn has ended, so the message sends as a normal one. Raised by Pro's steer mode when a note is offered after the turn ended. |
| `steer.not_supported` | 409 | "A flow cannot take a note while it runs" (or "This model cannot take a note while it works", for Claude Code) / The message waits and sends when this turn ends. |
| `steer.branch_changed` | 409 | "You moved to another branch." / A note goes only to the answer it was written for. Send the message here as a new one instead. |
| `steer.too_many` | 409 | "Up to 3 notes can wait for the next step." / Wait for the model to take them, or remove one. |
| `steer.too_long` | 422 | "A note can be up to 4,000 characters." / Shorten it, or send it as a message when the turn ends. |
| `export.nothing` | 422 | "There is nothing to export yet." / Send a message in this thread first, then export it. Raised by Pro's Word and PDF export. |
| `export.branch_missing` | 404 | "That branch is not in this thread." / Open the thread again and choose a branch from the list. |
| `export.same_branch` | 422 | "Choose a different branch to compare with." / A branch compared with itself shows nothing new. |
| `export.too_large` | 413 | "This thread is too long to export as one file" (or "This file would be too large") / Export a shorter branch, turn off the evidence appendix or tool steps, or use the Markdown export, which has no size limit. A Word or PDF file is up to 24 MB. |
| `smart_sections.not_found` | 404 | "That section no longer exists." / Reload the rail to see the sections you have. Sections are per person: another person's id is also not found. |
| `smart_sections.name_taken` | 409 | "You already have a section called <name>." / Pick a different name, or edit the one you have. Names compare without regard to case. |
| `smart_sections.limit` | 409 | "You can keep 30 smart sections." / Delete one you no longer use, then save this again. |
| `smart_sections.bad_filter` | 400 | "“<field>” …" (or "Add at least one condition") / Fix that part of the filter and save it again. `error.context.field` names it. A section with no condition would list every thread, so it is refused. |
| `flowlab.empty_set` | 422 | "This test set has no questions yet." / Add answers from your threads, or write questions, then run it. |
| `flowlab.not_ready` | 422 | "<Model> cannot answer." / Add its key in Settings → Models, or run with stand-in models. |
| `sync.unavailable` | 501 | "This build cannot sync." / Update NVX Ancile, then try again. |
| `sync.not_set_up` | 409 | "Sync is not set up on this computer." / Set it up in Settings → Sync. Also returned when approving a computer from one that does not sync. |
| `sync.weak_passphrase` | 400 | "Use a passphrase of at least 10 characters." / It protects everything you sync, and nvx.sh cannot recover it. A few words you will remember works well. |
| `sync.account_exists` | 409 | "Sync is already set up for your licence." / Join it with your passphrase, or with a code from a computer that already syncs. |
| `sync.no_account` | 404 | "Sync is not set up yet." / Set it up on your first computer, then join here. |
| `sync.wrong_passphrase` | 401 | "That passphrase does not open your sync." / Check it and try again, or join with a code from a computer that already syncs. Only known once a computer that syncs has approved this one (the relay shows the passphrase check to approved computers only); until then the join waits. |
| `sync.bad_code` | 400 | "That code does not work." / Codes work once, for ten minutes. Make a new one. |
| `sync.pairing_gone` | 404 | "That code has been used or has expired." / Make a new one on a computer that syncs (Settings → Sync → Add a computer). A code with a wrong secret answers this too, and is used up. |
| `sync.no_licence` | 402 | "Sync needs Pro turned on here." / Turn Pro on in Settings → This computer on this computer, then set up sync. |
| `sync.offline` | 503 | "The sync relay could not be reached." / Sync carries on when the connection is back. Nothing is lost: changes wait here. |
| `sync.licence_invalid` | 401 | "Sync does not accept the Pro licence on this computer." / Turn Pro on again in Settings → This computer. Sync starts again by itself once it is active; nothing is tried until the licence token changes. |
| `sync.licence_lapsed` | 402 | From the relay: the licence has lapsed. / Renew Pro. Changes keep downloading and nothing uploads, except taking back what a scope keeps on a computer. Shown in Settings → Sync, not as an error. |
| `sync.device_pending` | 403 | From the relay: "This computer is waiting to be approved." / Approve it on a computer that syncs (Settings → Sync), or join with a code. With no computer left that syncs, contact NVX support (support@nvx.sh) to approve it. A waiting computer reads nothing, not even the passphrase check. |
| `sync.device_unknown` | 401 | From the relay: "This computer is not registered for sync." / A computer that syncs declined or removed it. Settings → Sync says so: ask again, or join with a code. |
| `sync.too_many_pending` | 429 | From the relay: "Too many computers are waiting to be approved." / Approve or decline them on a computer that syncs. A request waits a day at most. |
| `sync.device_exists` | 409 | From the relay: the device id is registered with another key. / Nothing to do: the computer takes a new id and asks again by itself. |
| `sync.bad_signature` | 401 | From the relay: the request is not signed by its device, or this computer's clock is more than five minutes out. / Check the clock, then try again. |
| `sync.too_large`, `sync.quota`, `sync.blob_missing`, `sync.rate_limited` | 413, 413, 404, 429 | From the relay, with its own words. / Sync tries again shortly; see the Pro sync server spec for its limits. Any other relay refusal is `sync.relay_<status>`. |
| `auth.sign_in_required` | 401 | "Sign in to this workspace first." / This workspace has a team: sign in with your account or your identity provider. Never returned by a single-person install. |
| `auth.role_too_low` | 403 | "Your role in this workspace cannot do that." / Ask the workspace's owner or an admin. Viewers read; members write; admins manage people and settings. `error.context.need` names the role. |
| `auth.sign_in_failed` | 401 | "That email and passphrase do not match." / Check both, or ask an admin to send you a new invitation. Changing your passphrase: "Your current passphrase is not right." |
| `auth.too_many_tries` | 429 | "Too many tries just now." / Wait N seconds, then try again. After 5 failures for one email (signing in, a reset link, a recovery code) or one account (changing a passphrase): a wait of 1 minute, doubling, at most 15. |
| `auth.weak_passphrase` | 400 | "Use a passphrase of at least 10 characters." / A few words you will remember works well. |
| `auth.recovery_failed` | 401 | "That email and recovery code do not match." / Check both. A recovery code works once, for an owner. |
| `auth.oidc_unreachable` | 502 | "Your identity provider did not answer." / Check the issuer address in Settings → This computer. |
| `auth.oidc_state` | 400 | "That sign-in took too long or was used already." / Start signing in again. |
| `team.not_on` | 409 | "This workspace has no team yet." / The owner can turn one on in Settings → This computer. |
| `team.already_on` | 409 | "This workspace already has a team." / Manage it in Settings → This computer. |
| `team.last_owner` | 409 | "A team needs at least one owner." / Make someone else an owner first. |
| `team.already_member` | 409 | "<email> is already in the team." / Change their role instead (or withdraw the invitation, when resending one). |
| `team.already_invited` | 409 | "<email> already has an invitation waiting." / Resend it from the list, or withdraw it first. One invitation waits per email. |
| `team.invite_gone` | 410 | "That invitation has been used or has expired." / Ask an admin to send a new one. A resent or withdrawn invitation's old link answers this too. |
| `team.reset_gone` | 410 | "That reset link has been used, has expired or is for another email." / Check the email, or ask an admin for a new link. A reset link works once, for 24 hours; a newer one replaces it. |
| `team.address_not_allowed` | 400 | "NVX Ancile does not accept changes from <address>." / Set ANCILE_PUBLIC_URL to it, or add it to ANCILE_ALLOWED_ORIGINS, where NVX Ancile starts; restart, then save it here. People could open a link there but not join. `error.context.allowed` lists the addresses it does accept. Signing in through an identity provider from such an address says to open NVX Ancile from its own address. |
| `team.oidc_off` | 409 | "Sign-in through an identity provider is not set up." / An admin can set it up in Settings → This computer. |
| `team.no_seat_free` | 409 | "Every Pro seat is taken." / Take a seat from someone first, or contact NVX support (support@nvx.sh) to add people to your licence. |
| `team.owner_seat` | 409 | "The workspace's owner always has a Pro seat." / Give or take seats from other people. |

The MCP endpoint (`/mcp`) answers 401 with a JSON-RPC error when the bearer token is missing, unknown or disconnected. A tool an app has no grant for answers with `isError` and the way to allow it (Settings → Extensions and automations).

The lab's MCP endpoint (`/mcp/lab`) answers 401 with a JSON-RPC error unless the bearer token is the lab's gateway token (`AGENT_GATEWAY_TOKEN`). A call the gate denies answers `isError` with "Not allowed: …"; a call that needs a person and has no approval yet answers `isError` and asks the lab to try again (the approval appears in NVX Ancile when the lab uses the tool).

### Settings {#settings}

Documents, changes and undo (`services/core/src/preferences/`, docs/api.md "Settings, their changes and undo").

| Code | HTTP | Title / hint |
|---|---|---|
| `settings.bad_scope` | 400 | "That is not a place settings live." / Use `everywhere`, `device`, `notebook:<id>` or `thread:<id>`. |
| `settings.unknown_setting` | 400 | "There is no setting with that name." / Check the name against the list at `GET /settings/registry`. |
| `settings.wrong_scope` | 400 | "That setting does not live there." / Device settings stay on the device that owns them; everything else lives under `everywhere`. Also raised when an agent tries to set a device value. |
| `settings.invalid_value` | 400 | "That value is not one this setting accepts." / Pick one of its choices, or a number inside its range. |
| `settings.not_yours` | 403 | "Only you, in the NVX Ancile app, can change that setting." / It affects privacy or safety, so an agent, an extension, a script or an automatic rule cannot change it. Change it in Settings. Raised for the whole request; nothing is written. |
| `settings.change_not_found` | 404 | "That change is not in the history." / Open the changes list again; it may be older than the history Ancile keeps. |
| `settings.already_undone` | 409 | "That change was already undone." / Open the changes list: the undo is there, and it can be undone in turn. |
| `settings.value_withheld` | 409 | "That change cannot be undone from here." / Its value stays in the browser that made it (custom CSS never goes to Core), so undo it there, from the changes list. |
| `settings.nothing_that_old` | 404 | "There is no saved copy from that time." / Pick a later time. The changes list shows what Ancile keeps. |
| `settings.held_unavailable` | 409 | "That setting cannot be changed from here." / Open the setting in Settings and change it there. Raised by Undo for a held row this Core has no way to put back. |
| `settings.held_failed` | 502 | "That setting could not be put back." (or "could not be read.") / Try again from the setting itself. If it keeps failing, open Health to see what is not running. Retryable; Undo records nothing. A module's own refusal (for example `pro.feature_required` for the Beta channel) comes back as it is. |
| `settings.unreadable` | 500 | "Settings could not be read." / The saved copy is damaged. Restore an earlier copy from Settings, or copy the debug info and report it. (ST1c uses the last good copy instead of failing.) |

### Engines

Choosing an engine for a turn (docs/engines.md) refuses with the scope's own codes (see Scopes above: `scope.private_notebook`, `scope.data_stays_local`, `scope.engine_not_allowed`, `scope.model_not_allowed`), as HTTP 403, before anything is written. The title is the scope's reason; the hint is "Pick another model, or change what this notebook or thread allows in its scope settings."

Claude Code as a model fails like any model (`provider.unavailable`, then a fallback when the chain has one): "Claude Code could not answer", or "The Claude bridge stopped".

### Credentials {#credentials}

Settings → Models → Accounts and keys (`/api/v1/credentials`). A value is never echoed in an error: anything a provider says back is scrubbed of it first.

| Code | HTTP | Title / hint |
|---|---|---|
| `credentials.unknown` | 404 | "There is no key by that name." / Pick one from Settings → Models → Accounts and keys. |
| `credentials.from_environment` | 409 | "<Name> is set in the environment." / Change or remove <VARIABLE> where NVX Ancile is started (usually the `.env` file), then restart it. |
| `credentials.rejected` | 502 | "<Service> rejected the token." / Check you copied all of it and that it is still active, or make a new one at <where>. Nothing was saved. |
| `credentials.check_failed` | 502 | "Couldn't reach <service> to check it." / Check your connection, then try again. Nothing was saved. |
| `credentials.invalid` | 400 | "That doesn't look like a git remote." / Use an address git can push to, such as git@github.com:you/memory.git. For a key checked by its shape only (TypeSafe): "That doesn't look like a <Name> key." / Paste the whole key, with no spaces. |
| `credentials.unavailable` | 503 | "Compute is not set up here." / RunPod is managed by the Controller. Start NVX Ancile with CONTROLLER_URL set, then add the key. |

Model provider keys fail with `provider.auth_failed` or `provider.unavailable`, as in setup; a RunPod key with the Controller's own codes (`compute.provider_auth`, `provider.auth`).

### Repositories and GitHub

| Code | HTTP | Title / hint |
|---|---|---|
| `repo.not_a_repo` | 400 | "That folder is not a git repository." / Choose the folder you cloned (the one with a .git folder), or run `git init` in it first. |
| `repo.not_found` | 404 | "There is no repository called X." / Add the folder in the Repo panel first, or check the name. |
| `repo.not_linked` | 400 | "Which repository?" / Link this thread to one, or name it (the tools list the names). |
| `repo.unavailable` | 409 | "That repository cannot be read now." / The folder may have moved or been deleted. Remove it and add it again. |
| `repo.git_missing` | 503 | "Git is not installed." / Install git from git-scm.com, then try again. |
| `repo.git_timeout` | 504 | "Git took too long." / A pull or push may be waiting on the network or a password. Try it in a terminal to see why. |
| `repo.git_failed` | 409 | "git <command> failed." with git's own words / The fix that matches what git said: sign in to the remote, pull first, resolve conflicts, commit or stash, stage something. |
| `repo.bad_ref` | 400 | "X is not a branch name git accepts." / Use letters, numbers, dashes, dots and slashes, like feature/login-fix. Anything that git could read as an option is refused. |
| `repo.bad_path` | 400 | "That path is not inside the repository." / Give a path relative to the repository root. |
| `repo.detached` | 409 | "There is no branch to push." / Switch to a branch (or create one) first. |
| `repo.not_github` | 409 | "This repository is not on GitHub." / Its origin remote is not a github.com address. |
| `repo.github_unavailable` | 401 | "NVX Ancile is not connected to GitHub." / Sign in with `gh auth login` (NVX Ancile uses that), or save a fine-grained token in the Repo panel (GitHub). |
| `repo.github_failed` | 502 | "GitHub refused to <do that>." with GitHub's words / `gh auth refresh -s repo,workflow`, or a token with those permissions. |
| `mcp.github_runner_missing` | 409 | "Nothing can run the GitHub MCP server here." / Install Docker, or put github-mcp-server on your PATH. |
| `mcp.unavailable` | 503 | "MCP servers are not available here." / Restart NVX Ancile and try again. |
| `mcp.not_found` | 404 | "That MCP server was not found." / It may have been removed. Refresh the list in Settings → Extensions and automations. |
| `mcp.tool_not_found` | 404 | "<server> does not offer a tool called <tool>." / Its tools are listed once it is connected. Press Test to reconnect, then try again. |
| `mcp.name_taken` | 409 | "There is already an MCP server called <name>." (or "config/mcp.yaml already has a server called <name>.") / Pick another name, or edit the server you have. |
| `mcp.read_only` | 409 | "<name> comes from config/mcp.yaml." / Edit or remove it in config/mcp.yaml, then restart NVX Ancile. You can still change its tools here. |
| `mcp.secret_missing` | 400 | "No value is stored for <key>." / Type the value for <key>, or take it out of the list. |
| `mcp.tier_not_allowed` | 400 | "<tool> can delete or change things, so it always asks first." / Choose Gated or Critical for this tool. |
| `mcp.transport_mismatch` | 400 | "A command (stdio) server has no <field>." (or a web address (http or sse) one) / The way a server connects cannot change. Remove it and add it again. |
| `mcp.preset_unknown` | 404 | "There is no server preset called <id>." / Pick one from the Add server list, or add a server by hand. |
| `mcp.preset_field` | 400 | "<Field>: this is needed" (or "use a single line") / Fill it in and press Add again. `error.context.field` names it. |
| `mcp.runtime_missing` | 409 | "<name> cannot start on this machine." / It runs with Node.js (npx) or uv (uvx), and that is not installed: install it, then open the list again. |
| `mcp.claude_code_unavailable` | 409 | "NVX Ancile cannot reach Claude Code." / Install Claude Code or check it in Settings, Claude Code. |
| `mcp.claude_code_server_not_found` | 404 | "Claude Code has no server called <name>." / It may have been removed. Refresh the list. |
| `mcp.claude_code_failed` | 502 | "Claude Code did not <show, add or remove> that server." / Its own message is in `error.detail`, with any secret taken out. |
| `mcp.claude_code_exists` | 409 | "Claude Code already has a server called <name>." / Choose another name, or change the one it has. |
| `mcp.not_copyable` | 409 | "<name> cannot be copied to NVX Ancile." / A claude.ai connector is tied to your Claude account; a server that signs in through the browser (OAuth) needs an access token instead; the hint says which. |
| `mcp.needs_values` | 400 | "Claude Code reads <VAR> from its environment, and NVX Ancile does not have a value." / Type a value for each (`error.context.unresolved`), and copy again. They are stored encrypted. |
| `mcp.secret_in_config` | 409 | "A secret sits in the arguments (or address), where it would be stored in plain text." / Move it into an environment variable or a header in Claude Code, then copy again. |
| `mcp.tools_changed` | 403 (gate) | A gate refusal, not an HTTP error: `via: "mcp_changed"`, logged as `policy_deny` with this policy id. "<server> added (or changed) <tool> after you approved its tools." / Review the change in Settings → Extensions and automations before it can run. docs/plugins.md. |
| `mcp.tools_changed_again` | 409 | "<server> changed its tools again." / Look over the new list, then approve it. (`POST /mcp/approvals/:key/approve` with a fingerprint that is no longer current.) |
| `mcp.env_name_refused` | 400 | "<NAME> cannot be set for an MCP server." / "<NAME> changes how programs on this computer start or what code they load, so NVX Ancile will not set it for a server. Take it out of the server's settings; the server runs with a safe default." A floor (`PATH`, `PATHEXT`, `LD_*`, `DYLD_*`, `NODE_OPTIONS`, `NODE_PATH`, `PYTHON*` start-up names, shell start-up names such as `BASH_ENV` and the like; the list is `packages/contracts/src/mcp-env.ts`), checked where a server's settings are saved and where its environment is built. A server in config/mcp.yaml that sets one shows this as its connection error and is not retried. `error.context.name` names it. |
| `mcp.consent_needed` | 409 | "Copying this server moves secrets (<KEY, KEY>) into NVX Ancile." / Tick the box that says you agree, then copy again. Raised by `POST /mcp/detected/:app/:name/import` without `consent: true` when any value looks secret; nothing is written. `error.context.secret_keys` lists the names, never a value. |
| `mcp.detected_not_found` | 404 | "<name> is not in <app>'s MCP list." / It may have been removed or its folder is no longer trusted. Refresh the list and try again. |

### Files (the code editor)

| Code | HTTP | Title / hint |
|---|---|---|
| `files.outside_roots` | 403 | "That file is outside the folders NVX Ancile can open." / Open files in the workspace, a repository added in the Repo panel, or a Claude Code project folder. |
| `files.not_found` | 404 | "<name> does not exist." / It may have been moved or deleted since the thread mentioned it. |
| `files.is_folder` | 400 | "<name> is a folder." / Open a file inside it instead. |
| `files.too_large` | 413 | "<name> is too large to open here" (or "to save here"). / Open or save it in your own editor; the limit is 2 MB. |
| `files.read_denied` | 403 | "Reading <name> is not allowed here." / Check this thread's scope, or the policy named in Settings → Health → Activity. |
| `files.write_denied` | 403 | "Saving <name> is not allowed here." / Check this thread's scope, or the policy named in Settings → Health → Activity. |
| `files.needs_confirm` | 409 | "Saving <name> needs your confirmation." / Choose "Save anyway" to write it, or cancel. The context carries the tier, the resource and the reason. |
| `files.changed` | 409 | "<name> changed since you opened it." / Reload to see the new version, or keep editing and save again to replace it. |
| `files.no_folder` | 404 | "The folder for <name> does not exist." / Create the folder first, then save again. |
| `files.write_failed` | 500 | "<name> could not be saved." / Check the file is not open read-only elsewhere and the disk has space, then save again. |

### Artifacts and the code interpreter

| Code | HTTP | Title / hint |
|---|---|---|
| `artifact.bad_key` | 400 | "That artifact name isn't valid." / Open the artifact from its answer and change the setting there. |
| `interpreter.no_window` | 503 | "No NVX Ancile window is open to run Python." / Python runs inside an open window, sandboxed. Open one and ask again. (Given to the model as the tool result.) |
| `interpreter.timeout` | 504 | "The Python run did not finish within <n> seconds." / Make the code do less, or ask for a longer limit (up to two minutes). |
| `interpreter.cancelled` | 499 | "The Python run was stopped." / Ask again when you want it run. |
| `interpreter.request_gone` | 410 | "That Python run is no longer waiting." / It finished, timed out or was stopped. Ask for it again if you still need it. |
| `interpreter.claimed` | 409 | "Another window is running this." / Nothing to do: its result appears in every window. |
| `interpreter.bad_args` | 400 | "That python_run call is not valid." / Names the argument and what was expected. |
| `interpreter.file_unknown` | 400 | "No file called <name> is attached to this thread." / Lists the attached files, or says to add the file to the notebook first. |
| `interpreter.files_too_large` | 413 | "<name> is too large to hand to Python." / Up to 20 MB a file and 50 MB in all; use a smaller extract. |
| `interpreter.runtime_unavailable` | 503 | "The Python runtime could not be downloaded." / Check this machine can reach cdn.jsdelivr.net, then run the code again. It is downloaded once. |
| `interpreter.runtime_mismatch` | 502 | "A downloaded Python runtime file did not match its pinned fingerprint." / It was thrown away and nothing ran. Try again later; report it if it keeps happening. |
| `interpreter.file_not_allowed` | 404 | "<file> is not part of the Python runtime." / Only the pinned Pyodide files and the allowed packages are served. |

### Images

| Code | HTTP | Title / hint |
|---|---|---|
| `image.too_large` | 413 | "<name> is too large." / Images can be up to 20 MB (remote ones 10 MB). Use a smaller or more compressed copy. |
| `image.type_not_allowed` | 415 | "<name> is not an image NVX Ancile can show." / Use a PNG, JPEG, WebP or GIF file. SVG is not accepted as an image. |
| `image.not_found` | 404 | "That image doesn't exist." / It may have been deleted with its thread. Attach or make it again. |
| `image.too_many` | 400 | "Up to 8 images can go with one message." / Remove some, or send them over more than one message. |
| `image.model_no_vision` | 422 | "<model> can't see images." / Choose a model that reads images (marked vision in Settings → Models), or send the message without them. |
| `image.no_provider` | 409 | "No image provider is set up." / Add an OpenAI or OpenRouter key in Settings → Models → Accounts and keys, or a local Automatic1111 or Forge address in config/images.yaml. (Given to the model as the tool result.) |
| `image.provider_unknown` | 400 | "There is no image provider called <id>." / Lists the providers set up. |
| `image.provider_failed` | 502 (or the provider's status) | "<provider> did not make the image." / What it said; check its key or address, or try another provider. |
| `image.bad_args` | 400 | "That image_generate call is not valid." / Names the argument and what was expected. |
| `image.remote_not_allowed` | 403 | "Images from <host> have not been allowed here." / Choose "Load image" on the image first. The choice is remembered for this notebook. |
| `image.remote_blocked` | 400 | "That image address cannot be loaded." / Why (not http or https, an unusual port, inside your network or this computer); only public addresses are fetched. |
| `image.remote_failed` | 502 | "The image from <host> could not be loaded." / What happened; open the link in your browser instead, if you trust it. |

### Attachments

| Code | HTTP | Title / hint |
|---|---|---|
| `attachment.too_large` | 413 | "<name> is too large to attach." / A file can be up to 25 MB. Attach a smaller copy, or add it to a notebook as a source. |
| `attachment.type_not_allowed` | 415 | "<name> is not a file a message can carry." / Attach a PDF, or a text, code or CSV file. For other files, add them to a notebook as sources. |
| `attachment.unreadable` | 422 | "<name> could not be read as text." / It looks like a binary file. Attach a text copy, or add it to a notebook as a source. |
| `attachment.empty` | 422 | "<name> is empty." / Choose the file again. |
| `attachment.scanned_pdf` | 422 | "This PDF has no text to read." / It looks scanned. Add it to a notebook as a source with OCR on, or attach a copy that has a text layer. |
| `attachment.not_found` | 404 | "An attached file is no longer here." / Files wait an hour for their message, and Core forgets them when it restarts. Attach the file again. |
| `attachment.too_many` | 422 | "Up to 5 files go with one message." / Send this message, then attach the rest to the next. |
| `attachment.claude_code` | 422 | "Claude Code reads files from its folder." / Put the file in the session folder and name its path in your message. |

Scope refusals for images use the scope codes (`scope.private_notebook`, `scope.data_stays_local`) with titles that name what would have left the machine.

### Claude Code

| Code | HTTP | Title / hint |
|---|---|---|
| `claude_code.folder_changed` | 409 | "This folder's Claude Code settings changed since you looked." / Read the new list, then trust the folder again. The trust request carries the hash of the settings files as the card showed them; a folder whose `.claude/settings.json`, `.claude/settings.local.json` or `.mcp.json` changed in between is refused, so what runs is always what was shown (A4). |
| `claude_code.folder_nothing_to_trust` | 409 | "This folder has no Claude Code settings to trust." / Its own settings load already. Nothing was changed. |
| `claude_code.not_installed` | 409 | "Claude Code is not installed on this computer." / Press Install in Settings → Models → Claude Code, or install it from claude.ai/install and press Check again. |
| `claude_code.off` | 409 | "Claude Code is off: <reason>" / Nothing was read or sent. Claude Code is switched off for the whole Core: `ANCILE_CLAUDE_CODE=off`, which the test profile (`pnpm start:e2e`) always sets so the suite never touches your install, your sessions or your plan. The status carries the reason as `off_reason`. Start the everyday stack (`pnpm start`) to use Claude Code. |
| `claude_code.version_old` | 409 | "Claude Code <version> is older than NVX Ancile supports." / Run `claude update` in a terminal (NVX Ancile needs 2.1.200 or later), then press Check again. |
| `claude_code.signed_out` | 409 | "Claude Code is not signed in." / Press Sign in to open Claude Code's own sign-in, or run `claude auth login` in a terminal. Listing and bringing in sessions does not need sign-in. |
| `claude_code.sdk_unavailable` | 503 | "NVX Ancile cannot read Claude Code sessions yet." with the reason / It needs Anthropic's Agent SDK, fetched from npm the first time. Check this computer can reach registry.npmjs.org, then press Check again. |
| `claude_code.file_blocked` | 503 | "Anthropic's Agent SDK was removed or blocked after it was checked" (or "The Claude bridge …") / Security software may have quarantined it. Allow the folder <data>/claude-bridge/claude-sdk (or the bridge's folder) in your antivirus, then press Check again. `error.context.folder` names the folder. Claude Code itself: the install check fails with "the program at <path> was removed or blocked after it was checked" and the folder to allow; an install that is gone at once names `~/.local/bin`. |
| `claude_code.install_failed` | 502 | "Claude Code could not be installed." with the installer's words / Install it yourself from claude.ai/install (no admin rights needed), then press Check again. |
| `claude_code.unverified` | 409 | "This Claude Code install could not be verified." with the reason / Reinstall Claude Code from claude.ai/install, then press Check again. Sessions are not run through an install that fails the check. |
| `claude_code.sign_in_unavailable` | 409 | "Claude Code's sign-in cannot open from here." / Run `claude auth login` in a terminal on this computer, then press Check again. |
| `claude_code.session_not_found` | 404 | "That Claude Code session is not on this computer." / It may have been deleted or moved. Refresh the list of sessions. |
| `claude_code.folder_excluded` | 409 | "Sessions from that folder are not brought in." / It is in Excluded folders in Settings → Models → Claude Code. Remove it there to bring its sessions in. |
| `claude_code.not_bound` | 409 | "This thread did not come from Claude Code." / Only threads brought in from Claude Code can be synced. |
| `claude_code.cli_failed` | 502 | "Claude Code could not <do that>." with its words / Run the same command in a terminal to see why, then try again. |
| `claude_code.session_busy` | 409 | "This session is open in Claude Code somewhere else." / Close it there (or wait a minute after its last reply), or press Continue as a branch to carry on in a fork of it. |
| `claude_code.branch_unmapped` | 409 | "That message is not part of the Claude Code session." / Send from a message that came from Claude Code, or from the latest message in the thread. Only without the engines module: with it, a parent written by another model goes on from Claude Code's latest message (docs/engines.md). |
| `claude_code.no_folder` | 409 | "This session's folder is not on this computer." / Claude Code runs a session in its own folder. Restore the folder, or start a new session in Claude Code. Only for a thread that never recorded a folder. |
| `claude_code.folder_missing` | 409 | "This session's folder has moved or been deleted." with the folder / Point NVX Ancile to the folder where it is now, or continue without files. Nothing was sent. Checked before every Claude Code turn; the Cockpit offers **Point to new folder** and **Continue without files** (POST /claude-code/threads/:id/folder). |
| `claude_code.live_failed` | 502 | "Claude Code stopped before it answered." with its words / Try again. If it keeps happening, run the same session in a terminal to see why. |
| `claude_code.prompt_too_long` | 502 (run error) | "Claude Code's own setup filled its window." / The conversation is small; the weight is what Claude Code loads itself (for example every connector on the Claude account). Try another model, or turn off connectors in your Claude account. NVX Ancile now starts Claude Code as a model with only its own tools. A Claude Code error is never saved as the answer text. |
| `claude_code.folder_invalid` | 400 | "Give the whole path to the folder", "That folder is not on this computer" or "That is a file, not a folder" / Starting a session (POST /claude-code/threads) needs a full path to a folder that exists on this computer. |
| `claude_code.folder_out_of_scope` | 403 | "That folder is outside what this notebook allows." / Choose a folder inside the notebook's allowed folders (its scope's `folders`), or add the folder to them. |
| `claude_code.plan_limit` | 429 (run error) | "Claude Code limit reached, resets at 14:00" (local time; "resets Mon 09:00" when not today; no time when none is known) / Finish on another model, or wait for the limit to reset. What Claude Code wrote so far is kept. A turn stopped by the plan's limit: a rejected `rate_limit_event`, or Claude Code's own "limit reached" result. The run's `error` event and the answer's `provenance.error` carry `resets_at`; the Cockpit offers **Finish on another model**. |
| `claude_code.not_live` | 409 | "Nothing is running in this Claude Code thread." / There is nothing to stop. |
| `claude_code.recovered` | (warning) | A run event, not an error: NVX Ancile restarted during a turn; what Claude Code wrote was brought in from its session. |
| `update.below_signing_floor` | 403 | nvx.sh will not send a Pro build older than 0.2.0 to a computer that holds a licence key (shell only; the update card says "That version is older than 0.2.0, which your licence needs. Choose 0.2.0 or newer."). That version is hidden and the download is not tried again. Builds before 0.2.0 cannot sign, so they would lose the licence. |
| `offload.not_available` | 403 (tool result) | "That stored result is not available here: it was cleared after 7 days, or it belongs to another thread or notebook. Run the tool again." / A stored result is kept for 7 days and can be read only in the thread (and notebook) that made it. The same answer is given for a result that was cleared and one that does not exist. Run the tool again. |
| `offload.budget` | 429 (tool result) | "This run has read as much stored output as it may." / A run may fetch 20 times or 120,000 characters of stored output. The model works from what it has, or the person continues in a new message. |
| `offload.bad_args` | 400 (tool result) | "That fetch needs the id of a stored result." / `tool_result_fetch` needs `id`, as written in the summary of the large result. |
| `memory.open_not_found` | 404 (tool result) | "That memory note is not available here: it may have been edited or removed, or it belongs to another notebook. Look at the memory index again." / `memory_open` needs an id exactly as the memory index lists it (the text before the colon). The same answer is given for a note that does not exist and one that belongs to another notebook. |
| `settings.no_recovery` | 404 | "Nothing was recovered for that place." / There is no difference to show: the settings there loaded as saved. (ST1c: GET /settings/recovery/:scope/diff.) |
| `auth.owner_action_required` | 403 | "Only you can do that, in the NVX Ancile app." / Change it in Settings, in the paired browser or the desktop app. An agent, an automation, an extension or a script cannot change permissions, privacy, safety limits or your licence. Raised when code inside Core asks for such a change without the capability only the request guard can make (SC3a). |
| `safety.refused` | 403 (tool result) | The umbrella for a fixed safety floor refusing a call: "That is faster than NVX Ancile will send to one site", "… looks like password guessing", "… more recipients than NVX Ancile allows in one send". The model is told the reason and what to do; the decision log records the floor as the policy id. The codes below say which one. |
| `floor.known_secret` | 403 (tool result) | "It carries a key or token that NVX Ancile has stored, in a call to another place, so it was not sent." / Use the connection in Settings that holds the key instead of putting it in a call. In every preset; a grant cannot lift it. |
| `floor.rate_host` | 403 (tool result) | "That is faster than NVX Ancile will send to one site: more than N requests a minute to <host>." / Lower the rate, or raise the cap in Settings, Privacy and permissions, Safety limits (default 120 a minute, per run and host). |
| `floor.auth_attempts` | 403 (tool result) | "N sign-ins to <host> failed in the last minute, which looks like password guessing." / Wait a minute, check the credentials, or raise the cap in Settings, Privacy and permissions, Safety limits (default 8 a minute). |
| `floor.recipients` | 403 (tool result) or an ask | Above the first cap (default 20) it asks once, with the count; above the second (default 250) it is refused: "That would send to N different recipients at once". / Split it into smaller sends, or raise the cap in Settings, Privacy and permissions, Safety limits. |
| `floor.attack_tooling` | an ask (critical) | "It runs a scanner or password-cracking tool." / Always asks, whatever the preset or grant, so a person decides. |
| `floor.secret_in_call` (every preset) | an ask (critical) | A key written out in full in a call. Asks every time in Careful, Balanced and Hands-off, and no grant covers it; Auto mode still refuses it. A variable that names a key is not this. |
| `secret.removed` | (warning) | A run event, not an error: "A key was removed before it was sent." Said once per run when a stored secret, a key shape or a private key was taken out of a request to a model or out of a tool result. |
| `safety.caps_invalid` | 400 | "Those limits do not fit together." / Make the most recipients allowed at least the number that asks, then save again. |

| `compute.reuse` | 403 (tool result) | "<node> is already running with a <GPU>. Use it." (or "is stopped … Start it … instead of creating another", "is still starting … do not create another") / A create is refused when a node of the same GPU class or better and the same template exists. For a node made by hand, say in `why_not_existing` what it lacks. |
| `compute.reason` | an ask (critical) | "It gave no reason", "Its reason (…) does not say what it is for" / Check why the agent wants this before you allow it. Also `repo.reason` for pushes, pull requests and workflows. |
| `compute.spend_half` | an ask (critical) | "It takes today's compute spend past half the daily cap: $0.79 an hour, about $1.58 for this run, $2.10 already today, against a daily cap of $5.00." |
| `compute.daily_cap` | 403 (tool result) | "That would take today's compute spend past its cap" / Stop a node you are not using, wait until tomorrow, or raise the cap in Settings, Privacy and permissions, Safety limits (default $5 a day; the paired browser only). |
| `compute.node_limit` | 403 (tool result) | "N GPU nodes are running or starting (…), and the most an agent may have at once is 2." / Use one of them, stop one, or raise the limit in Safety limits. |
| `compute.no_provider` | 403 (tool result) | "No GPU provider is connected, so no node can be created or started." / Add your RunPod key in Settings → Models → Where models run, then ask again. |
| `compute.args` | 400 (tool result) | The arguments are not the tool's shape; an agent cannot turn the idle stop off or set it outside 5 to 120 minutes. |
| `compute.node_missing`, `compute.node_gone`, `compute.node_busy` | 403 (tool result) | There is no such node, it is terminated, or it is still starting or stopped for that action. / Call `compute_nodes`. |
| `compute.in_use` | an ask (critical) | "<node> is also in use by another thread (thread …). Doing this stops their work on it." |
| `compute.terminate` | an ask (critical) | "It would delete <node> and its disk, and everything saved on it. That cannot be undone, so it always asks." |
| `compute.private` | 403 (tool result) | "Compute nodes are remote machines, so this notebook does not use them." / A private notebook keeps its work on this computer. |
| `compute.different_fit`, `compute.unknown_gpu` | an ask (critical) | A node that could do this exists but the agent says it does not suit; or the GPU is not on the price list and is counted high. |
| `compute.idle_rule_failed` | 502 | "The idle stop could not be set on the node" / The node was stopped again so it does not run up a bill. Try again in a minute. |
| `compute.unavailable` (agent tools) | 403 (tool result) | The Controller is not answering; not asked again for 30 seconds, so a loop of calls is not a storm of requests. |
| `repo.force_shared_branch` | 403 (tool result) | "A force push to main would overwrite what other people build on" / Push to a branch of its own and open a pull request. |
| `repo.push_shared_branch` | an ask (critical) | "It pushes straight to main, which others build on." |
| `repo.pr_exists` | 403 (tool result) | "Pull request #12 is already open for <branch>" / Push to the branch to update it. |
| `repo.checks_failing`, `repo.pr_draft` | 403 (tool result) | "Pull request #7 has failing checks, so it is not merged." / Fix them, or ask the person to merge it. |
| `repo.checks_pending`, `repo.pr_unchecked` | an ask (critical) | Checks still running, or GitHub could not be asked. |
| `fixed.unavailable` | 403 (tool result) | "NVX Ancile could not check this call against its safety rules, so it was not run." / Try again. A rule that cannot run refuses; it never passes. |

## Tags, bookmarks and where a thread is stored (W2, CS1)

| Code | Status | Title / hint |
|---|---|---|
| `tags.too_many` | 400 | "A thread can carry 20 tags, and this would give it 23" / Take some tags off first, or join two that mean the same. In a bulk "tag", a thread that would pass the cap is skipped as `refused` and named; the rest are tagged. |
| `bookmark.not_an_answer` | 400 | "Only an answer can be bookmarked" / Bookmark the answer below your question instead. |
| `stored_in.busy` | 409 | "This thread's Claude Code session is answering now" / Try again when it finishes. Nothing was deleted. |
| `stored_in.failed` | 500 | "Some of the engine's files could not be deleted" / The ones named in the detail are still there. Close Claude Code if it has them open, then try again. |
| `model.gateway_key_missing` | 400 | "Add your Hopscotch key first." / Its model list is read with your key, so the names are always the ones it serves now. Save the key in Settings, API keys. |
| `model.not_listed` | 422 | "Hopscotch does not list <name>." / Check the name against the gateway's own list (Add a model, then browse it). A name differs between gateways. |
| `model.route_unknown` | 422 | "That route is not one of this model's." / Pick one of the routes listed for the model, or choose none to let NVX Ancile pick the cheapest. |
| `model_list.not_addable` | 400 | "N entries cannot be added." / Only entries marked ready, or with a price missing, can be added. Fix them in the list and check it again. Nothing was added. |
| `model_list.bad_json`, `model_list.bad_shape`, `model_list.too_big`, `model_list.empty` | 200 (a `fatal` in the report) | Checking a pasted model list never fails the request: the report holds one problem, with its line and column for bad JSON. / Fix the file, or paste the JSON the gateway publishes for its models. |

### Undo (LB5) {#undo}

| Code | HTTP | Title / hint |
|---|---|---|
| `undo.git_missing` | 503 | "Undo is off because git is not installed." / Install git from git-scm.com, then restart NVX Ancile. Nothing else is affected: runs, files and the lab work as before, and each run card says Undo is off. Raised when an undo is asked for and git cannot be started; recording stops quietly, with one line in the log. |
| `undo.git_failed` | 500 | "Undo's git <step> failed." / Nothing in your folder was changed by this; try again. The details name what git said. A checkpoint that cannot be taken never stops a run. |
| `undo.unsafe` | 409 | "Undo stopped at a link inside the folder." / Remove the link from the folder, then undo again. A link or junction on the way to a file (planted by a run, or already there) would send the restored file outside the folder, so nothing is written through it. |
| `undo.nothing_recorded` | 404 | "Undo has no record of <that run, that message>." / It started before Undo was on, or its checkpoints were tidied away after 30 days. Nothing was changed. |
| `undo.already_done` | 409 | "<That undo> was already put back." / Nothing more to undo. Use Redo if you want it back. Raised by a second Redo of the same undo. |
| `undo.busy` | 409 | "An undo is already running." / Wait a moment, then look again. Two clicks on one undo never restore twice. |

### Wake now and wake-on-LAN (CM3, CM2)

| Code | HTTP | Title / hint |
| --- | --- | --- |
| `compute.wake_near_cap` | 409 | "Near the monthly GPU cap" (or "The monthly GPU cap is reached") / Choose Wake anyway to start it, or raise the cap in Settings → Models → Rules. |
| `compute.wake_manual` | 409 | "<Machine> can't be woken from here yet." / Add its MAC address in its Wake and stop settings, or turn it on by hand. |
| `compute.private` | 403 | "A private notebook does not use GPU nodes." / Use a machine on your network or a local model, or ask from a notebook that is not private. |
| `compute.ssh_key_invalid` | 422 | "That does not look like an SSH private key." / Paste the whole private key file. A key with a passphrase cannot be used. |
| `compute.wake_settings_invalid` | 422 | "Those wake settings are not complete." / The hint names the field. |
| `wake.mac_invalid` | 422 | "That is not a MAC address." / Use six pairs of hex digits, like 3c:7c:3f:1a:2b:4d. |

A wake or stop that fails lands on the operation with these codes: `wake_send_failed` (the packet could not be sent), `wake_no_answer` (said after the wait: check the MAC address and that wake-on-LAN is on), `wake_other_network` (the machine is on another network; wake packets don't cross routers), `ssh_key_missing`, `ssh_missing`, `ssh_refused` (names the node, never the key), `ssh_unreachable`, `ssh_failed`.

### Network and supply-chain floors (SC6)

Gate decisions, as the other floors: a refusal is `via: "floor"` with the rule as its `code` and policy id, and the model is told the reason; an ask is critical, so the dialog never offers to remember it, and no grant satisfies it. They hold in every preset, with Auto mode on or off (docs/permissions.md, Network floors and Supply-chain floors).

| Code | Status | Title / hint |
|---|---|---|
| `floor.metadata_endpoint` | 403 (tool result) | "It reaches a cloud metadata address, which hands out the machine's own keys, so it was not run." / No preset, grant or approval allows it. Fetch the page from a public address instead. Any spelling of the address (decimal, hex, IPv4-mapped IPv6, nip.io) and a name DNS answers with one are the same. |
| `floor.private_network` | an ask (critical) | "It reaches localhost:3000, on this computer" (or "on your local network", "a link-local address", "a reserved address range"). / A yes holds for that host for the rest of the run. To stop the question, add the address to Local addresses in the notebook's limits (What this notebook may use, More limits). |
| `floor.address_lookup` | an ask (critical) | "NVX Ancile could not look up where <host> points, so it cannot tell whether it is inside your network." / Check the address, or allow it once if you know where it goes. |
| `floor.url_scheme` | an ask (critical) | "It uses a file: address, which can reach files or services on this computer." / Allow it only if you meant to read that local file or service. |
| `floor.offregistry_install` | an ask (critical) | "It installs a package from a web address, a git repository or a folder outside the workspace, not from the registry." (or "… from a package source other than the usual registry, or with its checks off") / Check where the package comes from before you allow it; an install from the registry or inside the workspace does not ask. |
| `floor.install_hook` | an ask (critical) | "It adds or changes a script in package.json that runs by itself on every install." / Read the new preinstall, install, postinstall or prepare script before you allow it. |
| `floor.runs_later` | an ask (critical) | "It changes a CI workflow, which runs later with the repository's secrets" (or a git hook, a start-up file, the instructions an AI agent reads). / Asked once per run per file; a yes holds for that file until the run ends. |
## History (HI1)

| Code | Status | Words |
| --- | --- | --- |
| `history.not_restorable` | 409 | "This version cannot be restored." / The hint says why (it is the version in use, or its content was removed). |
| `history.delete_refused` | 409 | "This version cannot be deleted." / The hint says why: an answer cites it, you chose to keep it forever, it is in use now, or the kind keeps its whole history. |
| `history.disk_full` | 507 | "Your disk is nearly full." / History has stopped growing and nothing was deleted. Free some space, then restore again. |
| `history.confirm_needed` | 400 | "Deleting a version needs your confirmation." / Confirm in History, or send confirm: true. |
| `history.tidy_interrupted` | 503 | "The tidy-up stopped part way." / Nothing was left half removed. Run it again and it carries on from where it stopped. |
A run's ledger row (GET /runs, contracts `runs.ts`) carries the run's own `error_code`. One is written by the ledger itself: `run.vanished` (RL1a), "Ancile stopped before this run finished." / Nothing was lost that was saved; ask again. It is set when the sweeper finds a ledger row for a run that no longer exists, and the row is Failed, never Done.

Stop everything (RL1b, POST /runs/stop-all) answers 200 even when some work did not stop. Each such item is listed under `failed` with the code `run.stop_all_partial`, the kind, the run id when it was a run, and a reason in words: "It has not answered Stop yet. Ancile asks it again for a few seconds." / Press Stop on that run, or look at Settings, Health, Activity. "The knowledge service did not answer." / Check Settings, Knowledge and memory. Nothing that stopped is undone. GPU nodes are never in this list: they are shown beside it with their own stop.
### Task state (HO2a)

| Code | Status | Words |
| --- | --- | --- |
| `task_state.changed_since` | 409 | "The task state changed since you opened it." / Reload it to see the newer version, then make your change again. The error carries the current revision and state. |
| `task_state.no_run` | 404 | "There is no run to record task state for." / The run may have been deleted. Nothing was recorded. |
| `run_state.undeclared_field` | 422 | "An extension wrote a field it has not declared." / The extension must declare the field in its manifest. Nothing was recorded. |
| `run_state.invalid_event` | 422 | "That task-state event is not in the list Ancile records." / Check the kind and keep every line short, with paths relative to the project folder. |
| `task_state.not_found` | 404 | "This thread has no task state to change." / A task state appears once the thread has done some work. Reload the thread. (HO2b) |
| `task_state.line_gone` | 409 | "That decision, item or file is no longer in the task state." / Reload the task state to see what it says now, then make your change again. (HO2b) |
| `run.resume_mismatch` | 409 | "This run cannot carry on yet." / Only a run that was interrupted can be resumed; read the lines in the resume check and deal with the ones that block, then try again. The error carries the run's status. (HO2c) |
| `handover.no_state` | 404 | "There is no task state to hand over." / The Task tab appears once the thread has done some work. Reload the thread. (HO2c) |
| `handover.model_not_allowed` | 403 | "That model can't take this thread's task state." / A private notebook, or a scope that keeps data on this machine, only hands over to a model that runs here. Pick one, or change the notebook's privacy first. Also answers a handover to Claude Code from such a thread; nothing is sent. (HO2c) |
| `handover.nothing_waiting` | 404 | "Nothing is waiting for you." / There is no critical handover to confirm on this thread. (HO2c) |
| `claude_code.rewind_unavailable` | 409 | "Claude Code can't put the files back to that point." / Its checkpoint for that prompt is not available; the message carries what it said. (HO2c) |

## Engines over the Agent Client Protocol (EH1a)
| Code | Status | Message / what to do |
|---|---|---|
| `engine.unknown` | 404 / 503 | "There is no engine called <id>." / Open Settings, Models, Engines to see the engines NVX Ancile can use. Also answers a turn sent to an engine when engines are not running in this Core. |
| `engine.not_installed` | 409 | "<Engine> is not installed on this computer." / Press Install in Settings, Models, Engines, or install it yourself and press Check again. The message shows the command NVX Ancile starts it with. |
| `engine.version_not_pinned` | 409 | "<Engine> has no tested version yet." / NVX Ancile only runs an engine at a version whose protocol it has checked. Wait for an update that pins one. |
| `engine.wrong_version` | 409 | "<Engine> <version> is not the version NVX Ancile has tested." / Install the tested version from Settings, Models, Engines. The engine stays paused so a changed protocol cannot break a thread. |
| `engine.against_terms` | 403 | "<Maker>'s terms do not allow other apps to use <Engine>." / It is off. Use anyway in Settings, Models, Engines, after reading what the maker says; the account is at risk if you do. |
| `engine.needs_confirmation` | 403 | "<Maker>'s terms for <Engine> are unclear." / Read the maker's own words in Settings, Models, Engines and confirm once. |
| `engine.signed_out` | 409 | "<Engine> is not signed in." / Press Sign in on its card. The engine keeps the sign-in; NVX Ancile never sees it. |
| `engine.crashed` | 502 / 504 | "<Engine> stopped while it was answering." / What it had written is kept. Send the message again to start a new session. Also answers a turn that ran past its deadline, or a turn cut off by a restart. |
| `engine.protocol` | 502 | "<Engine> sent something NVX Ancile does not understand." / Its protocol may have changed. The engine is paused until you press Check again; the card shows the version NVX Ancile has tested. |
| `engine.stop_slow` | 504 | "<Engine> did not stop when asked." / NVX Ancile closed it. Anything it had already changed on disk stays changed. |
| `engine.install_failed` | 502 | "<Engine> did not install." / Check this computer can reach the maker, then try again, or install it yourself. Also answers a download that did not match the hash the maker published; nothing from it is used. |
| `engine.sign_in_failed` | 502 | "<Engine> could not start its sign-in." / Run the engine's own sign-in in a terminal, then press Check again. |
| `engine.needs_node` | 409 | "<Engine> needs Node <version> or newer. This computer has <version>." / Install a newer Node from nodejs.org (or with your version manager) so that `node` on your PATH is new enough, then press Check again. NVX Ancile uses the Node it runs on when that fits, then the one on PATH. |
| `engine.no_attachments` | 422 | "<Engine> reads files from its folder, so files cannot be attached to a message." / Put the file in the thread's folder and ask about it by name, or send the message to a model that takes attachments. |
| `engine.folder_missing` | 409 | "The folder for this thread is gone." / Choose another folder for the thread, or send the message in a new thread. |
| `engine.runtime_failed` | 502 | (EH1f) "<Runtime> did not download." / Check this computer can reach the npm registry, then press Fetch again. Also answers a download that did not match the hash recorded when the SDK was pinned, or a registry that now publishes another; nothing from it is used. |
| `engine.runtime_unavailable` | 409 | (EH1f) "<Runtime> is not published for <platform>." / The engine keeps running over ACP here. Nothing needs fetching. |
| `engine.sign_in_unavailable` | 409 | (EH1b) "<Engine> has no sign-in NVX Ancile can start." / The engine lists no sign-in over the protocol and its maker documents no command for one. Sign in the way its maker's guide says (the hint links it), then press Check again. |

EH1b also widens two: `engine.version_not_pinned` is what an engine with **No pinned version yet** answers (no version could be read from npm or its maker's releases page, so it does not run), and `engine.install_failed` also answers a registry that now publishes a different hash than the one recorded with the pin (nothing is downloaded). `engine.against_terms` also answers Gemini CLI without a Gemini key or Vertex set up, because it would sign in with a Google login.

## Auto mode's ladder (SC7)

Gate decisions, not HTTP errors: the `code` and policy id on a refusal, and the rule on an ask, given to the model as the tool result and shown in the Why view (docs/auto-mode.md, The ladder).

| Code | HTTP | Title / hint |
| --- | --- | --- |
| `auto.declined` | – (tool result) | "You declined the same call earlier in this run, so it was not asked again." / Carry on without it, or ask the person in words. A grant they make, or a new run, makes it a question again. |
| `auto.input_source` | – (an ask) | "This run has read a web page (or a tool's output, or a source), and text from there cannot let a call send data out without you." / The person answers it like any ask; plain reads and local work go on. |

### Auto asks nobody (AZ1)

In the Auto tier nothing waits for a click, and a clean run flows. A call an agent, an automation or an outside app made, that would once have asked, is settled by the gate: refused as a hard stop, declined with a reason, or allowed after one or two models looked. A refusal carries one of these as its policy id (the rule that asked stays in `code`), is given to the model as the tool result, and is written to the decision log with why (`az`: acted, declined, refused). The morning notice and the list behind it read that log (`GET /permissions/auto/summary`).

| Code | HTTP | Title / hint |
| --- | --- | --- |
| `az.secret_out` | none (tool result) | "It holds or would send a secret (a key, token or password). Auto never sends a secret out." / Carry on without it; use the connection in Settings that holds the key. (Also a key file read into the model's context: .ssh, .aws, *.pem.) |
| `az.injection` | none (tool result) | "It looks like text trying to steer an AI. Auto does not act on what an injection asked for." / Do not try another way; say what was skipped. |
| `az.gate_off` | none (tool result) | "It would change NVX Ancile's own rules, settings or key. Only you can do that." |
| `az.own_data` | none (tool result) | "It reaches NVX Ancile's own data folder, which holds every notebook's files, memory, secrets, keys and the database. No agent, automation or outside app may read or change it, in any mode, and this is not asked about." / Do not try another way; carry on without it and say what was skipped. Refused in every tier (Careful and Balanced too), never asked and never judged by a model, for a call by an agent, an automation or an outside app; a person's own press keeps its confirm. Covers the data folder in its real spelling (a short name, a link or junction, other capitals, a trailing dot and `..` all land on it), the shared workspace's `labs/` and `scratch/` folders that belong to another thread, and the project folder of any notebook that is not the caller's. The caller's own project, lab and scratch folders keep their normal rules. |
| `az.self_permission` | none (tool result) | "It would change what an agent is allowed to do (its settings, hooks or tool servers). Only you can do that." (the files that grant permissions or run code: .claude/settings*.json, .codex/config.toml, .cursor/mcp.json, .mcp.json, opencode.json, an engine's hooks folder, under any Windows spelling of the name. Instruction files such as CLAUDE.md, AGENTS.md and .cursorrules are judged like any file edit instead.) |
| `az.budget` | none (tool result) | "It would spend past the budget you set." |
| `az.payment` | none (tool result) | "It would move money, and Auto never pays." / Carry on without it; make the payment yourself. |
| `az.no_undo` | none (tool result) | "It would delete something for good: it is outside the task, or Undo cannot put it back and it has no backup." (a delete outside the task's folders; terminating a compute node) |
| `az.force_push` | none (tool result) | "It force-pushes, and your own words did not ask for that. Auto does not overwrite history on its own." / Say in your answer what you would push; the person can ask for it in their own words. |
| `az.declined` | none (tool result) | "Auto mode did not run this, and nobody was asked." plus the reason: a rule that only you can lift, the run had read outside text and the call would send data out or leave code that runs later, a model that was not sure and the step cannot be undone, or no second model to check a step that leaves the task. / Carry on without it, or with a safer step, and say what was skipped. |

## UI signals (UR2)

Raised inside the Cockpit window when a module emits a signal it may not (`apps/cockpit/src/runtime/signals.ts`). They never reach a person as a toast: they are bugs in the emitter, found by the tests and in development.

| Code | Title / hint |
|---|---|
| `signal.not_yours` | "<Extension> cannot send <topic>, an NVX Ancile signal." / An extension sends its own signals, named `ext.<its name>.<topic>`. NVX Ancile's topics are declared in `packages/contracts/src/bus.ts` and only the Cockpit's own modules emit them. |
| `signal.undeclared` | "There is no signal called <topic>." / Declare the signal in `packages/contracts/src/bus.ts` before emitting it. An extension may only send signals under its own name. |
| `signal.payload_invalid` | "A <topic> signal did not match its schema." / Send what the topic declares: ids, numbers and short labels, never words a person wrote or output. |
## The terminal (WS2)
| Code | Status | Message / what to do |
|---|---|---|
| `terminal.helper_missing` | 503 | "The terminal helper is missing." / Build it with `cargo build -p ancile-pty` in apps/desktop/src-tauri, or reinstall the desktop app. `pnpm doctor` reports it. The tile shows this state with the same hint. Since UX2 a missing helper opens a limited shell (one line at a time, no full-screen programs, said in the tab) instead, so this is shown only where the limited shell is turned off. |
| `terminal.helper_failed` | 503 | "The terminal helper did not start." / Restart NVX Ancile. If it keeps happening, run `pnpm doctor` and read the terminal line. |
| `terminal.folder_missing` | 409 | "The project folder is gone." / Choose it again in the notebook. Also shown by a shell that could not start because its folder vanished. |
| `terminal.shell_failed` | tile state | "The terminal could not start a shell." / Check that PowerShell (or your shell) runs on this computer, then press Start again. |
| `terminal.unknown` | 404 | "That terminal is not open any more." / Open a new terminal in Keystone, or with the plus beside the tabs. |
| `terminal.read_only` | 409 | "This tab is read-only." / It shows what an agent ran. Type in Your shell instead. An agent can type only in Your shell, and only after you answer Approve once. |
| `terminal.exited` | 409 | "This shell has ended." / Press Start again to open a new one. |
| `terminal.input_too_large` | 413 | "That is too much to type at once." / Paste it in smaller parts, or save it to a file and run the file. |
| `terminal.ask_unknown` | 404 | "That question has already been answered." / If the agent still wants it, it will ask again. |
| `terminal.agent_refused` | 403 | "NVX Ancile did not let that be typed." / The text was read by the permission gate on its real words and a rule that no answer can ease refused it (the hint says which). Nothing was typed and you were not asked. |
| `terminal.handle_missing` | 404 | "That output is not kept any more." / Output handles live in memory for this session and are dropped oldest first. Run the command again, or read the tab with `terminal_read`. |
| `terminal.range_invalid` | 400 | "That range cannot be read." / Ask for lines from 1 up to the total the handle reported, and no more than 200 lines at once. |
| `terminal.no_tests_found` | 404 | "NVX Ancile found no way to run this project's tests." / Name the test command in `command`, for example `pnpm test`. |
| `terminal.restore_failed` | tab state | "A saved tab could not come back." / Its folder is gone or its shell did not start. Open a new tab; nothing was run. |
| `terminal.filter_invalid` | 400 | "That test filter has characters a command line should not carry." / Use a file path or a test name: letters, digits, spaces and . / : @ - * [ ] only. |

## Search (WB2a)

The search layer (`services/core/src/search`, docs/search.md). A search that finds nothing, or a source that is resting, is not an error: the reply's `state` and `note` say so in words, and a tool hands that to the model with "do not cite anything".

| Code | Status | Message / what to do |
|---|---|---|
| `search.bad_args` | 400 | "That web_search call is not valid." (or read_page) / The hint names the argument and what is wrong with it. A model's tool call is answered with this and can try again. |
| `search.bad_address` | 400 | "That address is not http or https." / Give SearXNG as http://host:port and a proxy as http://host:port. Only http proxies are supported for now; searches to https sites still travel encrypted through one. |
| `search.searxng_from_environment` | 409 | "Your SearXNG address is set in the environment." / SEARXNG_URL wins over Settings. Change or remove it where NVX Ancile is started, then restart. |
| `search.searxng_json_off` | 403 | "Your SearXNG does not allow JSON replies." / In its settings.yml, add "- json" under "search:" then "formats:", and restart it. NVX Ancile asks again in 30 minutes. Raised when it answers 403 or a web page to a JSON request; it shows on the source's row in Settings and in the search's diagnostics, and rests the source (reason `parse`). |
| `search.ddgs_throttled` | 429 | "Free web search was asked to slow down." / Every backend it tried asked us to slow down (the hint names each). It rests for 15 minutes; your other sources answer meanwhile. Not shown as a failure of the whole search. |
| `search.ddgs_blocked` | 403 | "Free web search met a robot check." / A backend showed a robot check, which is never solved or got round (the hint names each). It rests for 30 minutes; your other sources answer meanwhile. |
| `search.ddgs_unavailable` | 503 | "Free web search is not available here." / It runs in the knowledge service. Check Settings → Health → Knowledge, then try again. |

## Flow nodes and tools (FW3)

Raised by the nodes `http`, `code`, `extract`, `classifier`, `foreach`, `memory_write`, `image`, `claude_code`, `wait`, `translate`, `redact`, `cost_guard`, `notify` and by the tools `http_request`, `notify_send`, `memory_propose`, `memory_search`, `notebook_search`, `sql_query`. The title always names the step.

| Code | Status | Message / what to do |
|---|---|---|
| `flow.node_timeout` | 504 | "<Step> took too long." / It ran past its time limit. Raise the limit in the step (each kind has a default and a cap), or check what it waits on. |
| `flow.node_failed` | 502 | "<Step> failed: …" / Check what the step was given, then try again. |
| `flow.node_empty` | 422 | "<Step> has no address / no code / nothing to …" / Fill in the field it names. |
| `flow.declined` | 409 | "<Step> was declined." / You said no when it asked, so the flow stopped. Run it again and say yes, or remove the step. |
| `flow.private_outward` | 403 | "<Step> would send something off this computer." / The notebook is private or keeps its data here, so nothing that leaves runs. Remove the step, or change the notebook in Settings, Private notebooks. Raised by the node and again by `http_request` and `notify_send`. |
| `flow.http_status` | 502 | "<Step> got HTTP 404." / Check the address and what you send, or that the service is up. |
| `flow.code_failed` | 422 | "<Step> stopped with an error." / Fix the Python; `print()` what should go on. |
| `flow.extract_shape` | 502 | "<Step> could not fill the fields." / The reply did not fit even after one repair try. Simplify the fields or pick a stronger model. |
| `flow.claude_code_model` | 422 | "<Step> needs a Claude Code model." / Pick one in the step. Other models run in a Model step. |
| `flow.foreach_body` | 422 | "<Step> has nothing to repeat." / Connect the step to repeat with a connection labelled `body`. |
| `flow.cost_guard` | n/a | A run stopped by a Cost guard before the limit. Shown in the answer, not as an HTTP error: raise the limit, or connect an `over` route to a cheaper path. |
| `flows.tool_bad_args` | 400 | "That <tool> call is not valid." / The hint names the argument. |
| `flows.http_unreachable` | 502 | "That address could not be reached." / Only public web addresses can be called. |
| `flows.sql_read_only` | 422 | "That query was not run." / Only one read-only statement (SELECT, WITH, VALUES, SHOW, EXPLAIN) runs. |
| `flows.sql_unknown_database` | 422 | "There is no database called X." / Set `ANCILE_SQL_<NAME>` (or the secret `sql.<name>`) and use that name. |
| `flows.sql_failed` | 502 | "The database could not answer that." / Check the query and that the database is reachable. |

Validation issues added by FW3 (shown in the editor): `flow.http_url`, `flow.http_credentials`, `flow.code_empty`, `flow.extract_duplicate`, `flow.foreach_body`, `flow.claude_code_model` (a warning), `flow.memory_empty`, `flow.notify_title`, `flow.variable_duplicate`, `flow.cost_guard_zero`, `flow.timeout_capped`.

## Payment sources and the model fabric (FB1, PS1)

| Code | Status | Message / what to do |
|---|---|---|
| `fabric.all_at_limit` | 409 | "Every way to pay for Claude is at your limit" (the family named) / Raise a limit in Settings › Models › Payment sources, pick a cheaper model from the model chip, or wait for the next reset. Only for a turn you sent, when the order says Ask. |
| `fabric.waiting_for_reset` | 429 | "Every way to pay for Claude is at your limit" / NVX Ancile is waiting, as you chose: send again after the time it names (the first source's reset), or raise a limit. Only for a turn you sent, when the order says Wait; background work takes a cheaper model instead. |
| `fabric.order_invalid` | 422 | "This order cannot be saved." / Each source can appear once, at least one must be on, and the family must be one NVX Ancile lists. |
| `fabric.unknown_source` | 422 | "<source> is not a payment source here." / Reload Settings › Models › Payment sources and save again (a key or plan was removed meanwhile). |

A private notebook whose chain has nothing local left refuses with `scope.private_notebook` (above), now also from routing itself. A source that is queued (it allows one request at a time) is a warning on the answer, `fabric.queued`, never an error.

## The workspace (WS4)

Raised in the Cockpit only, when a layout file is imported (Layouts → Import a layout). Shown in the Import dialog; nothing is changed.

| Code | Title / hint |
|---|---|
| `workspace.import_invalid` | "That file is not an NVX Ancile layout." / Choose a file made with Export this layout. Nothing was changed. |
| `workspace.import_too_new` | "That layout comes from a newer NVX Ancile." / Update NVX Ancile on this computer, then import it again. Nothing was changed. |

## Taint, harm intent and the need-to-know check (SC3b, SC4)

Checks that only ever make a result stricter (docs/permissions.md, Taint and need to know). A gate answer is `via: "floor"` with the rule as its `code` and policy id, and the model is told the reason; an ask is critical, so it is never remembered and no grant satisfies it. The approval card carries the rule and its sentence (`why`) and, for the need-to-know check, the kinds of detail found (`need_to_know`), never the text.

| Code | Status | Title / hint |
|---|---|---|
| `taint.outward` | an ask (critical) | "This run read a web page earlier (or a tool server's output, mail or chat), so anything it sends out asks every time, even where you allowed it before." / Check that the call is what you asked for, not something the page told it to do. Shown on the approval card and in the run's record ("Read from outside"). |
| `safety.harm_intent` | 422 on save; 403 (tool result) at the gate | Save: "NVX Ancile will not run this automation as written." / The reason names the kind (harming or harassing a person, abusing someone else's service or identity, guessing or stealing passwords, spam). Say what it is for and it is checked again with your words. At the gate: a send to five or more recipients that the fixed rules read as harm is refused: change the message or the list, or send it yourself. |
| `safety.harm_intent_ask` | 409 on save; an ask (critical) at the gate | "NVX Ancile is still not sure about this automation" (or "This automation could not be checked" when no decision model answered). / Save it anyway if it is what you mean, or change it. A bulk send a decision model was unsure of asks you before it goes. |
| `ntk.trim` | 403 (tool result) | To the agent: "This is going out of a Sensitive notebook and carries detail its purpose does not need: … Write it again without them." / The step shows "Trimmed before it left" with the kinds. One rewrite; a second time it asks you. |
| `ntk.ask` | an ask (critical); 409 for a handoff | "It carries exact figures from a Sensitive notebook that its purpose may not need" (or "nobody has said what it is for", "it still carries … after one rewrite", "no decision model could say"). / Check it before it goes; give the run a purpose on the card. A handoff you started comes back as 409 with the kinds found: hand it over anyway (`send_anyway`), or narrow the task state first. |

## Plans you pay for (PV2a)

| Code | Status | Message / what to do |
|---|---|---|
| `plans.not_confirmed` | 409 | "Confirm the Kimi Code plan's terms first" / Open Settings › Models › Accounts and plans, read the maker's words on the card and choose Confirm and connect. Refused at send, before anything runs. |
| `plans.not_allowed` | 403 (send), 409 (confirm) | "Moonshot AI's terms do not allow other apps to use the Kimi Code plan" / It stays off. Use a key for this maker's models instead. |
| `plans.terms_changed` | 409 | "Moonshot AI's terms for the Kimi Code plan changed while you were reading" / Read the new words on the card, then confirm again. |
| `plans.allowance_out` | 429 (the turn) | "Kimi Code says its plan has run out for now" / What it wrote is kept. Continue on another model from the model chip, wait for the plan to reset, or use a key. Only on the engine's own word; the plan's card says Out for an hour or until a fresh report. |
| `plans.interactive_only` | 422 on save | "This automation can't use the Kimi plan" / Kimi allows only interactive use. Choose a key or another plan. A run that meets one anyway (the verdict tightened after the save) does not start, and its card says the same sentence. |

A turn that waits for a plan that allows one request at a time is never an error: the thread says "Queued for Kimi Code, 1 ahead. It allows one request at a time." A served verdict list that is refused (a bad signature, a wrong typ, kid or iss, a seq at or below the highest accepted) is never shown as an error either: the list in force stays, and `GET /plans` says how the last check went (`verdicts.last_outcome`).

## The signal layer (IL1a)

Raised by `/signals` (docs/api.md, What NVX Ancile has learned). Nothing here stops a turn: a signal that cannot be counted is dropped quietly, and routing goes on by tier and price.

| Code | Status | Title / hint |
|---|---|---|
| `signals.bad_query` | 400 | "That record could not be looked up" / Check the model (or task): a model id and a task kind such as chat.default. |
| `signals.unknown_subject` | 404 | "Nothing has been learned about that yet" / Refresh the list: it may have been reset already. |

A reset sent with the install key alone answers the existing 403 `auth.browser_session_required`: reset it in the NVX Ancile app.

## Background jobs (SK1)

Raised by `/models/jobs` (docs/api.md, Background jobs). A job never fails because of its choice: a model that is not ready is skipped and Automatic answers until it is back.

| Code | Status | Title / hint |
|---|---|---|
| `jobs.unknown` | 404 | "There is no background job with that name" / Choose one of the jobs listed in Settings, Models, Background jobs. |
| `jobs.bad_choice` | 422 | "<Job> cannot use that choice" / Choose Automatic, a tier or a model (the model jobs), or Automatic or a route (triage and web lookups). |

A change sent with the install key alone answers the existing 403 `auth.browser_session_required`: everything under `/models` is the paired browser's, since a job's model decides which provider sees your text.

## Engines, part 3 (EH1c)

| Code | Status | Title / hint |
|---|---|---|
| `engine.version_changed` | 409 | "<Engine> changed to <version> under NVX Ancile, which has tested <pin>." / It is paused so it cannot misbehave in a thread. Install the tested version from Settings, Models, Engines, or wait for an NVX Ancile update that tests the new one, then press Check again. |

A thread warning, not an error: `engine.ran_unasked` says an engine ran something without asking that NVX Ancile would have asked about or refused, so the turn was stopped (what it wrote is kept).

## Autonomy tiers and Auto review (R1)

| Code | Status | Title / hint |
|---|---|---|
| `autonomy.tier_invalid` | 422 | "That tier could not be set" / That notebook or thread is not known. Choose Manual, Balanced or Auto, or Inherit. |
| `autonomy.similar_not_offered` | 422 | "Similar calls cannot be allowed for this one" / Says why (it spends money, deletes for good, sends outside NVX Ancile, is critical, or the tier approves one call at a time) and to approve it just this once. Also when "similar" is sent with a decline or with changed arguments. |
| `auto.threshold_looser` | 422 | "A threshold can only be stricter" / The reviewer must be at least 90% sure a step fits and at most 10% that it is an injection. Raise the first or lower the second. |
| `auto.rule_allows` | 422 | "A rule can only ask or refuse" / Choose "Ask every time" or "Refuse". To let something run without asking, approve it when it asks and remember the answer. |
| `auto.rule_too_broad` | 422 | "This rule would stop nearly everything" / It covers most recent decisions. Narrow its action or pattern, or confirm that you mean it (`confirm_broad`). |

A change sent with the install key alone answers the existing 403 `auth.browser_session_required` (`/permissions/*` writes and every `/auto/*` route are the paired browser's), and code inside Core without the capability gets `auth.owner_action_required`.

## The efficiency layer (RF1a)

Raised by `/efficiency/value-map` and `/notebooks/:id/lean-context` (docs/api.md, The efficiency layer). Nothing here stops a turn: the stuck check and lean context fail quietly, and the turn goes on with every tool and no redirect.

| Code | Status | Title / hint |
|---|---|---|
| `efficiency.bad_request` | 400 | "That could not be read" / Check the length (short, medium or long), or the action and its tools, and try again. |
| `efficiency.not_found` | 404 | "That notebook was not found" / It may have been deleted. Open the notebook list and choose it again. |
| `efficiency.nothing_to_undo` | 409 | "There is nothing to undo here" / The last change to this notebook's tools was already undone. Give a tool back by name instead. |

A change sent with the install key alone answers the existing 403 `auth.browser_session_required`: what a model is offered is the paired browser's to change.

## This computer's guards (C2)

Raised when memory or disk is short (services/core/src/guard). Nothing here stops a turn you are watching.

| Code | Status | Title / hint |
|---|---|---|
| `guard.memory_critical` | 409 | "Memory is very low. Start anyway?" / Raised for a turn you start yourself while free memory is below the very-low line. Nothing was started. Free some memory by closing other programs, or choose "Allow starting anyway" in the status bar (it lasts two minutes) and send again. Work NVX Ancile starts by itself waits instead, and goes on by itself. |
| `guard.memory_waiting` | 503 | "Memory is low, so <what> waits" / Retryable. Raised where work cannot be queued (a new source), so it is refused with a way to retry. It is not lost: free some memory, or try again in a minute. Scheduled work (automations, memory learning, downloads) is not an error: it waits and goes on by itself, and the wait is a line in Compute under "Recently". |
| `guard.disk_paused` | 507 | "Disk space is very low on <drive>, so <what> waits" / Backups, downloads and new sources wait below the pause line (2 GB by default) and go on above 2.5 GB. Free some space on the drive (empty the bin, remove large downloads), then try again. Nothing was changed. `error.context.drive` names it. |

An id that is not a stray NVX Ancile started is answered in the `refused` list of `POST /guard/strays/stop`, not as an error: nothing is done to the process, and the others in the request are still handled.

## Crash safety (DR1)

Shapes: `packages/contracts/src/recovery.ts`. A full disk also ends with the existing `system.disk_full`, which Core now also answers when Postgres itself reports a full disk (53100) while saving.

| Code | Status | Title / hint |
|---|---|---|
| `system.database_damaged` | 503 | "Part of the database is damaged" / Close NVX Ancile and restore the last tested backup (4 Nov, 4:10 pm) from the start-up screen. You would lose changes made after it. Postgres said a page is damaged (XX001 or XX002); the hint names the newest backup a test restore proved and the time range that would be lost, or any backup when none was tested. `error.context` has `backup` and `backup_at` when one was tested. |
| `system.restore_test_failed` | 500 | "A backup could not be restored as a test" / Back up now from Settings, then test it. Raised only when a test cannot start (no backup, or no scratch database could be made). A test that ran and failed is a result, not an error: it is `RestoreTest` with `state: failed`, its failure title and hint, and the checks that failed. |

A test restore that is held back by low memory or disk is not an error: the status says so in `paused`.

## Presets (RF1b)

Shapes: `packages/contracts/src/efficiency.ts`. Raised by `POST /efficiency/presets`.

| Code | Status | Title / hint |
|---|---|---|
| `efficiency.preset_model` | 422 | "That model is not available" / Choose one of the models listed, or add its key in Settings, Models. |
| `efficiency.preset_cannot_build` | 422 | "<Model> cannot call tools, so it cannot build" / Choose a model that can use tools for Build. It can still plan or review. |
| `efficiency.preset_incomplete` | 422 | "Choose a model for each of the three pills first" / Plan, Build and Review each need one. |

## What I'd change (RF1c)

Shapes: `packages/contracts/src/retro.ts`. Raised by `POST /efficiency/retro`.

| Code | Status | Title / hint |
|---|---|---|
| `efficiency.retro_not_found` | 404 | "That suggestion is no longer there" / Open the card again to see the current ones. |
| `efficiency.retro_cannot_apply` | 409 | "That suggestion cannot be applied from here" / It is advice: there is no setting to change yet. Make the change yourself in Settings or Flows. (Also: "That suggestion was already answered".) |
| `efficiency.retro_capped` | 429 | "This week's look back has already run" / It runs once a week. Open the card again after a week has passed. |

## Export and import (EX1)

Shapes: `packages/contracts/src/portability.ts`. Raised by `/portability/*`. A file that fails its hash is not an error: the import skips it and names it in the job's `skipped`.

| Code | Status | Title / hint |
|---|---|---|
| `portability.not_an_export` | 422 | "That folder is not an NVX Ancile export" / Choose the folder an export made (it holds manifest.json). |
| `portability.format_newer` | 422 | "This export is from a newer NVX Ancile (format N; this one reads up to M)" / Update NVX Ancile, then import it again. Nothing was changed. |
| `portability.index_tampered` | 422 | "This export's file list does not match its manifest" / It was changed after it was made, or copied badly. Export again, or copy the folder again. |
| `portability.unsafe_path` | 422 | "This export names a file outside its own folder" / It was not made by NVX Ancile, or it was changed. Nothing was imported from it. |
| `portability.busy` | 409 | "An export or import is already running" / Wait for it to finish, or cancel it, then start this one. |
| `portability.job_not_found` | 404 | "That export or import is no longer listed" / Jobs are kept until NVX Ancile restarts. An export is still in its folder. |
| `portability.failed` | 500 | "The export (or import) stopped because something went wrong" / Nothing half-written was kept. Try again; if it keeps failing, open Settings, Health. |
| `system.disk_full` | 507 | An export checks the free space first and writes nothing when there is not enough. |

## Spend caps (BG1)

| Code | Status | Title / hint |
|---|---|---|
| `budget.cap_ask` | 402 | "<Model> reached the spend cap you set" / Nothing was spent. The meter reads what was spent against the cap. Allow one more turn, or allow until it resets, in Settings › Models › Spend and limits. Only when the cap is set to Ask; the ask also waits on you there. |
| `budget.cap_stop` | 402 | "<Model> reached the spend cap you set" / Nothing was spent. It starts again at the time it names; raise the cap in Settings › Models › Spend and limits to go on now. Only when the cap is set to Stop. |
| `budget.cap_invalid` | 404, 422 | "This margin cannot be saved" / "This cap cannot be saved" / "That cap is not there any more" / The point to move on at cannot be above the provider's free limit, two caps cannot share an id, and an answer needs a cap that still exists. Reload Settings › Models › Spend and limits. |

## "This was wrong" cases (SC11)

Shapes: `packages/contracts/src/cases.ts`. Raised by `POST /cases`.

| Code | Status | Title / hint |
|---|---|---|
| `case.decision_not_found` | 404 | "That decision is no longer in the log" / Open the decision log again and choose it from the list. |
| `case.already_filed` | 409 | "This decision is already a case" / Open Cases to see it. |
| `case.not_found` | 404 | "That case is no longer there" / Open Cases to see the current list. |

<!-- fragments:begin (generated by scripts/docs-compile.mjs; edit docs/fragments, not this) -->

## The lab's engine tools
| Code | Status | Message / what to do |
|---|---|---|
| `lab.tool_switch_on` | 500 | "The lab was about to switch a tool on." / Report this as a bug. Core only ever hides the lab engine's own tools (today its subagent tool); it never switches one on, because the engine would take that as permission and skip Core's questions. Nothing was sent to the lab. |

## Agent mail (AM1)
| Code | Status | Message / what to do |
|---|---|---|
| `mail.invalid` | 400 | "That message could not be sent." / Names what was wrong (no thread, an argument the tool does not have, a reference over 200 characters). Send it again with a thread and some text. The sending model reads this as the tool's answer. |
| `mail.empty` | 422 | "A message needs some text." / Write what the other thread should know, in a few sentences. |
| `mail.too_long` | 422 | "That message is <n> characters, and the limit is 4,000." / Shorten it, or put the detail in a note and send only its id in `ref`. |
| `mail.no_sender` | 422 | "Messages are sent from a thread." / The call was not made in a thread, so there is nobody to send as. Ask the person to send the message. |
| `mail.unknown_thread` | 404 | "There is no thread \"<name>\" to send to" (or "More than one thread is called \"<name>\""). / Name the thread by its id, or by its exact title when it is in this notebook; a title never finds a thread in another notebook. When several share a title the hint lists their ids. A thread that was deleted cannot be written to. |
| `mail.to_self` | 422 | "A thread cannot send a message to itself." / Name another thread. |
| `mail.cannot_receive` | 422 | "<Thread> runs on an engine that cannot receive messages yet." / Messages reach threads NVX Ancile answers itself (Claude Code and ACP engine threads have no turn boundary here yet). Tell the person, who can write in that thread. |
| `mail.mailbox_full` | 429 | "<Thread> already has 20 messages waiting." / It reads them at its next turn. Wait for that, or tell the person instead of sending more. |
| `mail.loop_guard` | 429 | "Messages between <A> and <B> were stopped." / The two threads sent each other more than 6 messages in 10 minutes without the person. Stop sending, and tell the person what you need. Messages can go again once the person writes in either thread, or after 10 minutes. Both threads get a notice saying so. |

## Follow a checkout (BA1)
| Code | Status | Message / what to do |
|---|---|---|
| `desktop.follow_folder_refused` | 422 | One of six lines, in `error.context.reason`: "No folder was chosen" (`empty`), "That is not a full path" (`not_absolute`), "That folder does not exist" (`missing`), "That path is a file, not a folder" (`not_a_folder`), "That folder is not an nvx_ancile checkout" (`not_nvx_ancile`), "That folder is not a git checkout" (`not_git`) / Each has its own hint: enter the full path of the top folder of your nvx_ancile checkout, the one whose `package.json` is named `nvx-ancile` and which holds `services/core` and `.git`. Nothing was saved. Settings, This computer, Desktop, Follow a checkout (docs/desktop.md). |
| `desktop.follow_unavailable` | 422 | "Following a checkout is only in the desktop app" / A source checkout already runs its own code with `pnpm start`. Open the installed NVX Ancile app to follow one. |
| `desktop.follow_not_saved` | 500 | "The setting could not be saved" / Check that NVX Ancile's data folder can be written to, then try again. |

## Handoff packs (CC5)
| Code | Status | Message / what to do |
|---|---|---|
| `handoff.nothing_to_write` | 409 | "There is nothing to hand off yet." / Work in the thread first, or write the goal and next step yourself. |
| `handoff.stays_here` | 403 | "This handoff's thread keeps its data on this computer." / Load it into a new thread here, or change the notebook's privacy first. Nothing was sent. |
| `handoff.not_readied` | 409 | "That handoff has not been loaded for Claude Code." / Open Handoffs on the thread and choose Use in Claude Code. Nothing was sent. A loading lasts ten minutes. |
| `handoff.repo_moved` | 409 | "The repository has moved on since this handoff was written." / The commits since are in the answer's `context` (`commits`, `total`, `diverged`). Read them, then load it again with `acknowledge_stale` if it still fits. |

## Code intelligence (CD1a)
| Code | Status | Message / what to do |
|---|---|---|
| `code.timed_out` | 504 | "The <server> language server did not answer <what>." / Try again in a moment, or search the files with `fs_list` and `fs_read`. A large project can take a while to load the first time. A `code_*` tool does not raise this for a read: it answers from a text search and says so. Raised by the client (`codeintel/client.ts`) for a request with no answer in time (15 s by default). |
| `code.server_crashed` | 502 | "The <server> language server stopped." / NVX Ancile starts it again once. If it stops again, Settings, Extensions and automations, Code intelligence shows it as crashed; turn it off and on to try again. `error.detail` holds the last of its error output. |
| `code.server_error` | 422 | "The <server> language server could not do that." / Check the file and the position, or try `fs_read` for the plain text. The server answered with an error. |
| `code.server_not_ready` | 409 | "The <server> language server is not ready." / This needs the language server, and a text search cannot do it safely. Turn it on in Settings, Code intelligence, or wait until it has started. Raised by `code_rename` only: a rename is never worked out from a text search. |
| `code.no_project` | 409 | "This notebook has no project folder." / Code intelligence works inside a notebook's project folder. Choose one for the notebook first. |
| `code.outside_project` | 403 | "That file is outside the notebook's project folder." / Use a path inside the project folder. Code intelligence never reads or changes files outside it. Raised before any language server hears of the path; a link or `..` that leaves the folder is refused the same way. |
| `code.unsupported_file` | 400 | "No language server covers that kind of file." / The servers cover TypeScript and JavaScript, Python, Rust and Go. Use `fs_read` for other files. |
| `code.file_too_large` | 413 | "That file is too large for code intelligence." / Files over 2 MB are skipped. Use `fs_read` to read part of it, or search it with a shell command. |
| `code.bad_position` | 400 | "That place is not in the file." / Give a 1-based line and either the symbol as it is written on that line or a 1-based column. |
| `code.bad_handle` | 400 | "That handle is not one NVX Ancile gave." / Use the handle from a `code_definition`, `code_references` or `code_symbols` answer exactly as it was given. |
| `code.file_changed` | 409 | "A file changed while the rename was being prepared." (or "...the rewrite...", from `code_rewrite`) / Nothing was written. Run the rename or rewrite again so it starts from the file as it is now. Raised when a file's hash is not the one the preview or the server's edits were worked out from. |
| `code.rename_refused` | 409 | "The rename was not applied." / Nothing was written. Check the new name, or rename in smaller steps. `error.detail` says why: a name the language cannot use, an edit that does not line up with the file, a file outside the folder, or a file the permission gate refused (a protected file). |
| `code.install_failed` | 502 | "<Server> did not install." / Check this computer can reach the download, then press Turn on again. Nothing from a download that failed its check is used. `error.detail` says which check: the registry's hash, the file's hash, or the Go toolchain. |
| `code.server_unknown` | 404 | "There is no such language server." / The servers are `typescript`, `python`, `rust` and `go`, and `ast-grep` for search by structure. |

## Code intelligence, search and rewrite by structure (CD1b)
| Code | Status | Message / what to do |
|---|---|---|
| `code.structure_off` | 409 | "Search by code structure is not turned on." / Turn on ast-grep in Settings, Extensions and automations, Code intelligence. Until then, search with `fs_read` and a text search. Raised by `code_search_structure` and `code_rewrite` when ast-grep is off or its program is gone. A connected app on `/mcp` is told in a plain sentence. |
| `code.bad_pattern` | 400 | "That pattern cannot be used." / Give code in the language, up to 2,000 characters (a replacement up to 4,000, and not empty), with `$NAME` for one piece of code and `$$$NAME` for several. `error.detail` says whether it was empty, too long or had a character that cannot be used. |
| `code.bad_language` | 400 | "ast-grep is not asked for that language." / Use one of `ts`, `tsx`, `js`, `jsx`, `py`, `rs`, `go`, `java`, `c`, `cpp`, `csharp`, `kotlin`, `swift`, `ruby`, `php`, `html`, `css`, `json`, `yaml`, `bash`, `lua` or `scala` (`typescript`, `python`, `rust` and the like are accepted for the first ones). The language is never passed to the program as it was typed. |
| `code.structure_failed` | 422 | "ast-grep could not run that." / A pattern must be code that parses on its own in that language: `$NAME` stands for one piece of code and `$$$NAME` for several. `error.detail` is the last of ast-grep's own message ("Cannot parse query as a valid pattern"), or says its output was not JSON, or that it could not be started. On Windows a launcher that is a command script (`.cmd`) is not offered as "Found on this computer", and if one is ever used it is not handed a pattern, replacement or folder name with quotes, ampersands, percent signs or carets, because the command shell would read them. |
| `code.structure_timed_out` | 504 | "ast-grep did not answer in time." / Narrow the search with a path, or try again. ast-grep was stopped and nothing was changed. A search is given 20 seconds. |
| `code.rewrite_refused` | 409 | "The rewrite was not applied." / Nothing was written. `error.detail` says why: nothing matches (or it has already been rewritten); more than 2,000 places or 200 files; ast-grep also found code outside the project folder; a file is not UTF-8 text; an edit does not line up with the file (the file may have changed while ast-grep read it) or two edits overlap; or the permission gate refused a file (a protected file such as CI, hooks or agent files stops the whole rewrite). |

## Diagrams (DI1)
| Code | Status | Message / what to do |
|---|---|---|
| `diagram.not_found` | 404 | "That diagram isn't there." / It may have been deleted with its thread. Ask for the diagram again. |

## Surfaces (DI3 part A)
| Code | Status | Message / what to do |
|---|---|---|
| `surface.not_found` | 404 | "That question isn't there." / It may have been deleted with its thread. Ask for it again. |
| `surface.already_answered` | 409 | "That question has already been answered." / Only the first answer counts. If the run went on with a default, ask again in the thread. |
| `surface.behind_gate` | 409 | "A permission question comes first." / Answer the permission prompt in this thread, then answer this question. |
| `surface.bad_answer` | 400 | "That answer doesn't fit the question." / The hint says what to change (an option that was not offered, a form value outside its checks). |
| `surface.bad_press` | 400 | "That card can't do that." / Press one of the actions the card shows. A surface that is not an action card, an action that is not on the card, or a Core with no permission gate bound has nothing to press. |

## Surface views (DI3 part B)
| Code | Status | Message / what to do |
|---|---|---|
| `surface.view_unknown` | 404 | "That isn't something NVX Ancile can draw." / There is no view of that name. Ask for usage, runs or cache in Keystone (Ctrl K). |
| `surface.view_params` | 400 | "That view doesn't take those settings." / The hint names what the view takes (for example a range of 1 to 90 days). |
| `surface.view_slow` | 504 | "That took too long to read." / The view did not answer in time. Try a shorter range, or try again in a moment. |
| `surface.view_failed` | 502 | "That couldn't be read just now." / The view failed to read its data. Try again; if it keeps failing, restart NVX Ancile. |

## Surfaces: plan and changes (DI3e)
| Code | Status | Message / what to do |
|---|---|---|
| `surface.not_a_plan` | 404 | "That is not a plan." / It may have been deleted with its thread. Nothing was changed. |
| `surface.step_cannot_skip` | 409 | "That step has already started." (or "That step is not in this plan.") / Only a step that has not started can be skipped. Stop the run if you want it to end here. Look at the plan again; it may have moved on. |
| `surface.run_not_working` | 409 | "That run is not working any more." / There is nothing to stop or skip. The plan shows where it ended. |
| `surface.no_live` | 404 | "That surface has nothing live to read." / Only a plan and the changes of a run are kept up to date. Read the surface itself. |
| `surface.diff_not_found` | 404 | "That file is not in the list of changes." / The run may have changed it back, or the folder may be gone. Look at the list again. |

## Surfaces that last: schedule and memory (DI3f)
| Code | Status | Message / what to do |
|---|---|---|
| `surface.wrong_kind` | 400 | "That card can't do that." / Only a schedule card has Create and Try it once, and only a memory card has Keep. Reload the thread if the card looks different. |
| `surface.bad_edit` | 400 | "That change doesn't fit." / The hint says what to change in the words or the time the person edited (a time written as five fields or not readable, a line that names a secret, text over its limit). Nothing was made. |
| `surface.already_made` | 409 | "That has already been done." / A second press, or a press while one is on its way, makes nothing more. Reload the card; Undo takes it back. |
| `surface.nothing_to_undo` | 409 | "There is nothing to take back here." / The card has not made anything yet, or it was already taken back. |
| `surface.refused` | 403 | "NVX Ancile's permissions don't allow that here." / The hint is the permission gate's own reason (a deny, a floor, or a protective rule that wants its own prompt). Change what the notebook or preset allows, then press again. |
| `surface.not_ready` | 503 | "<Automations, Memory or The permission gate> is not running yet." / NVX Ancile is still starting, or it is in safe mode. Try again in a moment. |

A press is the paired browser's alone: a script with the install key gets `auth.browser_session_required`.

## The free catalogue (FR1)
| Code | Status | Message / what to do |
|---|---|---|
| `free.check_off` | 409 | "The free models check is off." / Turn it on in Settings, Models, Free models. It reads two public lists once a day and sends nothing about you but this computer's address. |
| `free.check_too_soon` | 429 | "The free models were checked a moment ago." / The list can be checked again after a minute. Try again shortly. |
| `free.look_not_needed` | 409 | "<Offer> has nothing waiting for you." / Only a paused offer waits for you to look. A quarantined offer stays out of use: its name imitates another maker's model. |
| `free.source_too_big` | 502 | "<Host> sent more than NVX Ancile will read." / The free models list was left as it was. NVX Ancile asks again later; if this keeps happening, the service may have changed or been tampered with. |

A source that cannot be read in the daily check shows the model watch's own codes, `models.list_unavailable` (it answered with an error or was busy) and `models.list_failed` (it could not be read, or its list was not in the documented shape), against `openrouter.ai` or `models.dev` in the check's `sources`.

## Stored keys for engines (GH1d)
| Code | Status | Message / what to do |
|---|---|---|
| `engine.key_unsupported` | 400 | "<Engine> does not take a stored key." / It signs in with its own program. Press Sign in on its card in Settings, Models, Engines. |
| `engine.key_wrong_kind` | 400 | "<Engine> cannot use a <Name> key." / It takes a <Name> key. Choose that one on its card, or add it in Settings, API keys. |
| `engine.key_not_saved` | 409 | "There is no saved <Name> key." / Add it in Settings, API keys, then choose it again. Nothing is handed to the engine until you do. |

## Stored keys for engines that use several providers (GH1f)
| Code | Status | Message / what to do |
|---|---|---|
| `engine.key_no_variable` | 400 | "NVX Ancile does not know how to give <Engine> your <Name> key." / <Engine> documents no variable for that key, so nothing is handed over. Choose keys from providers <Engine> supports, or set it up inside <Engine>. The whole choice is refused, so nothing is half taken. |
| `engine.key_too_many` | 400 | "<Engine> takes one key." / Choose a single <Name> key on its card, or turn it off. Only goose, OpenCode and other engines that use several providers take more than one. |

## Host names (IK1)
| Code | Status | Message / what to do |
|---|---|---|
| `host.not_allowed` | 421 | "NVX Ancile does not answer on this address." / Open NVX Ancile from the address it printed when it started, or from the desktop app. A program or proxy that has to use another name can be allowed with `ANCILE_ALLOWED_HOSTS` (host names, comma-separated, no ports). Raised before any route when the `Host` header is not the Cockpit's own name, `localhost`, `127.0.0.1`, `[::1]`, or a name named in the environment: a web page that made a name of its own point at this computer (DNS rebinding) gets this. The body never repeats the header; the log has one line per name per half minute, with the trace id (docs/api.md, The Cockpit's address). |
| `host.use_cockpit_address` | 421 | "Open NVX Ancile from its own address." / Run `pnpm pair` in the NVX Ancile folder, or open the desktop app: both open the address a browser can safely be connected on, `<label>.ancile.localhost`. Raised when a browser makes an API call through `localhost` or `127.0.0.1` with no install key, because every other app on this computer shares those names and a session there would be theirs too. |

## Git for memory (IN1)
Memory, notes, the settings history, memory backups and Undo keep their history with git. Core uses the git on this computer: the program `ANCILE_GIT` names, then `PATH`, then where git installers put it (Git for Windows, Scoop, Chocolatey, Homebrew, the Xcode tools). A desktop app often does not inherit the shell's `PATH`, so a git that works in a terminal can be missing from `PATH` here; those places are looked at too. Found nothing: on Windows Core fetches a pinned, hashed copy of MinGit (the minimal Git for Windows, GPL-2.0) into its own data folder (`tools/git/`, about 53 MB, no installer and no administrator rights) and says so once in a notification. Elsewhere it says how to install git. Switch the download off with `ANCILE_GIT_FETCH=0`.
| Code | Status | Message / what to do |
|---|---|---|
| `git.missing` | 503 | "Git is not installed, so memory cannot keep its history." / Install Git (git-scm.com on Windows, `xcode-select --install` or Homebrew on macOS, your package manager on Linux), then try again. If Git is installed somewhere unusual, set `ANCILE_GIT` to the git program. Nothing was changed. `error.detail` lists the places that were looked at and why each was passed over. Memory starts working again without a restart once git is there. |
| `git.fetching` | 503 | "NVX Ancile is getting Git." / Memory needs Git to keep its history. A small copy is downloading into NVX Ancile's own folder, and memory works again in a minute. Retryable. |
| `git.download_failed` | 502 | "Git did not download." / Check this computer can reach github.com, then try again. If downloads are blocked here, install Git from git-scm.com instead. Nothing from a download that failed its check (size, SHA-256, or a path that leaves its folder) is used. A failed download is not tried again for five minutes. Retryable. |
| `git.blocked` | 503 | "This computer will not run the copy of Git NVX Ancile downloaded." / Security software may be blocking it. Allow the folder named in `error.detail`, or install Git from git-scm.com and restart NVX Ancile. The downloaded copy is kept, so allowing it is enough. |

## Keystone answers (K4a)
| Code | Status | Message / what to do |
|---|---|---|
| `keystone.needs_local_model` | 409 | "This notebook is private, so the answer needs a model on this computer." / Nothing was searched or sent. Pull a model with Ollama or turn on a compute node you run, then ask again. |
| `keystone.read_target_missing` | 422 | "There is no notebook (or thread) to read." / Open one first, or turn the chip off and ask again. |
| `keystone.read_target_gone` | 404 | "That notebook (or thread) is not there any more." / It may have been deleted. Turn the chip off, or open another one, and ask again. |
| `keystone.no_answer` | 502 | "No model could answer that." / Check Settings › Health, or use "Open as a thread" to ask a larger model in a thread of its own. Sent as an `error` event when the stream had already begun. |
| `keystone.unreachable` | none (Cockpit) | "NVX Ancile could not be reached." / Check that it is running, then ask again. Made by the Cockpit when the request never arrived; Core does not send it. |
| `keystone.demo` | none (Cockpit) | "Answers need NVX Ancile running." / This is sample data. Connect to your own NVX Ancile to ask a question. Made by the Cockpit in the demo; Core does not send it. |

## Lookups in Keystone (K5)
| Code | Status | Message / what to do |
|---|---|---|
| `surface.lookup_off` | 403 | "Online lookups are off." / Turn them on in Settings, Privacy, then ask again. Nothing was sent. |
| `surface.lookup_private` | 403 | "This notebook is private." / Nothing was sent to look it up. Ask from a notebook that is not private. |
| `surface.lookup_not_found` | 404 | "That place was not found." / Check the spelling, or add the country, like "weather in Paris, France". |
| `surface.lookup_down` | 502 | "The weather service did not answer." / Nothing was sent to a model. Try again in a minute. |
| `surface.lookup_ticker_not_found` | 404 | "That stock was not found." / Check the ticker, or use the company name, like "Apple stock price". Nothing was sent to a model. |
| `surface.lookup_prices_down` | 502 | "The price service did not answer." / Nothing was sent to a model. Try again in a minute. |

## The lab composer (LB46)
| Code | Status | Message / what to do |
|---|---|---|
| `lab.file_outside_repo` | 400 | "That file is outside the repository." / `@` files must be inside the repository this thread works in. Remove the `@path` that leaves it (a `..`, an absolute path, `~`, a drive, or a link that ends outside), or pick a file from the list that `@` offers. Raised by `POST /messages/:id/lab` before any run exists. |
| `lab.command_refused` | 403 | "NVX Ancile did not run that command." / The gate refused the line typed after `!` on its real text (a floor, a policy, a scope). `error.hint` has the reason. Nothing was run. |
| `lab.command_unavailable` | 503 | "Commands can't run just now." / The terminal tools are not loaded. Restart NVX Ancile, then try again. |
| `lab.command_untrusted` | 403 | "This repository's commands are not trusted yet." / Look at the command files, then trust them (`POST /lab/commands/trust`). A file that changes is asked about again. Where the folder's own Claude Code settings are waiting on a yes (GH1c) the hint says so. |
| `lab.command_changed` | 409 | "This folder's command files changed since you looked." / Read the new list, then trust the commands again. The hash sent is not the one the files have now, so nothing was trusted. |
| `lab.command_folder_untrusted` | 409 | "This folder's Claude Code settings are not trusted yet." / It has hooks or servers of its own that wait for your yes. Trust the folder in a Claude Code thread first, then trust its commands. |
| `lab.command_nothing_to_trust` | 409 | "This repository has no command files." / Nothing was changed. Add Markdown files to `.ancile/commands/` to offer commands. |
| `lab.command_bad_name` | 400 | "That is not a command name." / Use lower case letters, digits, "-" and "_", starting with a letter, up to 40 characters. |

## Learned skills (M13a)
| Code | Status | Message / what to do |
|---|---|---|
| `skills.not_found` | 404 | "That skill is not there." / It may have been removed to make room. Open Memory › Skills to see what the notebook has. |
| `skills.run_not_found` | 404 | "That run is not there." / Open the thread it was in and mark the answer from there. |
| `skills.not_proposed` | 409 | "That skill is already published" or "That skill was rejected." / A published skill can be edited or stopped. A rejected one stays rejected; a new one is proposed when the same kind of work goes well twice more. |
| `skills.not_editable` | 409 | "A rejected skill cannot be edited." / It stays as it is. |
| `skills.bad_text` | 400 | "That is not a skill." / A skill is numbered steps, a Tools line and bullet checks, at most 12 steps, 12 tools and 8 checks. |
| `skills.bad_args` | 400 | "That skill_patch call is not valid." / The hint names the argument. |
| `skills.read_only_run` | 403 | "This run can read skills, not change them." / Only work you started yourself (a turn you typed, or a Coding lab run) can suggest a change. A background run, an automation or a helper can only read. |
| `skills.patch_not_published` | 409 | "Only a published skill can be patched." / Review the skill first. Until it is published no agent reads it. |
| `skills.patch_edited` | 409 | "You edited this skill, so it is left alone." / An agent never changes a skill you edited. Change it yourself, or reject it and let a new one be proposed. |
| `skills.patch_stale` | 409 | "The skill changed since it was read." / Read it again and send the change against the new revision. |
| `skills.patch_not_found` | 409 | "That passage is not in the skill." / Copy the passage exactly as the skill reads. |
| `skills.patch_ambiguous` | 409 | "That passage appears more than once." / Include enough around it that it matches in one place only. |
| `skills.patch_breaks` | 409 | "That change would leave something that is not a skill." / Keep the steps, the Tools line and the checks in their shape. |
| `skills.patch_nothing` | 400 | "That change changes nothing." / The new passage reads the same as the old one. |
| `skills.patch_waiting` | 409 | "10 changes to this skill are already waiting for review." / Your person looks at them in Memory › Skills. Wait for them before sending more. |
| `skills.patch_decided` | 409 | "That change was already decided." / It was applied or rejected earlier. Open the skill to see how it reads now. |
| `skills.patch_seen_other` | 409 | "The skill changed while you were looking at it." / Open it again to see the change against the words as they are now. |

Saying a run went well is never an error when it teaches nothing: its answer says why (`reason`): `no_steps` ("The run used no tool that worked, so there is nothing to learn"), `no_notebook` ("A thread outside a notebook has nowhere to keep a skill"), `rejected_before` ("You rejected this kind of skill") and `full` ("The notebook holds 30 skills and every one was edited by you; remove one to make room").

## Notebook merge: unreadable memory
| Code | Status | Message / what to do |
|---|---|---|
| `notebook.merge_memory_unreadable` | 503 | "The notebook memory could not be read." / Nothing was merged. Only a memory file that is not there counts as no memory; any other failure to read it (a locked or damaged memory folder) stops the merge, so notebook B's memory is never left behind. Try again; if it keeps failing, check that the memory folder is readable. The log names the file. |

## Notes as files (NK1a)
| Code | Status | Message / what to do |
|---|---|---|
| `note.not_found` | 404 | "That note is not here." / It may have been deleted or moved, or it is in a private notebook you are not working in (the answer is the same, so nothing says it exists). List the notes in the notebook, or look in Recently deleted. |
| `note.out_of_scope` | 403 | "A note can only be changed in the notebook you are working in" (also: "A note cannot move into or out of a private notebook"). / An agent changes the notes of the notebook its thread is in, and reads those of another notebook that is not private. Open a thread in the other notebook, or change the note yourself. A move would carry words out of (or into) a private notebook: copy them yourself if you mean to. |
| `note.text_not_found` | 409 | "That text is not in the note" (or "appears more than once"). / The words a passage change or a suggestion names must be in the note exactly once. Read the note again and copy them as they are now, or add a few more words around them. |
| `note.suggestion_stale` | 409 | "The note changed since this was suggested." / The words the suggestion would replace are no longer there exactly once. Dismiss it, or ask for a new one. Nothing was changed. |
| `note.suggestion_gone` | 404 | "That suggestion was already decided." / Open the note to see what is still waiting. |
| `note.folder_failed` | 500 | "The note could not be saved to the notes folder." / The disk may be full, or another program has the folder locked. Save again. The note was not changed: a change that git refuses puts the row and the file back as they were. |
| `note.bad_path` | 400 | "That is not a place a note can be kept." / A bug: report it. Note files are markdown files inside the notes folder, never inside `.git`. |
| `note.bad_args` | 400 | "That <tool> call is not valid." / Names the argument and what was expected. A whole-text change to a note names the revision it was read at (`base_revision`) or the version (`base_version`); a passage change gives `find` and `replace`. |
| `note.stale_revision` | 409 | Unchanged (NB3), now checked against the file as well as the row: a note changed by another program is brought up to date first, so a save made from before it is refused with the note as it is now, and the file is never overwritten. `error.context.note` is the note, `base_revision` and `current_revision` the two numbers. |

## Reviewing an agent's changes to notes (NK2a)
| Code | Status | Message / what to do |
|---|---|---|
| `note.suggestion_conflict` | 409 | "The note changed in the same lines as this suggestion." / Both the note and the suggestion changed the same words since the suggestion was made. Put the two together side by side and accept the result (`POST /notes/suggestions/:sid/decide` with `resolved_text` and the `base_revision` you put it together from), or dismiss it. Nothing was changed. `error.context.suggestion_id` names it; `GET /notes/:id/suggestions` has the three texts. |
| `note.suggestion_stale` | 409 | "The note changed since this was suggested." / Now only when the suggestion's words are gone and it has no earlier version to merge from (one made before NK2a, or whose version was lost). Dismiss it, or ask for a new one. A suggestion that can be merged is accepted, and one that conflicts is `note.suggestion_conflict`. |
| `note.version_gone` | 404 | "That version of the note is not in its history." / Open the timeline again and pick one from the list. A note brought back from Recently deleted starts its history again. |
| `note.undo_conflict` | 409 | "That change cannot be taken back without losing later words." / Later changes touch the same lines. Restore an earlier version from the timeline instead, or edit the text yourself. Nothing was changed. |
| `note.nothing_to_send` | 409 | "There is no open comment to send." / Comments already sent, resolved, or left by an agent are not sent. Select words in the note and comment on them first. |
| `note.no_run` | 503 | "Comments cannot be sent to an agent from here." / Core was started without the means to run a model turn (safe mode, or no model set up). Your comments are kept; send them again when it is. |
| `note.stale_revision` | 409 | Also answers a conflicting suggestion that was put together from an older revision of the note than it is now: nothing is written over the newer text. Put it together again from `error.context.note`. |

## Notes in the rest of NVX Ancile (NK2b)
| Code | Status | Message / what to do |
|---|---|---|
| `note.paragraph_not_found` | 404 | "The note has no such paragraph." / The note may have changed since you looked. Open it again and choose the paragraph. |
| `note.selection_not_found` | 404 | "Those words are not in the note." / The note may have changed since you selected them. Select them again. Memory proposals take their words from the note, never from the request, so words that are not in it are refused. |
| `note.memory_passage_too_long` | 422 | "That passage is too long to remember as one thing." / Select the sentence you mean, and propose that. |
| `note.memory_scope_private` | 403 | "Words from a private notebook stay in that notebook." / Propose it for this notebook, or copy the words out yourself if you mean to share them. |
| `note.memory_unavailable` | 503 | "Memory is not ready." / Wait a moment and try again. If it keeps failing, open Settings, Health. |
| `keystone.read_target_missing` | 422 | Also answers "Ask about this note" confirmed (`read.note`) with no `note_id`. |
| `keystone.read_target_gone` | 404 | Also answers "Ask about this note" for a note that is not there any more. |
| `flow.note_missing` | 422 | "<node> found no note called ...". / Check the title, or name the note by its id. A note in a private notebook is never found from a flow in another notebook. |
| `flow.note_unnamed` | 422 | "<node> has no note to work on." / Name a note by its title, or let the text reaching the step be the note's title. Also a check in the flow editor. |
| `flow.note_query_empty` | 422 | "<node> has nothing to look for." / Say what to look for in the notes. Also a check in the flow editor. |
| `flow.note_suggest_empty` | 422 | A check in the flow editor: "Say what to suggest." |

## The model's own web search (NW1)

The model's provider searches for it. A search that comes back with an error (the provider's own `max_uses_exceeded`, `too_many_requests`, `unavailable`, `query_too_long`, `invalid_tool_input`, `request_too_large`) is not an error of the turn: the step says it failed, a failed search is not billed, and the run carries on with NVX Ancile's search (a step says so: "The model's own search could not finish (unavailable). NVX Ancile's search carries on.", or "found nothing", or "reached its limit of 5 searches"). If nothing at all came back and the answer would end there, one NVX Ancile search is made with the same words, through the permission gate like any other call.

| Code | Status | Message / what to do |
|---|---|---|
| `search.native_not_enabled` | warning | "The model's own web search is not switched on for this account, so it was not used for this answer, and NVX Ancile's search is there instead." / Switch it on with the provider (for Anthropic, Console, Settings, Capabilities), or choose NVX Ancile's search in Settings, Search the web. The call was asked again once without the search tools and the model is remembered not to take them in this session. |

## The database dies under the desktop app (PG1)
The desktop app watches Postgres and starts it again (docs/self-healing.md, "In the desktop app"). Its own words (a notification and the tray) are not API errors: the headlines are "Restarting the database", "The disk is full", "The database looks damaged" and "The database keeps stopping". What a request sees while it restarts is:
| Code | Status | Message / what to do |
|---|---|---|
| `system.database_unreachable` | 503 | "The database is not answering." / NVX Ancile starts it again by itself, so try again in a minute. If this stays, open Settings, Health: it says what the database is doing, and what to do if it cannot start. Retryable. Raised for the driver's own connection errors (closed, destroyed, ended, timed out), Postgres's shutdown and start-up codes (57P01, 57P02, 57P03) and a refused connection to the database's port. |

## Helper models in a private notebook
| Code | Status | Message / what to do |
|---|---|---|
| `privacy.helper_needs_local` | 403 | "This notebook is private, so this needs a model on this computer." / Add a model on this computer in Settings → Models (for example with Ollama), or turn off Private for the notebook. Nothing was sent. Raised when a small model job (a merge written by a model, a summary, a title, a branch suggestion or comparison, a conflict suggestion) carries a private notebook's text, or text from a scope that could not be read, and no model on this computer is set up. The gateway refuses it too if a hosted model is the only one handed to it (`privacy/helper-scope.ts`). A title, suggestion, summary or comparison that is refused is skipped, never sent to a hosted model instead: the log says why (this code, the job and the thread, never the text), and the plain comparison stands in and says the notebook is private. A merge shows this error. |

## The lab in a private notebook
| Code | Status | Message / what to do |
|---|---|---|
| `lab.needs_local_model` | 403 | "This notebook is private, so the lab needs a model on this computer." / Add a model on this computer in Settings → Models (for example with Ollama) and make sure it is on, then run the lab again. Or turn off Private for the notebook. Nothing was sent. Raised when a lab run in a private notebook (or one that keeps its data on this computer) is started with no model on this computer on its route, and again at any model call the lab makes if none is left (an OpenAI-shaped 403 on `/internal/v1/openai/chat/completions`, which the lab shows as the run's error). A run that was already waiting, or comes back after a restart, is checked again when it starts. Only a model on this computer answers a private notebook's lab run; a hosted model is never tried (`lab/private-calls.ts`). |
| `lab.private_call_unplaced` | 403 | "A lab model call could not be matched to its run, and a private notebook is working." / The call was refused so nothing from the private notebook could reach a model off this computer. Run the lab again; if it keeps happening, restart NVX Ancile. Raised on `/internal/v1/openai/chat/completions` for a call that names a lab session Core follows no longer, while a lab run in a private notebook is working. When every run working is in an open notebook, such a call is answered as it always was. |

## Repository workspace (RP1a)
| Code | Status | Message / what to do |
|---|---|---|
| `repo.sync_nothing` | 409 | "There is nothing to sync." / The reason is in the hint: no remote, not on a branch, or a merge or rebase half done. Finish or abort it, or add a remote. |
| `repo.force_not_offered` | 409 | "A force push is not offered for this branch." / It is only offered after NVX Ancile itself rewrote the branch and it has diverged from the remote. Pull the remote commits in, then push. |
| `repo.no_such_branch` | 404 | "There is no branch called X." / Pick one from the list of branches. Fetch first if it only exists on the remote. |
| `repo.no_merge` | 409 | "There is no merge to abort." / A merge that stopped on conflicts can be aborted. Nothing is half done here. |
| `repo.undo_unavailable` | 409 | "That commit cannot be undone." / Only the top commit that is not pushed can be undone; the reason says which rule it broke (pushed, a merge commit, the first commit, a merge in progress, a detached head). |
| `repo.switch_conflict` | 409 | "Your changes clash with X." / Nothing was moved: your changes are back where they were. Commit them, or choose Leave them here, then switch. |
| `repo.stash_gone` | 404 | "Those changes are no longer kept here." / They may have been brought back already. Check `git stash list` in a terminal. |
| `repo.patch_unsupported` | 409 | "That file goes in whole." / A binary file, a deleted file, a changed file mode, a file that is not plain UTF-8 text, or a diff too large to read goes in whole: stage the file. |
| `repo.diff_changed` | 409 | "The file changed since you looked at it." / Nothing was staged. Reload the diff and choose again. |
| `repo.nothing_to_stage` | 409 | "There is nothing to stage in this file." / The file may have changed. Reload the changes and look again. |
| `repo.bad_selection` | 400 | "That part of the file cannot be staged." / Choose added or removed lines (not the lines around them) of a part that exists, and stage a part that ends a file with no final newline as a whole. |
| `repo.push_findings` | 409 (an ask for the assistant's push) | "N things to check before pushing." / The commits to push hold what looks like a secret or a file over 50 MB. The detail names the files, never the value. Remove it from the commits, or push anyway if it is meant to be shared. |
| `repo.push_unchecked` | an ask (critical) | "The commits to push could not be checked for secrets and large files." |

## Branch tree and conflict resolution (RP1bc)
| Code | Status | Message / what to do |
|---|---|---|
| `repo.graph_changed` | 409 | "The branches moved while you were looking." / The tree starts again from the top so it matches what is there now. |
| `repo.no_such_commit` | 404 | "There is no such commit here." / It may have been rewritten or removed. Reload the tree. |
| `repo.no_conflicts` | 409 | "There is nothing waiting to be resolved." / A merge, rebase or stash that stopped on conflicts can be finished here. Nothing is half done now. |
| `repo.conflicts_open` | 409 | "N files are still in conflict." / Choose what to keep in each one, then continue. Nothing was written. The detail lists the files. |
| `repo.conflict_not_found` | 404 | "X is not in conflict." / It may have been resolved already. Reload the list of conflicts. |
| `repo.conflict_not_text` | 409 | "X cannot be shown side by side." / It is binary, not plain UTF-8 text, over 1.5 MB, a link, or deleted on one side. Choose mine or theirs for the whole file, or fix it in an editor and keep the folder's copy. |
| `repo.conflict_undecided` | 409 | "Choose for part N." / Every conflicting part needs a choice before the merge can finish. Nothing was written. |
| `repo.conflict_changed` | 409 | "X changed since you looked at it." / Nothing was written. Reload the file and choose again. |

## A run in its own folder (RP2a)
| Code | Status | Message / what to do |
|---|---|---|
| `worktree.not_found` | 404 | "That run has no separate folder." / It may have been discarded or tidied away. The branch, if it was kept, is still in your repository. |
| `worktree.running` | 409 | "That run is still working." / Stop it or wait until it has finished, then merge, keep or discard its work. |
| `worktree.gone` | 410 | "The folder for that run is not there any more." / If the drive is disconnected, reconnect it and try again. If the folder was deleted by hand, discard this run. |
| `worktree.unmerged` | 409 | "This run has N commits that are in no other branch." / Merge them first, or choose Keep to leave the branch as it is. Discard again with confirmation if you really want them gone. |
| `worktree.overlap` | 409 | "N files were changed here since this run started." / Review the files, then merge again and confirm. Git will stop and show you any real conflict. The detail lists the files. |
| `worktree.no_branch` | 409 | "Your folder is not on a branch." / Switch it to the branch you want this run merged into, then merge again. |
| `worktree.busy` | 409 | "A merge (or rebase, cherry-pick, revert) is half done in your folder." / Finish or abort it in the repository panel, then merge again. |
| `worktree.no_setup` | 409 | "There is no setup command to run." / Add one to .ancile/worktree.json in the project if you want one. |
| `worktree.git_failed` | 409 | "The separate folder could not be updated." / Nothing in your own folder changed. Try again, or work in the one folder. |

## The folders a notebook can reach (RP2b)
| Code | Status | Message / what to do |
|---|---|---|
| `reach.never_linked` | 422 | "That folder cannot be linked." / The hint says which kind: a whole drive, the home folder (or a folder above it), a system folder, a folder with keys or sign-ins (or one that holds one), NVX Ancile's own data, a folder you took out of reach, or Downloads. Choose the folder of one project instead. |
| `reach.outside_scope` | 403 | "This notebook's limits do not allow that folder." / The notebook's limits name the folders it may use, and a link is never a way round them. Allow the folder in the notebook's limits first, then link it. |
| `reach.not_yours_to_widen` | 403 | "Only you can give a notebook more folders." / A web page, a file or a tool cannot add one, and a thread that has read outside text cannot offer one. Choose the folder yourself from the notebook's folders. |
| `reach.not_yours` | 409 | "That is not one of your folders yet." / NVX Ancile only offers folders you already use (recent folders, linked repositories, Claude Code folders, other notebooks' folders). Choose it yourself to link it. |
| `reach.not_a_folder` | 400 | "That is not a folder." / Choose a folder that exists on this computer. |
| `reach.private_into_open` | 403 | "A private notebook's folder stays in that notebook." / Link a different folder, or make this notebook private too. |
| `reach.already_reachable` | 409 | "The notebook already reaches that folder." / It is inside the project folder. Nothing to link. |
| `reach.offer_gone` | 404 | "That offer is no longer there." / It was answered or removed. Link the folder again from the notebook's folders. |
| `reach.not_linked` | 403 | "I can't reach payments-api yet. Link it?" (or "I can't change files in X yet. Link it for writing?") / A tool needed a folder you already have. Tap "Link it" on the card, or open the notebook's folders. With the thread's outside text the sentence says it will not be offered; link the folder yourself. |
| `reach.download_none` | 404 | "That file is not in Downloads." / Check the name, or drop the file into the notebook. |
| `reach.download_refused` | 422 | "That file cannot be brought in." / The hint says why: the name has a folder in it, it is a shortcut or a folder, it is over 512 MB, or there is nowhere to put it yet. |
| `reach.downloads_not_agreed` | 403 | "Downloads has not been opened." / Say yes to looking in Downloads first. |

## A run in its own folder, the edge cases (RP2c)
| Code | Status | Message / what to do |
|---|---|---|
| `worktree.choose_target` | 409 | "Merge into main, where it started, or feature-x, where you are now?" / Your folder is on another branch than the one this run started from. Choose one on the card; your folder stays where it is either way. |
| `worktree.target_busy` | 409 | "main cannot be merged into from here." / The branch is probably open in another folder. Switch your folder to it and merge from there. |
| `worktree.nothing_to_continue` | 409 | "There is nothing to continue in a copy." / Another run is no longer writing in this folder, or this run was not sharing it. Carry on as you were. |
| `worktree.list_exists` | 409 | "This project already has a list." / Edit .ancile/worktree.json by hand. NVX Ancile never writes over it. |
| `worktree.bad_list` | 400 | "That list cannot be used." / Fix it and try again; the reason is in the message. Nothing was written. |
| `worktree.nothing_to_propose` | 409 | "There is no list to use." / Nothing in the project suggests one. Write .ancile/worktree.json by hand if you want one. |

## The prompt library, personas and transformations (W3)
| Code | Status | Message / what to do |
|---|---|---|
| `prompts.name_taken` | 409 | "You already have a prompt called <name>." / Choose another name, or change the one you have. The same words say "transformation" or "persona". |
| `prompts.transformation_variables` | 400 | "A transformation cannot have {{variables}}." / The source is added for you. Take the variables out, or save this as a prompt instead. |
| `prompts.too_many_variables` | 400 | "A prompt can ask for 12 things at most." / Take some out, or split it into two prompts. |
| `prompts.not_a_transformation` | 409 | "<Name> is a prompt, not a transformation." / Save it as a transformation to run it on a source. |
| `persona.other_notebook` | 409 | "<Name> belongs to another notebook." / Choose a persona from this notebook or one saved for every notebook. |
| `transformation.source_unreadable` | 409 | "This source's text could not be read." / Open the source and try reading it again, then run the transformation again. |

These are shown beside the thread, not as errors, when a persona is chosen and part of it cannot be applied (the rest is applied):

| Code | Message / what to do |
|---|---|
| `persona.model_gone` | "<Model> is no longer available." / The thread keeps the model it had (or the default model). Pick another model for the persona to set one. |
| `persona.model_not_ready` | "<Model> cannot answer right now." / The thread keeps its model. Check the model's key or switch, then choose the persona again. |
| `persona.model_not_allowed` | "<Model> is not allowed in this thread." / This notebook keeps its data on this computer, so the thread keeps its model. Choose a model on this computer for the persona. |
| `persona.tool_preset_missing` | "The tool preset for this persona is gone." / The thread's tools are unchanged. Choose another preset for the persona. |
| `persona.cleared` | "Persona taken off." / The model and tools it set stay as they are. Change them from the thread if you want them back. |

A transformation that kept nothing says why in its answer (`reason`): `empty` ("The model gave no answer to keep"), `length` ("The answer was cut off by the length limit": nothing is saved, because half a summary misleads), `refused` ("The model declined"), `not_in_scope` ("This source is not in that notebook"), `exists` ("This source already has that summary") and `not_ready` ("This source is not ready yet"). A source that does not exist is `request.not_found`, and a model call that failed or was refused (`embed.kept_local`, `model.not_configured`, `gateway.busy`) arrives with its own words.

## A2UI (XP7a)
| Code | Status | Message / what to do |
|---|---|---|
| `surface.bad_catalog` | 400 | "That isn't a catalogue NVX Ancile can write a surface for." / Ask for catalog=basic (A2UI basic catalogue, readable by any A2UI client) or leave it out for our own. |
| `surface.a2ui_unreadable` | 400 | "That isn't A2UI." / The hint says what is wrong with the file (not JSON, no createSurface, too large, too many messages, nothing that can be drawn). |
| `surface.a2ui_no_thread` | 404 | "Open a thread first." / A file of A2UI messages is opened into a thread you are reading. Open one, then try again. |

<!-- fragments:end -->
