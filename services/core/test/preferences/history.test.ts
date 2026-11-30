/**
 * ------------------------------------------------------------------
 *  Title    |  Settings history tests
 *  Ref      |  ST1 §5.4 and §9 (spec ST1)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every write is one commit in a repository under the
 *           |  data folder; a document can be read as it was at a
 *           |  time; the log survives a restart; and the service
 *           |  works on top of it as it does on memory.
 * ------------------------------------------------------------------
 */
import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SettingChange, SettingsDocument } from '@nvx/contracts';
import { simpleGit } from 'simple-git';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitSettingsHistory, type StoredChange } from '../../src/preferences/history';
import { SettingsService } from '../../src/preferences/service';
import { MemorySettings } from '../../src/settings';
import { MemoryStateStore } from '../../src/state/routes';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-settings-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const doc = (rev: number, at: string, values: Record<string, unknown>): SettingsDocument => ({
  scope: 'everywhere',
  rev,
  at,
  values,
});

const chg = (id: string, at: string, extra: Partial<SettingChange> = {}): StoredChange => ({
  id,
  at,
  setting: 'reading.textSize',
  path: 'reading.size',
  scope: 'everywhere',
  author: { kind: 'you' },
  via: 'settings',
  from: 15.5,
  to: 17,
  redacted: false,
  undoes: null,
  undone_by: null,
  temporary: false,
  client_id: null,
  ...extra,
});

const T = (m: number) => new Date(Date.parse('2026-10-26T10:00:00Z') + m * 60_000).toISOString();

describe('the git history', () => {
  it('makes one commit per write, with the change ids in the message', async () => {
    const h = new GitSettingsHistory(dir);
    await h.append(
      'everywhere',
      doc(1, T(0), { 'reading.size': 17 }),
      [chg('chg_1', T(0))],
      'reading.textSize 15.5 to 17',
    );
    await h.append(
      'everywhere',
      doc(2, T(5), { 'reading.size': 18 }),
      [chg('chg_2', T(5), { from: 17, to: 18 })],
      'reading.textSize 17 to 18',
    );
    const log = await simpleGit(dir).log();
    expect(log.all.map((c) => c.message.split('\n')[0])).toEqual([
      'settings(everywhere): reading.textSize 17 to 18',
      'settings(everywhere): reading.textSize 15.5 to 17',
      'settings: start',
    ]);
    const body = await simpleGit(dir).show(['-s', '--format=%B', 'HEAD']);
    expect(body).toContain('Ancile-Change: chg_2');
    expect(JSON.parse(await readFile(join(dir, 'docs', 'everywhere.json'), 'utf8')).rev).toBe(2);
    const lines = (await readFile(join(dir, 'changes.jsonl'), 'utf8')).trim().split('\n');
    expect(lines.map((l) => JSON.parse(l).id)).toEqual(['chg_1', 'chg_2']);
  });

  it('reads a document as it was at a time, and null before the first', async () => {
    const h = new GitSettingsHistory(dir);
    await h.append('everywhere', doc(1, T(0), { 'reading.size': 17 }), [chg('chg_1', T(0))], 'one');
    await h.append('everywhere', doc(2, T(10), { 'reading.size': 18 }), [chg('chg_2', T(10))], 'two');
    await h.append('everywhere', doc(3, T(20), { 'reading.size': 19 }), [chg('chg_3', T(20))], 'three');
    expect((await h.docAt('everywhere', T(0)))?.values['reading.size']).toBe(17);
    expect((await h.docAt('everywhere', T(15)))?.values['reading.size']).toBe(18);
    expect((await h.docAt('everywhere', T(999)))?.values['reading.size']).toBe(19);
    expect(await h.docAt('everywhere', T(-1))).toBeNull();
    expect(await h.docAt('notebook:nbk_1', T(15))).toBeNull();
  });

  it('keeps a separate file for each scope, and records a temporary change without a document', async () => {
    const h = new GitSettingsHistory(dir);
    await h.append(
      'notebook:nbk_1',
      { scope: 'notebook:nbk_1', rev: 1, at: T(0), values: {} },
      [chg('chg_1', T(0), { scope: 'notebook:nbk_1' })],
      'n',
    );
    await h.append('device', null, [chg('chg_2', T(1), { scope: 'device', temporary: true })], 'temporary');
    expect((await h.docAt('notebook:nbk_1', T(5)))?.rev).toBe(1);
    const files = (await simpleGit(dir).raw(['ls-files'])).trim().split('\n');
    expect(files).toContain('docs/notebook_nbk_1.json');
    expect(files).not.toContain('docs/device.json');
    expect((await h.get('chg_2'))?.temporary).toBe(true);
  });

  it('lists newest first, works out undone_by, and remembers a window’s ids', async () => {
    const h = new GitSettingsHistory(dir);
    await h.append('everywhere', doc(1, T(0), {}), [chg('chg_1', T(0), { client_id: 'win-1' })], 'a');
    await h.append(
      'everywhere',
      doc(2, T(1), {}),
      [chg('chg_2', T(1), { undoes: 'chg_1', via: 'undo' })],
      'b',
    );
    expect((await h.list({ limit: 10 })).changes.map((c) => [c.id, c.undone_by])).toEqual([
      ['chg_2', null],
      ['chg_1', 'chg_2'],
    ]);
    expect((await h.seen('win-1'))?.id).toBe('chg_1');
    expect(await h.seen('win-2')).toBeUndefined();
  });

  it('survives a restart: the log, the ids and the documents are all still there', async () => {
    const first = new GitSettingsHistory(dir);
    await first.append(
      'everywhere',
      doc(1, T(0), { 'reading.size': 17 }),
      [chg('chg_1', T(0), { client_id: 'win-1' })],
      'a',
    );
    await first.append('everywhere', doc(2, T(9), { 'reading.size': 18 }), [chg('chg_2', T(9))], 'b');
    const again = new GitSettingsHistory(dir);
    expect((await again.list({ limit: 10 })).changes.map((c) => c.id)).toEqual(['chg_2', 'chg_1']);
    expect((await again.seen('win-1'))?.id).toBe('chg_1');
    expect((await again.docAt('everywhere', T(5)))?.values['reading.size']).toBe(17);
    await again.append('everywhere', doc(3, T(12), { 'reading.size': 19 }), [chg('chg_3', T(12))], 'c');
    expect((await simpleGit(dir).log()).total).toBe(4);
  });

  it('ignores a half-written last line left by a crash', async () => {
    const h = new GitSettingsHistory(dir);
    await h.append('everywhere', doc(1, T(0), {}), [chg('chg_1', T(0))], 'a');
    await appendFile(join(dir, 'changes.jsonl'), '{"id":"chg_2","at":');
    const again = new GitSettingsHistory(dir);
    expect((await again.list({ limit: 10 })).changes.map((c) => c.id)).toEqual(['chg_1']);
  });

  it('writes one at a time when writes arrive together', async () => {
    const h = new GitSettingsHistory(dir);
    await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        h.append('everywhere', doc(n, T(n), { 'reading.size': 14 + n }), [chg(`chg_${n}`, T(n))], `w${n}`),
      ),
    );
    expect((await simpleGit(dir).log()).total).toBe(6);
    expect((await h.list({ limit: 10 })).changes).toHaveLength(5);
  });

  it('keeps the raw value of a content row in the log, which only redaction ever reads out', async () => {
    const h = new GitSettingsHistory(dir);
    await h.append(
      'device',
      doc(1, T(0), {}),
      [
        chg('chg_1', T(0), {
          scope: 'device',
          setting: 'look.customCss',
          path: 'advanced.css',
          from: '',
          to: 'a { color: red }',
        }),
      ],
      'css',
    );
    expect(await readFile(join(dir, 'changes.jsonl'), 'utf8')).toContain('color: red');
  });
});

