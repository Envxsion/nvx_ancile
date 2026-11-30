/**
 * A1 and A2 in Settings › Extensions and automations: event-driven built-ins have a switch
 * and a settings form (no schedule), each setting a field of its type;
 * the jobs a page of Settings owns (the memory backup, how memory learns, tidying storage)
 * are not listed here; the memory backup says what it needs until it has a remote, then
 * switches, tests a push and backs up now; Save drafts is read by the composer.
 */
import type { AutomationView } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { MemoryBackupCard } from '../src/memory/MemoryBackupCard';
import { AutomationDialog, optionBlocker } from '../src/ops/AutomationDialog';
import { AutomationsScreen, settingsLine } from '../src/ops/AutomationsScreen';
import { draftAutosave } from '../src/ops/builtins';

const mocked = api as unknown as Record<'get' | 'post' | 'put' | 'patch', ReturnType<typeof vi.fn>>;
const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

const view = (p: Partial<AutomationView> & Pick<AutomationView, 'id'>): AutomationView => ({
  title: p.id,
  description: '',
  origin: 'builtin',
  kind: p.id,
  trigger: 'event',
  cron: null,
  schedule_words: null,
  default_cron: null,
  customised: false,
  config: {},
  options: [],
  setup: null,
  enabled: true,
  last_run_at: null,
  last_status: null,
  last_error: null,
  last_detail: null,
  last_href: null,
  last_duration_ms: null,
  next_run_at: null,
  runs: 0,
  ...p,
});

const tags = view({
  id: 'auto_tag_sources',
  title: 'Tag sources',
  config: { max_tags: 5 },
  options: [
    {
      key: 'max_tags',
      label: 'Tags per source, at most',
      hint: null,
      type: 'integer',
      min: 1,
      max: 20,
      unit: null,
      default: 5,
    },
  ],
});
const capture = view({
  id: 'memory_capture',
  title: 'Learn from corrections',
  config: { mode: 'auto_confident' },
  options: [
    {
      key: 'mode',
      label: 'What it keeps',
      hint: null,
      type: 'choice',
      min: null,
      max: null,
      unit: null,
      default: 'auto_confident',
      choices: [
        { value: 'auto_confident', label: 'What it is sure of, asking about the rest' },
        { value: 'propose_all', label: 'Nothing until you say yes' },
      ],
    },
  ],
});
const backup = view({
  id: 'memory_backup',
  title: 'Back up memory',
  trigger: 'schedule',
  cron: '0 * * * *',
  schedule_words: 'Every hour',
  default_cron: '0 * * * *',
  enabled: false,
  setup: { title: 'Not set up', hint: 'Set its git remote in Edit.' },
});

beforeEach(() => {
  queryClient.clear();
  for (const f of Object.values(mocked)) f.mockReset();
});

