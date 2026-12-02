/**
 * ------------------------------------------------------------------
 *  Title    |  Settings › Privacy and permissions: the private tier
 *           |  and Auto review
 *  Ref      |  spec R1 §2 · docs/auto-mode.md
 *           |  (The reviewer chain you choose, Your rules)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every private notebook's tier. Auto review: which
 *           |  reviewers are asked and in what order (any chat model,
 *           |  OpenRouter included), each on or off; how sure a
 *           |  reviewer must be (only ever stricter); the most model
 *           |  decisions one run may make; and your own rules, which
 *           |  only ask or refuse and are previewed on recent
 *           |  decisions before they are saved.
 *  How      |  GET/PUT /permissions/autonomy/private, GET/PUT
 *           |  /auto/review-config, POST /auto/rules/preview, POST
 *           |  /auto/rules, PATCH and DELETE /auto/rules/:id. Every
 *           |  change is the paired browser's; Core refuses a looser
 *           |  threshold and a rule that allows.
 *  Note     |  QU1: what each control means sits behind its help
 *           |  mark; a model off this computer says so in one word.
 *           |  Loaded as its own chunk with the Settings panel.
 * ------------------------------------------------------------------
 */

import { Button, Input, Segmented, Select, Switch } from '@nvx/aperture';
import {
  AUTONOMY_WORDS,
  type AutonomyTier,
  type AutoReviewConfig,
  type AutoRule,
  type AutoRulePreview,
  type ReviewerChoice,
} from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Hint } from '../help/Hint';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { Block } from '../routes/settings/rows';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { LoadFailed } from '../ui/LoadFailed';
import { Skeleton } from '../ui/primitives';
import { AutoDecided } from './AutoDecided';
import { useAutonomySettings, useSetTier } from './tiers';

/* ---- every private notebook ------------------------------------------------------- */

type PrivatePick = 'same' | AutonomyTier;

export function PrivateTierView({
  status,
  value,
  saving,
  error,
  onChange,
  onRetry,
}: {
  status: 'pending' | 'error' | 'ready';
  value: AutonomyTier | null;
  saving?: boolean;
  error?: unknown;
  onChange: (next: AutonomyTier | null) => void;
  onRetry: () => void;
}) {
  const current: PrivatePick = value ?? 'same';
  return (
    <div className="setting" data-stack>
      {status === 'pending' ? (
        <Skeleton lines={2} label="Loading the tier for private notebooks" />
      ) : status === 'error' ? (
        <LoadFailed compact error={error} what="The tier for private notebooks" onRetry={onRetry} />
      ) : (
        <fieldset className="auto-review__tier" disabled={saving}>
          <Segmented<PrivatePick>
            label="The tier for every private notebook"
            size="sm"
            value={current}
            onChange={(next) => next !== current && onChange(next === 'same' ? null : next)}
            options={[
              { value: 'same', label: 'Same as everywhere' },
              { value: 'manual', label: 'Manual' },
              { value: 'balanced', label: 'Balanced' },
              { value: 'auto', label: 'Auto' },
            ]}
          />
          <p className="mute setting__desc">
            {value ? AUTONOMY_WORDS[value].line : 'Private notebooks follow the setting for everywhere.'}
          </p>
        </fieldset>
      )}
    </div>
  );
}

/** Settings › Privacy and permissions › Every private notebook. */
export function PrivateTier() {
  const settings = useAutonomySettings();
  const set = useSetTier();
  return (
    <PrivateTierView
      status={settings.isPending ? 'pending' : settings.isError || !settings.data ? 'error' : 'ready'}
      value={set.isPending ? (set.variables?.tier ?? null) : (settings.data?.private ?? null)}
      saving={set.isPending}
      error={settings.error}
      onChange={(tier) => set.mutate({ scope: 'private', tier })}
      onRetry={() => settings.refetch()}
    />
  );
}

/* ---- Auto review ------------------------------------------------------------------ */

const KEY = ['auto', 'review-config'] as const;

/** A chat model you can choose as a reviewer. */
export interface ReviewerModel {
  id: string;
  name: string;
  /** Runs on this computer (asked in private notebooks too). */
  local: boolean;
}

