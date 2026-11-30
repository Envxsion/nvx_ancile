/**
 * ------------------------------------------------------------------
 *  Title    |  Settings changes tests
 *  Ref      |  ST1 §5.2, §8, §9 (spec ST1)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  A change is a typed command with an author. Privacy
 *           |  and safety rows are the paired browser's alone, and a
 *           |  content row never leaves its value in a list or event.
 * ------------------------------------------------------------------
 */
import { describe, expect, it } from 'vitest';
import { TOPICS } from '../src/bus';
import { GlobalEvent } from '../src/events';
import {
  ChangeInput,
  canChange,
  PutSettings,
  redactChange,
  ScopeKey,
  SettingChange,
  SettingsDocument,
} from '../src/settings-changes';
import { entryById } from '../src/settings-registry';

const row = (id: string) => {
  const e = entryById(id);
  if (!e) throw new Error(id);
  return e;
};

describe('who may change a row', () => {
  it('lets anyone signed in change a normal row', () => {
    for (const kind of ['you', 'agent', 'extension', 'automatic', 'device'] as const)
      expect(canChange(row('look.size'), { kind }, false)).toBe(true);
  });

  it('lets only you, from the paired browser, change a privacy or safety row', () => {
    const css = row('look.customCss');
    expect(canChange(css, { kind: 'you' }, true)).toBe(true);
    expect(canChange(css, { kind: 'you' }, false)).toBe(false);
    for (const kind of ['agent', 'extension', 'automatic', 'device'] as const)
      expect(canChange(css, { kind }, true), kind).toBe(false);
    expect(canChange(row('privacy.preset'), { kind: 'agent' }, true)).toBe(false);
  });
});

describe('a change in a list or an event', () => {
  const change = { from: 'a { color: red }', to: 'a { color: blue }' };

  it('keeps the values of a content row out', () => {
    const out = redactChange(row('look.customCss'), { ...change, redacted: false });
    expect(out).toEqual({ redacted: true });
    expect(JSON.stringify(out)).not.toContain('color');
  });

  it('keeps the values of any other row', () => {
    expect(redactChange(row('look.size'), { from: 1, to: 1.2 })).toEqual({ from: 1, to: 1.2 });
  });

  it('carries no value on the bus', () => {
    const topic = TOPICS['setting.changed'];
    const keys = Object.keys((topic.schema as unknown as { shape: Record<string, unknown> }).shape);
    expect(keys).toEqual(expect.arrayContaining(['setting', 'scope', 'change_id', 'author', 'what']));
    expect(keys).not.toContain('from');
    expect(keys).not.toContain('to');
    const e = GlobalEvent.safeParse({
      type: 'setting.changed',
      seq: 1,
      at: '2026-10-26T09:00:00.000Z',
      setting: 'look.size',
      scope: 'device',
      change_id: 'chg_1',
      author: 'you',
      what: 'changed',
    });
    expect(e.success).toBe(true);
  });
});

describe('the shapes', () => {
  it('names scopes the way an address does', () => {
    for (const ok of ['everywhere', 'device', 'notebook:nbk_01J9', 'thread:thr-1'])
      expect(ScopeKey.safeParse(ok).success, ok).toBe(true);
    for (const bad of ['', 'all', 'notebook', 'notebook:', '../x', 'thread:a b', 'device:x'])
      expect(ScopeKey.safeParse(bad).success, bad).toBe(false);
  });

  it('fills a change from a window with you, from Settings', () => {
    const c = ChangeInput.parse({ client_id: 'c1', path: 'appearance.zoom', from: 1, to: 1.1 });
    expect(c.author).toEqual({ kind: 'you' });
    expect(c.via).toBe('settings');
    expect(c.undoes).toBeNull();
  });

  it('reads a put from a window and a put from an agent', () => {
    expect(PutSettings.safeParse({ values: { 'appearance.zoom': 1.1 } }).success).toBe(true);
    const agent = PutSettings.parse({
      set: { 'notifications.categories.runs': 'centre' },
      author: { kind: 'agent', name: 'Inbox tidy', run: '4f2c' },
    });
    expect('set' in agent && agent.via).toBe('api');
    expect(PutSettings.safeParse({ nothing: 1 }).success).toBe(false);
  });

  it('reads a stored change and a document', () => {
    const c = SettingChange.parse({
      id: 'chg_1',
      at: '2026-10-26T09:00:00.000Z',
      setting: 'look.size',
      scope: 'device',
      author: { kind: 'automatic', name: 'Battery saver', until: 'until you plug in' },
      via: 'automatic',
      from: 1,
      to: 1.1,
      temporary: true,
    });
    expect(c.undone_by).toBeNull();
    expect(c.redacted).toBe(false);
    expect(
      SettingsDocument.safeParse({ scope: 'everywhere', rev: 3, at: c.at, values: { 'appearance.zoom': 1 } })
        .success,
    ).toBe(true);
  });
});
