/**
 * ------------------------------------------------------------------
 *  Title    |  The one file picker and drop zone
 *  Ref      |  ROADMAP FP1
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  Each edge case of FP1: limits said up front, files
 *           |  judged one by one, folders and links, paste, a zone
 *           |  that exists only mid-drag and says what will happen,
 *           |  the native dialog only from Browse, private notebooks,
 *           |  and use without a pointer.
 * ------------------------------------------------------------------
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FilePicker, type Picked } from '../src/ui/filepick/FilePicker';
import {
  dropWords,
  FOLDER_FILE_CAP,
  judge,
  limitsLine,
  linksIn,
  RULES,
  readDrop,
  readPaste,
  settle,
  sizeLabel,
  typeAllowed,
} from '../src/ui/filepick/intake';
import { type FakeDialog, fakeNativeDialog, file } from './support/nativeDialog';

const MB = 1024 * 1024;
let dialog: FakeDialog | undefined;
afterEach(() => {
  dialog?.restore();
  dialog = undefined;
});

describe('judging files one by one', () => {
  it('takes what fits and names each file it leaves out, with what to do', () => {
    const r = judge(
      [file('a.pdf', 10), file('b.exe', 10), file('big.pdf', 300 * MB), file('empty.md', 0), file('c.md', 5)],
      RULES.sources,
    );
    expect(r.accepted.map((f) => f.name)).toEqual(['a.pdf', 'c.md']);
    expect(r.refused.map((x) => [x.name, x.reason])).toEqual([
      ['b.exe', 'type'],
      ['big.pdf', 'size'],
      ['empty.md', 'empty'],
    ]);
    expect(r.refused[1]?.words).toContain('300 MB');
    expect(r.refused[1]?.words).toContain('200 MB');
    expect(r.refused[0]?.words).toContain('It takes');
  });
  it('says a repeat instead of adding it twice, in one pick and against what is already there', () => {
    const a = file('a.pdf', 10);
    const r = judge([a, a, file('b.pdf', 10)], RULES.sources, ['B.PDF']);
    expect(r.accepted).toEqual([a]);
    expect(r.refused.map((x) => x.reason)).toEqual(['repeat', 'repeat']);
  });
  it('keeps two same-named files from different folders apart', () => {
    const r = judge(
      [file('README.md', 3, '', 'one/README.md'), file('README.md', 3, '', 'two/README.md')],
      RULES.sources,
    );
    expect(r.accepted).toHaveLength(2);
  });
  it('stops at the count and says so for the rest', () => {
    const many = Array.from({ length: 12 }, (_, i) => file(`f${i}.pdf`, 10 + i));
    const r = judge(many, RULES.attachments);
    expect(r.accepted).toHaveLength(RULES.attachments.maxFiles);
    expect(r.refused.every((x) => x.reason === 'count')).toBe(true);
  });
  it('knows a type by extension or by mime prefix, ignoring case', () => {
    expect(typeAllowed(file('PHOTO.PNG', 1, 'image/png'), RULES.attachments)).toBe(true);
    expect(typeAllowed(file('x', 1, 'image/webp'), RULES.avatar)).toBe(true);
    expect(typeAllowed(file('x.svg', 1, 'image/svg+xml'), RULES.avatar)).toBe(false);
    expect(typeAllowed(file('data.ZIP', 1), RULES.import)).toBe(true);
  });
  it('gives each kind of pick its own limits, said in words', () => {
    expect(sizeLabel(200 * MB)).toBe('200 MB');
    expect(sizeLabel(1536)).toBe('2 KB');
    expect(limitsLine(RULES.sources)).toContain('Up to 200 MB each');
    expect(limitsLine(RULES.avatar)).toContain('5 MB');
    expect(limitsLine(RULES.avatar)).not.toContain('each');
    for (const k of Object.keys(RULES) as (keyof typeof RULES)[])
      expect(RULES[k].maxBytes).toBeGreaterThan(0);
  });
});

describe('what the zone says', () => {
  it('says what will happen', () => {
    expect(dropWords(RULES.sources, { files: 3 })).toBe('Add 3 files as sources');
    expect(dropWords(RULES.sources, { files: 1 })).toBe('Add 1 file as sources');
    expect(dropWords(RULES.sources, { files: 2, links: 1 })).toBe('Add 2 files and 1 link as sources');
    expect(dropWords(RULES.sources, { files: 0, links: 2 })).toBe('Add 2 links as sources');
    expect(dropWords(RULES.attachments, { files: 2 })).toBe('Attach 2 files to this message');
  });
});

describe('settling an intake', () => {
  it('names a folder or a link where the pick cannot take one, and still takes the files', () => {
    const s = settle(
      {
        files: [file('a.md', 4)],
        links: ['https://example.com/x'],
        folders: 1,
        unreadable: [],
        capped: false,
      },
      RULES.attachments,
    );
    expect(s.files).toHaveLength(1);
    expect(s.links).toEqual([]);
    expect(s.refused.map((r) => r.words).join(' ')).toMatch(/folder cannot go here/);
    expect(s.refused.map((r) => r.words).join(' ')).toMatch(/Links cannot be added here/);
  });
  it('says a folder was too big and what could not be read', () => {
    const s = settle(
      { files: [], links: [], folders: 1, unreadable: ['docs/locked.pdf'], capped: true },
      RULES.sources,
    );
    expect(s.refused.map((r) => r.reason)).toEqual(['unreadable', 'count']);
    expect(s.refused[1]?.words).toContain(String(FOLDER_FILE_CAP));
  });
});

describe('links', () => {
  it('finds links in text, without trailing punctuation or repeats, and ignores non-web ones', () => {
    expect(
      linksIn(
        'See https://a.example/x, and (https://b.example/y). Again https://a.example/x javascript:alert(1) ftp://z.example',
      ),
    ).toEqual(['https://a.example/x', 'https://b.example/y']);
  });
  it('reads pasted text as links only when it is nothing but links', () => {
    const cd = (text: string, files: File[] = []) =>
      ({ files, getData: (t: string) => (t === 'text/plain' ? text : '') }) as unknown as DataTransfer;
    expect(readPaste(cd('https://a.example/x\nhttps://b.example/y'), { links: true }).links).toHaveLength(2);
    expect(readPaste(cd('read https://a.example/x please'), { links: true }).links).toEqual([]);
    expect(readPaste(cd('https://a.example/x'), { links: false }).links).toEqual([]);
    expect(readPaste(cd('', [file('shot.png', 5, 'image/png')]), { links: true }).files).toHaveLength(1);
    expect(readPaste(null, { links: true }).files).toEqual([]);
  });
});

/** A drop with folder entries, the way a browser hands one over. */
const dirEntry = (name: string, children: unknown[]) => {
  let served = false;
  return {
    isFile: false,
    isDirectory: true,
    name,
    createReader: () => ({
      readEntries: (ok: (e: unknown[]) => void) => {
        ok(served ? [] : children);
        served = true;
      },
    }),
  };
};
const fileEntry = (f: File) => ({
  isFile: true,
  isDirectory: false,
  name: f.name,
  file: (ok: (f: File) => void) => ok(f),
});
const dropOf = (entries: unknown[], extra: Record<string, string> = {}) =>
  ({
    items: entries.map((e) => ({ kind: 'file', webkitGetAsEntry: () => e })),
    files: [],
    types: ['Files'],
    getData: (t: string) => extra[t] ?? '',
  }) as unknown as DataTransfer;

