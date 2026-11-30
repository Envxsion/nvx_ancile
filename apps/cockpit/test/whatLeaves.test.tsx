/**
 * ------------------------------------------------------------------
 *  Title    |  What leaves this computer: the panel
 *  Ref      |  ST1 §5.7 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The panel as a person meets it: nothing connected says
 *           |  so and why; a keyed provider is listed with its control;
 *           |  a private notebook says what it stops; a read that
 *           |  fails is named with Try again; and it only ever reads.
 * ------------------------------------------------------------------
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    params,
    hash,
    ...rest
  }: {
    children: ReactNode;
    to: string;
    params?: { group: string };
    hash?: string;
  }) => (
    <a href="#x" data-to={to} data-group={params?.group} data-hash={hash} {...rest}>
      {children}
    </a>
  ),
}));

/** What Core says to each read. An Error is a read that fails. */
const core = vi.hoisted(() => ({ replies: {} as Record<string, unknown> }));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  const get = vi.fn((path: string) => {
    const reply = core.replies[path];
    if (reply === undefined)
      return Promise.reject(
        new real.ApiCallError(404, real.localError('core.not_found', 'Not found', 'Try again.', 't')),
      );
    return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
  });
  const never = vi.fn(() => Promise.reject(new Error('this panel only reads')));
  return { ...real, api: { get, post: never, put: never, patch: never, del: never } };
});

import { ApiCallError, api, localError, OfflineError } from '../src/lib/api';
import { useConnection } from '../src/lib/connection';
import { queryClient } from '../src/lib/query';
import { WhatLeaves } from '../src/routes/settings/panels/WhatLeaves';
import { usePrivateOpen } from '../src/settings/privateOpen';
import { useUi } from '../src/state/ui';

/* ---- what Core would say ------------------------------------------------------------------- */

const model = (o: Record<string, unknown> = {}) => ({
  id: 'anthropic/sonnet',
  display_name: 'Sonnet',
  provider: 'anthropic',
  family: 'claude',
  via: 'direct',
  context_window: 200_000,
  max_output: 8_000,
  capabilities: ['tools'],
  price: { input_per_mtok: 3, output_per_mtok: 15 },
  status: 'ready',
  billing: { kind: 'key', payer: 'you' },
  secret: 'ANTHROPIC_API_KEY',
  offline: false,
  local: false,
  ...o,
});

const claude = (o: Record<string, unknown> = {}) => ({
  installed: false,
  version: null,
  path: null,
  version_ok: true,
  min_version: '2.0.0',
  signed_in: false,
  auth_method: null,
  plan: null,
  projects_dir: null,
  config_dir: null,
  install: { state: 'idle', error: null },
  verification: { state: 'unchecked', error: null },
  sdk: { ready: true, version: '1', error: null },
  settings: {
    auto_install: true,
    auto_import: true,
    exclude_folders: [],
    claude_telemetry: true,
    factcheck_judges: 1,
  },
  ...o,
});

const server = (o: Record<string, unknown> = {}) => ({
  id: 'linear',
  name: 'Linear',
  transport: 'http',
  source: 'app',
  enabled: true,
  command: null,
  args: [],
  env: {},
  url: 'https://mcp.linear.app/mcp',
  headers: {},
  secrets: [],
  status: 'connected',
  last_error: null,
  connected_at: null,
  tools: [],
  ...o,
});

const embedOption = (o: Record<string, unknown> = {}) => ({
  model_id: 'fastembed/bge-small',
  name: 'BGE small',
  provider: 'fastembed',
  local: true,
  installed: true,
  multilingual: false,
  dim: 384,
  locked: false,
  note: null,
  ...o,
});

const policy = (decisions: boolean, web: boolean) => ({
  policy: {
    decisions_off_machine: { allowed_in_private: decisions },
    passive_memory: { allowed_in_private: false },
    verdict_cache_global: { allowed_in_private: false },
    factcheck_web: { allowed_in_private: web },
    signals_shared: { allowed_in_private: false },
  },
  rows: [],
});

