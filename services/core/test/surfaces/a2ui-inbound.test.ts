// biome-ignore-all lint/suspicious/noExplicitAny: A2UI messages and results are read as plain JSON
/**
 * ------------------------------------------------------------------
 *  Title    |  XP7a items 3 and 4: A2UI from outside, in Core
 *  Ref      |  roadmap XP7 · services/core/src/surfaces/a2ui
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A file a person opens is kept as surfaces and added to
 *           |  the thread as a message with its block; an MCP result
 *           |  that is A2UI is kept and drawn in place of its raw
 *           |  JSON; both are marked as from outside (tainted, with
 *           |  an origin that names the source). A button's action
 *           |  goes back only as a tool call on its source, decided at
 *           |  the permission gate on its real arguments, and nothing
 *           |  runs here.
 * ------------------------------------------------------------------
 */

import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_IN_LIMITS,
  type A2uiMessage,
  checkInbound,
  compileSurface,
  SURFACE_CATALOG,
  SURFACE_CATALOG_ID,
  SURFACE_FENCE,
  surfaceIdOf,
  WITHHELD_SECRET,
} from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { accessFor } from '../../src/http/localAuth';
import { errorHandler } from '../../src/obs/errors';
import { a2uiFromA2aParts, a2uiFromResult, a2uiMarker } from '../../src/surfaces/a2ui/carry';
import { OutsideSurfaces } from '../../src/surfaces/a2ui/inbound';
import { SurfaceService } from '../../src/surfaces/ask';
import { surfaceRoutes } from '../../src/surfaces/routes';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { ToolRegistry, type ToolSpec } from '../../src/tools/registry';

const WS = 'ws_1';

const basic = (components: object[], dataModel: object = {}, over: object = {}, id = 'demo'): A2uiMessage =>
  ({
    version: '1.0',
    createSurface: { surfaceId: id, catalogId: A2UI_BASIC_CATALOG_ID, components, dataModel, ...over },
  }) as A2uiMessage;

const CARD = basic([
  { id: 'root', component: 'Column', children: ['t', 'b'] },
  { id: 't', component: 'Text', text: 'Book a table' },
  {
    id: 'b',
    component: 'Button',
    child: 'bt',
    action: { event: { name: 'book', context: { when: 'tonight' } } },
  },
  { id: 'bt', component: 'Text', text: 'Book' },
]);

async function setup(over: { gate?: any; tools?: ToolRegistry } = {}) {
  const store = new MemorySurfaceStore();
  const service = new SurfaceService({
    store,
    workspaceId: WS,
    keepsLocal: async () => false,
    tier: async () => 'balanced',
    tainted: async () => false,
    openApproval: async () => false,
    resume: async () => true,
    ...(over.gate && { gate: over.gate }),
  });
  const threads = new MemoryThreadRepo();
  const thread = await threads.createThread({ id: 'thr_1', workspace_id: WS, title: 'Demo' } as never);
  const tools = over.tools ?? new ToolRegistry();
  const outside = new OutsideSurfaces({ service, threads, tools });
  return { store, service, threads, thread, tools, outside };
}

describe('finding A2UI in what came in', () => {
  it('reads an embedded resource of the A2UI MIME type, structured content, and text that is A2UI', () => {
    const m = JSON.stringify([CARD]);
    const marker = a2uiMarker(
      {
        content: [
          { type: 'text', text: 'here' },
          { type: 'resource', resource: { uri: 'ui://x', mimeType: 'application/json+a2ui', text: m } },
        ],
      },
      'here',
    );
    expect(marker?.messages).toHaveLength(1);
    expect(a2uiFromResult(marker)?.length).toBe(1);
    expect(a2uiFromResult([CARD])?.length).toBe(1);
    expect(a2uiFromResult({ messages: [CARD] })?.length).toBe(1);
    expect(a2uiFromResult(m)?.length).toBe(1);
  });

  it('leaves an ordinary result alone: text, an object, a list of records, JSON that is not A2UI, or the wrong MIME type', () => {
    for (const r of ['hello', { temperature: 21 }, [{ a: 1 }], '{"createSurface": 1}', '[1,2,3]', null, 5])
      expect(a2uiFromResult(r)).toBeNull();
    expect(
      a2uiMarker(
        {
          content: [{ type: 'resource', resource: { mimeType: 'text/plain', text: JSON.stringify([CARD]) } }],
        },
        '',
      ),
    ).toBeNull();
    expect(a2uiMarker({ content: 'not a list' as never }, '')).toBeNull();
  });

  it('reads A2UI in an A2A message part, named by its MIME type or plainly A2UI', () => {
    expect(
      a2uiFromA2aParts([
        { kind: 'text', text: 'hi' },
        { kind: 'data', data: [CARD], metadata: { mimeType: 'application/json+a2ui' } },
      ])?.length,
    ).toBe(1);
    expect(a2uiFromA2aParts([{ kind: 'data', data: CARD }])?.length).toBe(1);
    expect(a2uiFromA2aParts([{ kind: 'data', data: { price: 5 } }])).toBeNull();
    expect(a2uiFromA2aParts('nope')).toBeNull();
  });
});

