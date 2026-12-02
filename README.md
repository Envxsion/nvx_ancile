<p align="center">
  <img src="packages/aperture/src/icons/icon-128.svg" width="88" height="88" alt="NVX Ancile">
</p>

<h1 align="center">NVX Ancile</h1>

<p align="center">
  <b>Everything you do here teaches everything else.</b><br>
  Threads, sources, memory, agents and flows share what they learn.<br>
  It runs on your machine, and it asks before it acts.
</p>

<p align="center">
  <a href="LICENSE"><img alt="GPL-3.0" src="https://img.shields.io/badge/licence-GPL--3.0-9D86FF?style=for-the-badge&labelColor=161A22"></a>
  <img alt="Windows, macOS, Linux" src="https://img.shields.io/badge/runs%20on-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-9D86FF?style=for-the-badge&labelColor=161A22">
  <img alt="Your data stays home" src="https://img.shields.io/badge/your%20data-stays%20home-4FD1A0?style=for-the-badge&labelColor=161A22">
</p>

<p align="center">
  <a href="#built-as-one">Built as one</a> &nbsp;·&nbsp;
  <a href="#what-that-feels-like">What that feels like</a> &nbsp;·&nbsp;
  <a href="#it-asks-before-it-acts">It asks first</a> &nbsp;·&nbsp;
  <a href="#get-started">Get started</a> &nbsp;·&nbsp;
  <a href="docs/">Docs</a>
</p>

<p align="center">
  <img src="docs/media/shared-mind.svg" width="100%" alt="Threads, sources, memory, agents, flows and your rules all feed one shared mind, and learn from each other">
</p>

## Built as one

Most tools put features side by side and leave you to connect them. In Ancile every part is made to feed the others. What a run gets wrong becomes memory. What you keep shapes which model is trusted next. Your privacy follows your work into every helper. Nothing here is a feature on its own.

## What that feels like

<table>
  <tr>
    <td width="50%" valign="top">
      <b>It learns from its mistakes</b><br>
      When a run goes wrong, the lesson is saved with the run that taught it, so the next one starts wiser.
    </td>
    <td width="50%" valign="top">
      <b>It keeps score for you</b><br>
      Each model's cost, speed and how often you kept its answers are tracked from your own history, and routing learns from them.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <b>It asks before it remembers</b><br>
      Memory is proposed, never forced, and kept as plain text under version control that you can read, edit and roll back.
    </td>
    <td valign="top">
      <b>Privacy travels with your work</b><br>
      Mark a notebook private and everything about it, down to titles and summaries, stays on a model on this computer.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <b>Answers bring receipts</b><br>
      Every claim points to its passage, a second model can check it, and each answer shows the memory, sources and models behind it.
    </td>
    <td valign="top">
      <b>Work hands itself on</b><br>
      Threads can message each other, and when you switch model or engine mid-task, a handoff carries the context across.
    </td>
  </tr>
</table>

## It asks before it acts

<p align="center">
  <img src="docs/media/asks-first.svg" width="100%" alt="When an agent wants to act, your rules are checked on the real call: it runs, it asks you with one card, or it stops and says why">
</p>

Choose how much it may do alone: **Manual**, **Balanced** or **Auto**. Say yes once, or remember it for as long as you choose. Undo and a recently deleted list cover the rest.

## Bring your own everything

| Models | Agents | Knowledge |
|---|---|---|
| Cloud, local and free tiers side by side. Your own GPU nodes, with the cost shown before anything is spent. | Claude Code, Codex and ACP engines inside a thread. A run that changes code gets its own copy, and you merge it when you are happy. | Files, links, notes and the web. <kbd>Ctrl</kbd>&nbsp;<kbd>K</kbd> finds and answers from all of it. |

## Get started

**Desktop app.** Installers for Windows, macOS and Linux come with each [release](https://github.com/Envxsion/nvx_ancile/releases). It runs every service for you: no Node, Python or Docker.

**From source.** You need Node 22.12+, pnpm 11, [uv](https://docs.astral.sh/uv/) and git.

```bash
git clone https://github.com/Envxsion/nvx_ancile.git && cd nvx_ancile
pnpm i && pnpm start
```

Then open the Cockpit address it prints (`http://<label>.ancile.localhost:7701`; `http://localhost:7701` sends you there) and a short setup takes you to your first notebook.

<details>
<summary>What <code>pnpm start</code> does, and the repository layout</summary>
<br>

`pnpm start` fetches a pinned, checksum-verified Postgres with pgvector on first run, generates this machine's secrets, runs every migration and boot test (and stops with a plain fix if one fails), then starts everything with hot reload. `pnpm stop` stops Postgres and keeps your data. `pnpm doctor` checks prerequisites, ports and disk space.

```
apps/cockpit          the app (React 19)
apps/desktop          the desktop shell that runs every service (Tauri, Rust)
services/core         context, memory, routing, permissions, runs (Node 22)
services/knowledge    sources, retrieval, evidence (Python 3.12)
services/controller   your GPU nodes (optional)
vendor/opencode       the agent engine
packages/             design system, contracts, resilience, plugin SDK
docs/                 guides, reference and runbooks
```

</details>

## Free, with Pro for scale

This repository is the whole free product: notebooks, grounded answers, branching, memory, flows, coding agents and GPU nodes, with no licence needed. Pro is a separate module that appears in the same places once it is turned on.

<details>
<summary>What Pro adds</summary>
<br>

| | |
|---|---|
| **Ask several models at once** | One question, several models, one fused answer. |
| **Teams** | Shared workspaces with sign-in through your identity provider. |
| **Encrypted sync** | Your work on every computer, encrypted before it leaves. |
| **GPU fleet** | Several GPU nodes, new pods from the app, start and stop schedules. |
| **Flow lab** | Test a flow against past threads before it goes live. |
| **Insights** | Where your time, money and models go. |

Keys come from [ancile.nvx.sh](https://ancile.nvx.sh) and are checked offline. Usage statistics are anonymous and off until you turn them on ([telemetry](docs/telemetry.md)).

</details>

---

<p align="center">
  <a href="docs/getting-started.md">Getting started</a> ·
  <a href="docs/architecture.md">Architecture</a> ·
  <a href="docs/permissions.md">Permissions</a> ·
  <a href="docs/memory.md">Memory</a> ·
  <a href="docs/api.md">API</a> ·
  <a href="docs/upstream.md">Credits</a>
  <br><br>
  <sub>Free software under the <a href="LICENSE">GPL-3.0</a>. Report security issues through this repository's security advisories.<br>An <a href="https://nvx.sh">nvx.sh</a> product.</sub>
</p>
