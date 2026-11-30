/**
 * ------------------------------------------------------------------
 *  Title    |  An automation's append to a note in its own notebook
 *  Ref      |  QF15e · spec QF15e (product decision 3)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Nobody is watching an automation, so base.escalate-
 *           |  automations makes everything it does critical. One
 *           |  thing is exempt: adding a line to a note in the
 *           |  notebook the automation belongs to.
 *  How      |  The exemption is narrow on purpose. It holds only for
 *           |  an automation principal using the append tool, with
 *           |  the notebook it writes to equal to its own, and with
 *           |  arguments that can only append (a notebook, a title,
 *           |  a line of text). An append is reversible from the
 *           |  note's history (a revision is kept), and the gate
 *           |  records the decision like any other. Every floor and
 *           |  every deny still comes first.
 *  Note     |  Any other automation action, a note in another
 *           |  notebook, and a change that is not an append still
 *           |  ask.
 * ------------------------------------------------------------------
 */

export const OWN_NOTE_RULE = 'automation.append_own_note';
export const APPEND_TOOL = 'automation.append_note';

const APPEND_ARGS = new Set(['notebook_id', 'title', 'text']);

export interface OwnNoteCall {
  principal: string;
  action: string;
  resource: string;
  tool?: string;
  automation?: boolean;
  scope: { notebookId?: string | null };
  args?: unknown;
  /** The notebook the automation belongs to (its trigger's notebook), as its caller knows it. */
  ownNotebookId?: string | null;
}

/** The decision for it: allowed by policy, recorded like any other (the gate records it). */
export const ownNoteAllowed = (resource: string) =>
  ({
    outcome: 'allow',
    via: 'auto',
    tier: 'gated',
    resource,
    rule: OWN_NOTE_RULE,
    rung: 'policy',
  }) as const;

/** Is this call an automation adding a line to a note in its own notebook, and nothing more? */
export function isOwnNoteAppend(c: OwnNoteCall): boolean {
  const own = c.ownNotebookId;
  if (!own || c.automation !== true || !c.principal.startsWith('automation:')) return false;
  if (c.action !== 'note.write' || c.tool !== APPEND_TOOL) return false;
  if (c.resource !== `notebook:${own}` || c.scope.notebookId !== own) return false;
  const a = c.args;
  if (!a || typeof a !== 'object' || Array.isArray(a)) return false;
  const keys = Object.keys(a);
  if (!keys.every((k) => APPEND_ARGS.has(k))) return false;
  const o = a as Record<string, unknown>;
  return o.notebook_id === own && typeof o.title === 'string' && typeof o.text === 'string';
}