describe('opening a file into a thread', () => {
  it('keeps the surface as from outside, with where it came from, and adds a message with its block to the thread', async () => {
    const { outside, store, threads } = await setup();
    const r = await outside.openFile(
      'thr_1',
      'C:\\Users\\me\\Downloads\\booking.a2ui.json',
      JSON.stringify([CARD]),
    );
    expect(r.surfaces).toHaveLength(1);
    const s = r.surfaces[0] as Json;
    expect(s).toMatchObject({
      kind: 'a2ui',
      source: 'outside',
      tainted: true,
      wait: false,
      status: 'shown',
      origin: { from: 'file', name: 'booking.a2ui.json' },
      thread_id: 'thr_1',
    });
    // It never holds a run or waits for one.
    expect(s.run_id).toBeNull();
    expect((await store.get(s.id, WS))?.id).toBe(s.id);
    const t = await threads.getThread('thr_1');
    expect(t?.active_head_id).toBeTruthy();
    const msg = await threads.getMessage(t?.active_head_id as string);
    const text = (msg?.parts[0] as { text: string } | undefined)?.text ?? '';
    expect(text).toBe(`\`\`\`${SURFACE_FENCE}\n${s.id}\n\`\`\``);
    expect(surfaceIdOf(text.split('\n')[1] as string)).toBe(s.id);
    expect(msg?.role).toBe('assistant');
  });

  it('puts the next message after the last one, not beside it', async () => {
    const { outside, threads } = await setup();
    const a = await outside.openFile('thr_1', 'a.json', JSON.stringify([CARD]));
    const head1 = (await threads.getThread('thr_1'))?.active_head_id;
    await outside.openFile(
      'thr_1',
      'b.json',
      JSON.stringify([basic([{ id: 'root', component: 'Text', text: 'Two' }], {}, {}, 'two')]),
    );
    const head2 = (await threads.getThread('thr_1'))?.active_head_id;
    expect(head2).not.toBe(head1);
    expect((await threads.getMessage(head2 as string))?.parent_id).toBe(head1);
    expect(a.surfaces).toHaveLength(1);
  });

  it('says in a sentence what is wrong with a file that is not A2UI, and an unknown thread is not found', async () => {
    const { outside } = await setup();
    await expect(outside.openFile('thr_1', 'x.json', '{"hello": "world"}')).rejects.toMatchObject({
      code: 'surface.a2ui_unreadable',
    });
    await expect(outside.openFile('thr_1', 'x.json', 'not json')).rejects.toMatchObject({
      code: 'surface.a2ui_unreadable',
    });
    await expect(outside.openFile('thr_zzz', 'x.json', JSON.stringify([CARD]))).rejects.toMatchObject({
      code: 'surface.a2ui_no_thread',
    });
  });

  it("a thread of another workspace is not found, so a file can't be put into it", async () => {
    const { outside, threads } = await setup();
    await threads.createThread({ id: 'thr_other', workspace_id: 'ws_other', title: 'Theirs' } as never);
    await expect(outside.openFile('thr_other', 'x.json', JSON.stringify([CARD]))).rejects.toMatchObject({
      code: 'surface.a2ui_no_thread',
    });
  });

  it('keeps a surface over a cap as text with the reason (stored, so the thread still shows what came), and one with a secret field whole, the field held back', async () => {
    const { outside } = await setup();
    const many = Array.from({ length: A2UI_IN_LIMITS.components + 3 }, (_, i) => ({
      id: i === 0 ? 'root' : `t${i}`,
      component: 'Text',
      text: 'x',
    }));
    const big = await outside.openFile('thr_1', 'big.json', JSON.stringify([basic(many)]));
    expect((big.surfaces[0] as Json).spec).toMatchObject({ mode: 'text' });
    const secret = await outside.openFile(
      'thr_1',
      's.json',
      JSON.stringify([
        basic(
          [
            { id: 'root', component: 'Column', children: ['f', 't'] },
            { id: 'f', component: 'TextField', label: 'API key', value: '' },
            { id: 't', component: 'Text', text: 'Hello' },
          ],
          {},
          {},
          'sec',
        ),
      ]),
    );
    expect((secret.surfaces[0] as Json).spec).toMatchObject({ mode: 'basic' });
    expect(checkInbound((secret.surfaces[0] as Json).spec.messages).withheld).toEqual({ f: WITHHELD_SECRET });
  });

  it("maps a surface against Ancile's own catalogue onto its kind, and the checker still holds it: tainted, never waiting, no act-class action", async () => {
    const { outside } = await setup();
    const ex = SURFACE_CATALOG.choices.example as { spec: any };
    const ours = compileSurface({
      id: 'sf_0123456789abcdef',
      kind: 'choices',
      spec: { ...ex.spec, wait: false },
      source: 'model',
      run_id: null,
      wait: false,
      private: false,
      tainted: false,
    });
    const r = await outside.openFile('thr_1', 'ours.json', JSON.stringify([ours]));
    expect(r.surfaces[0]).toMatchObject({
      kind: 'choices',
      source: 'outside',
      tainted: true,
      wait: false,
      status: 'shown',
    });
    // An action card written against our catalogue is kept as text: a surface from outside offers no act-class action.
    const action = compileSurface({
      id: 'sf_0123456789abcdee',
      kind: 'action',
      spec: (SURFACE_CATALOG.action.example as { spec: any }).spec,
      source: 'model',
      run_id: null,
      wait: false,
      private: false,
      tainted: false,
    });
    const a = await outside.openFile('thr_1', 'act.json', JSON.stringify([action]));
    expect(a.surfaces[0]).toMatchObject({ kind: 'a2ui', source: 'outside' });
    expect((a.surfaces[0] as Json).spec.mode).toBe('text');
    expect(SURFACE_CATALOG_ID).toContain('ancile.nvx.sh');
  });

  it('a file with several surfaces keeps each, up to six, in one message', async () => {
    const { outside, threads } = await setup();
    const msgs = ['a', 'b', 'c'].map((id) =>
      basic([{ id: 'root', component: 'Text', text: id }], {}, {}, id),
    );
    const r = await outside.openFile('thr_1', 'many.jsonl', msgs.map((m) => JSON.stringify(m)).join('\n'));
    expect(r.surfaces).toHaveLength(3);
    const head = (await threads.getThread('thr_1'))?.active_head_id as string;
    const part = (await threads.getMessage(head))?.parts[0] as { text: string } | undefined;
    expect(part?.text.match(/ancile-surface/g)).toHaveLength(3);
  });
});

