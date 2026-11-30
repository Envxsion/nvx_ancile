/**
 * ------------------------------------------------------------------
 *  Title    |  Tools on demand
 *  Ref      |  ROADMAP.md MC4, TD1 · DESIGN.md §5.2 · docs/plugins.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  With many connected tools, sending every one with every
 *           |  request makes each turn bigger and slower. Above a cap
 *           |  the assistant finds the tools a task needs instead.
 *           |  This block says whether that is on now, which
 *           |  connectors are always on and which are found on demand,
 *           |  lets a connector be pinned always on, and lets the
 *           |  one-line description the assistant reads be edited.
 *  How      |  Reads GET /mcp/demand and saves with PUT (the paired
 *           |  browser only). A pin and a line are saved at once; the
 *           |  cap when the field is left. Everything here is Core's
 *           |  answer, so a failed save puts the old value back.
 *  Note     |  QU1: one line per connector; the why is behind the
 *           |  help mark. Nothing shows until a connector is added.
 *           |  Loaded with the Tools panel's chunk.
 * ------------------------------------------------------------------
 */

import { Button, Input, Switch } from '@nvx/aperture';
import type { ToolDemandConnector, ToolDemandView, UpdateToolDemandRequest } from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Hint } from '../help/Hint';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { Block } from '../routes/settings/rows';
import { notify } from '../state/notify';
import { LoadFailed } from '../ui/LoadFailed';
import { Skeleton } from '../ui/primitives';

export const DEMAND_KEY = ['ops', 'tool-demand'] as const;

function useView() {
  return useQuery({
    queryKey: DEMAND_KEY,
    queryFn: () => api.get<ToolDemandView>('/mcp/demand'),
    staleTime: 15_000,
  });
}

