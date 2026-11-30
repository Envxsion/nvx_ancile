/**
 * EH1f: what the engine cards add. Copilot's runtime is fetched inside NVX Ancile: the card says how big it is on the
 * button before anything downloads, shows the bytes while it runs and how a failure ended, and once stored lists where
 * with a Remove. A server Codex still has on is listed by name in Details, with what to do; an engine that takes no
 * list of MCP servers says so there.
 */
import type { EngineCard } from '@nvx/contracts';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EngineCardView, runtimeWords } from '../src/engines/EngineCards';

afterEach(cleanup);

const base = {
  id: 'copilot',
  name: 'GitHub Copilot CLI',
  maker: 'GitHub',
  transport: 'acp',
  version_pin: '1.0.0',
  installed: true,
  installed_version: '1.0.0',
  requires_node: null,
  install: {
    method: 'npm',
    package: '@github/copilot',
    command: ['copilot', '--acp'],
    docs_url: 'https://docs.github.com/copilot',
    integrity_checked: true,
  },
  sign_in: 'signed_in',
  terms: { verdict: 'allowed', words: null, source_url: null, accepted: false },
  capabilities: {
    permissions: 'ancile_gate_and_engine',
    files_via_ancile: true,
    terminal_via_ancile: true,
    images: false,
    resumes_sessions: false,
    reports_usage: false,
    data_leaves_machine: true,
  },
  state: 'ready',
  reason: null,
  model_id: 'acp/copilot',
} as const satisfies EngineCard;

const runtime = {
  name: 'Copilot runtime',
  version: '1.0.31',
  state: 'absent',
  size_bytes: 196_758_289,
  fetched_bytes: null,
  path: null,
  detail: null,
} as const;

const noop = () => undefined;
const actions = (extra: Record<string, () => void> = {}) => ({
  onInstall: noop,
  onSignIn: noop,
  onCheck: noop,
  onAccept: noop,
  ...extra,
});

describe('the runtime, before it is fetched', () => {
  it('puts the size on the button, and fetching is one press', () => {
    const fetchIt = vi.fn();
    render(<EngineCardView card={{ ...base, runtime }} actions={actions({ onFetchRuntime: fetchIt })} />);
    const button = screen.getByRole('button', { name: /Fetch runtime \(188 MB\)/ });
    fireEvent.click(button);
    expect(fetchIt).toHaveBeenCalledOnce();
  });

  it('says how far it has got while it runs, and offers no second press', () => {
    render(
      <EngineCardView
        card={{ ...base, runtime: { ...runtime, state: 'fetching', fetched_bytes: 64_000_000 } }}
        actions={actions({ onFetchRuntime: noop })}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe('Fetching the runtime, 61 MB of 188 MB');
    expect(screen.queryByRole('button', { name: /Fetch/ })).toBeNull();
  });

  it('after a failure says why and offers Fetch again', () => {
    render(
      <EngineCardView
        card={{
          ...base,
          runtime: {
            ...runtime,
            state: 'failed',
            detail: 'The downloaded files did not match the maker’s published hash.',
          },
        }}
        actions={actions({ onFetchRuntime: noop })}
      />,
    );
    expect(screen.getByText(/did not match the maker’s published hash/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Fetch again' })).toBeTruthy();
  });

  it('is not offered for an engine that is not installed, or on a computer with nothing published', () => {
    const { rerender } = render(
      <EngineCardView
        card={{ ...base, installed: false, state: 'not_installed', runtime }}
        actions={actions({ onFetchRuntime: noop })}
      />,
    );
    expect(screen.queryByRole('button', { name: /Fetch runtime/ })).toBeNull();
    rerender(
      <EngineCardView
        card={{ ...base, runtime: { ...runtime, state: 'unsupported', size_bytes: null } }}
        actions={actions({ onFetchRuntime: noop })}
      />,
    );
    expect(screen.queryByRole('button', { name: /Fetch/ })).toBeNull();
    expect(
      runtimeWords({ ...base, runtime: { ...runtime, state: 'unsupported', size_bytes: null } }),
    ).toBeNull();
  });
});

describe('the runtime, once stored', () => {
  it('lists where it is and how big, with Remove in Details', () => {
    const remove = vi.fn();
    render(
      <EngineCardView
        card={{
          ...base,
          runtime: { ...runtime, state: 'ready', path: 'C:/data/engines/runtimes/copilot/1.0.31-win32-x64' },
        }}
        actions={actions({ onFetchRuntime: noop, onRemoveRuntime: remove })}
        openDetails
      />,
    );
    expect(screen.getByText('C:/data/engines/runtimes/copilot/1.0.31-win32-x64, 188 MB')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Fetch/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(remove).toHaveBeenCalledOnce();
  });
});

describe('MCP servers on the card', () => {
  it('lists a server Codex still has on by name, with what to do', () => {
    render(
      <EngineCardView
        card={{ ...base, id: 'codex', name: 'Codex', maker: 'OpenAI', left_on: ['figma', 'notes'] }}
        actions={actions()}
        openDetails
      />,
    );
    expect(screen.getByText('Left on')).toBeTruthy();
    expect(screen.getByText('figma, notes')).toBeTruthy();
    expect(screen.getByText(/off in Codex’s settings/)).toBeTruthy();
  });

  it('says one server in the singular', () => {
    render(
      <EngineCardView
        card={{ ...base, name: 'Codex', left_on: ['figma'] }}
        actions={actions()}
        openDetails
      />,
    );
    expect(
      screen.getByText(/Turn it off in Codex’s settings\. NVX Ancile stops a turn that calls it\./),
    ).toBeTruthy();
  });

  it('says what an engine does with the offer when it is not the whole story, and nothing otherwise', () => {
    const { rerender } = render(
      <EngineCardView
        card={{
          ...base,
          mcp_note:
            'GitHub Copilot CLI takes no list of MCP servers from NVX Ancile, so it uses only its own.',
        }}
        actions={actions()}
        openDetails
      />,
    );
    expect(screen.getByText('MCP servers')).toBeTruthy();
    expect(screen.getByText(/takes no list of MCP servers/)).toBeTruthy();
    rerender(
      <EngineCardView card={{ ...base, mcp_note: null, left_on: [] }} actions={actions()} openDetails />,
    );
    expect(screen.queryByText('MCP servers')).toBeNull();
    expect(screen.queryByText('Left on')).toBeNull();
  });
});
