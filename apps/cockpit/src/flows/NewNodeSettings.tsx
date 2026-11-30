/**
 * ------------------------------------------------------------------
 *  Title    |  Settings for the nodes FW3 added
 *  Ref      |  DESIGN.md §16 · ROADMAP.md FW3 · spec FW34
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The side-panel form for HTTP request, webhook, code,
 *           |  extract, classifier, for-each, memory write, image,
 *           |  Claude Code task, wait, variables, translate, redact,
 *           |  cost guard and notify, and the time limit every node
 *           |  has. Each form tells you what is wrong as you type.
 *  How      |  `problemsOf` is a pure function over the node, so the
 *           |  inspector and the tests read the same rules. Core
 *           |  checks the same things again when the flow is saved
 *           |  (flows/validate.ts).
 *  Note     |  Quiet by default (QU1): the notes about what asks
 *           |  first sit behind a hint line, not on the canvas.
 * ------------------------------------------------------------------
 */

import { Button, Switch } from '@nvx/aperture';
import {
  type FlowNode,
  isClaudeCodeModel,
  NODE_GATE,
  NODE_TIMEOUTS,
  nodeTimeoutS,
  REDACT_KINDS,
  type RedactKind,
} from '@nvx/contracts';
import { Icon } from '../ui/Icon';
import { Area, Field, ModelPicker, Num, Select, Text } from './fields';
import { renameRoute, updateParams } from './graph';
import type { FlowModel } from './models';
import { useEditor } from './store';

export interface Problem {
  level: 'error' | 'warning';
  text: string;
}

const NAME = /^[a-zA-Z_][a-zA-Z0-9_]{0,39}$/;

