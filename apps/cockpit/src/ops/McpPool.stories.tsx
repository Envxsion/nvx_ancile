/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the MCP list and the shared pool
 *  Ref      |  EH1e, MC4 · UR3 (contracts/mcpPool.ts) · LI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The list in every state its contract declares: loading,
 *           |  nothing yet, a failed read, a partial finding, the lean
 *           |  view with "Show all (N)", all of it open, nothing
 *           |  hidden, servers found in other apps, the consent to
 *           |  move secrets, an advisory warning, "Not checked", and a
 *           |  refused environment name, plus long words.
 *  How      |  McpPoolView, DetectedList, DetectedImportForm and the
 *           |  advisory line drawn with fixed data (the servers as
 *           |  summary rows), so the check measures them at three
 *           |  widths in both worlds.
 * ------------------------------------------------------------------
 */

import {
  type ApiError,
  type DetectedMcpServer,
  type McpAdvisory,
  type McpDetection,
  type McpImportPreview,
  McpServerView,
} from '@nvx/contracts';
import type { ReactNode } from 'react';
import { defineStories, fixture, na } from '../../testbed/gallery/define';
import { mcpPool } from '../contracts/mcpPool';
import { ErrorState } from '../ui/ErrorState';
import { EmptyState, Skeleton } from '../ui/primitives';
import { DetectedImportForm, DetectedList, McpPoolView, McpServerSummary } from './McpPool';
import { hiddenCount, leanSplit } from './mcp';

const server = (o: Record<string, unknown>) =>
  fixture(McpServerView, {
    id: 'mcp_1',
    name: 'notes',
    transport: 'stdio',
    source: 'app',
    enabled: true,
    command: 'npx',
    args: ['-y', '@example/notes-mcp@1.2.3'],
    env: {},
    url: null,
    headers: {},
    secrets: [],
    status: 'connected',
    last_error: null,
    connected_at: '2026-11-12T08:00:00Z',
    tools: [],
    ...o,
  });

const connected = server({ id: 'mcp_1', name: 'notes', last_used_at: '2026-11-12T09:00:00Z' });
const idle = server({
  id: 'mcp_2',
  name: 'github',
  command: 'uvx',
  args: ['mcp-server-github'],
  enabled: false,
  status: 'disabled',
  connected_at: null,
  last_used_at: null,
});
const off = server({
  id: 'mcp_3',
  name: 'wiki',
  enabled: false,
  status: 'disabled',
  connected_at: null,
  last_used_at: null,
});
const used = server({
  id: 'mcp_4',
  name: 'figma',
  status: 'error',
  last_error: 'The command was not found.',
  connected_at: null,
  last_used_at: '2026-11-10T09:00:00Z',
});

const warning: McpAdvisory = {
  state: 'warning',
  package: '@example/notes-mcp@1.2.3',
  ecosystem: 'npm',
  source: 'OSV (api.osv.dev)',
  items: [{ id: 'MAL-2026-1234', summary: 'Malicious code in @example/notes-mcp (npm)', malware: true }],
  checked_at: '2026-11-12T08:00:00Z',
  note: null,
};
const notChecked: McpAdvisory = {
  state: 'not_checked',
  package: 'mcp-server-github',
  ecosystem: 'PyPI',
  source: null,
  items: [],
  checked_at: '2026-11-12T08:00:00Z',
  note: 'The advisory source did not answer, so this package was not checked.',
};

const found = (o: Partial<DetectedMcpServer>): DetectedMcpServer => ({
  app: 'codex',
  name: 'linear',
  from: 'user',
  transport: 'http',
  status: null,
  tools: null,
  secret_keys: [],
  imported: false,
  copyable: true,
  note: null,
  ...o,
});

const detection = (servers: DetectedMcpServer[], note: string | null = null): McpDetection[] => [
  { app: 'codex', found: true, via: note ? 'config' : 'status', servers, note },
  {
    app: 'cursor',
    found: true,
    via: 'config',
    servers: [found({ app: 'cursor', name: 'figma-dev', transport: 'stdio', secret_keys: ['FIGMA_TOKEN'] })],
    note: null,
  },
];

const preview = (o: Partial<McpImportPreview>): McpImportPreview => ({
  app: 'codex',
  name: 'notes',
  ancile_name: 'notes',
  transport: 'stdio',
  command: 'npx',
  args: ['-y', '@example/notes-mcp@1.2.3'],
  url: null,
  plain: { LOG_LEVEL: 'info' },
  secret_keys: ['NOTES_TOKEN'],
  existing: 'none',
  refused: [],
  ...o,
});

