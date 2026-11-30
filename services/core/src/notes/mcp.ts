/**
 * ------------------------------------------------------------------
 *  Title    |  Notes on Ancile's MCP server
 *  Ref      |  NK1a · mcp/server.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let another app (an editor, a desktop assistant) search
 *           |  your notes, read one as a briefing, and suggest a
 *           |  change, with the grants you gave it and nothing more.
 *  How      |  Three tools: ancile.note_search (note.search),
 *           |  ancile.note_read (note.read) and ancile.note_suggest
 *           |  (note.propose). Each asks the same permission gate as
 *           |  the assistant's own tools, on the real arguments, and
 *           |  an outside app works in no notebook, so it sees only
 *           |  notebooks that are not private. A suggestion is stored
 *           |  beside the note and never changes it; it is the only
 *           |  thing an outside app can leave in a note.
 *  Note     |  Notes an agent or another program wrote come back
 *           |  inside the untrusted wrapper, as they do for the
 *           |  assistant. The permission floor for outside apps lists
 *           |  these three actions (permissions/noteActions.ts).
 * ------------------------------------------------------------------
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { NoteConversation } from './conversation';
import type { NotesReads } from './reads';
import { briefingForModel } from './tools';

export interface NotesMcpDeps {
  reads: NotesReads;
  conv: NoteConversation;
}

type ToolText = { content: { type: 'text'; text: string }[]; isError?: boolean };
const text = (t: string, isError = false): ToolText => ({
  content: [{ type: 'text', text: t }],
  ...(isError && { isError }),
});

/** An outside app is in no notebook: it sees the notebooks that are not private, and nothing else. */
const OUTSIDE = { notebookId: null };

export function registerNoteTools(
  server: McpServer,
  notes: NotesMcpDeps,
  ctx: {
    clientName: string;
    workspaceId: string;
    /** Ask the permission gate for this tool on this resource; null when allowed, else the words to give back. */
    allowed: (tool: string, resource: string) => Promise<string | null>;
  },
): void {
  server.registerTool(
    'ancile.note_search',
    {
      title: 'Search your notes',
      description:
        'Search the notes in NVX Ancile by their words. Returns the best matches with a snippet and an id to read with ancile.note_read. Notes in a private notebook are never searched.',
      inputSchema: {
        query: z.string().min(1).max(500).describe('What to look for'),
        limit: z.number().int().min(1).max(30).optional().describe('How many matches (default 10)'),
      },
    },
    async ({ query, limit }) => {
      const denied = await ctx.allowed('ancile.note_search', `workspace:${ctx.workspaceId}`);
      if (denied) return text(denied, true);
      const hits = await notes.reads.search(query, OUTSIDE, limit ? { limit } : {});
      return text(
        hits.length
          ? hits.map((h, i) => `[${i + 1}] ${h.title} (${h.note_id})\n${h.snippet}`).join('\n\n')
          : 'No note matches that.',
      );
    },
  );

  server.registerTool(
    'ancile.note_read',
    {
      title: 'Read a note',
      description:
        'Read one note as a briefing: its text, links, the notes that link to it, recent changes and who made them, open comments and pending suggestions.',
      inputSchema: { id: z.string().min(1).max(120).describe('The note’s id, from ancile.note_search') },
    },
    async ({ id }) => {
      const denied = await ctx.allowed('ancile.note_read', `note:${id}`);
      if (denied) return text(denied, true);
      try {
        return text(JSON.stringify(briefingForModel(await notes.reads.briefing(id, OUTSIDE)), null, 2));
      } catch (err) {
        return text(err instanceof Error ? err.message : 'That note could not be read.', true);
      }
    },
  );

  server.registerTool(
    'ancile.note_suggest',
    {
      title: 'Suggest a change to a note',
      description:
        'Leave a suggestion on a note: the words it would replace (they must appear exactly once; leave empty to add at the end) and what they become. The person sees it beside the note and accepts or dismisses it. The note itself is not changed.',
      inputSchema: {
        id: z.string().min(1).max(120),
        find: z.string().max(100_000).optional(),
        replace: z.string().min(1).max(200_000),
        reason: z.string().max(1000).optional(),
      },
    },
    async ({ id, find, replace, reason }) => {
      const denied = await ctx.allowed('ancile.note_suggest', `note:${id}`);
      if (denied) return text(denied, true);
      try {
        const s = await notes.conv.propose(
          id,
          OUTSIDE,
          { find: find ?? '', replace, ...(reason && { reason }) },
          { kind: 'agent', name: `mcp:${ctx.clientName}`, run_id: null, model: null },
        );
        return text(`Saved as suggestion ${s.id}. The note was not changed.`);
      } catch (err) {
        return text(err instanceof Error ? err.message : 'That suggestion could not be saved.', true);
      }
    },
  );
}