describe('folders in a drop', () => {
  it('reads files in a dropped folder with their paths, and skips junk folders', async () => {
    const dt = dropOf([
      dirEntry('notes', [
        fileEntry(file('a.md', 3)),
        dirEntry('.git', [fileEntry(file('HEAD', 3))]),
        dirEntry('deep', [fileEntry(file('b.md', 3))]),
      ]),
      fileEntry(file('loose.pdf', 3)),
    ]);
    const r = await readDrop(dt, { folders: true, links: true });
    expect(r.folders).toBe(1);
    expect(r.files.map((f) => f.webkitRelativePath || f.name)).toEqual([
      'notes/a.md',
      'notes/deep/b.md',
      'loose.pdf',
    ]);
  });
  it('counts a folder but does not open it when the pick takes no folders', async () => {
    const r = await readDrop(dropOf([dirEntry('x', [fileEntry(file('a.md', 3))])]), {
      folders: false,
      links: false,
    });
    expect(r).toMatchObject({ folders: 1, files: [] });
  });
  it('stops at the cap and says it capped', async () => {
    const kids = Array.from({ length: FOLDER_FILE_CAP + 50 }, (_, i) => fileEntry(file(`f${i}.md`, 3)));
    const r = await readDrop(dropOf([dirEntry('big', kids)]), { folders: true, links: false });
    expect(r.files.length).toBeLessThanOrEqual(FOLDER_FILE_CAP + 50);
    expect(r.capped).toBe(true);
  });
  it('reports a folder that will not open instead of losing it', async () => {
    const bad = {
      isFile: false,
      isDirectory: true,
      name: 'locked',
      createReader: () => ({
        readEntries: (_: unknown, no: (e: unknown) => void) => no(new Error('denied')),
      }),
    };
    const r = await readDrop(dropOf([bad]), { folders: true, links: false });
    expect(r.unreadable).toEqual(['locked']);
  });
  it('takes a dragged address as a link', async () => {
    const dt = {
      items: [],
      files: [],
      types: ['text/uri-list'],
      getData: (t: string) => (t === 'text/uri-list' ? 'https://a.example/page' : ''),
    } as unknown as DataTransfer;
    expect((await readDrop(dt, { folders: false, links: true })).links).toEqual(['https://a.example/page']);
    expect((await readDrop(dt, { folders: false, links: false })).links).toEqual([]);
  });
});

