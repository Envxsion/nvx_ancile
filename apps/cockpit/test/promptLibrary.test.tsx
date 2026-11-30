/**
 * W3: the prompt library in the composer, through the real Composer and the editors host. "/" offers saved
 * prompts beside the commands; one with blanks asks for them first and puts the filled text in the message box
 * (never sends it); "/persona" sets a thread and says, as a warning, whatever it could not apply; "/prompts"
 * saves a new one.
 */
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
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

import type { PersonaChosen, PersonaView, SavedPrompt } from '@nvx/contracts';
import { EditorsHost } from '../src/editors/EditorsHost';
import { useEditors } from '../src/editors/store';
import { api } from '../src/lib/api';
import { keys } from '../src/lib/data';
import { queryClient } from '../src/lib/query';
import type { MessageView, ModelView, ThreadView } from '../src/lib/types';
import { hintOf, promptRefs } from '../src/prompts/refs';
import { useNotify } from '../src/state/notify';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';
import { Composer } from '../src/thread/Composer';
import { promptSlashes, readTyped, SLASH, slashFor } from '../src/thread/slash';
import { preloadLazyHosts } from '../src/ui/lazyHost';

const mocked = api as unknown as Record<'get' | 'post' | 'patch' | 'del', ReturnType<typeof vi.fn>>;

const saved = (over: Partial<SavedPrompt> & Pick<SavedPrompt, 'id' | 'name' | 'body'>): SavedPrompt => ({
  kind: 'prompt',
  notebook_id: null,
  model: null,
  apply_to_new_sources: false,
  variables: [],
  created_at: '2026-11-22T01:00:00.000Z',
  updated_at: '2026-11-22T01:00:00.000Z',
  ...over,
});

const PROMPTS: SavedPrompt[] = [
  saved({
    id: 'prm_1',
    name: 'Summarise a page',
    body: 'Summarise {{topic}} for {{audience}}.',
    variables: ['topic', 'audience'],
  }),
  saved({ id: 'prm_2', name: 'Plain thanks', body: 'Thank you, that helps.' }),
  // A name that is a built-in command: the command keeps it.
  saved({ id: 'prm_3', name: 'Memory', body: 'What do you remember?' }),
];

const persona = (over: Partial<PersonaView> & Pick<PersonaView, 'id' | 'name'>): PersonaView => ({
  prompt: 'You are kind.',
  notebook_id: null,
  model: null,
  tool_preset: null,
  created_at: '2026-11-22T01:00:00.000Z',
  updated_at: '2026-11-22T01:00:00.000Z',
  state: { model: 'none', tool_preset: 'none' },
  ...over,
});

const PERSONAS: PersonaView[] = [
  persona({
    id: 'prs_1',
    name: 'Reviewer',
    model: 'anthropic/sonnet',
    state: { model: 'ok', tool_preset: 'none' },
  }),
  persona({
    id: 'prs_2',
    name: 'Old hand',
    model: 'old/model',
    state: { model: 'gone', tool_preset: 'none' },
  }),
];

const msg = (p: Partial<MessageView> & Pick<MessageView, 'id' | 'role'>): MessageView => ({
  parentId: null,
  blocks: [],
  parts: [{ type: 'text', text: `${p.id} text` }],
  modelId: null,
  createdAt: '2026-10-14T10:00:00Z',
  status: 'complete',
  ...p,
});

const model: ModelView = {
  id: 'anthropic/sonnet',
  name: 'Sonnet',
  provider: 'Anthropic',
  hue: 'coral',
  via: 'direct',
  contextWindow: 200_000,
  status: 'ready',
};

