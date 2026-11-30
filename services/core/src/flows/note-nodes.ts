/**
 * ------------------------------------------------------------------
 *  Title    |  Flow nodes for notes: what they do when a flow runs
 *  Ref      |  NK2b · packages/contracts/src/flows-notes.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Run Note read, Note query and Note suggest. A flow can
 *           |  read a note's words, find notes by their words, and
 *           |  leave a suggestion beside a note; it cannot write one.
 *  How      |  Each node calls a note verb through the flow's tool
 *           |  runner, so permissions/decide sees the real arguments
 *           |  and a person may be asked, as for any tool. A note is
 *           |  named by its id or its title; a title is looked up
 *           |  with the search verb first (an exact title wins, else
 *           |  the best match). Words that came from a note an agent
 *           |  or another program wrote stay marked as data, as the
 *           |  verbs hand them back. A dry run calls nothing and
 *           |  says so.
 *  Note     |  Nothing here leaves the computer. A flow in one
 *           |  notebook can read another's notes only where the verbs
 *           |  allow it (never a private notebook's).
 * ------------------------------------------------------------------
 */

import { type FlowNode, isNoteNodeKind, type NoteNodeKind } from '@nvx/contracts';
import { type NewResult, type NodeEnv, nodeError } from './nodes';

export type NoteNode = Extract<FlowNode, { kind: NoteNodeKind }>;
export const isNoteNode = (n: FlowNode): n is NoteNode => isNoteNodeKind(n.kind);

const NOTE_ID = /^not_[A-Za-z0-9]+$/;

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** Ask a note verb. A refusal or a failure becomes an error that names the node. */
async function ask(
  n: NoteNode,
  env: NodeEnv,
  tool: string,
  args: unknown,
  key: string,
): Promise<{ waiting: true } | { value: unknown }> {
  const r = await env.tool(key, tool, args);
  if (r.status === 'waiting') return { waiting: true };
  if (r.value.ok) return { value: parse(r.value.output) ?? r.value.output };
  if (/^Declined/.test(r.value.output))
    throw nodeError(
      n,
      'flow.declined',
      'was declined',
      'You said no when it asked, so the flow stopped here. Run it again and say yes, or remove this step.',
    );
  throw nodeError(
    n,
    'flow.node_failed',
    `failed: ${r.value.output.slice(0, 200)}`,
    'Check the note it was given, then try again.',
    { status: 502 },
  );
}

/** The id of the note a node names: an id as it is, a title through the search verb. */
async function noteIdOf(
  n: NoteNode,
  env: NodeEnv,
  named: string,
  key: string,
): Promise<{ waiting: true } | { id: string }> {
  const name = named.trim();
  if (!name)
    throw nodeError(
      n,
      'flow.note_unnamed',
      'has no note to work on',
      "Name a note by its title, or let the text reaching this step be the note's title.",
    );
  if (NOTE_ID.test(name)) return { id: name };
  const r = await ask(n, env, 'note_search', { query: name.slice(0, 500), limit: 10 }, `${key}:find`);
  if ('waiting' in r) return { waiting: true };
  const hits =
    (r.value as { hits?: { id?: string; title?: string }[] } | null)?.hits?.filter(
      (h): h is { id: string; title?: string } => typeof h.id === 'string',
    ) ?? [];
  const exact = hits.find((h) => (h.title ?? '').trim().toLowerCase() === name.toLowerCase());
  const found = exact ?? hits[0];
  if (!found)
    throw nodeError(
      n,
      'flow.note_missing',
      `found no note called "${name.slice(0, 60)}"`,
      'Check the title, or name the note by its id.',
    );
  return { id: found.id };
}

export async function runNoteNode(n: NoteNode, env: NodeEnv): Promise<NewResult> {
  const passthrough = env.upText || env.input;
  const key = `${n.id}:0`;

  switch (n.kind) {
    case 'note_read': {
      if (env.mock) {
        env.note('A dry run reads no note.');
        return { kind: 'done', output: '(Sample: the note was not read in a dry run.)', fire: 'all' };
      }
      const which = await noteIdOf(n, env, env.render(n.params.note), key);
      if ('waiting' in which) return { kind: 'waiting' };
      const r = await ask(n, env, 'note_read', { id: which.id }, key);
      if ('waiting' in r) return { kind: 'waiting' };
      const b = (r.value ?? {}) as { title?: string; text?: string };
      env.note(`Read "${(b.title ?? 'the note').slice(0, 60)}".`);
      // The text is as the verb hands it: a person's own words as they are, anything else marked as data.
      return { kind: 'done', output: typeof b.text === 'string' ? b.text : String(r.value), fire: 'all' };
    }

    case 'note_query': {
      const query = env.render(n.params.query).trim().slice(0, 500);
      if (!query)
        throw nodeError(
          n,
          'flow.note_query_empty',
          'has nothing to look for',
          'Say what to look for in the notes.',
        );
      if (env.mock) {
        env.note('A dry run searches no notes.');
        return { kind: 'done', output: '(Sample: the notes were not searched in a dry run.)', fire: 'all' };
      }
      const nb = env.render(n.params.notebook_id).trim();
      const r = await ask(
        n,
        env,
        'note_search',
        { query, limit: n.params.limit, ...(nb && { notebook_id: nb }) },
        key,
      );
      if ('waiting' in r) return { kind: 'waiting' };
      const hits =
        (r.value as { hits?: { id: string; title: string; snippet: string }[] } | null)?.hits ?? [];
      env.note(
        hits.length ? `Found ${hits.length} ${hits.length === 1 ? 'note' : 'notes'}.` : 'No note matches.',
      );
      const out = hits.length
        ? hits.map((h, i) => `${i + 1}. ${h.title} (${h.id})\n${h.snippet}`).join('\n\n')
        : 'No note matches that.';
      return { kind: 'done', output: out, fire: 'all' };
    }

    case 'note_suggest': {
      const replace = env.render(n.params.replace).trim();
      if (!replace) {
        // A step upstream that found nothing to say is not an error: there is nothing to suggest.
        env.note('Nothing to suggest.');
        return { kind: 'done', output: passthrough, fire: 'all' };
      }
      if (env.mock) {
        env.note('A dry run suggests nothing.');
        return { kind: 'done', output: passthrough, fire: 'all' };
      }
      const which = await noteIdOf(n, env, env.render(n.params.note), key);
      if ('waiting' in which) return { kind: 'waiting' };
      const reason = env.render(n.params.reason).trim();
      const r = await ask(
        n,
        env,
        'note_propose',
        {
          id: which.id,
          find: env.render(n.params.find),
          replace,
          ...(reason && { reason: reason.slice(0, 1000) }),
        },
        key,
      );
      if ('waiting' in r) return { kind: 'waiting' };
      env.note('Left as a suggestion beside the note. It changes only when you accept it.');
      return { kind: 'done', output: passthrough, fire: 'all' };
    }
  }
}
