/**
 * ------------------------------------------------------------------
 *  Title    |  A2UI: Core's side, as the Cockpit asks it
 *  Ref      |  roadmap XP7 · docs/api.md (Surfaces)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Read a surface as A2UI messages (to copy it), put a file
 *           |  of A2UI messages into a thread, and send a button's
 *           |  action from a surface that came from outside back to
 *           |  its source.
 *  How      |  GET /surfaces/:id/a2ui?catalog=basic, POST
 *           |  /surfaces/a2ui/open and POST /surfaces/:id/a2ui/action.
 *           |  Nothing here runs anything in NVX Ancile: an action is
 *           |  decided at the permission gate on Core and goes to the
 *           |  source as a tool call, or says why it cannot.
 * ------------------------------------------------------------------
 */

import type { A2uiMessage, Surface } from '@nvx/contracts';
import { api } from '../../lib/api';

export const getA2uiMessages = (id: string, catalog: 'basic' | 'ours' = 'basic') =>
  api.get<{ messages: A2uiMessage[] }>(`/surfaces/${id}/a2ui?catalog=${catalog}`);

export interface OpenedA2ui {
  /** The messages the thread now holds, one per surface drawn. */
  surfaces: Surface[];
  /** Messages the file held that are not A2UI 1.0, counted and left out. */
  ignored: number;
}

/** Put the text of an A2UI file into a thread: Core reads it, checks it and adds the surface to the thread. */
export const openA2uiFile = (threadId: string, name: string, text: string) =>
  api.post<OpenedA2ui>('/surfaces/a2ui/open', { thread_id: threadId, name, text });

export interface ActionOutcome {
  outcome: 'sent' | 'ask' | 'deny' | 'nowhere';
  /** One plain sentence for the person: what happened, or what to do. */
  line: string;
}

/** A button on a surface from outside: its action event, to the source it came from. */
export const sendA2uiAction = (
  id: string,
  action: { component_id: string; name: string; context: Record<string, unknown> },
) => api.post<ActionOutcome>(`/surfaces/${id}/a2ui/action`, action);
