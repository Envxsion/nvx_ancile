/**
 * HI1: the one History view and the one storage control, in every state the spec lists: empty, one version,
 * many, an entry selected with its diff, cited (delete refused with the reason), kept, content missing with
 * Repair, a restore that becomes a merge, Core away (the last list stays; actions say they wait), and the
 * storage bar under, near and over its limit with the tidy-up plan.
 */
import {
  GIB,
  type HistoryDiff,
  type HistoryEntry,
  type HistoryList,
  type HistoryStorageReport,
  historyLink,
} from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { HistoryView } from '../src/history/HistoryView';
import { api } from '../src/lib/api';
import { forecastLine, sinceWords, standingLine, whoWords } from '../src/lib/history';
import { queryClient } from '../src/lib/query';
import { HistoryStorage } from '../src/routes/settings/HistoryStorage';
import { useNotify } from '../src/state/notify';

const mocked = api as unknown as Record<'get' | 'post' | 'put', ReturnType<typeof vi.fn>>;

const entry = (v: string, over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  kind: 'memory',
  object_id: 'preferences.md',
  version_id: v,
  at: new Date(Date.now() - Number(v.replace(/\D/g, '') || 1) * 3_600_000).toISOString(),
  author: { kind: 'you' },
  summary: `Change ${v}`,
  size_bytes: 2048,
  marks: [],
  content: 'ok',
  restorable: true,
  restorable_reason: null,
  delete_refused: 'This kind keeps its whole history and does not delete single versions.',
  actions: ['restore', 'compare', 'keep', 'copy'],
  link: historyLink('memory', 'preferences.md', v),
  ...over,
});

const list = (items: HistoryEntry[], over: Partial<HistoryList> = {}): HistoryList => ({
  kind: 'memory',
  object_id: 'preferences.md',
  items,
  planned: null,
  unavailable: false,
  ...over,
});

/** Core as far as History is concerned: path in, answer out. */
function serve(routes: Record<string, unknown | (() => unknown)>) {
  mocked.get.mockImplementation(async (path: string) => {
    for (const [k, v] of Object.entries(routes))
      if (path === k || path.startsWith(`${k}?`)) {
        const out = typeof v === 'function' ? (v as () => unknown)() : v;
        if (out instanceof Error) throw out;
        return out;
      }
    throw new Error(`unexpected GET ${path}`);
  });
}

const ui = (child: React.ReactNode) => (
  <QueryClientProvider client={queryClient}>{child}</QueryClientProvider>
);
const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

beforeEach(() => {
  useNotify.setState({ toasts: [], history: [] });
  for (const f of Object.values(mocked)) f.mockReset();
  mocked.post.mockResolvedValue({});
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  queryClient.clear();
});

const PATH = '/history/memory/preferences.md';

