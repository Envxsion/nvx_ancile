/**
 * ------------------------------------------------------------------
 *  Title    |  Flow nodes added by FW3
 *  Ref      |  DESIGN.md §16 · ROADMAP.md FW3 · spec FW34
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Run the fifteen node kinds FW3 adds: HTTP request,
 *           |  webhook in, code, JSON extract, classifier, for-each,
 *           |  memory write, image, Claude Code task, wait, variables,
 *           |  translate, redact PII, cost guard and notify.
 *  How      |  The executor hands each node a small environment (the
 *           |  text reaching it, its variables, a model call, a tool
 *           |  call, the body to repeat). A node that acts in the
 *           |  world calls a tool, so permissions/decide runs on the
 *           |  real arguments; the node never reaches out by itself.
 *           |  Every node that leaves the machine first asks whether
 *           |  this flow may (a private notebook's may not). A dry run
 *           |  (mock) never calls a tool and never leaves.
 *  Note     |  Memory write only proposes: the tool it calls passes the
 *           |  text to the memory module as tool output, which can only
 *           |  ever become a proposal you approve.
 *           |  TODO(phase-5): a durable Wait longer than five minutes.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type ExtractField,
  type FlowEdge,
  type FlowNode,
  type FlowStepRecord,
  NODE_GATE,
  type RedactKind,
} from '@nvx/contracts';
import { z } from 'zod';
import { redactText as maskSecrets } from '../obs/redact';
import type { ModelCallResult, Waitable } from './execute';

/** The nodes this file runs. */
export type NewNode = Extract<
  FlowNode,
  {
    kind:
      | 'http'
      | 'webhook'
      | 'code'
      | 'extract'
      | 'classifier'
      | 'foreach'
      | 'memory_write'
      | 'image'
      | 'claude_code'
      | 'wait'
      | 'variables'
      | 'translate'
      | 'redact'
      | 'cost_guard'
      | 'notify';
  }
>;

export const NEW_KINDS: ReadonlySet<string> = new Set([
  'http',
  'webhook',
  'code',
  'extract',
  'classifier',
  'foreach',
  'memory_write',
  'image',
  'claude_code',
  'wait',
  'variables',
  'translate',
  'redact',
  'cost_guard',
  'notify',
]);

export const isNewNode = (n: FlowNode): n is NewNode => NEW_KINDS.has(n.kind);

export type NewResult =
  | { kind: 'done'; output: string; fire: 'all' | string[]; status?: FlowStepRecord['status'] }
  | { kind: 'waiting' };

/** Progress of a For-each, kept in the run's checkpoint so a restart never repeats an item. */
export interface EachState {
  items: string[];
  outs: string[];
  left: number;
}

export interface NodeEnv {
  /** The text reaching the node. */
  upText: string;
  /** What the run was asked. */
  input: string;
  /** A dry run: no tool is called and nothing leaves. */
  mock: boolean;
  /** Whether this flow may send anything off the computer (a private notebook's may not). */
  mayLeave(): Promise<boolean>;
  render(template: string, extra?: Record<string, string>): string;
  setVar(name: string, value: string): void;
  /** One model call, costed. The system line and the text to work on. */
  complete(model: string, system: string, user: string): Promise<ModelCallResult>;
  /** A structured call: JSON back, checked against a schema, with one repair try when `repair`. */
  json<T>(model: string, prompt: string, schema: z.ZodType<T>, repair?: boolean): Promise<T>;
  tool(key: string, tool: string, args: unknown): Promise<Waitable<{ ok: boolean; output: string }>>;
  /** Run the node on this node's 'body' edge with a task (For-each). */
  body(edge: FlowEdge, task: string, key: string): Promise<{ output: string } | { waiting: true }>;
  bodyEdge(): FlowEdge | undefined;
  /** Edge labels leaving this node. */
  labels(): string[];
  decide(chose: string[], reason: string, confidence: number | null): Promise<void>;
  note(text: string): void;
  each: { get(): EachState | undefined; set(s: EachState): void };
  save(): Promise<void>;
  sleep(ms: number): Promise<void>;
  /** The cost of everything spent so far, and what is expected from here on. */
  spent(): number;
  remaining(): number;
  stop(code: string, message: string): void;
  isClaudeCode(model: string): boolean;
}

const label = (n: FlowNode) => n.label ?? n.id;