function seed(personaId: string | null = null) {
  const messages = [msg({ id: 'm1', role: 'user' }), msg({ id: 'm2', role: 'assistant', parentId: 'm1' })];
  queryClient.setQueryData<ThreadView>(keys.thread('thr_1'), {
    id: 'thr_1',
    title: 'Pumps',
    notebookId: 'nb_1',
    model: 'anthropic/sonnet',
    messages,
    activeRun: null,
    claudeCode: null,
    effort: null,
    personaId,
    headId: 'm2',
    total: 2,
    cursor: 'm1',
    hasMore: false,
  } as ThreadView);
  queryClient.setQueryData(keys.models, [model]);
}

function answers(prompts: SavedPrompt[] = PROMPTS, personas: PersonaView[] = PERSONAS) {
  mocked.get.mockImplementation(async (path: string) => {
    if (path.startsWith('/prompts')) return { prompts };
    if (path.startsWith('/personas')) return { personas };
    return [];
  });
}

function composer() {
  const onSend = vi.fn().mockResolvedValue(true);
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <Composer threadId="thr_1" parentId="m2" onSend={onSend} notebookId="nb_1" />
        <EditorsHost />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );
  return { input: screen.getByLabelText('Message') as HTMLTextAreaElement, onSend };
}

const type = (input: HTMLTextAreaElement, value: string) => fireEvent.change(input, { target: { value } });
const enter = (input: HTMLTextAreaElement) => fireEvent.keyDown(input, { key: 'Enter' });
const toasts = () => useNotify.getState().toasts;

beforeAll(() => preloadLazyHosts());

beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  useNotify.setState({ toasts: [], history: [] });
  useUi.setState({ demo: false, paletteOpen: false, paletteQuery: '', shortcutsOpen: false });
  useEditors.setState({ open: null });
  usePrefs.getState().set('composer', { menus: true });
  for (const f of [mocked.get, mocked.post, mocked.patch, mocked.del]) f.mockReset();
  mocked.post.mockResolvedValue({});
  answers();
  seed();
});

describe('saved prompts in the "/" menu', () => {
  it('offers them after the commands, each with its first line, and a built-in command keeps its name', async () => {
    const { input } = composer();
    type(input, '/');
    const list = await screen.findByRole('listbox', { name: 'Commands' });
    await waitFor(() =>
      expect([...list.querySelectorAll('.composer__cmd')].map((n) => n.textContent)).toContain(
        '/plain-thanks',
      ),
    );
    const names = [...list.querySelectorAll('.composer__cmd')].map((n) => n.textContent);
    const own = names.filter((n) => !SLASH.some((s) => s.cmd === n));
    expect(own).toEqual(['/summarise-a-page', '/plain-thanks', '/memory-2']);
    expect(screen.getByText('Summarise {{topic}} for {{audience}}.')).toBeInTheDocument();
  });

  it('asks Core only once a slash is typed, for this notebook', async () => {
    const { input } = composer();
    expect(mocked.get.mock.calls.filter(([p]) => String(p).startsWith('/prompts'))).toEqual([]);
    type(input, '/pl');
    await waitFor(() => expect(mocked.get).toHaveBeenCalledWith('/prompts?notebook=nb_1'));
  });

  it('a prompt with no blanks goes into the message box as it is, and is not sent', async () => {
    const { input, onSend } = composer();
    type(input, '/plain');
    const option = await screen.findByRole('option', { name: /plain-thanks/ });
    fireEvent.mouseDown(option);
    await waitFor(() => expect(input.value).toBe('Thank you, that helps.'));
    expect(onSend).not.toHaveBeenCalled();
  });

  it('a prompt with blanks asks for each one, then puts the filled text in the box and sends nothing', async () => {
    const { input, onSend } = composer();
    type(input, '/summarise');
    fireEvent.mouseDown(await screen.findByRole('option', { name: /summarise-a-page/ }));
    const topic = await screen.findByLabelText('topic');
    const audience = screen.getByLabelText('audience');
    const use = screen.getByRole('button', { name: 'Put in message box' });
    expect(use).toBeDisabled();
    fireEvent.change(topic, { target: { value: 'the tides' } });
    expect(use).toBeDisabled();
    fireEvent.change(audience, { target: { value: 'a ten year old' } });
    expect(use).toBeEnabled();
    fireEvent.click(use);
    await waitFor(() => expect(input.value).toBe('Summarise the tides for a ten year old.'));
    expect(onSend).not.toHaveBeenCalled();
    expect(useEditors.getState().open).toBeNull();
  });

  it('text typed after the command fills the first blank', async () => {
    const { input } = composer();
    type(input, '/summarise');
    await screen.findByRole('option', { name: /summarise-a-page/ });
    type(input, '/summarise-a-page the tides');
    enter(input);
    expect(await screen.findByLabelText('topic')).toHaveValue('the tides');
    expect(screen.getByLabelText('audience')).toHaveValue('');
  });
});