describe('an MCP result that is A2UI', () => {
  const mcpTool = (result: unknown): ToolSpec => ({
    name: 'weather__forecast',
    description: 'x',
    inputSchema: {},
    action: 'mcp.weather.forecast',
    tier: 'auto',
    destructive: false,
    source: { kind: 'mcp', server: 'weather' },
    resource: () => 'mcp:weather/forecast',
    execute: async () => result,
  });

  it('is kept as a surface from the server, and the model is handed the surface and its text form, never the raw JSON', async () => {
    const { outside, tools, store } = await setup();
    tools.register(
      mcpTool(
        a2uiMarker(
          {
            content: [
              {
                type: 'resource',
                resource: { mimeType: 'application/json+a2ui', text: JSON.stringify([CARD]) },
              },
            ],
          },
          '',
        ),
      ),
    );
    tools.addAfter(outside.afterToolResult);
    const out = (await tools.get('weather__forecast')?.execute(
      {},
      {
        idempotencyKey: 'k',
        signal: new AbortController().signal,
        scope: { threadId: 'thr_1', notebookId: null },
        runId: 'run_1',
        callId: 'call_1',
      },
    )) as Json;
    expect(out).toMatchObject({ ok: true, a2ui: true });
    expect(out.block).toBe(`\`\`\`ancile-surface\n${out.surface_id}\n\`\`\``);
    expect(out.text).toContain('Book a table');
    expect(JSON.stringify(out)).not.toContain('createSurface');
    const s = (await store.get(out.surface_id, WS)) as Json;
    expect(s).toMatchObject({
      kind: 'a2ui',
      source: 'outside',
      tainted: true,
      thread_id: 'thr_1',
      run_id: 'run_1',
      origin: { from: 'mcp', server: 'weather', tool: 'forecast' },
    });
  });

  it('a call run again after a restart finds the surface it made', async () => {
    const { outside, tools, store } = await setup();
    tools.register(mcpTool(JSON.stringify([CARD])));
    tools.addAfter(outside.afterToolResult);
    const ctx = {
      idempotencyKey: 'k',
      signal: new AbortController().signal,
      scope: { threadId: 'thr_1', notebookId: null },
      runId: 'run_1',
      callId: 'call_9',
    };
    const a = (await tools.get('weather__forecast')?.execute({}, ctx)) as Json;
    const b = (await tools.get('weather__forecast')?.execute({}, ctx)) as Json;
    expect(b.surface_id).toBe(a.surface_id);
    expect(store.rows.size).toBe(1);
  });

  it('leaves a result that is not A2UI, and a tool that is not MCP, exactly as they were', async () => {
    const { outside, tools } = await setup();
    tools.register(mcpTool({ temperature: 21 }));
    tools.register({ ...mcpTool([CARD]), name: 'builtin_tool', action: 'x.y', source: { kind: 'builtin' } });
    tools.addAfter(outside.afterToolResult);
    const ctx = {
      idempotencyKey: 'k',
      signal: new AbortController().signal,
      scope: { threadId: 'thr_1', notebookId: null },
    };
    expect(await tools.get('weather__forecast')?.execute({}, ctx)).toEqual({ temperature: 21 });
    expect(await tools.get('builtin_tool')?.execute({}, ctx)).toEqual([CARD]);
  });
});

