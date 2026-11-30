/**
 * IL1a: no column of the signal store can hold message text. Every text column of the tables the
 * signal migration creates must be held by a CHECK to an id shape of bounded length, or to a closed
 * list; anything else fails here. Also: the routes answer, and Reset needs the paired browser.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SignalKind, SignalsView } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { errorHandler } from '../../src/obs/errors';
import { signalRoutes } from '../../src/signals/routes';
import { SignalService } from '../../src/signals/service';
import { MemorySignalStore } from '../../src/signals/store';

const SQL = readFileSync(
  fileURLToPath(new URL('../../src/db/migrations/0073_signals.sql', import.meta.url)),
  'utf8',
);

const WIDENED = readFileSync(
  fileURLToPath(new URL('../../src/db/migrations/0075_efficiency.sql', import.meta.url)),
  'utf8',
);

describe('the signal tables hold no text', () => {
  const tables = [...SQL.matchAll(/create table if not exists core\.(\w+)\s*\(([\s\S]*?)\n\);/g)];

  it('creates the two tables and retires model_stats', () => {
    expect(tables.map((t) => t[1])).toEqual(['signals', 'signal_resets']);
    expect(SQL).toMatch(/drop table if exists core\.model_stats;/);
  });

  it('bounds every text column to an id shape or a closed list', () => {
    for (const [, table, body] of tables) {
      const lines = (body as string).split('\n').map((l) => l.trim());
      // A column definition may run over lines: join each to the next until a line ends with a comma.
      const cols: string[] = [];
      let cur = '';
      for (const l of lines) {
        if (!l || l.startsWith('--') || l.startsWith('primary key')) continue;
        cur += ` ${l}`;
        if (/,\s*$/.test(l) || /\)\)$/.test(l) === false) {
          if (/^\s*\w+ /.test(cur) && (cur.match(/\(/g)?.length ?? 0) === (cur.match(/\)/g)?.length ?? 0)) {
            cols.push(cur.trim());
            cur = '';
          }
        }
      }
      const text = cols.filter((c) => / text /.test(c));
      expect(text.length, `${table} has text columns`).toBeGreaterThan(0);
      for (const c of text) {
        const bounded =
          /check \(\w+ ~ '\^[^']*\{1,\d{1,3}\}[^']*\$'\)/.test(c) || /check \(\w+ in \(/.test(c);
        expect(bounded, `${table}: ${c}`).toBe(true);
        const len = /\{1,(\d+)\}/.exec(c)?.[1];
        if (len) expect(Number(len), c).toBeLessThanOrEqual(160);
        // No space is allowed in an id shape: prose cannot fit.
        if (/ ~ /.test(c)) expect(/\[[^\]]* [^\]]*\]/.test(c), c).toBe(false);
      }
    }
  });

  it('lists exactly the contract’s signal kinds', () => {
    // RF1a's migration 0075 widened the list (stuck, spared, tokens_saved): the newest list is the whole one.
    const widened = /signals_signal_check check \(signal in \(([\s\S]*?)\)\)/.exec(WIDENED)?.[1];
    const listed = widened ?? /signal text not null check \(signal in \(([\s\S]*?)\)\)/.exec(SQL)?.[1] ?? '';
    const words = [...listed.matchAll(/'(\w+)'/g)].map((m) => m[1]);
    expect(words.sort()).toEqual([...SignalKind.options].sort());
  });
});

describe('/signals', () => {
  const make = (browserOnly?: () => void) => {
    const signals = new SignalService({ store: new MemorySignalStore(), flushMs: 0 });
    const app = new Hono<AppEnv>().route(
      '/',
      signalRoutes({ signals, privateShared: async () => false, ...(browserOnly && { browserOnly }) }),
    );
    app.onError(errorHandler);
    return { app, signals };
  };

  it('answers the records and the rules', async () => {
    const { app, signals } = make();
    signals.count({ subject_kind: 'model', subject: 'acme/m', task: 'chat.default', signal: 'kept' });
    const res = await app.request('/signals');
    expect(res.status).toBe(200);
    const view = SignalsView.parse(await res.json());
    expect(view.records).toHaveLength(1);
    expect(view.private_shared).toBe(false);
  });

  it('resets a subject, and refuses an unknown one', async () => {
    const { app, signals } = make(() => undefined);
    signals.count({ subject_kind: 'model', subject: 'acme/m', task: 'chat.default', signal: 'kept' });
    await signals.flush();
    const post = (b: unknown) =>
      app.request('/signals/reset', {
        method: 'POST',
        body: JSON.stringify(b),
        headers: { 'content-type': 'application/json' },
      });
    expect((await post({ subject_kind: 'model', subject: 'acme/m' })).status).toBe(200);
    expect(signals.recordOf('model', 'acme/m', 'chat.default').sample).toBe(0);
    const again = await post({ subject_kind: 'model', subject: 'acme/none' });
    expect(again.status).toBe(404);
  });

  it('needs the paired browser to reset', async () => {
    const { app, signals } = make(() => {
      throw Object.assign(new Error('Only the paired browser can do that'), { status: 403 });
    });
    signals.count({ subject_kind: 'model', subject: 'acme/m', task: 'chat.default', signal: 'kept' });
    const res = await app.request('/signals/reset', {
      method: 'POST',
      body: JSON.stringify({ subject_kind: 'model', subject: 'acme/m' }),
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status).not.toBe(200);
  });
});
