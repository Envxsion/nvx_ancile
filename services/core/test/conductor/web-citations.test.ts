/**
 * ------------------------------------------------------------------
 *  Title    |  A web page and a notebook's passage in one answer
 *  Ref      |  NW1 · conductor/citations.ts · docs/search.md (One list of sources)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  When an answer cites both a notebook's passages and a
 *           |  page on the web, the checks that hold the answer to its
 *           |  passages keep the web citations (their numbers come
 *           |  after the passages' and are valid), still remove a
 *           |  number that names nothing, and do not count a page as
 *           |  the grounding the seal vouches for. Earlier answers
 *           |  name a web page by its title, like a passage.
 * ------------------------------------------------------------------
 */

import type { Part, RetrievalTrace } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { applyCitations, citedForHistory, labelsOfRefs } from '../../src/conductor/citations';

const trace = (): RetrievalTrace => ({
  query: 'pump seal',
  notebook_id: 'nbk_1',
  mode: 'hybrid',
  embedder: null,
  ms: 1,
  hits: [
    {
      marker: 1,
      kind: 'chunk',
      chunk_id: 'chk_1',
      source_id: 'src_1',
      source_title: 'Pump manual',
      page: 4,
      score: 1,
      rerank_score: null,
      ranks: { vector: null, text: null },
      cited: false,
    },
  ],
  invalid_markers: 0,
  grounded: false,
});
const spans = () => new Map([[1, { char_start: 0, char_end: 22, text: 'Replace the seal yearly.' }]]);

const web = (marker: number, url: string, title: string): Part => ({
  type: 'citation_ref',
  marker,
  chunk_id: `web:${url}`,
  source_id: `web:${url}`,
  char_start: 0,
  char_end: 0,
  quote: '',
  source_title: title,
  url,
});
const textOf = (parts: Part[]) => parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('');

describe('applyCitations with a page from the web', () => {
  it('keeps the web citation and its marker beside the passage’s, and still strips a number that names nothing', () => {
    const parts: Part[] = [
      { type: 'text', text: 'The seal is replaced yearly [1]. Postgres 18 is out [2][7].' },
      web(2, 'https://www.postgresql.org/about/news/18', 'PostgreSQL 18 released'),
    ];
    const out = applyCitations(parts, trace(), spans());
    expect(textOf(out.parts)).toBe('The seal is replaced yearly [1]. Postgres 18 is out [2].');
    expect(out.trace.invalid_markers).toBe(1);
    const refs = out.parts.filter((p) => p.type === 'citation_ref');
    expect(refs.map((r) => [r.marker, r.source_id])).toEqual([
      [1, 'src_1'],
      [2, 'web:https://www.postgresql.org/about/news/18'],
    ]);
    expect(refs[1]).toMatchObject({ url: 'https://www.postgresql.org/about/news/18', quote: '' });
    // The notebook's hit is marked cited; the web page is not one of the trace's hits.
    expect(out.trace.hits.map((h) => [h.marker, h.cited])).toEqual([[1, true]]);
  });

  it('keeps a web citation when the answer cites no passage at all', () => {
    const parts: Part[] = [{ type: 'text', text: 'It is out [2].' }, web(2, 'https://a.example/x', 'X')];
    const out = applyCitations(parts, trace(), spans());
    expect(textOf(out.parts)).toBe('It is out [2].');
    expect(out.parts.filter((p) => p.type === 'citation_ref')).toHaveLength(1);
  });

  it('is grounded only when every paragraph cites a passage: a page does not count for the seal', () => {
    const page = web(2, 'https://a.example/x', 'X');
    const onlyPage = applyCitations(
      [
        {
          type: 'text',
          text: 'The seal is replaced yearly every twelve months [1].\n\nPostgres 18 is out, and it is much faster than 17 [2].',
        },
        page,
      ],
      trace(),
      spans(),
    );
    expect(onlyPage.trace.grounded).toBe(false);
    const both = applyCitations(
      [
        {
          type: 'text',
          text: 'The seal is replaced yearly every twelve months [1][2].\n\nThe pump manual says the same about the seal clip [1].',
        },
        page,
      ],
      trace(),
      spans(),
    );
    expect(both.trace.grounded).toBe(true);
  });
});

describe('an earlier answer that cited a page on the web', () => {
  it('is read by a later turn with the page’s title in place of the number', () => {
    const parts: Part[] = [
      { type: 'text', text: 'Postgres 18 is out [3].' },
      web(3, 'https://www.postgresql.org/about/news/18', 'PostgreSQL 18 released'),
    ];
    expect(labelsOfRefs(parts).get(3)).toBe('[PostgreSQL 18 released]');
    expect(textOf(citedForHistory(parts))).toBe('Postgres 18 is out [PostgreSQL 18 released].');
  });
});
