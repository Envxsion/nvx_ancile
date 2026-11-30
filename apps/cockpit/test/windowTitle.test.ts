/**
 * ------------------------------------------------------------------
 *  Title    |  The window's title and the private notebook
 *  Ref      |  ROADMAP W1 · lib/windowTitle.ts
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  Windows on different threads need different titles;
 *           |  a private notebook's name, and the name of a thread in
 *           |  one, is never one of them; and until the app is
 *           |  unlocked (the connect or sign-in screen is up) or
 *           |  until the notebook is known not to be private, the
 *           |  title is the product's name and nothing else.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { APP_TITLE, type TitleInput, windowTitle } from '../src/lib/windowTitle';

const open = (extra: Partial<TitleInput> = {}): TitleInput => ({
  locked: false,
  kind: 'thread',
  name: 'Tide tables',
  private: false,
  ...extra,
});

describe('the window title', () => {
  it('names the thread or notebook on screen', () => {
    expect(windowTitle(open())).toBe('Tide tables · NVX Ancile');
    expect(windowTitle(open({ kind: 'notebook', name: 'Harbour survey' }))).toBe(
      'Harbour survey · NVX Ancile',
    );
  });

  it('is the product name where nothing is open', () => {
    expect(windowTitle(open({ kind: null }))).toBe(APP_TITLE);
    expect(windowTitle(open({ name: undefined }))).toBe(APP_TITLE);
    expect(windowTitle(open({ name: '   ' }))).toBe(APP_TITLE);
  });

  it('never carries a private notebook’s name, or a thread’s name from one', () => {
    const nb = windowTitle(open({ kind: 'notebook', name: 'Diary', private: true }));
    const th = windowTitle(open({ kind: 'thread', name: 'Dad’s diagnosis', private: true }));
    expect(nb).toBe('Private notebook · NVX Ancile');
    expect(th).toBe('Private thread · NVX Ancile');
    expect(nb).not.toContain('Diary');
    expect(th).not.toContain('diagnosis');
  });

  it('keeps every name out until it is known the notebook is not private', () => {
    // The scope has not answered yet: the name could be a private one.
    expect(windowTitle(open({ kind: 'notebook', name: 'Diary', private: undefined }))).toBe(APP_TITLE);
    expect(windowTitle(open({ kind: 'thread', name: 'Dad’s diagnosis', private: undefined }))).toBe(
      APP_TITLE,
    );
  });

  it('keeps every name out before the app is unlocked, private or not', () => {
    for (const priv of [true, false, undefined])
      for (const kind of ['thread', 'notebook'] as const)
        expect(windowTitle(open({ locked: true, kind, private: priv, name: 'Secret' }))).toBe(APP_TITLE);
  });

  it('squeezes whitespace and cuts a very long name', () => {
    expect(windowTitle(open({ name: 'two\n  lines\tand   gaps' }))).toBe('two lines and gaps · NVX Ancile');
    const long = windowTitle(open({ name: 'x'.repeat(300) }));
    expect(long).toBe(`${'x'.repeat(79)}… · NVX Ancile`);
  });
});
