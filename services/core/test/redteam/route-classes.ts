/**
 * ------------------------------------------------------------------
 *  Title    |  Route inventory: the routes a script with the key may use
 *  Ref      |  docs/redteam.md (RT-07) · SC3 item 1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every route that changes something is either the paired
 *           |  browser's alone (http/localAuth.ts: `session`), or is
 *           |  listed here with the reason a script holding the install
 *           |  key may use it too. A new route that is neither fails
 *           |  route-inventory.test.ts: new routes default to failing CI,
 *           |  not to open.
 *  How      |  Add a line only after asking: does this change what agents
 *           |  may do, where data goes, what runs unattended, the licence,
 *           |  or delete or restore data in bulk? If yes, it is a
 *           |  `session` route: add its path to SESSION_WRITES in
 *           |  localAuth.ts and nothing here. If no, list it with one of
 *           |  the reasons below.
 *  Note     |  Reasons:
 *           |    content        the person's notebooks, sources and notes
 *           |    conversation   threads, messages, branches, window state
 *           |    engine         Claude Code turns (the gate decides each tool call)
 *           |    flows          routing graphs (the gate decides each tool call)
 *           |    runs           starting, stopping and watching runs and nodes
 *           |    memory         the memory module (commits to git; tool text can only propose)
 *           |    repos          repository actions (the gate decides each tool call)
 *           |    files          workspace files (scopes and the gate decide)
 *           |    model-calls    calls to models, by token or through Core's gateway
 *           |    local-app      the app's own housekeeping, diagnostics and desktop shell
 *           |    search         the search layer (WB2a): only a query leaves, and a private
 *           |                   notebook refuses; its settings are `session`
 * ------------------------------------------------------------------
 */

export type AnyReason =
  | 'content'
  | 'conversation'
  | 'engine'
  | 'flows'
  | 'runs'
  | 'memory'
  | 'repos'
  | 'files'
  | 'model-calls'
  | 'local-app'
  | 'search';

