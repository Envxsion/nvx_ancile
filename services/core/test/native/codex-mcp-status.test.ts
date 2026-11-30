/**
 * EH1f: Codex's `mcpServerStatus/list`, read against the pinned app-server schema (codex-schema/, Codex 0.167.0).
 * EH1e read the reply loosely from a study; this holds the reader to the schema's own shape: the list is `data`,
 * a server's state is `runtimeStatus` (one of seven words, or null), there is no `enabled` flag, and the reply is
 * paged by `nextCursor`. The fake Codex (fake-codex.mjs) answers in that shape; nothing real runs.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CODEX } from '../../src/acp/catalog';
import { denyHost } from '../../src/acp/signin';
import { statusFrom } from '../../src/mcp/detect';
import { CODEX_CONNECTION_STATES, McpOfferService, statusServers } from '../../src/mcp/offer';
import { CodexClient } from '../../src/native/codex';
import subset from './codex-schema/app-server.v2.subset.json';
import { FAKE_CODEX } from './harness';

const require = createRequire(import.meta.url);
const Ajv = require('ajv') as typeof import('ajv').default;
const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false });
ajv.addSchema({ $id: 'codex', definitions: subset.definitions });
const results = subset.methods.results as Record<string, string>;
const valid = (def: string, value: unknown) =>
  (ajv.getSchema(`codex#/definitions/${def}`) as (v: unknown) => boolean)(value);

describe('Codex’s MCP status against the pinned schema', () => {
  it('is pinned: the method, its reply and the seven connection states', () => {
    expect(results['mcpServerStatus/list']).toBe('ListMcpServerStatusResponse');
    expect(subset.methods.client['mcpServerStatus/list']).toBeTruthy();
    // The reader’s list of states is the schema’s list, word for word.
    const pinned = (subset.definitions as Record<string, { enum?: string[] }>).McpServerConnectionStatus
      ?.enum;
    expect([...CODEX_CONNECTION_STATES]).toEqual(pinned);
  });

  it('checks for real: a reply with the list under another key, or a server without its fields, fails', () => {
    const def = results['mcpServerStatus/list'] as string;
    expect(valid(def, { servers: [] })).toBe(false);
    expect(valid(def, { data: [{ name: 'x', runtimeStatus: 'running' }] })).toBe(false);
    expect(valid(def, { data: [] })).toBe(true);
  });

  it('the fake’s reply (both pages) matches the schema, and the client joins the pages', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ancile-codex-mcp-'));
    try {
      const c = await CodexClient.start(
        { cmd: process.execPath, args: [FAKE_CODEX, 'chat', dir, join(dir, 'home')] },
        denyHost,
        CODEX.capabilities,
        'Codex',
        { pin: '0.167.0', recordTraffic: true },
      );
      try {
        const thread = await c.newSession(dir);
        const joined = await c.mcpStatus(thread);
        const traffic = c.traffic as { dir: 'in' | 'out'; msg: Record<string, unknown> }[];
        const sent = traffic.filter((t) => t.dir === 'out' && t.msg.method === 'mcpServerStatus/list');
        // Two pages were asked for: the second carried the cursor the first gave.
        expect(sent).toHaveLength(2);
        expect((sent[0]?.msg.params as Record<string, unknown> | undefined)?.threadId).toBe(thread);
        expect((sent[1]?.msg.params as Record<string, unknown> | undefined)?.cursor).toBe('page2');
        const ids = new Set(sent.map((t) => t.msg.id));
        const replies = traffic.filter((t) => t.dir === 'in' && !t.msg.method && ids.has(t.msg.id));
        expect(replies).toHaveLength(2);
        for (const r of replies)
          expect(valid(results['mcpServerStatus/list'] as string, r.msg.result)).toBe(true);
        expect(statusServers(joined).map((s) => `${s.name}:${s.on ? 'on' : 'off'}`)).toEqual([
          'ancile:on',
          'notes:off',
          'codex_apps:off',
          'figma:on',
        ]);
        // The detector reads the same shape: tools is an object keyed by name, plugins carry a pluginId.
        const seen = statusFrom(joined);
        expect(seen.find((s) => s.name === 'figma')).toMatchObject({ plugin: true, status: 'notStarted' });
      } finally {
        c.close();
      }
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    }
  }, 30_000);

  it('a server Codex has not started yet (notStarted) is a server left on, and its calls are refused', async () => {
    const svc = new McpOfferService({
      secret: 's'.repeat(43),
      url: (e) => `http://127.0.0.1:1/mcp/engine/${e}`,
    });
    const offer = await svc.offerFor('codex', 'thr_1');
    const left = offer.confirm({
      data: [
        { name: 'ancile', runtimeStatus: 'connected' },
        { name: 'figma', runtimeStatus: 'notStarted' },
        { name: 'notes', runtimeStatus: 'disabled' },
      ],
    });
    expect(left).toEqual(['figma']);
    expect(svc.refuses('codex', 'thr_1', 'figma')).toBe(true);
  });
});
