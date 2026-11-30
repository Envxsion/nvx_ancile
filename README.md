<p align="center">
  <img src="packages/aperture/src/icons/icon-128.svg" width="112" height="112" alt="NVX Ancile">
</p>

<h1 align="center">NVX Ancile</h1>

<p align="center">
  <b>The AI workspace that works for you, and answers to you.</b><br>
  Every model, your sources, a memory you own and agents you can trust,<br>
  running on your own machine.
</p>

<p align="center">
  <a href="LICENSE"><img alt="Licence: GPL-3.0" src="https://img.shields.io/badge/licence-GPL--3.0-7C5CFF?style=flat-square"></a>
  <img alt="Runs on Windows, macOS and Linux" src="https://img.shields.io/badge/runs%20on-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-1F1D2B?style=flat-square">
  <img alt="Self-hosted" src="https://img.shields.io/badge/self--hosted-your%20data%20stays%20home-1F1D2B?style=flat-square">
  <img alt="No Docker needed" src="https://img.shields.io/badge/no%20Docker-one%20command-1F1D2B?style=flat-square">
</p>

<p align="center">
  <a href="#why-ancile">Why Ancile</a> ·
  <a href="#what-you-can-do">What you can do</a> ·
  <a href="#how-an-answer-is-made">How it works</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="#open-core">Open core</a> ·
  <a href="docs/">Docs</a>
</p>

<br>

## Why Ancile

Most AI apps are a chat box on someone else's server. You can't see what the model was told, what it remembered, which sources it leaned on or what it was allowed to do. Ancile is the opposite: a workspace you run yourself, where every answer shows its working and nothing acts without your say-so.

<table>
  <tr>
    <td width="33%" valign="top">
      <h3>Private by default</h3>
      Your notebooks, threads and memory live on your machine. Mark a notebook private and every model call for it, down to titles and summaries, stays on a model on this computer. If Ancile can't tell, it treats the work as private.
    </td>
    <td width="33%" valign="top">
      <h3>Grounded, not guessed</h3>
      Files, links and past threads become sources. Answers cite the exact passage they came from, and a second model can check any claim before you rely on it.
    </td>
    <td width="33%" valign="top">
      <h3>A guardian, not a gamble</h3>
      Every tool call is checked against your rules on its real arguments, at the moment it runs. Choose Manual, Balanced or Auto. When something needs you, one plain card says what and why.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h3>Any model, any time</h3>
      Cloud models, local models and free tiers side by side. Switch mid-conversation without losing context. Ancile routes each task to the right tier and falls back when a provider stumbles.
    </td>
    <td valign="top">
      <h3>Memory you can read</h3>
      Ancile remembers your preferences and its own past mistakes. It proposes what to keep and asks first, and it stores memory as plain markdown under git, so you can read, edit and roll back every line.
    </td>
    <td valign="top">
      <h3>Nothing is lost</h3>
      Undo, a recently deleted list and backups cover your work. What you mark to keep is kept, and every answer has a receipt: the memory, sources, models and decisions behind it.
    </td>
  </tr>
</table>

## What you can do

| | |
|---|---|
| **Think in notebooks** | Threads, notes and sources together, per project. Branch any message and see the branches as a tree. |
| **Ask from anywhere** | <kbd>Ctrl</kbd> <kbd>K</kbd> opens a bar that finds anything and answers questions in place. |
| **Get more than text** | Answers can draw cards, forms, tables and diagrams right in the thread, and you can answer them there. |
| **Search the web properly** | Use a model's own built-in search or Ancile's, with the sources listed and cited. |
| **Bring your coding agents** | Claude Code, Codex and other ACP engines run inside a thread, under the same permissions. A run that changes a project gets its own copy, and you merge when you are happy. |
| **Build flows** | Draw how a question travels: a router, specialists, a reviewer. Each step uses the model that suits it. |
| **Run your own GPUs** | Start a GPU node when you need one and stop it when you don't. Costs are shown before anything is spent. |
| **Learn as you go** | A built-in guide and short tours walk over the real screen, and wait for you to try each step. |

## How an answer is made

```mermaid
flowchart LR
    Q([Your question]) --> C[Context<br/>thread, notebook, files]
    C --> M[Memory<br/>what you taught it]
    C --> S[Sources<br/>passages that match]
    M --> R{Router<br/>right model for the task}
    S --> R
    R --> L[Model<br/>cloud, local or your GPU]
    L -->|wants to use a tool| G{{Permission gate<br/>checked on the real call}}
    G -->|allowed| T[Tool runs]
    G -->|needs you| A[One plain card<br/>Approve once or Decline]
    T --> L
    L --> F[Fact-check<br/>optional second model]
    F --> Ans([Answer with citations<br/>and a receipt])
```

Every step lands in the answer's receipt, so you can always see why you got the answer you got.

## How it fits together

```mermaid
flowchart TB
    subgraph You[On your machine]
      Cockpit[Cockpit<br/>the app]
      Core[Core<br/>conductor, gateway, permissions, memory]
      Knowledge[Knowledge<br/>sources, search, evidence]
      Engine[Agent engine<br/>shell, code edits, undo]
      DB[(Postgres + pgvector)]
    end
    Cloud[Cloud models]
    Local[Local models]
    GPU[Your GPU nodes]
    Cockpit <--> Core
    Core <--> Knowledge
    Core <--> Engine
    Core --- DB
    Knowledge --- DB
    Core --> Cloud
    Core --> Local
    Core --> GPU
```

