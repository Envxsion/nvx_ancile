/**
 * ------------------------------------------------------------------
 *  Title    |  Diagram: one small typed format
 *  Ref      |  roadmap DI1
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The one shape every diagram in NVX Ancile has, whoever
 *           |  wrote it: a model in an answer, a note, a flow or a
 *           |  run's fallback chain drawn from Ancile's own data. The
 *           |  model writes only nodes, links and groups; the Cockpit
 *           |  lays them out, so a weak local model never has to write
 *           |  coordinates.
 *  How      |  A spec is nodes (id, label, a kind, optional evidence
 *           |  as file and line at a commit), links (from, to, a kind,
 *           |  a label) and groups (which nest). Kind is a closed list:
 *           |  the viewer draws it as a glyph and a line weight, never
 *           |  a hue. The string limits here are loose on purpose (they
 *           |  only stop a runaway); the real limits, and every other
 *           |  rule, are in diagram-check.ts, so a failing diagram is
 *           |  answered with exact, readable problems. A stored diagram
 *           |  adds its id, where it was made and the nudges (the
 *           |  offsets a person dragged nodes by).
 *  Note     |  Text in a spec comes from models, repositories and the
 *           |  web. It is data: drawn as text, escaped on export, and
 *           |  never run or read as an instruction.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** The limits the checker holds a spec to (the zod shapes below only stop a runaway). */
export const DIAGRAM_LIMITS = {
  nodes: 300,
  links: 900,
  groups: 60,
  /** How deep groups may nest. */
  groupDepth: 4,
  title: 120,
  nodeLabel: 48,
  linkLabel: 32,
  groupLabel: 48,
  detail: 400,
  file: 260,
  /** Entries in one diagram's nudges. */
  nudges: 400,
} as const;

/** What a node is. Drawn as a glyph and a line weight (apps/cockpit/src/diagrams/kinds.ts), not a colour. */
export const DIAGRAM_NODE_KINDS = [
  'service',
  'component',
  'store',
  'queue',
  'external',
  'actor',
  'step',
  'decision',
  'note',
] as const;
export const DiagramNodeKind = z.enum(DIAGRAM_NODE_KINDS);
export type DiagramNodeKind = z.infer<typeof DiagramNodeKind>;

/** What a link means. `fallback` and `depends` are drawn lighter than the rest. */
export const DIAGRAM_LINK_KINDS = ['flow', 'calls', 'reads', 'writes', 'depends', 'fallback'] as const;
export const DiagramLinkKind = z.enum(DIAGRAM_LINK_KINDS);
export type DiagramLinkKind = z.infer<typeof DiagramLinkKind>;

/** An id inside one diagram: letters, digits and `_ . : -`, starting with a letter or digit. */
export const DiagramId = z.string().min(1).max(60);

/** Where a claim comes from: a file and line, at a commit. A relative path, never an absolute one. */
export const DiagramEvidence = z.object({
  file: z.string().min(1).max(600),
  line: z.number().int().min(1).max(100_000_000),
  /** The last line of the range, when it is one. */
  end_line: z.number().int().min(1).max(100_000_000).optional(),
  /** A commit (7 to 40 hex characters). Absent: the spec's own commit. */
  commit: z.string().max(80).optional(),
});
export type DiagramEvidence = z.infer<typeof DiagramEvidence>;

const text = (max: number) => z.string().max(max);

export const DiagramNode = z.object({
  id: DiagramId,
  label: text(600),
  kind: DiagramNodeKind.default('component'),
  /** The id of the group it sits in. */
  group: DiagramId.optional(),
  /** A line or two shown on demand (the detail card), never on the diagram. */
  detail: text(4000).optional(),
  evidence: DiagramEvidence.optional(),
});
export type DiagramNode = z.infer<typeof DiagramNode>;

export const DiagramLink = z.object({
  from: DiagramId,
  to: DiagramId,
  kind: DiagramLinkKind.default('flow'),
  label: text(600).optional(),
  evidence: DiagramEvidence.optional(),
});
export type DiagramLink = z.infer<typeof DiagramLink>;

export const DiagramGroup = z.object({
  id: DiagramId,
  label: text(600),
  /** The id of the group it sits in. */
  parent: DiagramId.optional(),
});
export type DiagramGroup = z.infer<typeof DiagramGroup>;

/** What a model sends, and what a stored diagram holds. */
export const DiagramSpec = z.object({
  title: text(600),
  /** The commit the evidence is pinned to (7 to 40 hex characters). */
  commit: z.string().max(80).optional(),
  /** Which way it reads. Absent: left to right. */
  direction: z.enum(['right', 'down']).optional(),
  nodes: z.array(DiagramNode).max(2_000),
  links: z.array(DiagramLink).max(5_000).default([]),
  groups: z.array(DiagramGroup).max(500).default([]),
});
export type DiagramSpec = z.infer<typeof DiagramSpec>;

/** How far a person moved a node from where the layout put it, in diagram pixels. */
export const DiagramNudge = z.object({
  dx: z.number().min(-20_000).max(20_000),
  dy: z.number().min(-20_000).max(20_000),
});
export type DiagramNudge = z.infer<typeof DiagramNudge>;
export const DiagramNudges = z
  .record(DiagramId, DiagramNudge)
  .refine((o) => Object.keys(o).length <= DIAGRAM_LIMITS.nudges, {
    message: `At most ${DIAGRAM_LIMITS.nudges} nudges`,
  });
export type DiagramNudges = z.infer<typeof DiagramNudges>;

export const DiagramSource = z.enum(['model', 'ancile']);
export type DiagramSource = z.infer<typeof DiagramSource>;

/** A diagram Core checked and kept, which an answer's block refers to by id. */
export const Diagram = z.object({
  id: z.string().regex(/^dg_[a-z0-9]{16}$/),
  thread_id: z.string().nullable(),
  notebook_id: z.string().nullable(),
  run_id: z.string().nullable(),
  /** `model`: written by a model through diagram_emit. `ancile`: drawn from Ancile's own data. */
  source: DiagramSource,
  /** Made in a notebook that keeps its data on this computer: no cloud model may write or check it. */
  private: z.boolean(),
  spec: DiagramSpec,
  nudges: DiagramNudges,
  created_at: z.string(),
});
export type Diagram = z.infer<typeof Diagram>;

export const DiagramNudgesRequest = z.object({ nudges: DiagramNudges });
export type DiagramNudgesRequest = z.infer<typeof DiagramNudgesRequest>;

/** The language of the fenced block an answer or a note uses to refer to a stored diagram. */
export const DIAGRAM_FENCE = 'ancile-diagram';

/** The id inside such a block: `dg_` and sixteen lower-case letters or digits. */
export const DIAGRAM_ID = /^dg_[a-z0-9]{16}$/;

/** The id of the diagram a fenced block refers to, or null while it is still being written. */
export function diagramIdOf(body: string): string | null {
  const t = body.trim();
  return DIAGRAM_ID.test(t) ? t : null;
}

/** What diagram_emit takes: the spec itself. */
export const DiagramEmitArgs = DiagramSpec;
export type DiagramEmitArgs = z.infer<typeof DiagramEmitArgs>;