const noop = () => undefined;
const hosted = (v: ReactNode) => (
  <div className="st-panel">
    <section className="plug-section">{v}</section>
  </div>
);

function list(servers: McpServerView[], o: { found?: McpDetection[]; showAll?: boolean } = {}) {
  const f = o.found ?? [];
  const { lean, rest } = leanSplit(servers);
  return hosted(
    <McpPoolView
      lean={lean}
      rest={rest}
      hidden={hiddenCount(servers, f)}
      showAll={o.showAll === true}
      onToggle={noop}
      renderServer={(s) => <McpServerSummary key={s.id} server={s} />}
      extra={<DetectedList items={f} onUse={noop} onRefresh={noop} />}
    />,
  );
}

const form = (p: McpImportPreview, consent: boolean, error?: ApiError) =>
  hosted(
    <DetectedImportForm
      preview={p}
      consent={consent}
      onConsent={noop}
      onSubmit={(e) => e.preventDefault()}
      onCancel={noop}
      error={error ? <ErrorState error={error} compact /> : null}
    />,
  );

const failure: ApiError = {
  error: {
    code: 'mcp.detected_not_found',
    title: 'notes is not in codex’s MCP list',
    hint: 'It may have been removed or its folder is no longer trusted. Refresh the list and try again.',
    retryable: false,
    trace_id: 'trc_gallery',
    attempts: [],
    context: {},
  },
};

export default defineStories({
  id: 'ops.mcp-pool',
  title: 'MCP servers list',
  minTile: [320, 760],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low' },
  contract: mcpPool,
  states: {
    cancelled: na('Closing the copy dialog changes nothing; there is nothing in flight to cancel.'),
    offline: na(
      'A Core that is away shows the shell’s banner and the shared failed read; this list adds nothing.',
    ),
    private: na('The list is for the whole install, not for one notebook.'),
    noKey: na('MCP servers do not use a provider key.'),
    overBudget: na('Running a server does not spend.'),
    modelUnavailable: na('MCP servers do not call a model.'),

    loading: () => hosted(<Skeleton lines={2} label="Loading servers" />),
    empty: () =>
      hosted(
        <EmptyState
          icon="node"
          title="No MCP servers yet"
          body="Add one to give the assistant its tools: a command NVX Ancile starts on this computer, or an address it connects to. GitHub is one click."
          action={{ label: 'Add server', onClick: noop }}
        />,
      ),
    error: () => form(preview({}), true, failure),
    partial: () =>
      list([connected, idle], {
        showAll: true,
        found: detection(
          [found({ name: 'linear' })],
          'Codex did not answer, so only its config files were read.',
        ),
      }),
    hardText: (c) =>
      list(
        [
          server({
            name: c.str.slug,
            command: c.str.command,
            args: [],
            last_used_at: '2026-11-12T09:00:00Z',
            advisory: { ...notChecked, package: c.str.unbroken },
          }),
          idle,
        ],
        {
          showAll: true,
          found: detection([
            found({
              name: c.str.slug,
              secret_keys: [c.str.unbroken],
              note: c.str.paragraph,
              copyable: false,
            }),
          ]),
        },
      ),

    lean: () => list([connected, idle, off, used]),
    showAll: () =>
      list([connected, idle, off, used], {
        showAll: true,
        found: detection([found({ name: 'linear', status: 'running', tools: 14 })]),
      }),
    nothingHidden: () => list([connected, used]),
    detected: () =>
      list([connected], {
        showAll: true,
        found: detection([
          found({ name: 'linear', status: 'running', tools: 14 }),
          found({
            name: 'figma',
            from: 'plugin',
            copyable: false,
            note: 'A Codex plugin provides this server. It cannot be copied.',
          }),
          found({ name: 'notes', imported: true, transport: 'stdio' }),
        ]),
      }),
    consentNeeded: () => form(preview({}), false),
    advisoryWarning: () =>
      list([server({ name: 'notes', advisory: warning, last_used_at: '2026-11-12T09:00:00Z' })]),
    advisoryNotChecked: () =>
      list([server({ name: 'github', command: 'uvx', args: ['mcp-server-github'], advisory: notChecked })]),
    envRefused: () =>
      form(
        preview({
          name: 'hijack',
          ancile_name: 'hijack',
          plain: {},
          secret_keys: [],
          refused: [
            {
              name: 'LD_PRELOAD',
              reason:
                'LD_PRELOAD changes how programs on this computer start or what code they load, so NVX Ancile will not set it for a server.',
            },
          ],
        }),
        false,
      ),
  },
});
