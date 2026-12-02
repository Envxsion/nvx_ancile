# Private notebooks: what they may use

A notebook marked **Private** keeps its work on this computer (docs/scopes.md). This page is the one list of everything that could take work off the machine, and what a private notebook does about each. It is also one place to manage it: **Settings → Private notebooks**.

Nothing here changes a notebook that is not private.

## The capabilities

Contract: `packages/contracts/src/privacy.ts`. Saved in `core.settings` under `privacy.policy`.

| Capability | In a private notebook | Switchable |
|---|---|---|
| `decisions_off_machine` | Off. Hosted decision models (Jev, hosted Clef and Clef-flash) are not used. A decision model on this computer or on your own GPU node is, and so are the rules. | Yes |
| `passive_memory` | Off. Nothing is learned from things said in passing, unless a model on this computer or on your own GPU node can run it. | Yes |
| `verdict_cache_global` | Off. Fact-check verdicts stay in the notebook and are never shared across notebooks. Verdicts are kept per notebook everywhere. | Yes |
| `factcheck_web` | Off. A fact-check of a claim the notebook's sources do not cover does not look it up on the web. Only the claim's words are sent, to a web search or to a model with web search. A search server on this computer (SearXNG), and free web search (DuckDuckGo and others, asked from the knowledge service), count as leaving the machine too, because they ask public search engines; only the words of the search are sent. The scope's other rules (network off, blocked tools) still apply when it is on. | Yes |
| `cloud_models` | Always off (the scope floor). | No |
| `claude_code` | Always off. | No |
| `web` | Always off (search and fetch). | No |
| `auto_reviewer_off_machine` | Always off: Auto mode asks only local reviewers, then the rules. | No |

Switchable ones default to `allowed_in_private: false`. The fixed ones are existing floors, shown so the list is complete.

**Local is proven per model, never inferred from an address alone** (`services/core/src/engines/local.ts`, the one rule for chat, embeddings and everything else that asks whether a prompt may leave this machine). A relay on localhost or your network (OmniRoute, LiteLLM, any gateway) forwards prompts to clouds, and Ollama serves its hosted models through the daemon on this computer, so an address is necessary and never sufficient.

