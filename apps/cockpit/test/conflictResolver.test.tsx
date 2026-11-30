/**
 * ------------------------------------------------------------------
 *  Title    |  Side-by-side conflict resolution (RP1bc item 3)
 *  Ref      |  RP1bc · docs/repos.md
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  A merge that stopped offers Resolve conflicts; the
 *           |  dialog lists the files, shows both sides of every part
 *           |  next to each other, takes Keep mine, theirs, both or
 *           |  your own text, and sends nothing until Continue, which
 *           |  waits for every part of every file. A binary file or
 *           |  one deleted on a side takes a whole side. A rebase that
 *           |  stops again starts on the next commit's files.
 *  How      |  The components against a stood-in Core: the calls are
 *           |  the ones services/core/src/repos answers (tested there
 *           |  against real git).
 * ------------------------------------------------------------------
 */

import type { ConflictFile, ConflictList, ConflictSuggestion, RepoStatus } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { progress, resolutionsOf } from '../src/repos/ConflictResolver';
import { OperationNote } from '../src/repos/OperationNote';
import { useRepoRun } from '../src/repos/run';

const get = api.get as unknown as ReturnType<typeof vi.fn>;
const post = api.post as unknown as ReturnType<typeof vi.fn>;

const status = (over: Partial<RepoStatus> = {}): RepoStatus => ({
  branch: 'main',
  head: 'abc1234',
  upstream: null,
  ahead: 0,
  behind: 0,
  files: [{ path: 'a.txt', staged: 'U', unstaged: 'U' }],
  operation: 'merge',
  remotes: [],
  github: null,
  checked_at: '2026-11-22T00:00:00.000Z',
  ...over,
});

const aFile = (over: Partial<ConflictFile> = {}): ConflictFile => ({
  path: 'a.txt',
  digest: 'dig-a',
  mine: 'main',
  theirs: 'side',
  eol: 'lf',
  parts: 2,
  segments: [
    { kind: 'text', lines: ['one'] },
    { kind: 'conflict', index: 0, mine: ['two (main)'], theirs: ['two (side)'], base: null },
    { kind: 'text', lines: ['three', 'four', 'five'] },
    { kind: 'conflict', index: 1, mine: ['eight (main)', 'eight b'], theirs: [], base: null },
    { kind: 'text', lines: ['nine'] },
  ],
  ...over,
});
const list = (over: Partial<ConflictList> = {}): ConflictList => ({
  operation: 'merge',
  mine: 'main',
  theirs: 'side',
  files: [{ path: 'a.txt', kind: 'both_changed', text: true, parts: 2, by_hand: false }],
  ...over,
});

/** Core's answers: the longest matching path wins. */
let answers: Record<string, unknown>;
beforeEach(() => {
  queryClient.clear();
  answers = {};
  get.mockReset();
  post.mockReset();
  get.mockImplementation(async (path: string) => {
    const keys = Object.keys(answers)
      .filter((k) => path.startsWith(k))
      .sort((a, b) => b.length - a.length);
    return keys[0] ? answers[keys[0]] : { items: [] };
  });
  post.mockResolvedValue({ ok: true, output: '' });
});
afterEach(() => cleanup());

function Note({ s = status() }: { s?: RepoStatus }) {
  const { busy, run, dialog } = useRepoRun('repo_1');
  return (
    <>
      <OperationNote status={s} busy={busy} run={run} repoId="repo_1" />
      {dialog}
    </>
  );
}
const wrap = (ui = <Note />) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

const posts = () =>
  post.mock.calls.filter((c) => c[0] === '/repos/repo_1/actions').map((c) => c[1] as Record<string, unknown>);

async function openIt() {
  fireEvent.click(await screen.findByRole('button', { name: 'Resolve conflicts' }));
  return screen.findByRole('dialog');
}
const keep = (dialog: HTMLElement, part: number, label: string) => {
  const group = within(dialog).getByRole('radiogroup', { name: `What to keep for part ${part}` });
  fireEvent.click(within(group).getByRole('radio', { name: label }));
};