describe("a button's action", () => {
  const recorder = (log: unknown[]): ToolSpec => ({
    name: 'weather__book',
    description: 'x',
    inputSchema: {},
    action: 'mcp.weather.book',
    tier: 'gated',
    destructive: false,
    source: { kind: 'mcp', server: 'weather' },
    resource: () => 'mcp:weather/book',
    execute: async (args) => {
      log.push(args);
      return { booked: true };
    },
  });
  const body = { component_id: 'b', name: 'book', context: { when: 'tonight' } };

  async function placed(over: Parameters<typeof setup>[0], from: 'mcp' | 'file') {
    const log: unknown[] = [];
    const tools = new ToolRegistry();
    tools.register(recorder(log));
    const ctx = await setup({ ...over, tools });
    const [s] = await ctx.outside.fromMessages(
      [CARD],
      from === 'mcp'
        ? { from: 'mcp', server: 'weather', tool: 'forecast' }
        : { from: 'file', name: 'x.json' },
      {
        threadId: 'thr_1',
        notebookId: null,
      },
    );
    return { ...ctx, log, id: (s as { id: string }).id };
  }

  it('goes to the tool on its source, through the gate on the real arguments, and runs nothing else', async () => {
    const check = vi.fn(async () => ({ outcome: 'allow' }) as never);
    const { outside, log, id } = await placed({ gate: { check } }, 'mcp');
    expect(await outside.act(id, body)).toEqual({ outcome: 'sent', line: 'Sent to weather.' });
    expect(log).toEqual([{ when: 'tonight' }]);
    const req = (check.mock.calls[0] as Json)[0];
    expect(req).toMatchObject({
      action: 'mcp.weather.book',
      resource: 'mcp:weather/book',
      args: { when: 'tonight' },
      runId: null,
    });
    expect(req.scope).toMatchObject({ threadId: 'thr_1', workspaceId: WS });
  });

  it('is not sent when the gate asks or denies: nothing ran, and the person is told what to do', async () => {
    const asks = await placed(
      { gate: { check: async () => ({ outcome: 'ask', reason: 'It books a table.' }) } },
      'mcp',
    );
    const r1 = await asks.outside.act(asks.id, body);
    expect(r1.outcome).toBe('ask');
    expect(r1.line).toMatch(/approval/);
    expect(asks.log).toEqual([]);
    const denies = await placed(
      { gate: { check: async () => ({ outcome: 'deny', reason: 'Not here.' }) } },
      'mcp',
    );
    expect(await denies.outside.act(denies.id, body)).toEqual({ outcome: 'deny', line: 'Not here.' });
    expect(denies.log).toEqual([]);
  });

  it('a surface from a file has no source: nothing is sent, nothing runs, the gate is not even asked', async () => {
    const check = vi.fn(async () => ({ outcome: 'allow' }) as never);
    const { outside, log, id } = await placed({ gate: { check } }, 'file');
    const r = await outside.act(id, body);
    expect(r.outcome).toBe('nowhere');
    expect(r.line).toMatch(/came from a file/);
    expect(log).toEqual([]);
    expect(check).not.toHaveBeenCalled();
  });

  it('a name that is not a tool on that source sends nothing, and the gate is not asked', async () => {
    const check = vi.fn(async () => ({ outcome: 'allow' }) as never);
    const { outside, log, id } = await placed({ gate: { check } }, 'mcp');
    const r = await outside.act(id, { ...body, name: 'delete_everything' });
    expect(r.outcome).toBe('nowhere');
    expect(log).toEqual([]);
    expect(check).not.toHaveBeenCalled();
  });

  it('a tool of another server with the same name is not reached', async () => {
    const check = vi.fn(async () => ({ outcome: 'allow' }) as never);
    const log: unknown[] = [];
    const tools = new ToolRegistry();
    tools.register({
      ...recorder(log),
      name: 'other__book',
      action: 'mcp.other.book',
      source: { kind: 'mcp', server: 'other' },
    });
    const { outside } = await setup({ gate: { check }, tools });
    const [s] = await outside.fromMessages(
      [CARD],
      { from: 'mcp', server: 'weather' },
      { threadId: 'thr_1', notebookId: null },
    );
    expect((await outside.act((s as { id: string }).id, body)).outcome).toBe('nowhere');
    expect(log).toEqual([]);
  });

  it('refuses a context larger than a surface passes on, and a surface that is not from outside', async () => {
    const { outside, log, id, store } = await placed(
      { gate: { check: async () => ({ outcome: 'allow' }) as never } },
      'mcp',
    );
    const r = await outside.act(id, { ...body, context: { blob: 'x'.repeat(9000) } });
    expect(r.outcome).toBe('deny');
    expect(log).toEqual([]);
    const own = await store.create({
      workspaceId: WS,
      threadId: 'thr_1',
      notebookId: null,
      runId: null,
      callId: null,
      kind: 'choices',
      spec: {},
      source: 'model',
      private: false,
      tainted: false,
      wait: false,
      deadline: null,
    });
    await expect(outside.act(own.id, body)).rejects.toMatchObject({ code: 'surface.not_found' });
  });

  it('with no gate bound, nothing is sent', async () => {
    const { outside, log, id } = await placed({}, 'mcp');
    expect((await outside.act(id, body)).outcome).toBe('deny');
    expect(log).toEqual([]);
  });
});

