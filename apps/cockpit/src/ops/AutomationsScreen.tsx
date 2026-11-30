/**
 * ------------------------------------------------------------------
 *  Title    |  Automations
 *  Ref      |  DESIGN.md §13.6 · ROADMAP Phase 5
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The things NVX Ancile does on its own: when each runs,
 *           |  what happened last time, and when it runs next. Make
 *           |  your own (ask a model, run a flow, re-check links,
 *           |  remind me), change a built-in job's schedule or reset
 *           |  it, switch any of them off. The ones that run on events
 *           |  (after a turn, on ingest) have a switch and settings
 *           |  too, so nothing happens out of sight or out of reach.
 *  How      |  One card per scheduled automation; its "more" menu holds
 *           |  Edit, Run now, Reset to default (built in) and Delete
 *           |  (your own). One row per event-driven one, with Edit and
 *           |  its switch. A job that is not set up shows Set up where
 *           |  its switch would be. The dialog is AutomationDialog.tsx.
 * ------------------------------------------------------------------
 */

import { Button, IconButton, List, ListRow, Switch } from '@nvx/aperture';
import type { AutomationView } from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { relative } from '../lib/format';
import { queryClient } from '../lib/query';
import { ComingUp } from '../schedule/ComingUp';
import { notify } from '../state/notify';
import { Icon, type IconName } from '../ui/Icon';
import { DropMenu, type MenuEntry } from '../ui/Menu';
import { Skeleton } from '../ui/primitives';
import { AutomationDialog, AUTOMATIONS_KEY as KEY } from './AutomationDialog';
import { duration, LoadFailed, reportFailure, until } from './common';
import { OWNED_ELSEWHERE } from './TidySchedule';

const KIND_ICON: Record<string, IconName> = {
  ask_model: 'sparkle',
  run_flow: 'tree',
  recheck_sources: 'link',
  notify: 'bell',
};

/** The word for how the last run went. */
export function lastWord(a: Pick<AutomationView, 'last_status' | 'setup'>): string {
  if (a.setup) return a.setup.title;
  switch (a.last_status) {
    case 'succeeded':
      return 'Done';
    case 'failed':
      return 'Failed';
    case 'running':
      return 'Running';
    default:
      return 'Skipped';
  }
}

