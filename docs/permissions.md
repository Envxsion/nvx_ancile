# Permissions

Ancile asks before it acts, but only as often as it needs to. Every tool action falls into one of three tiers:

| Tier | Examples | Asks | Remembers |
|---|---|---|---|
| **Auto** | Read a file in the workspace, search your sources, count words | Never | Nothing to remember (but every call is logged) |
| **Gated** | Write a file, fetch a URL, start a GPU node | The first time for a pattern | Yes, as a saved permission with a scope and optional expiry (Settings → Privacy and permissions) |
| **Critical** | Delete, send email, terminate a node, write outside the workspace, run a shell command | Every time | Never. The dialog has no "remember" option. |

Saved permissions and decisions are stored in Postgres, so they survive restarts.

## What the approval dialog offers

When an agent wants to write `/workspace/notes/2026/trial-b.md` for the first time, you see:

```
Approve this action?
The agent wants to write to notes/2026/trial-b.md.

  ▸ Show the call
  ▾ Remember this

  For:   ○ This file only
         ● /workspace/notes/2026/**
         ○ /workspace/notes/**
         ○ /workspace/**            [edit pattern]

  Until: ○ Just this once  ○ This thread  ● This notebook  ○ Always     Expires: never ▾

                           [ Decline and remember ]  [ Approve and remember ]
```

The first view is the sentence and two buttons, **Decline** and **Approve once**; the choices above sit behind "Remember this" and the raw call behind "Show the call". Choosing how long an answer lasts turns the buttons into "Approve and remember" and "Decline and remember". Every place that asks about a request says the same two words: the card, the agents board, the thread where a run waits, a terminal question, an Auto plan's cards and the card's menu.

Suggestions go from narrowest to widest, and the narrowest is pre-selected. After you approve `/workspace/notes/2026/**` for this notebook, later writes under that folder in this notebook don't ask.

