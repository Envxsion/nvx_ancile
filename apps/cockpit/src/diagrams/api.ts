/**
 * ------------------------------------------------------------------
 *  Title    |  Diagrams: Core's side
 *  Ref      |  roadmap DI1 · docs/api.md (Diagrams)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Read the diagram an answer's block refers to, and keep
 *           |  the nudges a person makes.
 *  How      |  GET /diagrams/:id and PUT /diagrams/:id/nudges, parsed
 *           |  against the contract. Nudges for a diagram that Ancile
 *           |  drew from its own data (a flow, a run) are not on
 *           |  Core: they are kept on this computer (nudges.ts).
 * ------------------------------------------------------------------
 */

import { Diagram, type DiagramNudges } from '@nvx/contracts';
import { api } from '../lib/api';

export const diagramKeys = {
  one: (id: string) => ['diagram', id] as const,
};

export const getDiagram = (id: string): Promise<Diagram> => api.get<Diagram>(`/diagrams/${id}`, Diagram);

export const saveNudges = (id: string, nudges: DiagramNudges): Promise<Diagram> =>
  api.put<Diagram>(`/diagrams/${id}/nudges`, { nudges }, Diagram);