describe('the History view', () => {
  it('says "No earlier versions yet" when there are none', async () => {
    serve({ [PATH]: list([]) });
    render(ui(<HistoryView kind="memory" objectId="preferences.md" />));
    expect(await screen.findByText('No earlier versions yet.')).toBeInTheDocument();
  });

  it('says a kind is not available yet when its row is not built', async () => {
    serve({ '/history/note/n1': list([], { kind: 'note', object_id: 'n1', planned: 'NK1' }) });
    render(ui(<HistoryView kind="note" objectId="n1" />));
    expect(await screen.findByText('History for note is not available yet.')).toBeInTheDocument();
  });

  it('draws one version, and many newest first, each with who and when', async () => {
    serve({
      [PATH]: list([
        entry('v1', {
          author: { kind: 'agent', name: 'memory', run: 'run_7', model: 'haiku' },
          marks: ['current'],
        }),
        entry('v2', { author: { kind: 'unknown' } }),
      ]),
    });
    render(ui(<HistoryView kind="memory" objectId="preferences.md" />));
    const rows = await screen.findAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByText('memory (agent), run run_7, haiku')).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByText('In use now')).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText('Before authorship was recorded')).toBeInTheDocument();
    // The exact time is on hover.
    expect(rows[0]?.querySelector('time')?.getAttribute('title')).toBeTruthy();
  });

  it('shows the diff against now when an entry is picked, in the kind own form', async () => {
    const diff: HistoryDiff = {
      form: 'words',
      words: [
        { op: 'eq', text: 'Use ' },
        { op: 'del', text: 'American' },
        { op: 'ins', text: 'British' },
        { op: 'eq', text: ' spelling.' },
      ],
      note: null,
      missing: false,
    };
    serve({ [PATH]: list([entry('v1', { marks: ['current'] }), entry('v2')]), [`${PATH}/v2/diff`]: diff });
    render(ui(<HistoryView kind="memory" objectId="preferences.md" />));
    fireEvent.click(await screen.findByRole('button', { name: /Change v2/ }));
    expect(await screen.findByText('British')).toBeInTheDocument();
    expect(screen.getByText('American').tagName).toBe('DEL');
    expect(screen.getByText('British').tagName).toBe('INS');
  });

  it('restores as a new version, with Undo that restores the version it left', async () => {
    serve({
      [PATH]: list([entry('v1', { marks: ['current'] }), entry('v2')]),
      [`${PATH}/v2/diff`]: { form: 'none', note: 'Same as now.', missing: false },
    });
    mocked.post.mockResolvedValue({
      outcome: 'restored',
      entry: null,
      undo: { version_id: 'v1' },
      merge: null,
      message: 'Restored as a new version.',
    });
    render(ui(<HistoryView kind="memory" objectId="preferences.md" />));
    fireEvent.click(await screen.findByRole('button', { name: /Change v2/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    await flush();
    expect(mocked.post).toHaveBeenCalledWith(`${PATH}/v2/restore`, { against: 'v1' });
    const toast = useNotify.getState().toasts.at(-1);
    expect(toast?.title).toBe('Restored as a new version');
    act(() => toast?.undo?.());
    await flush();
    expect(mocked.post).toHaveBeenCalledWith(`${PATH}/v1/restore`, {});
  });

  it('a restore that would overwrite a newer change opens as a merge with both sides, and writes nothing', async () => {
    serve({
      [PATH]: list([entry('v1', { marks: ['current'] }), entry('v2')]),
      [`${PATH}/v2/diff`]: { form: 'none', note: null, missing: false },
    });
    mocked.post.mockResolvedValueOnce({
      outcome: 'merge',
      entry: null,
      undo: null,
      merge: { current: 'now text', restored: 'old text' },
      message: 'This file changed after you opened it.',
    });
    render(ui(<HistoryView kind="memory" objectId="preferences.md" />));
    fireEvent.click(await screen.findByRole('button', { name: /Change v2/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    const group = await screen.findByRole('group', { name: 'A newer change exists' });
    expect(within(group).getByLabelText('Now')).toHaveTextContent('now text');
    expect(within(group).getByLabelText('This version')).toHaveTextContent('old text');
    expect(useNotify.getState().toasts.some((t) => t.undo)).toBe(false);
  });

  it('a cited version says why it cannot be deleted, and offers no Delete', async () => {
    serve({
      '/history/source/s1': list(
        [
          entry('2', { kind: 'source', object_id: 's1', marks: ['current'] }),
          entry('1', {
            kind: 'source',
            object_id: 's1',
            marks: ['cited'],
            delete_refused: 'An answer cites this version, so it stays until those answers are deleted.',
          }),
        ],
        { kind: 'source', object_id: 's1' },
      ),
      '/history/source/s1/1/diff': { form: 'none', note: 'Same as now.', missing: false },
    });
    render(ui(<HistoryView kind="source" objectId="s1" />));
    expect(await screen.findByText('Cited')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Change 1/ }));
    expect(await screen.findByText(/Cannot be deleted: An answer cites this version/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete this version' })).toBeNull();
  });

  it('Keep forever is a mark and a toggle', async () => {
    serve({
      [PATH]: list([entry('v1', { marks: ['current'] }), entry('v2', { marks: ['kept'] })]),
      [`${PATH}/v2/diff`]: { form: 'none', note: null, missing: false },
    });
    render(ui(<HistoryView kind="memory" objectId="preferences.md" />));
    expect(await screen.findByText('Kept')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Change v2/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Stop keeping' }));
    await flush();
    expect(mocked.post).toHaveBeenCalledWith(`${PATH}/v2/keep`, { keep: false });
  });

  it('deleting a version asks first, and sends the confirm only after', async () => {
    serve({
      '/history/flow/f1': list(
        [
          entry('2', { kind: 'flow', object_id: 'f1', marks: ['current'] }),
          entry('1', {
            kind: 'flow',
            object_id: 'f1',
            delete_refused: null,
            actions: ['restore', 'keep', 'copy', 'delete'],
          }),
        ],
        { kind: 'flow', object_id: 'f1' },
      ),
      '/history/flow/f1/1/diff': {
        form: 'structural',
        rows: [{ label: 'Step', from: 'a', to: null }],
        note: null,
        missing: false,
      },
    });
    render(ui(<HistoryView kind="flow" objectId="f1" />));
    fireEvent.click(await screen.findByRole('button', { name: /Change 1/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete this version' }));
    expect(mocked.post).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Delete this version for good?' })).getByRole('button', {
        name: 'Delete',
      }),
    );
    await flush();
    expect(mocked.post).toHaveBeenCalledWith('/history/flow/f1/1/delete', { confirm: true });
  });

  it('a version whose content is missing says so, with Repair, never a broken preview', async () => {
    serve({
      [PATH]: list([
        entry('v1', { marks: ['current'] }),
        entry('v2', {
          content: 'missing',
          restorable: false,
          restorable_reason: "This version's content is missing.",
          actions: ['keep', 'copy'],
        }),
      ]),
    });
    mocked.post.mockResolvedValue({
      outcome: 'lost',
      message: 'The content could not be recovered. The entry stays, marked as lost.',
    });
    render(ui(<HistoryView kind="memory" objectId="preferences.md" />));
    fireEvent.click(await screen.findByRole('button', { name: /Change v2/ }));
    expect(
      await screen.findByText("This version's content is missing.", { selector: 'p' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Repair' }));
    await flush();
    expect(mocked.post).toHaveBeenCalledWith(`${PATH}/v2/repair`, {});
  });

  it('Core away: the last list stays, and the actions wait', async () => {
    let fail = false;
    serve({
      [PATH]: () => (fail ? new Error('away') : list([entry('v1', { marks: ['current'] }), entry('v2')])),
      [`${PATH}/v2/diff`]: { form: 'none', note: 'Same as now.', missing: false },
    });
    render(ui(<HistoryView kind="memory" objectId="preferences.md" />));
    fireEvent.click(await screen.findByRole('button', { name: /Change v2/ }));
    fail = true;
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ['history'] });
    });
    expect(await screen.findByText(/not answering\. This is the last list/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Restore' })).toBeDisabled());
  });

  it('a tile back shows the last five with "Open history"', async () => {
    const many = Array.from({ length: 8 }, (_, i) => entry(`v${i + 1}`));
    serve({ [PATH]: list(many) });
    const open = vi.fn();
    render(ui(<HistoryView kind="memory" objectId="preferences.md" compact onOpenAll={open} />));
    expect(await screen.findAllByRole('listitem')).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Open history' }));
    expect(open).toHaveBeenCalled();
  });
});

describe('words', () => {
  it('names who made it, and counts what changed since you last looked', () => {
    expect(whoWords({ kind: 'you' })).toBe('You');
    const fresh = [entry('v1', { author: { kind: 'agent', name: 'memory' } }), entry('v2'), entry('v3')];
    const since = new Date(Date.now() - 2.5 * 3_600_000).toISOString();
    expect(sinceWords(fresh, since)).toBe('2 changes since you last looked: 1 by an agent, 1 by you.');
    expect(sinceWords(fresh, null)).toBeNull();
    expect(sinceWords(fresh, new Date().toISOString())).toBeNull();
  });
});

const report = (over: Partial<HistoryStorageReport> = {}): HistoryStorageReport => ({
  limits: { keep_gb: 10, per_kind: {} },
  used_bytes: 4 * GIB,
  limit_bytes: 10 * GIB,
  parts: [
    { kind: 'deleted', label: 'Recently deleted', bytes: GIB, count: 12, planned: null },
    { kind: 'source', label: 'Earlier source versions', bytes: 2 * GIB, count: 90, planned: null },
    { kind: 'memory', label: 'Memory history', bytes: 100 * 1024 ** 2, count: null, planned: null },
    { kind: 'note', label: 'Note history', bytes: 0, count: null, planned: 'NK1' },
  ],
  always_kept_bytes: GIB,
  state: 'under',
  forecast_weeks: null,
  disk_full: false,
  knowledge: 'ok',
  always_kept: 'Always kept: anything cited, anything you keep forever, and the last 30 days.',
  ...over,
});

describe('the storage control', () => {
  it('is one bar by kind, one limit, and the always-kept line; planned kinds stay quiet', async () => {
    serve({ '/history/storage': report() });
    render(ui(<HistoryStorage />));
    expect(await screen.findByRole('img', { name: /History uses 4\.0 GB/ })).toBeInTheDocument();
    expect(screen.getByText('4.0 GB of 10.0 GB.')).toBeInTheDocument();
    expect(screen.getByLabelText('Keep history up to')).toHaveValue('10');
    expect(
      screen.getByText(/Always kept: anything cited, anything you keep forever, and the last 30 days\./),
    ).toBeInTheDocument();
    expect(screen.queryByText('Note history')).toBeNull();
    // Nothing to tidy when under the limit: no plan, no buttons.
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull();
  });

  it('near the limit it shows the forecast; over it, the plan with Run now and Show them', async () => {
    serve({
      '/history/storage': report({ state: 'near', used_bytes: 9 * GIB, forecast_weeks: 3 }),
      '/history/tidy': {
        parts: [
          { kind: 'source', count: 214, bytes: 2.1 * GIB },
          { kind: 'deleted', count: 0, bytes: 0 },
        ],
        count: 214,
        bytes: 2.1 * GIB,
        summary: 'Would remove 214 earlier versions, oldest first (2.1 GB). None is cited or kept.',
        resuming: false,
        unknown: [],
      },
    });
    render(ui(<HistoryStorage />));
    expect(
      await screen.findByText('At this rate, history reaches its limit in about 3 weeks.'),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(
        /Would remove 214 earlier versions, oldest first \(2\.1 GB\)\. None is cited or kept\./,
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show them' }));
    expect(await screen.findByRole('list', { name: 'What would be removed' })).toBeInTheDocument();
    mocked.post.mockResolvedValue({
      removed: 214,
      freed_bytes: 2.1 * GIB,
      record: 'Tidy-up removed earlier source versions (214 in all).',
      resumed: false,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Run now' }));
    await flush();
    expect(mocked.post).toHaveBeenCalledWith('/history/tidy/run', { confirm: true });
  });

  it('saving the limit sends it and removes nothing now', async () => {
    serve({ '/history/storage': report() });
    mocked.put.mockResolvedValue({ limits: { keep_gb: 20, per_kind: {} } });
    render(ui(<HistoryStorage />));
    const input = await screen.findByLabelText('Keep history up to');
    fireEvent.change(input, { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save limit' }));
    await flush();
    expect(mocked.put).toHaveBeenCalledWith('/history/limits', { limits: { keep_gb: 20, per_kind: {} } });
    expect(useNotify.getState().history.some((n) => /Nothing is removed now/.test(n.body ?? ''))).toBe(true);
  });

  it('refuses a limit outside 0.5 to 1000 GB in words and sends nothing', async () => {
    serve({ '/history/storage': report() });
    render(ui(<HistoryStorage />));
    fireEvent.change(await screen.findByLabelText('Keep history up to'), { target: { value: '0.1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save limit' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Choose between 0.5 and 1000 GB, or No limit.',
    );
    expect(mocked.put).not.toHaveBeenCalled();
  });

  it('per-kind limits are behind a disclosure and carry the old two limits', async () => {
    serve({
      '/history/storage': report({ limits: { keep_gb: 10, per_kind: { deleted: 3, source: null } } }),
    });
    render(ui(<HistoryStorage />));
    fireEvent.click(await screen.findByRole('button', { name: 'Set limits per kind' }));
    expect(screen.getByLabelText('Recently deleted: keep up to')).toHaveValue('3');
    expect(screen.getByLabelText('Earlier source versions: keep up to')).toBeDisabled();
  });

  it('says a full disk once, and that nothing is deleted to make room', async () => {
    serve({ '/history/storage': report({ disk_full: true }) });
    render(ui(<HistoryStorage />));
    expect(
      await screen.findByText(/History has stopped growing and keeps everything it has/),
    ).toBeInTheDocument();
    expect(useNotify.getState().history.filter((n) => n.title === 'Your disk is nearly full')).toHaveLength(
      1,
    );
  });

  it('opens Recently deleted from its part, as the same History view', async () => {
    serve({
      '/history/storage': report(),
      '/trash': { items: [], retention_days: 30, limit_gb: null, unavailable: [] },
      '/history/deleted/all': list([], { kind: 'deleted', object_id: 'all' }),
    });
    render(ui(<HistoryStorage />));
    fireEvent.click(await screen.findByRole('button', { name: /Recently deleted/ }));
    expect(await screen.findByText(/Nothing deleted lately/)).toBeInTheDocument();
  });
});

describe('the words under the bar', () => {
  it('stands under, near, over and unlimited', () => {
    expect(standingLine(report())).toBe('4.0 GB of 10.0 GB.');
    expect(standingLine(report({ state: 'near' }))).toBe('4.0 GB of 10.0 GB. Near the limit.');
    expect(standingLine(report({ state: 'over' }))).toBe('4.0 GB of 10.0 GB. Over the limit.');
    expect(standingLine(report({ limit_bytes: null }))).toBe('No limit. History keeps everything.');
    expect(forecastLine(0.4)).toBe('At this rate, history reaches its limit in less than a week.');
    expect(forecastLine(1)).toBe('At this rate, history reaches its limit in about 1 week.');
    expect(forecastLine(null)).toBeNull();
  });
});