export function AutomationsScreen() {
  const [, tick] = useState(0);
  const [editing, setEditing] = useState<AutomationView | null>(null);
  const [creating, setCreating] = useState(false);
  // Keep "in 4 min" honest without refetching.
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);
  const list = useQuery({
    queryKey: KEY,
    queryFn: () => api.get<{ items: AutomationView[] }>('/automations').then((r) => r.items),
  });
  const toggle = useMutation({
    mutationFn: (v: { id: string; enabled: boolean }) =>
      api.patch<AutomationView>(`/automations/${v.id}`, { enabled: v.enabled }),
    onMutate: async (v) => {
      await queryClient.cancelQueries({ queryKey: KEY });
      const prev = queryClient.getQueryData<AutomationView[]>(KEY);
      queryClient.setQueryData<AutomationView[]>(KEY, (l) =>
        l?.map((a) => (a.id === v.id ? { ...a, enabled: v.enabled } : a)),
      );
      return { prev };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(KEY, ctx.prev);
      reportFailure(e, 'Changing it');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
  const runNow = useMutation({
    mutationFn: (id: string) => api.post<AutomationView>(`/automations/${id}/run`, {}),
    onSuccess: (a) => {
      notify({
        level: a.last_status === 'failed' ? 'error' : 'success',
        title:
          a.last_status === 'failed'
            ? `${a.title} failed`
            : a.last_status === 'skipped'
              ? `${a.title}: nothing to do`
              : `${a.title}: done`,
        ...((a.last_error ?? a.last_detail) && { body: a.last_error ?? a.last_detail ?? '' }),
      });
      return queryClient.invalidateQueries({ queryKey: KEY });
    },
    onError: (e) => reportFailure(e, 'Running it'),
  });
  const reset = useMutation({
    mutationFn: (id: string) => api.post<AutomationView>(`/automations/${id}/reset`, {}),
    onSuccess: (a) => {
      notify({ level: 'success', title: `${a.title} is back to its default` });
      return queryClient.invalidateQueries({ queryKey: KEY });
    },
    onError: (e) => reportFailure(e, 'Resetting it'),
  });
  const remove = useMutation({
    mutationFn: (a: AutomationView) => api.del(`/automations/${a.id}`).then(() => a),
    onSuccess: (a) => {
      notify({ level: 'success', title: `${a.title} is deleted` });
      return queryClient.invalidateQueries({ queryKey: KEY });
    },
    onError: (e) => reportFailure(e, 'Deleting it'),
  });

  if (list.isPending) return <Skeleton lines={6} label="Loading automations" />;
  if (list.isError && !list.data)
    return <LoadFailed error={list.error} what="Automations" onRetry={() => void list.refetch()} />;
  // How memory learns, the memory backup and tidying storage each have one home in Settings; their switches
  // are there, so the list does not repeat them.
  const listed = list.data.filter((a) => !OWNED_ELSEWHERE.has(a.id));
  const mine = listed.filter((a) => a.origin === 'user');
  const scheduled = listed.filter((a) => a.origin === 'builtin' && a.trigger === 'schedule');
  const events = listed.filter((a) => a.trigger === 'event');

  const menu = (a: AutomationView): MenuEntry[] => [
    { label: 'Edit', icon: 'edit', onSelect: () => setEditing(a) },
    {
      label: 'Run now',
      icon: 'play',
      disabled: !!a.setup || a.last_status === 'running' || runNow.isPending,
      onSelect: () => runNow.mutate(a.id),
    },
    ...(a.origin === 'builtin'
      ? [
          {
            label: 'Reset to default',
            icon: 'undo' as const,
            disabled: !a.customised,
            onSelect: () => reset.mutate(a.id),
          },
        ]
      : [
          { kind: 'separator' as const },
          { label: 'Delete', icon: 'trash' as const, danger: true, onSelect: () => remove.mutate(a) },
        ]),
  ];

  const cards = (items: AutomationView[], offset = 0) => (
    <ul className="auto-grid">
      {items.map((a, i) => (
        <AutomationCard
          key={a.id}
          a={a}
          delay={(i + offset) * 40}
          busy={runNow.isPending && runNow.variables === a.id}
          menu={menu(a)}
          onToggle={(enabled) => toggle.mutate({ id: a.id, enabled })}
          onSetUp={() => setEditing(a)}
        />
      ))}
    </ul>
  );

  return (
    <div className="ops autos">
      <div className="admin__bar">
        <p className="admin__lede mute">
          Each schedule says which time zone it runs in. Switching one off keeps its history; Run now works
          either way.
        </p>
        <Button type="button" variant="primary" size="sm" onClick={() => setCreating(true)}>
          <Icon name="plus" size={14} />
          New automation
        </Button>
      </div>

      <ComingUp />

      {mine.length ? (
        <>
          <h3 className="admin__h">Yours</h3>
          {cards(mine)}
          <h3 className="admin__h">Built in</h3>
        </>
      ) : null}
      {cards(scheduled, mine.length)}

      <h3 className="admin__h">On events</h3>
      <List label="Events" bare className="auto-events">
        {events.map((a) => (
          <ListRow
            key={a.id}
            tall
            data-on={a.enabled || undefined}
            lead={<Icon name="zap" size={13} />}
            title={
              <>
                {a.title}
                {a.customised ? <span className="auto__tag">Changed</span> : null}
              </>
            }
            meta={
              <>
                {a.description}
                {a.options.length ? (
                  <>
                    <br />
                    {settingsLine(a)}
                  </>
                ) : null}
              </>
            }
            trail={
              <>
                {a.options.length ? (
                  <Button type="button" size="sm" onClick={() => setEditing(a)}>
                    Edit
                  </Button>
                ) : null}
                <Switch
                  checked={a.enabled}
                  onChange={(enabled) => toggle.mutate({ id: a.id, enabled })}
                  label={`${a.title} on`}
                />
              </>
            }
          />
        ))}
      </List>

      <AutomationDialog
        open={creating || editing !== null}
        automation={editing}
        onOpenChange={(o) => {
          if (o) return;
          setCreating(false);
          setEditing(null);
        }}
      />
    </div>
  );
}

/** What an event-driven job is set to, in a line: "At most 5 tags per source". */
export function settingsLine(a: Pick<AutomationView, 'options' | 'config'>): string {
  return a.options
    .map((o) => {
      const v = a.config[o.key] ?? o.default;
      if (o.type === 'boolean') return `${o.label}: ${v === true ? 'yes' : 'no'}`;
      if (o.type === 'choice') return o.choices?.find((c) => c.value === v)?.label ?? String(v);
      return `${o.label} ${String(v)}${o.unit ? ` ${o.unit}` : ''}`;
    })
    .join(' · ');
}

function AutomationCard({
  a,
  delay,
  busy,
  menu,
  onToggle,
  onSetUp,
}: {
  a: AutomationView;
  delay: number;
  busy: boolean;
  menu: MenuEntry[];
  onToggle: (enabled: boolean) => void;
  onSetUp: () => void;
}) {
  const navigate = useNavigate();
  const note = a.setup
    ? { text: a.setup.hint, fail: false }
    : a.last_error
      ? { text: a.last_error, fail: a.last_status === 'failed' }
      : a.origin === 'user' && a.last_detail
        ? { text: a.last_detail, fail: false }
        : null;
  return (
    <li
      className="auto m-glass"
      data-on={(a.enabled && !a.setup) || undefined}
      data-status={a.setup ? 'setup' : (a.last_status ?? 'never')}
      style={{ animationDelay: `${delay}ms` }}
    >
      <div className="auto__head">
        <span className="auto__icon" aria-hidden="true">
          <Icon name={KIND_ICON[a.kind] ?? 'clock'} size={15} />
        </span>
        <div className="auto__names">
          <strong>
            {a.title}
            {a.customised ? <span className="auto__tag">Changed</span> : null}
          </strong>
          <span className="mute">{a.description}</span>
        </div>
        {a.setup ? (
          // Off until it can run: setting it up is what turns it on.
          <Button type="button" size="sm" onClick={onSetUp}>
            Set up
          </Button>
        ) : (
          <Switch checked={a.enabled} onChange={onToggle} label={`Run ${a.title} on its schedule`} />
        )}
      </div>
      <dl className="auto__facts">
        <div>
          <dt>When</dt>
          <dd>{a.schedule_words}</dd>
        </div>
        <div>
          <dt>Next</dt>
          <dd>{a.setup ? '\u2014' : a.enabled ? until(a.next_run_at) : 'Off'}</dd>
        </div>
        <div>
          <dt>Last</dt>
          <dd>
            {a.setup ? (
              <span className="auto__status" data-status="setup">
                {lastWord(a)}
              </span>
            ) : a.last_run_at ? (
              <>
                <span className="auto__status" data-status={a.last_status ?? undefined}>
                  {lastWord(a)}
                </span>{' '}
                {relative(a.last_run_at)} · {duration(a.last_duration_ms)}
              </>
            ) : (
              'Not yet'
            )}
          </dd>
        </div>
      </dl>
      {note ? (
        <p className={`auto__note ${note.fail ? 'auto__note--fail' : ''}`}>
          {note.text}
          {a.last_href && !a.setup ? (
            <>
              {' '}
              <button
                type="button"
                className="auto__link"
                onClick={() => void navigate({ to: a.last_href ?? '/' })}
              >
                Open
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      <div className="auto__foot">
        <span className="mute" data-num data-busy={busy || undefined}>
          {busy ? 'Running…' : `${a.runs} ${a.runs === 1 ? 'run' : 'runs'}`}
        </span>
        <DropMenu
          items={menu}
          trigger={
            <IconButton type="button" size="sm" label={`More for ${a.title}`}>
              <Icon name="more" size={15} />
            </IconButton>
          }
        />
      </div>
    </li>
  );
}
