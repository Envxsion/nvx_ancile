# Tidy storage

Over time NVX Ancile collects duplicates: a source that is read again keeps the text, pages and original file of its older versions (their chunks and vectors are dropped as soon as the new version is ready), and an older version of a page is often the same text as the one after it. **Tidy storage** gives that space back. It is a button in **Settings → Health** and a built-in automation (off until you switch it on).

## What it does

In this order, stopping at the first thing that is not right and changing nothing:

1. **Nothing is running.** It refuses while a run is queued or running (a run waiting for an approval or a GPU is not reading anything). The automation also waits until nothing has started or finished for 10 minutes (`IDLE_MINUTES`).
2. **There is room.** It checks free disk space for a backup plus 64 MB, on top of the 256 MB kept free for the database. If there is not enough it stops with `system.disk_full`.
3. **A backup.** A database backup is taken first (`…-before-tidy.dump`). The newest two are kept. If the backup fails (`system.backup_failed`), nothing is removed.
4. **Still nothing running.** A backup can take minutes, so it looks again.
5. **The knowledge service tidies** (`POST /kn/v1/maintenance/tidy`):
   - Any chunk still left over from an older version of a source (a source read again before versions dropped their chunks) is removed when a chunk with the same content hash (its text with white space collapsed, plus its context blurb) exists in the current version, or in a newer older version. Search and the "is this citation still current?" check read the current version only, and a citation keeps its own quote and hash, so nothing you can see or search changes. A parent chunk goes only when none of its children is left. Embeddings go with their chunks.
   - Old version bodies (`v{N}.md`) with the same content hash, checked again by reading both files, become one file with two names (a hard link), so every reader still finds its path. Where the file system cannot link, the copy is left alone.
   - It refuses while sources are being read or the embedding model is being changed.
6. **VACUUM (ANALYZE)** on the database.

**See what would change** runs the same checks and counts, with no backup and no changes.

## Limits

**Settings → This computer → Storage** shows what uses space (threads, sources, logs, backups) and, as **History**, one bar for everything history holds, split by kind: Recently deleted, earlier source versions, memory history, flow versions, settings changes and thread branches. Notes, checkpoints and repository files join when their history is built. See history.md.

There is one limit, **Keep history up to N GB** (10 GB to begin with, 0.5 to 1000 GB or No limit; `PUT /history/limits`, the paired browser's alone because it deletes data). Under it: "Always kept: anything cited, anything you keep forever, and the last 30 days." **Set limits per kind** (advanced) keeps a limit for Recently deleted or for earlier source versions; the two separate limits this page used to describe carry across into them, and `PUT /storage/limits` still writes the same values.

Only Recently deleted and earlier source versions are ever tidied. Git history (memory, notes later), flow versions and settings changes are small and are never removed by a limit.

A limit never takes effect at once. Over it, the view shows the plan before anything is removed ("Would remove 214 earlier versions, oldest first (2.1 GB). None is cited or kept.") with **Run now** and **Show them**, and the daily pass runs the same plan. The tidy-up is two-phase: the plan is written first, each removal is ticked off, then the record is made, so a crash in the middle resumes from the plan on the next start or the next Run now. Earlier source versions go through the knowledge service (`POST /kn/v1/maintenance/versions/purge` with a byte budget and a protect list: every cited version, every version you keep, every version made in the last 30 days). When the limit is under eight weeks away at the rate of the last four weeks, the view says so. If the disk itself is nearly full (under 256 MB free), history stops growing, keeps everything it has, and says so once; nothing is deleted to make room.

Live and archived threads are never removed by a limit; the view only shows their size, measured as the stored size of their messages. With the knowledge service down or older than these routes, the source sizes read "Not available" and the earlier-versions part waits.

## What it does not do

It does not touch the current version of any source, a source version being written, messages, memory, or anything a run has recorded. The text sent to a model for each message (kept so each turn's request starts with the previous turn's exact bytes) is never changed.

VACUUM makes the space reusable by the database; the operating system gets space back only where whole files go (the shared version bodies).

## Errors

`maintenance.busy`, `system.disk_full` and `system.backup_failed` (docs/errors.md). Each says nothing was changed.

Idea from Octop (MIT); the code is ours.

## Where your chat is kept (CS1)

Every thread lives in NVX Ancile's own data folder, whatever answered it. API, RunPod and local models leave nothing anywhere else. A coding engine also keeps its own session file of the turns it handled: Claude Code writes one under its own folder (`~/.claude`, or `CLAUDE_CONFIG_DIR`) whenever it works in a folder. Claude Code answering as a model inside a thread runs without saving a session.

A thread's details (the icon beside its title) say this plainly, under "Stored in", with each file's path.

`GET /threads/:id/stored-in` lists the copies. `POST /threads/:id/stored-in/clean` with `{confirm: true, include_yours?: boolean}` deletes the ones NVX Ancile made for that thread:

- Only files named after the thread's own sessions, as plain files inside the engine's projects folder, are touched. A link, or anything that resolves elsewhere, is never followed.
- A session you started in your terminal and continued here is yours: it is left unless you tick it in the same confirmation.
- A folder in Excluded folders is left alone. A session that is answering now makes the call fail with `stored_in.busy`, deleting nothing.
- When the thread's own session goes, its next Claude Code turn starts a new one, given the thread so far.
- Engine folders are not part of NVX Ancile's backups or sync. Settings, Backups says so.

TODO(phase-3): offer the clean-up from Delete and from the Trash purge. Codex and Gemini join with EH1.