describe('the service on the git history', () => {
  it('puts a change, undoes it and goes back to a time, with the files to show for it', async () => {
    let t = Date.parse('2026-10-26T10:00:00Z');
    let n = 0;
    const history = new GitSettingsHistory(join(dir, 'settings'));
    const svc = new SettingsService({
      settings: new MemorySettings(),
      state: new MemoryStateStore(),
      history,
      publish: () => undefined,
      now: () => new Date(t).toISOString(),
      newId: () => `chg_${++n}`,
      clock: () => t,
    });
    const ctx = { cookie: true };
    const put = (to: unknown) =>
      svc.put(
        'everywhere',
        {
          values: {},
          changes: [
            {
              client_id: `w${n}x${String(to)}`,
              path: 'reading.size',
              to,
              author: { kind: 'you' },
              via: 'settings',
              undoes: null,
              temporary: false,
            },
          ],
        },
        ctx,
      );
    const a = await put(16);
    t += 60_000;
    const mid = new Date(t).toISOString();
    t += 60_000;
    await put(18);
    t += 60_000;
    const u = await svc.undo(a.changes[0]?.id as string, ctx);
    expect(u.doc?.values['reading.size']).toBe(15.5);
    t += 60_000;
    const back = await svc.restore(mid, ctx);
    expect(back.doc.values['reading.size']).toBe(16);
    const git = simpleGit(join(dir, 'settings'));
    expect((await git.log()).total).toBe(5);
    const file = JSON.parse(
      await readFile(join(dir, 'settings', 'docs', 'everywhere.json'), 'utf8'),
    ) as SettingsDocument;
    expect(file.values['reading.size']).toBe(16);
    expect(file.rev).toBe(4);
  });
});

describe('the last good copy, on the git history (ST1c)', () => {
  it('uses the last committed document when the stored one is damaged', async () => {
    const history = new GitSettingsHistory(join(dir, 'settings'));
    const settings = new MemorySettings();
    let t = Date.parse('2026-10-31T10:00:00.000Z');
    const svc = new SettingsService({
      settings,
      state: new MemoryStateStore(),
      history,
      publish: async () => undefined,
      now: () => new Date(t).toISOString(),
      newId: () => `chg_${t}`,
      clock: () => t,
    });
    const ctx = { cookie: true };
    await svc.put(
      'everywhere',
      {
        values: {},
        changes: [
          {
            client_id: 'w1',
            path: 'reading.size',
            to: 17,
            author: { kind: 'you' },
            via: 'settings',
            undoes: null,
            temporary: false,
          },
        ],
      },
      ctx,
    );
    t += 60_000;
    await settings.set('prefs.doc.everywhere', {
      rev: 1,
      at: new Date(t).toISOString(),
      values: { 'reading.size': 'x' },
    });
    const doc = await svc.get('everywhere');
    expect(doc.values['reading.size']).toBe(17);
    expect(doc.recovered?.copy_at).toBe('2026-10-31T10:00:00.000Z');
    expect((await svc.recoveryDiff('everywhere')).rows).toEqual([
      expect.objectContaining({ path: 'reading.size', damaged: 'x', kept: 17 }),
    ]);
  });
});
