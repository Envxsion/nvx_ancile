/**
 * ------------------------------------------------------------------
 *  Title    |  Settings › Extensions and automations › Code intelligence
 *  Ref      |  CD1a · settings registry extensions.codeServers ·
 *           |  contracts/codeintel.ts · DESIGN.md §5.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One row per language server (TypeScript, Python, Rust,
 *           |  Go): what state it is in (off, fetching, starting,
 *           |  ready, crashed), how big the fetch is before anything
 *           |  downloads, whether one was found on this computer, and
 *           |  Turn on, Turn off or Try again.
 *  How      |  CodeServersView draws everything from plain data (the
 *           |  gallery draws it with fixtures); CodeServers fetches
 *           |  GET /code/servers, and reads again every 2 seconds
 *           |  while a server is being fetched or started. Turn on is
 *           |  POST /code/servers/:id/enable (it answers at once; the
 *           |  fetch runs on), Turn off is .../disable. The panel is
 *           |  its own chunk (settings/panels/codeServers.tsx).
 *  Note     |  Quiet by default (QU1): a row shows the name, the
 *           |  languages and one state line; the size and version
 *           |  are said once, before Turn on, and then not again.
 *           |  A server found on this computer is used as it is: the
 *           |  row says nothing is downloaded. Violet is not used:
 *           |  a server is neither focus nor live state of its own.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { CodeServerChange, CodeServersView, CodeServerView } from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { Block } from '../routes/settings/rows';
import { notify } from '../state/notify';
import { Skeleton } from '../ui/primitives';
import '../styles/codeservers.css';

const KEY = ['code', 'servers'] as const;

/** A size in words: "about 25 MB". */
export function sizeWords(bytes: number | null): string | null {
  if (bytes === null) return null;
  if (bytes < 1024 * 1024) return 'under 1 MB';
  return `about ${Math.round(bytes / (1024 * 1024))} MB`;
}

/** The one line under a server's name: where it stands, in words. */
export function stateLine(s: CodeServerView): string {
  switch (s.state) {
    case 'installing': {
      const done = s.fetched_bytes === null ? null : sizeWords(s.fetched_bytes);
      const total = sizeWords(s.size_bytes);
      return done && total
        ? `Fetching: ${done.replace('about ', '')} of ${total.replace('about ', '')}.`
        : 'Fetching.';
    }
    case 'starting':
      return 'Starting. Answers come from a text search until it is ready.';
    case 'ready':
      // ast-grep has no server to start: it runs for one question and ends.
      if (s.kind === 'structure_search')
        return 'Ready. Used when an agent searches or rewrites by code structure.';
      return s.running > 0
        ? `Ready. Running for ${s.running} project folder${s.running === 1 ? '' : 's'}.`
        : 'Ready. Starts when an agent needs it.';
    case 'crashed':
      return s.detail ?? 'It stopped and could not be restarted.';
    case 'off':
      if (s.detail) return s.detail;
      if (s.found_on_path)
        return 'Off. Found on this computer: turning it on uses that one, and downloads nothing.';
      return s.size_bytes === null
        ? 'Off.'
        : `Off. Turning it on fetches ${sizeWords(s.size_bytes)} (${s.version}).`;
  }
}

function Meter({ s }: { s: CodeServerView }) {
  const pct =
    s.fetched_bytes !== null && s.size_bytes
      ? Math.min(100, Math.round((s.fetched_bytes / s.size_bytes) * 100))
      : 0;
  return (
    <span className="codeservers__meter" aria-hidden="true">
      <span style={{ inlineSize: `${pct}%` }} />
    </span>
  );
}