const BUILT_IN: Record<Exclude<ReviewerChoice['kind'], 'model'>, { name: string; where: string }> = {
  decisions: { name: 'Hosted decision model', where: 'Off this computer' },
  decisions_local: { name: 'Decision model on this computer', where: 'On this computer' },
  local_model: { name: 'A local chat model', where: 'On this computer' },
};

const reviewerName = (r: ReviewerChoice, models: readonly ReviewerModel[]) =>
  r.kind === 'model'
    ? (models.find((m) => m.id === r.model)?.name ?? r.model ?? 'A model')
    : BUILT_IN[r.kind].name;
const reviewerWhere = (r: ReviewerChoice, models: readonly ReviewerModel[]) =>
  r.kind === 'model'
    ? models.find((m) => m.id === r.model)?.local
      ? 'On this computer'
      : 'Off this computer'
    : BUILT_IN[r.kind].where;

const pct = (n: number) => Math.round(n * 100);

export interface AutoReviewViewProps {
  status: 'pending' | 'error' | 'ready';
  config?: AutoReviewConfig | undefined;
  models: readonly ReviewerModel[];
  error?: unknown;
  saving?: boolean;
  /** The last preview of the rule being written. */
  preview?: AutoRulePreview | null;
  /** The rule being written when the panel opens (the stories show one with its preview). */
  draft?: RuleDraft;
  onSave: (patch: Partial<Pick<AutoReviewConfig, 'chain' | 'thresholds' | 'caps'>>) => void;
  onPreview: (draft: RuleDraft) => void;
  onAddRule: (draft: RuleDraft, confirmBroad: boolean) => void;
  onToggleRule: (id: string, enabled: boolean) => void;
  onRemoveRule: (id: string) => void;
  onRetry: () => void;
}

export interface RuleDraft {
  effect: 'ask' | 'block';
  action: string;
  resource: string;
  note: string;
}

function ChainRows({
  config,
  models,
  saving,
  onSave,
}: Pick<AutoReviewViewProps, 'models' | 'saving' | 'onSave'> & { config: AutoReviewConfig }) {
  const [adding, setAdding] = useState('');
  const chain = config.chain;
  const move = (i: number, d: -1 | 1) => {
    const next = [...chain];
    const [x] = next.splice(i, 1);
    if (!x) return;
    next.splice(i + d, 0, x);
    onSave({ chain: next });
  };
  const unused = models.filter((m) => !chain.some((r) => r.kind === 'model' && r.model === m.id));
  return (
    <>
      <ol className="auto-review__chain">
        {chain.map((r, i) => {
          const name = reviewerName(r, models);
          return (
            <li
              key={`${r.kind}:${r.model ?? ''}`}
              className="auto-review__reviewer"
              data-off={!r.enabled || undefined}
            >
              <span className="auto-review__name">
                {name}
                <span className="mute auto-review__where">{reviewerWhere(r, models)}</span>
              </span>
              <span className="auto-review__controls">
                <Button
                  type="button"
                  size="sm"
                  aria-label={`Move ${name} up`}
                  disabled={saving || i === 0}
                  onClick={() => move(i, -1)}
                >
                  Up
                </Button>
                <Button
                  type="button"
                  size="sm"
                  aria-label={`Move ${name} down`}
                  disabled={saving || i === chain.length - 1}
                  onClick={() => move(i, 1)}
                >
                  Down
                </Button>
                {r.kind === 'model' ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={saving}
                    onClick={() => onSave({ chain: chain.filter((_, j) => j !== i) })}
                  >
                    Remove
                  </Button>
                ) : null}
                <Switch
                  label={`Ask ${name}`}
                  checked={r.enabled}
                  disabled={saving === true}
                  onChange={(on) =>
                    onSave({ chain: chain.map((x, j) => (j === i ? { ...x, enabled: on } : x)) })
                  }
                />
              </span>
            </li>
          );
        })}
        <li className="auto-review__reviewer" data-fixed>
          <span className="auto-review__name">
            The rules
            <span className="mute auto-review__where">Always last</span>
          </span>
        </li>
      </ol>
      {unused.length && chain.length < 8 ? (
        <div className="auto-review__add">
          <label className="mute" htmlFor="auto-review-add">
            Add a model as a reviewer
          </label>
          <Select
            id="auto-review-add"
            size="sm"
            value={adding}
            disabled={saving}
            onChange={(e) => setAdding(e.target.value)}
          >
            <option value="">Choose a model</option>
            {unused.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.local ? '' : ' (off this computer)'}
              </option>
            ))}
          </Select>
          <Button
            type="button"
            variant="quiet"
            size="sm"
            disabled={saving || !adding}
            onClick={() => {
              onSave({ chain: [...chain, { kind: 'model', model: adding, enabled: true }] });
              setAdding('');
            }}
          >
            Add reviewer
          </Button>
        </div>
      ) : null}
    </>
  );
}