/** An error that says which node failed and what to do about it. */
export function nodeError(
  n: FlowNode,
  code: string,
  what: string,
  hint: string,
  opts: { status?: number; cls?: 'permanent' | 'transient' } = {},
): AncileError {
  return new AncileError({
    code,
    title: `${label(n)} ${what}`,
    hint,
    status: opts.status ?? 422,
    errorClass: opts.cls ?? 'permanent',
  });
}

/* ---- Redact ------------------------------------------------------------------------- */

const luhn = (digits: string): boolean => {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (alt) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    alt = !alt;
  }
  return sum % 10 === 0;
};

interface Pattern {
  label: string;
  re: RegExp;
  ok?: (m: string) => boolean;
}

const digitsOf = (s: string) => s.replace(/\D/g, '');

const PATTERNS: Record<RedactKind, Pattern[]> = {
  // GH1b: keys, tokens and passwords are the one detector's business (obs/redact.ts), applied below.
  secret: [],
  email: [{ label: 'EMAIL', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g }],
  url: [{ label: 'URL', re: /\bhttps?:\/\/[^\s<>"')\]]+/g }],
  iban: [{ label: 'IBAN', re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g }],
  card: [
    {
      label: 'CARD',
      re: /\b(?:\d[ -]?){13,19}\b/g,
      ok: (m) => {
        const d = digitsOf(m);
        return d.length >= 13 && d.length <= 19 && luhn(d);
      },
    },
  ],
  national_id: [
    { label: 'ID', re: /\b\d{3}-\d{2}-\d{4}\b/g },
    { label: 'ID', re: /\b[A-CEGHJ-PR-TW-Z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-D]\b/g },
  ],
  ip: [
    {
      label: 'IP',
      re: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g,
      ok: (m) => m.split('.').every((o) => Number(o) <= 255),
    },
  ],
  phone: [
    {
      label: 'PHONE',
      re: /(?<![\w.])\+?\(?\d[\d ()\-.]{6,}\d(?![\w])/g,
      ok: (m) => {
        const d = digitsOf(m).length;
        return d >= 9 && d <= 15 && !/^\d{4}-\d{2}-\d{2}$/.test(m.trim());
      },
    },
  ],
};

/** Applied in this order, so a masked email is never read again as something else. Secrets first: a password in a URL is a secret before it is a URL. */
const REDACT_ORDER: RedactKind[] = ['secret', 'email', 'url', 'iban', 'card', 'national_id', 'ip', 'phone'];

export function redactText(
  text: string,
  kinds: readonly RedactKind[],
  mask: 'label' | 'block',
): { text: string; counts: Partial<Record<RedactKind, number>> } {
  let out = text;
  const counts: Partial<Record<RedactKind, number>> = {};
  for (const kind of REDACT_ORDER) {
    if (!kinds.includes(kind)) continue;
    if (kind === 'secret') {
      const token = mask === 'label' ? '[SECRET]' : '████████';
      const masked = maskSecrets(out, token);
      const n = masked.split(token).length - out.split(token).length;
      if (n > 0) counts.secret = n;
      out = masked;
      continue;
    }
    for (const p of PATTERNS[kind]) {
      out = out.replace(p.re, (m) => {
        if (p.ok && !p.ok(m)) return m;
        counts[kind] = (counts[kind] ?? 0) + 1;
        return mask === 'label' ? `[${p.label}]` : '█'.repeat(Math.min(12, Math.max(4, m.length)));
      });
    }
  }
  return { text: out, counts };
}

/* ---- Extract ------------------------------------------------------------------------ */

export function extractSchema(fields: ExtractField[]) {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const f of fields) {
    const base: z.ZodTypeAny =
      f.type === 'number'
        ? z.coerce.number()
        : f.type === 'boolean'
          ? z.boolean()
          : f.type === 'list'
            ? z.array(z.union([z.string(), z.number()]).transform(String))
            : f.type === 'date'
              ? z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'a date as YYYY-MM-DD')
              : z.string();
    shape[f.name] = f.required ? base : base.nullish();
  }
  return z.object(shape);
}

/* ---- Time --------------------------------------------------------------------------- */

export function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason ?? new Error('aborted'));
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal.reason ?? new Error('aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/* ---- Sample output for a dry run ----------------------------------------------------- */

const SAMPLE: Partial<Record<NewNode['kind'], string>> = {
  http: '(Sample reply: the request was not sent in a dry run.)',
  code: '(Sample output: the code was not run in a dry run.)',
  image: '(Sample: no image was made in a dry run.)',
  memory_write: '',
  notify: '',
};

/* ---- The nodes ----------------------------------------------------------------------- */

/** Ask the tool, turning a refusal or a failure into an error that names the node. */
async function viaTool(
  n: NewNode,
  env: NodeEnv,
  tool: string,
  args: unknown,
  key: string,
): Promise<{ waiting: true } | { text: string }> {
  if (env.mock) return { text: SAMPLE[n.kind] ?? '' };
  const r = await env.tool(key, tool, args);
  if (r.status === 'waiting') return { waiting: true };
  if (r.value.ok) return { text: r.value.output };
  if (/^Declined/.test(r.value.output))
    throw nodeError(
      n,
      'flow.declined',
      'was declined',
      'You said no when it asked, so the flow stopped here. Run it again and say yes, or remove this step.',
    );
  throw nodeError(
    n,
    'flow.node_failed',
    `failed: ${r.value.output.slice(0, 200)}`,
    'Check what this step was given, then try again.',
    { status: 502 },
  );
}

async function guardLeaving(n: NewNode, env: NodeEnv): Promise<void> {
  if (!NODE_GATE[n.kind].leaves || env.mock) return;
  if (await env.mayLeave()) return;
  throw nodeError(
    n,
    'flow.private_outward',
    'would send something off this computer',
    'This notebook is private or keeps its data here, so the step did not run. Remove the step, or change the notebook in Settings, Private notebooks.',
    { status: 403 },
  );
}

const toolBody = (text: string): string => {
  try {
    const v = JSON.parse(text) as unknown;
    if (typeof v === 'string') return v;
    return JSON.stringify(v, null, 2);
  } catch {
    return text;
  }
};

export async function runNewNode(n: NewNode, env: NodeEnv): Promise<NewResult> {
  const passthrough = env.upText || env.input;
  await guardLeaving(n, env);

  switch (n.kind) {
    case 'webhook':
      return { kind: 'done', output: passthrough, fire: 'all' };

    case 'variables': {
      for (const v of n.params.values) env.setVar(v.name, env.render(v.value));
      return { kind: 'done', output: passthrough, fire: 'all' };
    }

    case 'wait': {
      if (!env.mock) await env.sleep(n.params.seconds * 1000);
      return { kind: 'done', output: passthrough, fire: 'all' };
    }

    case 'redact': {
      const r = redactText(passthrough, n.params.kinds, n.params.mask);
      const total = Object.values(r.counts).reduce((a, b) => a + (b ?? 0), 0);
      env.note(
        total
          ? `Hid ${total} item${total === 1 ? '' : 's'}: ${Object.entries(r.counts)
              .map(([k, c]) => `${c} ${k.replace('_', ' ')}`)
              .join(', ')}.`
          : 'Nothing to hide was found.',
      );
      return { kind: 'done', output: r.text, fire: 'all' };
    }

    case 'cost_guard': {
      const spent = env.spent();
      const next = env.remaining();
      const over = spent + next > n.params.limit_usd;
      if (!over) return { kind: 'done', output: passthrough, fire: ['ok'] };
      const why = `Spent $${spent.toFixed(4)} so far and the steps after this are expected to cost about $${next.toFixed(4)} more, past the $${n.params.limit_usd.toFixed(2)} limit.`;
      await env.decide(['over'], why, null);
      if (env.labels().includes('over')) return { kind: 'done', output: passthrough, fire: ['over'] };
      env.stop('flow.cost_guard', `${label(n)} stopped it before the limit. ${why}`);
      return { kind: 'done', output: passthrough, fire: [] };
    }

    case 'notify': {
      const title = env.render(n.params.title).slice(0, 120);
      const body = env.render(n.params.body).slice(0, 1000);
      const r = await viaTool(n, env, 'notify_send', { title, body, level: n.params.level }, `${n.id}:0`);
      if ('waiting' in r) return { kind: 'waiting' };
      return { kind: 'done', output: passthrough, fire: 'all' };
    }

    case 'memory_write': {
      const text = env.render(n.params.text).trim().slice(0, 2000);
      // A step upstream that found nothing worth keeping is not an error: there is just nothing to suggest.
      if (!text || /^none\.?$/i.test(text)) {
        env.note('Nothing to suggest.');
        return { kind: 'done', output: passthrough, fire: 'all' };
      }
      const r = await viaTool(
        n,
        env,
        'memory_propose',
        { text, scope: n.params.scope, ...(n.params.why && { why: env.render(n.params.why) }) },
        `${n.id}:0`,
      );
      if ('waiting' in r) return { kind: 'waiting' };
      env.note(
        env.mock ? 'A dry run proposes nothing.' : 'Proposed for memory. It is saved only if you approve it.',
      );
      return { kind: 'done', output: passthrough, fire: 'all' };
    }

    case 'http': {
      const url = env.render(n.params.url).trim();
      if (!url)
        throw nodeError(
          n,
          'flow.node_empty',
          'has no address',
          'Fill in the address to call, starting with https://.',
        );
      const headers = Object.fromEntries(
        Object.entries(n.params.headers).map(([k, v]) => [k, env.render(v)]),
      );
      const body = n.params.body ? env.render(n.params.body) : undefined;
      const r = await viaTool(
        n,
        env,
        'http_request',
        {
          method: n.params.method,
          url,
          headers,
          ...(body !== undefined && { body }),
          max_bytes: n.params.max_bytes,
        },
        `${n.id}:0`,
      );
      if ('waiting' in r) return { kind: 'waiting' };
      if (env.mock) return { kind: 'done', output: r.text, fire: 'all' };
      let reply: { status?: number; ok?: boolean; body?: string; truncated?: boolean } = {};
      try {
        reply = JSON.parse(r.text) as typeof reply;
      } catch {
        return { kind: 'done', output: r.text, fire: 'all' };
      }
      if (reply.ok === false)
        throw nodeError(
          n,
          'flow.http_status',
          `got HTTP ${reply.status ?? 'an error'}`,
          'Check the address and what you send, or that the service is up.',
          { status: 502 },
        );
      if (reply.truncated)
        env.note(`The reply was cut at ${n.params.max_bytes.toLocaleString('en-GB')} bytes.`);
      return { kind: 'done', output: reply.body ?? '', fire: 'all' };
    }

    case 'code': {
      if (!n.params.source.trim())
        throw nodeError(n, 'flow.node_empty', 'has no code', 'Write the Python it should run.');
      const code = `INPUT = ${JSON.stringify(env.upText || env.input)}\n${n.params.source}`;
      const r = await viaTool(n, env, 'python_run', { code }, `${n.id}:0`);
      if ('waiting' in r) return { kind: 'waiting' };
      if (env.mock) return { kind: 'done', output: r.text, fire: 'all' };
      let out = r.text;
      try {
        const v = JSON.parse(r.text) as { stdout?: string; stderr?: string; error?: string; ok?: boolean };
        if (v && typeof v === 'object') {
          if (v.error || v.ok === false)
            throw nodeError(
              n,
              'flow.code_failed',
              `stopped with an error: ${String(v.error ?? v.stderr ?? '').slice(0, 200)}`,
              'Fix the code and run it again. print() what should go on to the next step.',
              { status: 422 },
            );
          out = typeof v.stdout === 'string' ? v.stdout : r.text;
        }
      } catch (err) {
        if (err instanceof AncileError) throw err;
      }
      return { kind: 'done', output: out.trimEnd(), fire: 'all' };
    }

    case 'image': {
      const prompt = env.render(n.params.prompt).trim() || passthrough;
      const r = await viaTool(
        n,
        env,
        'image_generate',
        {
          prompt: prompt.slice(0, 4000),
          size: n.params.size,
          ...(n.params.provider && { provider: n.params.provider }),
        },
        `${n.id}:0`,
      );
      if ('waiting' in r) return { kind: 'waiting' };
      return { kind: 'done', output: env.mock ? passthrough : toolBody(r.text), fire: 'all' };
    }

    case 'claude_code': {
      if (!env.mock && !env.isClaudeCode(n.params.model))
        throw nodeError(
          n,
          'flow.claude_code_model',
          'needs a Claude Code model',
          'Pick a Claude Code model for this step. Other models run in a Model step.',
        );
      const task = env.render(n.params.task) || 'Do what the text asks.';
      const call = await env.complete(n.params.model, task, passthrough);
      return { kind: 'done', output: call.text, fire: 'all' };
    }

    case 'translate': {
      const parts = [
        `Translate the text into ${n.params.to}${n.params.from ? ` from ${n.params.from}` : ''}.`,
        n.params.keep_formatting ? 'Keep the formatting, lists and code exactly as they are.' : '',
        n.params.glossary.trim() ? `Use these terms as given:\n${n.params.glossary.trim()}` : '',
        'Reply with the translation only.',
      ].filter(Boolean);
      const call = await env.complete(n.params.model, parts.join('\n'), passthrough);
      return { kind: 'done', output: call.text.trim(), fire: 'all' };
    }

    case 'extract': {
      const schema = extractSchema(n.params.fields);
      const prompt = [
        n.params.instructions || 'Pull the fields below out of the text.',
        'Use null for a field the text does not give. Never invent a value.',
        '',
        'Fields:',
        ...n.params.fields.map(
          (f) => `- ${f.name} (${f.type}${f.required ? ', required' : ''}): ${f.description || f.name}`,
        ),
        '',
        'Text:',
        passthrough.slice(0, 40_000),
        '',
        `Return JSON matching ExtractResult: { ${n.params.fields.map((f) => `"${f.name}": ${f.type}`).join(', ')} }`,
      ].join('\n');
      let value: z.infer<typeof schema>;
      try {
        value = await env.json(n.params.model, prompt, schema, n.params.repair);
      } catch (err) {
        if (err instanceof AncileError) throw err;
        throw nodeError(
          n,
          'flow.extract_shape',
          'could not fill the fields',
          'The reply did not fit the fields. Make the fields simpler, or pick a stronger model.',
          { status: 502 },
        );
      }
      return { kind: 'done', output: JSON.stringify(value, null, 2), fire: 'all' };
    }

    case 'classifier': {
      const labels = n.params.labels.map((l) => l.label);
      const prompt = [
        n.params.instructions || 'Put the text in exactly one of the classes below.',
        '',
        'Classes:',
        ...n.params.labels.map((l) => `- ${l.label}: ${l.when || '(no description)'}`),
        '',
        'Text:',
        passthrough.slice(0, 20_000),
        '',
        'Return JSON matching ClassifierChoice: { "label": string, "confidence": number, "reason": string }',
      ].join('\n');
      const v = await env.json(
        n.params.model,
        prompt,
        z.object({
          label: z.string(),
          confidence: z.coerce.number().min(0).max(1).default(0.5),
          reason: z.string().default(''),
        }),
        true,
      );
      let chosen = labels.find((l) => l.toLowerCase() === v.label.trim().toLowerCase());
      let reason = v.reason || 'No reason given.';
      if (!chosen || v.confidence < n.params.min_confidence) {
        const fallback = n.params.default_label ?? labels[0];
        reason = chosen
          ? `Not sure enough (${Math.round(v.confidence * 100)}%), so ${fallback}. ${reason}`
          : `No clear class, so ${fallback}. ${reason}`;
        chosen = fallback;
      }
      await env.decide([chosen as string], reason, v.confidence);
      return { kind: 'done', output: chosen as string, fire: [chosen as string] };
    }

    case 'foreach': {
      const edge = env.bodyEdge();
      if (!edge)
        throw nodeError(
          n,
          'flow.foreach_body',
          'has nothing to repeat',
          "Connect the step to repeat with a connection labelled 'body'.",
        );
      let st = env.each.get();
      if (!st) {
        const all = splitItems(env.upText || env.input, n.params.split);
        const items = all.slice(0, n.params.max_items);
        st = { items, outs: [], left: all.length - items.length };
        env.each.set(st);
        if (st.left > 0)
          env.note(
            `Ran the first ${items.length} of ${all.length} items. The limit is ${n.params.max_items}.`,
          );
      }
      while (st.outs.length < st.items.length) {
        const i = st.outs.length;
        const res = await env.body(edge, st.items[i] as string, `${n.id}:${i}`);
        if ('waiting' in res) return { kind: 'waiting' };
        st.outs.push(res.output);
        await env.save();
      }
      const out = st.outs.join(n.params.join_with);
      return {
        kind: 'done',
        output:
          st.left > 0
            ? `${out}${n.params.join_with}_${st.left} more item${st.left === 1 ? '' : 's'} left out (limit ${n.params.max_items})._`
            : out,
        fire: 'all',
      };
    }
  }
}

export function splitItems(text: string, how: 'lines' | 'blank_lines' | 'json'): string[] {
  const t = text.trim();
  if (!t) return [];
  if (how === 'json') {
    try {
      const v = JSON.parse(t) as unknown;
      if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x)));
    } catch {
      // Not JSON: fall back to lines below.
    }
  }
  const parts = how === 'blank_lines' ? t.split(/\n\s*\n/) : t.split('\n');
  return parts.map((s) => s.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean);
}
