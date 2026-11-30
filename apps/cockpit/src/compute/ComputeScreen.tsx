/**
 * ------------------------------------------------------------------
 *  Title    |  Settings → Models → Compute nodes
 *  Ref      |  DESIGN.md §7.3, §13.3 · ROADMAP.md Phase 5
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One screen for compute: this computer (memory, disk and
 *           |  strays against the lines NVX Ancile holds work back at),
 *           |  your GPU nodes, what they cost, and the rules that keep
 *           |  them in check. Start or stop a node and watch the four
 *           |  links of its confirmation chain light as the provider
 *           |  answers; a failure shows the provider's own words and
 *           |  the fix.
 *  How      |  Cards per node with its rate, hours and spend this
 *           |  month, what it serves, and when it last answered. A
 *           |  cost band on top: spent, projected and the cap. Rules
 *           |  below (./Rules.tsx). Terminate asks you to type the
 *           |  node's name: it cannot be undone.
 *  Note     |  Sample nodes (no provider connected) say so on every
 *           |  card; everything still works against them.
 * ------------------------------------------------------------------
 */

import { Button, Dialog, IconButton, Input } from '@nvx/aperture';
import { useNavigate } from '@tanstack/react-router';
import { type CSSProperties, useMemo, useState } from 'react';
import { useLayer } from '../keys/dispatch';
import { ApiCallError } from '../lib/api';
import { relative, usd } from '../lib/format';
import { settingsAt } from '../lib/settingsAt';
import { Ticker } from '../ui/controls';
import { ErrorState } from '../ui/ErrorState';
import { Icon } from '../ui/Icon';
import { DropMenu, type MenuEntry } from '../ui/Menu';
import { EmptyState, Skeleton, StatusDot, Tip } from '../ui/primitives';
import { ConfirmationChain } from './ConfirmationChain';
import {
  ACTION_WORD,
  addNode,
  type ComputeNode,
  type CostSummary,
  chainOf,
  forgetNode,
  nodeAction,
  useComputeStatus,
  useCosts,
  useLiveOps,
  useNodeOperations,
  useNodes,
  useProvider,
} from './data';
import { PodFit } from './PodFit';
import { PodSetup } from './PodSetup';
import { Rules } from './Rules';
import { ThisComputer } from './ThisComputer';
import { WakeSettingsDialog } from './WakeSettings';

const STATE_WORD: Record<ComputeNode['observed_state'], string> = {
  creating: 'Being created',
  starting: 'Starting',
  running: 'Running',
  stopping: 'Stopping',
  stopped: 'Stopped',
  terminating: 'Terminating',
  terminated: 'Terminated',
  error: 'In error',
  unknown: 'Unknown',
};

const dotFor = (s: ComputeNode['observed_state']) =>
  s === 'running'
    ? 'ok'
    : s === 'error'
      ? 'down'
      : s === 'starting' || s === 'creating' || s === 'stopping'
        ? 'degraded'
        : 'idle';

function idleWords(n: ComputeNode): string {
  if (n.observed_state !== 'running')
    return n.last_activity_at ? `Last answered ${relative(n.last_activity_at)}` : 'No requests yet';
  if (!n.last_activity_at) return 'Running, no requests yet';
  const mins = Math.round((Date.now() - Date.parse(n.last_activity_at)) / 60_000);
  return mins < 2 ? 'Answering now' : `Idle ${mins} min`;
}

/* ---- Cost band --------------------------------------------------------- */