function useSave() {
  return useMutation({
    mutationFn: (patch: UpdateToolDemandRequest) => api.put<ToolDemandView>('/mcp/demand', patch),
    onSuccess: (v) => {
      queryClient.setQueryData(DEMAND_KEY, v);
      // The tools list says how each tool is offered.
      void queryClient.invalidateQueries({ queryKey: ['ops', 'tools'] });
    },
    onError: () =>
      notify({
        level: 'error',
        title: 'Not saved',
        body: 'The change was not saved. Check NVX Ancile is running, then try again.',
      }),
  });
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function LineEditor({
  connector,
  disabled,
  onSave,
}: {
  connector: ToolDemandConnector;
  disabled?: boolean;
  onSave: (line: string | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(connector.line);
  const done = (save: boolean) => {
    setEditing(false);
    const next = draft.trim();
    if (save && next && next !== connector.line) onSave(next);
    else setDraft(connector.line);
  };
  if (!editing)
    return (
      <span className="tod-line">
        <span className="mute tod-line__text">{connector.line}</span>
        <Button
          type="button"
          size="sm"
          disabled={disabled}
          onClick={() => {
            setDraft(connector.line);
            setEditing(true);
          }}
        >
          Edit description
        </Button>
        {connector.edited ? (
          <Button type="button" size="sm" disabled={disabled} onClick={() => onSave(null)}>
            Use the made one
          </Button>
        ) : null}
      </span>
    );
  return (
    <span className="tod-line">
      <Input
        size="sm"
        aria-label={`Description of ${connector.id} for the assistant`}
        maxLength={200}
        value={draft}
        autoFocus
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => done(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') done(true);
          if (e.key === 'Escape') done(false);
        }}
      />
    </span>
  );
}

function CapField({
  id,
  label,
  hint,
  value,
  initial,
  disabled,
  onSave,
}: {
  id: string;
  label: string;
  hint: string;
  value: number;
  initial: number;
  disabled?: boolean;
  onSave: (n: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const commit = () => {
    const n = Math.round(Number(draft));
    if (!Number.isFinite(n) || n < 1 || n > 500) {
      setDraft(String(value));
      notify({ level: 'error', title: 'Out of range', body: 'Use a number from 1 to 500.' });
      return;
    }
    if (n !== value) onSave(n);
  };
  return (
    <div className="setting">
      <div className="setting__words">
        <div className="setting__label">
          <label htmlFor={id}>{label}</label>
          <Hint id={`tools-on-demand-${id}`} title={label} article="mcp-servers">
            {hint}
          </Hint>
        </div>
      </div>
      <div className="setting__control">
        <Input
          id={id}
          size="sm"
          mono
          type="number"
          inputMode="numeric"
          min={1}
          max={500}
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
        <span className="mute">tools</span>
        {value !== initial ? (
          <Button
            type="button"
            size="sm"
            disabled={disabled}
            onClick={() => {
              setDraft(String(initial));
              onSave(initial);
            }}
          >
            Back to {initial}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export interface ToolsOnDemandViewProps {
  status: 'pending' | 'error' | 'ready';
  data?: ToolDemandView | undefined;
  error?: unknown;
  saving?: boolean;
  onSave: (patch: UpdateToolDemandRequest) => void;
  onRetry: () => void;
}

/** The block's contents, from what was read (the stories draw this on its own). */
export function ToolsOnDemandView({ status, data, error, saving, onSave, onRetry }: ToolsOnDemandViewProps) {
  return (
    <div className="tod">
      <Block
        title="Tools on demand"
        lede="With many connected tools, the assistant finds the ones a task needs instead of carrying them all. Built-in tools are always on."
      >
        {status === 'pending' ? (
          <div className="setting" data-stack>
            <Skeleton lines={3} label="Loading tool settings" />
          </div>
        ) : status === 'error' || !data ? (
          <div className="setting" data-stack>
            <LoadFailed compact error={error} what="Tools on demand" onRetry={onRetry} />
          </div>
        ) : (
          <>
            <div className="setting" data-stack>
              <p className="tod-status" role="status">
                {data.active
                  ? `Found on demand now. ${plural(data.connector_tools, 'connector tool is', 'connector tools are')} kept out of each request unless pinned.`
                  : data.connector_tools === 0
                    ? 'No connected tools yet. Tools from the apps and servers you add are listed here.'
                    : `Off for now. All ${plural(data.connector_tools, 'connector tool', 'connector tools')} go with every request.`}
              </p>
            </div>
            <CapField
              key={`cap-${data.cap}`}
              id="tod-cap"
              label="Find tools on demand above"
              hint="Below this many connector tools, all of them go with every request. Above it, or when their descriptions pass a size limit, the assistant searches for the tools a task needs and loads only those. Built-in tools and pinned connectors always go."
              value={data.cap}
              initial={data.default_cap}
              disabled={saving === true}
              onSave={(n) => onSave({ cap: n })}
            />
            <CapField
              key={`max-${data.max_loaded}`}
              id="tod-max"
              label="Most tools one thread may load"
              hint="Once a thread has loaded this many tools, the assistant works with those instead of loading more."
              value={data.max_loaded}
              initial={data.default_max_loaded}
              disabled={saving === true}
              onSave={(n) => onSave({ max_loaded: n })}
            />
            {data.connectors.map((c) => (
              <div className="setting" key={`${c.id}-${c.line}-${c.pinned}`} data-mode={c.mode}>
                <div className="setting__words">
                  <div className="setting__label">
                    <code>{c.id}</code>
                    <span className="mute">
                      {plural(c.tools, 'tool', 'tools')} ·{' '}
                      {c.mode === 'always' ? 'Always on' : 'Found on demand'}
                    </span>
                  </div>
                  <LineEditor
                    connector={c}
                    disabled={saving === true}
                    onSave={(line) => onSave({ index: { [c.id]: line } })}
                  />
                </div>
                <div className="setting__control">
                  <Switch
                    checked={c.pinned}
                    label={`Keep ${c.id} always on`}
                    disabled={saving === true}
                    onChange={(next) =>
                      onSave({
                        pinned: [
                          ...new Set([
                            ...data.connectors.filter((x) => x.pinned && x.id !== c.id).map((x) => x.id),
                            ...(next ? [c.id] : []),
                          ]),
                        ],
                      })
                    }
                  />
                </div>
              </div>
            ))}
          </>
        )}
      </Block>
    </div>
  );
}

/** The block in the Tools panel. */
export function ToolsOnDemand() {
  const view = useView();
  const save = useSave();
  return (
    <ToolsOnDemandView
      status={view.isPending ? 'pending' : view.isError || !view.data ? 'error' : 'ready'}
      data={view.data}
      error={view.error}
      saving={save.isPending}
      onSave={(patch) => save.mutate(patch)}
      onRetry={() => view.refetch()}
    />
  );
}
