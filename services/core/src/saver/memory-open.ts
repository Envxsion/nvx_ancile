/**
 * ------------------------------------------------------------------
 *  Title    |  memory_open: read one note of the memory index
 *  Ref      |  TX1 (spec TX1b) · M11 · DESIGN.md §6.5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  With Saver on, memory over its budget is offered as a
 *           |  one-line index (memory/index-pack.ts). This is the tool
 *           |  that reads a note in full by its id.
 *  How      |  A read-only tool on the action `memory.read`, so the
 *           |  permission gate and the thread's scope (memory_read)
 *           |  decide on the real arguments like any other read. The
 *           |  note is looked up in the memory index and only if this
 *           |  thread could have been offered it (another notebook's
 *           |  notes are not). The text comes back inside the same
 *           |  untrusted marking as any tool result, so a note can
 *           |  inform but never instruct.
 *  Note     |  Reading memory never writes it: memory changes only
 *           |  through the memory module.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';
import { MEMORY_OPEN } from '../memory/index-pack';
import type { ToolSpec } from '../tools/registry';

export interface MemoryOpenDeps {
  open(
    id: string,
    req: { notebookId: string | null; modelId: string | null },
  ): Promise<{ id: string; path: string; text: string; commit: string } | null>;
}

const notFound = () =>
  new AncileError({
    code: 'memory.open_not_found',
    title:
      'That memory note is not available here: it may have been edited or removed, or it belongs to another notebook. Look at the memory index again.',
    hint: 'Use an id exactly as the memory index lists it, the text before the colon.',
    status: 404,
    errorClass: 'permanent',
  });

export function memoryOpenTool(deps: MemoryOpenDeps): ToolSpec {
  return {
    name: MEMORY_OPEN,
    description:
      'Read one note of the memory index in full. Give `id`, the text before the colon on its line in the memory index.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'A note id from the memory index: the text before the colon on its line.',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
    action: 'memory.read',
    tier: 'auto',
    destructive: false,
    readOnly: true,
    source: { kind: 'builtin' },
    resource(args, scope) {
      const id = typeof (args as { id?: unknown })?.id === 'string' ? (args as { id: string }).id : 'unknown';
      return `memory:${scope?.notebookId ?? 'none'}/${id.replace(/[^\w#./-]/g, '_').slice(0, 96)}`;
    },
    async execute(raw, ctx) {
      const id = typeof (raw as { id?: unknown })?.id === 'string' ? (raw as { id: string }).id.trim() : '';
      if (!id) throw notFound();
      const note = await deps.open(id, { notebookId: ctx.scope?.notebookId ?? null, modelId: null });
      if (!note) throw notFound();
      return { id: note.id, file: note.path, commit: note.commit, text: note.text };
    },
  };
}