/** Nothing connected: every read answers, and every route is off. */
const quiet = (): Record<string, unknown> => ({
  '/models': { items: [] },
  '/claude-code/status': claude(),
  '/credentials': { items: [] },
  '/automations': { items: [] },
  '/decisions': { settings: {}, routes: [], meters: [], recent: [], local_available: false },
  '/knowledge/embeddings/config': {
    model_id: 'fastembed/bge-small',
    name: 'BGE small',
    local_model_id: 'fastembed/bge-small',
    local_name: 'BGE small',
    options: [embedOption()],
    remote_unlocked: false,
  },
  '/factcheck/web': {
    ready: false,
    via: null,
    reason: 'none',
    spent_today_usd: 0,
    cap_usd: 0.25,
    routes: [],
  },
  '/mcp/servers': [],
  '/compute/status': { configured: false, reachable: false, sample: false, provider: null },
  '/license/details': { build: 'free', features: [] },
  '/telemetry': { consent: 'unset', endpoint: false, queued: 0, last_sent_at: null },
  '/models/watch': {
    providers: [],
    lines: [],
    models: [],
    changes: [],
    bundled_prices_date: null,
    openrouter_prices: false,
  },
  // FR1: the free models check is switched off, so it sends nothing.
  '/free/offers': { offers: [], settings: { check: false } },
});

const reads = () => vi.mocked(api.get).mock.calls.map((c) => c[0]);

const wrap = (ui: ReactNode) => render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
const rows = () => screen.getAllByRole('listitem');
const row = (label: string) => {
  const found = rows().find((r) => within(r).queryByText(label));
  if (!found) throw new Error(`no row called ${label}`);
  return found;
};

beforeEach(() => {
  queryClient.clear();
  vi.mocked(api.get).mockClear();
  core.replies = quiet();
  usePrivateOpen.setState({ open: false });
  useUi.setState({ demo: false });
  useConnection.setState({ status: 'online', failures: 0, since: null, everOnline: true });
});
afterEach(() => {
  delete (window as { __NVX_DESKTOP__?: unknown }).__NVX_DESKTOP__;
});

