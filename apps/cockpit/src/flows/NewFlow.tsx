/**
 * ------------------------------------------------------------------
 *  Title    |  New flow: the template gallery
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Start a flow from a shape that already works, with a
 *           |  preview of each, or from a blank canvas with just the
 *           |  message and the answer.
 *  How      |  Core's templates when it serves them, else the same
 *           |  shapes built in. Creating asks Core; if Core cannot
 *           |  store flows yet, it says so and nothing is pretended.
 *  Note     |  Each shape says whether your models can run it now, and
 *           |  which need a key first, so a first flow does not answer
 *           |  "No model could answer" before anyone has learned why.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, Dialog, Input } from '@nvx/aperture';
import {
  type Flow,
  type FlowScope,
  type FlowTemplate,
  TEMPLATE_CATEGORIES,
  type TemplateCategory,
  type TemplateSample,
} from '@nvx/contracts';
import { useMemo, useState } from 'react';
import { useLayer } from '../keys/dispatch';
import { notify } from '../state/notify';
import { Icon } from '../ui/Icon';
import { createFlow, needsCore, runTemplateSample } from './api';
import { emptyGraph } from './graph';
import { modelOf, newNode } from './kinds';
import { type FlowModel, useFlowModels } from './models';
import { FlowPreview } from './Preview';
import { useStarterTemplates } from './templates';

/** The models a shape needs that cannot answer yet, by name. */
function unready(t: FlowTemplate, byId: Map<string, FlowModel>): string[] {
  if (!byId.size) return [];
  const out = new Set<string>();
  for (const n of t.graph.nodes) {
    const id = modelOf(n);
    if (!id) continue;
    const m = byId.get(id);
    if (!m) out.add(id.split('/').pop() ?? id);
    else if (
      m.status === 'needs_key' ||
      m.status === 'disabled' ||
      m.status === 'not_pulled' ||
      m.status === 'signed_out'
    )
      out.add(m.name);
  }
  return [...out];
}

export const CATEGORY_WORDS: Record<TemplateCategory, string> = {
  research: 'Research',
  writing: 'Writing',
  code: 'Code',
  data: 'Data',
  support: 'Support',
  quality: 'Quality',
  models: 'Models',
  automation: 'Automation',
};

/** The sample run of the chosen template: free, on the offline test model, nothing saved. */
type SampleState =
  | { id: string; state: 'running' }
  | { id: string; state: 'done'; sample: TemplateSample }
  | { id: string; state: 'failed' };

const BLANK: FlowTemplate = {
  id: 'blank',
  name: 'Blank',
  description: 'Just your message and the answer. Build the rest.',
  graph: {
    ...emptyGraph(),
    nodes: [newNode('input', 'input', { x: 0, y: 0 }), newNode('output', 'output', { x: 660, y: 0 })],
  },
};

