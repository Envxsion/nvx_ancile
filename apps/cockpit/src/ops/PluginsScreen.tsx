/**
 * ------------------------------------------------------------------
 *  Title    |  Apps and tools
 *  Ref      |  DESIGN.md §4.4, §12 · ROADMAP Phase 5
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Both directions of MCP. Apps that use NVX Ancile
 *           |  (ConnectedAppsSection): connect one (pick what it may
 *           |  do, take its token and config once), see when it was
 *           |  last used, disconnect it. Tools NVX Ancile can use
 *           |  (ToolsSection): every tool with where it comes from and
 *           |  the tier it asks at. The MCP servers it connects to are
 *           |  McpServers.tsx; the servers you have in Claude Code are
 *           |  ClaudeCodeMcp.tsx. Each is its own panel in Extensions
 *           |  and automations (ST1b).
 * ------------------------------------------------------------------
 */

import { Button, Checkbox, Dialog, Input } from '@nvx/aperture';
import type { McpClientView, Tier } from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { relative } from '../lib/format';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';
import { Icon } from '../ui/Icon';
import { EmptyState, Skeleton, TierBadge } from '../ui/primitives';
import { CopyButton, LoadFailed, reportFailure } from './common';
import { ToolsOnDemand } from './ToolsOnDemand';

interface ServerInfo {
  url: string;
  tools: { name: string; title: string; action: string }[];
}
interface ToolRow {
  name: string;
  description: string;
  action: string;
  tier: Tier;
  destructive: boolean;
  source: { kind: string; server?: string } | string;
  /** MC4: found on demand, or sent with every request. */
  mode?: 'always' | 'on_demand';
}

const sourceWords = (s: ToolRow['source']) => {
  const kind = typeof s === 'string' ? s : s.kind;
  if (kind === 'builtin') return 'Built in';
  if (kind === 'mcp')
    return `From ${typeof s === 'string' ? 'an MCP server' : (s.server ?? 'an MCP server')}`;
  return kind;
};

