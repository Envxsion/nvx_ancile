# Repositories: git and GitHub

A notebook or a thread can work in a git repository on your computer. NVX Ancile then knows which branch you are on, what changed, and what is waiting to be pushed or pulled, and the assistant can read, commit, push and open pull requests, asking you first for anything that changes something.

## Link a repository

1. Open a thread or notebook, open the side panel (`]`), and choose the **Repo** tab. (Or press `Ctrl K` and pick **Link a repository**.)
2. Paste the path of any folder inside the repository and press **Add and link**. NVX Ancile finds the repository's root itself.
3. A repository you have added once is offered in every other thread and notebook: **Use in this thread** or **Use in this notebook**.

A thread's own link wins over its notebook's. **Unlink** at the top of the panel removes the link; the repository stays in your list.

## Remove a repository

Choose **⋯** beside a repository (in the list of your repositories, or at the top of the panel when it is linked), then **Remove repo** and confirm. NVX Ancile stops tracking it and drops every thread and notebook link to it (`DELETE /api/v1/repos/:id`). The folder on disk is never touched: its files, branches and history stay exactly as they were. **Undo** on the notice adds the same folder back under the same name and, from the panel, links it here again; links in other threads and notebooks have to be made again. A repository whose folder has moved shows **Remove repo** on its error, so you can add the new location.

For one message, type `@` and pick a repository: the chip reads **Git in <name>**, and every git tool in that answer acts on it, whatever the thread is linked to. The link itself does not change.

## What you see

- **The status bar** shows the branch, commits to push (↑) and to pull (↓), and how many files changed (•). It follows you: switch branch in a terminal or your editor and it changes within a few seconds, with a notice.
- **The Repo tab**:
  - the branch, with a picker to switch or create one
  - one **Sync** button that always shows the single next step: **Fetch** when you are level with the remote, **Pull** when it has commits you do not, **Push** when you have commits it does not, **Publish branch** the first time. When both sides have moved the button reads **Pull** (it brings their commits in as a merge), and after it the button reads **Push**; it never does both at once. Hover it for what one press will do
  - beside it, a menu: **Merge a branch into main…**, **Compare branches…**, and **Force push…**, which appears only when NVX Ancile itself rewrote the branch and it no longer matches the remote
  - every changed file: tick to stage, click the name to see the diff. The diff is split into parts: **Stage part** takes one whole part, and a box on each added or removed line stages just those lines (**Stage 2 lines**). On a staged file the same controls take parts back out. A binary file, a deleted file or one too large to read goes in whole, and the panel says so
  - a commit box: **Draft a message** writes a first draft from the staged files, in the style of your recent commits (`feat:`, `fix(scope):` and so on when your history uses them); `Ctrl Enter` commits
  - recent commits. A commit an agent made carries a small **Agent** mark (hover for its run and model); your own commits show nothing extra. The top commit, while it is only on this computer, has **Undo**: its changes stay in the folder, unstaged, and its message goes back into the commit box
  - for a github.com remote: pull requests with their checks, **Open a pull request** from your branch, and Actions runs with the failing log and **Run failed jobs again**

Buttons in the panel are you acting, so they run at once. Your git sign-in stays with git: NVX Ancile never sees passwords or SSH keys.

### Merge a branch in

**Merge a branch into main…** lists the other branches. Choose one and you see, before anything changes, how many commits would come in and which files would conflict (this uses `git merge-tree`, which needs Git 2.38 or newer; with an older Git it says "Update Git to preview conflicts" and the merge still works). **Merge** then runs it. If it stops on conflicts, the panel says how many files clash and shows **Resolve conflicts** and **Abort merge** (which puts the branch back exactly as it was). You can still resolve the files in your editor, stage them and commit to finish instead.

### Resolve conflicts