describe('the pure parts', () => {
  it('a prompt is typed by its name in words joined by hyphens, and the first line is its hint', () => {
    const refs = promptRefs([
      saved({ id: 'a', name: 'Résumé: a Page!', body: '\n\nFirst line here\nsecond' }),
      saved({ id: 'b', name: 'resume a page', body: 'x' }),
      saved({ id: 'c', name: 'A transformation', body: 'x', kind: 'transformation' }),
    ]);
    expect(refs.map((r) => r.slash)).toEqual(['resume-a-page', 'resume-a-page-2']);
    expect(refs[0]?.hint).toBe('First line here');
    expect(hintOf('x'.repeat(100))).toHaveLength(70);
  });

  it('is read when typed in full, and unknown names are still unknown', () => {
    const env = { notebook: true, thread: true, offline: false, dev: false, effort: false };
    const list = slashFor({ ...env, prompts: promptRefs(PROMPTS) });
    expect(readTyped('/plain-thanks', list, env)).toMatchObject({ kind: 'command', slash: { id: 'prompt' } });
    expect(readTyped('/summarise-a-page the tides', list, env)).toMatchObject({ arg: 'the tides' });
    expect(readTyped('/nothing-like-it', list, env).kind).toBe('unknown');
    // Without prompts the list is the commands alone.
    expect(slashFor(env).some((s) => s.id === 'prompt')).toBe(false);
  });

  it('never gives a prompt the name of a command, even a test directive', () => {
    const taken = promptSlashes(promptRefs([saved({ id: 'a', name: 'say', body: 'x' })]));
    expect(taken[0]?.cmd).toBe('/say-2');
  });
});

