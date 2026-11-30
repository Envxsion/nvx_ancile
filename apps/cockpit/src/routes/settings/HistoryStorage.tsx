/**
 * ------------------------------------------------------------------
 *  Title    |  Settings: Storage and history
 *  Ref      |  HI1 section 4 (spec HI1) · docs/history.md · ST1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One bar for everything history holds, split by kind, and
 *           |  one limit: "Keep history up to N GB". It replaces the two
 *           |  separate limits for Recently deleted and earlier source
 *           |  versions (they carry across as limits per kind).
 *  How      |  GET /history/storage reads the bar. Each part with a
 *           |  place to look opens the same History view beneath it.
 *           |  The limit saves nothing is removed now: a tidy-up plan is
 *           |  shown first ("Would remove 214 earlier versions, oldest
 *           |  first (2.1 GB). None is cited or kept."), with Run now
 *           |  and Show them. A forecast shows only when the limit is
 *           |  under eight weeks away. A full disk is said once, and
 *           |  history stops growing without deleting anything.
 *  Note     |  Per-kind limits sit behind "Set limits per kind". Pro
 *           |  keeps more or less per notebook.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { Button, Input, Switch } from '@nvx/aperture';
import {
  HISTORY_LIMIT_MAX_GB,
  HISTORY_LIMIT_MIN_GB,
  type HistoryKind,
  type HistoryLimits,
} from '@nvx/contracts';
import { type CSSProperties, useEffect, useId, useState } from 'react';
import { HistoryView, KIND_HUE } from '../../history/HistoryView';
import { bytesLabel } from '../../lib/format';
import {
  forecastLine,
  runTidy,
  saveHistoryLimits,
  standingLine,
  useHistoryStorage,
  useTidyPlan,
} from '../../lib/history';
import { notify } from '../../state/notify';
import { LoadFailed } from '../../ui/LoadFailed';
import { Skeleton } from '../../ui/primitives';

/** Parts that open a History beneath them, and which object they open. */
const OPENS: Partial<Record<HistoryKind, string>> = { deleted: 'all', settings: '*', memory: '*' };
const PER_KIND: HistoryKind[] = ['deleted', 'source'];
const PER_KIND_WORDS: Record<string, string> = {
  deleted: 'Recently deleted: keep up to',
  source: 'Earlier source versions: keep up to',
};

const problemOf = (text: string): string | null => {
  const n = Number(text.trim().replace(',', '.'));
  return !text.trim() || !Number.isFinite(n) || n < HISTORY_LIMIT_MIN_GB || n > HISTORY_LIMIT_MAX_GB
    ? `Choose between ${HISTORY_LIMIT_MIN_GB} and ${HISTORY_LIMIT_MAX_GB} GB, or No limit.`
    : null;
};
const gbOf = (text: string) => Math.round(Number(text.trim().replace(',', '.')) * 100) / 100;

interface Draft {
  keep: string;
  keepNone: boolean;
  per: Record<string, { text: string; none: boolean }>;
}

const draftOf = (l: HistoryLimits): Draft => ({
  keep: String(l.keep_gb ?? 10),
  keepNone: l.keep_gb === null,
  per: Object.fromEntries(
    PER_KIND.map((k) => {
      const v = l.per_kind[k];
      return [k, { text: v === undefined || v === null ? '' : String(v), none: v === null }];
    }),
  ),
});

/** The limits a draft stands for, or the first thing wrong with it. */
export function limitsOfDraft(d: Draft): { limits: HistoryLimits } | { problem: string; which: string } {
  if (!d.keepNone) {
    const p = problemOf(d.keep);
    if (p) return { problem: p, which: 'keep' };
  }
  const per: HistoryLimits['per_kind'] = {};
  for (const k of PER_KIND) {
    const x = d.per[k];
    // Empty and not "No limit": this kind uses the limit above.
    if (!x || (!x.none && !x.text.trim())) continue;
    if (x.none) per[k as HistoryKind] = null;
    else {
      const p = problemOf(x.text);
      if (p) return { problem: p, which: k };
      per[k as HistoryKind] = gbOf(x.text);
    }
  }
  return { limits: { keep_gb: d.keepNone ? null : gbOf(d.keep), per_kind: per } };
}

const same = (a: HistoryLimits, b: HistoryLimits) => JSON.stringify(a) === JSON.stringify(b);

