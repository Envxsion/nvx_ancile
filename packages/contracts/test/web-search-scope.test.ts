/**
 * ------------------------------------------------------------------
 *  Title    |  Web search: thread over notebook over everywhere
 *  Ref      |  NW1 · docs/search.md (The setting)
 *  ID       |  contracts/test
 * ------------------------------------------------------------------
 *  Purpose  |  The value a thread gets is its own, else its notebook's,
 *           |  else the everywhere value; no value of its own is
 *           |  "inherit"; a bad value is ignored; and a private scope
 *           |  never uses the model's own search, whatever it is set to.
 *           |  The row lets a notebook and a thread differ.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { WebPrefs } from '../src/prefs';
import { entryById, entryForPref } from '../src/settings-registry';
import { resolveWebSearch, WEB_SEARCH_PATH, webSearchSourceWords } from '../src/web-search-scope';

const at = (v: unknown) => ({ [WEB_SEARCH_PATH]: v });

describe('which value a thread gets', () => {
  it('the thread wins over the notebook, and the notebook over everywhere', () => {
    expect(
      resolveWebSearch({ thread: at('off'), notebook: at('ancile'), everywhere: 'native' }),
    ).toMatchObject({
      mode: 'off',
      level: 'thread',
    });
    expect(resolveWebSearch({ thread: {}, notebook: at('ancile'), everywhere: 'native' })).toMatchObject({
      mode: 'ancile',
      level: 'notebook',
    });
    expect(resolveWebSearch({ thread: null, notebook: undefined, everywhere: 'off' })).toMatchObject({
      mode: 'off',
      level: 'everywhere',
    });
  });

  it('inherits when a level has no value of its own, so a later change to the wider one still applies', () => {
    const docs = { thread: {}, notebook: {}, everywhere: 'ancile' };
    expect(resolveWebSearch(docs).mode).toBe('ancile');
    expect(resolveWebSearch({ ...docs, everywhere: 'off' }).mode).toBe('off');
  });

  it('ignores a value that is not one of the three, and reads a missing everywhere value as native', () => {
    expect(resolveWebSearch({ thread: at('loud'), notebook: at(3), everywhere: 'maybe' })).toMatchObject({
      mode: 'native',
      level: 'everywhere',
    });
    expect(resolveWebSearch({}).mode).toBe('native');
  });

  it('a private scope never uses the model’s own search, whatever level says native', () => {
    for (const docs of [
      { thread: at('native'), everywhere: 'ancile' },
      { notebook: at('native'), everywhere: 'off' },
      { everywhere: 'native' },
      {},
    ]) {
      const r = resolveWebSearch(docs, { private: true });
      expect(r.nativeBlocked).toBe(true);
      expect(r.effective).not.toBe('native');
    }
    // Private keeps the other two as they are, and the stored value is still reported as it was set.
    expect(resolveWebSearch({ thread: at('off') }, { private: true })).toMatchObject({
      mode: 'off',
      effective: 'off',
    });
    expect(resolveWebSearch({ thread: at('native') }, { private: true })).toMatchObject({
      mode: 'native',
      effective: 'ancile',
    });
  });

  it('a scope that is not private keeps the model’s own search', () => {
    expect(resolveWebSearch({ everywhere: 'native' }, { private: false }).effective).toBe('native');
  });
});

describe('the row', () => {
  it('lets a notebook and a thread differ, and takes exactly the three values', () => {
    const e = entryById('privacy.webSearch');
    expect(e?.pref).toBe(WEB_SEARCH_PATH);
    expect(e?.allows).toEqual(['notebook', 'thread']);
    expect(entryForPref(WEB_SEARCH_PATH)?.id).toBe('privacy.webSearch');
    expect(WebPrefs.safeParse({ search: 'off' }).success).toBe(true);
    expect(WebPrefs.safeParse({ search: 'sometimes' }).success).toBe(false);
  });
});

describe('the words that say where a value comes from', () => {
  it('names the level inside a thread, and the default outside one', () => {
    expect(webSearchSourceWords('thread', { inThread: true, hasNotebook: true })).toBe(
      'Set for this thread.',
    );
    expect(webSearchSourceWords('notebook', { inThread: true, hasNotebook: true })).toBe(
      'From this notebook.',
    );
    expect(webSearchSourceWords('everywhere', { inThread: true, hasNotebook: true })).toBe(
      'From your default. This notebook has none.',
    );
    expect(webSearchSourceWords('everywhere', { inThread: true, hasNotebook: false })).toBe(
      'From your default.',
    );
    expect(webSearchSourceWords('everywhere', { inThread: false, hasNotebook: false })).toBe(
      'Default for every thread.',
    );
  });
});