describe('nothing connected', () => {
  it('says so, and why, once every read is in', async () => {
    const { container } = wrap(<WhatLeaves />);
    // Until they arrive, one line says it is reading: once.
    expect(screen.getAllByText('Reading what is connected')).toHaveLength(1);
    expect(await screen.findByText('Nothing leaves this computer right now.')).toBeInTheDocument();
    expect(screen.queryByText('Reading what is connected')).toBeNull();
    expect(container).toHaveTextContent(
      'No cloud model, Claude Code, rented machine, hosted helper model, provider for meaning search, web search for fact-checks or remote tool server is connected.',
    );
    expect(container).toHaveTextContent(
      'Sync, memory backup, Claude Code’s own usage reporting, usage stats, the price list check, the free models check and update checks are not sending anything.',
    );
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('only reads, and leaves out what does not apply here', async () => {
    wrap(<WhatLeaves />);
    await screen.findByText('Nothing leaves this computer right now.');
    for (const call of [api.post, api.put, api.patch, api.del]) expect(call).not.toHaveBeenCalled();
    // No private notebook, no desktop shell, no Pro sync: none of those is asked.
    expect(reads()).not.toContain('/privacy/policy');
    expect(reads()).not.toContain('/system/updates');
    expect(reads()).not.toContain('/pro/sync/status');
    expect(reads()).not.toContain('/compute/nodes');
  });
});

describe('a keyed provider', () => {
  it('is listed with what goes out and a link to its control', async () => {
    core.replies['/models'] = {
      items: [
        model(),
        model({ id: 'openai/gpt', provider: 'openai', status: 'needs_key' }),
        model({ id: 'ollama/llama', provider: 'ollama', local: true }),
        model({ id: 'claude-code/sonnet', provider: 'claude_code', status: 'signed_out' }),
      ],
    };
    wrap(<WhatLeaves />);
    const cloud = await waitFor(() => row('Cloud models'));
    expect(cloud).toHaveTextContent('Anthropic. Sends your messages and the text a reply draws on.');
    // A key with no model ready, a model on this computer and Claude Code signed out are not on the list.
    expect(rows()).toHaveLength(1);
    expect(cloud).not.toHaveTextContent('OpenAI');
    expect(cloud).not.toHaveTextContent('Ollama');
    const link = within(cloud).getByRole('link', { name: 'Change Cloud models' });
    expect(link).toHaveTextContent('Change');
    expect(link).toHaveAttribute('data-group', 'models');
    expect(link).toHaveAttribute('data-hash', 'modelsList');
    // Not a private notebook: nothing is said about one.
    expect(cloud).not.toHaveTextContent('private');
    expect(screen.queryByText('Nothing leaves this computer right now.')).toBeNull();
  });

  it('lists a route only when it is on, not when it is possible', async () => {
    core.replies['/credentials'] = { items: [{ id: 'memory_remote', set: true }] };
    core.replies['/automations'] = { items: [{ id: 'memory_backup', enabled: false, setup: null }] };
    core.replies['/license/details'] = { build: 'pro', features: [{ id: 'sync', unlocked: true }] };
    core.replies['/pro/sync/status'] = { enabled: true, read_only: true, needs_licence: false };
    wrap(<WhatLeaves />);
    await screen.findByText('Nothing leaves this computer right now.');
    expect(reads()).toContain('/pro/sync/status');
  });

  it('lists memory backup and sync once they are on, each with its control', async () => {
    core.replies['/credentials'] = { items: [{ id: 'memory_remote', set: true }] };
    core.replies['/automations'] = { items: [{ id: 'memory_backup', enabled: true, setup: null }] };
    core.replies['/license/details'] = { build: 'pro', features: [{ id: 'sync', unlocked: true }] };
    core.replies['/pro/sync/status'] = { enabled: true, read_only: false, needs_licence: false };
    wrap(<WhatLeaves />);
    const backup = await waitFor(() => row('Memory backup'));
    expect(backup).toHaveTextContent('Every hour. Sends your memory files.');
    expect(within(backup).getByRole('link')).toHaveAttribute('data-group', 'knowledge');
    expect(within(backup).getByRole('link')).toHaveAttribute('data-hash', 'backup');
    const sync = await waitFor(() => row('Sync between your computers'));
    expect(sync).toHaveTextContent('On. Sends your notebooks, threads, notes and settings, encrypted.');
    expect(within(sync).getByRole('link')).toHaveAttribute('data-group', 'computer');
    expect(within(sync).getByRole('link')).toHaveAttribute('data-hash', 'sync');
  });

  it('says a route sends nothing from your notebooks, when that is so', async () => {
    core.replies['/telemetry'] = { consent: 'granted', endpoint: true, queued: 0, last_sent_at: null };
    core.replies['/models/watch'] = {
      providers: [],
      lines: [],
      models: [],
      changes: [],
      bundled_prices_date: null,
      openrouter_prices: true,
    };
    wrap(<WhatLeaves />);
    const stats = await waitFor(() => row('Anonymous usage stats'));
    expect(stats).toHaveTextContent('Nothing from your notebooks.');
    const price = await waitFor(() => row('Price list check'));
    expect(price).toHaveTextContent('On. Sends nothing: it only downloads a public price list.');
    expect(price).not.toHaveTextContent('Nothing from your notebooks');
  });

  it('names what the free models check sends, and says it sends nothing from a notebook', async () => {
    core.replies['/free/offers'] = { offers: [], settings: { check: true } };
    wrap(<WhatLeaves />);
    const free = await waitFor(() => row('Free models check'));
    expect(free).toHaveTextContent(
      'Once a day. Sends this computer’s address and the app’s name to OpenRouter and models.dev. Nothing from your notebooks.',
    );
    expect(within(free).getByRole('link')).toHaveAttribute('data-group', 'models');
  });

  it('asks the desktop app about updates, and a browser tab not at all', async () => {
    (window as { __NVX_DESKTOP__?: unknown }).__NVX_DESKTOP__ = { version: '0.1.2' };
    core.replies['/system/updates'] = { channel: 'beta', beta_available: true };
    wrap(<WhatLeaves />);
    const update = await waitFor(() => row('Update check'));
    expect(update).toHaveTextContent('Beta channel. Sends your app version, system and channel');
    expect(update).toHaveTextContent('The check does not include your licence.');
    expect(update).toHaveTextContent('Nothing from your notebooks.');
    expect(within(update).getByRole('link')).toHaveAttribute('data-hash', 'updateChannel');
  });

  it('counts a tool server only when it is on, working and away from this computer', async () => {
    core.replies['/mcp/servers'] = [
      server(),
      server({ id: 'down', name: 'Down', status: 'error' }),
      server({ id: 'off', name: 'Off', enabled: false, status: 'disabled' }),
      server({ id: 'near', name: 'Near', url: 'http://localhost:9000/mcp' }),
      server({ id: 'lan', name: 'Lan', url: 'http://192.168.1.4/mcp' }),
      server({ id: 'cmd', name: 'Cmd', transport: 'stdio', url: null, command: 'npx' }),
    ];
    wrap(<WhatLeaves />);
    const tools = await waitFor(() => row('Tool servers at a web address'));
    expect(tools).toHaveTextContent('Linear. Sends the details of each tool call.');
  });

  it('counts a rented machine only while it runs', async () => {
    core.replies['/compute/status'] = {
      configured: true,
      reachable: true,
      sample: false,
      provider: 'runpod',
    };
    core.replies['/compute/nodes'] = {
      items: [
        { id: 'a', provider: 'runpod', observed_state: 'running' },
        { id: 'b', provider: 'runpod', observed_state: 'stopped' },
        { id: 'c', provider: 'local', observed_state: 'running' },
        { id: 'd', provider: 'fake', observed_state: 'running' },
      ],
    };
    wrap(<WhatLeaves />);
    const rented = await waitFor(() => row('Rented machine'));
    expect(rented).toHaveTextContent('1 running on RunPod.');
  });

  it('lists meaning search only when its model is away from this computer', async () => {
    core.replies['/knowledge/embeddings/config'] = {
      model_id: 'openai/text-embedding-3-small',
      name: 'text-embedding-3-small',
      local_model_id: 'fastembed/bge-small',
      local_name: 'BGE small',
      options: [
        embedOption(),
        embedOption({
          model_id: 'openai/text-embedding-3-small',
          name: 'text-embedding-3-small',
          provider: 'openai',
          local: false,
        }),
      ],
      remote_unlocked: true,
    };
    wrap(<WhatLeaves />);
    const search = await waitFor(() => row('Meaning search on a provider'));
    expect(search).toHaveTextContent('text-embedding-3-small. Sends passages of your sources.');
    expect(within(search).getByRole('link')).toHaveAttribute('data-hash', 'embedding');
  });

  it('lists Claude Code and its own reporting only while it is signed in', async () => {
    core.replies['/claude-code/status'] = claude({ installed: true, signed_in: true });
    wrap(<WhatLeaves />);
    const code = await waitFor(() => row('Claude Code'));
    expect(code).toHaveTextContent('Signed in. Sends your messages and the files it reads, to Anthropic.');
    expect(await waitFor(() => row('Claude Code’s own usage data'))).toBeInTheDocument();
  });
});

describe('a private notebook', () => {
  beforeEach(() => {
    core.replies['/models'] = { items: [model()] };
    core.replies['/decisions'] = {
      settings: {},
      routes: [
        { id: 'cf_clef_flash', label: 'Clef flash', state: 'ready', runs_on_this_machine: false },
        { id: 'local_jev', label: 'Jev on this computer', state: 'ready', runs_on_this_machine: true },
      ],
      meters: [],
      recent: [],
      local_available: true,
    };
    core.replies['/factcheck/web'] = {
      ready: true,
      via: 'google',
      reason: null,
      spent_today_usd: 0,
      cap_usd: 0.25,
      routes: [{ id: 'google', label: 'Gemini with Google Search', state: 'ready' }],
    };
    core.replies['/telemetry'] = { consent: 'granted', endpoint: true, queued: 0, last_sent_at: null };
    core.replies['/mcp/servers'] = [server()];
    usePrivateOpen.setState({ open: true });
  });

  it('says what it stops and why, and what it does not', async () => {
    core.replies['/privacy/policy'] = policy(true, false);
    wrap(<WhatLeaves />);
    const cloud = await waitFor(() => row('Cloud models'));
    expect(cloud).toHaveAttribute('data-private', 'off');
    expect(cloud).toHaveTextContent('Off in private notebooks.');
    expect(cloud).toHaveTextContent('A private notebook answers with models on this computer only.');

    // The person allowed hosted helpers in private notebooks; they did not allow the web.
    const helpers = await waitFor(() => row('Hosted helper models'));
    expect(helpers).toHaveTextContent('Clef flash. Sends a short summary of the turn.');
    expect(helpers).not.toHaveTextContent('Jev on this computer');
    expect(helpers).toHaveAttribute('data-private', 'on');
    expect(helpers).toHaveTextContent('Still on in private notebooks. You allowed it in Settings.');
    const web = await waitFor(() => row('Web look-ups for fact-checks'));
    expect(web).toHaveAttribute('data-private', 'off');
    expect(web).toHaveTextContent('Off in private notebooks.');

    // A tool server away from this computer is stopped unless the notebook allows it (PF1).
    const tools = await waitFor(() => row('Tool servers at a web address'));
    expect(tools).toHaveAttribute('data-private', 'off');
    expect(tools).toHaveTextContent('Off in private notebooks.');
    expect(tools).toHaveTextContent('unless you allow that server for the notebook');

    // A route that sends nothing from a notebook has no private note.
    const stats = await waitFor(() => row('Anonymous usage stats'));
    expect(stats).not.toHaveAttribute('data-private');
    expect(stats).not.toHaveTextContent('private');
    expect(reads()).toContain('/privacy/policy');
  });

  it('does not say a route is off in private notebooks before it knows what the person allowed', async () => {
    core.replies['/privacy/policy'] = new ApiCallError(
      400,
      localError('core.bad', 'Core would not say', 'Try again.', 't'),
    );
    wrap(<WhatLeaves />);
    const cloud = await waitFor(() => row('Cloud models'));
    expect(cloud).not.toHaveAttribute('data-private');
    expect(cloud).not.toHaveTextContent('private');
    expect(await screen.findByText('Could not read private notebook settings')).toBeInTheDocument();
  });
});

describe('a read that fails', () => {
  it('is named with Try again, while the rest of the list stays', async () => {
    core.replies['/models'] = { items: [model()] };
    core.replies['/mcp/servers'] = new ApiCallError(
      400,
      localError('core.bad', 'Core said no', 'Try again.', 't'),
    );
    wrap(<WhatLeaves />);
    expect(await screen.findByText('Could not read tool servers')).toBeInTheDocument();
    expect(row('Cloud models')).toBeInTheDocument();
    // It cannot say nothing leaves while a read is missing.
    expect(screen.queryByText('Nothing leaves this computer right now.')).toBeNull();

    core.replies['/mcp/servers'] = [server()];
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/Linear\. Sends the details of each tool call\./)).toBeInTheDocument();
    expect(screen.queryByText('Could not read tool servers')).toBeNull();
  });

  it('is one line when Core is away, with one Try again for all', async () => {
    const away = new OfflineError(new Error('refused'));
    core.replies = Object.fromEntries(Object.keys(quiet()).map((p) => [p, away]));
    wrap(<WhatLeaves />);
    expect(await screen.findByText('Could not read what is connected')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
    expect(screen.queryByText(/^Could not read (models|tool servers)/)).toBeNull();
    expect(screen.queryByText('Nothing leaves this computer right now.')).toBeNull();
    const before = reads().length;
    core.replies = quiet();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    await screen.findByText('Nothing leaves this computer right now.');
    expect(reads().length).toBeGreaterThan(before);
  });
});

describe('the sample workspace', () => {
  it('says nothing is connected and makes no call', () => {
    useUi.setState({ demo: true });
    wrap(<WhatLeaves />);
    expect(screen.getByText('Sample workspace: nothing is connected.')).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();
    expect(screen.queryByText('Reading what is connected')).toBeNull();
  });
});
