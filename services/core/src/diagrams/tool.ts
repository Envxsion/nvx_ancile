/**
 * ------------------------------------------------------------------
 *  Title    |  diagram_emit, the tool a model draws a diagram with
 *  Ref      |  roadmap DI1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let a model give an answer a checked diagram: it writes
 *           |  nodes, links and groups, Core checks them, keeps the
 *           |  diagram, and hands back the one block the answer puts
 *           |  where the diagram belongs. The Cockpit lays it out.
 *  How      |  A built-in tool like python_run: the conductor runs it
 *           |  only after the permission gate allowed the call (action
 *           |  diagram.emit, resource diagram:thread/<id>, routine:
 *           |  it only stores text in Ancile's own database). The
 *           |  checker (contracts/diagram-check.ts) runs here with no
 *           |  model call, so a private notebook never sends a diagram
 *           |  anywhere to have it checked. A diagram that fails is
 *           |  answered with the exact problems so the model can fix
 *           |  it once; a second failure in the same run tells it to
 *           |  stop and describe the thing in words.
 *  Note     |  Node text comes from models, repositories and the web.
 *           |  It is stored as data and drawn as text; nothing here
 *           |  reads it as an instruction.
 * ------------------------------------------------------------------
 */

import {
  checkDiagram,
  DIAGRAM_FENCE,
  DIAGRAM_LIMITS,
  DIAGRAM_LINK_KINDS,
  DIAGRAM_NODE_KINDS,
  problemsText,
} from '@nvx/contracts';
import type { ToolScope, ToolSpec } from '../tools/registry';
import type { DiagramStore } from './store';

export interface DiagramToolDeps {
  store: DiagramStore;
  workspaceId: string;
  /** Does this thread keep its data on this computer (a private notebook)? */
  keepsLocal(scope: { threadId: string | null; notebookId: string | null }): Promise<boolean>;
}

const DESCRIPTION = [
  'Draw a diagram for the person: an architecture, a flow of steps, how parts call each other.',
  'You write only nodes, links and groups. Do not give positions, sizes, colours or Mermaid: NVX Ancile lays the diagram out and checks it.',
  `Every node needs a short unique id, a label of at most ${DIAGRAM_LIMITS.nodeLabel} characters and a kind (${DIAGRAM_NODE_KINDS.join(', ')}). Put long text in detail.`,
  `A link goes from one node id to another and may have a kind (${DIAGRAM_LINK_KINDS.join(', ')}) and a label of at most ${DIAGRAM_LIMITS.linkLabel} characters. Every node should be linked in; links join nodes, never groups.`,
  `Up to ${DIAGRAM_LIMITS.nodes} nodes, ${DIAGRAM_LIMITS.links} links and ${DIAGRAM_LIMITS.groups} groups, groups nested up to ${DIAGRAM_LIMITS.groupDepth} deep.`,
  'To say where a claim comes from, give a node or link evidence (a relative file and a line) and the commit it was read at on the diagram. Only claim what you read in the code.',
  `If the call succeeds, put the block it returns, a fence called ${DIAGRAM_FENCE} holding the id, in your answer where the diagram belongs. If it fails it lists exactly what to fix: send the whole diagram again once.`,
].join(' ');

const text = (max: number, description?: string) => ({
  type: 'string',
  maxLength: max,
  ...(description && { description }),
});

const evidence = {
  type: 'object',
  description: 'A file and line the claim comes from.',
  properties: {
    file: text(DIAGRAM_LIMITS.file, 'A relative path with forward slashes.'),
    line: { type: 'integer', minimum: 1 },
    end_line: { type: 'integer', minimum: 1 },
    commit: text(40, 'Only if it differs from the diagram commit.'),
  },
  required: ['file', 'line'],
  additionalProperties: false,
};

