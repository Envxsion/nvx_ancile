/**
 * ------------------------------------------------------------------
 *  Title    |  The MCP list's lean view and the servers found elsewhere
 *  Ref      |  EH1e, MC4 (spec EH1e) · contracts/mcpPool.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show the servers that matter and tuck the rest away:
 *           |  connected or used servers first, then "Show all (N)"
 *           |  for the ones that are off, never used, or still in
 *           |  another app (Codex, GitHub Copilot, Cursor). Say what
 *           |  an advisory check of an npx or uvx package found.
 *  How      |  Pure views over data the container gives them, so the
 *           |  gallery draws every state with fixed data.
 *           |  McpPoolView takes the lean split and a renderer for a
 *           |  server card. DetectedList shows the servers found in
 *           |  other apps; DetectedImportForm is what "Use in NVX
 *           |  Ancile" asks, with the tick-box that agrees to move
 *           |  secret values into the encrypted store.
 *  Note     |  Quiet by default (QU1): a clear advisory result shows
 *           |  nothing; only a warning, or "Not checked", is a line.
 *           |  The container and the dialog are in DetectedMcp.tsx,
 *           |  loaded when Show all is opened.
 * ------------------------------------------------------------------
 */

import { Button, Checkbox } from '@nvx/aperture';
import type {
  DetectedMcpServer,
  McpAdvisory,
  McpDetection,
  McpImportPreview,
  McpServerView,
} from '@nvx/contracts';
import type { FormEvent, ReactNode } from 'react';
import { relative } from '../lib/format';
import { StatusDot } from '../ui/primitives';
import { APP_WORDS, STATUS_DOT, STATUS_WORDS, TRANSPORT_WORDS } from './mcp';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What the advisory check found for the package a server starts, as one quiet line; nothing when it is clear. */
export function McpAdvisoryNote({ advisory }: { advisory: McpAdvisory | null | undefined }) {
  if (!advisory || advisory.state === 'clear') return null;
  if (advisory.state === 'warning')
    return (
      <p className="mcp__note mcp__note--fail" role="status">
        A public advisory names {advisory.package}:{' '}
        {advisory.items.map((i) => `${i.summary} (${i.id})`).join('; ')}. It runs only if you keep it on.
      </p>
    );
  return (
    <p className="mcp__note" role="status">
      Not checked: {advisory.note ?? 'the advisory source did not answer.'}
    </p>
  );
}

/** One server as a row: used by the gallery and for servers that are off. The full card is in McpServers.tsx. */
export function McpServerSummary({ server: s }: { server: McpServerView }) {
  const where = s.transport === 'stdio' ? [s.command, ...s.args].filter(Boolean).join(' ') : (s.url ?? '');
  return (
    <li className="mcp m-glass" data-status={s.status} aria-label={`${s.name}, ${STATUS_WORDS[s.status]}`}>
      <div className="mcp__head">
        <StatusDot status={STATUS_DOT[s.status]} label={STATUS_WORDS[s.status]} />
        <div className="mcp__names">
          <strong>{s.name}</strong>
          <span className="mcp__where mute">
            <span>{TRANSPORT_WORDS[s.transport]}</span>
            {where ? <code title={where}>{where}</code> : null}
          </span>
        </div>
        <span className="mcp__state" data-status={s.status}>
          {STATUS_WORDS[s.status]}
        </span>
      </div>
      <McpAdvisoryNote advisory={s.advisory} />
      {s.last_used_at ? (
        <p className="mute mcp__since" data-text="meta">
          Last used {relative(s.last_used_at)}
        </p>
      ) : null}
    </li>
  );
}

/** The button under the list. */
export function ShowAllButton({
  count,
  open,
  onToggle,
}: {
  count: number;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <Button type="button" size="sm" className="mcp-more" aria-expanded={open} onClick={onToggle}>
      {open ? 'Show fewer' : `Show all (${count})`}
    </Button>
  );
}

