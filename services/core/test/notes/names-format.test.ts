/**
 * NK1a item 1: a note's file name is safe on Windows and keeps the id; the file is front matter plus the
 * text, and what another program put in the front matter survives a rewrite; links are read from the text
 * (not from code) and a chip holds only its kind and id.
 */
import { describe, expect, it } from 'vitest';
import { parseNoteFile, renderNoteFile } from '../../src/notes/format';
import { extractLinks } from '../../src/notes/links';
import { folderName, idFromFileName, noteFileName } from '../../src/notes/names';

const ID = 'not_01JABCDEFGHJKMNPQRSTVWXYZ0';

describe('file names', () => {
  it('keeps the id, so the file can always be found again', () => {
    const name = noteFileName('Meeting notes', ID);
    expect(name).toBe(`meeting-notes--${ID}.md`);
    expect(idFromFileName(name)).toBe(ID);
  });

  it('never makes a name Windows refuses', () => {
    for (const title of [
      'CON',
      'nul',
      'Com1',
      'lpt9',
      'aux.txt',
      'a<b>c:d"e/f\\g|h?i*j',
      'trailing dot.',
      '  ',
      '',
      '...',
    ]) {
      const name = noteFileName(title, ID);
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what must be absent
      expect(name, title).not.toMatch(/[<>:"/\\|?*\u0000-\u001f]/);
      expect(name, title).not.toMatch(/[. ]$/);
      expect(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name), title).toBe(false);
      expect(idFromFileName(name), title).toBe(ID);
    }
  });

  it('cuts a long title so the path stays short, and still ends with the id', () => {
    const name = noteFileName('x'.repeat(500), ID);
    expect(name.length).toBeLessThanOrEqual(120);
    expect(idFromFileName(name)).toBe(ID);
  });

  it('gives titles that differ only in letter case different files, because the id differs', () => {
    const a = noteFileName('Plan', 'not_AAA');
    const b = noteFileName('plan', 'not_BBB');
    expect(a.toLowerCase()).not.toBe(b.toLowerCase());
  });

  it('makes a folder per notebook that Windows accepts', () => {
    expect(folderName('con', 'nbk_1')).not.toMatch(/^con$/i);
    expect(folderName('my-notebook', 'nbk_1')).toBe('my-notebook');
    expect(folderName('', 'nbk_1')).toBe('notebook-nbk_1');
  });

  it('does not take a name that is not ours for an id', () => {
    expect(idFromFileName('readme.md')).toBeNull();
    expect(idFromFileName('draft--not_.md')).toBeNull();
  });
});

describe('the file', () => {
  it('writes id, title, tags and times as front matter, and reads them back', () => {
    const text = renderNoteFile(
      {
        id: ID,
        title: 'Plan: "v2"',
        tags: ['a', 'b c'],
        created: '2026-11-22T00:00:00.000Z',
        updated: '2026-11-22T01:00:00.000Z',
        kind: 'human',
        pinned: true,
        from_message: null,
        inbox: false,
        extra: {},
      },
      'Body line\n',
    );
    expect(text.startsWith('---\n')).toBe(true);
    const back = parseNoteFile(text);
    expect(back.front).toMatchObject({
      id: ID,
      title: 'Plan: "v2"',
      tags: ['a', 'b c'],
      kind: 'human',
      pinned: true,
    });
    expect(back.body).toBe('Body line\n');
  });

  it('keeps front matter another program added (Obsidian aliases)', () => {
    const text = `---\nid: ${ID}\ntitle: T\naliases:\n  - other\ncssclasses: [wide]\n---\nhello`;
    const parsed = parseNoteFile(text);
    expect(parsed.front.extra).toEqual({ aliases: ['other'], cssclasses: ['wide'] });
    const again = parseNoteFile(renderNoteFile({ ...parsed.front, title: 'T2' }, parsed.body));
    expect(again.front.extra).toEqual({ aliases: ['other'], cssclasses: ['wide'] });
    expect(again.front.title).toBe('T2');
  });

  it('reads a file with no front matter as a body with nothing known about it', () => {
    const parsed = parseNoteFile('# Just text\n');
    expect(parsed.front.id).toBeNull();
    expect(parsed.body).toBe('# Just text\n');
  });

  it('reads CRLF files', () => {
    const parsed = parseNoteFile(`---\r\nid: ${ID}\r\ntitle: T\r\n---\r\nline\r\n`);
    expect(parsed.front.id).toBe(ID);
    expect(parsed.body).toBe('line\r\n');
  });
});

describe('links', () => {
  it('reads [[Title]], [[Title|alias]] and kind chips, once each', () => {
    const links = extractLinks(
      'See [[Plan]] and [[Plan|the plan]] and [[Other#Part]], also [[thread:thr_1]] [[source:src_9]] [[note:not_7]] [[task:t1]] [[pr:o/r#12]] [[thread:thr_1]].',
    );
    expect(links).toEqual([
      { kind: 'note', id: null, text: 'Plan' },
      { kind: 'note', id: null, text: 'Other' },
      { kind: 'thread', id: 'thr_1', text: 'thread:thr_1' },
      { kind: 'source', id: 'src_9', text: 'source:src_9' },
      { kind: 'note', id: 'not_7', text: 'note:not_7' },
      { kind: 'task', id: 't1', text: 'task:t1' },
      { kind: 'pr', id: 'o/r#12', text: 'pr:o/r#12' },
    ]);
  });

  it('ignores links inside code', () => {
    expect(extractLinks('```\n[[Hidden]]\n```\nand `[[Also hidden]]` but [[Seen]]')).toEqual([
      { kind: 'note', id: null, text: 'Seen' },
    ]);
  });
});
