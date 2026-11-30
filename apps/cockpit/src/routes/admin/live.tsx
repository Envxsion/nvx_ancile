/**
 * ------------------------------------------------------------------
 *  Title    |  Admin sections backed by Core
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The admin views that have real data in Phase 2: health
 *           |  from the supervisor, saved permissions (with revoke,
 *           |  and expired ones marked and filterable),
 *           |  the decision log, and models and their readiness. The
 *           |  routing chain editor is RoutingEditor.tsx.
 *  How      |  Plain React Query reads; writes invalidate what they
 *           |  change. sections.tsx shows these when Core is running
 *           |  and the sample versions in demo mode.
 * ------------------------------------------------------------------
 */

import { Button, List, ListRow, Segmented, Table, Tbody, Td, Th, Thead, Tr } from '@nvx/aperture';
import { type Decision, type Grant, grantFade } from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';
import { GRANT_SCOPE_WORDS, GrantMenu } from '../../approvals/GrantMenu';
import { expiryWords, filterGrants, type GrantFilter, isExpired } from '../../approvals/grantState';
import { fadingGrants, TidyGrants } from '../../approvals/TidyGrants';
import { Term } from '../../help/Term';
import { ApiCallError, api } from '../../lib/api';
import { useModels, useSystemHealth } from '../../lib/data';
import { relative } from '../../lib/format';
import { shortResource } from '../../lib/mappers';
import { queryClient } from '../../lib/query';
import { useFilters } from '../../lib/useFilters';
import { oneOf } from '../../lib/viewState';
import { AddModelDialog, useAddModel } from '../../models/AddModel';
import { LoadedNow } from '../../models/LoadedNow';
import { LocalModelsDialog, useLocalModelsDialog } from '../../models/LocalModels';
import { LocalPresets } from '../../models/LocalPresets';
import { MoreModelsDialog, moreModels } from '../../models/MoreModels';
import { AdvisorButton } from '../../openrouter/ModelAdvisor';
import { notify } from '../../state/notify';
import { Icon } from '../../ui/Icon';
// A read that failed says so, with a retry, rather than passing for an empty list.
import { LoadFailed } from '../../ui/LoadFailed';
import { EmptyState, Skeleton, StatusDot } from '../../ui/primitives';
import { ModelUpdates } from './ModelUpdates';
import { ModelBlocksView } from './modelBlocks';

const SERVICE_LABEL: Record<string, string> = {
  postgres: 'Database',
  knowledge: 'Knowledge',
  notebook: 'Notebook engine',
  agent: 'The lab',
  controller: 'Controller',
  disk: 'Disk space',
  // IB1b: quiet until a message is set aside or an outbox is full.
  bus: 'Message bus',
};

function failed(error: unknown, what: string) {
  notify({
    level: 'error',
    title: error instanceof ApiCallError ? error.body.error.title : `${what} failed`,
    body:
      error instanceof ApiCallError
        ? error.body.error.hint
        : 'Check that NVX Ancile is running, then try again.',
  });
}

export function LiveHealth() {
  const health = useSystemHealth();
  const check = useMutation({
    mutationFn: () => api.get('/system/health?fresh=1'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['system-health'] }),
    onError: (e) => failed(e, 'The check'),
  });
  if (health.isPending) return <Skeleton lines={5} label="Loading health" />;
  if (health.isError && !health.data)
    return <LoadFailed error={health.error} what="Health" onRetry={() => void health.refetch()} />;
  const services = health.data?.services ?? [];
  return (
    <>
      <div className="admin__bar">
        <p className="mute">
          Checked every 15 seconds. A service that fails three checks restarts itself when a restart adapter
          is set.
        </p>
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={() => check.mutate()}
          disabled={check.isPending}
        >
          {check.isPending ? 'Checking' : 'Check now'}
        </Button>
      </div>
      {services.length === 0 ? (
        <EmptyState
          icon="pulse"
          title={health.data?.summary ?? 'No health data yet'}
          body="Start NVX Ancile with pnpm start, then check again."
        />
      ) : (
        <List label="Services" bare>
          {services.map((s) => (
            <ListRow
              key={s.service}
              data-status={s.status}
              lead={
                <StatusDot
                  status={s.status === 'ok' ? 'ok' : s.status === 'down' ? 'down' : 'degraded'}
                  label={s.status}
                />
              }
              title={SERVICE_LABEL[s.service] ?? s.service}
              meta={s.last_error ?? (s.status === 'ok' ? 'Answering normally' : '')}
              trail={s.needs_attention ? 'Needs attention' : undefined}
            />
          ))}
        </List>
      )}
    </>
  );
}

const GRANT_FILTERS: { value: GrantFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'expired', label: 'Expired' },
];