| Part | What it does | Where |
|---|---|---|
| **Cockpit** | The app you use: keyboard first, streaming everything, a Day and a Night world. | `apps/cockpit` |
| **Core** | Assembles context, injects memory, routes to models with fallbacks, enforces permissions, pauses and resumes agents, and traces it all. | `services/core` |
| **Knowledge** | Notebooks, sources, extraction, hybrid search, reranking and evidence for fact-checks. | `services/knowledge` |
| **Agent engine** | Shell, code edits, language servers and undo, under Core's permissions and models. | `vendor/opencode` |
| **Controller** | Optional. Starts and stops your GPU nodes, routes to the models on them and enforces cost caps. | `services/controller` |
| **Desktop app** | One installer that runs every service for you. | `apps/desktop` |

## Get started

### The desktop app

Installers for Windows, macOS and Linux are published with each [release](https://github.com/Envxsion/nvx_ancile/releases). Open it and NVX Ancile runs every service for you: no Node, Python or Docker. Your data stays in your user folder and its secrets in your system keychain. More in [the desktop app](docs/desktop.md).

### From source

You need Node 22.12 or later, pnpm 11, [uv](https://docs.astral.sh/uv/) and git. **No Docker and no `.env`.**

```bash
git clone https://github.com/Envxsion/nvx_ancile.git && cd nvx_ancile
pnpm i
pnpm start
```

Then open **http://localhost:7701**. A short setup walks you through models, permissions and your first notebook.

<details>
<summary><b>What <code>pnpm start</code> does</b></summary>

1. Fetches a pinned, checksum-verified embedded Postgres with pgvector, on first run only.
2. Generates this machine's secrets into `.ancile/secrets.json`.
3. Runs every service's migrations and boot tests. If one fails, start-up stops and tells you what is wrong and how to fix it.
4. Starts everything with hot reload.

Postgres keeps running between sessions; `pnpm stop` stops it and keeps your data in `data/`. Anything you put in a `.env` wins over the generated values. NVX Ancile answers only browsers you have connected: the first start connects yours, and `pnpm pair` connects another. `pnpm doctor` checks prerequisites, ports and disk space and suggests fixes.

</details>

<details>
<summary><b>Repository layout</b></summary>

```
apps/cockpit            the app (Vite, React 19)
apps/desktop            the desktop app: a Tauri shell that runs every service (Rust)
services/core           conductor, gateway, permissions, memory, runs, traces (Node 22, Hono)
services/knowledge      sources, ingestion, retrieval, evidence (Python 3.12, FastAPI)
services/controller     remote compute lifecycle and routing (Node 22, Hono)
vendor/opencode         agent engine (an opencode fork), run as a sidecar
packages/aperture       the design system: tokens, the mark, themes
packages/contracts      API, events and config schemas (zod), the single source of truth
packages/resilience     retries, circuit breakers, timeouts, fallback chains
packages/plugin-sdk     tools as MCP servers, memory providers and panels
plugins/                worked examples
config/                 models, routing, tools, memory, policies (all optional to edit)
prompts/                every prompt Ancile uses, versioned
docs/                   guides, reference and runbooks
tests/                  end-to-end, evals and chaos
```

</details>

## Open core

This repository is the free product, and it is complete on its own: notebooks, grounded answers, branching, memory, flows, coding agents, GPU nodes and self-healing all work without a licence.

Pro adds more for people who want scale. It lives in a separate module and appears in the same places once it is turned on:

| | |
|---|---|
| **Ask several models at once** | One question fanned out to several models, then one fused answer. |
| **Teams** | Shared workspaces with sign-in through your identity provider. |
| **Encrypted sync** | Your notebooks, threads and memory on every computer, encrypted before they leave. |
| **GPU fleet** | More than one GPU node, new pods from the app, schedules that start and stop them. |
| **Flow lab** | Test a flow against past threads before it goes live. |
| **Insights** | Where your time, money and models go, from your own history. |

Pro is turned on with a key from [ancile.nvx.sh](https://ancile.nvx.sh) and checked offline on every start. Usage statistics are anonymous and off until you turn them on: see [telemetry](docs/telemetry.md).

## Documentation

Start with [getting started](docs/getting-started.md), then dive in:
[architecture](docs/architecture.md) ·
[configuration](docs/configuration.md) ·
[permissions](docs/permissions.md) ·
[memory](docs/memory.md) ·
[branching](docs/branching.md) ·
[fact-checking](docs/factcheck.md) ·
[self-healing](docs/self-healing.md) ·
[remote compute](docs/compute.md) ·
[plugins](docs/plugins.md) ·
[API](docs/api.md) ·
[keyboard and UX](docs/ux.md) ·
[runbooks](docs/runbooks/)

## Credits and licence

Ancile stands on excellent open source, credited in [docs/upstream.md](docs/upstream.md). Each bundled project keeps its own licence beside its code.

NVX Ancile is free software under the [GNU General Public License v3.0](LICENSE). Please report security issues privately through this repository's security advisories, not in public issues.

<br>

<p align="center"><sub>An <a href="https://nvx.sh">nvx.sh</a> product</sub></p>