export function NewFlowDialog({
  open,
  onOpenChange,
  scope,
  scopeRef,
  defaultName,
  activate,
  initialTemplate,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  scope: FlowScope;
  scopeRef: string | null;
  defaultName: string;
  activate: boolean;
  /** A starting shape to select first (its id). */
  initialTemplate?: string;
  onCreated: (f: Flow) => void;
}) {
  useLayer(open);
  const starter = useStarterTemplates();
  const fromCore = starter.fromCore;
  const templates = useMemo(() => [BLANK, ...starter.templates], [starter.templates]);
  const [pick, setPick] = useState(initialTemplate ?? 'tpl_router');
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);
  const chosen = templates.find((t) => t.id === pick) ?? (templates[0] as FlowTemplate);
  const { byId } = useFlowModels();
  const missing = unready(chosen, byId);
  const [cat, setCat] = useState<TemplateCategory | 'all'>('all');
  const [query, setQuery] = useState('');
  const [sample, setSample] = useState<SampleState | null>(null);
  const cats = useMemo(
    () => TEMPLATE_CATEGORIES.filter((c) => templates.some((t) => t.category === c)),
    [templates],
  );
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return templates.filter(
      (t) =>
        t.id === 'blank' ||
        ((cat === 'all' || t.category === cat) &&
          (!q || `${t.name} ${t.description} ${(t.needs ?? []).join(' ')}`.toLowerCase().includes(q))),
    );
  }, [templates, cat, query]);
  const canSample = fromCore && chosen.id !== 'blank' && !!chosen.sample;
  const trySample = async () => {
    setSample({ id: chosen.id, state: 'running' });
    try {
      setSample({ id: chosen.id, state: 'done', sample: await runTemplateSample(chosen.id) });
    } catch {
      setSample({ id: chosen.id, state: 'failed' });
    }
  };
  const mine = sample?.id === chosen.id ? sample : null;

  const create = async () => {
    setBusy(true);
    try {
      const f = await createFlow({
        name: name.trim() || chosen.name,
        description: chosen.id === 'blank' ? '' : chosen.description,
        scope,
        scope_ref: scopeRef,
        activate,
        // Core knows its own template ids; built-in shapes travel as a graph.
        ...(fromCore && chosen.id !== 'blank' ? { from: chosen.id } : { graph: chosen.graph }),
      });
      onOpenChange(false);
      onCreated(f);
    } catch (err) {
      notify({
        level: needsCore(err) ? 'info' : 'error',
        title: needsCore(err) ? 'Saving flows needs a newer Core' : 'The flow was not created',
        body: needsCore(err)
          ? 'This Core cannot store flows yet. Update it, then try again.'
          : (err as Error).message,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content className="dialog--wide fnew" aria-describedby={undefined}>
          <Dialog.Title>
            <Icon name="branch" size={18} /> Start a flow
          </Dialog.Title>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            {cats.length > 1 ? (
              <div className="fnew__filters">
                <div className="fnew__cats" role="group" aria-label="Kind of flow">
                  {(['all', ...cats] as const).map((c) => (
                    <button
                      key={c}
                      type="button"
                      className="fnew__cat"
                      aria-pressed={cat === c}
                      onClick={() => setCat(c)}
                    >
                      {c === 'all' ? 'All' : CATEGORY_WORDS[c]}
                    </button>
                  ))}
                </div>
                <Input
                  className="fnew__search"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search flows"
                  aria-label="Search flows"
                />
              </div>
            ) : null}
            <div className="fnew__grid" role="radiogroup" aria-label="Start from">
              {shown.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={t.id === pick}
                  className="fnew__card"
                  onClick={() => setPick(t.id)}
                  onDoubleClick={() => {
                    setPick(t.id);
                    void create();
                  }}
                >
                  <FlowPreview graph={t.graph} height={92} />
                  <span className="fnew__name">{t.name}</span>
                  <span className="fnew__desc">{t.description}</span>
                  {unready(t, byId).length ? (
                    <span className="fnew__ready" data-ready="no">
                      Needs a model set up
                    </span>
                  ) : null}
                </button>
              ))}
              {shown.length === 1 ? (
                <p className="fnew__none">No flow matches that. Clear the search to see them all.</p>
              ) : null}
            </div>
            {chosen.id !== 'blank' && (chosen.needs?.length || chosen.substitutes || canSample) ? (
              <section className="fnew__detail" aria-label={`About ${chosen.name}`}>
                {chosen.needs?.length ? (
                  <p>
                    <b>Needs:</b> {chosen.needs.join('; ')}.
                  </p>
                ) : null}
                {chosen.substitutes ? <p>{chosen.substitutes}</p> : null}
                {canSample ? (
                  <div className="fnew__sample">
                    <Button
                      type="button"
                      onClick={() => void trySample()}
                      disabled={mine?.state === 'running'}
                      data-busy={mine?.state === 'running' || undefined}
                    >
                      <Icon name="play" size={12} /> Try the sample
                    </Button>
                    <span className="mute">
                      Sends “{chosen.sample?.split('\n')[0]?.slice(0, 80)}” to the offline test model. Free,
                      and nothing is saved.
                    </span>
                    {mine?.state === 'done' ? (
                      <div className="fnew__result" role="status">
                        <pre>{mine.sample.answer.slice(0, 600)}</pre>
                        <span className="mute">
                          {mine.sample.steps.length} steps ran
                          {mine.sample.error
                            ? `. It stopped: ${mine.sample.error.title}. ${mine.sample.error.hint}`
                            : '.'}
                        </span>
                      </div>
                    ) : null}
                    {mine?.state === 'failed' ? (
                      <p role="alert">The sample did not run. Check that Core is running, then try again.</p>
                    ) : null}
                  </div>
                ) : null}
              </section>
            ) : null}
            {missing.length ? (
              <p className="fnew__note" role="status">
                {missing.join(', ')} {missing.length === 1 ? 'is' : 'are'} not set up yet, so this flow cannot
                answer until you add {missing.length === 1 ? 'its key' : 'their keys'} in Settings → Models,
                or pick other models on the canvas. You can still draw it and try it with mock models.
              </p>
            ) : null}
            <label className="fnew__field">
              <span className="fp-field__label">Name</span>
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </label>
            <div className="ap-dialog__actions">
              <Dialog.Close className={buttonClass({})} type="button">
                Cancel
              </Dialog.Close>
              <Button type="submit" variant="primary" data-busy={busy || undefined} disabled={busy}>
                Create from {chosen.name.toLowerCase()}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