const GRANT_VALUES = GRANT_FILTERS.map((f) => f.value);

export function LiveGrants() {
  const grants = useQuery({
    queryKey: ['grants'],
    queryFn: () => api.get<{ items: Grant[] }>('/grants').then((r) => r.items),
  });
  // Which grants are shown is in the address (?status=active or expired), so a reload keeps it.
  const { filters, set } = useFilters();
  const filter = oneOf(filters.status, GRANT_VALUES, 'all');
  const setFilter = (v: GrantFilter) => set({ status: v === 'all' ? undefined : v });
  if (grants.isPending) return <Skeleton lines={4} label="Loading permissions" />;
  if (grants.isError && !grants.data)
    return <LoadFailed error={grants.error} what="Saved permissions" onRetry={() => void grants.refetch()} />;
  const items = grants.data ?? [];
  if (items.length === 0)
    return (
      <EmptyState
        icon="shield"
        title="No saved permissions yet"
        body="When you approve an action and choose to remember it, it appears here, ready to narrow or revoke."
      />
    );
  const now = Date.now();
  const expired = items.filter((g) => isExpired(g, now)).length;
  const shown = filterGrants(items, filter, now);
  const fading = fadingGrants(items, now);
  return (
    <>
      <div className="grants__bar">
        <p className="mute admin__lede">
          What the agent may do without asking. Narrow or revoke any <Term id="grant">grant</Term> from its
          menu, within its <Term id="scope">scope</Term>.
        </p>
        <TidyGrants fading={fading} />
        <Segmented
          label="Show"
          size="sm"
          value={filter}
          onChange={setFilter}
          options={GRANT_FILTERS.map((f) => ({
            value: f.value,
            label:
              f.value === 'expired'
                ? `Expired ${expired}`
                : f.value === 'active'
                  ? `Active ${items.length - expired}`
                  : `All ${items.length}`,
          }))}
        />
      </div>
      {shown.length === 0 ? (
        <p className="mute grants__none">
          {filter === 'expired' ? 'Nothing has expired.' : 'Every saved permission has expired.'}
        </p>
      ) : (
        <Table label="Live rows" className="table">
          <Thead>
            <Tr>
              <Th>Action</Th>
              <Th>Pattern</Th>
              <Th>Where</Th>
              <Th>Used</Th>
              <Th>Expires</Th>
              <Th>
                <span className="sr-only">Actions</span>
              </Th>
            </Tr>
          </Thead>
          <Tbody>
            {shown.map((g) => {
              const gone = isExpired(g, now);
              const fade = grantFade(g, now);
              return (
                <Tr
                  key={g.id}
                  data-expired={gone || undefined}
                  data-fading={fade.state === 'fading' || undefined}
                >
                  <Td num>
                    {g.effect === 'deny' ? 'Never ' : ''}
                    {g.action_pattern}
                  </Td>
                  <Td num className="table__mono">
                    {g.resource_pattern}
                  </Td>
                  <Td>{GRANT_SCOPE_WORDS[g.scope]}</Td>
                  <Td>
                    <span data-num>{g.uses}</span>
                    {g.last_used_at ? <span className="mute"> · {relative(g.last_used_at)}</span> : null}
                    {fade.state === 'fading' ? (
                      <span className="grant-fade" data-text="meta">
                        {' '}
                        · Unused for {fade.idle_days} days
                      </span>
                    ) : null}
                  </Td>
                  <Td>
                    {gone ? (
                      <span className="grant-expired">
                        <Icon name="clock" size={11} />
                        Expired
                      </span>
                    ) : null}{' '}
                    <span className={gone ? 'mute' : undefined}>{expiryWords(g, now)}</span>
                  </Td>
                  <Td>
                    <GrantMenu grant={g} />
                  </Td>
                </Tr>
              );
            })}
          </Tbody>
        </Table>
      )}
    </>
  );
}

const OUTCOME_WORDS: Record<Decision['outcome'], string> = {
  auto: 'Allowed (no need to ask)',
  grant: 'Allowed (a saved permission)',
  approved: 'You approved',
  denied: 'Declined',
  policy_deny: 'Blocked by a policy',
  expired: 'Nobody answered',
};

// SC11: loaded only when a decision is marked wrong or the Cases fold is opened, so the entry bundle is unchanged.
const WrongDialog = lazy(() => import('../../cases/Cases').then((m) => ({ default: m.WrongDialog })));
const CasesPanel = lazy(() => import('../../cases/Cases'));

function CasesFold() {
  const [open, setOpen] = useState(false);
  return (
    <details className="route-prices__fold" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Cases</summary>
      {open ? (
        <Suspense fallback={<Skeleton lines={3} label="Loading cases" />}>
          <CasesPanel />
        </Suspense>
      ) : null}
    </details>
  );
}

