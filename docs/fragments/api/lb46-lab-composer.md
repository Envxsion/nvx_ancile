## The lab composer (LB46)

Plan and Build, `@file`, `!command` and command files, for a coding thread: one linked to a repository, one that has run in the lab, or one that carries a Claude Code session.

`GET /api/v1/threads/:id/lab-mode` answers `{ mode: "plan" | "build", engine: "lab" | "claude_code", running, coding, applies, says }`. `PUT` with `{ "mode": "plan" | "build" }` sets it (the paired browser's alone). Plan: reads run and every edit and command asks, whatever a grant or the notebook's preset says; Build: the notebook's usual preset. A change made while a run is working applies from the next step (`applies: "next_step"`, and the run's stream gets a `warning` with code `lab.mode_changed`); on a Claude Code thread it is Claude Code's own plan mode. It never creates a grant: an edit or command asked about in Plan carries no "always" to offer.

`GET /api/v1/lab/files?thread_id=&q=` answers `{ repo, items: [{ path, name, dir }], more }`: the thread's linked repository's files, matched fuzzily, never outside the repository. A prompt that holds `@path` goes to the lab with the file as a path to read, not its contents.

`POST /api/v1/lab/shell` with `{ thread_id, command, confirm? }` decides a line typed after `!` on its real text, as the lab's own shell is (`shell.exec`, critical, the lab agent). Without `confirm` it answers `{ state: "asks", command, tier, why }` and runs nothing; with `confirm: true` it decides again and runs it in the thread's lab folder, answering `{ state: "ran", command, status, exit_code, output, truncated }`. The paired browser's alone.

`GET /api/v1/lab/commands?thread_id=` lists the command files: `{ items: [{ name, description, model, source: "notebook" | "repo", trusted }], repo, trust: { state, hash, files } }`. `GET /lab/commands/expand?thread_id=&name=&arguments=` answers the prompt a command makes and runs nothing. `POST /lab/commands/trust` with `{ thread_id, hash }` trusts the repository's command files as they are. `GET`, `PUT` and `DELETE /lab/commands/files/:notebook_id/:name` read, save and remove a notebook's own command file (`PUT` and `DELETE` are the paired browser's alone).