**Resolve conflicts** lists the files in conflict. For each conflicting part it shows your side and the other side next to each other, with a little of the text around them, and you choose **Keep mine**, **Keep theirs**, **Keep both** (mine first) or **Edit** to type your own text. Nothing is written until you press **Finish merge**; it waits until every part of every file has a choice. Then NVX Ancile rebuilds each file from your choices (plain code, never a model; line endings and the text between the parts are kept exactly), stages it and makes the merge commit. If a file changed in your folder since you opened it, nothing is written and it says so. A binary file, or one deleted on one side, takes a whole side instead of parts. The same dialog finishes a stopped rebase (**Continue rebase**; if the next commit conflicts too, it goes on to that one), a cherry-pick, a revert, or changes brought back from a stash that clashed. "Mine" is the side you are on, so in a rebase it is the commit being replayed. **Abort** gives up any of these and puts the branch back.

**Suggest a resolution** asks a model for a choice and a one-line reason for each part. It sends only the conflicting parts and two lines around each (never the whole file, and never a part that looks like it holds a secret). Each suggestion has **Use this**, or **Use all suggestions**; a suggestion chooses nothing until you use it, and you can change it after. The model never writes the file. If the repository belongs to a private notebook, only a model on this computer is asked, and with none set up nothing is offered. Only your own browser can ask: a script or an agent cannot.

### The branch tree

**Open the branch tree** (in the Repo menu, or in the palette: "Show the branch tree") draws the history as lanes: each branch in its own colour, merges as joins, and tags, remote branches and the branch you are on named on the commit they point at. It is a pane like any other and can sit beside the thread. It loads 200 commits at a time and draws only the rows on screen, so a history of hundreds of thousands of commits stays quick. Plus and minus (or the zoom buttons, Ctrl and the wheel, or two fingers) zoom between a dotted overview, the tree, and one commit per tall row; the arrow keys, Home, End and Page Up and Down move, and Enter (or a second tap) opens a commit with its message and the files it changed. Above HEAD, dashed and quiet, **ghost commits** show work that is not a commit yet: an agent run's changes still uncommitted (from Undo's checkpoints), and any other change in the folder. Hover one to see its files.

### Switching branch with changes

If files have changed, choosing another branch asks: **Bring them to <branch>**, or **Leave them on <this branch>**. Leaving keeps the changes in a stash that NVX Ancile tags; when you come back to that branch the panel offers **Bring them back**. Bringing them along moves them with you, and if they would clash with the other branch nothing moves at all. Your own stashes are never touched or listed. Creating a new branch always takes your changes with you.

### Compare branches

**Compare branches…** shows two branches side by side: how many commits each has that the other lacks, those commits, and the files the second branch changed since it left the first, with lines added and removed. Nothing is checked out.

### Before a push

Whenever a push, Sync or force push is about to send commits, NVX Ancile reads the commits that would be sent. If one adds a line that looks like a secret (a key, a token, a password in a URL) or a file over 50 MB, it stops and lists them: the file, the commit and the line, never the secret itself. **Push anyway** sends them; **Cancel** sends nothing. A file kept in Git LFS is a small pointer, so it passes. The assistant's push shows the same findings in its approval.

### Force push

There is no force push unless NVX Ancile itself rewrote the branch (a rebase or a squash it ran, recorded when it does) and the branch has since diverged from the remote. Then **Force push…** appears in the menu and asks first; it uses `--force-with-lease`. Any other force push is refused, from the panel and from the assistant alike.

## What the assistant can do

Ask in plain words: "what changed?", "commit the parser fix", "push it", "open a PR", "why did CI fail?". The assistant uses these tools, each through your permissions:

| Asks first? | Tools |
|---|---|
| Never (reading) | `git_status`, `git_diff`, `git_log`, `git_branches`, `git_compare`, `git_merge_preview`, `gh_pr_list`, `gh_pr_view`, `gh_runs_list`, `gh_run_logs` |
| Once, then as you grant | `git_add`, `git_commit`, `git_switch`, `git_pull`, `git_stash`, `git_merge` (also aborts a stopped merge), `gh_pr_create`, `gh_run_rerun` |
| Every time | `git_push`, `gh_pr_merge`, `gh_workflow_dispatch`, `git_push_force_with_lease` |