export function LiveDecisions() {
  const [wrong, setWrong] = useState<Decision | null>(null);
  const decisions = useQuery({
    queryKey: ['decisions', 'log'],
    queryFn: () => api.get<{ items: Decision[] }>('/permissions/decisions?limit=200').then((r) => r.items),
  });
  if (decisions.isPending) return <Skeleton lines={6} label="Loading decisions" />;
  if (decisions.isError && !decisions.data)
    return (
      <LoadFailed error={decisions.error} what="The decision log" onRetry={() => void decisions.refetch()} />
    );
  const items = decisions.data ?? [];
  if (items.length === 0)
    return (
      <EmptyState
        icon="check"
        title="No decisions yet"
        body="Every tool call the agent makes is recorded here: what, on what, and who allowed it."
      />
    );
  return (
    <>
      <Table label="Live rows" className="table">
        <Thead>
          <Tr>
            <Th>When</Th>
            <Th>Action</Th>
            <Th>On</Th>
            <Th>Outcome</Th>
            <Th>
              <Term id="permission-tier">Tier</Term>
            </Th>
            <Th>
              <span className="sr-only">This was wrong</span>
            </Th>
          </Tr>
        </Thead>
        <Tbody>
          {items.map((d) => (
            <Tr key={d.id} data-outcome={d.outcome}>
              <Td className="mute">{relative(d.at)}</Td>
              <Td num>{d.action}</Td>
              <Td num className="table__mono">
                {shortResource(d.resource)}
              </Td>
              <Td>
                {d.policy_id ? `${OUTCOME_WORDS[d.outcome]} (${d.policy_id})` : OUTCOME_WORDS[d.outcome]}
              </Td>
              <Td>{d.tier}</Td>
              <Td>
                <Button type="button" size="sm" variant="link-quiet" onClick={() => setWrong(d)}>
                  This was wrong
                </Button>
              </Td>
            </Tr>
          ))}
        </Tbody>
      </Table>
      <CasesFold />
      {wrong ? (
        <Suspense fallback={null}>
          <WrongDialog decision={wrong} onClose={() => setWrong(null)} />
        </Suspense>
      ) : null}
    </>
  );
}

// PV5: read only when opened, and loaded on demand, so it costs the entry bundle nothing.
const RoutePrices = lazy(() => import('../../models/RoutePrices'));

function RoutesFold() {
  const [open, setOpen] = useState(false);
  return (
    <details className="route-prices__fold" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Routes and prices</summary>
      {open ? (
        <Suspense fallback={<Skeleton lines={3} label="Loading routes" />}>
          <RoutePrices />
        </Suspense>
      ) : null}
    </details>
  );
}

export function LiveModels() {
  const models = useModels({ all: true });
  const showAdd = useAddModel((s) => s.show);
  const showLocal = useLocalModelsDialog((s) => s.show);
  const [moreOpen, setMoreOpen] = useState(false);
  if (models.isPending) return <Skeleton lines={6} label="Loading models" />;
  if (models.isError && !models.data)
    return <LoadFailed error={models.error} what="Models" onRetry={() => void models.refetch()} />;
  // Only what is real: a provider shows once its key is saved, an Ollama model once pulled.
  const shown = (models.data ?? []).filter((m) => !m.unlisted);
  const waiting = (models.data ?? []).length - shown.length;
  return (
    <>
      <div className="admin__bar">
        <p className="mute admin__lede">
          Models you can use, grouped by who pays: your <Term id="plan-vs-key">plan</Term>, each API key, your
          own hardware. A <Term id="line">latest</Term> line follows the newest model.
          {waiting > 0
            ? ' Add a key in Settings → Models → Accounts and plans to see that provider’s models.'
            : ''}{' '}
          Each provider starts with its fast, balanced and best models.
        </p>
        <div className="admin__bar-actions">
          <AdvisorButton />
          <Button type="button" size="sm" onClick={() => showLocal()}>
            <Icon name="download" size={14} />
            Download a local model
          </Button>
          {moreModels(models.data ?? []).length > 0 ? (
            <Button type="button" size="sm" onClick={() => setMoreOpen(true)}>
              <Icon name="plus" size={14} />
              Add more models
            </Button>
          ) : null}
          <Button type="button" variant="primary" size="sm" onClick={() => showAdd()}>
            <Icon name="plus" size={14} />
            Add a model
          </Button>
        </div>
      </div>
      <AddModelDialog />
      <MoreModelsDialog models={models.data ?? []} open={moreOpen} onOpenChange={setMoreOpen} />
      <LocalModelsDialog />
      <LoadedNow />
      <LocalPresets />
      <ModelUpdates />
      <RoutesFold />
      <ModelBlocksView models={shown} />
    </>
  );
}