describe('event-driven built-ins', () => {
  it('each has a switch, its settings in a line, and Edit', async () => {
    mocked.get.mockResolvedValue({ items: [tags, view({ id: 'auto_title', title: 'Name new threads' })] });
    mocked.patch.mockResolvedValue({ ...tags, enabled: false });
    wrap(<AutomationsScreen />);
    const row = (await screen.findByText('Tag sources')).closest('li') as HTMLElement;
    expect(within(row).getByText('Tags per source, at most 5')).toBeInTheDocument();
    fireEvent.click(within(row).getByRole('switch', { name: 'Tag sources on' }));
    await waitFor(() =>
      expect(mocked.patch).toHaveBeenCalledWith('/automations/auto_tag_sources', { enabled: false }),
    );
    // A job with nothing to set has a switch and no Edit.
    const title = (await screen.findByText('Name new threads')).closest('li') as HTMLElement;
    expect(within(title).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(within(title).getByRole('switch')).toBeInTheDocument();
  });

  it('the settings form has no schedule, and sends only what changed', async () => {
    mocked.patch.mockResolvedValue(tags);
    wrap(<AutomationDialog open automation={tags} onOpenChange={() => {}} />);
    expect(screen.queryByText('How often')).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: /schedule/i })).toBeNull();
    const field = screen.getByLabelText('Tags per source, at most');
    fireEvent.change(field, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(mocked.patch).toHaveBeenCalledWith('/automations/auto_tag_sources', { config: { max_tags: 3 } }),
    );
  });

  it('a whole number out of range is caught before it is sent', () => {
    wrap(<AutomationDialog open automation={tags} onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText('Tags per source, at most'), { target: { value: '40' } });
    expect(screen.getByText('Tags per source, at most: 1 to 20.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  });

  it('a choice is a list of its words', async () => {
    mocked.patch.mockResolvedValue(capture);
    wrap(<AutomationDialog open automation={capture} onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText('What it keeps'), { target: { value: 'propose_all' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(mocked.patch).toHaveBeenCalledWith('/automations/memory_capture', {
        config: { mode: 'propose_all' },
      }),
    );
    expect(settingsLine(capture)).toBe('What it is sure of, asking about the rest');
  });

  it('the warning has to come before compacting', () => {
    const opts = [
      {
        key: 'warn_at_percent',
        label: 'Warn',
        hint: null,
        type: 'integer' as const,
        min: 50,
        max: 98,
        unit: '%',
        default: 80,
      },
      {
        key: 'compact_at_percent',
        label: 'Compact',
        hint: null,
        type: 'integer' as const,
        min: 60,
        max: 99,
        unit: '%',
        default: 95,
      },
    ];
    expect(optionBlocker(opts, { warn_at_percent: 80, compact_at_percent: 95 })).toBeNull();
    expect(optionBlocker(opts, { warn_at_percent: 95, compact_at_percent: 90 })).toMatch(/before compacting/);
    expect(optionBlocker(opts, { warn_at_percent: 70.5, compact_at_percent: 90 })).toMatch(/whole number/);
  });
});

describe('Back up memory', () => {
  const remote = (set: boolean) => ({
    id: 'memory_remote',
    set,
    last4: set ? 'y.git' : null,
    source: set ? 'saved' : null,
    env_var: 'MEMORY_REMOTE',
    check: 'format',
    available: true,
    unavailable_reason: null,
  });
  const serve = (set: boolean, job: AutomationView = backup) =>
    mocked.get.mockImplementation((path: string) =>
      Promise.resolve(path === '/credentials' ? { items: [remote(set)] } : { items: [job] }),
    );

  it('is not a card in the list of automations: its switch is with the backup, in Knowledge and memory', async () => {
    mocked.get.mockResolvedValue({
      items: [backup, view({ id: 'memory_capture' }), view({ id: 'tidy_storage' }), tags],
    });
    wrap(<AutomationsScreen />);
    expect(await screen.findByText('Tag sources')).toBeInTheDocument();
    expect(screen.queryByText('Back up memory')).toBeNull();
    expect(screen.queryByText('memory_capture')).toBeNull();
    expect(screen.queryByText('tidy_storage')).toBeNull();
  });

  it('says what it needs until it has a remote: a switch that waits, and no push to test', async () => {
    serve(false);
    wrap(<MemoryBackupCard />);
    expect(await screen.findByText('Add a remote above first.')).toBeInTheDocument();
    expect(await screen.findByRole('switch', { name: 'Back up every hour' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Test push' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Back up now' })).toBeDisabled();
  });

  it('once it has a remote, switches on, tests the push and backs up now', async () => {
    serve(true, { ...backup, setup: null, enabled: false });
    mocked.patch.mockResolvedValue({ ...backup, setup: null, enabled: true });
    mocked.post.mockImplementation((path: string) =>
      Promise.resolve(
        path.endsWith('/test')
          ? { ok: true, detail: 'The remote took a test push. Nothing was changed there.' }
          : { ...backup, setup: null, last_status: 'succeeded', last_detail: 'Pushed.' },
      ),
    );
    wrap(<MemoryBackupCard />);
    const sw = await screen.findByRole('switch', { name: 'Back up every hour' });
    await waitFor(() => expect(sw).toBeEnabled());
    fireEvent.click(sw);
    await waitFor(() =>
      expect(mocked.patch).toHaveBeenCalledWith('/automations/memory_backup', { enabled: true }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Test push' }));
    expect(await screen.findByText(/took a test push/)).toBeInTheDocument();
    expect(mocked.post).toHaveBeenCalledWith('/automations/memory_backup/test', {});
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }));
    await waitFor(() => expect(mocked.post).toHaveBeenCalledWith('/automations/memory_backup/run', {}));
  });
});

describe('Save drafts, in the composer', () => {
  it('keeps a copy in Core after the pause it is set to, or not at all', () => {
    expect(draftAutosave(undefined)).toEqual({ on: true, afterMs: 3_000 });
    const d = view({ id: 'draft_autosave', config: { server_every_s: 10 } });
    expect(draftAutosave([d])).toEqual({ on: true, afterMs: 10_000 });
    expect(draftAutosave([{ ...d, enabled: false }]).on).toBe(false);
    expect(draftAutosave([{ ...d, config: { server_every_s: 0 } }]).afterMs).toBe(3_000);
  });
});
