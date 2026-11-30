## Repository workspace (RP1a)

All under `/api/v1/repos/:id`, read-only unless stated. The panel's buttons post an `op` to `POST /repos/:id/actions` (the person acting); the assistant's tools go through the permission gate.

- `GET /sync` answers `{ action, label, detail, ahead, behind, merge_pull, disabled_reason, force, last_fetched }`: the single next step of the Sync button (`fetch`, `pull`, `push`, `publish` or `none`). A diverged branch is `pull` with `merge_pull: true`, never a chained pull then push. `force.available` is true only when NVX Ancile recorded a rewrite of this branch and it has diverged.
- `GET /merge-preview?branch=X` answers `{ branch, into, supported, message, git_version, state, conflicts, commits }` with `state` one of `clean`, `conflicts`, `up_to_date`, `fast_forward`, `unrelated`, `unknown`. It runs `git merge-tree --write-tree` and changes nothing. With Git older than 2.38, `supported` is false and `message` is "Update Git to preview conflicts".
- `GET /compare?base=A&head=B` answers `{ base, head, ahead, behind, commits_ahead, commits_behind, files, truncated }`. `files` are what `head` changed since it left `base` (`{ path, status, from?, additions, deletions }`).
- `GET /undo-commit` answers `{ available, reason, sha, subject }`: whether the top commit can be undone (not on any remote branch, not a merge commit, not the first commit, no merge in progress).
- `GET /stashes?branch=X` answers `{ items: [{ sha, branch, at, files }] }`: changes left on a branch by switching with "leave them here" (the current branch by default). A person's own stashes are never listed.
- `GET /push-check` answers `{ commits, findings, incomplete }`: what the commits a push would send hold. A finding is `{ kind: secret|large_file, path, commit, detail }`, never the secret itself.
- `GET /hunks?path=P&staged=false|true` answers `{ path, staged, patchable, reason, hunks, truncated, digest }`: the file's hunks with numbered lines. `digest` goes back with `stage_patch` so a file that changed since is refused.
- `GET /log` now carries `authorship` on a commit that has Ancile trailers: `{ author, run, model, proposed_by }`.

`POST /actions` gains these `op` values (all answer `{ ok, output }` and may add the fields shown):
`sync` (one step; `acknowledge` after the push check was seen), `force_push`, `merge { branch }` (a merge that stops on conflicts answers `conflicts: [paths]` and leaves the repository mid-merge), `merge_abort`, `undo_commit` (answers `undone: { sha, subject, message }`, the message to put back in the commit box), `stash_apply { sha }`, `stage_patch { path, selection: [{ hunk, lines? }], unstage?, digest? }`. `switch` takes `changes: bring|leave`, and `push` takes `acknowledge`. A push that would send findings answers 409 `repo.push_findings` until it is acknowledged.
