/**
 * ------------------------------------------------------------------
 *  Title    |  Settings › Models › Spend and limits › Cheaper routes
 *  Ref      |  RF1b · settings registry models.presets · contracts/
 *           |  presets.ts · spec RF1b §2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Two presets in one panel. Plan, Build, Review: three
 *           |  pills, each with the model that does that phase and
 *           |  how it is billed (Plan or Key). Budget: one button
 *           |  that points the background jobs at cheap tiers, with
 *           |  Undo.
 *  How      |  PresetsView draws everything from plain data (the
 *           |  gallery draws it with fixtures); Presets fetches
 *           |  GET /efficiency/presets and posts one action to
 *           |  POST /efficiency/presets at a time. A builder that
 *           |  cannot call tools is said so beside its pill.
 *  Note     |  Quiet by default (QU1): the pills' names and models
 *           |  are the content; the lede is one line. No violet:
 *           |  Aperture's Switch carries the live state. Its own
 *           |  chunk (settings/panels/presets.tsx).
 * ------------------------------------------------------------------
 */

import { Button, Select, Switch } from '@nvx/aperture';
import type { PresetPhase, PresetsAction, PresetsView as PresetsData } from '@nvx/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiCallError, api } from '../lib/api';
import { Block } from '../routes/settings/rows';
import { Skeleton } from '../ui/primitives';
import '../styles/presets.css';

const PHASE_WORDS: Record<PresetPhase, { name: string; line: string }> = {
  plan: { name: 'Plan', line: 'Works out the steps.' },
  build: { name: 'Build', line: 'Does the work, with tools.' },
  review: { name: 'Review', line: 'Checks it, and takes over when the builder is stuck.' },
};

const BILLING_WORDS = { plan: 'Plan', key: 'Key', local: 'This computer', none: 'No model' } as const;

export interface PresetsViewProps {
  state: 'loading' | 'ready' | 'error' | 'offline';
  data?: PresetsData;
  /** The words of a refusal from Core, shown under the pills. */
  problem?: string;
  busy?: boolean;
  onAct?: (a: PresetsAction) => void;
  onRetry?: () => void;
}

export function PresetsView(p: PresetsViewProps) {
  if (p.state === 'loading')
    return (
      <Block title="Cheaper routes">
        <div className="setting" data-stack>
          <Skeleton />
        </div>
      </Block>
    );
  if (p.state !== 'ready' || !p.data)
    return (
      <Block title="Cheaper routes">
        <div className="setting" data-stack>
          <p className="setting__desc" role="alert">
            {p.state === 'offline'
              ? "NVX Ancile's Core did not answer, so the presets cannot be shown. Start it, then try again."
              : 'The presets could not be loaded. Try again.'}
          </p>
          <Button type="button" size="sm" onClick={p.onRetry}>
            Try again
          </Button>
        </div>
      </Block>
    );
  const d = p.data;
  const on = d.doc.plan_build_review.on;
  const act = (a: PresetsAction) => p.onAct?.(a);
  return (
    <div className="presets-panel">
      <Block
        title="Plan, Build, Review"
        lede="Give each phase its own model: a strong one plans, a cheaper one builds, a strong one reviews."
      >
        <div className="setting presets__row" data-stack>
          {d.models.length === 0 ? (
            <p className="setting__desc">
              No model is ready yet. Add a key or start a local model in Settings, Models, then choose here.
            </p>
          ) : null}
          <ol className="presets__pills" aria-label="Phases">
            {d.pills.map((pill) => {
              const w = PHASE_WORDS[pill.phase];
              const id = `preset-${pill.phase}`;
              return (
                <li key={pill.phase} className="presets__pill" data-phase={pill.phase}>
                  <span className="presets__name" id={`${id}-name`}>
                    {w.name}
                  </span>
                  <span className="setting__desc">{w.line}</span>
                  <Select
                    size="sm"
                    aria-labelledby={`${id}-name`}
                    value={pill.model ?? ''}
                    disabled={p.busy}
                    onChange={(e) =>
                      act({ action: 'set_pill', phase: pill.phase, model: e.target.value || null })
                    }
                  >
                    <option value="">Choose a model</option>
                    {d.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({BILLING_WORDS[m.billing]})
                      </option>
                    ))}
                  </Select>
                  {pill.model ? (
                    <span className="presets__chip" data-text="meta">
                      {BILLING_WORDS[pill.billing]}
                      {pill.ready ? '' : ', not ready'}
                    </span>
                  ) : null}
                  {pill.phase === 'build' && !pill.can_build ? (
                    <span className="setting__desc" role="alert">
                      This model cannot call tools, so it cannot build.
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ol>
          <div className="presets__switch">
            <Switch
              label="Use Plan, Build, Review"
              checked={on}
              onChange={(v) => act({ action: v ? 'turn_on' : 'turn_off', preset: 'plan_build_review' })}
              disabled={p.busy}
            />
            <span>{on ? 'On. A stuck builder is handed to the reviewer.' : 'Off'}</span>
          </div>
          {p.problem ? (
            <p className="setting__desc" role="alert">
              {p.problem}
            </p>
          ) : null}
        </div>
      </Block>
      <Block title="Budget" lede="Background work on cheap models, and one click to put it all back.">
        <div className="setting presets__row" data-stack>
          <ul className="presets__parts">
            {d.budget.parts.map((b) => (
              <li key={b.id}>
                <span className="presets__name">{b.label}</span>{' '}
                <span className="setting__desc">{b.value}</span>
              </li>
            ))}
          </ul>
          <Button
            type="button"
            size="sm"
            variant={d.budget.on ? 'secondary' : 'primary'}
            disabled={p.busy}
            onClick={() => act({ action: d.budget.on ? 'turn_off' : 'turn_on', preset: 'budget' })}
          >
            {d.budget.on ? 'Undo Budget' : 'Turn on Budget'}
          </Button>
        </div>
      </Block>
    </div>
  );
}

/** Settings › Models › Spend and limits › Cheaper routes. */
export function Presets() {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ['efficiency', 'presets'],
    queryFn: () => api.get<PresetsData>('/efficiency/presets'),
    staleTime: 30_000,
  });
  const m = useMutation({
    mutationFn: (a: PresetsAction) => api.post<PresetsData>('/efficiency/presets', a),
    onSuccess: (data) => client.setQueryData(['efficiency', 'presets'], data),
  });
  const offline = q.isError && /fetch|network|offline|reach/i.test(String((q.error as Error)?.message ?? ''));
  const problem =
    m.error instanceof ApiCallError ? `${m.error.body.error.title}. ${m.error.body.error.hint}` : undefined;
  return (
    <PresetsView
      state={q.isPending ? 'loading' : q.data ? 'ready' : offline ? 'offline' : 'error'}
      {...(q.data && { data: m.data ?? q.data })}
      {...(problem && { problem })}
      busy={m.isPending}
      onAct={(a) => m.mutate(a)}
      onRetry={() => q.refetch()}
    />
  );
}
