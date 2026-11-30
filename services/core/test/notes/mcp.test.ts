/**
 * NK1a item 5 (MCP): Ancile's MCP server serves note search, read and suggest to an app that was given them, through
 * the same permission gate, over the real endpoint. A suggestion changes no note; an app cannot edit; a private
 * notebook is never searched or read.
 */
import type { EffectiveScope } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { connectClient, hashToken, MemoryMcpClientStore, mcpEndpoint } from '../../src/mcp/server';
import { BuiltinPolicy, LayeredPolicy, presetRelax } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { DEFAULT_SCOPE } from '../../src/scopes/resolve';
import { testOwnerAction } from '../support/ownerAction';
import { type Rig, rig } from './support';

let r: Rig;
afterEach(() => r?.cleanup());

// An outside app works in no notebook: the scope the gate sees is the default one.
const scope: EffectiveScope = {
  notebook_id: null,
  thread_id: null,
  private: false,
  scope: { ...DEFAULT_SCOPE },
  provenance: {} as never,
  clamped: [],
  tool_presets: [],
};

async function connect(tools: string[]) {
  const clients = new MemoryMcpClientStore();
  const permissions = new MemoryPermissionStore();
  const gate = createGate({
    policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax('balanced')),
    store: permissions,
    workspaceRoot: '/workspace',
    scopes: { effective: async () => scope },
  });
  const deps = { clients, permissions, userId: 'u' };
  const { token, client } = await connectClient(deps, 'My editor', tools, testOwnerAction());
  const endpoint = mcpEndpoint({
    ...deps,
    gate,
    workspaceId: 'wsp_test',
    version: '1',
    notes: { reads: r.reads, conv: r.conv },
  });
  const rpc = (body: unknown) =>
    endpoint(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      }),
    );
  await rpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
  });
  let n = 1;
  const call = async (name: string, args: unknown) => {
    const res = (await (
      await rpc({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } })
    ).json()) as { result: { isError?: boolean; content: { text: string }[] } };
    return { error: res.result.isError === true, text: res.result.content[0]?.text ?? '' };
  };
  const list = async () =>
    (
      (await (await rpc({ jsonrpc: '2.0', id: ++n, method: 'tools/list', params: {} })).json()) as {
        result: { tools: { name: string }[] };
      }
    ).result.tools.map((t) => t.name);
  return { call, list, gate, client, token, hash: hashToken(token) };
}

const make = async (title: string, content_md: string, notebook = 'nbk_a') =>
  (
    await r.repo.createNote({
      id: `not_${title.replace(/\W/g, '')}x`,
      notebook_id: notebook,
      kind: 'human',
      title,
      content_md,
    })
  ).id;

describe('notes on Ancile’s MCP server', () => {
  it('offers the three note tools, and an app given them can search, read and suggest', async () => {
    r = await rig({
      notebooks: [
        { id: 'nbk_a', title: 'Alpha' },
        { id: 'nbk_p', title: 'Private' },
      ],
    });
    r.priv.add('nbk_p');
    const id = await make('Trip plan', 'Fly on Friday. Hotel booked.');
    const secret = await make('Diary', 'Fly to see my doctor', 'nbk_p');
    const app = await connect(['ancile.note_search', 'ancile.note_read', 'ancile.note_suggest']);
    expect(await app.list()).toEqual(
      expect.arrayContaining(['ancile.note_search', 'ancile.note_read', 'ancile.note_suggest']),
    );

    const found = await app.call('ancile.note_search', { query: 'fly' });
    expect(found.error).toBe(false);
    expect(found.text).toContain('Trip plan');
    expect(found.text).toContain(id);
    expect(found.text).not.toContain('Diary');

    const read = await app.call('ancile.note_read', { id });
    expect(read.error).toBe(false);
    expect(JSON.parse(read.text)).toMatchObject({ title: 'Trip plan', revision: 1 });
    // A private note is answered as missing, never as forbidden.
    const hidden = await app.call('ancile.note_read', { id: secret });
    expect(hidden.error).toBe(true);
    expect(hidden.text).toMatch(/not here/);

    const sug = await app.call('ancile.note_suggest', {
      id,
      find: 'Friday',
      replace: 'Saturday',
      reason: 'flight moved',
    });
    expect(sug.error).toBe(false);
    // Stored beside the note; the note is as it was.
    expect((await r.inner.getNote(id))?.content_md).toBe('Fly on Friday. Hotel booked.');
    const [s] = await r.index.suggestions(id, 'pending');
    expect(s).toMatchObject({
      find: 'Friday',
      replace: 'Saturday',
      author: { kind: 'agent', name: 'mcp:My editor' },
    });
    expect(await r.git.history(id, 10)).toHaveLength(1);
    // And the person sees it when they open the note.
    const briefing = await r.reads.briefing(id, { notebookId: 'nbk_a' });
    expect(briefing.suggestions.map((x) => x.reason)).toEqual(['flight moved']);
    // A suggestion about words that are not there is refused.
    expect((await app.call('ancile.note_suggest', { id, find: 'Tuesday', replace: 'x' })).error).toBe(true);
  });

  it('gives an app that was not given the tools nothing', async () => {
    r = await rig();
    const id = await make('Trip plan', 'Fly on Friday');
    const app = await connect(['ancile.search']);
    const refused = await app.call('ancile.note_read', { id });
    expect(refused.error).toBe(true);
    expect(refused.text).toMatch(/not allowed|Not allowed/);
  });

  it('never lets an outside app change a note, whatever it was granted', async () => {
    r = await rig();
    const app = await connect(['ancile.note_search', 'ancile.note_read', 'ancile.note_suggest']);
    for (const action of [
      'note.edit',
      'note.append',
      'note.delete',
      'note.move',
      'note.comment',
      'note.create',
    ]) {
      const d = await app.gate.check({
        userId: 'u',
        principal: `mcp:${app.client.id}`,
        action,
        resource: 'note:not_x',
        toolTier: action === 'note.delete' ? 'critical' : 'gated',
        destructive: action === 'note.delete',
        scope: { workspaceId: 'wsp_test' },
        runId: null,
        traceId: 't',
      });
      expect(d.outcome, action).toBe('deny');
    }
  });
});