function NumberField({
  id,
  label,
  help,
  value,
  min,
  max,
  unit,
  saving,
  onSave,
}: {
  id: string;
  label: string;
  help: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  saving?: boolean | undefined;
  onSave: (n: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const commit = () => {
    const n = Math.round(Number(draft));
    if (!Number.isFinite(n) || n < min || n > max) {
      setDraft(String(value));
      notify({ level: 'error', title: 'Out of range', body: `Use a number from ${min} to ${max}.` });
      return;
    }
    if (n !== value) onSave(n);
  };
  return (
    <div className="setting">
      <div className="setting__words">
        <div className="setting__label">
          <label htmlFor={id}>{label}</label>
          <Hint id={id} title={label} article="auto-mode">
            {help}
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
          min={min}
          max={max}
          value={draft}
          disabled={saving}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
        <span className="mute">{unit}</span>
      </div>
    </div>
  );
}

function RuleList({
  rules,
  saving,
  onToggleRule,
  onRemoveRule,
}: { rules: readonly AutoRule[] } & Pick<AutoReviewViewProps, 'saving' | 'onToggleRule' | 'onRemoveRule'>) {
  if (!rules.length)
    return <p className="mute setting__desc">No rules yet. NVX Ancile’s own floors always apply.</p>;
  return (
    <ul className="auto-review__rules">
      {rules.map((r) => (
        <li key={r.id} className="auto-review__rule" data-off={!r.enabled || undefined}>
          <span className="auto-review__name">
            {r.effect === 'block' ? 'Refuse' : 'Ask every time'}: <code>{r.action}</code> on{' '}
            <code>{r.resource}</code>
            {r.note ? <span className="mute auto-review__where">{r.note}</span> : null}
          </span>
          <span className="auto-review__controls">
            <Button type="button" size="sm" disabled={saving} onClick={() => onRemoveRule(r.id)}>
              Remove
            </Button>
            <Switch
              label={`Use the rule for ${r.resource}`}
              checked={r.enabled}
              disabled={saving === true}
              onChange={(on) => onToggleRule(r.id, on)}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

const EMPTY_RULE: RuleDraft = { effect: 'ask', action: 'shell.exec', resource: '', note: '' };

function RuleForm({
  preview,
  draft: initial,
  saving,
  onPreview,
  onAddRule,
}: Pick<AutoReviewViewProps, 'preview' | 'draft' | 'saving' | 'onPreview' | 'onAddRule'>) {
  const [draft, setDraft] = useState<RuleDraft>(initial ?? EMPTY_RULE);
  // The preview belongs to the rule as it was when it was asked for: any edit asks for a new one.
  const [seen, setSeen] = useState<string | null>(initial && preview ? JSON.stringify(initial) : null);
  const sig = JSON.stringify(draft);
  const previewed = preview && seen === sig ? preview : null;
  return (
    <form
      className="auto-review__form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!previewed) {
          setSeen(sig);
          onPreview(draft);
          return;
        }
        onAddRule(draft, previewed.blocks_everything);
        setDraft(EMPTY_RULE);
        setSeen(null);
      }}
    >
      <div className="auto-review__fields">
        <Select
          size="sm"
          aria-label="What the rule does"
          value={draft.effect}
          onChange={(e) => setDraft({ ...draft, effect: e.target.value as RuleDraft['effect'] })}
        >
          <option value="ask">Ask every time</option>
          <option value="block">Refuse</option>
        </Select>
        <Input
          size="sm"
          mono
          aria-label="Action, for example shell.exec or fs.*"
          placeholder="shell.exec"
          value={draft.action}
          onChange={(e) => setDraft({ ...draft, action: e.target.value })}
        />
        <Input
          size="sm"
          mono
          aria-label="Pattern, for example shell:git push* or fs:/workspace/finance/**"
          placeholder="shell:git push*"
          value={draft.resource}
          onChange={(e) => setDraft({ ...draft, resource: e.target.value })}
        />
        <Input
          size="sm"
          aria-label="A note for yourself (optional)"
          placeholder="Why (optional)"
          value={draft.note}
          onChange={(e) => setDraft({ ...draft, note: e.target.value })}
        />
      </div>
      {previewed ? (
        <p
          className="auto-review__preview"
          role="status"
          data-broad={previewed.blocks_everything || undefined}
        >
          {previewed.blocks_everything
            ? `This would stop nearly everything: ${previewed.matched} of the last ${previewed.total} decisions. Save it only if you mean that.`
            : `It would have changed ${previewed.changed} of the last ${previewed.total} decisions.`}
        </p>
      ) : null}
      <Button
        type="submit"
        size="sm"
        variant={previewed ? 'primary' : 'quiet'}
        disabled={saving || !draft.action.trim() || !draft.resource.trim()}
      >
        {previewed
          ? previewed.blocks_everything
            ? 'Save the rule anyway'
            : 'Save the rule'
          : 'Preview the rule'}
      </Button>
    </form>
  );
}

/** The panel's contents, from what was read (the stories draw this on its own). */
export function AutoReviewView(p: AutoReviewViewProps) {
  const { status, config, models, saving } = p;
  return (
    <div className="auto-review">
      <Block
        title="Auto review"
        lede="Who checks Auto’s steps before they run. A reviewer can only make a step ask, never get past a floor."
      >
        {status === 'pending' ? (
          <div className="setting" data-stack>
            <Skeleton lines={4} label="Loading Auto review" />
          </div>
        ) : status === 'error' || !config ? (
          <div className="setting" data-stack>
            <LoadFailed compact error={p.error} what="Auto review" onRetry={p.onRetry} />
          </div>
        ) : (
          <>
            <div className="setting" data-stack>
              <div className="setting__label">
                <span>Reviewers, in order</span>
                <Hint id="auto-review-chain" title="Reviewers, in order" article="auto-mode">
                  The first that can answer does. One that is down or has no key is skipped, then the rules
                  decide, and anything they do not know asks you. A private notebook only reaches reviewers on
                  this computer.
                </Hint>
              </div>
              <ChainRows config={config} models={models} saving={saving} onSave={p.onSave} />
            </div>
            <NumberField
              key={`fits-${config.thresholds.auto.min_fits}`}
              id="auto-review-fits"
              label="How sure a reviewer must be"
              help="A step runs by itself only when the reviewer is at least this sure it fits the task. It can be raised, never lowered below 90%."
              value={pct(config.thresholds.auto.min_fits)}
              min={90}
              max={100}
              unit="% sure"
              saving={saving}
              onSave={(n) =>
                p.onSave({ thresholds: { auto: { ...config.thresholds.auto, min_fits: n / 100 } } })
              }
            />
            <NumberField
              key={`inj-${config.thresholds.auto.max_injection}`}
              id="auto-review-injection"
              label="Most doubt about an injection"
              help="Above this chance that a step is someone else’s instructions, it asks you. It can be lowered, never raised above 10%."
              value={pct(config.thresholds.auto.max_injection)}
              min={0}
              max={10}
              unit="%"
              saving={saving}
              onSave={(n) =>
                p.onSave({ thresholds: { auto: { ...config.thresholds.auto, max_injection: n / 100 } } })
              }
            />
            <NumberField
              key={`cap-${config.caps.auto}`}
              id="auto-review-cap"
              label="Model decisions per run"
              help="Past this many in one run, NVX Ancile asks you instead of calling another model. Rules, commands that only read, the run’s own record and your saved permissions never count."
              value={config.caps.auto}
              min={0}
              max={1000}
              unit="in one run"
              saving={saving}
              onSave={(n) => p.onSave({ caps: { ...config.caps, auto: n } })}
            />
            <div className="setting" data-stack>
              <div className="setting__label">
                <span>Your rules</span>
                <Hint id="auto-review-rules" title="Your rules" article="auto-mode">
                  A rule makes matching calls ask every time or be refused, in every tier. It can never let a
                  call run. Before it is saved you see what it would have changed.
                </Hint>
              </div>
              <RuleList
                rules={config.rules}
                saving={saving}
                onToggleRule={p.onToggleRule}
                onRemoveRule={p.onRemoveRule}
              />
              <RuleForm
                preview={p.preview}
                {...(p.draft && { draft: p.draft })}
                saving={saving}
                onPreview={p.onPreview}
                onAddRule={p.onAddRule}
              />
            </div>
          </>
        )}
      </Block>
    </div>
  );
}

const saved = (c: AutoReviewConfig) => queryClient.setQueryData(KEY, c);
const failed = (title: string) => (error: unknown) =>
  notify({
    level: 'error',
    title,
    body: error instanceof Error && error.message ? error.message : 'Nothing was changed. Try again.',
  });

/** Settings › Privacy and permissions › Auto review. */
export function AutoReviewSettings() {
  const demo = useUi((s) => s.demo);
  const view = useQuery({
    queryKey: KEY,
    queryFn: () => api.get<AutoReviewConfig>('/auto/review-config'),
    enabled: !demo,
    staleTime: 30_000,
  });
  const models = useQuery({
    queryKey: ['models', 'reviewers'],
    queryFn: () =>
      api
        .get<{ items: { id: string; display_name: string; provider: string; via?: string }[] }>('/models')
        .then((r) =>
          r.items.map((m) => ({
            id: m.id,
            name: m.display_name,
            local: (m.provider === 'ollama' || m.provider === 'local') && m.via !== 'controller',
          })),
        ),
    enabled: !demo,
    staleTime: 60_000,
  });
  const [preview, setPreview] = useState<AutoRulePreview | null>(null);
  const save = useMutation({
    mutationFn: (patch: Partial<Pick<AutoReviewConfig, 'chain' | 'thresholds' | 'caps'>>) =>
      api.put<AutoReviewConfig>('/auto/review-config', patch),
    onSuccess: saved,
    onError: failed('Auto review did not change'),
  });
  const previewRule = useMutation({
    mutationFn: (d: RuleDraft) =>
      api.post<AutoRulePreview>('/auto/rules/preview', {
        rule: {
          effect: d.effect,
          action: d.action.trim(),
          resource: d.resource.trim(),
          note: d.note.trim() || null,
        },
      }),
    onSuccess: setPreview,
    onError: failed('The rule could not be previewed'),
  });
  const addRule = useMutation({
    mutationFn: (v: { d: RuleDraft; broad: boolean }) =>
      api.post<{ config: AutoReviewConfig }>('/auto/rules', {
        rule: {
          effect: v.d.effect,
          action: v.d.action.trim(),
          resource: v.d.resource.trim(),
          note: v.d.note.trim() || null,
        },
        ...(v.broad && { confirm_broad: true }),
      }),
    onSuccess: (r) => {
      saved(r.config);
      setPreview(null);
      notify({
        level: 'success',
        title: 'Rule saved',
        body: 'It applies from the next call, in every tier.',
      });
    },
    onError: failed('The rule was not saved'),
  });
  const patchRule = useMutation({
    mutationFn: (v: { id: string; enabled?: boolean; remove?: boolean }) =>
      v.remove
        ? api.del<AutoReviewConfig>(`/auto/rules/${encodeURIComponent(v.id)}`)
        : api.patch<AutoReviewConfig>(`/auto/rules/${encodeURIComponent(v.id)}`, { enabled: v.enabled }),
    onSuccess: saved,
    onError: failed('The rule did not change'),
  });
  return (
    <>
      <AutoReviewView
        status={view.isPending ? 'pending' : view.isError || !view.data ? 'error' : 'ready'}
        config={view.data}
        models={models.data ?? []}
        error={view.error}
        saving={save.isPending || addRule.isPending || patchRule.isPending}
        preview={preview}
        onSave={(patch) => save.mutate(patch)}
        onPreview={(d) => previewRule.mutate(d)}
        onAddRule={(d, broad) => addRule.mutate({ d, broad })}
        onToggleRule={(id, enabled) => patchRule.mutate({ id, enabled })}
        onRemoveRule={(id) => patchRule.mutate({ id, remove: true })}
        onRetry={() => view.refetch()}
      />
      {/* AZ1: what Auto decided for you; closed, and drawn only when it decided something. */}
      <AutoDecided />
    </>
  );
}
