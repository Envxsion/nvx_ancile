/**
 * ------------------------------------------------------------------
 *  Title    |  One numbered list of web sources
 *  Ref      |  NW1 · docs/search.md (One list of sources)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A page found twice is one entry, whichever search
 *           |  found it and however its address is written; the
 *           |  numbers continue after a notebook's passages and never
 *           |  repeat; what NVX Ancile's search hands the model is
 *           |  numbered the same way the provider's cited pages are;
 *           |  only http and https pages are listed, with a title and
 *           |  an address and nothing else of the page.
 * ------------------------------------------------------------------
 */

import type { Part } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import {
  cleanTitle,
  closeWebSources,
  markerAfter,
  markerFloor,
  normaliseWebUrl,
  numberedWebResult,
  numberSource,
  type WebHost,
} from '../../src/conductor/web-sources';

const text = (t: string): Part => ({ type: 'text', text: t });
const host = (extra: Partial<WebHost> = {}): WebHost => ({ parts: [text('')], ...extra });

describe('the same page, written differently, is one address', () => {
  it.each([
    ['HTTPS://Example.ORG/Page', 'https://example.org/Page'],
    ['https://example.org/page#section-2', 'https://example.org/page'],
    ['https://example.org/page/', 'https://example.org/page'],
    ['https://example.org/', 'https://example.org'],
    ['https://example.org/page?utm_source=news&utm_medium=email', 'https://example.org/page'],
    ['https://example.org/page?id=7&UTM_Campaign=x#top', 'https://example.org/page?id=7'],
    ['  https://example.org/page  ', 'https://example.org/page'],
    ['https://user:secret@example.org/page', 'https://example.org/page'],
    ['http://example.org:80/page', 'http://example.org/page'],
  ])('%s is %s', (raw, want) => {
    expect(normaliseWebUrl(raw)).toBe(want);
  });

  it('keeps the parts that tell pages apart: the path’s case, a real query, another host', () => {
    expect(normaliseWebUrl('https://example.org/A')).not.toBe(normaliseWebUrl('https://example.org/a'));
    expect(normaliseWebUrl('https://example.org/p?id=1')).not.toBe(
      normaliseWebUrl('https://example.org/p?id=2'),
    );
    expect(normaliseWebUrl('https://www.example.org/p')).not.toBe(normaliseWebUrl('https://example.org/p'));
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,<b>x</b>',
    'file:///etc/passwd',
    'ftp://files.example/x',
    'mailto:a@b.example',
    'not a url',
    '',
  ])('lists nothing at %j: only http and https are pages', (raw) => {
    expect(normaliseWebUrl(raw)).toBeNull();
  });

  it('cleans a title: one line, no control characters, a length a chip can carry', () => {
    expect(cleanTitle('  A\u0000 title\n\twith   gaps ')).toBe('A title with gaps');
    expect(cleanTitle('x'.repeat(500))).toHaveLength(200);
    expect(cleanTitle('   ')).toBeNull();
    expect(cleanTitle(null)).toBeNull();
  });
});