function CostBand({ costs }: { costs: CostSummary }) {
  const cap = costs.cap ?? 0;
  const spent = cap ? Math.min(1, costs.total_to_date / cap) : 0;
  const projected = cap ? Math.min(1, costs.projected_total / cap) : 0;
  const level = projected >= 1 ? 'over' : projected >= 0.8 ? 'warn' : 'ok';
  const month = new Date(`${costs.month}-01T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'long',
    timeZone: 'UTC',
  });
  return (
    <section className="cost-band m-glass" aria-label="Costs this month" data-level={level}>
      <div className="cost-band__tile">
        <span className="cost-band__label">Spent in {month}</span>
        <Ticker value={costs.total_to_date} format={(v) => usd(v)} className="cost-band__value" />
      </div>
      <div className="cost-band__tile">
        <span className="cost-band__label">Projected by month end</span>
        <Ticker value={costs.projected_total} format={(v) => usd(v)} className="cost-band__value" />
        <span className="cost-band__note">If what is running now keeps running</span>
      </div>
      <div className="cost-band__tile cost-band__tile--cap">
        <span className="cost-band__label">Monthly cap</span>
        <span className="cost-band__value" data-num>
          {cap ? usd(cap, 0) : 'None'}
        </span>
        {cap ? (
          <div
            className="cap-meter"
            role="meter"
            aria-label="Spent against the cap"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(spent * 100)}
            style={{ '--spent': spent, '--projected': projected } as CSSProperties}
          >
            <span className="cap-meter__projected" />
            <span className="cap-meter__spent" />
          </div>
        ) : null}
        <span className="cost-band__note">
          {level === 'over'
            ? 'At this rate the cap is reached this month'
            : level === 'warn'
              ? 'Projected to come close to the cap'
              : `${Math.round(spent * 100)}% used`}
        </span>
      </div>
    </section>
  );
}

/* ---- Node card --------------------------------------------------------- */

function NodeCard({
  node,
  cost,
  sample,
  onTerminate,
  onWakeSettings,
}: {
  node: ComputeNode;
  cost: CostSummary['nodes'][number] | undefined;
  sample: boolean;
  onTerminate: (n: ComputeNode) => void;
  onWakeSettings: (n: ComputeNode) => void;
}) {
  const live = useLiveOps((s) => s.byNode[node.id]);
  const clear = useLiveOps((s) => s.clear);
  const [history, setHistory] = useState(false);
  const ops = useNodeOperations(node.id, history);
  const busy = live && !['confirmed', 'failed', 'timed_out'].includes(live.status);
  const state = node.observed_state;
  const local = node.provider === 'local';
  // CM2: a machine on your network with a MAC address starts like a pod; with a stop command it stops too.
  const canStart =
    ['stopped', 'error', 'unknown'].includes(state) && (!local || node.wake?.can_wake === true);
  const canStop = ['running', 'starting'].includes(state) && (!local || node.wake?.can_stop === true);
  const stateWord = local && node.wake?.can_wake && state === 'stopped' ? 'Asleep' : STATE_WORD[state];

  const more: MenuEntry[] = [
    {
      label: 'Restart',
      icon: 'regenerate',
      disabled: busy || state !== 'running' || local,
      onSelect: () => void nodeAction(node, 'restart'),
    },
    {
      label: history ? 'Hide recent actions' : 'Show recent actions',
      icon: 'clock',
      onSelect: () => setHistory((v) => !v),
    },
    ...(local
      ? ([{ label: 'Wake and stop…', icon: 'node', onSelect: () => onWakeSettings(node) }] as MenuEntry[])
      : []),
    { kind: 'separator' },
    { label: 'Remove from NVX Ancile', icon: 'close', disabled: busy, onSelect: () => void forgetNode(node) },
    {
      label: 'Terminate…',
      icon: 'trash',
      danger: true,
      disabled: busy || local || state === 'terminated',
      onSelect: () => onTerminate(node),
    },
  ];

  return (
    <article className="node-card" data-state={state} data-busy={busy || undefined} aria-label={node.name}>
      <header className="node-card__head">
        <span className="node-card__glyph" aria-hidden="true">
          <Icon name="node" size={16} />
        </span>
        <div className="node-card__titles">
          <h3 className="node-card__name">{node.name}</h3>
          <p
            className="node-card__sub mute"
            title={`${node.gpu_type}${node.region ? ` · ${node.region}` : ''}`}
          >
            {node.gpu_type}
            {node.region ? ` · ${node.region}` : ''}
          </p>
        </div>
        {sample ? (
          <Tip label="A sample node: no GPU, no cost. Connect RunPod or a machine on your network to use a real one.">
            <span className="node-card__sample">Sample</span>
          </Tip>
        ) : local ? (
          <span className="node-card__sample">Your network</span>
        ) : null}
        <span className="node-card__state">
          <StatusDot status={dotFor(state)} label={stateWord} />
          <span>{stateWord}</span>
        </span>
      </header>

      {/* TODO(phase-5): Kite: an engine host is a node too. Its card gets a "host" block here: CPU, memory and disk
          against the pause lines (the same three readings as This computer), and engines working, queued, waiting,
          failed and in the background, with idle burn and strays behind a hover. */}
      <dl className="node-card__figures">
        <div>
          <dt>Rate</dt>
          <dd data-num>{local ? 'Free' : `${usd(node.hourly_rate)}/h`}</dd>
        </div>
        <div>
          <dt>This month</dt>
          <dd data-num>{cost ? `${cost.hours_this_month.toFixed(1)} h` : '0 h'}</dd>
        </div>
        <div>
          <dt>Spent</dt>
          <dd data-num>{usd((cost?.compute_cost ?? 0) + (cost?.storage_cost ?? 0))}</dd>
        </div>
        <div>
          <dt>Projected</dt>
          <dd data-num>{usd(cost?.projected_month_cost ?? 0)}</dd>
        </div>
      </dl>

      <div className="node-card__models" role="group" aria-label="Serves">
        {node.served_models.length ? (
          node.served_models.map((m) => (
            <span key={m} className="model-tag" title={`Pick "${m} on ${node.name}" in the model switcher`}>
              {m}
            </span>
          ))
        ) : (
          <span className="mute">No models reported yet</span>
        )}
      </div>

      {live ? (
        <div className="node-card__chain">
          <ConfirmationChain title={`${ACTION_WORD[live.action]} ${node.name}`} {...chainOf(live)} />
          {!busy ? (
            <Button type="button" size="sm" className="node-card__dismiss" onClick={() => clear(node.id)}>
              Dismiss
            </Button>
          ) : null}
        </div>
      ) : null}

      {history ? (
        <ol className="node-card__history">
          {ops.isPending ? (
            <li className="mute">Loading…</li>
          ) : (ops.data ?? []).length === 0 ? (
            <li className="mute">No actions yet.</li>
          ) : (
            (ops.data ?? []).map((o) => (
              <li key={o.id} data-status={o.status}>
                <span>{ACTION_WORD[o.action]}</span>
                <span className="mute">{o.reason?.startsWith('rule:') ? 'by a rule' : 'by you'}</span>
                <span className="node-card__op-status">{o.status.replace('_', ' ')}</span>
                <span className="mute">{relative(o.created_at)}</span>
              </li>
            ))
          )}
        </ol>
      ) : null}

      <footer className="node-card__foot">
        <span className="node-card__activity mute">{idleWords(node)}</span>
        {local && !canStart && !canStop ? (
          <Tip label="NVX Ancile can't power this machine on or off yet. Add its MAC address under Wake and stop. It notices within a minute when you turn it on.">
            <span className="mute node-card__manual">Managed on the machine</span>
          </Tip>
        ) : canStart ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={busy}
            onClick={() => void nodeAction(node, 'start')}
          >
            <Icon name="play" size={13} />
            Start
          </Button>
        ) : canStop ? (
          <Button
            type="button"
            variant="quiet"
            size="sm"
            disabled={busy}
            onClick={() => void nodeAction(node, 'stop')}
          >
            <Icon name="stop" size={13} />
            Stop
          </Button>
        ) : null}
        <DropMenu
          items={more}
          trigger={
            <IconButton type="button" size="sm" label={`More for ${node.name}`}>
              <Icon name="more" size={15} />
            </IconButton>
          }
        />
      </footer>
    </article>
  );
}

/* ---- Dialogs ----------------------------------------------------------- */

function AddNodeDialog({
  open,
  onOpenChange,
  provider,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  provider: string | null;
}) {
  useLayer(open);
  const [ref, setRef] = useState('');
  const [name, setName] = useState('');
  const [models, setModels] = useState('');
  const [storage, setStorage] = useState('');
  const [busy, setBusy] = useState(false);
  const local = provider === 'local';
  const submit = async () => {
    if (!ref.trim() || busy) return;
    setBusy(true);
    const n = await addNode({
      provider_ref: ref.trim(),
      ...(name.trim() && { name: name.trim() }),
      ...(models.trim() && {
        served_models: models
          .split(',')
          .map((m) => m.trim())
          .filter(Boolean),
      }),
      ...(storage.trim() && { storage_rate_month: Number(storage) }),
    });
    setBusy(false);
    if (n) {
      onOpenChange(false);
      setRef('');
      setName('');
      setModels('');
      setStorage('');
    }
  };
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content className="add-node" aria-describedby="add-node-desc">
          <Dialog.Title>Add a node</Dialog.Title>
          <p id="add-node-desc" className="ap-dialog__lede">
            {local
              ? 'A machine on your network running Ollama, vLLM or any OpenAI-compatible server.'
              : 'An existing RunPod pod. NVX Ancile reads its GPU, rate and state, and can start and stop it from now on.'}
          </p>
          <form
            className="add-node__form"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <label className="field">
              <span>{local ? 'Server address' : 'Pod id'}</span>
              <Input
                mono
                value={ref}
                onChange={(e) => setRef(e.target.value)}
                placeholder={local ? 'http://192.168.1.20:11434/v1' : '7h9k2m4n6p'}
                required
                autoFocus
              />
              <span className="field__hint">
                {local
                  ? 'The OpenAI base address, ending in /v1.'
                  : 'From the pod page in the RunPod console.'}
              </span>
            </label>
            <label className="field">
              <span>Name (optional)</span>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Studio A100" />
            </label>
            <label className="field">
              <span>Models it serves</span>
              <Input
                value={models}
                onChange={(e) => setModels(e.target.value)}
                placeholder="llama-3.3-70b-instruct, qwen2.5-coder-32b"
              />
              <span className="field__hint">
                Separate with commas. Left empty, NVX Ancile asks the server.
              </span>
            </label>
            {!local ? (
              <label className="field">
                <span>Storage per month (optional)</span>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={storage}
                  onChange={(e) => setStorage(e.target.value)}
                  placeholder="10.00"
                />
                <span className="field__hint">
                  What the pod's volume costs while it exists, so projections include it.
                </span>
              </label>
            ) : null}
            {!local ? (
              <>
                <PodFit />
                <PodSetup />
              </>
            ) : null}
            <div className="ap-dialog__actions">
              <Dialog.Close asChild>
                <Button type="button">Cancel</Button>
              </Dialog.Close>
              <Button type="submit" variant="primary" disabled={!ref.trim() || busy}>
                {busy ? 'Adding…' : 'Add node'}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function TerminateDialog({ node, onClose }: { node: ComputeNode | null; onClose: () => void }) {
  useLayer(Boolean(node));
  // Keyed on the node by the caller, so the field starts empty each time.
  const [typed, setTyped] = useState('');
  const ok = node && typed.trim() === node.name;
  return (
    <Dialog.Root open={Boolean(node)} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content aria-describedby="terminate-desc">
          <Dialog.Title>Terminate {node?.name}?</Dialog.Title>
          <p id="terminate-desc" className="ap-dialog__lede">
            The pod and its disk are deleted at the provider. This cannot be undone. To stop paying for
            compute but keep the disk, stop the node instead.
          </p>
          <label className="field">
            <span>Type the node's name to confirm</span>
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={node?.name} />
          </label>
          <div className="ap-dialog__actions">
            <Button type="button" onClick={onClose}>
              Keep it
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={!ok}
              onClick={() => {
                if (node) void nodeAction(node, 'terminate');
                onClose();
              }}
            >
              Terminate node
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/* ---- Screen ------------------------------------------------------------ */

export function ComputeScreen() {
  const status = useComputeStatus();
  const nodes = useNodes();
  const costs = useCosts();
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  // One key screen: the RunPod key is added, replaced and removed in Settings → Models.
  const keyScreen = () => void navigate(settingsAt('models', 'apiKeys', { key: 'runpod' }));
  const provider = useProvider(!!status.data?.reachable);
  const [terminating, setTerminating] = useState<ComputeNode | null>(null);
  const [waking, setWaking] = useState<{ id: string; name: string } | null>(null);
  const costByNode = useMemo(
    () => new Map((costs.data?.nodes ?? []).map((c) => [c.node_id, c])),
    [costs.data],
  );

  // C2: this computer comes first and does not depend on the Controller: it is shown whatever the nodes say.
  const here = (
    <section className="compute__section" aria-labelledby="this-h">
      <div className="compute__section-head">
        <h3 id="this-h" className="admin__h">
          This computer
        </h3>
      </div>
      <ThisComputer />
    </section>
  );
  if (status.data && !status.data.configured)
    return (
      <div className="compute" data-tour="compute">
        {here}
        <EmptyState
          icon="node"
          title="Remote compute is not set up"
          body="Set CONTROLLER_URL and CONTROLLER_TOKEN in .env and restart NVX Ancile to manage GPU nodes here."
        />
      </div>
    );
  if (nodes.isError) {
    const e = nodes.error;
    return (
      <div className="compute" data-tour="compute">
        {here}
        {e instanceof ApiCallError ? (
          <ErrorState error={e.body} onRetry={() => nodes.refetch()} retry="always" />
        ) : (
          <EmptyState
            icon="alert"
            title="The Controller did not answer"
            body="It starts with NVX Ancile. Check Settings → Health, then try again."
            action={{ label: 'Try again', onClick: () => void nodes.refetch() }}
          />
        )}
      </div>
    );
  }

  const sample = Boolean(status.data?.sample);
  // Nothing connected (a real install before Connect RunPod): connecting comes first.
  const unconnected = provider.data ? !provider.data.connected && provider.data.kind === 'none' : false;
  // A key is saved but RunPod is not connected yet: never ask for a key you
  // already gave. Say why instead, and try the saved key again.
  const saved = unconnected && !!provider.data?.key_saved;
  const problem = saved ? (provider.data?.key_problem ?? null) : null;
  const retry = () => void provider.refetch().then(() => status.refetch());
  const runpod = status.data?.provider === 'runpod' || provider.data?.kind === 'runpod';
  const list = (nodes.data ?? []).filter((n) => n.observed_state !== 'terminated');

  return (
    <div className="compute" data-tour="compute">
      <div className="admin__bar">
        <p className="mute">
          This computer, your GPU nodes, what they cost, and the rules that keep them in check. A model on a
          stopped node wakes it when you ask it something.
        </p>
        <div className="compute__bar-actions">
          {saved && !problem?.refused ? (
            <Button type="button" variant="primary" size="sm" onClick={retry} disabled={provider.isFetching}>
              <Icon name="link" size={14} />
              Connect with the saved key
            </Button>
          ) : saved ? (
            <Button type="button" variant="primary" size="sm" onClick={keyScreen}>
              <Icon name="key" size={14} />
              Change the RunPod key
            </Button>
          ) : sample || unconnected ? (
            <Button type="button" variant="primary" size="sm" onClick={keyScreen}>
              <Icon name="link" size={14} />
              Connect RunPod
            </Button>
          ) : (
            <Button type="button" variant="primary" size="sm" onClick={() => setAdding(true)}>
              <Icon name="plus" size={14} />
              Add a node
            </Button>
          )}
          {runpod || saved ? (
            <DropMenu
              items={[
                {
                  label: 'Change or remove the RunPod key',
                  icon: 'key',
                  onSelect: keyScreen,
                },
              ]}
              trigger={
                <IconButton type="button" size="sm" label="More for compute">
                  <Icon name="more" size={15} />
                </IconButton>
              }
            />
          ) : null}
        </div>
      </div>

      {sample ? (
        <p className="compute__sample">
          <Icon name="sparkle" size={14} />
          <span>
            These are sample nodes: they start, stop, answer and cost nothing, so you can try everything.{' '}
            <Button type="button" variant="link" onClick={keyScreen}>
              Connect RunPod
            </Button>{' '}
            to manage real ones.
          </span>
        </p>
      ) : null}

      {here}

      <section className="compute__section" aria-labelledby="nodes-h">
        <div className="compute__section-head">
          <h3 id="nodes-h" className="admin__h">
            Nodes
          </h3>
        </div>
        {nodes.isPending ? (
          <Skeleton lines={5} label="Loading nodes" />
        ) : list.length === 0 ? (
          saved ? (
            <EmptyState
              icon="node"
              title={problem ? problem.title : 'Connecting RunPod with your saved key'}
              body={
                problem
                  ? problem.refused
                    ? `${problem.hint} Change the key in Settings → Models.`
                    : `${problem.hint} NVX Ancile tries the saved key again every minute.`
                  : 'Your RunPod key is saved. It is given to the Controller each time NVX Ancile starts.'
              }
              action={
                problem?.refused
                  ? { label: 'Change the RunPod key', onClick: keyScreen }
                  : { label: 'Try again', onClick: retry }
              }
            />
          ) : unconnected ? (
            <EmptyState
              icon="node"
              title="No GPU provider connected"
              body="Connect RunPod with an API key, then add a pod or create one. GPU time is billed by RunPod, to you."
              action={{ label: 'Connect RunPod', onClick: keyScreen }}
            />
          ) : (
            <EmptyState
              icon="node"
              title="No nodes yet"
              body="Add a RunPod pod or a machine on your network. Its models then appear in the model switcher."
              action={{ label: 'Add a node', onClick: () => setAdding(true) }}
            />
          )
        ) : (
          <div className="node-grid">
            {list.map((n) => (
              <NodeCard
                key={n.id}
                node={n}
                cost={costByNode.get(n.id)}
                sample={n.provider === 'fake'}
                onTerminate={setTerminating}
                onWakeSettings={setWaking}
              />
            ))}
          </div>
        )}
      </section>

      <section className="compute__section" aria-labelledby="costs-h">
        <div className="compute__section-head">
          <h3 id="costs-h" className="admin__h">
            Costs and caps
          </h3>
        </div>
        {costs.data ? <CostBand costs={costs.data} /> : <Skeleton lines={2} label="Loading costs" />}
      </section>

      <Rules />

      {/* TODO(phase-6): Pro seam. */}
      <div data-pro-slot="compute.groups" hidden />
      <div data-pro-slot="compute.schedules" hidden />
      <div data-pro-slot="compute.placement" hidden />

      <AddNodeDialog open={adding} onOpenChange={setAdding} provider={status.data?.provider ?? null} />
      <WakeSettingsDialog node={waking} onClose={() => setWaking(null)} />
      <TerminateDialog
        key={terminating?.id ?? 'none'}
        node={terminating}
        onClose={() => setTerminating(null)}
      />
    </div>
  );
}