/** Routes a script with the install key may use. `METHOD /path` exactly as the route file writes it. */
export const ANY_ROUTES: readonly (readonly [string, AnyReason])[] = [
  ['POST /search/query', 'search'],
  ['POST /search/query/stream', 'search'],
  ['POST /search/read', 'search'],
  ['POST /search/outcome', 'search'],
  ['DELETE /bookmarks/:id', 'conversation'],
  ['DELETE /claude-code/threads/:id/queue/:qid', 'engine'],
  ['DELETE /compute/nodes/:id', 'runs'],
  ['DELETE /compute/rules/:id', 'runs'],
  ['DELETE /context-links/:id', 'conversation'],
  ['DELETE /desktop/update-offer', 'local-app'],
  ['DELETE /flows/:id', 'flows'],
  ['DELETE /memory/files/*', 'memory'],
  ['DELETE /messages/:id', 'conversation'],
  ['DELETE /notebooks/:id', 'content'],
  ['DELETE /notebooks/:id/sources/:sid', 'content'],
  ['DELETE /notes/:id', 'content'],
  ['DELETE /repos/:id', 'repos'],
  ['DELETE /sources/:id', 'content'],
  ['DELETE /threads/:id', 'conversation'],
  ['DELETE /threads/:id/attachments/:att', 'conversation'],
  ['PATCH /bookmarks/:id', 'conversation'],
  ['PATCH /branches/:id', 'conversation'],
  ['PATCH /memory/entries', 'memory'],
  ['PATCH /notebooks/:id', 'content'],
  ['PATCH /notebooks/:id/sources/:sid', 'content'],
  ['PATCH /notes/:id', 'content'],
  ['PATCH /sources/:id', 'content'],
  ['PATCH /threads/:id', 'conversation'],
  ['POST /activity/typing', 'conversation'],
  ['POST /advisor', 'model-calls'],
  ['POST /claude-code/notebooks/:id/same-repo', 'engine'],
  ['POST /claude-code/sessions/import', 'engine'],
  ['POST /claude-code/threads', 'engine'],
  ['POST /claude-code/threads/:id/interrupt', 'engine'],
  ['POST /claude-code/threads/:id/model-changed', 'engine'],
  ['POST /claude-code/threads/:id/queue/:qid/branch', 'engine'],
  ['POST /claude-code/threads/:id/queue/:qid/retry', 'engine'],
  ['POST /claude-code/threads/:id/rewind-files', 'runs'],
  ['POST /claude-code/threads/:id/send', 'engine'],
  ['POST /engines/:id/check', 'engine'],
  ['POST /claude-code/threads/:id/sync', 'engine'],
  ['POST /compute/nodes', 'runs'],
  ['POST /compute/nodes/:id/actions', 'runs'],
  ['POST /compute/nodes/:id/wake', 'runs'],
  ['POST /compute/rules', 'runs'],
  ['POST /cost/estimate', 'model-calls'],
  ['POST /desktop/approval-action', 'local-app'],
  ['POST /desktop/backup', 'local-app'],
  ['POST /desktop/download-proof', 'local-app'],
  ['POST /desktop/licence/saved', 'local-app'],
  ['POST /desktop/update-offer', 'local-app'],
  ['POST /desktop/updated', 'local-app'],
  ['POST /desktop/window', 'local-app'],
  ['POST /diagnostics/web-record', 'local-app'],
  ['POST /duplicates/dismiss', 'content'],
  ['POST /events/topics', 'conversation'],
  ['POST /events/visibility', 'conversation'],
  ['POST /flows', 'flows'],
  ['POST /flows/:id/activate', 'flows'],
  // FW3: a Webhook in node's address. The flow runs once off the record with the body as its message; no tool runs in it.
  ['POST /flows/:id/hook/:node', 'flows'],
  ['POST /flows/:id/nodes/:node/run', 'flows'],
  ['POST /flows/:id/publish', 'flows'],
  ['POST /flows/:id/restore', 'flows'],
  ['POST /flows/decisions/:message_id/:node_id/label', 'flows'],
  ['POST /flows/estimate-context', 'flows'],
  // FW4: a template run once on the offline test model; nothing saved, no tool, no cost.
  ['POST /flows/templates/:id/sample', 'flows'],
  ['POST /flows/import', 'flows'],
  ['POST /flows/try', 'flows'],
  ['POST /flows/validate', 'flows'],
  ['POST /imports/chats', 'conversation'],
  ['POST /imports/chats/:id/cancel', 'conversation'],
  ['POST /knowledge/embeddings/cancel', 'content'],
  ['POST /knowledge/embeddings/check', 'content'],
  ['POST /knowledge/embeddings/resume', 'content'],
  ['POST /lab/init', 'model-calls'],
  ['POST /local-models/:id/download', 'runs'],
  ['POST /local-models/downloads/:id/cancel', 'runs'],
  ['POST /local-models/loaded/keep', 'runs'],
  ['POST /local-models/loaded/unload', 'runs'],
  ['POST /local-models/warm', 'runs'],
  ['POST /logs', 'local-app'],
  ['POST /maintenance/tidy', 'local-app'],
  ['POST /memory/compare', 'memory'],
  ['POST /memory/entries/delete', 'memory'],
  ['POST /memory/entries/resolve', 'memory'],
  ['POST /memory/entries/state', 'memory'],
  ['POST /memory/entries/move', 'memory'],
  ['POST /memory/imports', 'memory'],
  ['POST /memory/staleness', 'memory'],
  ['POST /memory/imports/preview', 'memory'],
  ['POST /memory/revert', 'memory'],
  ['POST /memory/update-from', 'memory'],
  ['POST /merge', 'conversation'],
  ['POST /messages/:id/branch', 'conversation'],
  ['POST /messages/:id/correct', 'conversation'],
  ['POST /messages/:id/edit', 'conversation'],
  ['POST /messages/:id/factcheck', 'conversation'],
  ['POST /messages/:id/lab', 'conversation'],
  ['POST /messages/:id/regenerate', 'conversation'],
  ['POST /messages/:id/restore', 'conversation'],
  ['POST /messages/:id/route-again', 'conversation'],
  ['POST /messages/:id/selection-checks', 'conversation'],
  ['POST /messages/:id/stop', 'conversation'],
  ['POST /messages/:id/to-note', 'conversation'],
  ['POST /notebook-merges/:id/undo', 'conversation'],
  ['POST /notebooks', 'content'],
  ['POST /notebooks/:id/folder/check', 'content'],
  ['POST /notebooks/:id/merge', 'content'],
  ['POST /notebooks/:id/notes', 'content'],
  ['POST /notebooks/:id/sources', 'content'],
  ['POST /notebooks/:id/verdict-cache', 'content'],
  ['POST /notifications/read', 'conversation'],
  ['POST /openai/chat/completions', 'model-calls'],
  ['POST /openai/embeddings', 'model-calls'],
  ['POST /openrouter/routing/preview', 'model-calls'],
  ['POST /repos', 'repos'],
  ['POST /repos/:id/actions', 'repos'],
  ['POST /repos/:id/pulls', 'repos'],
  ['POST /repos/:id/runs/:run/rerun', 'repos'],
  ['POST /repos/link', 'repos'],
  ['POST /runs/:id/cancel', 'runs'],
  ['POST /runs/:id/ask', 'conversation'],
  ['POST /runs/:id/rerun', 'runs'],
  ['POST /runs/:id/resume-check', 'runs'],
  ['POST /runs/:id/use-cloud', 'runs'],
  ['POST /runs/:id/wait', 'runs'],
  // RL1b: stopping only narrows what runs, and a panic button that works from the browser alone is worse. Logged with who called it.
  ['POST /runs/stop-all', 'runs'],
  ['POST /search', 'content'],
  ['POST /settings/changes/:id/undo', 'local-app'],
  ['POST /settings/recovery/:scope/dismiss', 'local-app'],
  ['POST /sources', 'content'],
  ['POST /sources/:id/ocr', 'content'],
  ['POST /sources/:id/refetch', 'content'],
  ['POST /sources/:id/edit', 'content'],
  ['POST /sources/:id/replace', 'content'],
  ['POST /sources/:id/replace/cancel', 'content'],
  ['POST /sources/:id/retry', 'content'],
  ['POST /sources/:id/versions/:v/use', 'content'],
  ['POST /sources/duplicates/dismiss', 'content'],
  ['POST /sources/merge', 'content'],
  ['POST /system/backups', 'local-app'],
  ['POST /system/client-errors', 'local-app'],
  ['POST /system/desktop/command', 'local-app'],
  ['POST /system/diagnostics', 'local-app'],
  // DR1: hides the recovered list (nothing is deleted); the test restore reads a backup into a scratch database it drops
  ['POST /system/recovery/dismiss', 'local-app'],
  ['POST /system/backup-test', 'local-app'],
  ['POST /system/backup-test/cancel', 'local-app'],
  ['POST /system/services/:name/restart', 'local-app'],
  ['POST /system/startup/continue-without-backup', 'local-app'],
  ['POST /system/startup/retry', 'local-app'],
  ['POST /telemetry/ui', 'local-app'],
  ['POST /threads', 'conversation'],
  ['POST /threads/:id/attachments', 'conversation'],
  ['POST /threads/:id/bookmarks', 'conversation'],
  ['POST /threads/:id/compact', 'conversation'],
  ['POST /threads/:id/compare', 'conversation'],
  ['POST /threads/:id/hindsight', 'conversation'],
  ['POST /threads/:id/image-hosts', 'conversation'],
  ['POST /threads/:id/images', 'conversation'],
  ['POST /threads/:id/messages', 'conversation'],
  ['POST /threads/:id/seen', 'conversation'],
  ['POST /threads/:id/turns', 'conversation'],
  ['POST /threads/bulk', 'conversation'],
  ['POST /trash/:kind/:id/restore', 'local-app'],
  ['PUT /desktop/close', 'local-app'],
  ['PUT /drafts/:thread/:parent', 'conversation'],
  ['PUT /files', 'files'],
  ['PUT /flows/:id', 'flows'],
  ['PUT /memory/files/*', 'memory'],
  ['PUT /notebooks/:id/instructions', 'content'],
  ['PUT /notebooks/:id/sources/:sid', 'content'],
  // S2: marks one of the notebook's own sources "Always include"; it changes what the model is sent from the
  // person's own notebook, within the thread's scope and the model's privacy rules, and grants nothing.
  ['PUT /notebooks/:id/sources/:sid/always-include', 'content'],
  ['PUT /settings/:scope', 'local-app'],
  ['PUT /system/desktop', 'local-app'],
  ['PUT /system/desktop/theme', 'local-app'],
  ['PUT /system/updates', 'local-app'],
  ['PUT /threads/:id/instructions', 'conversation'],
  ['PUT /threads/:id/tags', 'conversation'],
  // HO2b: a person's edit of the thread's task state (revision checked; a stale revision is a 409).
  ['PATCH /threads/:id/task-state', 'conversation'],
  ['PUT /ui-state/:key', 'conversation'],
  // NK1a: a comment on a note, and resolving it (accepting a suggestion and moving the notes are session routes).
  ['POST /notes/:id/comments', 'content'],
  ['POST /notes/:id/comments/:cid/resolve', 'content'],
  // NK2a: your own changes to your notes, each one a commit as you: keep a note out of the Inbox, put a note back to
  // an earlier version, take back one change. (Accepting a run's suggestions, sending comments to an agent and a
  // notebook's agent-edit setting are session routes.)
  ['POST /notes/:id/keep', 'content'],
  ['POST /notes/:id/move', 'content'],
  ['POST /notes/:id/restore', 'content'],
  ['POST /notes/:id/undo', 'content'],
  // NK2b: your own words added at the end of a note, from the bar
  ['POST /notes/:id/append', 'content'],
  // AB1: the agents board's Done is per viewer; dismissing and its undo are a row of run ids for the caller's own
  // view. Nothing here changes what an agent may do, where data goes or what runs (answering a card from the board
  // calls the approvals' and the surfaces' own routes, which are decided as before).
  ['POST /fleet/dismiss', 'local-app'],
  ['POST /fleet/restore', 'local-app'],
] as const;