export function HistoryStorage() {
  const st = useHistoryStorage();
  const data = st.data;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [problem, setProblem] = useState<{ text: string; which: string } | null>(null);
  const [perKind, setPerKind] = useState(false);
  const [open, setOpen] = useState<HistoryKind | null>(null);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const saved = data?.limits;

  useEffect(() => {
    if (saved) setDraft((d) => d ?? draftOf(saved));
  }, [saved]);

  // A full disk is said once per session, not every time this opens.
  useEffect(() => {
    if (!data?.disk_full) return;
    try {
      if (sessionStorage.getItem('nvx.ancile.history-disk-full')) return;
      sessionStorage.setItem('nvx.ancile.history-disk-full', '1');
    } catch {
      // storage blocked: say it, it will repeat
    }
    notify({
      level: 'warn',
      title: 'Your disk is nearly full',
      body: 'History has stopped growing and keeps everything it has. Nothing is deleted to make room.',
    });
  }, [data?.disk_full]);

  const parsed = draft ? limitsOfDraft(draft) : null;
  const changed = !!(parsed && saved && (!('limits' in parsed) || !same(parsed.limits, saved)));
  const planWanted = !!data && (data.state !== 'under' || show);
  const plan = useTidyPlan(planWanted);

  if (st.isError && !data)
    return <LoadFailed error={st.error} what="History storage" onRetry={() => st.refetch()} compact />;
  if (!data || !draft) return <Skeleton lines={4} label="Loading history storage" />;

  const edit = (patch: Partial<Draft>) => {
    setDraft((d) => (d ? { ...d, ...patch } : d));
    setProblem(null);
  };

  const save = async () => {
    const r = limitsOfDraft(draft);
    if ('problem' in r) {
      setProblem({ text: r.problem, which: r.which });
      return;
    }
    setBusy(true);
    const ok = await saveHistoryLimits(r.limits);
    setBusy(false);
    if (ok) setShow(true);
  };

  const parts = data.parts.filter((p) => !p.planned);
  const total = Math.max(1, data.used_bytes);

  return (
    <div className="hstore">
      <div
        className="hstore__bar"
        role="img"
        aria-label={`History uses ${bytesLabel(data.used_bytes)}. ${parts
          .filter((p) => (p.bytes ?? 0) > 0)
          .map((p) => `${p.label} ${bytesLabel(p.bytes ?? 0)}`)
          .join(', ')}`}
      >
        {parts
          .filter((p) => (p.bytes ?? 0) > 0)
          .map((p) => (
            <span
              key={p.kind}
              className="hstore__seg"
              style={
                {
                  width: `${((p.bytes ?? 0) / total) * 100}%`,
                  '--hue': `var(--s-${KIND_HUE[p.kind]})`,
                } as CSSProperties
              }
            />
          ))}
      </div>
      <p className="hstore__line" role="status">
        {standingLine(data)}
      </p>
      <ul className="hstore__parts" aria-label="What history holds">
        {parts.map((p) => {
          const target = OPENS[p.kind];
          const body = (
            <>
              <span
                className="hstore__swatch"
                style={{ '--hue': `var(--s-${KIND_HUE[p.kind]})` } as CSSProperties}
              />
              <span>{p.label}</span>
              <span className="mute" data-mono>
                {p.bytes === null ? 'Not available' : bytesLabel(p.bytes)}
              </span>
            </>
          );
          return (
            <li key={p.kind}>
              {target ? (
                <button
                  type="button"
                  className="hstore__part"
                  aria-expanded={open === p.kind}
                  onClick={() => setOpen((k) => (k === p.kind ? null : p.kind))}
                >
                  {body}
                </button>
              ) : (
                <div className="hstore__part">{body}</div>
              )}
              {open === p.kind && target ? <HistoryView kind={p.kind} objectId={target} /> : null}
            </li>
          );
        })}
      </ul>
      {data.knowledge !== 'ok' ? (
        <p className="hstore__line" role="status">
          {data.knowledge === 'down'
            ? 'Sources are not available right now, so earlier versions cannot be counted or tidied. They show when the knowledge service is back.'
            : 'This knowledge service is older than the storage limits, so earlier source versions cannot be counted. Update it to use them.'}
        </p>
      ) : null}

      <LimitRow
        label="Keep history up to"
        text={draft.keep}
        none={draft.keepNone}
        onText={(keep) => edit({ keep })}
        onNone={(keepNone) => edit({ keepNone })}
        problem={problem?.which === 'keep' ? problem.text : null}
      />
      <p className="hstore__line">{data.always_kept}</p>

      <Button
        type="button"
        variant="link"
        aria-expanded={perKind}
        onClick={() => setPerKind((v) => !v)}
        style={{ justifySelf: 'start' }}
      >
        Set limits per kind
      </Button>
      {perKind ? (
        <div className="hstore__kinds">
          {PER_KIND.map((k) => {
            const x = draft.per[k] ?? { text: '', none: false };
            return (
              <div key={k} className="hstore__kinds">
                <LimitRow
                  label={PER_KIND_WORDS[k] ?? k}
                  text={x.text}
                  none={x.none}
                  placeholder="Uses the limit above"
                  onText={(text) => edit({ per: { ...draft.per, [k]: { ...x, text } } })}
                  onNone={(none) => edit({ per: { ...draft.per, [k]: { ...x, none } } })}
                  problem={problem?.which === k ? problem.text : null}
                />
              </div>
            );
          })}
        </div>
      ) : null}

      {changed ? (
        <div className="hstore__row">
          <Button type="button" variant="primary" size="sm" disabled={busy} onClick={() => void save()}>
            Save limit
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              if (saved) setDraft(draftOf(saved));
              setProblem(null);
            }}
          >
            Discard
          </Button>
        </div>
      ) : null}

      {forecastLine(data.forecast_weeks) ? (
        <p className="hstore__line" role="status">
          {forecastLine(data.forecast_weeks)}
        </p>
      ) : null}
      {data.disk_full ? (
        <p className="hstore__line" role="status">
          Your disk is nearly full. History has stopped growing and keeps everything it has. Nothing is
          deleted to make room.
        </p>
      ) : null}

      {planWanted ? (
        plan.data ? (
          <div className="hstore__kinds" role="group" aria-label="Tidy-up plan">
            <p className="hstore__plan">{plan.data.summary}</p>
            {plan.data.resuming ? (
              <p className="hstore__line">
                A tidy-up stopped part way. Run now carries on from where it stopped.
              </p>
            ) : null}
            {plan.data.unknown.length ? (
              <p className="hstore__line">
                Some parts could not be planned now, so they are left alone until they can.
              </p>
            ) : null}
            {show && plan.data.count > 0 ? (
              <ul className="hstore__parts" aria-label="What would be removed">
                {plan.data.parts
                  .filter((x) => x.count > 0)
                  .map((x) => (
                    <li key={x.kind} className="hstore__part">
                      <span
                        className="hstore__swatch"
                        style={{ '--hue': `var(--s-${KIND_HUE[x.kind]})` } as CSSProperties}
                      />
                      <span>{x.kind === 'source' ? 'Earlier source versions' : 'Recently deleted'}</span>
                      <span className="mute" data-mono>
                        {x.count}, {bytesLabel(x.bytes)}
                      </span>
                    </li>
                  ))}
              </ul>
            ) : null}
            {plan.data.count > 0 || plan.data.resuming ? (
              <div className="hstore__row">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    await runTidy();
                    setBusy(false);
                  }}
                >
                  Run now
                </Button>
                <Button type="button" size="sm" aria-pressed={show} onClick={() => setShow((v) => !v)}>
                  {show ? 'Hide them' : 'Show them'}
                </Button>
              </div>
            ) : null}
          </div>
        ) : plan.isError ? (
          <p className="hstore__line" role="status">
            The tidy-up plan could not be worked out now. Nothing will be removed until it can.
          </p>
        ) : (
          <Skeleton lines={1} label="Working out the tidy-up" />
        )
      ) : null}
    </div>
  );
}

function LimitRow({
  label,
  text,
  none,
  onText,
  onNone,
  problem,
  placeholder,
}: {
  label: string;
  text: string;
  none: boolean;
  onText: (v: string) => void;
  onNone: (v: boolean) => void;
  problem: string | null;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div className="setting">
      <div className="setting__words">
        <div className="setting__label">
          <label htmlFor={`${id}-gb`}>{label}</label>
        </div>
        {problem ? (
          <p className="field__error" role="alert" id={`${id}-problem`}>
            {problem}
          </p>
        ) : null}
      </div>
      <div className="setting__control storage__control">
        <Input
          id={`${id}-gb`}
          mono
          className="storage__gb"
          inputMode="decimal"
          value={none ? '' : text}
          placeholder={none ? (placeholder ?? 'No limit') : undefined}
          disabled={none}
          aria-describedby={problem ? `${id}-problem` : undefined}
          aria-invalid={problem ? true : undefined}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => onText(e.target.value)}
        />
        <span className="mute">GB</span>
        <Switch label={`No limit: ${label}`} checked={none} onChange={onNone} />
        <span className="mute">No limit</span>
      </div>
    </div>
  );
}