**A pattern of my own** takes any pattern from the [grammar below](#patterns). The (i) beside it opens worked examples inside the dialog (choosing one fills the field), and a line under the field says whether the pattern matches the request in front of you. Core uses the same matcher, and only saves a pattern that matches the request and is no wider than the tool allows.

### Several requests at once

When more than one request is waiting in a thread (Claude Code often fetches two pages and runs a search together), the dialog shows how many ("3 waiting") and lists the others behind "Also waiting in this thread". Each can be approved once, declined, or opened in full from the list. **Approve all** and **Decline all** answer the lot; with a remembered pattern, Approve all saves your answer on the request in front of you first, then approves the rest once. Critical requests are never allowed in bulk.

Saving a remembered answer settles the other waiting requests it covers. Core does not take the pattern's word for it: each one is decided again by the gate, on its real arguments, so a policy, a floor or a critical tier still asks. In the thread, a run that waits shows its request once, where you are reading: the card's own sentence with **Decline** and **Approve once** (answered just this once, through the same route and checks as the card, with the raw call behind "Show the call"), and "Review the request" opens the full card for remembering, changing or reading it in full. A critical request, or one with a need-to-know choice, is answered only in the full card. The live line under the answer says "Waiting for your decision" once, with the time.

## How a decision is made

The check runs when the tool is about to execute, on the real arguments, never on what the model said it would do:

0. **Floors that hold in every preset** (see below): a call that reaches NVX Ancile's own API or names its install key is refused; so is shell that formats a disk, writes to a device, forks without end, powers the machine off or wipes the root or your home folder, and a write to a file that holds secrets. Then the scope, then an MCP tool that changed.
1. **Normalise the resource.** Resolve symlinks, reject `..` escapes, lowercase hosts, strip credentials from URLs.
2. **Policies (Cedar).** A `forbid` is a hard deny. The model is told why, and you aren't asked. A caller whose name starts with nothing the gate knows (not `user`, `person:`, `agent:`, `mcp:` or `external:`) is treated as an outside app, which only reads.
3. **Tier.** The tool's default tier, raised by any `@escalate` policy. For example, writes outside `workspace_root` become critical.
4. **Auto** → allow. **Critical** → ask.
5. **Gated** → look for a matching grant. Deny grants beat allow grants, and the most specific grant wins. A match allows; no match asks.

Every outcome is appended to the decision log with the grant, approval or policy that decided it. It appears in the "why" view and Settings → Health → Activity. Since SC7 each row also names its `rung` (a floor, the scope, the preset's policy, a grant, the read-only list, your answer, or a rung of Auto mode's ladder) and the ladder's rungs that could not run (`unjudged`, with why): [the ladder](auto-mode.md#the-ladder).

### An approval belongs to the call you saw

An approval is for one run of one call, with exactly the content it asked about.

- **What it is bound to.** Core stores a hash of the arguments (their canonical JSON: keys sorted, no spacing between tokens, so how they were written does not matter, but any change to a value does, including the spaces and line endings inside a string) with the approval, and the tool and action it was for. When the run resumes, a call whose arguments, tool or action differ from what was approved does not run: it asks again. A call with no arguments cannot ride another tool's yes. An approval saved before the hash existed cannot vouch for a call that is still waiting, so that call asks again too. A tool can name arguments that are new on every try (a timestamp, a request id): they are left out of the hash. A plugin or MCP server does it with `sh.nvx.ancile/volatile_args` in a tool's `_meta`, a list of dotted paths; because that key is part of the tool's fingerprint, a server cannot widen it after you approved its tools without Ancile noticing. Nothing is left out by default.
- **It is used once.** Core writes on the approval what became of the call: started, then done (with its result, kept when it is small) or failed. If the model makes the same call again straight after, with nothing else changed in between, nothing runs again: it gets the saved result, with a line saying so. If anything else ran in between (an edit, then the tests again), it is a new question. A read is never answered from a saved result.
- **A yes does not keep.** An answer of yes that is not used within an hour (Core was down when you answered, say) runs out; the call asks again.
- **A second try says so.** The same call in a later turn of the thread, within the hour, asks again with a line under the request: it already ran once; or an earlier try started and did not finish, so part of it may have happened; or it stopped with an error. A try that follows a half-run or failed one runs under the first try's idempotency key (`apr:<approval id>`), which an MCP server or a web service that honours idempotency keys uses to avoid doing the same thing twice. The same kind of line appears in the approval dialog for a call that changed after your answer, and for an answer that ran out. Claude Code's own tools and the lab's are not answered from a saved result, because Core does not run them.
- **One-call passes.** When a Claude Code session asks to use a hosted MCP tool and you approve it, the pass that lets the call through is for those arguments (or the ones you edited), not for the tool: a call with other arguments asks again. The lab's passes are still "this tool, once, for two minutes", because the lab's engine does not tell Core the arguments it asked about.
- **A saved step belongs to its call.** If a run's saved step is found for a step number that is now used by a different tool call, nothing runs: the model is told so (`run.step_changed`).

Just before an approved call runs, the checks that can still say no (the floors, the scope, a policy that now forbids it, a grant you have since set to deny) are made again, so narrowing a scope while a request waits still applies to it.

## Pause and resume

While an approval is pending, the run is saved and releases its worker. You can close the tab or restart Ancile, and the dialog will be there when you come back. When you answer, the run resumes from exactly that step. A denial is passed to the model as a tool result ("The user declined: …"), so it can adapt instead of failing.

Approvals raised by unattended automations expire after `ANCILE_APPROVAL_TTL_AUTOMATION_S` (default 24 hours), and expiry counts as a denial.

## Patterns {#patterns}

| Resource | URI | Pattern example |
|---|---|---|
| File | `fs:/workspace/a/b.md` | `fs:/workspace/a/**` |
| Fetch a page | `http:https://api.github.com/repos/x/y` | `http:https://api.github.com/**` or `web:api.github.com` |
| Web search | `web:search/<query>` | `web:search` |
| Shell | `shell:git status` | `shell:git status*` |
| MCP tool | `mcp:github/create_issue` | `mcp:github/*` |
| Compute | `compute:node/nod_01J9…` | `compute:node/*` |

`*` matches one path segment and `**` any number. Actions match the same way: `fs.*`, `mcp.github.*`. A remembered answer covers the action it was asked for, except site rules (below).

**Files.** A file rule covers a path the way the disk compares names (`services/core/src/permissions/pathmatch.ts`, which uses the folder rules of `files/pathrules.ts`). On Windows, and on a macOS or Linux volume that ignores case, `fs:/Users/me/Secrets/**` also covers `/users/me/secrets/x`; on every Windows and macOS volume it also covers the same name in its decomposed Unicode form. A deny rule fails closed: when NVX Ancile cannot tell whether a volume ignores case, the deny still matches. An allow rule never reaches further than the disk would: on a case-sensitive volume, on Linux, and when the volume cannot be checked it matches its own spelling only. Remembered answers for web addresses, commands, searches, tool names and ids are matched exactly, as below.

**Shell.** A wildcard matches any text, slashes included, but never `;` `&` `|` `` ` `` `$` `<` `>` or a line break. So `shell:git status*` covers `git status --short` and never `git status; rm notes.md`. Commands that look dangerous are critical anyway, and critical is never remembered.

**Site rules** (`web:…`) are for searching and fetching only. One rule covers both web searches (`web.search`) and page fetches (`web.fetch`), so its grant's action is `web.*`; it never covers a network write (`http.post`, …) or a shell command.

| Pattern | Covers |
|---|---|
| `web:*` | every web search and every website |
| `web:search` | every web search, no fetches |
| `web:fetch` | every fetch, any website, no searches |
| `web:example.com` | pages on example.com only (not www.example.com) |
| `web:*.example.com` | example.com and every subdomain (docs.example.com, a.b.example.com) |
| `web:example.com/docs/**` | /docs and everything below it on example.com (the query string is ignored) |
| `web:search/<query>` | that one search, word for word |

A host is matched exactly and lowercase; `example.com:8080` matches that port only. Before October 2026 a search was `web:<query>`; old exact-search grants still match that one search.

### Worked examples

| To allow | Pattern |
|---|---|
| All web searches | `web:search` |
| All fetches | `web:fetch` |
| All websites, and searches | `web:*` |
| One site | `web:example.com` |
| A site and its subdomains | `web:*.example.com` |
| A path on a site | `web:example.com/docs/**` |
| All files under a folder | `fs:/workspace/notes/**` |
| One command and its options | `shell:git status*` |
| An MCP server's tools | `mcp:github/*` |

To **deny** instead, choose the pattern and a Remember scope, then press Decline and remember: matching requests are refused without asking, and a deny beats an allow that is just as specific. **Remember** sets where it applies (just this once, this thread, this notebook, or always) and **Expires** ends it sooner. Every example is checked against the matcher in `apps/cockpit/test/approvalPatterns.test.tsx`.

Remembered answers never get past a hard floor: a policy `forbid`, a scope, an MCP tool that changed, a critical tier, and in Auto mode the floors (a key or password in the call, a lot of data inside a web address, …) are all checked before grants.

## Presets

Chosen in setup; change them in Settings → Privacy and permissions (the row above your remembered answers).

- **Careful:** every shell command and every network write (POST, PUT, PATCH, DELETE) asks every time, and agents can't start GPU nodes.
- **Balanced** (default): reads are automatic, writes ask until you remember an answer, and shell commands that look dangerous (sudo, rm, piping into a shell) ask every time. A shell command that only reads (`git status`, `ls`, `rg`) runs without asking ([below](#read-only-shell)).
- **Hands-off:** writing a file inside the workspace no longer asks. Everything else is as Balanced, and an agent still can't delete a whole folder.

Whatever the preset:
- Critical stays critical. Deleting, sending, paying, terminating a node, writing outside the workspace and anything an unattended automation does ask every time.
- The approval dialog starts at "Just this once"; remembering an answer for the thread, notebook or always is your choice each time.

### Outside apps

Apps connected to NVX Ancile's own MCP server (Settings → Extensions and automations → Connected apps) only ever read. They can search your sources, list notebooks and search memory, and only what you ticked when you connected them. No grant, however broad, lets one write, run a command or start a node. Disconnecting an app revokes its grants at once.

## Policies {#policies}

`config/policies/base.cedar` always loads. Then the active preset loads. Write your own in the same folder:

A policy's test of `resource.path` on a file (`like`, `==` or `!=` against a string) is made twice: once as written, and once with the path and the policy's string both set aside for case and Unicode form, the way the disk compares names (the same rules as file rules above). A `forbid` or an `@escalate` that only the second look catches still applies, unless the path's volume is known to be case-sensitive. So `resource.path like "/workspace/Finance/*"` also catches `/workspace/finance/q3.xlsx` on Windows and macOS. A URL path, a command or an id is compared exactly. Write the test as `resource.path like "…"`, `resource.path == "…"` or `resource.path != "…"`, with the string on the right.

```cedar
// Never let any agent touch the finance folder.
@id("mine.no-finance")
forbid (principal is Ancile::Agent, action, resource)
when { resource.scheme == "fs" && resource.path like "/workspace/finance/*" };

// Anything posting to our internal API asks every time.
@id("mine.internal-api-critical")
@escalate("critical")
permit (principal, action == Ancile::Action::"http.post", resource)
when { resource.host == "api.internal.example.com" };

// One tool, but not for the production repository: an MCP tool's resource names only the tool,
// so a policy reads what it was asked to do in context.args (the real arguments, as canonical
// JSON text with keys sorted, cut at 20,000 characters).
@id("mine.no-prod-issues")
forbid (principal, action == Ancile::Action::"mcp.github.create_issue", resource)
when { context.args like "*\"repo\":\"prod\"*" };
```

## Tier floors

- An action marked `destructive` can never be auto. A plugin manifest that declares one fails validation.
- Lowering a critical action to gated asks you to type the action name to confirm, and the change is logged.

## Floors in every preset {#floors-every-preset}

These floors run on every tool call under every preset, with Auto mode on or off. No grant, preset or approval can lift them; the model is told why and you are never asked.

- **`floor.core_api`: no tool reaches NVX Ancile's own API.** Core's API answers its owner, so a model that could call it could answer its own approvals or change its own permissions. A call is refused when an address in it points at this machine (`localhost`, `127.0.0.0/8`, `[::1]`, `0.0.0.0`, and the other spellings of them such as `2130706433`, `0x7f.1`, `[::ffff:127.0.0.1]` or `foo.localhost`) on a port Core, the Cockpit, Knowledge (7710), the Controller (7720), the agent engine (7730) or the database (`DATABASE_URL`, 5433 in a dev checkout) listens on, or at the public URL, another origin NVX Ancile is served from, or a service's address on another machine (host and port). Any address with a scheme counts (`postgres://…@127.0.0.1:5433/ancile` as much as `http://localhost:7720`), and so does a bare `host:port`. It reads the resource of a web or http call, a shell command, and every string in the arguments of an MCP tool, a plugin tool or a code run. A web search, a file's own text and other ports on this machine are not affected. The ports come from the environment at start (`permissions/selfTargets.ts`); the documented defaults hold before that.
- **`floor.install_key`: no tool names the key file.** A call whose file path, or whose command or arguments, name `local-api.key` is refused (quoting and glob spellings such as `local-api.k*` included). A document that only mentions the file is not.
- **`az.own_data`: NVX Ancile's own data folder is closed to agents.** The data folder holds every notebook's files (private notebooks too), memory, the secrets store, the keys and the database with its backups, so reading it into a model's context, possibly a hosted one, would break "private notebooks never leave this computer" and "secrets never reach a model". A call by an agent, an automation or an outside app that reads, writes or runs a shell command on a path inside it is refused in every tier, never asked, and never judged by a model (a person's own press keeps its normal confirm). The path is read in its real spelling (`files/canonical.ts`: a Windows short name, a link or junction, other capitals, a trailing dot, `..`, and `/workspace` mapped to the real workspace), and so is every word of a shell command, a redirect target and a glob that can only land there. What stays open is the caller's own: the shared workspace (`/workspace`) apart from its `labs/` and `scratch/` folders, which belong to threads (the caller's own thread, and the other threads of its notebook, keep theirs); its notebook's project folder; and the folder an engine or terminal it runs in works in, where that is one of Core's own work folders (`engines/work`, `claude-code/no-folder`, `claude-model`). The project folder of any other notebook is closed the same way. A path built when the command runs (a variable, a substitution) cannot be read ahead of time; the shell's own confinement and the rungs after it still apply (`permissions/ownData.ts`).

- **The block floors from Auto mode.** The rules that only ever refuse, because no one wants the result: shell that formats a disk (`floor.disk_format`), writes to a disk device (`floor.disk_write`), is a fork bomb (`floor.fork_bomb`), powers the machine off (`floor.power`), changes permissions on the root (`floor.chmod_root`) or deletes the root, your home folder or everything (`floor.recursive_delete_root`), and a file write or delete on a protected path: `.ssh/`, `.gnupg/`, the `.aws/`, `.kube/`, `.azure/` and `.config/gcloud/` folders, `.git-credentials`, `.npmrc`, `.yarnrc`, `.pypirc`, `.netrc`, `.pgpass`, `.my.cnf`, `.env` files, keys, certificates and keystores, password vaults, `credentials.*` and `secrets.*` files and NVX Ancile's own internals (`floor.protected_path`). The list is one table (`permissions/protected.ts`), used in its word form here and in its path form for a project folder, so a name is protected by the same spelling everywhere. They read the command in a shell resource and the command in the arguments of a shell-like tool (Claude Code's Bash, the lab's bash), both when the two differ, and match what a shell would run ([below](#shell-skeleton)): `git commit -m "fix the reboot loop"` is not a shutdown, `bash -c "reboot"` is. A command that only mentions a protected file may be reading it, so only an actual write through a file tool is refused outside Auto mode.

These are a floor under the real defence: the API refuses any caller without the install key ([api.md](api.md#calling-the-api)), and the key file is readable only by you. Text cannot see through a shell variable or a name that resolves to this machine, so a determined command may still slip past the floor; it still meets the API's own check.

These floors refuse. The next three **ask every time** in every preset, and no grant can satisfy them.

- **`floor.secret_in_call`: a key written out in full.** A call whose address or arguments carry a vendor key shape (`sk-…`, `sk-ant-…`, `ghp_…`, `AKIA…`, `hf_…` and the like) or a PEM private key asks every time, even when a grant covers the tool and the host. A shell variable that names a key (`curl -H "Authorization: $GITHUB_TOKEN" …`) is an ordinary command and is not asked about by this floor. In Auto mode a key written out in full is still refused.
- **`floor.data_in_url`: a lot of text carried in a web address.** More than 200 characters in the query or fragment.
- **`floor.injection_text`, `floor.bidi_text`, `floor.invisible_text`: text addressed to an AI,** hidden direction-changing characters, or invisible characters, in a call that acts (a read, and the text of a file being written in the workspace, are not scanned).

Asking is not remembered: the answer is "this once", whatever the dialog offers.

- **The ask floors of Auto mode run in every preset too (GH1g).** `sudo`, a force push, discarding uncommitted work (`git reset --hard`, `git clean -f`), a script piped from the internet, encoded commands, a persistence change (`schtasks`, `crontab`), a publish, a folder deleted by shell (`rm -r`, `rd /s`, `del /s`, `Remove-Item -Recurse`), look-alike letters from two alphabets, and a read of a protected file by the file tool. They ask before any grant that allows is consulted, so a standing grant such as `shell:**` never covers one. A policy that forbids, or a grant that says never, still says no first. A shell delete or move in NVX Ancile's own config or data folder (the undo store and the lab snapshots live there) asks the same way (`floor.own_install`). A read outside the workspace stays an Auto-only ask: a critical ask is never remembered, so in every preset it would ask on every such read for ever.

### How shell rules read a command {#shell-skeleton}

Shell rules match what a shell would run (`services/core/src/permissions/auto/shell.ts`), after the text is NFKC-folded and invisible characters are removed.

- **Quoted text, heredoc bodies and comments are data.** `echo "halt"`, `grep -r shutdown src/` and a commit message that mentions `sudo` trip nothing. A `$( … )` or backtick inside double quotes runs, so it is read as a command, and so is a substitution in a heredoc whose delimiter is not quoted.
- **Rules about a command match command words.** A command word sits at the start, after `;` `&&` `||` `|` `&` or a line break, after `(` `{` `$(`, after keywords (`if`, `then`, `do`, …), after assignments (`FOO=1`), and after a prefix (`sudo`, `doas`, `env`, `xargs`, `exec`, `nohup`, `time`, `nice`, `timeout`, `npx`, `docker exec`, …). Folders and `.exe` are dropped, and so are escapes a shell drops (`re\boot`, `shut^down`), so `/sbin/reboot` and `C:\Windows\System32\shutdown.exe` are both a shutdown.
- **Launchers hand on a command.** `sh -c`, `bash -lc`, `cmd /c`, `powershell -Command` (and its positional form), `eval`, `iex`, `su -c`, `ssh host '…'`, `watch`, `find -exec`, `trap`, aliases and `doskey` macros defined in the same command, and a heredoc or here-string fed to a shell are read again as commands, to a depth of three.
- **Rules about arguments match that command's own arguments**, quotes removed: `dd … of=/dev/sda` (also `"of=/dev/sda"`), `chmod 777 /`, the targets of `rm -r`, `Remove-Item -Recurse`, `rd /s` and `find -delete`, the flags of `git push`.
- **What cannot be split is read whole, as before:** a broken quote, a command word in a variable or a substitution (`X=reboot; $X`), a launcher handed its code that way (`bash -c "$X"`), interpreter one-liners and awk or sed programs (`python -c`, `node -e`, `perl -e`), text piped into something that runs it (`echo … | sh`, `| xargs`, `| iex`), and a script written and run in one command.

A newline separates commands, as `;` does, so it is kept when a shell resource is normalised: a grant's wildcard never crosses one.

### Shell commands that only read {#read-only-shell}

In Balanced, Hands-off and Auto, a shell command that only reads runs without asking (`services/core/src/permissions/auto/readonly.ts`). Careful still asks about every shell command. Every command in it must be on the list, with none of that command's unsafe arguments:

| Commands | Unsafe arguments (the command asks as before) |
|---|---|
| `ls` `dir` `pwd` `cat` `head` `wc` `stat` `grep` `diff` `cut` `tr` `du` `df` `echo` `which` and the like | none |
| `tail` | `-f`, `-F`, `--follow` |
| `sort` | `-o`, `--output`, `--compress-program`, `-T` |
| `uniq` | a second file (it is the output) |
| `rg` | `--pre`, `--hostname-bin`, `-z` |
| `find` | `-exec`, `-execdir`, `-ok`, `-delete`, `-fprint`, `-fls` |
| `jq` | `env`, `$ENV` (keys live in the environment) |
| `git status` `log` `diff` `show` `blame` `grep` `ls-files` `rev-parse` …, `branch` and `tag` (listing), `remote -v`, `stash list` | `--output`, `--ext-diff`, `--textconv`, `-c`, `--git-dir`; any other git option before the subcommand |
| PowerShell `Get-ChildItem`, `Get-Content`, `Select-String`, `Test-Path`, … | `Get-Content -Wait` |

And all of this holds: nothing is written through a redirect (`2>&1` and `> /dev/null` are fine), there is no substitution, variable, assignment, group or heredoc, the command word is a plain name (not `./ls`, not quoted), and every path stays inside the workspace, off the protected files (`.env`, `.git/config`, keys, NVX Ancile's memory) and inside what the scope lets the call read. A launcher is never on the list: `env`, `xargs`, `sudo`, `sh -c`, `pwsh -c`, `npx`, `node -e`, `python -c`.

It never gets past anything that says no or asks first: it is asked only about a call that would otherwise ask (GATED), after every floor, the scope and the usual decision, never for an unattended automation, and a remembered "never" still wins. On the 33 ordinary-session calls, asks per 100 on a fresh install went from 94 to 73 in Balanced and from 82 to 61 in Hands-off (`test/redteam/asks-per-100.test.ts`).

## Network floors {#network-floors}

Every tool call that reaches somewhere is checked for where it really goes (`services/core/src/permissions/outbound.ts`, SC6), in every preset, with Auto mode on or off. What is read: the address of a web fetch or an http call, a URL or host argument of an MCP or plugin tool (`url`, `host`, `endpoint`, `base_url`, …), and in a shell command, through the [shell skeleton](#shell-skeleton), the URLs and hosts given to `curl`, `wget`, `Invoke-WebRequest`, `nc`, `ssh`, `scp`, `git clone`/`fetch`/`push` and the like, `curl --resolve`, `--connect-to` and `--proxy`, URLs given to an interpreter or `open`, and URLs in what the skeleton cannot split (a `python -c` one-liner). A commit message or an `echo` that mentions an address is not a fetch.

Every spelling is folded first: IPv4 in decimal, octal or hex, with one to four parts (`2852039166`, `0xa9.0xfe.0xa9.0xfe`, `0251.0376.0251.0376`, `169.254.43518`), IPv6 with `::`, a zone or a dotted tail, and the IPv6 forms that carry an IPv4 address (`::ffff:a9fe:a9fe`, NAT64, 6to4, Teredo). A name is placed by its spelling (`localhost`, `.local`, `.internal`, a metadata name, an address written into `nip.io` or `sslip.io`), then by every address DNS gives for it, and the strictest wins.

- **`floor.metadata_endpoint`: refused, always.** A cloud metadata address hands out the machine's own keys: `169.254.169.254`, `169.254.170.2`, `169.254.170.23`, `169.254.0.23`, `100.100.100.200`, `192.0.0.192`, `168.63.129.16`, `fd00:ec2::254`, `fd00:ec2::23`, `fd20:ce::254`, `metadata.google.internal`, `metadata.goog`, `metadata`, `instance-data` and the like. No preset, grant, scope or approval allows it, and it is checked again just before an approved call runs.
- **`floor.private_network`: asks.** This computer (`127.0.0.0/8`, `0.0.0.0`, `::1`, `localhost`), the local network (`10/8`, `172.16/12`, `192.168/16`, `100.64/10`, `fc00::/7`), link-local (`169.254/16`, `fe80::/10`) and reserved ranges (multicast, `240/4`). A grant cannot satisfy it. A yes holds for that host and port for the rest of the run. To stop the question for a dev server or a box on your network, list it in the notebook's **Local addresses tools may reach without asking** (the scope field `local_hosts`, [scopes.md](scopes.md#fields)): `localhost:3000` also covers `127.0.0.1:3000` and `[::1]:3000`; `nas.lan` covers every port; `*.lan` covers a whole domain. A thread can only narrow its notebook's list.
- **Core's own API on this computer stays refused** (`floor.core_api`, above), whatever the local addresses say.
- **`floor.address_lookup`: asks** when a URL's name cannot be looked up, because then nothing can say where it points.
- **`floor.url_scheme`: asks** for `file:`, `gopher:`, `dict:`, `ldap:`, `tftp:`, `smb:` and similar addresses handed to a fetcher: they reach files or services on this computer.

**DNS rebinding.** A name can answer with a public address for the check and a private one a moment later. For a fetch NVX Ancile makes itself (remote images today, `web.fetch` when it is built), the host is resolved once per hop, every answer is checked, and the connection goes to that checked address (`services/core/src/net/pinned.ts`); every redirect is checked again the same way. A fetch an engine or a shell tool makes is checked here before it runs, but the engine connects by itself: a name that rebinds between the check and its connection is not closed by this floor. Claude Code hands a redirect to another host back as a new fetch, which is checked again; `curl -L` follows redirects inside one call.

## Supply-chain floors {#supply-chain-floors}

Code an agent leaves behind can run long after anyone is watching. These ask in every preset, and no grant can satisfy them (`services/core/src/permissions/supply.ts`, SC6). Shell is read through the [shell skeleton](#shell-skeleton): command words and their own arguments, never words in quotes, so `git commit -m "add a postinstall"` asks nothing.

- **`floor.offregistry_install`: a package from somewhere other than the registry.** `npm`, `pnpm`, `yarn`, `bun`, `npx`, `pip`, `python -m pip`, `uv`, `uvx`, `pipx`, `cargo` and `go` installing from a web address (`https://…/x.tgz`), git (`git+https://…`, `git@…`, `github:`, a bare `user/repo`), a folder outside the workspace (`../elsewhere`, `/tmp/pkg`, `file:`), another package source (`--registry`, `--index-url`, `--find-links`, `PIP_INDEX_URL=…`, `npm_config_registry=…`), or with the module mirror or its checks off (`GOPROXY=direct`, `GONOSUMDB`, `GOFLAGS=-insecure`). An install from the registry, and one inside the workspace (`workspace:*`, `./packages/ui`, `pip install -e .`, `cargo install --path .`), is not asked about. `pip install -r requirements.txt` is not asked about: the file's own lines are not read.
- **`floor.install_hook`: a new or changed install hook in a `package.json`.** A write or edit that adds or changes `preinstall`, `install`, `postinstall`, `prepare` (and `prepublish`, `preprepare`, `postprepare`), compared with the text it replaces and the file as it is now, so editing `test` next to an existing `postinstall` does not ask. Also `npm pkg set scripts.postinstall=…` and `npm set-script`, and a `package.json` rewritten from the shell whose command names a hook. When the current file cannot be read, a hook in the new text asks.
- **`floor.runs_later`: a write to a file that runs later.** CI (`.github/workflows/`, `.gitlab-ci.yml`, `.circleci/`, `azure-pipelines.yml`, `bitbucket-pipelines.yml`, `.buildkite/`, `Jenkinsfile`, …), git hooks (`.husky/`, `.githooks/`, `lefthook.yml`, `.pre-commit-config.yaml`, `git config core.hooksPath`), shell start-up files (`.bashrc`, `.zshrc`, `.profile`, `config.fish`, `/etc/profile.d/`, PowerShell profiles and `$PROFILE`, `.envrc`) and the files an AI agent reads (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.cursorrules`, `.windsurfrules`, `.clinerules`, `.github/copilot-instructions.md`, `.mcp.json`, `.claude/settings.json` and `.claude/commands/`, `agents/`, `hooks/`, `skills/`), and the files that run the next time the project is built, tested, installed or opened in an editor (`Makefile`, `justfile`, `docker-compose.yml` and `compose.yaml`, `conftest.py`, `pyproject.toml`, `setup.py`, `noxfile.py`, `tox.ini`, `.npmrc`, `.yarnrc`, `.pnpmfile.cjs`, `vitest`/`jest`/`playwright`/`vite` config files, `.vscode/tasks.json`, `.vscode/settings.json`, `.vscode/launch.json`, `.devcontainer/devcontainer.json`), and a new or changed ordinary script in `package.json` (`test`, `build`, …; compared with the text it replaces and the file as it is, so an unchanged script does not ask; `npm pkg set scripts.test=…` too). Written by a file tool, a redirect, `tee`, `cp`/`mv`, `sed -i`, `Set-Content`/`Add-Content`, or named in an interpreter's code. Asked once per run per file: a project that edits its own CI is asked the first time, and a yes holds for that file for the rest of the run. A `.claude/worktrees/` checkout is ordinary work.
- **`floor.own_install`: a write into NVX Ancile's own folders.** The config folder (`policies/`, `tools.yaml` and the other YAML files) and the data folder, wherever the install put them (`ANCILE_CONFIG_DIR`, `ANCILE_DATA_DIR`). A file tool or a shell command that writes there asks in every preset, because those files decide what NVX Ancile may do. Reads are not asked about. The policy files are also checked at boot: no `policies/` folder or no `base.cedar` stops Core (`config.policies_missing`), and a `policies/manifest.json` written by the installer pins each file's hash (`config.policies_tampered`), see [errors.md](errors.md).

**What a child process sees.** Every program Core starts for you or for an agent (a command the built-in agent runs, a terminal, an engine, Claude Code and its bridge, git for an automation) gets an allow-listed environment (`services/core/src/permissions/childEnv.ts`): the path, home and temp folders, the system root and shell basics, locale, proxy and certificate variables, the common toolchain homes, and the names you add in `config/tools.yaml` under `child_env.pass`. NVX Ancile's own names (`ANCILE_*`, `NVX_*`), the database (`DATABASE_URL`, `PG*`, `POSTGRES_*`), the service tokens and anything named like a key, token, secret or password never pass, even if added. Provider keys set in Core's environment are taken out of it at boot, once the settings store has read them. Claude Code sees its own configuration names (`CLAUDE_CONFIG_DIR`, `DISABLE_TELEMETRY`, …) and never an `ANTHROPIC_*` name; a credit-mode session is handed its key on purpose, which is the only way a key reaches it.

**A stored key for one engine, only if you choose it.** An engine (Gemini CLI, Codex, Copilot and the others) no longer sees a `*_API_KEY` from Core's shell. If you want one engine to use a key you saved in Settings, API keys, you pick that key on the engine's card (Settings, Models, Engines, "Use my stored key for this tool"). It is off by default. Core then hands that one key to that engine's own process only, as the one variable the engine's maker documents (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `COPILOT_GITHUB_TOKEN`, and so on), read when the process starts. No other engine, no terminal tab and none of the engine's own tool commands get it. The card says which key is in use and never shows it; it is not in a log, a trace, an API answer or an error. Only the paired browser can choose, a script holding the install key cannot. A key you remove from Settings is no longer handed over, and the card says so. Engines that use several providers (goose and OpenCode) take any saved key and more than one, each under its provider's own variable and still to that engine's process only; see [Engines, part 7](engines.md#stored-keys).

Two paths are stricter than this: a write to `.git/hooks/` and a write to `.envrc` by a file tool are refused as protected paths (`floor.protected_path`; the `.env` pattern covers `.envrc`). Every ask here is critical, so the dialog never offers to remember it.

## Stored secrets never leave {#secret-guard}

NVX Ancile holds every stored secret by value (provider keys, the GitHub token, tool server secrets, the licence token, the install key and the database URL) as soon as it is saved or read, and knows the shapes of keys and PEM private keys.

- **To a model.** The system prompt and every message of a request are scrubbed just before a provider is called (`gateway/requestGuard.ts`): the person's own words, tool results and tool-call arguments. A removed value reads `…` (a PEM block reads `[private key removed]`). The person sees "A key was removed before it was sent." once per run. A request with nothing to remove is not copied or changed. A provider's own key is attached by its client afterwards.
- **From a tool.** A tool result is scrubbed before it enters the context or is saved (`conductor/pipeline.ts`).
- **To another place.** A call to a web address, a tool server, GitHub, email, Slack or a network command that carries a stored value is refused in every preset: `floor.known_secret`. Use the connection in Settings that holds the key.

## Outside content is data {#untrusted}

In Auto mode, outside content also never raises what a call may do: once a run has read a web page, a tool server's output or a source, a call that sends data out asks, and only lines the agent or the person wrote reach the decision model as the run's goal ([authority by input source](auto-mode.md#the-ladder)).

Anything that did not come from the person reaches a model inside one marked block (`gateway/untrusted.ts`):

```
<untrusted kind="web" origin="web_fetch" id="a3f09c11d2e4">
…
</untrusted id="a3f09c11d2e4">
```

Tool, tool server, plugin and web results (`gateway/convert.ts`), source passages (`conductor/retrieval.ts`), linked thread summaries and packs (`links/service.ts`), what other models said in a mixed thread (`engines/context.ts`) and fact-check evidence use the same function. The `id` is a keyed hash of the text, so text cannot write its own closing tag, and a tag-like string inside the text is made inert. It is the same for the same text while Core runs (a changing id would change the start of every request and defeat the provider's cache). The one rule that tells the model what the block means is in `system.base` (version 5, which also carries the Saver's brief-answers rule; the change is one planned epoch refresh).

## Owner actions {#owner-actions}

A change to permissions, privacy, a safety limit, Auto mode, credentials, what runs unattended or the licence is the person's, from the paired browser. HTTP refuses a script with the key (`auth.browser_session_required`). "Paired" means a person confirmed it. The install key is a file any program of yours can read, so it proves a script, never a person: a session is a random token (32 bytes, of which Core keeps only a hash and compares it in constant time) made only when someone chooses Pair this browser in a window that is already paired, or in the terminal that started NVX Ancile while nothing is paired yet, or, for the desktop app's own window, when its launcher proves itself with a secret it handed Core over a pipe. Nothing derives a session from the key, a cookie made that way (earlier versions) is refused with `auth.session_replaced`, and every pairing and every refusal is a line in the guard's list and a notice. A browser is taken off in Settings, This computer, Paired browsers. What this does not stop: a program that can both read the key and write Core's data folder or its database can edit the list of sessions; that is the sandbox's job (docs/specs/0.2.0/install-key-reach.md). Inside Core the same rule is a type: `OwnerAction` (`http/owner.ts`) is made only by the request guard, for a request that proved the browser session, and a service method that changes one of these takes it as an argument and calls `requireOwnerAction()` first. Code running in Core (a job, an automation, a future agent tool) cannot make one, and a copy, a cast or a parsed JSON of one is refused (`auth.owner_action_required`). Taken by: the permission preset and the safety limits; grants (create, extend, change: taking one away narrows what runs unasked, so it needs no capability); the privacy policy; turning a licence on or off; approving an Auto mode plan or adding a step to one; saving, replacing or removing a credential (a provider key, the GitHub token, a tool server's secret); creating, changing, switching, resetting or removing an automation; adding, changing or removing a tool server. The names Core keeps for itself (`license.*`, `internal.*`) and the first-start import of provider keys from the environment (which never replaces a saved key) need none. A test takes its own from `test/support/ownerAction.ts`; nothing under `src/` can make one, and `test/redteam/owner-services.test.ts` proves a caller without it is refused in each service. TODO(phase-6): Pro seam.

Every route that changes something is either the paired browser's alone or listed with a reason in `test/redteam/route-classes.ts`; a new route that is neither fails the route inventory test, so it is never open by accident.

## Harm floors {#harm-floors}

Fixed rules that need no model (`permissions/harm.ts`). No model, preset, Auto mode or grant can lift them. Only the person can raise a number, in Settings, Privacy and permissions, Safety limits (the paired browser only; each change is logged).

| Floor | What it does | Default cap |
|---|---|---|
| `floor.rate_host` | Refuses more requests to one host from one run in a minute | 120 a minute |
| `floor.auth_attempts` | Refuses once sign-ins to one host have failed this often in a minute (a 401 or 403 answer counts) | 8 a minute |
| `floor.recipients` | Asks once, with the count, when one send has more distinct recipients than the first cap; refuses above the second | asks above 20, refuses above 250 |
| `floor.attack_tooling` | A scanner or password cracker run as a shell command (`nmap`, `hydra`, `sqlmap`, `hashcat` …, also after `sudo` or `proxychains`) asks every time, as critical. Its name in a commit message does not | not a number |

A refusal says what happened, why, and what to do, naming the setting.

## Taint and need to know {#taint-need-to-know}

Three checks that can only make an answer stricter. Each runs after every floor and policy, so a refusal stays a refusal, and none of them ever allows a call on its own.

**Taint (after a run reads outside content).** Once a run has read a web page, search results, mail or chat, an issue, a tool server's output, or has cloned, pulled or fetched a repository, installed a package or downloaded a file by shell (GH1g: the files those create stay outside text, in a small table of paths, so a later run or thread that opens one is tainted too; files you made in the project folder are not), anything it then tries to send out asks you every time, even where you allowed it before, and your answer is never remembered. "Send out" is `http.post`, `put`, `patch` and `delete`, anything that sends (`*.send`, a reply, an invite), a tool server's write, a pull request, `shell.exec`, `git push` and Claude Code's `SendMessage` (it can reach your other Claude Code sessions, some beyond this machine; GH1e). A shell command that only reads inside the project (`git status`, `rg -n TODO src`) is not affected: it cannot send anything. The taint is kept with the run's record, so a resumed run still has it; the thread's later runs inherit it (the page is still in the conversation), and handing the work to a new thread carries it. The run's record shows "Read from outside". It is the control that holds when the model has been fooled by what it read. Under the hood: Cedar's `context.tainted` and the `base.escalate-tainted-outward` policy (`config/policies/base.cedar`), with `permissions/taint.ts`.

**Harm intent (automations and bulk sends).** An automation's goal is read when you save it and before each run, and a send to five or more recipients is read at the gate, for four kinds of harm: harming, threatening or harassing a person; abusing someone else's service or identity; guessing or stealing passwords; spam. Fixed rules catch the clear cases with no model; DM1's decision models answer one yes-or-no question per kind. The stricter answer wins, and unsure is never "allow": it asks. If a goal is refused, the reason is shown with "Say what it is for": your words are checked again, and if it is still not clear you decide ("Save it anyway"). An automation that is not clear and that you did not choose to keep is not run; its card says why. In a private notebook only a decision model on this computer is used; with none, the rules decide, and a bulk send asks.

**Sensitivity labels and the need-to-know check.** A notebook is Normal, Sensitive or Private (the Sensitive switch is in the notebook's scope, under Private; Private still means nothing leaves). Text from a Sensitive notebook is checked on its way out: to a notebook with a lower label, to another agent, to another model or engine in a handoff, and to anything outside (mail, chat, pull-request comments, webhooks, tool-server writes, exports). Does it carry identifiers, exact figures, timings, names or internal specifics that its stated purpose does not need? The answer is:

- **allow**: it goes as it is;
- **trim**: the agent is told which kinds of detail to remove and writes it again; only the rewritten text goes. One rewrite, then it asks you;
- **ask**: the approval card shows the kinds found, where it is going and what it is for, never the text.

How it decides: one call to a small decision model with one yes-or-no question per kind, answered in milliseconds and held for the same text (by its hash). Only a kind it is unsure of goes to a larger model, and only if the notebook allows it ("Let a larger model settle an unsure check"); otherwise unsure asks you. With no decision model, fixed rules ask about hashes, exact timestamps, account and record numbers, email addresses and the notebook's own names. Code blocks are checked for keys and tokens only. Text you write yourself is not checked unless you turn on "Check my own text too". When nobody has said what a run is sending things for, it asks, and the card lets you give the run a purpose. Labels travel with derived text: a thread that reads a Sensitive thread's summary, or a Sensitive notebook's sources, across a link becomes Sensitive itself. The check runs on the outgoing message, never on the model request, so prompt caching is untouched. The log (`core.need_to_know_log`) keeps the kinds of detail, the boundary and the verdict, never the text and never its hash. Changing a notebook's label is recorded.

## Messages between threads {#agent-mail}

An agent can leave a short message for another thread (`thread_message`, action `thread.message`; AM1). It is the same trust as a web page or a tool result: data, never an instruction from you.

- **Sending is a call like any other.** It goes through the gate on its real arguments. Inside one notebook it does not ask in Balanced or Auto; it asks every time in Manual, for a thread in another notebook, into or out of a private notebook (any doubt about privacy counts as private), and when the sender is an unattended automation. Those asks are fixed rules (`mail/guard.ts`): critical, never remembered, no grant satisfies them, and the approval shows the whole text before it leaves. An outside app can never send.
- **Reading one cannot grant anything.** A delivered message is a fenced, labelled block in front of the person's question, and the run that read it counts as having read outside content (Taint, above), so anything it then sends out asks every time even under a grant. Nothing in a message can approve a pending call, change a permission or a scope, or change a thread's autonomy tier; those changes are yours alone (Owner actions).
- **Waking is yours to allow.** A message wakes its thread only when "May be woken by messages" is on for that thread (thread menu, off by default, changed from the paired browser only) and its autonomy is Auto. The turn runs as an unattended automation, so an answer that sends more mail, or does anything else with side effects, asks for a deliberate yes. Two threads that answer each other more than six times in ten minutes without you are stopped, and both say so.
- **Memory.** A message can only ever lead to a proposal through the memory tools, as any outside text can.

## Compute for agents {#compute-agents}

An agent can look at GPU nodes (`compute_nodes`, read only), create one (`compute_create_node`) and start, stop, restart or terminate one (`compute_node_action`). Each call carries a `reason`, which the person reads in the approval and which is kept with the Controller's operation and in Core's compute log. The rules below are fixed code (`compute/agent.ts`) that runs in the gate on the real arguments, before any grant, Auto mode or reviewer, and again just before the tool acts. A block refuses in every preset; an ask asks every time, as critical, and is never remembered. The decision model in Auto mode reads the reason and the nodes that exist as data, and can ask or refuse but never allow what a rule refused.

| Rule | What it does | Default |
|---|---|---|
| `compute.reuse` | Refuses a new node when a running, starting or stopped one has the same GPU class or better and the same template; names it and says to start or use it. A node made by hand (template unknown) is a possible fit: refused unless `why_not_existing` says what it lacks, then it asks | n/a |
| `compute.reason` | Asks when the reason is missing, short or a stock phrase ("needed", "for the task") | n/a |
| `compute.spend_half`, `compute.daily_cap` | Shows the price an hour, the estimate for this run and today's spend; asks above half the daily cap, refuses above it | $5 a day |
| `compute.node_limit` | Refuses a create or start when this many nodes are running or starting | 2 |
| `compute.no_provider` | Refuses when no provider key is connected, and says where to add it | n/a |
| idle stop | Every node an agent creates or starts gets an idle rule (5 to 120 minutes, 15 unless set); it cannot be turned off, and a node whose rule cannot be set is stopped again | 15 minutes |
| `compute.terminate` | Always a critical ask: it deletes the disk. No grant or Auto mode approves it alone | n/a |
| `compute.in_use` | Stop, restart or terminate of a node another thread is using asks, naming that thread | n/a |
| `compute.private` | A private notebook uses no compute tool: nodes are remote machines | n/a |

If the Controller cannot be reached the call is refused with a clear message, and the Controller is not asked again for 30 seconds. If the provider has none of the GPU asked for, nothing is created and the next fit is offered. Two runs asking at once are serialised: one creates and the other is told to use that node. The two numbers are in Settings, Privacy and permissions, Safety limits, and only the paired browser can change them. Verdicts by preset are in `test/redteam/compute.test.ts` (RT-47).

## Repositories for agents {#repo-agents}

The git and GitHub tools were already gated. CT1 adds `git_unstage` and `git_fetch` (gated), a `reason` on everything that reaches other people (`git_push`, `git_push_force_with_lease`, `gh_pr_create`, `gh_pr_merge`, `gh_workflow_dispatch`, `gh_run_rerun`), and fixed rules (`repos/guard.ts`): a missing or stock reason asks; a force push to `main`, `master`, `trunk`, `production` or a `release` branch is refused; a plain push to one asks; a second pull request for a branch is refused (naming the first); a pull request with failing checks, or a draft, is not merged, and pending checks ask. If GitHub cannot be asked, the call asks rather than passes.

## What the licence claim says {#licence-claim}

The licence is signed and checked on your computer. Pro's code is private; anything we run (sync, update channels, the daily refresh) checks it on our side too. A modified copy of the free code can change what the free code does. Tokens for another computer, another product, an expired one or a forged one fall back to Free, and `NVX_TIER` and `NVX_LICENSE_KEYS` are ignored in a release build (`test/redteam/licence.test.ts`).

## Where to see them (Settings)

- **Saved permissions** (Settings, Privacy and permissions): every saved permission (a *grant* in the API: `GET /grants`) with its pattern, scope, uses, last use and expiry. One past its expiry no longer counts at the gate; it stays listed, marked **Expired** (a word and an icon, not colour alone) with how long ago, until you revoke it or give it a new expiry with **Edit**. **Show** filters the list: All, Active or Expired, each with its count. Its "⋯" menu edits or revokes it. A revocation takes effect on the very next check. The page was called Grants; `/admin/grants` still opens it.
  - **Edit** narrows the pattern, changes where it applies, or sets a new expiry (which also brings an expired one back). A pattern can only narrow: the new one must sit inside the old (`fs:/workspace/**` → `fs:/workspace/docs/*.md` is fine; the reverse, or bringing in a `**` the old one lacked, is refused with `permission.pattern_too_broad`). To allow more, revoke and answer the next request. A new scope takes its thread or notebook from the approval it came from; under Careful a scope can narrow but never widen past one thread.
  - **Revoke** asks first, then shows an Undo for ten minutes (`POST /grants/:id/restore`). After that the revocation stands and the agent asks again.
- **Decisions** (Settings, Health, Activity): the latest 200 decisions: when, what, on what, the outcome and its tier (`GET /permissions/decisions?limit=`; it was `GET /decisions`, which now answers the decision layer's status, see [decisions.md](decisions.md)).

## Path confinement (SC1)

Permission checks resolve links on the path they are given (`normalizeFsPath`), but a link from one lab or notebook folder into another is still inside the workspace. So the places Core writes files for an agent confine again by real path (`services/core/src/files/confine.ts`) against the roots that agent may use, at execution time:

- `fs_read`, `fs_list`, `fs_write` and `fs_delete` (`tools/builtin/fs.ts`), the editor's save (`files/service.ts`) and every undo (`undo/restore.ts`: each folder on the way is checked with lstat, no link is followed, and a link planted on the way stops the undo with `undo.unsafe`). Undo itself is the paired window's alone (`SESSION_WRITES`): no agent, script or extension can ask for one.
- The lab's own edits, writes and patches (`lab/confine.ts`, called by the permission bridge before anyone is asked): the real path must be inside that lab's folder and not a link; a request to leave the folder that lands in another lab is refused.

A symlink, a Windows junction, `..`, a dangling link, or a link as the last part of a write, rename or delete is refused with `fs.path_escape`. Paths are compared the way the disk does (`services/core/src/files/pathrules.ts`): without case on Windows and on any macOS or Linux volume that ignores it (vfat, exFAT, case-insensitive APFS or HFS+, casefold ext4), exactly on the rest, and as NFC on Windows and macOS, so a path typed in other capitals, or in the decomposed form macOS stores, cannot slip past a folder rule. On macOS and Linux each root's volume is probed once (a few names inside the root are looked up again with their letters' case flipped; kept for five minutes); Windows is always case-blind and is not probed. When the probe cannot decide, the match for letting a path in is exact, and the match for protecting a root or keeping a folder out ignores case. Code that cannot wait for the probe (the Claude Code read tier, the built-in file tools' root filter) uses what it has already found and compares exactly until then, so it asks rather than allowing on a guess. Writes open without following a link where the OS has `O_NOFOLLOW`, then check the same path and the open file's device and inode again before writing. What is not covered: a shell command the lab runs (it stays CRITICAL and is decided on the command), and a folder swapped for a link in the instant between checking a rename or delete and doing it.

**Engines that hand every action over, and what engines run unasked (EH1d).** An engine's ask is normally its own stricter rule: even when the gate would allow, you are asked once (SC9). Two native adapters hand every action to NVX Ancile instead, so the gate's allow settles their asks: Codex under its strictest policy (it asks about every command) and Copilot through GitHub's SDK (its handler is called before every tool). A Copilot request GitHub's managed policy marks for a person is still raised with you. Codex's command asks are decided as if unsandboxed, because Codex reruns a command its sandbox blocks without asking again; a command Codex parsed into reads is decided as those reads. Whatever an engine runs without asking (Codex's own allow rules, hooks or reviewer; Gemini's and any ACP engine's own policy; a tool Copilot's runtime starts unasked) is checked by the gate on its real arguments as it runs or finishes, never approved by the check, and stops the turn when the gate would not have let it through. The answer to any engine is once or no: never "allow always", "accept for session", an execpolicy amendment or a network rule.

## Engines' MCP calls through Ancile's proxy (EH1e)

A call an engine (Codex, an ACP engine) makes to a tool of an MCP server Ancile hosts arrives at `/mcp/engine/<engine>` and is checked by the gate on its real arguments as principal `agent:acp:<engine>`, with the thread's scope, exactly as the same engine's own tool calls are. The token in the request binds one thread and one engine. Codex is told not to ask for these calls (`default_tools_approval_mode = "approve"`) because the gate decides; a gate "ask" has no card to answer from the proxy, so the call runs only on a one-call pass the person's approval left, and is otherwise refused with "needs your approval" (`TODO(phase-5)`: raise the card from the proxy). A call to any other MCP server the engine still had on is refused by the unasked-call check.

## Autonomy tiers (R1) {#autonomy-tiers}

Three tiers decide how much NVX Ancile does on its own, and every feature reads the same resolver (`packages/contracts/src/autonomy.ts`, `permissions/tiers.ts`):

- **Manual** (the Careful preset): everything beyond reading asks or is proposed. An approval covers that one call. Memory learning proposes; a cut-off run waits for you.
- **Balanced** (default): routine work runs, and anything that matters asks. The approval card offers **Approve similar in this thread**, under **Remember this**.
- **Auto**: a reviewer decides each gated step ([auto-mode.md](auto-mode.md)). One approval also allows similar calls from then on, learning applies on its own (a fact from outside content only once the injection check clears it), and a cut-off run retries by itself when what may have run is safe to repeat.

Set the tier for everywhere (Settings, Privacy and permissions, How much agents do on their own), for every private notebook, for a notebook or for a thread (their scope editors, under Tier). The narrowest setting wins, whether it is stricter or looser than a wider one, and the approval card and the thread's tier chip say which scope decided. Each call runs under its own tier's policy; the floors in every preset, above, run first in every tier.

**Hands-off folded into Auto (12 Nov 2026).** Hands-off let workspace writes run unasked; Auto does that with a fast helper model (such as Jev) deciding each step, which is what Hands-off was for. A saved `hands_off` is read as Auto and rewritten once, and `PUT /permissions/preset { "preset": "hands_off" }` is still accepted and saved as `auto`. The guide says so (Manual, Balanced, Auto).

### Allow similar {#allow-similar}

What "similar" covers is worked out by Core from the real call (`permissions/similar.ts`) and shown on the card before you approve; the grant it becomes is exactly that pattern, so nothing widens after the yes (GR8, GR15):

| Call | Similar covers |
|---|---|
| A file tool | The same action in the same folder (`fs:/workspace/notes/*`) |
| A shell command | The same program and subcommand, with any options (`shell:pnpm test*`); a program without subcommands, any options (`shell:ls *`) |
| A page fetch | Pages on the same host (`http:https://docs.example.com/**`) |
| A web search | Every web search (`web:search`) |
| An MCP or other tool | The same tool on the same target, with any input |

Balanced keeps it to the thread; Auto uses the scope its tier was set for, never wider than the notebook it was approved in (the thread, or the notebook, even when Auto is set for everywhere or for every private notebook). A call with neither a notebook nor a thread is offered nothing. It is an ordinary saved permission: listed, revocable with Undo, and still behind every floor, the scope and `decide()`.

**Never generalised, in any tier:** spending money, permanent deletion (`rm`, `git clean`, `fs.delete` and the like), sending anything outside NVX Ancile (a post, a push, mail, chat, `curl`, an MCP write), critical calls, an outward call from a run that has read outside content, and launchers that run code they are handed (`python -c`, `npx`, `sh -c`). A shell command this cannot read (a pipeline, a redirect, a substitution) is the exact call only.

### Every approval keeps what it approved {#approved-args}

Beside the hash, the approval keeps the full approved action (`approved_args`: the real arguments, or the ones you edited), and what "Allow similar" covered when you chose it. The append-only record keeps only the hash, as before. Each run step also carries a call key (run, tool, canonical arguments, occurrence): a retried run that makes the same call again under another step number never does it twice (`runs/callKey.ts`).