describe('numbers across the provider’s pages and NVX Ancile’s', () => {
  it('give one page one number, whichever search found it and however it was written', () => {
    const h = host();
    const native = numberSource(h, {
      url: 'https://Example.org/guide/?utm_source=x',
      title: 'Guide',
      via: 'native',
      cited: true,
    });
    const ancile = numberSource(h, {
      url: 'https://example.org/guide#intro',
      title: null,
      via: 'ancile',
      read: true,
    });
    expect(native?.n).toBe(1);
    expect(ancile).toBe(native);
    // What each knew is kept: cited by the provider, and read by NVX Ancile.
    expect(h.web?.list).toEqual([
      { n: 1, url: 'https://example.org/guide', title: 'Guide', via: 'native', cited: true, read: true },
    ]);
    const next = numberSource(h, { url: 'https://other.example/a', title: 'Other', via: 'ancile' });
    expect(next?.n).toBe(2);
  });

  it('take a title from a later sighting when the first had none', () => {
    const h = host();
    numberSource(h, { url: 'https://a.example/x', title: null, via: 'ancile' });
    numberSource(h, { url: 'https://a.example/x', title: 'X at last', via: 'native' });
    expect(h.web?.list[0]?.title).toBe('X at last');
  });

  it('refuse a page that is not on the web, and number nothing for it', () => {
    const h = host();
    expect(numberSource(h, { url: 'javascript:alert(1)', via: 'native', cited: true })).toBeNull();
    expect(h.web?.list ?? []).toEqual([]);
  });

  it('continue after the passages a notebook gave, the citations already written and the source tools’ counter', () => {
    const ref: Part = {
      type: 'citation_ref',
      marker: 6,
      chunk_id: 'c',
      source_id: 's',
      char_start: 0,
      char_end: 1,
      quote: 'q',
    };
    expect(markerFloor(host({ grounding: { trace: { hits: [{ marker: 1 }, { marker: 4 }] } } }))).toBe(4);
    expect(markerFloor(host({ parts: [ref] }))).toBe(6);
    const h = host({
      grounding: { trace: { hits: [{ marker: 1 }, { marker: 2 }] } },
      sourceTurn: { base: 2, last: 5 },
    });
    expect(numberSource(h, { url: 'https://a.example/1', via: 'ancile' })?.n).toBe(6);
    // The source tools go on from the web's number, so no number means two things.
    expect(h.sourceTurn?.last).toBe(6);
    expect(numberSource(h, { url: 'https://a.example/2', via: 'native', cited: true })?.n).toBe(7);
  });

  it('write the next marker glued to one just written, and spaced from a word', () => {
    expect(markerAfter([text('Born in 1916.')], 1)).toBe(' [1]');
    expect(markerAfter([text('Born in 1916. [1]')], 2)).toBe('[2]');
    expect(markerAfter([text('Done. ')], 3)).toBe('[3]');
    expect(markerAfter([text('Same [2]')], 2)).toBe('');
    expect(markerAfter([], 1)).toBe('[1]');
  });
});

describe('what NVX Ancile’s web tools hand the model', () => {
  const search = (results: { url: string; title: string }[], pages: unknown[] = []) => ({
    ok: true,
    result: {
      query: 'q',
      results: results.map((r) => ({ ...r, snippet: 'text' })),
      pages,
      answers: [],
      rule: 'old',
    },
  });

  it('numbers each result, and the second search carries on from the first, with one number for a page both returned', () => {
    const h = host();
    const first = numberedWebResult(
      h,
      'web_search',
      search([
        { url: 'https://a.example/1', title: 'One' },
        { url: 'https://b.example/2', title: 'Two' },
      ]),
    );
    const second = numberedWebResult(
      h,
      'web_search',
      search([
        { url: 'https://B.example/2/', title: 'Two again' },
        { url: 'https://c.example/3', title: 'Three' },
      ]),
    );
    const ns = (r: { result?: unknown }) =>
      (r.result as { results: { n: number }[] }).results.map((x) => x.n);
    expect(ns(first)).toEqual([1, 2]);
    expect(ns(second)).toEqual([2, 3]);
    expect(h.web?.list.map((s) => [s.n, s.url])).toEqual([
      [1, 'https://a.example/1'],
      [2, 'https://b.example/2'],
      [3, 'https://c.example/3'],
    ]);
    // The rule now says how to cite: by number, in square brackets, with only the numbers it was given.
    expect((first.result as { rule: string }).rule).toMatch(/square brackets, like \[2\]/);
    expect((first.result as { rule: string }).rule).toMatch(/never invent one/);
  });

  it('numbers a page the search read only when it was read, and a page read on its own', () => {
    const h = host();
    const out = numberedWebResult(
      h,
      'web_search',
      search(
        [{ url: 'https://a.example/1', title: 'One' }],
        [
          { url: 'https://a.example/1', state: 'read', title: 'One' },
          { url: 'https://blocked.example/x', state: 'robots', title: 'Blocked' },
        ],
      ),
    );
    const pages = (out.result as { pages: { n?: number }[] }).pages;
    expect(pages.map((p) => p.n)).toEqual([1, undefined]);
    expect(h.web?.list.find((s) => s.n === 1)?.read).toBe(true);
    expect(h.web?.list).toHaveLength(1);

    const page = numberedWebResult(h, 'read_page', {
      ok: true,
      result: { url: 'https://d.example/doc', state: 'read', title: 'Doc', text: 'body' },
    });
    expect(page.result).toMatchObject({ n: 2, cite: 'Cite this page as [2].' });
    const failed = numberedWebResult(h, 'read_page', {
      ok: true,
      result: { url: 'https://e.example/', state: 'needs_script', title: null },
    });
    expect(failed.result).not.toHaveProperty('n');
  });

  it('leaves other tools, failed calls and a search with no results as they were', () => {
    const h = host();
    const same = { ok: true, result: { results: [{ url: 'https://a.example/1', title: 'One' }] } };
    expect(numberedWebResult(h, 'fs_read', same)).toBe(same);
    const failed = { ok: false, result: 'The web was not searched.' };
    expect(numberedWebResult(h, 'web_search', failed)).toBe(failed);
    const none = { ok: true, result: { results: [], pages: [], answers: [], rule: 'old' } };
    expect(numberedWebResult(h, 'web_search', none)).toBe(none);
    expect(h.web).toBeUndefined();
  });
});

