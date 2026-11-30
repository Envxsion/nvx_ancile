/**
 * EH1e, MC4: the MCP list shows servers that are connected or have been used; the rest sit behind "Show all (N)",
 * with the servers found in other apps. The copy dialog asks for consent before secrets move, and refuses a
 * hijacking environment name.
 */
import type { McpDetection, McpImportPreview, McpServerView } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { DetectedImportForm } from '../src/ops/McpPool';
import { McpServersSection } from '../src/ops/McpServers';
import { hiddenCount, isLeanServer, leanSplit } from '../src/ops/mcp';

const mocked = api as unknown as Record<'get' | 'post' | 'put' | 'patch' | 'del', ReturnType<typeof vi.fn>>;
const wrap = (ui: ReactNode) => render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

const server = (p: Partial<McpServerView> = {}): McpServerView => ({
  id: 'srv:notes',
  name: 'notes',
  transport: 'stdio',
  source: 'app',
  enabled: true,
  command: 'npx',
  args: [],
  env: {},
  url: null,
  headers: {},
  secrets: [],
  status: 'connected',
  last_error: null,
  connected_at: new Date().toISOString(),
  tools: [],
  last_used_at: null,
  ...p,
});

const detection = (n: { copyable?: boolean; imported?: boolean }[]): McpDetection[] => [
  {
    app: 'codex',
    found: true,
    via: 'config',
    note: null,
    servers: n.map((o, i) => ({
      app: 'codex' as const,
      name: `found-${i}`,
      from: 'user' as const,
      transport: 'stdio' as const,
      status: null,
      tools: null,
      secret_keys: [],
      imported: o.imported ?? false,
      copyable: o.copyable ?? true,
      note: null,
    })),
  },
];

describe('the lean split', () => {
  const connected = server({ id: 'a', name: 'a' });
  const usedBefore = server({ id: 'b', name: 'b', status: 'error', last_used_at: '2026-11-10T00:00:00Z' });
  const off = server({ id: 'c', name: 'c', enabled: false, status: 'disabled' });
  const failedNeverUsed = server({ id: 'd', name: 'd', status: 'error' });

  const connecting = server({ id: 'e', name: 'e', status: 'connecting', connected_at: null });
  const offAndUsed = server({
    id: 'f',
    name: 'f',
    enabled: false,
    status: 'disabled',
    last_used_at: '2026-11-10T00:00:00Z',
  });
  const offAndFailed = server({ id: 'g', name: 'g', enabled: false, status: 'error' });

  it('keeps servers that are connected, connecting, failing while on, or have been used', () => {
    expect(
      [connected, usedBefore, off, failedNeverUsed, connecting, offAndUsed, offAndFailed].map(isLeanServer),
    ).toEqual([true, true, false, true, true, true, false]);
    const { lean, rest } = leanSplit([connected, usedBefore, off, failedNeverUsed, offAndFailed]);
    expect(lean.map((s) => s.name)).toEqual(['a', 'b', 'd']);
    expect(rest.map((s) => s.name)).toEqual(['c', 'g']);
  });

  it('counts what Show all holds: unused servers and servers still in other apps, not copied ones or ones that cannot be', () => {
    const list = [connected, off, offAndFailed];
    expect(hiddenCount(list, [])).toBe(2);
    expect(hiddenCount(list, detection([{}, { imported: true }, { copyable: false }, {}]))).toBe(4);
    expect(hiddenCount([connected], [])).toBe(0);
  });
});

