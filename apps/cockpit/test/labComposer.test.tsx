/**
 * LB46, in the real composer: the Plan and Build switch on a coding thread (and not on others), `@` offering the
 * repository's files, `!command` asking before it runs and sending its output with the next message, and command
 * files with the prompt shown before it is sent (a repository's only after its files are trusted).
 */
import type { LabCommandList, LabModeState, LabShellResult } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...real,
    api: {
      get: vi.fn().mockResolvedValue([]),
      post: vi.fn().mockResolvedValue({}),
      put: vi.fn().mockResolvedValue({}),
      patch: vi.fn().mockResolvedValue({}),
      del: vi.fn().mockResolvedValue({}),
    },
  };
});
vi.mock('../src/router', () => ({ router: { navigate: vi.fn() } }));

import { api } from '../src/lib/api';
import { keys } from '../src/lib/data';
import { queryClient } from '../src/lib/query';
import type { MessageView, ModelView, ThreadView } from '../src/lib/types';
import { useNotify } from '../src/state/notify';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';
import { Composer } from '../src/thread/Composer';
import { preloadLazyHosts } from '../src/ui/lazyHost';

const m = api as unknown as Record<'get' | 'post' | 'put', ReturnType<typeof vi.fn>>;

const msg = (p: Partial<MessageView> & Pick<MessageView, 'id' | 'role'>): MessageView => ({
  parentId: null,
  blocks: [],
  parts: [{ type: 'text', text: `${p.id} text` }],
  modelId: null,
  createdAt: '2026-11-22T10:00:00Z',
  status: 'complete',
  ...p,
});

const model = (): ModelView => ({
  id: 'anthropic/sonnet',
  name: 'Sonnet',
  provider: 'Anthropic',
  hue: 'coral',
  via: 'direct',
  contextWindow: 200_000,
  status: 'ready',
});

function seed() {
  const messages = [msg({ id: 'm1', role: 'user' }), msg({ id: 'm2', role: 'assistant', parentId: 'm1' })];
  queryClient.setQueryData<ThreadView>(keys.thread('thr_1'), {
    id: 'thr_1',
    title: 'Fix the login',
    notebookId: 'nb_1',
    model: 'anthropic/sonnet',
    messages,
    activeRun: null,
    claudeCode: null,
    effort: null,
    headId: 'm2',
    total: 2,
    cursor: 'm1',
    hasMore: false,
  } as ThreadView);
  queryClient.setQueryData(keys.models, [model()]);
}

const modeState = (over: Partial<LabModeState> = {}): LabModeState => ({
  mode: 'build',
  engine: 'lab',
  running: false,
  coding: true,
  applies: 'now',
  says: 'Build: edits and commands follow this notebook’s permissions, as they always did.',
  ...over,
});

const FILES = {
  repo: { id: 'repo_1', name: 'shop' },
  items: [
    { path: 'src/components/Button.tsx', name: 'Button.tsx', dir: 'src/components' },
    { path: 'src/lib/button-utils.ts', name: 'button-utils.ts', dir: 'src/lib' },
  ],
  more: false,
};

const commandList = (over: Partial<LabCommandList> = {}): LabCommandList => ({
  items: [
    { name: 'ship', description: 'Ship it', model: null, source: 'notebook', trusted: true },
    { name: 'review', description: 'Review the staged changes', model: null, source: 'repo', trusted: false },
  ],
  repo: { id: 'repo_1', name: 'shop' },
  trust: { state: 'untrusted', hash: 'abcdef1234567890', files: ['.ancile/commands/review.md'] },
  ...over,
});

/** What Core answers, by path: the tests change `world` to change what the thread is. */
const world = { mode: modeState(), list: commandList(), shell: [] as LabShellResult[], trusted: false };