describe('the answer’s citations from both searches', () => {
  it('are the pages its text cites, in one list, each once, with a title and an address only', () => {
    const h = host({ parts: [text('The release is out [1], and it is faster [3][1]. Nobody disputes it.')] });
    numberSource(h, { url: 'https://a.example/1', title: 'One', via: 'ancile' });
    numberSource(h, { url: 'https://b.example/2', title: 'Two', via: 'native', cited: true });
    numberSource(h, { url: 'https://c.example/3?utm_x=1', title: 'Three', via: 'ancile', read: true });
    expect(closeWebSources(h)).toBe('');
    const refs = h.parts.filter((p) => p.type === 'citation_ref');
    expect(refs).toEqual([
      expect.objectContaining({
        marker: 1,
        source_id: 'web:https://a.example/1',
        source_title: 'One',
        quote: '',
      }),
      expect.objectContaining({ marker: 3, url: 'https://c.example/3', source_title: 'Three', quote: '' }),
    ]);
  });

  it('list the pages that were read when the text cites nothing and the provider cited nothing', () => {
    const h = host({ parts: [text('Here is what I found.')] });
    numberSource(h, { url: 'https://a.example/1', title: 'Searched only', via: 'ancile' });
    numberSource(h, { url: 'https://b.example/2', title: 'Read', via: 'ancile', read: true });
    expect(closeWebSources(h)).toBe('\n\n[2]');
    expect(h.parts.filter((p) => p.type === 'citation_ref')).toHaveLength(1);
  });

  it('are not made up out of pages that were only searched: an answer that cites none lists none', () => {
    const h = host({ parts: [text('I found nothing useful.')] });
    numberSource(h, { url: 'https://a.example/1', title: 'Searched only', via: 'ancile' });
    expect(closeWebSources(h)).toBe('');
    expect(h.parts.filter((p) => p.type === 'citation_ref')).toEqual([]);
  });

  it('ignore a marker inside code', () => {
    const h = host({ parts: [text('Use `a[1]` and see:\n\n```\nb[2]\n```\nDone.')] });
    numberSource(h, { url: 'https://a.example/1', title: 'One', via: 'native', cited: true });
    numberSource(h, { url: 'https://b.example/2', title: 'Two', via: 'native' });
    // Nothing cited in the prose, so the provider’s cited page closes the answer.
    expect(closeWebSources(h)).toBe('\n\n[1]');
  });
});
