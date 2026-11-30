# History

One history everywhere (HI1). Every object that has earlier states shows them the same way, in one view, and one storage control keeps all of it inside one limit.

## What it shows

A spine of versions, newest first, in the colour of the kind. Each entry says who made it, when (relative, the exact time on hover), and what changed in one line. Marks: In use now, Cited, Kept, Restored, Lost. Pick an entry to see it against now in the kind's own form (words for text, a patch for memory files, a setting-by-setting list for settings and flows). Then Restore, Keep forever, Copy link, or Delete this version.

- **Restore never destroys.** It makes a new version equal to the old one and the toast carries an Undo that restores the version it left. If the object changed after you opened it (a memory file edited since), nothing is written: both sides are shown and you choose Restore anyway.
- **Delete this version** is offered only where a kind allows it, needs a confirm, and is refused with the reason for a cited version, a kept one, or the one in use. Git history and settings changes keep every entry.
- **Who** comes from what each kind records: memory commit trailers (RL1: `Ancile-Author`, `Ancile-Run`, `Ancile-Model`), a source version's origin, a settings change's author, a branch's creator. A kind that records no author says "Before authorship was recorded". Nothing grants on an author.
- **A missing version** (content gone) says "This version's content is missing", with Repair. Repair re-fetches or re-derives where the kind can; otherwise it marks the version lost and keeps the entry.
- **Deep links** are `ancile://history/<kind>/<id>/<version>`, each part URL-encoded.

## Kinds

| Kind | Object id | Storage | Restore |
| --- | --- | --- | --- |
| `memory` | file path, or `*` for all of memory | git commits | the file as a new commit; the all-memory timeline undoes one commit with a revert |
| `source` | source id | Knowledge's version rows | "Use this version" (a new version from the stored original) |
| `flow` | flow id | `core.flow_versions` | `Restored version N` as a new save |
| `settings` | scope, setting id or `*` | the changes log | Undo of that change, recorded as a new change |
| `thread` | thread id | branches | an archived branch comes back |
| `deleted` | `all`, or a kind | Recently deleted | Restore, with its whole history |
| `checkpoint` | the folder's store id (`GET /undo/status`) | the shadow git store under `<data>/undo` (LB5) | Back to that checkpoint as a new one, a "Before undo" one first; never deleted by hand, older than 30 days forgotten, a kept one never |
| `note`, `repo_file` | | planned (NK1, RP1) | |

A deleted object also has "Deleted by you" as the last entry of its own spine, and Restore there is the same restore.

## Recently deleted

Recently deleted is this view grouped by kind with one Restore (history/Shelf.tsx). Deleting a source or a notebook is Core's at once; Undo restores from here (see notebooks.md). **Keep forever** on a deleted item keeps it past the 30 days and past every limit. After the retention period the daily pass removes the object and its history together and the changes list says so.

## Storage

See storage.md for the one limit, the tidy-up plan, the forecast and the full-disk rule.

## API

Reads are open to the install key. Every change is the paired browser's alone.

- `GET /history/:kind/:id` lists. `GET /history/:kind/:id/:version/diff` compares with now.
- `POST /history/:kind/:id/:version/restore` `{ against? }`, `.../keep` `{ keep }`, `.../repair`, `.../delete` `{ confirm: true }`.
- `GET /history/storage`, `PUT /history/limits`, `GET /history/tidy`, `POST /history/tidy/run` `{ confirm: true }`.
- Bus: `history.entry.added` (kind, object_id, version_id) and `history.purged` (count, bytes). Neither carries content.

Errors: `history.not_restorable`, `history.delete_refused`, `history.disk_full`, `history.confirm_needed`, `history.tidy_interrupted` (errors.md).

## Not built yet

`TODO(phase-5)`: notes history (NK1), repository file history (RP1), Compare with… between two versions, Branch from here, Summarise what changed (a model, with its cost, following the notebook's privacy), and the lanes shared with RP1's tree. `TODO(phase-6)`: Pro seam.