/** Apps that use NVX Ancile's own MCP server: connect one, see when it was last used, disconnect it. */
export function ConnectedAppsSection() {
  const server = useQuery({
    queryKey: ['ops', 'mcp-server'],
    queryFn: () => api.get<ServerInfo>('/mcp/server'),
  });
  const clients = useQuery({
    queryKey: ['ops', 'mcp-clients'],
    queryFn: () => api.get<{ items: McpClientView[] }>('/mcp/clients').then((r) => r.items),
  });
  const [connecting, setConnecting] = useState(false);
  const disconnect = useMutation({
    mutationFn: (id: string) => api.del(`/mcp/clients/${id}`),
    onSuccess: () => {
      notify({
        level: 'success',
        title: 'Disconnected',
        body: 'Its token stops working now, and its access is revoked.',
      });
      return queryClient.invalidateQueries({ queryKey: ['ops', 'mcp-clients'] });
    },
    onError: (e) => reportFailure(e, 'Disconnecting'),
  });

  return (
    <div className="ops plugins">
      <section className="plug-section">
        <div className="plug-section__head">
          <div>
            <p className="mute">
              MCP editors and assistants can search your sources and memory, within what you allow here.
              {server.data ? (
                <>
                  {' '}
                  Address: <code>{server.data.url}</code>
                </>
              ) : null}
            </p>
          </div>
          <Button type="button" variant="primary" size="sm" onClick={() => setConnecting(true)}>
            <Icon name="plus" size={13} />
            Connect an app
          </Button>
        </div>
        {clients.isPending ? (
          <Skeleton lines={2} label="Loading apps" />
        ) : clients.isError && !clients.data ? (
          <LoadFailed error={clients.error} what="Connected apps" onRetry={() => void clients.refetch()} />
        ) : clients.data.length === 0 ? (
          <EmptyState
            icon="link"
            title="No apps connected"
            body="Connect one to give it a token. You choose what it may do, and can take it back here or in Saved permissions."
            action={{ label: 'Connect an app', onClick: () => setConnecting(true) }}
          />
        ) : (
          <ul className="app-grid">
            {clients.data.map((c) => (
              <li key={c.id} className="app-card m-glass">
                <div className="app-card__head">
                  <span className="app-card__icon" aria-hidden="true">
                    <Icon name="link" size={15} />
                  </span>
                  <div>
                    <strong>{c.name}</strong>
                    <span className="mute">
                      {c.last_used_at ? `Last used ${relative(c.last_used_at)}` : 'Not used yet'} · connected{' '}
                      {relative(c.created_at)}
                    </span>
                  </div>
                </div>
                <div className="app-card__tools">
                  {c.tools.map((t) => (
                    <span key={t} className="tag">
                      {server.data?.tools.find((x) => x.name === t)?.title ?? t}
                    </span>
                  ))}
                </div>
                <Button
                  type="button"
                  size="sm"
                  className="app-card__off"
                  onClick={() => disconnect.mutate(c.id)}
                  disabled={disconnect.isPending}
                >
                  Disconnect
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <ConnectApp open={connecting} onOpenChange={setConnecting} tools={server.data?.tools ?? []} />
    </div>
  );
}

/** Every tool the assistant can use, with where it comes from and the tier it asks at. */
export function ToolsSection() {
  const tools = useQuery({
    queryKey: ['ops', 'tools'],
    queryFn: () => api.get<{ items: ToolRow[] }>('/tools').then((r) => r.items),
  });
  return (
    <div className="ops plugins">
      <ToolsOnDemand />
      <section className="plug-section">
        {tools.isPending ? (
          <Skeleton lines={4} label="Loading tools" />
        ) : (
          <ul className="tool-grid">
            {(tools.data ?? []).map((t) => (
              <li key={t.name} className="tool-card">
                <div className="tool-card__head">
                  <code>{t.name}</code>
                  <TierBadge tier={t.tier} />
                </div>
                <p className="mute">{t.description}</p>
                <span className="tool-card__src mute">
                  {sourceWords(t.source)}
                  {t.mode === 'on_demand' ? ' · found on demand' : ''}
                  {t.destructive ? ' · changes things' : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ConnectApp({
  open,
  onOpenChange,
  tools,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  tools: ServerInfo['tools'];
}) {
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<string[]>(['ancile.search']);
  const [made, setMade] = useState<{ token: string; config: unknown; url: string } | null>(null);
  const create = useMutation({
    mutationFn: () =>
      api.post<{ token: string; config: unknown; url: string }>('/mcp/clients', {
        name: name.trim(),
        tools: chosen,
      }),
    onSuccess: (r) => {
      setMade(r);
      void queryClient.invalidateQueries({ queryKey: ['ops', 'mcp-clients'] });
    },
    onError: (e) => reportFailure(e, 'Connecting'),
  });
  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setMade(null);
      setName('');
      setChosen(['ancile.search']);
    }
  };
  const config = made ? JSON.stringify(made.config, null, 2) : '';
  return (
    <Dialog.Root open={open} onOpenChange={close}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content className="connect-app" aria-describedby="connect-app-desc">
          <Dialog.Title>{made ? 'Connected' : 'Connect an app'}</Dialog.Title>
          {made ? (
            <>
              <p id="connect-app-desc" className="ap-dialog__lede">
                Copy the token now: it is shown only once. Paste the config into the app's MCP settings.
              </p>
              <div className="token-box">
                <code>{made.token}</code>
                <CopyButton text={made.token} label="Copy token" small />
              </div>
              <pre className="logline__json connect-app__config">{config}</pre>
              <div className="ap-dialog__actions">
                <CopyButton text={config} label="Copy config" />
                <Button type="button" variant="primary" onClick={() => close(false)}>
                  Done
                </Button>
              </div>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim() && chosen.length) create.mutate();
              }}
            >
              <p id="connect-app-desc" className="ap-dialog__lede">
                The app gets its own token and only the access you tick. Every call it makes is checked like
                the assistant's own, and shows in Decisions.
              </p>
              <label className="field">
                <span>Name</span>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="My editor"
                  maxLength={80}
                  required
                  autoFocus
                />
              </label>
              <fieldset className="field">
                <legend>It may</legend>
                {tools.map((t) => (
                  <Checkbox
                    key={t.name}
                    label={t.title}
                    checked={chosen.includes(t.name)}
                    onChange={(on) => setChosen((c) => (on ? [...c, t.name] : c.filter((x) => x !== t.name)))}
                  />
                ))}
              </fieldset>
              <div className="ap-dialog__actions">
                <Button type="button" onClick={() => close(false)}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={!name.trim() || !chosen.length || create.isPending}
                  data-busy={create.isPending || undefined}
                >
                  Connect
                </Button>
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
