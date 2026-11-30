## Handoff packs (CC5)
| Code | Status | Message / what to do |
|---|---|---|
| `handoff.nothing_to_write` | 409 | "There is nothing to hand off yet." / Work in the thread first, or write the goal and next step yourself. |
| `handoff.stays_here` | 403 | "This handoff's thread keeps its data on this computer." / Load it into a new thread here, or change the notebook's privacy first. Nothing was sent. |
| `handoff.not_readied` | 409 | "That handoff has not been loaded for Claude Code." / Open Handoffs on the thread and choose Use in Claude Code. Nothing was sent. A loading lasts ten minutes. |
| `handoff.repo_moved` | 409 | "The repository has moved on since this handoff was written." / The commits since are in the answer's `context` (`commits`, `total`, `diverged`). Read them, then load it again with `acknowledge_stale` if it still fits. |
