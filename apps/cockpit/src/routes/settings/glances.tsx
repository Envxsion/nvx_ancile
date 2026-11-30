/**
 * ------------------------------------------------------------------
 *  Title    |  Summaries for the essentials
 *  Ref      |  ST1 §2, §4 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A new person sees a short page. Where an essential row
 *           |  stands for a large panel (accounts and keys, storage,
 *           |  the licence, tools, automations) the essentials show
 *           |  one line about it, with a button that opens the panel
 *           |  in its section. Quiet by default (QU1): a line, never
 *           |  the screen.
 *  How      |  Each reads what the panel reads, through the same
 *           |  queries, so the line and the panel never disagree. A
 *           |  read that has not arrived says nothing, and a failed
 *           |  one says so in a word. Nothing here is a control.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { license, StorageReport } from '@nvx/contracts';
import type { PanelId } from '@nvx/contracts/settings-registry';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useContext } from 'react';
import { useClaudeCodeStatus } from '../../claudecode/api';
import { CREDENTIAL_META, useCredentials } from '../../credentials/ApiKeys';
import { api } from '../../lib/api';
import { bytesLabel } from '../../lib/format';
import { limitLabel, useStorage } from '../../lib/storage';
import { StatusDot } from '../../ui/primitives';
import { OpenSection } from './context';

function GlanceFrame({ section, children }: { section: string; children: ReactNode }) {
  const open = useContext(OpenSection);
  return (
    <div className="st-glance">
      <div className="st-glance__line">{children}</div>
      <Button type="button" size="sm" onClick={() => open(section)}>
        Open
      </Button>
    </div>
  );
}

function Accounts({ section }: { section: string }) {
  const keys = useCredentials();
  const claude = useClaudeCodeStatus({});
  const set = (keys.data ?? []).filter((k) => k.set && k.id !== 'memory_remote' && k.id !== 'github');
  const cc = claude.data;
  const ccState = !cc?.installed ? 'idle' : cc.signed_in ? 'ok' : 'degraded';
  return (
    <GlanceFrame section={section}>
      {keys.isPending ? (
        <span className="mute">Reading your accounts</span>
      ) : (
        <ul className="st-glance__list" aria-label="Accounts">
          {set.map((k) => (
            <li key={k.id}>
              <StatusDot
                status={k.available ? 'ok' : 'degraded'}
                label={k.available ? 'Ready' : 'Unavailable'}
              />
              <span>{CREDENTIAL_META.find((m) => m.id === k.id)?.name ?? k.id}</span>
            </li>
          ))}
          {cc ? (
            <li>
              <StatusDot
                status={ccState}
                label={
                  ccState === 'ok' ? 'Signed in' : ccState === 'idle' ? 'Not installed' : 'Not signed in'
                }
              />
              <span>Claude Code</span>
            </li>
          ) : null}
          {set.length === 0 && !cc ? <li className="mute">No accounts yet</li> : null}
        </ul>
      )}
    </GlanceFrame>
  );
}

function Storage({ section }: { section: string }) {
  const st = useStorage();
  const d: StorageReport | undefined = st.data;
  const total = d?.sections.reduce((n, s) => n + (s.bytes ?? 0), 0) ?? 0;
  return (
    <GlanceFrame section={section}>
      {!d ? (
        <span className="mute">{st.isError ? 'Storage could not be read' : 'Reading storage'}</span>
      ) : (
        <span>
          {bytesLabel(total)} in use. Recently deleted may keep {limitLabel(d.limits.recently_deleted_gb)}.
        </span>
      )}
    </GlanceFrame>
  );
}

function Licence({ section }: { section: string }) {
  const q = useQuery({
    queryKey: ['license', 'details'],
    queryFn: () => api.get<license.LicenseDetails>('/license/details'),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const tier = q.data?.status.tier;
  return (
    <GlanceFrame section={section}>
      {!q.data ? (
        <span className="mute">{q.isError ? 'The licence could not be read' : 'Reading the licence'}</span>
      ) : (
        <span>
          {tier === 'pro'
            ? 'Pro is on.'
            : tier === 'max_access'
              ? 'Pro is on, as a member.'
              : 'Free edition.'}
        </span>
      )}
    </GlanceFrame>
  );
}

function Tools({ section }: { section: string }) {
  const tools = useQuery({
    queryKey: ['ops', 'tools'],
    queryFn: () => api.get<{ items: unknown[] }>('/tools').then((r) => r.items),
  });
  return (
    <GlanceFrame section={section}>
      {tools.data ? (
        <span>
          {tools.data.length} {tools.data.length === 1 ? 'tool' : 'tools'} the assistant can use.
        </span>
      ) : (
        <span className="mute">{tools.isError ? 'The tools could not be read' : 'Reading the tools'}</span>
      )}
    </GlanceFrame>
  );
}

function Automations({ section }: { section: string }) {
  const list = useQuery({
    queryKey: ['automations'],
    queryFn: () => api.get<{ items: { enabled: boolean }[] }>('/automations').then((r) => r.items),
  });
  const on = (list.data ?? []).filter((a) => a.enabled).length;
  return (
    <GlanceFrame section={section}>
      {list.data ? (
        <span>
          {on} of {list.data.length} jobs are on.
        </span>
      ) : (
        <span className="mute">{list.isError ? 'The jobs could not be read' : 'Reading the jobs'}</span>
      )}
    </GlanceFrame>
  );
}

const GLANCES: Partial<Record<PanelId, (p: { section: string }) => ReactNode>> = {
  accounts: Accounts,
  storage: Storage,
  licence: Licence,
  tools: Tools,
  automations: Automations,
};

/** The one line an essential panel row shows, with a button that opens its panel. */
export function Glance({ id, section }: { id: PanelId; section: string }) {
  const C = GLANCES[id];
  return C ? <C section={section} /> : null;
}