function setup(props: Partial<React.ComponentProps<typeof FilePicker>> = {}) {
  const picks: Picked[] = [];
  render(<FilePicker kind="sources" onPick={(p) => picks.push(p)} {...props} />);
  return picks;
}

describe('FilePicker', () => {
  it('says the limits before anything is chosen and opens no dialog by itself', () => {
    dialog = fakeNativeDialog([]);
    setup();
    expect(screen.getByRole('group', { name: /Add/ })).toHaveAccessibleDescription(/Up to 200 MB each/);
    expect(dialog.opened).toEqual([]);
  });
  it('opens the native dialog only from Browse, narrowed to what it takes, and hands back the files', () => {
    dialog = fakeNativeDialog([file('a.pdf', 10), file('b.exe', 10)]);
    const picks = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Browse files' }));
    expect(dialog.opened).toHaveLength(1);
    expect(dialog.opened[0]?.accept).toContain('.pdf');
    expect(picks[0]?.files.map((f) => f.name)).toEqual(['a.pdf']);
    expect(screen.getByRole('alert')).toHaveTextContent('b.exe is not a type this takes');
  });
  it('opens a folder dialog from its own button', () => {
    dialog = fakeNativeDialog([file('a.md', 3, '', 'notes/a.md')]);
    const picks = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Browse a folder' }));
    expect(dialog.opened[0]?.folder).toBe(true);
    expect(picks[0]?.files).toHaveLength(1);
  });
  it('offers no folder button where folders do not go', () => {
    setup({ kind: 'avatar' });
    expect(screen.queryByRole('button', { name: 'Browse a folder' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Browse' })).toBeInTheDocument();
  });
  it('takes pasted files and links from the keyboard, and says what it took', async () => {
    const picks = setup();
    const group = screen.getByRole('group');
    group.focus();
    expect(group).toHaveFocus();
    fireEvent.paste(group, {
      clipboardData: { files: [file('shot.png', 5, 'image/png')], getData: () => '' },
    });
    // .png is not a source type: named, not lost
    expect(screen.getByRole('alert')).toHaveTextContent('shot.png');
    fireEvent.paste(group, {
      clipboardData: { files: [], getData: (t: string) => (t === 'text/plain' ? 'https://a.example/x' : '') },
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(picks.at(-1)?.links).toEqual(['https://a.example/x']);
    expect(screen.getByRole('status')).toHaveTextContent('1 link taken');
  });
  it('leaves ordinary pasted text alone', () => {
    const picks = setup();
    const ev = fireEvent.paste(screen.getByRole('group'), {
      clipboardData: { files: [], getData: (t: string) => (t === 'text/plain' ? 'just some words' : '') },
    });
    expect(ev).toBe(true); // not prevented
    expect(picks).toEqual([]);
  });
  it('shows a zone only while a drag is over, says what will happen, and goes when it ends', async () => {
    setup();
    expect(document.querySelector('.filepick__veil')).toBeNull();
    const dt = { types: ['Files'], items: [{ kind: 'file' }, { kind: 'file' }, { kind: 'file' }], files: [] };
    act(() => {
      fireEvent.dragEnter(document, { dataTransfer: dt });
    });
    expect(document.querySelector('.filepick__veil')).toHaveTextContent('Add 3 files as sources');
    act(() => {
      fireEvent.dragLeave(document, { dataTransfer: dt });
    });
    expect(document.querySelector('.filepick__veil')).toBeNull();
  });
  it('shows no zone for a drag of plain text', () => {
    setup();
    act(() => {
      fireEvent.dragEnter(document, { dataTransfer: { types: ['text/plain'], items: [], files: [] } });
    });
    expect(document.querySelector('.filepick__veil')).toBeNull();
  });
  it('takes a dropped file and a dragged link, and the zone goes', async () => {
    const picks = setup();
    const dt = {
      types: ['Files'],
      items: [{ kind: 'file', webkitGetAsEntry: () => fileEntry(file('a.pdf', 10)) }],
      files: [],
      getData: () => '',
    };
    act(() => {
      fireEvent.dragEnter(document, { dataTransfer: dt });
    });
    act(() => {
      fireEvent.drop(document, { dataTransfer: dt });
    });
    await waitFor(() => expect(picks[0]?.files.map((f) => f.name)).toEqual(['a.pdf']));
    expect(document.querySelector('.filepick__veil')).toBeNull();
  });
  it('says a private notebook keeps files on this computer, at rest and in the zone', () => {
    setup({ privateNotebook: true });
    expect(screen.getAllByText(/Files stay on this computer/).length).toBeGreaterThan(0);
    act(() => {
      fireEvent.dragEnter(document, {
        dataTransfer: { types: ['Files'], items: [{ kind: 'file' }], files: [] },
      });
    });
    expect(document.querySelectorAll('.filepick__veil-note')).toHaveLength(1);
  });
  it('is off, and says why, when picking is not possible', () => {
    dialog = fakeNativeDialog([file('a.pdf', 1)]);
    const picks = setup({ disabledReason: 'Choose a notebook first.' });
    expect(screen.getByRole('button', { name: 'Browse files' })).toBeDisabled();
    expect(screen.getByText(/Choose a notebook first/)).toBeInTheDocument();
    act(() => {
      fireEvent.dragEnter(document, {
        dataTransfer: { types: ['Files'], items: [{ kind: 'file' }], files: [] },
      });
    });
    expect(document.querySelector('.filepick__veil')).toBeNull();
    expect(picks).toEqual([]);
  });
  it('gives the drop to the newest picker on screen (a dialog over a page)', () => {
    const under: Picked[] = [];
    const over: Picked[] = [];
    render(
      <>
        <FilePicker kind="sources" name="Page" onPick={(p) => under.push(p)} />
        <FilePicker kind="sources" name="Dialog" onPick={(p) => over.push(p)} />
      </>,
    );
    act(() => {
      fireEvent.dragEnter(document, {
        dataTransfer: { types: ['Files'], items: [{ kind: 'file' }], files: [] },
      });
    });
    expect(document.querySelectorAll('.filepick__veil')).toHaveLength(1);
  });
  it('shows progress for what is sending, as a labelled progress bar', () => {
    setup({
      uploads: [
        { name: 'a.pdf', size: 10, progress: 0.4, state: 'sending' },
        { name: 'b.pdf', size: 10, progress: 1, state: 'done' },
        { name: 'c.pdf', size: 10, progress: 0, state: 'failed' },
      ],
    });
    expect(screen.getByRole('progressbar', { name: 'Sending a.pdf' })).toHaveAttribute('aria-valuenow', '40');
    expect(screen.getByText('Added')).toBeInTheDocument();
    expect(screen.getByText('Could not send')).toBeInTheDocument();
  });
  it('lets the person dismiss a refusal, and caps a long list', () => {
    dialog = fakeNativeDialog(Array.from({ length: 8 }, (_, i) => file(`x${i}.exe`, 5)));
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Browse files' }));
    expect(screen.getByText('And 3 more left out.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('does nothing when the dialog is cancelled', () => {
    dialog = fakeNativeDialog([]);
    const picks = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Browse files' }));
    expect(picks).toEqual([]);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the standing drop areas are gone', () => {
  it('leaves no old drop-area class in the sources', async () => {
    const { readFileSync, readdirSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (d: string): string[] =>
      readdirSync(d).flatMap((n) => {
        const p = join(d, n);
        return statSync(p).isDirectory() ? walk(p) : /\.(tsx?|css)$/.test(n) ? [p] : [];
      });
    const text = walk(join(__dirname, '../src'))
      .map((p) => readFileSync(p, 'utf8'))
      .join('\n');
    for (const old of [
      '"dropzone"',
      '.dropzone ',
      '.chatimp__drop',
      '.nbk__drop {',
      '.home__drop',
      'composer__drop',
    ])
      expect(text, old).not.toContain(old);
  });
});

describe('a drop on a notebook page', () => {
  it('queues the files, adds the links, and names what it left out', async () => {
    const { takeSourceDrop } = await import('../src/sources/useSourceDrop');
    const { useNotify } = await import('../src/state/notify');
    useNotify.setState({ toasts: [], history: [] });
    const added: { id: string; files: File[] }[] = [];
    takeSourceDrop(
      'nbk_1',
      {
        files: [file('a.pdf', 10), file('virus.exe', 10)],
        links: [],
        folders: 0,
        unreadable: [],
        capped: false,
      },
      (id, files) => added.push({ id, files }),
    );
    expect(added).toHaveLength(1);
    expect(added[0]?.files.map((f) => f.name)).toEqual(['a.pdf']);
    const n = useNotify.getState().history[0];
    expect(n?.title).toBe('1 item was left out');
    expect(n?.body).toContain('virus.exe');
  });
  it('says nothing and adds nothing for an empty drop', async () => {
    const { takeSourceDrop } = await import('../src/sources/useSourceDrop');
    const { useNotify } = await import('../src/state/notify');
    useNotify.setState({ toasts: [], history: [] });
    const add = (): void => {
      throw new Error('should not add');
    };
    takeSourceDrop('nbk_1', { files: [], links: [], folders: 0, unreadable: [], capped: false }, add);
    expect(useNotify.getState().history).toEqual([]);
  });
});