/** What is wrong with a node's settings right now, in words. Empty: nothing. */
export function problemsOf(n: FlowNode): Problem[] {
  const out: Problem[] = [];
  const err = (text: string) => out.push({ level: 'error', text });
  const warn = (text: string) => out.push({ level: 'warning', text });
  switch (n.kind) {
    case 'http': {
      const url = n.params.url.trim();
      if (!url) err('Fill in the address to call.');
      else if (!/^(https?:\/\/|\{\{)/i.test(url)) err('The address should start with https:// or http://.');
      for (const k of Object.keys(n.params.headers))
        if (/^(authorization|x-api-key|api-key)$/i.test(k))
          warn(`The ${k} header is saved in the flow. Keep keys in Settings, not here.`);
      break;
    }
    case 'code':
      if (!n.params.source.trim()) err('Write the Python this step runs.');
      break;
    case 'extract': {
      const seen = new Set<string>();
      for (const f of n.params.fields) {
        if (!NAME.test(f.name))
          err(`"${f.name || 'A field'}" needs a name of letters, numbers and underscores.`);
        else if (seen.has(f.name)) err(`Two fields are called ${f.name}.`);
        seen.add(f.name);
      }
      if (!n.params.fields.length) err('Add at least one field.');
      break;
    }
    case 'classifier': {
      const labels = n.params.labels.map((l) => l.label.trim());
      if (labels.length < 2) err('Add at least two classes.');
      if (labels.some((l) => !l)) err('Every class needs a name.');
      if (new Set(labels).size !== labels.length) err('Two classes have the same name.');
      if (n.params.default_label && !labels.includes(n.params.default_label))
        err(`The fallback "${n.params.default_label}" is not one of the classes.`);
      break;
    }
    case 'claude_code':
      if (!isClaudeCodeModel(n.params.model)) warn('Pick a Claude Code model before you run this flow.');
      if (!n.params.task.trim()) warn('Say what the task is.');
      break;
    case 'memory_write':
      if (!n.params.text.trim()) warn('Say what to suggest for memory.');
      break;
    case 'notify':
      if (!n.params.title.trim()) err('Give the notification a title.');
      break;
    case 'translate':
      if (n.params.to.trim().length < 2) err('Say which language to translate into.');
      break;
    case 'variables': {
      const seen = new Set<string>();
      for (const v of n.params.values) {
        if (!NAME.test(v.name))
          err(`"${v.name || 'A variable'}" needs a name of letters, numbers and underscores.`);
        else if (seen.has(v.name)) err(`${v.name} is set twice.`);
        seen.add(v.name);
      }
      break;
    }
    case 'cost_guard':
      if (n.params.limit_usd === 0) warn('A limit of $0 stops the run before any step that costs anything.');
      break;
    default:
      break;
  }
  if (n.timeout_s && n.timeout_s > (NODE_TIMEOUTS[n.kind]?.cap ?? Number.POSITIVE_INFINITY))
    warn(
      `This step may run at most ${NODE_TIMEOUTS[n.kind]?.cap} seconds, so ${n.timeout_s} counts as that.`,
    );
  return out;
}

const REDACT_WORDS: Record<RedactKind, string> = {
  secret: 'Keys and passwords',
  email: 'Emails',
  phone: 'Phone numbers',
  card: 'Card numbers',
  iban: 'Bank account (IBAN)',
  ip: 'IP addresses',
  national_id: 'ID numbers',
  url: 'Web addresses',
};

const VARS = ['input', 'notebook', 'date'];

/** The kinds whose tool is GATED by default: the gate asks before it runs (config/tools.yaml can change that). */
const ASKS: ReadonlySet<string> = new Set(['http', 'notify', 'memory_write', 'image']);

/** The kinds this file draws the form for. */
export const NEW_KINDS: ReadonlySet<string> = new Set(Object.keys(NODE_GATE));

/** Apply a params patch to this node. */
function useSet(id: string) {
  const apply = useEditor((s) => s.apply);
  return (patch: Record<string, unknown>) => apply((g) => updateParams(g, id, patch));
}

export function Problems({ list }: { list: Problem[] }) {
  if (!list.length) return null;
  return (
    <ul className="fp-issues" aria-live="polite">
      {list.map((p) => (
        <li key={p.text} data-level={p.level}>
          <Icon name={p.level === 'error' ? 'alert' : 'warn'} size={12} />
          {p.text}
        </li>
      ))}
    </ul>
  );
}

/** The time limit every runnable node has. */
export function TimeLimit({ node }: { node: FlowNode }) {
  const apply = useEditor((s) => s.apply);
  const t = NODE_TIMEOUTS[node.kind];
  if (!t) return null;
  return (
    <Field
      label="Time limit"
      hint={`Stops this step after this long. Usually ${t.default} s; at most ${t.cap} s.`}
    >
      <Num
        label="Time limit"
        value={node.timeout_s}
        min={1}
        max={t.cap}
        suffix="seconds"
        placeholder={String(nodeTimeoutS(node.kind))}
        onChange={(v) =>
          apply((g) => ({
            ...g,
            nodes: g.nodes.map((x) => (x.id === node.id ? ({ ...x, timeout_s: v } as FlowNode) : x)),
          }))
        }
      />
    </Field>
  );
}

export function NewNodeSettings({ node, models }: { node: FlowNode; models: FlowModel[] }) {
  const set = useSet(node.id);
  const apply = useEditor((s) => s.apply);
  const gate = NODE_GATE[node.kind as keyof typeof NODE_GATE];
  const body = (() => {
    switch (node.kind) {
      case 'http':
        return (
          <>
            <Field label="Method">
              <Select
                label="Method"
                value={node.params.method}
                options={(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const).map((m) => ({
                  value: m,
                  label: m,
                }))}
                onChange={(v) => set({ method: v })}
              />
            </Field>
            <Field
              label="Address"
              wide
              hint="{{input}} and {{node_id}} are filled in. Public addresses only."
            >
              <Text
                label="Address"
                value={node.params.url}
                placeholder="https://api.example.com/items"
                mono
                onChange={(v) => set({ url: v })}
              />
            </Field>
            {node.params.method !== 'GET' && node.params.method !== 'HEAD' ? (
              <Field label="Body" wide>
                <Area
                  label="Body"
                  value={node.params.body}
                  rows={4}
                  vars={VARS}
                  mono
                  onChange={(v) => set({ body: v })}
                />
              </Field>
            ) : null}
            <Field label="Cut the reply at" hint="Anything longer is left off.">
              <Num
                label="Reply size"
                value={node.params.max_bytes}
                min={1000}
                max={2_000_000}
                step={1000}
                suffix="bytes"
                onChange={(v) => set({ max_bytes: v ?? 200_000 })}
              />
            </Field>
          </>
        );
      case 'webhook':
        return (
          <>
            <Field label="Expects">
              <Select
                label="Expects"
                value={node.params.expects}
                options={[
                  { value: 'json', label: 'JSON' },
                  { value: 'text', label: 'Plain text' },
                ]}
                onChange={(v) => set({ expects: v })}
              />
            </Field>
            <Field label="Note" wide hint="Shown on the node, never sent anywhere.">
              <Text label="Note" value={node.params.note} onChange={(v) => set({ note: v })} />
            </Field>
          </>
        );
      case 'code':
        return (
          <Field label="Python" wide hint="The text arriving is the string INPUT. print() what should go on.">
            <Area
              label="Python"
              value={node.params.source}
              rows={9}
              mono
              onChange={(v) => set({ source: v })}
            />
          </Field>
        );
      case 'extract':
        return (
          <>
            <Field label="Model" wide>
              <ModelPicker
                label="Model"
                value={node.params.model}
                models={models}
                onChange={(id) => id && set({ model: id })}
              />
            </Field>
            <Field
              label="Fields"
              wide
              hint="What to pull out. Missing facts come back as null, never invented."
            >
              <div className="fp-rows">
                {node.params.fields.map((f, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: rows are edited in place, and a key from the name would remount the input on every keystroke
                  <div key={`${f.name}-${i}`} className="fp-row">
                    <Text
                      label={`Field ${i + 1} name`}
                      value={f.name}
                      mono
                      onChange={(v) =>
                        set({ fields: node.params.fields.map((x, j) => (j === i ? { ...x, name: v } : x)) })
                      }
                    />
                    <Select
                      label={`Field ${i + 1} type`}
                      value={f.type}
                      options={(['string', 'number', 'boolean', 'list', 'date'] as const).map((t) => ({
                        value: t,
                        label: t,
                      }))}
                      onChange={(v) =>
                        set({ fields: node.params.fields.map((x, j) => (j === i ? { ...x, type: v } : x)) })
                      }
                    />
                    <Button
                      type="button"
                      icon
                      aria-label={`Remove field ${f.name || i + 1}`}
                      disabled={node.params.fields.length === 1}
                      onClick={() => set({ fields: node.params.fields.filter((_, j) => j !== i) })}
                    >
                      <Icon name="close" size={12} />
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  disabled={node.params.fields.length >= 30}
                  onClick={() =>
                    set({
                      fields: [
                        ...node.params.fields,
                        {
                          name: `field_${node.params.fields.length + 1}`,
                          type: 'string',
                          description: '',
                          required: true,
                        },
                      ],
                    })
                  }
                >
                  <Icon name="plus" size={12} /> Add a field
                </Button>
              </div>
            </Field>
            <Field label="Instructions" wide>
              <Area
                label="Instructions"
                value={node.params.instructions}
                rows={2}
                onChange={(v) => set({ instructions: v })}
              />
            </Field>
            <Field label="Try once more if it does not fit">
              <Switch label="Repair" checked={node.params.repair} onChange={(v) => set({ repair: v })} />
            </Field>
          </>
        );
      case 'classifier':
        return (
          <>
            <Field label="Model" wide hint="A small fast model is usually enough.">
              <ModelPicker
                label="Model"
                value={node.params.model}
                models={models}
                onChange={(id) => id && set({ model: id })}
              />
            </Field>
            <Field label="Classes" wide hint="Each class is a route you can connect.">
              <div className="fp-rows">
                {node.params.labels.map((l, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: rows are edited in place, and a key from the name would remount the input on every keystroke
                  <div key={`${l.label}-${i}`} className="fp-row">
                    <Text
                      label={`Class ${i + 1} name`}
                      value={l.label}
                      onChange={(v) =>
                        // The connections leaving this class follow its new name.
                        apply((g) =>
                          renameRoute(
                            updateParams(g, node.id, {
                              labels: node.params.labels.map((x, j) => (j === i ? { ...x, label: v } : x)),
                              ...(node.params.default_label === l.label && { default_label: v }),
                            }),
                            node.id,
                            l.label,
                            v,
                          ),
                        )
                      }
                    />
                    <Text
                      label={`Class ${i + 1} description`}
                      value={l.when}
                      placeholder="When it belongs here"
                      onChange={(v) =>
                        set({ labels: node.params.labels.map((x, j) => (j === i ? { ...x, when: v } : x)) })
                      }
                    />
                    <Button
                      type="button"
                      icon
                      aria-label={`Remove class ${l.label || i + 1}`}
                      disabled={node.params.labels.length <= 2}
                      onClick={() => set({ labels: node.params.labels.filter((_, j) => j !== i) })}
                    >
                      <Icon name="close" size={12} />
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  disabled={node.params.labels.length >= 20}
                  onClick={() =>
                    set({
                      labels: [
                        ...node.params.labels,
                        { label: `class ${node.params.labels.length + 1}`, when: '' },
                      ],
                    })
                  }
                >
                  <Icon name="plus" size={12} /> Add a class
                </Button>
              </div>
            </Field>
            <Field label="If unsure, use">
              <Select
                label="Fallback class"
                value={node.params.default_label ?? ''}
                options={[
                  { value: '', label: 'The first class' },
                  ...node.params.labels.map((l) => ({ value: l.label, label: l.label })),
                ]}
                onChange={(v) => set({ default_label: v || undefined })}
              />
            </Field>
            <Field label="Unsure below">
              <Num
                label="Confidence"
                value={Math.round(node.params.min_confidence * 100)}
                min={0}
                max={100}
                suffix="%"
                onChange={(v) => set({ min_confidence: (v ?? 50) / 100 })}
              />
            </Field>
          </>
        );
      case 'foreach':
        return (
          <>
            <Field label="Items are">
              <Select
                label="Items are"
                value={node.params.split}
                options={[
                  { value: 'lines', label: 'Lines' },
                  { value: 'blank_lines', label: 'Paragraphs' },
                  { value: 'json', label: 'A JSON list' },
                ]}
                onChange={(v) => set({ split: v })}
              />
            </Field>
            <Field label="At most" hint="The rest are left out, and the step says how many.">
              <Num
                label="Item cap"
                value={node.params.max_items}
                min={1}
                max={100}
                suffix="items"
                onChange={(v) => set({ max_items: v ?? 10 })}
              />
            </Field>
            <Field label="Join results with" wide>
              <Text
                label="Join with"
                value={node.params.join_with}
                mono
                onChange={(v) => set({ join_with: v })}
              />
            </Field>
          </>
        );
      case 'memory_write':
        return (
          <>
            <Field
              label="Suggest"
              wide
              hint="Only ever a suggestion. You approve it in Memory before anything is saved."
            >
              <Area
                label="Suggestion"
                value={node.params.text}
                rows={3}
                vars={VARS}
                onChange={(v) => set({ text: v })}
              />
            </Field>
            <Field label="Where">
              <Select
                label="Where"
                value={node.params.scope}
                options={[
                  { value: 'notebook', label: 'This notebook' },
                  { value: 'user', label: 'About me' },
                  { value: 'everywhere', label: 'Everywhere' },
                ]}
                onChange={(v) => set({ scope: v })}
              />
            </Field>
          </>
        );
      case 'image':
        return (
          <>
            <Field label="Prompt" wide>
              <Area
                label="Prompt"
                value={node.params.prompt}
                rows={3}
                vars={VARS}
                onChange={(v) => set({ prompt: v })}
              />
            </Field>
            <Field label="Size">
              <Select
                label="Size"
                value={node.params.size}
                options={(['1024x1024', '1024x1536', '1536x1024', '512x512'] as const).map((s) => ({
                  value: s,
                  label: s,
                }))}
                onChange={(v) => set({ size: v })}
              />
            </Field>
          </>
        );
      case 'claude_code':
        return (
          <>
            <Field label="Claude Code model" wide hint="Your Claude plan covers it.">
              <ModelPicker
                label="Claude Code model"
                value={node.params.model}
                models={models}
                onChange={(id) => id && set({ model: id })}
              />
            </Field>
            <Field label="Task" wide>
              <Area
                label="Task"
                value={node.params.task}
                rows={4}
                vars={VARS}
                onChange={(v) => set({ task: v })}
              />
            </Field>
          </>
        );
      case 'wait':
        return (
          <Field label="Wait" hint="Up to five minutes.">
            <Num
              label="Seconds"
              value={node.params.seconds}
              min={1}
              max={300}
              suffix="seconds"
              onChange={(v) => set({ seconds: v ?? 5 })}
            />
          </Field>
        );
      case 'variables':
        return (
          <Field label="Names" wide hint="Later steps read them as {{name}}.">
            <div className="fp-rows">
              {node.params.values.map((v, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows are edited in place, and a key from the name would remount the input on every keystroke
                <div key={`${v.name}-${i}`} className="fp-row">
                  <Text
                    label={`Variable ${i + 1} name`}
                    value={v.name}
                    mono
                    onChange={(x) =>
                      set({ values: node.params.values.map((y, j) => (j === i ? { ...y, name: x } : y)) })
                    }
                  />
                  <Text
                    label={`Variable ${i + 1} value`}
                    value={v.value}
                    onChange={(x) =>
                      set({ values: node.params.values.map((y, j) => (j === i ? { ...y, value: x } : y)) })
                    }
                  />
                  <Button
                    type="button"
                    icon
                    aria-label={`Remove ${v.name || `variable ${i + 1}`}`}
                    disabled={node.params.values.length === 1}
                    onClick={() => set({ values: node.params.values.filter((_, j) => j !== i) })}
                  >
                    <Icon name="close" size={12} />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                disabled={node.params.values.length >= 30}
                onClick={() =>
                  set({
                    values: [
                      ...node.params.values,
                      { name: `name_${node.params.values.length + 1}`, value: '' },
                    ],
                  })
                }
              >
                <Icon name="plus" size={12} /> Add a variable
              </Button>
            </div>
          </Field>
        );
      case 'translate':
        return (
          <>
            <Field label="Model" wide>
              <ModelPicker
                label="Model"
                value={node.params.model}
                models={models}
                onChange={(id) => id && set({ model: id })}
              />
            </Field>
            <Field label="Translate into">
              <Text label="Into" value={node.params.to} onChange={(v) => set({ to: v })} />
            </Field>
            <Field label="From" hint="Leave empty to detect it.">
              <Text
                label="From"
                value={node.params.from ?? ''}
                onChange={(v) => set({ from: v || undefined })}
              />
            </Field>
            <Field label="Keep formatting">
              <Switch
                label="Keep formatting"
                checked={node.params.keep_formatting}
                onChange={(v) => set({ keep_formatting: v })}
              />
            </Field>
            <Field label="Terms to keep" wide hint="One per line, such as Ancile = Ancile.">
              <Area
                label="Terms"
                value={node.params.glossary}
                rows={2}
                onChange={(v) => set({ glossary: v })}
              />
            </Field>
          </>
        );
      case 'redact':
        return (
          <>
            <Field label="Hide" wide hint="Done on this computer before any model reads the text.">
              <div className="fp-tools">
                {REDACT_KINDS.map((k) => (
                  <label key={k} className="fp-tool">
                    <input
                      type="checkbox"
                      checked={node.params.kinds.includes(k)}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...node.params.kinds, k]
                          : node.params.kinds.filter((x) => x !== k);
                        if (next.length) set({ kinds: next });
                      }}
                    />
                    <span>{REDACT_WORDS[k]}</span>
                  </label>
                ))}
              </div>
            </Field>
            <Field label="Replace with">
              <Select
                label="Replace with"
                value={node.params.mask}
                options={[
                  { value: 'label', label: 'A label, such as [EMAIL]' },
                  { value: 'block', label: 'A row of blocks' },
                ]}
                onChange={(v) => set({ mask: v })}
              />
            </Field>
          </>
        );
      case 'cost_guard':
        return (
          <Field
            label="Stop before"
            hint="Checks what has been spent plus what the next steps are expected to cost. Connect the over route to a cheaper path, or the run stops."
          >
            <Num
              label="Limit"
              value={node.params.limit_usd}
              min={0}
              max={1000}
              step={0.05}
              suffix="dollars"
              onChange={(v) => set({ limit_usd: v ?? 0.5 })}
            />
          </Field>
        );
      case 'notify':
        return (
          <>
            <Field label="Title" wide>
              <Text label="Title" value={node.params.title} onChange={(v) => set({ title: v })} />
            </Field>
            <Field label="Message" wide>
              <Area
                label="Message"
                value={node.params.body}
                rows={3}
                vars={VARS}
                onChange={(v) => set({ body: v })}
              />
            </Field>
            <Field label="Look">
              <Select
                label="Look"
                value={node.params.level}
                options={[
                  { value: 'info', label: 'Plain' },
                  { value: 'success', label: 'Good news' },
                  { value: 'warn', label: 'Warning' },
                  { value: 'error', label: 'Problem' },
                ]}
                onChange={(v) => set({ level: v })}
              />
            </Field>
          </>
        );
      default:
        return null;
    }
  })();
  return (
    <>
      <Problems list={problemsOf(node)} />
      {body}
      {gate?.how === 'tool' && ASKS.has(node.kind) ? (
        <p className="fp-field__hint">
          {gate.leaves
            ? 'Asks you first, and does not run in a private notebook.'
            : 'Asks you first, like any tool.'}
        </p>
      ) : null}
    </>
  );
}