The approval shows what will really happen, read from the repository: the files and message of a commit, the commits and the branch a push goes to (with anything the check before a push found), the conflicts of a merge, the branches of a pull request. A commit the assistant makes names its run and model in the commit message (`Ancile-Run`, `Ancile-Model` lines), so the panel can say who made it; any such line the assistant writes itself is removed first. There is no force push unless you ask for one and NVX Ancile rewrote the branch, and even then it is `--force-with-lease` and asks every time. A saved permission can name one repository (`repo:my-app`, `repo:my-app/push`).

The same tools work in a flow's Tool node, so a flow can, for example, have a reviewer read `git_diff` before a writer drafts the commit message.

## Connect GitHub

Pull requests and Actions need GitHub access. Two ways:

- **The GitHub CLI (recommended).** Install `gh` and run `gh auth login` once. NVX Ancile uses that sign-in and never sees the token. For workflows and re-runs, `gh auth refresh -s repo,workflow`.
- **A token.** In the Repo tab's GitHub section, paste a fine-grained personal access token with access to the repository (Contents, Pull requests, Actions). It is kept encrypted and never shown again. Logs are fuller with gh: with a token you see which steps failed and a link to the run.

## The GitHub MCP server

For everything else GitHub offers (issues, code search, discussions, notifications), add the official GitHub MCP server in **Settings → Extensions and automations → Add GitHub**. It runs with your gh sign-in or a token you paste, through the `github-mcp-server` binary if it is on your PATH, otherwise in Docker. It starts read-only; untick **Read-only tools** to let it change things. Its tools appear in the tool list and follow your grants like any other.

## Several runs at once, each in its own folder

When two runs would write in one project folder, or you start a thread as parallel, each run gets its own **git worktree** on a branch named `ancile/<run>-<title>`, made from the folder's current commit under NVX Ancile's data folder (never inside your project). A run alone in a folder works in place, as before. A folder without git gets a copy, after a checkpoint in Undo, and the card says so. A worktree is a separate folder, not a sandbox: the run can still reach whatever you have allowed it to.

Check a file into your project, `.ancile/worktree.json`, to say what each new folder needs:

```json
{
  "copy": [".env.local"],
  "link": ["node_modules"],
  "setup": "pnpm install --offline",
  "checks": ["pnpm test"],
  "resources": {
    "ports": [{ "env": "PORT", "from": 4100, "to": 4199 }],
    "names": [{ "env": "DB_SCHEMA", "prefix": "run_" }],
    "folders": [{ "env": "CACHE_DIR" }],
    "exclusive": ["dev-server"]
  }
}
```

Files are copied once; folders are linked (a junction on Windows), never copied; `node_modules`, `.venv` and `venv` are linked on their own when git ignores them. The setup command asks the gate on its real text, like any command. Each run gets its own port, name and folder as environment variables; an `exclusive` thing is used by one run at a time and a second run waits.

When a run ends, the card under its answer offers **Review changes**, **Merge**, **Keep the branch** and **Discard**. Merge names files that also changed in your folder since the run started and asks first; git stops on a real conflict and the conflicts are resolved in the repository panel. Discard asks first when the branch has work that is in no other branch. A run that was stopped half way is marked as such and its work is kept on its branch. Merged and kept folders are tidied after seven days; a branch with unmerged work is never removed.

Runs that overlap are placed by the files they name: a run that names a file only another run has made starts from that run's work, a run that names mostly the same files waits for the other, and the card says which and why. While runs have folders of their own their work is compared in pairs, and overlapping files show on both cards with **Pause this run** and **Move it onto the other run's branch**. **Add to the merge queue** merges finished runs one at a time: each takes the newest head of your branch first, runs its checks again, merges, and the checks run once more on the result. Two runs that only added lines in the same place are joined (your branch's lines first, then the run's) after you say yes; any other conflict is left for you.

## When something goes wrong

Errors quote git and say what to do: sign in to the remote, pull before pushing, resolve conflicts, commit or stash first. The codes are in [errors](errors.md#repositories-and-github).