describe('the way in', () => {
  it('offers Resolve conflicts and Abort on a stopped merge, and only Abort when there is no repository id', async () => {
    answers['/repos/repo_1/conflicts'] = list();
    wrap();
    expect(screen.getByText(/Merge stopped: 1 file has conflicts/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resolve conflicts' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Abort merge' })).toBeInTheDocument();
    cleanup();
    const Old = () => {
      const { busy, run } = useRepoRun('repo_1');
      return <OperationNote status={status()} busy={busy} run={run} />;
    };
    wrap(<Old />);
    expect(screen.queryByRole('button', { name: 'Resolve conflicts' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Abort merge' })).toBeInTheDocument();
  });

  it('says a rebase stopped, in its own words, and aborts it', async () => {
    wrap(<Note s={status({ operation: 'rebase' })} />);
    expect(screen.getByText(/A rebase stopped: 1 file has conflicts/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Abort rebase' }));
    await waitFor(() => expect(posts().at(-1)).toEqual({ op: 'merge_abort' }));
  });

  it('shows nothing at all when nothing is half done', () => {
    const { container } = wrap(<Note s={status({ operation: null, files: [] })} />);
    expect(container.querySelector('.repo__merging')).toBeNull();
  });
});

describe('the two sides, part by part', () => {
  beforeEach(() => {
    answers['/repos/repo_1/conflicts/file'] = aFile();
    answers['/repos/repo_1/conflicts'] = list();
  });

  it('shows mine and theirs next to each other for every part, with a little of the text around', async () => {
    wrap();
    const d = await openIt();
    const part1 = await within(d).findByRole('region', { name: /Part 1 of 2/ });
    expect(
      within(within(part1).getByText(/Mine/).parentElement as HTMLElement).getByText('two (main)'),
    ).toBeInTheDocument();
    expect(
      within(within(part1).getByText(/Theirs/).parentElement as HTMLElement).getByText('two (side)'),
    ).toBeInTheDocument();
    expect(within(part1).getByText('one')).toBeInTheDocument();
    // The side named for the branch you are on, and the one coming in.
    expect(within(part1).getByText('Mine · main')).toBeInTheDocument();
    expect(within(part1).getByText('Theirs · side')).toBeInTheDocument();
    // A side that has nothing in this part says so.
    const part2 = within(d).getByRole('region', { name: /Part 2 of 2/ });
    expect(within(part2).getByText('(nothing)')).toBeInTheDocument();
  });

  it('sends nothing until Continue, and Continue waits for every part', async () => {
    wrap();
    const d = await openIt();
    await within(d).findByRole('region', { name: /Part 1 of 2/ });
    const cont = within(d).getByRole('button', { name: 'Finish merge' });
    expect(cont).toBeDisabled();
    expect(within(d).getByRole('status', { name: '' })).toHaveTextContent('0 of 2 chosen');
    keep(d, 1, 'Keep mine');
    expect(within(d).getByText('1 of 2 chosen')).toBeInTheDocument();
    expect(cont).toBeDisabled();
    expect(posts()).toEqual([]);
    keep(d, 2, 'Keep both');
    expect(within(d).getByText('2 of 2 chosen')).toBeInTheDocument();
    expect(cont).toBeEnabled();
    // Still nothing sent.
    expect(posts()).toEqual([]);
    fireEvent.click(cont);
    await waitFor(() =>
      expect(posts()).toEqual([
        {
          op: 'merge_continue',
          resolutions: [
            {
              path: 'a.txt',
              digest: 'dig-a',
              parts: [
                { part: 0, take: 'mine' },
                { part: 1, take: 'both' },
              ],
            },
          ],
        },
      ]),
    );
    // Done: the dialog closes.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('takes your own text for a part, starting from mine', async () => {
    wrap();
    const d = await openIt();
    await within(d).findByRole('region', { name: /Part 1 of 2/ });
    keep(d, 1, 'Edit');
    const box = within(d).getByRole('textbox', { name: 'Your text for part 1' }) as HTMLTextAreaElement;
    expect(box.value).toBe('two (main)');
    fireEvent.change(box, { target: { value: 'two (my own)\nand more' } });
    keep(d, 2, 'Keep theirs');
    fireEvent.click(within(d).getByRole('button', { name: 'Finish merge' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect((posts()[0] as { resolutions: { parts: unknown[] }[] }).resolutions[0]?.parts).toEqual([
      { part: 0, take: 'edit', text: 'two (my own)\nand more' },
      { part: 1, take: 'theirs' },
    ]);
  });

  it('closing sends nothing and keeps the file as it was', async () => {
    wrap();
    const d = await openIt();
    await within(d).findByRole('region', { name: /Part 1 of 2/ });
    keep(d, 1, 'Keep theirs');
    fireEvent.click(within(d).getByRole('button', { name: 'Resolve later' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts()).toEqual([]);
  });
});

describe('files that go whole', () => {
  it('a binary file asks for a whole side, and a file deleted on a side says so', async () => {
    answers['/repos/repo_1/conflicts'] = list({
      files: [
        { path: 'img.bin', kind: 'both_changed', text: false, parts: null, by_hand: false },
        { path: 'drop.txt', kind: 'deleted_by_theirs', text: false, parts: null, by_hand: false },
        { path: 'fixed.txt', kind: 'both_changed', text: true, parts: 0, by_hand: true },
      ],
    });
    wrap(<Note s={status({ files: [{ path: 'img.bin', staged: 'U', unstaged: 'U' }] })} />);
    const d = await openIt();
    const files = await within(d).findByRole('list', { name: 'Files in conflict' });
    expect(within(files).getAllByRole('listitem')).toHaveLength(3);
    // First: the binary one.
    expect(within(d).getByText(/binary, or too large/)).toBeInTheDocument();
    fireEvent.click(within(d).getByRole('radio', { name: 'Keep theirs (side)' }));
    fireEvent.click(within(files).getByRole('button', { name: /drop\.txt/ }));
    expect(within(d).getByText(/The other side deleted this file/)).toBeInTheDocument();
    fireEvent.click(within(d).getByRole('radio', { name: 'Keep it deleted (side)' }));
    fireEvent.click(within(files).getByRole('button', { name: /fixed\.txt/ }));
    expect(within(d).getByText(/No conflict markers are left/)).toBeInTheDocument();
    const cont = within(d).getByRole('button', { name: 'Finish merge' });
    expect(cont).toBeDisabled();
    fireEvent.click(within(d).getByRole('radio', { name: 'Keep what is in the folder' }));
    expect(cont).toBeEnabled();
    fireEvent.click(cont);
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual({
      op: 'merge_continue',
      resolutions: [
        { path: 'img.bin', whole: 'theirs' },
        { path: 'drop.txt', whole: 'theirs' },
        { path: 'fixed.txt', whole: 'folder' },
      ],
    });
  });
});

describe('more than one file, and a rebase that stops again', () => {
  it('lists the files with how many parts are chosen in each, and switches between them', async () => {
    answers['/repos/repo_1/conflicts/file?path=a.txt'] = aFile();
    answers['/repos/repo_1/conflicts/file?path=b.txt'] = aFile({
      path: 'b.txt',
      digest: 'dig-b',
      parts: 1,
      segments: [{ kind: 'conflict', index: 0, mine: ['b mine'], theirs: ['b theirs'], base: null }],
    });
    answers['/repos/repo_1/conflicts'] = list({
      files: [
        { path: 'a.txt', kind: 'both_changed', text: true, parts: 2, by_hand: false },
        { path: 'b.txt', kind: 'both_changed', text: true, parts: 1, by_hand: false },
      ],
    });
    wrap();
    const d = await openIt();
    const files = await within(d).findByRole('list', { name: 'Files in conflict' });
    expect(within(files).getByRole('button', { name: /a\.txt/ })).toHaveTextContent('0/2');
    keep(d, 1, 'Keep mine');
    expect(within(files).getByRole('button', { name: /a\.txt/ })).toHaveTextContent('1/2');
    fireEvent.click(within(files).getByRole('button', { name: /b\.txt/ }));
    expect(await within(d).findByText('b theirs')).toBeInTheDocument();
    keep(d, 1, 'Keep theirs');
    expect(within(d).getByText('2 of 3 chosen')).toBeInTheDocument();
    expect(within(d).getByRole('button', { name: 'Finish merge' })).toBeDisabled();
  });

  it('starts on the next commit’s files when a rebase stops again, and keeps the dialog open', async () => {
    answers['/repos/repo_1/conflicts/file'] = aFile({ parts: 1, segments: [aFile().segments[1] as never] });
    answers['/repos/repo_1/conflicts'] = list({
      operation: 'rebase',
      files: [{ path: 'a.txt', kind: 'both_changed', text: true, parts: 1, by_hand: false }],
    });
    post.mockResolvedValue({ ok: true, output: '', conflicts: ['a.txt'] });
    wrap(<Note s={status({ operation: 'rebase' })} />);
    const d = await openIt();
    await within(d).findByRole('region', { name: /Part 1 of 1/ });
    keep(d, 1, 'Keep mine');
    const before = get.mock.calls.filter((c) => c[0] === '/repos/repo_1/conflicts').length;
    fireEvent.click(within(d).getByRole('button', { name: 'Continue rebase' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    // The dialog stays, its choices are cleared and the list is asked for again.
    await waitFor(() =>
      expect(get.mock.calls.filter((c) => c[0] === '/repos/repo_1/conflicts').length).toBeGreaterThan(before),
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await waitFor(() =>
      expect(within(screen.getByRole('dialog')).getByText('0 of 1 chosen')).toBeInTheDocument(),
    );
  });
});

describe('a model’s suggestion', () => {
  const advice = (over: Partial<ConflictSuggestion> = {}): ConflictSuggestion => ({
    available: true,
    reason: null,
    model: 'claude-test',
    local: false,
    parts: [
      { part: 0, take: 'theirs', reason: 'The other side is the newer wording.' },
      { part: 1, take: 'both', reason: 'Both <b>lines</b> are wanted.' },
    ],
    ...over,
  });
  const suggestCalls = () => post.mock.calls.filter((c) => c[0] === '/repos/repo_1/conflicts/suggest');
  const answerWith = (s: ConflictSuggestion) =>
    post.mockImplementation(async (path: string) =>
      path.endsWith('/conflicts/suggest') ? s : { ok: true, output: '' },
    );
  beforeEach(() => {
    answers['/repos/repo_1/conflicts/file'] = aFile();
    answers['/repos/repo_1/conflicts'] = list();
  });

  it('is asked for on request, with the file’s digest, and chooses nothing by itself', async () => {
    answerWith(advice());
    wrap();
    const d = await openIt();
    await within(d).findByRole('region', { name: /Part 1 of 2/ });
    // Nothing is asked until the button is pressed.
    expect(suggestCalls()).toEqual([]);
    fireEvent.click(within(d).getByRole('button', { name: 'Suggest a resolution' }));
    expect(await within(d).findByText(/Suggested by claude-test\./)).toBeInTheDocument();
    expect(suggestCalls()).toEqual([['/repos/repo_1/conflicts/suggest', { path: 'a.txt', digest: 'dig-a' }]]);
    const part1 = within(d).getByRole('region', { name: /Part 1 of 2/ });
    expect(within(part1).getByText('Suggested: keep theirs.')).toBeInTheDocument();
    expect(within(part1).getByText('The other side is the newer wording.')).toBeInTheDocument();
    // A model’s words are text, never markup.
    expect(within(d).getByText('Both <b>lines</b> are wanted.')).toBeInTheDocument();
    // Still nothing chosen, and nothing sent to finish.
    expect(within(d).getByText('0 of 2 chosen')).toBeInTheDocument();
    expect(within(d).getByRole('button', { name: 'Finish merge' })).toBeDisabled();
    expect(posts()).toEqual([]);
  });

  it('is used part by part, and "Use all" fills only what is not chosen yet', async () => {
    answerWith(advice());
    wrap();
    const d = await openIt();
    await within(d).findByRole('region', { name: /Part 1 of 2/ });
    keep(d, 2, 'Keep mine');
    fireEvent.click(within(d).getByRole('button', { name: 'Suggest a resolution' }));
    await within(d).findByText(/Suggested by/);
    const part1 = within(d).getByRole('region', { name: /Part 1 of 2/ });
    fireEvent.click(within(part1).getByRole('button', { name: 'Use this' }));
    expect(within(d).getByText('2 of 2 chosen')).toBeInTheDocument();
    // Part 1 now holds the suggestion; part 2 keeps what the person chose, not the model’s "both".
    expect(within(part1).getByRole('radio', { name: 'Keep theirs' })).toHaveAttribute('aria-checked', 'true');
    expect(within(d).queryByRole('button', { name: 'Use all suggestions' })).toBeNull();
    fireEvent.click(within(d).getByRole('button', { name: 'Finish merge' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect((posts()[0] as { resolutions: { parts: unknown[] }[] }).resolutions[0]?.parts).toEqual([
      { part: 0, take: 'theirs' },
      { part: 1, take: 'mine' },
    ]);
  });

  it('can be used all at once, and each part can still be changed after', async () => {
    answerWith(advice());
    wrap();
    const d = await openIt();
    await within(d).findByRole('region', { name: /Part 1 of 2/ });
    fireEvent.click(within(d).getByRole('button', { name: 'Suggest a resolution' }));
    fireEvent.click(await within(d).findByRole('button', { name: 'Use all suggestions' }));
    expect(within(d).getByText('2 of 2 chosen')).toBeInTheDocument();
    keep(d, 1, 'Keep mine');
    const part1 = within(d).getByRole('region', { name: /Part 1 of 2/ });
    expect(within(part1).getByRole('radio', { name: 'Keep mine' })).toHaveAttribute('aria-checked', 'true');
    // The suggestion is still there to go back to.
    expect(within(part1).getByRole('button', { name: 'Use this' })).toBeInTheDocument();
  });

  it('says on this computer when a local model answered, and why when there is no advice', async () => {
    answerWith(advice({ local: true, model: 'llama-local' }));
    wrap();
    const d = await openIt();
    await within(d).findByRole('region', { name: /Part 1 of 2/ });
    fireEvent.click(within(d).getByRole('button', { name: 'Suggest a resolution' }));
    expect(await within(d).findByText(/Suggested by llama-local on this computer\./)).toBeInTheDocument();
    cleanup();
    const why =
      'This repository belongs to a private notebook, so only a model on this computer may look at it, and none is set up. Choose each part yourself.';
    answerWith(advice({ available: false, reason: why, model: null, local: true, parts: [] }));
    wrap();
    const d2 = await openIt();
    await within(d2).findByRole('region', { name: /Part 1 of 2/ });
    fireEvent.click(within(d2).getByRole('button', { name: 'Suggest a resolution' }));
    expect(await within(d2).findByText(why)).toBeInTheDocument();
    // No suggestion blocks, the choices work as before, and the button offers to ask again.
    expect(within(d2).queryByText(/Suggested:/)).toBeNull();
    expect(within(d2).getByRole('button', { name: 'Ask again' })).toBeInTheDocument();
  });

  it('does not offer to ask for a file that goes whole', async () => {
    answers['/repos/repo_1/conflicts'] = list({
      files: [{ path: 'img.bin', kind: 'both_changed', text: false, parts: null, by_hand: false }],
    });
    wrap();
    const d = await openIt();
    await within(d).findByText(/binary, or too large/);
    expect(within(d).queryByRole('button', { name: 'Suggest a resolution' })).toBeNull();
  });
});

describe('the helpers', () => {
  const files = [
    { path: 'a.txt', kind: 'both_changed' as const, text: true, parts: 2, by_hand: false },
    { path: 'img.bin', kind: 'both_changed' as const, text: false, parts: null, by_hand: false },
  ];
  it('count what is chosen and build the resolutions only when it is all chosen', () => {
    const loaded = { 'a.txt': aFile() };
    expect(progress(files, loaded, { parts: {}, whole: {} })).toEqual({ done: 0, total: 3 });
    const half = { parts: { 'a.txt': { 0: { part: 0, take: 'mine' as const } } }, whole: {} };
    expect(progress(files, loaded, half)).toEqual({ done: 1, total: 3 });
    expect(resolutionsOf(files, loaded, half)).toBeNull();
    const all = {
      parts: {
        'a.txt': {
          0: { part: 0, take: 'mine' as const },
          1: { part: 1, take: 'theirs' as const },
        },
      },
      whole: { 'img.bin': 'mine' as const },
    };
    expect(resolutionsOf(files, loaded, all)).toEqual([
      {
        path: 'a.txt',
        digest: 'dig-a',
        parts: [
          { part: 0, take: 'mine' },
          { part: 1, take: 'theirs' },
        ],
      },
      { path: 'img.bin', whole: 'mine' },
    ]);
  });
});
