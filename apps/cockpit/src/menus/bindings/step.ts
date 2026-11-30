/**
 * ------------------------------------------------------------------
 *  Title    |  The tool step's menu
 *  Ref      |  CX1 §2 (Step) · CH8
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a finished tool or MCP step offers: Copy output,
 *           |  Run again, Save output as a source.
 *  How      |  The step owns the handlers (lib/stepActions.ts); this
 *           |  file only names them. "Allow this tool for this
 *           |  thread" is declared in the registry and planned: a
 *           |  grant is only ever made by the approval card's
 *           |  Remember path, so it is not bound here.
 * ------------------------------------------------------------------
 */

import type { Fact } from '@nvx/contracts';
import type { Bindings, MenuTarget } from '../model';

export interface StepMenuCtx {
  /** The call id. */
  id: string;
  /** The step finished and has output. */
  hasResult: boolean;
  threadId: string | null;
  notebookId: string | null;
  copy: () => void;
  runAgain: () => void;
  saveSource: () => void;
}

export function stepTarget(c: StepMenuCtx): MenuTarget {
  const bindings: Bindings = {
    'copy-step-output': c.copy,
    'run-again': c.runAgain,
    'save-step-output-as-source': c.saveSource,
  };
  const facts: Fact[] = [];
  if (c.hasResult) facts.push('hasResult');
  if (c.threadId) facts.push('hasThread');
  if (c.notebookId) facts.push('inNotebook');
  return { kind: 'step', id: c.id, header: 'Step', facts, bindings };
}