describe('/persona', () => {
  const chosen = (over: Partial<PersonaChosen> = {}): PersonaChosen => ({
    thread_id: 'thr_1',
    persona_id: 'prs_1',
    model: 'anthropic/sonnet',
    tool_preset: null,
    applied: { persona: true, model: true, tool_preset: false },
    notices: [],
    previous: { persona: 'Before.', persona_id: null, model: 'anthropic/haiku' },
    ...over,
  });

  it('lists the personas with what is wrong with them, and sets the thread when one is picked', async () => {
    mocked.post.mockResolvedValue(chosen());
    const { input } = composer();
    type(input, '/persona');
    enter(input);
    expect(await screen.findByText('Persona for this thread')).toBeInTheDocument();
    expect(await screen.findByText(/Its model is no longer available/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Reviewer'));
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/threads/thr_1/persona', { persona_id: 'prs_1' }),
    );
    await waitFor(() => expect(toasts().at(-1)?.title).toBe('Reviewer is on for this thread'));
    // The toast carries the way back: it sends what the choice returned, and nothing else.
    toasts().at(-1)?.undo?.();
    await waitFor(() =>
      expect(mocked.post).toHaveBeenLastCalledWith('/threads/thr_1/persona/undo', {
        persona: 'Before.',
        persona_id: null,
        model: 'anthropic/haiku',
      }),
    );
  });

  it('a persona whose model is gone says so as a warning, and the dialog does not pretend', async () => {
    mocked.post.mockResolvedValue(
      chosen({
        persona_id: 'prs_2',
        applied: { persona: true, model: false, tool_preset: false },
        notices: [
          {
            code: 'persona.model_gone',
            title: 'old/model is no longer available',
            hint: 'Old hand could not set its model, so this thread keeps Sonnet.',
          },
        ],
      }),
    );
    const { input } = composer();
    type(input, '/persona old');
    enter(input);
    expect(await screen.findByText('Old hand')).toBeInTheDocument();
    expect(screen.queryByText('Reviewer')).toBeNull();
    fireEvent.click(screen.getByText('Old hand'));
    await waitFor(() => expect(toasts().at(-1)?.level).toBe('warn'));
    expect(toasts().at(-1)).toMatchObject({
      title: 'old/model is no longer available',
      body: 'Old hand could not set its model, so this thread keeps Sonnet.',
    });
    expect(toasts().some((t) => t.title.includes('is on for this thread'))).toBe(false);
  });

  it('asks Core about this thread, and says up front when a persona’s model is not allowed here', async () => {
    answers(PROMPTS, [
      persona({
        id: 'prs_c',
        name: 'Cloud reviewer',
        model: 'openai/gpt',
        state: { model: 'not_allowed', tool_preset: 'none' },
      }),
    ]);
    const { input } = composer();
    type(input, '/persona');
    enter(input);
    expect(await screen.findByText(/Its model is not allowed in this notebook/)).toBeInTheDocument();
    expect(mocked.get).toHaveBeenCalledWith('/personas?notebook=nb_1&thread=thr_1');
  });

  it('marks the persona on this thread and can take it off', async () => {
    seed('prs_1');
    mocked.post.mockResolvedValue(chosen({ persona_id: null, notices: [] }));
    const { input } = composer();
    type(input, '/persona');
    enter(input);
    expect(await screen.findByText('On this thread')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Take persona off' }));
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/threads/thr_1/persona', { persona_id: null }),
    );
  });
});

describe('/prompts', () => {
  it('opens the library and saves a new prompt with its place', async () => {
    mocked.post.mockResolvedValue(PROMPTS[1]);
    const { input } = composer();
    type(input, '/prompts');
    enter(input);
    expect(await screen.findByText('Prompts and personas')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'New prompt' }));
    const save = await screen.findByRole('button', { name: 'Save prompt' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ask nicely' } });
    fireEvent.change(screen.getByPlaceholderText(/Summarise \{\{topic\}\}/), {
      target: { value: 'Please explain {{thing}}.' },
    });
    expect(screen.getByText('Asks for: thing.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Where it shows'), { target: { value: 'one' } });
    fireEvent.click(save);
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/prompts', {
        kind: 'prompt',
        name: 'Ask nicely',
        body: 'Please explain {{thing}}.',
        notebook_id: 'nb_1',
      }),
    );
  });

  it('a transformation keeps its model and the switch for new sources, and warns of nothing it cannot have', async () => {
    mocked.post.mockResolvedValue(
      saved({ id: 'trf_1', name: 'Key points', body: 'x', kind: 'transformation' }),
    );
    useEditors.setState({ open: { kind: 'library', notebookId: 'nb_1', tab: 'transformations' } });
    render(
      <QueryClientProvider client={queryClient}>
        <Tooltip.Provider>
          <EditorsHost />
        </Tooltip.Provider>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'New transformation' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Key points' } });
    fireEvent.change(screen.getByLabelText(/^What to do with each source/), {
      target: { value: 'List the key points.' },
    });
    expect(screen.getByText('The source is added for you, so no {{blanks}} here.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Run on every new source' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save transformation' }));
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/prompts', {
        kind: 'transformation',
        name: 'Key points',
        body: 'List the key points.',
        notebook_id: null,
        model: null,
        apply_to_new_sources: true,
      }),
    );
  });
});