describe('the list', () => {
  beforeEach(() => {
    queryClient.clear();
    for (const f of Object.values(mocked)) f.mockReset();
  });
  afterEach(() => vi.restoreAllMocks());

  const serve = (servers: McpServerView[], found: McpDetection[] = []) =>
    mocked.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/mcp/detected')) return { items: found };
      if (path === '/mcp/servers') return { items: servers };
      if (path === '/mcp/approvals') return { items: [] };
      return { items: [] };
    });

  it('shows connected and used servers, hides the rest behind Show all (N), and opens them on request', async () => {
    serve([
      server({ id: 'a', name: 'alpha' }),
      server({ id: 'b', name: 'beta', enabled: false, status: 'disabled' }),
      server({ id: 'c', name: 'gamma', enabled: false, status: 'error', last_error: 'no command' }),
    ]);
    wrap(<McpServersSection />);
    expect(await screen.findByText('alpha')).toBeInTheDocument();
    expect(screen.queryByText('beta')).toBeNull();
    expect(screen.queryByText('gamma')).toBeNull();
    const button = screen.getByRole('button', { name: 'Show all (2)' });
    fireEvent.click(button);
    expect(await screen.findByText('beta')).toBeInTheDocument();
    expect(screen.getByText('gamma')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    await waitFor(() => expect(screen.queryByText('beta')).toBeNull());
  });

  it('has no button when nothing is hidden', async () => {
    serve([server({ id: 'a', name: 'alpha' })]);
    wrap(<McpServersSection />);
    expect(await screen.findByText('alpha')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
  });

  it('counts servers found in other apps in the button, and lists them when it is open', async () => {
    serve([server({ id: 'a', name: 'alpha' })], detection([{}, {}]));
    wrap(<McpServersSection />);
    const button = await screen.findByRole('button', { name: 'Show all (2)' });
    fireEvent.click(button);
    expect(await screen.findByText('found-0')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Use in NVX Ancile' })).toHaveLength(2);
  });

  it('says no server is connected or used when everything is behind Show all', async () => {
    serve([server({ id: 'b', name: 'beta', enabled: false, status: 'disabled' })]);
    wrap(<McpServersSection />);
    expect(await screen.findByText('No server is connected or used yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show all (1)' })).toBeInTheDocument();
  });

  it('says a failed look in other apps changes nothing: the list still shows', async () => {
    mocked.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/mcp/detected')) throw new Error('offline');
      if (path === '/mcp/servers') return { items: [server({ id: 'a', name: 'alpha' })] };
      return { items: [] };
    });
    wrap(<McpServersSection />);
    expect(await screen.findByText('alpha')).toBeInTheDocument();
  });

  it('shows a warning from the advisory check on the card, and a clear result shows nothing', async () => {
    const advisory = (state: 'clear' | 'warning' | 'not_checked') => ({
      state,
      package: 'bad-pkg@1.0.0',
      ecosystem: 'npm' as const,
      source: 'OSV',
      items: state === 'warning' ? [{ id: 'MAL-1', summary: 'Malicious code', malware: true }] : [],
      checked_at: '2026-11-12T08:00:00Z',
      note:
        state === 'not_checked'
          ? 'The advisory source did not answer, so this package was not checked.'
          : null,
    });
    serve([
      server({ id: 'a', name: 'alpha', advisory: advisory('warning') }),
      server({ id: 'b', name: 'beta', advisory: advisory('clear') }),
      server({ id: 'c', name: 'gamma', advisory: advisory('not_checked') }),
    ]);
    wrap(<McpServersSection />);
    expect(await screen.findByText(/A public advisory names bad-pkg@1.0.0/)).toBeInTheDocument();
    expect(screen.getByText(/MAL-1/)).toBeInTheDocument();
    expect(screen.getByText(/Not checked: The advisory source did not answer/)).toBeInTheDocument();
    expect(screen.getAllByText(/bad-pkg@1.0.0/)).toHaveLength(1);
  });
});

describe('the copy dialog', () => {
  const preview = (o: Partial<McpImportPreview> = {}): McpImportPreview => ({
    app: 'codex',
    name: 'notes',
    ancile_name: 'notes',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'notes'],
    url: null,
    plain: {},
    secret_keys: ['NOTES_TOKEN'],
    existing: 'none',
    refused: [],
    ...o,
  });

  it('keeps the button off until the person agrees to move a secret, and never shows a value', () => {
    const onSubmit = vi.fn((e: { preventDefault(): void }) => e.preventDefault());
    const { rerender } = render(
      <DetectedImportForm
        preview={preview()}
        consent={false}
        onConsent={() => {}}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByText('NOTES_TOKEN')).toBeInTheDocument();
    const go = screen.getByRole('button', { name: 'Copy to NVX Ancile' });
    expect(go).toBeDisabled();
    rerender(
      <DetectedImportForm
        preview={preview()}
        consent
        onConsent={() => {}}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'Copy to NVX Ancile' })).toBeEnabled();
    expect(screen.getByRole('checkbox')).toBeChecked();
  });

  it('asks for no consent when nothing is secret, and refuses a hijacking name whatever is ticked', () => {
    const { rerender } = render(
      <DetectedImportForm
        preview={preview({ secret_keys: [] })}
        consent={false}
        onConsent={() => {}}
        onSubmit={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy to NVX Ancile' })).toBeEnabled();
    rerender(
      <DetectedImportForm
        preview={preview({
          secret_keys: [],
          refused: [{ name: 'LD_PRELOAD', reason: 'It changes what code programs load.' }],
        })}
        consent
        onConsent={() => {}}
        onSubmit={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('LD_PRELOAD cannot be set for a server.');
    expect(screen.getByRole('button', { name: 'Copy to NVX Ancile' })).toBeDisabled();
  });
});
