/**
 * ------------------------------------------------------------------
 *  Title    |  Actions declared outside the registry file
 *  Ref      |  packages/contracts/src/actions.ts (at its line limit) · CC5 · AM1
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One list of the actions that live in files of their own,
 *           |  so the registry takes them with one spread and a new one
 *           |  never grows it.
 *  How      |  actions.ts spreads SPLIT_ACTIONS at the end of its list.
 *           |  Add a split-out file's list here.
 * ------------------------------------------------------------------
 */

import { HANDOFF_ACTIONS } from './actions-handoff';
import { MAIL_ACTIONS } from './actions-mail';

export const SPLIT_ACTIONS = [...HANDOFF_ACTIONS, ...MAIL_ACTIONS] as const;