function route() {
  m.get.mockImplementation(async (path: string) => {
    if (path.startsWith('/threads/thr_1/lab-mode')) return world.mode;
    if (path.startsWith('/lab/files')) return FILES;
    if (path.startsWith('/lab/commands/expand')) {
      const name = new URL(path, 'http://x').searchParams.get('name');
      const args = new URL(path, 'http://x').searchParams.get('arguments') ?? '';
      if (name === 'review' && !world.trusted)
        throw Object.assign(new Error('untrusted'), {
          body: { error: { code: 'lab.command_untrusted', title: 'Not trusted', hint: 'Trust them.' } },
        });
      return name === 'review'
        ? {
            name,
            source: 'repo',
            description: 'Review the staged changes',
            model: null,
            as_data: true,
            notes: [],
            prompt: `The person ran the command /review with the arguments: ${args}.\n<command-file name="review">\nReview ${args}\n</command-file>`,
          }
        : {
            name,
            source: 'notebook',
            description: 'Ship it',
            model: null,
            as_data: false,
            notes: [],
            prompt: `Ship ${args} carefully.`,
          };
    }
    if (path.startsWith('/lab/commands'))
      return world.trusted
        ? commandList({
            items: commandList().items.map((c) => ({ ...c, trusted: true })),
            trust: { state: 'trusted', hash: 'abcdef1234567890', files: ['.ancile/commands/review.md'] },
          })
        : world.list;
    return [];
  });
  m.post.mockImplementation(async (path: string) => {
    if (path === '/lab/shell') return world.shell.shift();
    if (path === '/lab/commands/trust') {
      world.trusted = true;
      return {};
    }
    return {};
  });
  m.put.mockImplementation(async (path: string, body?: { mode?: 'plan' | 'build' }) => {
    if (path === '/threads/thr_1/lab-mode')
      return modeState({
        mode: body?.mode ?? 'build',
        says: 'Plan: reads run, and every edit and command asks.',
      });
    return {};
  });
}

function composer(threadId = 'thr_1', claudeCode?: ComponentProps<typeof Composer>['claudeCode']) {
  const onSend = vi.fn().mockResolvedValue(true);
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <Composer
          threadId={threadId}
          parentId="m2"
          onSend={onSend}
          notebookId="nb_1"
          {...(claudeCode && { claudeCode })}
        />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );
  return { input: screen.getByLabelText('Message') as HTMLTextAreaElement, onSend };
}

const type = (input: HTMLTextAreaElement, value: string) => fireEvent.change(input, { target: { value } });
const enter = (input: HTMLTextAreaElement) => fireEvent.keyDown(input, { key: 'Enter' });

beforeAll(() => preloadLazyHosts());

beforeEach(() => {
  queryClient.clear();
  useNotify.setState({ toasts: [], history: [] });
  useUi.setState({ demo: false, paletteOpen: false, paletteQuery: '', shortcutsOpen: false });
  usePrefs.getState().set('composer', { menus: true });
  for (const f of [m.get, m.post, m.put]) f.mockReset();
  world.mode = modeState();
  world.list = commandList();
  world.shell = [];
  world.trusted = false;
  route();
  seed();
});

