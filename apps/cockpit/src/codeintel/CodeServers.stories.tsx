/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Code intelligence servers
 *  Ref      |  UR3 · CD1a · contracts/codeServers.contract.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares: loading, an error,
 *           |  Core away, hard text, and each server's own states:
 *           |  off, found on this computer, installing, starting,
 *           |  ready, crashed and an install that failed.
 *  How      |  Fixtures only: CodeServersCard is drawn from plain
 *           |  data, so no story calls Core.
 * ------------------------------------------------------------------
 */

import type { CodeServerView } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import codeServersSettings from '../contracts/codeServers.contract';
import { CodeServersCard, type CodeServersViewProps } from './CodeServers';

const wrap = (node: ReactNode) => (
  <div style={{ padding: 12, minWidth: 0, height: '100%', boxSizing: 'border-box', overflow: 'auto' }}>
    {node}
  </div>
);

const MB = 1024 * 1024;

const server = (over: Partial<CodeServerView> & Pick<CodeServerView, 'id'>): CodeServerView => ({
  kind: 'language_server',
  name: 'TypeScript',
  languages: 'TypeScript and JavaScript',
  state: 'off',
  enabled: false,
  found_on_path: false,
  source: 'none',
  version: 'typescript-language-server 5.3.0 with TypeScript 5.9.3',
  size_bytes: 26 * MB,
  fetched_bytes: null,
  running: 0,
  detail: null,
  ...over,
});

/** The four servers and ast-grep (CD1b), with the given ones changed. */
const four = (
  over: Partial<Record<CodeServerView['id'], Partial<CodeServerView>>> = {},
): CodeServerView[] => [
  server({ id: 'typescript', ...over.typescript }),
  server({
    id: 'python',
    name: 'Python',
    languages: 'Python',
    version: 'Pyright 1.1.414',
    size_bytes: 19 * MB,
    ...over.python,
  }),
  server({
    id: 'rust',
    name: 'Rust',
    languages: 'Rust',
    version: 'rust-analyzer 2026-11-16',
    size_bytes: 17 * MB,
    ...over.rust,
  }),
  server({
    id: 'go',
    name: 'Go',
    languages: 'Go',
    version: 'gopls v0.24.0',
    size_bytes: null,
    ...over.go,
  }),
  server({
    id: 'ast-grep',
    kind: 'structure_search',
    name: 'ast-grep',
    languages: 'Search and rewrite by code structure, in most languages',
    version: 'ast-grep 0.51.3',
    size_bytes: 16 * MB,
    ...over['ast-grep'],
  }),
];

const card = (p: Partial<CodeServersViewProps>) =>
  wrap(
    <CodeServersCard
      state="ready"
      onTurnOn={() => undefined}
      onTurnOff={() => undefined}
      onRetry={() => undefined}
      servers={four()}
      {...p}
    />,
  );

const stories = defineStories({
  id: 'codeintel.servers',
  title: 'Code intelligence servers (Settings)',
  minTile: [320, 480],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'low' },
  contract: codeServersSettings,
  states: {
    loading: () => card({ state: 'loading' }),
    empty: na('The four servers and ast-grep are always listed; there is no empty list.'),
    error: () => card({ state: 'error' }),
    partial: na('The list comes whole from Core, or not at all (the error state).'),
    cancelled: na(
      'Turning a server off asks nothing and can be undone by turning it on; nothing runs long enough to cancel.',
    ),
    offline: () => card({ state: 'offline' }),
    private: na(
      'Language servers run on this computer and read only the notebook’s project folder, private or not; nothing is sent.',
    ),
    noKey: na(
      'No server needs a key: each is fetched from its maker’s published release and checked by its hash.',
    ),
    overBudget: na('Nothing here spends: a fetch is a download, not a model call.'),
    modelUnavailable: na('A language server is not a model; its own states are listed below.'),
    aLotOfData: na('There are five rows, always.'),
    hardText: (c: StoryCtx) =>
      card({
        servers: four({
          typescript: { name: c.str.model, languages: c.str.german },
          python: { state: 'crashed', detail: c.str.german },
        }),
      }),
    off: () => card({}),
    foundOnThisComputer: () =>
      card({
        servers: four({
          typescript: { found_on_path: true },
          go: { found_on_path: true, size_bytes: null },
          'ast-grep': { found_on_path: true },
        }),
      }),
    installing: () =>
      card({
        servers: four({
          typescript: { state: 'installing', enabled: false, fetched_bytes: 11 * MB },
        }),
      }),
    starting: () =>
      card({
        servers: four({ typescript: { state: 'starting', enabled: true, source: 'fetched' } }),
      }),
    ready: () =>
      card({
        servers: four({
          typescript: { state: 'ready', enabled: true, source: 'fetched', running: 2 },
          python: { state: 'ready', enabled: true, source: 'found', found_on_path: true, running: 0 },
          'ast-grep': { state: 'ready', enabled: true, source: 'fetched' },
        }),
      }),
    crashed: () =>
      card({
        servers: four({
          rust: {
            state: 'crashed',
            enabled: true,
            source: 'fetched',
            detail: 'The Rust language server stopped twice in a row: out of memory.',
          },
        }),
      }),
    installFailed: () =>
      card({
        servers: four({
          python: {
            detail: 'The downloaded files did not match the maker’s published hash, so they were not used.',
          },
        }),
      }),
  },
});

export default stories;