- A model or node on this machine, or a GPU node you run yourself, counts as private (`ModelConfig.runs_on`); a rented RunPod pod does not. The fastembed models and the offline test model are local.
- Ollama, LM Studio and vLLM count as private when the address they are reached at is on this computer or your own network (`OLLAMA_BASE_URL`, or the model's own address), except an Ollama cloud model: a name ending `-cloud` or `:cloud` (for example `gpt-oss:120b-cloud`), or a model whose Ollama details carry `remote_host` or `remote_model`. Those are cloud (`scope.ollama_cloud`). TODO(phase-5): the details are read for models Ollama lists by itself; a model named in `config/models.yaml` is judged by its name.
- **A server you add** (Settings → Models → Add a model → Your server) is a cloud service until you answer "Where does this send prompts?" with "Only this computer or my network" (`ModelConfig.sends_prompts: "this_network"`; the default and the value of every model added before the question existed is `cloud`). It then counts as private only if its address is local too. A private notebook that meets one that is not marked is refused with `scope.unproven_local`: "This endpoint isn't marked as local". Changing the answer is a privacy setting, so only the paired browser can: a script or tool holding the install key alone gets 403 on every write under `/models`.

The addresses that count as this computer or your network are `localhost`, loopback, 10.x, 172.16 to 172.31, 192.168.x, link-local, Tailscale's 100.64 to 100.127, IPv6 private ranges and names ending `.local`, `.lan` or `.home.arpa`. A name is never looked up, so one that only points at a private address does not count. A private notebook that meets a remote Ollama is refused with `scope.remote_ollama`: "This Ollama is on another network, so private notebooks can't use it" (`services/core/src/engines/local.ts`).

### Embeddings and passage context

Knowledge sends passages to a model to be embedded (meaning search) and to be given a line of context. For a notebook that is private, or has data leaving the machine switched off, that model must be on this computer or your own network, whatever Settings → Sources says. Core checks it on every call (`privacy/knowledge-guard.ts`, inside `Gateway.embed` and the internal chat endpoint): Knowledge names the notebooks a source is linked to, and a model that is not local is refused with `embed.kept_local` when any of them keeps its data here, and when none is named. A source in a private and an ordinary notebook is kept local. A search in such a notebook embeds its query on this computer. Free uses only models on this computer or in Ollama, so this applies to a remote Ollama and to a provider or node chosen with Pro.

### Helper jobs and the lab

A thread's text also goes to small helper jobs (a title written by a model, a branch comparison or merge, a summary, a branch suggestion) and to the lab, the coding engine. For a notebook that is private, or has data leaving the machine switched off, both use only models on this computer, and neither falls back to a hosted one.

- **Helper jobs** ask the one rule in `privacy/helper-scope.ts` before they choose a model, whichever job it is, and the gateway refuses a hosted model again underneath. A scope that cannot be read counts as private. With no model on this computer the job is skipped: a merge shows `privacy.helper_needs_local`, a comparison says the notebook is private and compares only what can be counted, and a title, summary or suggestion is left out with a log line that says why (never the text). The scope is read when the job runs, so a title queued before a notebook turned private is checked against it as it is then.
- **The lab** starts a run in such a notebook only if a model on this computer is on its route, and otherwise says `lab.needs_local_model` and does not start (a run that waited, or comes back after a restart, is checked again). Every model call the lab makes names its engine session; Core works out the run, thread and notebook from it (a subagent is its parent's run) and offers the call only models on this computer, with the same check Knowledge's calls use (`privacy/knowledge-guard.ts`). With none left the call is refused in an OpenAI-shaped error and the run ends with `lab.needs_local_model` in the thread. A call Core cannot tie to a run is refused while a lab run in such a notebook is working, and answered as before otherwise (`lab/private-calls.ts`).
- The lab's own subagent tool is switched off on every prompt, until Core runs subagents itself: a subagent's permission questions are not answered, so it would wait until the run's deadline (`lab/tools-off.ts`).

## The helper

`services/core/src/privacy/policy.ts`. Every feature asks it; none reads the private flag and decides alone.

```ts
privacy.allows(capability, { notebookId?, private?, local? }): Promise<boolean>
privacy.resolve(capability, ctx): Promise<{ allowed, via, must_run_local }>
privacy.require(capability, ctx): Promise<PrivacyAnswer>   // throws privacy.denied
privacy.setLocalAvailable((capability) => boolean | Promise<boolean>): void
allowsByDefault(lockedCapability, { private, local? }): boolean   // the floors, no service needed
```

- Not private: always allowed.
- Private: allowed when the call itself runs locally (`local: true`), when the person switched it on, or, for `decisions_off_machine` and `passive_memory`, when the local-model hook says one can serve it. Then `must_run_local` is true and the caller must use that model.
- Pass `private` when you already hold an `EffectiveScope`; pass `notebookId` otherwise.

## Tool servers and the memory backup

- **Tool servers away from this computer** (an MCP server that is not a command Ancile starts, or a loopback address) are **off** inside a private notebook. Allow a particular server for a particular notebook in that notebook's privacy settings (`PUT /privacy/mcp/:notebookId`, from your window only). The notebook's summary line names the servers allowed, and "What leaves this computer" shows the exception. Another computer on your network is still away from this computer. A thread that left a private notebook has no notebook to allow a server for. A refused call says `privacy.mcp_remote`.
- **Memory backup** never pushes what a private notebook taught memory (its `PROJECTS/<notebook>.md` file, in any commit, and the files of notebooks since deleted). The rest of the backup carries on. The pushed history is a cleaned copy made in a throwaway clone; your memory folder is not changed. A remote that already holds a private notebook's history from an earlier push refuses the cleaned copy (it is not a fast-forward); nothing is forced, and the job says to use a new, empty remote.

## Sensitivity labels (SC4)

A notebook is **Normal**, **Sensitive** or **Private**. Private is the switch above: nothing leaves. Sensitive is a lighter label for a notebook whose text may leave, but should carry only what its purpose needs: text from it is checked on its way out by the need-to-know check (docs/permissions.md, Taint and need to know), which allows it, has the agent trim it, or asks you. Set it in the notebook's scope (`PATCH /notebooks/:id/scope` with `label: { sensitive, check_own_text, larger_check }`, from your window only); every change of label, to or from Private included, is recorded and shown with the scope. A thread that reads a Sensitive notebook's sources or a Sensitive thread's summary across a link becomes Sensitive itself, because the text it took in is still in its conversation. In a Sensitive notebook the check's small decision models run through the same router as every other decision (a private notebook keeps them on this computer); the larger model is used only when you allow it for that notebook.

## Routes and errors

`GET` and `PUT /api/v1/privacy/policy` (docs/api.md). Errors: `privacy.denied`, `privacy.locked` (docs/errors.md).