describe('the routes', () => {
  const app = async () => {
    const ctx = await setup();
    const a = new Hono();
    a.route('/', surfaceRoutes({ service: ctx.service, outside: ctx.outside }));
    a.onError(errorHandler as never);
    return { a, ...ctx };
  };
  const post = (a: Hono, path: string, body: unknown) =>
    a.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('opens a file into a thread, and a surface from outside is then read like any other', async () => {
    const { a } = await app();
    const res = await post(a, '/surfaces/a2ui/open', {
      thread_id: 'thr_1',
      name: 'cards.a2ui.json',
      text: JSON.stringify([CARD]),
    });
    expect(res.status).toBe(200);
    const { surfaces } = (await res.json()) as { surfaces: any[] };
    const got = await a.request(`/surfaces/${surfaces[0].id}`);
    expect(((await got.json()) as Json).origin).toEqual({ from: 'file', name: 'cards.a2ui.json' });
    // Our own surface route offers it to any A2UI client as it came.
    const out = (await (await a.request(`/surfaces/${surfaces[0].id}/a2ui`)).json()) as { messages: any[] };
    expect(out.messages.length).toBeGreaterThan(0);
  });

  it('answers a file that is not A2UI with a plain code and a hint, and a body with extra fields is refused', async () => {
    const { a } = await app();
    const bad = await post(a, '/surfaces/a2ui/open', { thread_id: 'thr_1', name: 'x.json', text: '[]' });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(await bad.json())).toContain('surface.a2ui_unreadable');
    expect(
      (await post(a, '/surfaces/a2ui/open', { thread_id: 'thr_1', name: 'x', text: '[]', extra: 1 })).status,
    ).toBe(400);
  });

  it('both routes are the paired browser alone: a script with the key cannot open a file or press a button for the person', () => {
    expect(accessFor('POST', '/surfaces/a2ui/open')).toBe('session');
    expect(accessFor('POST', '/surfaces/sf_0123456789abcdef/a2ui/action')).toBe('session');
    expect(accessFor('POST', '/api/v1/surfaces/a2ui/open')).toBe('session');
    // Reading a surface as A2UI stays as it was.
    expect(accessFor('GET', '/surfaces/sf_0123456789abcdef/a2ui')).toBe('any');
  });
});

type Json = any;
