/**
 * ------------------------------------------------------------------
 *  Title    |  The flow's and the flow node's menus
 *  Ref      |  CX1 §2 (Flow and flow node)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hand the menus what a flow card can do (open it, use
 *           |  it, delete it) and what a node in the flow editor can
 *           |  do (edit it, disable or restore it, copy it, duplicate
 *           |  it, delete it).
 *  How      |  Pure functions of the screen's own handlers. A node's
 *           |  menu selects the node and then runs the editor's own
 *           |  action on the selection, so it does what the keys do
 *           |  (flow.bypass, flow.duplicate and the rest), on the node
 *           |  you pointed at and not on whatever was selected before.
 * ------------------------------------------------------------------
 */

import type { Bindings, MenuTarget } from '../model';

export interface FlowMenuCtx {
  id: string;
  /** Answers use this flow now. */
  active: boolean;
  /** A reusable block, which cannot be the answering flow. */
  block: boolean;
  open: () => void;
  use: () => void;
  remove: () => void;
}

export function flowTarget(c: FlowMenuCtx): MenuTarget {
  const bindings: Bindings = {
    open: c.open,
    ...(!c.active && !c.block && { 'use-flow': c.use }),
    'delete-flow': c.remove,
  };
  return { kind: 'flow', id: c.id, facts: c.active ? ['active'] : [], bindings };
}

export interface FlowNodeMenuCtx {
  id: string;
  /** The node is bypassed. */
  disabled: boolean;
  /** The flow's input node: it stays. */
  input: boolean;
  edit: () => void;
  bypass: () => void;
  copy: () => void;
  duplicate: () => void;
  remove: () => void;
}

export function flowNodeTarget(c: FlowNodeMenuCtx): MenuTarget {
  return {
    kind: 'flowNode',
    id: c.id,
    facts: c.disabled ? ['disabled'] : [],
    bindings: {
      'node-edit': c.edit,
      'node-bypass': c.bypass,
      'node-copy': c.copy,
      'node-duplicate': c.duplicate,
      'node-delete': { run: c.remove, ...(c.input ? { disabled: 'The input node stays.' } : {}) },
    },
  };
}