function Row({
  s,
  busy,
  onTurnOn,
  onTurnOff,
}: {
  s: CodeServerView;
  busy: boolean;
  onTurnOn?: ((id: CodeServerView['id']) => void) | undefined;
  onTurnOff?: ((id: CodeServerView['id']) => void) | undefined;
}) {
  const failed = s.state === 'off' && !!s.detail;
  return (
    <li className="codeservers__row" data-state={s.state}>
      <div className="codeservers__words">
        <span className="codeservers__name">{s.name}</span>
        <span className="codeservers__langs">{s.languages}</span>
        <p className="codeservers__line">{stateLine(s)}</p>
        {s.state === 'installing' ? <Meter s={s} /> : null}
      </div>
      {s.state === 'installing' ? null : s.state === 'off' ? (
        <Button type="button" size="sm" disabled={busy} onClick={() => onTurnOn?.(s.id)}>
          {failed ? 'Try again' : 'Turn on'}
        </Button>
      ) : s.state === 'crashed' ? (
        <Button type="button" size="sm" disabled={busy} onClick={() => onTurnOff?.(s.id)}>
          Turn off
        </Button>
      ) : (
        <Button type="button" variant="quiet" size="sm" disabled={busy} onClick={() => onTurnOff?.(s.id)}>
          Turn off
        </Button>
      )}
    </li>
  );
}

export interface CodeServersViewProps {
  state: 'loading' | 'ready' | 'error' | 'offline';
  servers?: CodeServerView[];
  /** The server a press is waiting on. */
  busy?: CodeServerView['id'] | null;
  onTurnOn?: (id: CodeServerView['id']) => void;
  onTurnOff?: (id: CodeServerView['id']) => void;
  onRetry?: () => void;
}

const TITLE = 'Code intelligence';
const LEDE =
  'Language servers let an agent find a definition, the uses of a name, a type or an error without reading whole files. ast-grep lets it search and rewrite code by its shape. Each one is fetched only when you turn it on, checked against a pinned hash, and run on this computer.';

export function CodeServersCard(p: CodeServersViewProps) {
  if (p.state === 'loading')
    return (
      <Block title={TITLE}>
        <div className="setting" data-stack>
          <Skeleton lines={4} label="Loading the language servers" />
        </div>
      </Block>
    );
  if (p.state !== 'ready' || !p.servers)
    return (
      <Block title={TITLE}>
        <div className="setting" data-stack>
          {p.state === 'offline' ? (
            <div role="alert">
              <p className="setting__label">Core is not answering</p>
              <p className="setting__desc">
                The servers show again when NVX Ancile is back. Nothing is lost.
              </p>
            </div>
          ) : (
            <div role="alert" className="codeservers__failed">
              <p className="setting__label">The language servers could not be read</p>
              <p className="setting__desc">Check that NVX Ancile is running, then try again.</p>
              {p.onRetry ? (
                <Button type="button" variant="quiet" size="sm" onClick={p.onRetry}>
                  Try again
                </Button>
              ) : null}
            </div>
          )}
        </div>
      </Block>
    );
  return (
    <div className="codeservers">
      <Block title={TITLE} lede={LEDE}>
        <ul className="codeservers__list">
          {p.servers.map((s) => (
            <Row key={s.id} s={s} busy={p.busy === s.id} onTurnOn={p.onTurnOn} onTurnOff={p.onTurnOff} />
          ))}
        </ul>
      </Block>
    </div>
  );
}

/** Settings › Extensions and automations › Code intelligence. */
export function CodeServers() {
  const q = useQuery({
    queryKey: KEY,
    queryFn: () => api.get<CodeServersView>('/code/servers'),
    staleTime: 5_000,
    // While a server is being fetched or started, the card reads again every 2 seconds.
    refetchInterval: (query) =>
      query.state.data?.servers.some((s) => s.state === 'installing' || s.state === 'starting')
        ? 2_000
        : false,
  });
  const change = useMutation({
    mutationFn: ({ id, on }: { id: CodeServerView['id']; on: boolean }) =>
      api.post<CodeServerChange>(`/code/servers/${id}/${on ? 'enable' : 'disable'}`, {}),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: KEY }),
    onError: () =>
      notify({
        level: 'error',
        title: 'That did not change',
        body: 'Check that NVX Ancile is running, then try again.',
      }),
  });
  return (
    <CodeServersCard
      state={q.isPending ? 'loading' : q.data ? 'ready' : 'error'}
      {...(q.data && { servers: q.data.servers })}
      busy={change.isPending ? (change.variables?.id ?? null) : null}
      onRetry={() => q.refetch()}
      onTurnOn={(id) => change.mutate({ id, on: true })}
      onTurnOff={(id) => change.mutate({ id, on: false })}
    />
  );
}