/** Servers found in Codex, GitHub Copilot and Cursor, with "Use in NVX Ancile" on those that can be copied. */
export function DetectedList({
  items,
  onUse,
  onRefresh,
  refreshing = false,
}: {
  items: McpDetection[];
  onUse: (server: DetectedMcpServer) => void;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  const rows = items.flatMap((d) => d.servers);
  const notes = items.filter((d) => d.note);
  return (
    <section className="mcp-found" aria-labelledby="mcp-found-h">
      <div className="plug-section__head">
        <div>
          <h3 className="admin__h" id="mcp-found-h">
            Found in other apps
          </h3>
          <p className="mute">Copying a server leaves the other app as it is.</p>
        </div>
        {onRefresh ? (
          <Button
            type="button"
            size="sm"
            onClick={onRefresh}
            disabled={refreshing}
            data-busy={refreshing || undefined}
          >
            {refreshing ? 'Asking Codex…' : 'Ask Codex too'}
          </Button>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <p className="mute">Nothing found in other apps.</p>
      ) : (
        <ul className="mcp-list">
          {rows.map((s) => (
            <li key={`${s.app}:${s.name}`} className="mcp m-glass" data-status="found">
              <div className="mcp__head">
                <div className="mcp__names">
                  <strong>{s.name}</strong>
                  <span className="mcp__where mute">
                    <span>{APP_WORDS[s.app]}</span>
                    {s.transport ? <span>{TRANSPORT_WORDS[s.transport]}</span> : null}
                    {s.status ? <span>{s.status}</span> : null}
                    {s.tools !== null ? <span>{plural(s.tools, 'tool')}</span> : null}
                  </span>
                </div>
                {s.imported ? (
                  <span className="mcp__state" data-status="connected">
                    In NVX Ancile
                  </span>
                ) : s.copyable ? (
                  <Button type="button" size="sm" onClick={() => onUse(s)}>
                    Use in NVX Ancile
                  </Button>
                ) : null}
              </div>
              {!s.copyable && s.note ? <p className="mcp__note">{s.note}</p> : null}
            </li>
          ))}
        </ul>
      )}
      {notes.map((d) => (
        <p key={d.app} className="mute mcp-found__note" data-text="meta">
          {APP_WORDS[d.app]}: {d.note}
        </p>
      ))}
    </section>
  );
}

/** What "Use in NVX Ancile" asks for a server from another app: what is copied, and the consent to move secrets. */
export function DetectedImportForm({
  preview,
  consent,
  onConsent,
  onSubmit,
  onCancel,
  busy = false,
  error,
}: {
  preview: McpImportPreview;
  consent: boolean;
  onConsent: (v: boolean) => void;
  onSubmit: (e: FormEvent) => void;
  onCancel: () => void;
  busy?: boolean;
  error?: ReactNode;
}) {
  const needsConsent = preview.secret_keys.length > 0;
  const blocked = preview.refused.length > 0 || preview.existing === 'same' || (needsConsent && !consent);
  return (
    <form className="mcp-form" onSubmit={onSubmit}>
      <dl className="use-summary">
        <dt>From</dt>
        <dd>{APP_WORDS[preview.app]}</dd>
        <dt>Runs as</dt>
        <dd>
          {preview.transport === 'stdio'
            ? [preview.command, ...preview.args].filter(Boolean).join(' ')
            : `${preview.url} (${preview.transport === 'sse' ? 'SSE' : 'remote'})`}
        </dd>
        {Object.keys(preview.plain).length ? (
          <>
            <dt>Plain settings</dt>
            <dd>
              {Object.entries(preview.plain)
                .map(([k, v]) => `${k}=${v}`)
                .join(', ')}
            </dd>
          </>
        ) : null}
        {needsConsent ? (
          <>
            <dt>Moves to the encrypted store</dt>
            <dd>{preview.secret_keys.join(', ')}</dd>
          </>
        ) : null}
      </dl>
      {preview.refused.map((r) => (
        <p key={r.name} className="field__error" role="alert">
          {r.name} cannot be set for a server. {r.reason}
        </p>
      ))}
      {needsConsent ? (
        <div className="field field--check">
          <Checkbox
            checked={consent}
            onChange={onConsent}
            label={`Agree to move ${preview.secret_keys.length === 1 ? 'this value' : 'these values'} into NVX Ancile's encrypted store`}
          />
          <span>
            I agree to move {preview.secret_keys.length === 1 ? 'this value' : 'these values'} into NVX
            Ancile's encrypted store. {APP_WORDS[preview.app]} keeps its own copy.
          </span>
        </div>
      ) : null}
      {preview.existing === 'same' ? (
        <p className="field__hint">NVX Ancile already has this server with these settings.</p>
      ) : preview.existing === 'different' ? (
        <p className="field__error" role="alert">
          NVX Ancile has a different server called {preview.ancile_name}. Copy it under another name, or
          update it.
        </p>
      ) : null}
      {error}
      <div className="ap-dialog__actions">
        <Button type="button" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={busy || blocked} data-busy={busy || undefined}>
          {busy ? 'Copying…' : 'Copy to NVX Ancile'}
        </Button>
      </div>
    </form>
  );
}

/**
 * The list: servers connected or used, then "Show all (N)". `hidden` is what Show all holds: servers that are off
 * or never used, and servers found in other apps. With nothing hidden there is no button.
 */
export function McpPoolView({
  lean,
  rest,
  hidden,
  showAll,
  onToggle,
  renderServer,
  extra,
}: {
  lean: McpServerView[];
  rest: McpServerView[];
  hidden: number;
  showAll: boolean;
  onToggle: () => void;
  renderServer: (s: McpServerView, i: number) => ReactNode;
  /** The block shown with Show all: servers found in other apps. */
  extra?: ReactNode;
}) {
  return (
    <>
      {lean.length ? (
        <ul className="mcp-list">{lean.map((s, i) => renderServer(s, i))}</ul>
      ) : hidden > 0 ? (
        <p className="mute">No server is connected or used yet.</p>
      ) : null}
      {showAll && rest.length ? (
        <ul className="mcp-list">{rest.map((s, i) => renderServer(s, lean.length + i))}</ul>
      ) : null}
      {showAll ? extra : null}
      {hidden > 0 ? <ShowAllButton count={hidden} open={showAll} onToggle={onToggle} /> : null}
    </>
  );
}