export const DIAGRAM_EMIT_SCHEMA = {
  type: 'object',
  properties: {
    title: text(DIAGRAM_LIMITS.title, 'What the diagram shows, in a few words.'),
    commit: text(40, 'The commit the evidence was read at (7 to 40 hexadecimal characters).'),
    direction: { type: 'string', enum: ['right', 'down'] },
    nodes: {
      type: 'array',
      maxItems: DIAGRAM_LIMITS.nodes,
      items: {
        type: 'object',
        properties: {
          id: text(60, 'Letters, digits and _ . : - only.'),
          label: text(DIAGRAM_LIMITS.nodeLabel),
          kind: { type: 'string', enum: [...DIAGRAM_NODE_KINDS] },
          group: text(60, 'The id of the group it sits in.'),
          detail: text(DIAGRAM_LIMITS.detail),
          evidence,
        },
        required: ['id', 'label'],
        additionalProperties: false,
      },
    },
    links: {
      type: 'array',
      maxItems: DIAGRAM_LIMITS.links,
      items: {
        type: 'object',
        properties: {
          from: text(60),
          to: text(60),
          kind: { type: 'string', enum: [...DIAGRAM_LINK_KINDS] },
          label: text(DIAGRAM_LIMITS.linkLabel),
          evidence,
        },
        required: ['from', 'to'],
        additionalProperties: false,
      },
    },
    groups: {
      type: 'array',
      maxItems: DIAGRAM_LIMITS.groups,
      items: {
        type: 'object',
        properties: {
          id: text(60),
          label: text(DIAGRAM_LIMITS.groupLabel),
          parent: text(60, 'The id of the group it sits in.'),
        },
        required: ['id', 'label'],
        additionalProperties: false,
      },
    },
  },
  required: ['title', 'nodes'],
  additionalProperties: false,
};

/** Runs that already had one diagram refused, so the second refusal can say stop. Bounded. */
const MAX_TRACKED = 200;

export function diagramTool(deps: DiagramToolDeps): ToolSpec {
  const refused = new Map<string, number>();
  const note = (key: string): number => {
    const n = (refused.get(key) ?? 0) + 1;
    refused.delete(key);
    refused.set(key, n);
    if (refused.size > MAX_TRACKED) refused.delete(refused.keys().next().value as string);
    return n;
  };

  return {
    name: 'diagram_emit',
    description: DESCRIPTION,
    inputSchema: DIAGRAM_EMIT_SCHEMA,
    action: 'diagram.emit',
    tier: 'auto',
    destructive: false,
    // Stores text in Ancile's own database. Run again after a crash it leaves one more copy that nothing refers to.
    idempotent: true,
    source: { kind: 'builtin' },
    resource: (_args: unknown, scope?: ToolScope) => `diagram:thread/${scope?.threadId ?? 'none'}`,
    async execute(raw, ctx) {
      const key = `${ctx.scope?.threadId ?? 'none'}|${ctx.runId ?? ctx.callId ?? 'run'}`;
      const checked = checkDiagram(raw);
      if (!checked.ok) {
        const tries = note(key);
        return {
          ok: false,
          problems: checked.problems,
          more: checked.more,
          what_to_do:
            tries >= 2
              ? `This is the second diagram that did not pass. Do not call diagram_emit again in this answer: describe the structure in words, or as a short list.\n${problemsText(checked)}`
              : `The diagram was not drawn. Fix these and send the whole diagram again once:\n${problemsText(checked)}`,
        };
      }
      refused.delete(key);
      const scope = {
        threadId: ctx.scope?.threadId ?? null,
        notebookId: ctx.scope?.notebookId ?? null,
      };
      const diagram = await deps.store.create({
        workspaceId: deps.workspaceId,
        threadId: scope.threadId,
        notebookId: scope.notebookId,
        runId: ctx.runId ?? null,
        source: 'model',
        private: await deps.keepsLocal(scope).catch(() => true),
        spec: checked.spec,
      });
      return {
        ok: true,
        diagram_id: diagram.id,
        nodes: checked.spec.nodes.length,
        links: checked.spec.links.length,
        groups: checked.spec.groups.length,
        block: `\`\`\`${DIAGRAM_FENCE}\n${diagram.id}\n\`\`\``,
        what_to_do: `Drawn and checked. Put this block on its own lines in your answer where the diagram belongs, and do not describe the same diagram again as Mermaid or a list:\n\`\`\`${DIAGRAM_FENCE}\n${diagram.id}\n\`\`\``,
      };
    },
  };
}
