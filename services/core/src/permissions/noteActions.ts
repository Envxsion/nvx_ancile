/**
 * ------------------------------------------------------------------
 *  Title    |  What an outside app may do with notes
 *  Ref      |  NK1a · permissions/cedar.ts (EXTERNAL_READ_ACTIONS) ·
 *           |  config/policies/base.cedar (base.external-read-only)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Outside apps (an MCP client of Ancile's /mcp) only
 *           |  read, whatever they were granted. Three note actions
 *           |  are let through that floor, because Ancile's MCP
 *           |  server serves them: searching notes, reading a note,
 *           |  and leaving a suggestion. A suggestion never changes a
 *           |  note: it waits beside it until the person accepts it.
 *  How      |  One list, here, that cedar.ts spreads into its own and
 *           |  that base.cedar repeats. A grant still has to allow
 *           |  each call, on the real note.
 *  Note     |  Editing, appending, moving, deleting and commenting
 *           |  stay forbidden to outside apps.
 * ------------------------------------------------------------------
 */

export const EXTERNAL_NOTE_ACTIONS = ['note.search', 'note.read', 'note.propose'] as const;

/**
 * The note writes Hands-off and Auto ease, as they ease writing a file in the workspace: making a note, changing
 * or adding to one, commenting, and suggesting. Moving a note and deleting one still ask. Only a person's agent
 * (never an outside app), only the ordinary tier, and the verbs themselves keep the agent to the notebook it
 * works in (notes/tools.ts).
 */
export const EASED_NOTE_WRITES = [
  'note.create',
  'note.edit',
  'note.append',
  'note.comment',
  'note.propose',
] as const;

export function easedNoteWrite(req: {
  action: string;
  toolTier: string;
  destructive?: boolean;
  principal: string;
}): boolean {
  return (
    (EASED_NOTE_WRITES as readonly string[]).includes(req.action) &&
    req.toolTier === 'gated' &&
    req.destructive !== true &&
    !/^(external|mcp):/.test(req.principal)
  );
}