describe('Plan and Build', () => {
  it('shows the switch on a coding thread, and changing it tells Core', async () => {
    composer();
    const plan = await screen.findByRole('radio', { name: 'Plan' });
    expect(screen.getByRole('radio', { name: 'Build' })).toBeChecked();
    fireEvent.click(plan);
    await waitFor(() => expect(m.put).toHaveBeenCalledWith('/threads/thr_1/lab-mode', { mode: 'plan' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Plan' })).toBeChecked());
  });

  it('says a change applies from the next step while a run is working', async () => {
    world.mode = modeState({ running: true, mode: 'plan', applies: 'next_step' });
    composer();
    expect(await screen.findByText(/from the next step/i)).toBeInTheDocument();
  });

  it('on a Claude Code thread shows the switch (its own plan mode) and leaves ! and @ to Claude Code', async () => {
    world.mode = modeState({
      engine: 'claude_code',
      says: "Plan is Claude Code's own plan mode: it reads and plans, and edits only after you approve its plan.",
    });
    const { input, onSend } = composer('thr_1', {
      commands: [],
      act: vi.fn(),
      bar: null,
      working: false,
      onStop: vi.fn(),
    });
    await screen.findByRole('radio', { name: 'Plan' });
    type(input, '!ls');
    enter(input);
    await waitFor(() => expect(onSend).toHaveBeenCalledWith('!ls', expect.anything()));
    expect(m.post).not.toHaveBeenCalledWith('/lab/shell', expect.anything());
    type(input, 'look at @butt');
    await new Promise((r) => setTimeout(r, 50));
    expect(m.get).not.toHaveBeenCalledWith(expect.stringContaining('/lab/files'));
  });

  it('shows nothing on a thread that is not a coding thread', async () => {
    world.mode = modeState({ coding: false });
    const { input } = composer();
    await waitFor(() => expect(m.get).toHaveBeenCalledWith('/threads/thr_1/lab-mode'));
    expect(screen.queryByRole('radio', { name: 'Plan' })).toBeNull();
    // And `!` is plain text there, as it always was.
    type(input, '!ls');
    enter(input);
    await waitFor(() => expect(m.post).not.toHaveBeenCalledWith('/lab/shell', expect.anything()));
  });
});

describe('@file', () => {
  it('offers the repository’s files in the @ menu and puts the path in the text', async () => {
    const { input } = composer();
    await screen.findByRole('radio', { name: 'Plan' });
    type(input, 'Fix the hover in @butt');
    const option = await screen.findByRole('option', { name: /src\/components\/Button\.tsx/ });
    fireEvent.mouseDown(option);
    await waitFor(() => expect(input.value).toBe('Fix the hover in @src/components/Button.tsx '));
    // A path, not a chip: nothing is added to what goes with the message.
    expect(document.querySelector('.mention-chip')).toBeNull();
  });
});

describe('!command', () => {
  it('asks first, runs once it is told yes, and its output goes with the next message', async () => {
    world.shell = [
      {
        state: 'asks',
        command: 'echo hi',
        tier: 'critical',
        why: 'A command in the lab always needs your yes.',
      },
      { state: 'ran', command: 'echo hi', status: 'passed', exit_code: 0, output: 'hi', truncated: false },
    ];
    const { input, onSend } = composer();
    await screen.findByRole('radio', { name: 'Plan' });
    type(input, '!echo hi');
    enter(input);
    expect(await screen.findByText('echo hi')).toBeInTheDocument();
    expect(m.post).toHaveBeenCalledWith('/lab/shell', { thread_id: 'thr_1', command: 'echo hi' });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Run once' }));
    await waitFor(() =>
      expect(m.post).toHaveBeenCalledWith('/lab/shell', {
        thread_id: 'thr_1',
        command: 'echo hi',
        confirm: true,
      }),
    );
    await screen.findByLabelText('Command output going with the next message');
    await waitFor(() => expect(input.value).toBe(''));

    type(input, 'Why is this slow?');
    enter(input);
    await waitFor(() => expect(onSend).toHaveBeenCalled());
    const sent = onSend.mock.calls[0]?.[0] as string;
    expect(sent).toContain('Why is this slow?');
    expect(sent).toMatch(/Output of `echo hi` \(exit 0\)/);
    expect(sent).toContain('```text\nhi\n```');
    // It went once: the chip is gone with the draft.
    await waitFor(() =>
      expect(screen.queryByLabelText('Command output going with the next message')).toBeNull(),
    );
  });

  it('a command Cancel leaves nothing run and the line where it was', async () => {
    world.shell = [
      {
        state: 'asks',
        command: 'rm -rf build',
        tier: 'critical',
        why: 'Plan mode: every edit and command asks.',
      },
    ];
    const { input } = composer();
    await screen.findByRole('radio', { name: 'Plan' });
    type(input, '!rm -rf build');
    enter(input);
    await screen.findByRole('button', { name: 'Run once' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('button', { name: 'Run once' })).toBeNull();
    expect(input.value).toBe('!rm -rf build');
    expect(m.post).toHaveBeenCalledTimes(1);
  });
});

describe('command files', () => {
  it('shows the prompt a notebook command makes before it is sent, then sends it', async () => {
    const { input, onSend } = composer();
    await screen.findByRole('radio', { name: 'Plan' });
    type(input, '/ship the login fix');
    enter(input);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('/ship');
    expect((screen.getByLabelText('The prompt') as HTMLTextAreaElement).value).toBe(
      'Ship the login fix carefully.',
    );
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send this prompt' }));
    await waitFor(() => expect(onSend).toHaveBeenCalled());
    expect(onSend.mock.calls[0]?.[0]).toBe('Ship the login fix carefully.');
  });

  it('a repository’s command is not expanded until its files are trusted, and says what they are', async () => {
    const { input, onSend } = composer();
    await screen.findByRole('radio', { name: 'Plan' });
    type(input, '/review auth');
    enter(input);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/Trust the commands in shop/);
    expect(dialog).toHaveTextContent('.ancile/commands/review.md');
    expect(m.get).not.toHaveBeenCalledWith(expect.stringContaining('/lab/commands/expand'));
    fireEvent.click(screen.getByRole('button', { name: 'Trust these commands' }));
    await waitFor(() =>
      expect(m.post).toHaveBeenCalledWith('/lab/commands/trust', {
        thread_id: 'thr_1',
        hash: 'abcdef1234567890',
      }),
    );
    // Trusted: the prompt is shown, with the file's text as data inside the template.
    await waitFor(() =>
      expect((screen.getByLabelText('The prompt') as HTMLTextAreaElement).value).toContain(
        '<command-file name="review">',
      ),
    );
    expect(dialog.ownerDocument.body).toHaveTextContent(/goes in as data/);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('a name that is not a command file is explained as before, never sent', async () => {
    const { input, onSend } = composer();
    await screen.findByRole('radio', { name: 'Plan' });
    type(input, '/nothinghere');
    enter(input);
    await waitFor(() => expect(useNotify.getState().toasts.length).toBeGreaterThan(0));
    expect(onSend).not.toHaveBeenCalled();
  });
});
