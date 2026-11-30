/**
 * ------------------------------------------------------------------
 *  Title    |  Flow validation and estimates
 *  Ref      |  DESIGN.md §16.4, §16.6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Say what is wrong with a flow while it is being drawn,
 *           |  in words, pointing at the node or edge, and what each
 *           |  route through it is likely to cost and take.
 *  How      |  Errors stop a flow from being activated or run; warnings
 *           |  never do. Estimates assume about 2,000 tokens in and 600
 *           |  out per model call (a manager counts two rounds), priced
 *           |  from the registry, at roughly 60 tokens a second.
 * ------------------------------------------------------------------
 */

import {
  type FlowGraph,
  type FlowIssue,
  type FlowNode,
  isClaudeCodeModel,
  type ModelConfig,
  type ModelInfo,
  NODE_TIMEOUTS,
  type NodeEstimate,
} from '@nvx/contracts';
import { estimateNode } from './estimate';
import { buildGraph, canReach, findCycle, flowEdges, modelsOf, paths, reachable } from './graph';

export interface ValidateDeps {
  model(id: string): ModelConfig | undefined;
  status(m: ModelConfig): ModelInfo['status'];
  tool(name: string): boolean;
  flowExists(id: string): boolean;
  /** The flow being validated (a subflow may not call itself). */
  selfId?: string | null;
  /** The version being checked is (or would be) the published one. */
  published?: boolean;
  /** Route labels a router/rule chose in the last 30 days, by node (absent: no history yet). */
  routeUsage?: Map<string, Set<string>>;
}

/** Strings that look like credentials: API keys, tokens. */
const SECRET =
  /\b(sk-[A-Za-z0-9_-]{16,}|sk-ant-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|xox[abpr]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|rpa_[A-Za-z0-9]{20,})\b/;

function promptsOf(n: FlowNode): string[] {
  switch (n.kind) {
    case 'model':
      return [n.params.role];
    case 'manager':
      return [n.params.role, n.params.instructions];
    case 'router':
      return [n.params.instructions, ...n.params.routes.map((r) => r.when)];
    case 'template':
      return [n.params.template];
    case 'join':
      return [n.params.judge_instructions];
    case 'loop':
      return [n.params.until];
    case 'tool':
      return [n.params.args];
    case 'output':
      return [n.params.template];
    case 'http':
      return [n.params.url, n.params.body, ...Object.values(n.params.headers)];
    case 'code':
      return [n.params.source];
    case 'extract':
    case 'classifier':
      return [n.params.instructions];
    case 'translate':
      return [n.params.glossary];
    case 'notify':
      return [n.params.title, n.params.body];
    case 'image':
      return [n.params.prompt];
    case 'claude_code':
      return [n.params.task];
    case 'variables':
      return n.params.values.map((v) => v.value);
    case 'memory_write':
      return [n.params.text, n.params.why];
    default:
      return [];
  }
}

const IN_TOKENS = 2_000;
const OUT_TOKENS = 600;
const TOKENS_PER_S = 60;

/** A node only a For-each or Loop calls: its cost is counted by the node that repeats it. */
function isOwnedBody(g: ReturnType<typeof buildGraph>, id: string): boolean {
  return (g.in.get(id) ?? []).some((e) => {
    const from = g.nodes.get(e.from);
    return g.workerEdges.has(e.id) && (from?.kind === 'loop' || from?.kind === 'foreach');
  });
}

function callCost(m: ModelConfig | undefined): { cost: number; ms: number } {
  if (!m) return { cost: 0, ms: 0 };
  const cost = (IN_TOKENS * m.price.input_per_mtok + OUT_TOKENS * m.price.output_per_mtok) / 1_000_000;
  return { cost, ms: 700 + (OUT_TOKENS / TOKENS_PER_S) * 1000 };
}

type Report = (code: string, message: string, at?: { node_id?: string; edge_id?: string }) => unknown;

/** Checks for the kinds FW3 added, in the words the inspector shows as you type. */
function validateNew(n: FlowNode, g: ReturnType<typeof buildGraph>, err: Report, warn: Report): void {
  const at = { node_id: n.id };
  switch (n.kind) {
    case 'http': {
      const url = n.params.url.trim();
      if (!url) err('flow.http_url', 'Fill in the address to call.', at);
      else if (!/^(https?:\/\/|\{\{)/i.test(url))
        err('flow.http_url', 'The address should start with https:// or http://.', at);
      for (const k of Object.keys(n.params.headers))
        if (/^(authorization|x-api-key|api-key)$/i.test(k))
          warn(
            'flow.http_credentials',
            `The ${k} header is saved in the flow. Put the key in Settings and call a service that does not need it here.`,
            at,
          );
      break;
    }
    case 'code':
      if (!n.params.source.trim()) err('flow.code_empty', 'Write the Python this step runs.', at);
      break;
    case 'extract': {
      const seen = new Set<string>();
      for (const f of n.params.fields) {
        if (seen.has(f.name)) err('flow.extract_duplicate', `Two fields are called ${f.name}.`, at);
        seen.add(f.name);
      }
      break;
    }
    case 'foreach':
      if (!(g.out.get(n.id) ?? []).some((e) => e.label === 'body'))
        err('flow.foreach_body', "Connect what this For-each repeats with a connection labelled 'body'.", at);
      break;
    case 'claude_code':
      if (!isClaudeCodeModel(n.params.model))
        warn(
          'flow.claude_code_model',
          'This step runs on a Claude Code model, and this is not one. Pick one in the step before you run the flow.',
          at,
        );
      break;
    case 'memory_write':
      if (!n.params.text.trim()) err('flow.memory_empty', 'Say what to suggest for memory.', at);
      break;
    case 'notify':
      if (!n.params.title.trim()) err('flow.notify_title', 'Give the notification a title.', at);
      break;
    // NK2b: the note nodes.
    case 'note_read':
      if (!n.params.note.trim()) err('flow.note_unnamed', 'Name the note to read, or leave {{input}}.', at);
      break;
    case 'note_query':
      if (!n.params.query.trim()) err('flow.note_query_empty', 'Say what to look for in the notes.', at);
      break;
    case 'note_suggest':
      if (!n.params.note.trim())
        err('flow.note_unnamed', 'Name the note to leave the suggestion beside.', at);
      if (!n.params.replace.trim()) err('flow.note_suggest_empty', 'Say what to suggest.', at);
      break;
    case 'variables': {
      const seen = new Set<string>();
      for (const v of n.params.values) {
        if (seen.has(v.name)) err('flow.variable_duplicate', `${v.name} is set twice.`, at);
        seen.add(v.name);
      }
      break;
    }
    case 'cost_guard':
      if (n.params.limit_usd === 0)
        warn(
          'flow.cost_guard_zero',
          'A limit of $0 stops the run as soon as any later step costs anything.',
          at,
        );
      break;
    default:
      break;
  }
  const cap = NODE_TIMEOUTS[n.kind]?.cap;
  if (n.timeout_s && cap && n.timeout_s > cap)
    warn(
      'flow.timeout_capped',
      `This step may run at most ${cap} seconds, so ${n.timeout_s} counts as ${cap}.`,
      at,
    );
}

export function validateFlow(
  graph: Pick<FlowGraph, 'nodes' | 'edges'>,
  deps: ValidateDeps,
): {
  ok: boolean;
  issues: FlowIssue[];
  estimate: {
    paths: { nodes: string[]; models: string[]; cost_usd: number; latency_ms: number }[];
    nodes: NodeEstimate[];
  };
} {
  const issues: FlowIssue[] = [];
  const err = (code: string, message: string, at: { node_id?: string; edge_id?: string } = {}) =>
    issues.push({ level: 'error', code, message, ...at });
  const warn = (code: string, message: string, at: { node_id?: string; edge_id?: string } = {}) =>
    issues.push({ level: 'warning', code, message, ...at });

  const ids = new Set<string>();
  for (const n of graph.nodes) {
    if (ids.has(n.id)) err('flow.duplicate_id', `Two nodes share the id "${n.id}".`, { node_id: n.id });
    ids.add(n.id);
  }
  const edgeIds = new Set<string>();
  for (const e of graph.edges) {
    if (edgeIds.has(e.id))
      err('flow.duplicate_id', `Two connections share the id "${e.id}".`, { edge_id: e.id });
    edgeIds.add(e.id);
    if (!ids.has(e.from) || !ids.has(e.to))
      err('flow.edge_dangling', 'A connection points at a node that is not there.', { edge_id: e.id });
    if (e.from === e.to) err('flow.cycle', 'A node is connected to itself.', { edge_id: e.id });
  }

  const g = buildGraph(graph);
  const inputs = graph.nodes.filter((n) => n.kind === 'input');
  const outputs = graph.nodes.filter((n) => n.kind === 'output');
  if (inputs.length === 0) err('flow.no_input', 'Add an Input node: it is where your message enters.');
  if (inputs.length > 1) err('flow.many_inputs', 'A flow has one Input node.', { node_id: inputs[1]?.id });
  if (outputs.length === 0) err('flow.no_output', 'Add an Output node: it is what you see as the answer.');
  if (outputs.length > 1)
    err('flow.many_outputs', 'A flow has one Output node.', { node_id: outputs[1]?.id });

  const cycle = findCycle(g);
  if (cycle)
    err(
      'flow.cycle',
      `These nodes go round in a loop: ${cycle.join(' → ')}. Use a Manager to ask a node again instead.`,
      { node_id: cycle[0] as string },
    );

  if (g.input) {
    const from = reachable(g, g.input.id);
    for (const n of g.nodes.values())
      if (!from.has(n.id) && !n.disabled)
        warn('flow.unreachable', `Nothing leads to ${n.label ?? n.id}, so it never runs.`, { node_id: n.id });
  }
  if (g.output) {
    const to = canReach(g, g.output.id);
    for (const n of g.nodes.values())
      if (!to.has(n.id) && n.kind !== 'output' && !n.disabled)
        warn('flow.dead_end', `${n.label ?? n.id} leads nowhere: its work never reaches the answer.`, {
          node_id: n.id,
        });
  }

  let modelRefs = 0;
  let readyRefs = 0;
  for (const n of graph.nodes) {
    for (const id of modelsOf(n)) {
      const m = deps.model(id);
      if (!m) {
        err('flow.model_unknown', `There is no model called ${id}.`, { node_id: n.id });
        continue;
      }
      const s = deps.status(m);
      if (!n.disabled) {
        modelRefs++;
        if (s === 'ready') readyRefs++;
      }
      if (s === 'needs_key')
        warn('flow.model_unready', `${m.display_name} needs its key. Add it in Settings → Models.`, {
          node_id: n.id,
        });
      else if (s === 'disabled')
        warn('flow.model_unready', `${m.display_name} is switched off in Settings → Models.`, {
          node_id: n.id,
        });
      else if (s === 'signed_out')
        warn(
          'flow.model_unready',
          `${m.display_name} needs Claude Code to be signed in. Sign in in Settings → Models → Claude Code.`,
          { node_id: n.id },
        );
      else if (s === 'not_pulled')
        warn(
          'flow.model_unready',
          `Ollama does not have ${m.display_name} yet. Pull it in Settings → Models.`,
          {
            node_id: n.id,
          },
        );
      if (m.via === 'controller')
        warn(
          'flow.gpu_node',
          `${m.display_name} runs on a GPU node; if it is asleep, the first answer waits while it wakes.`,
          {
            node_id: n.id,
          },
        );
    }
    // "Use a cloud model instead" falls through to the next model in a step's
    // chain; with only GPU models there is nothing to fall to, so the button
    // is not offered and a sleeping node can only be waited for.
    {
      const chain = modelsOf(n).map((id) => deps.model(id));
      if (
        !n.disabled &&
        chain[0]?.via === 'controller' &&
        !chain.slice(1).some((m) => m && m.via !== 'controller')
      )
        warn(
          'flow.gpu_no_fallback',
          `${n.label ?? n.id} has no cloud model to fall back to, so while its GPU node wakes you cannot switch to the cloud. Add a fallback model.`,
          { node_id: n.id },
        );
    }
    if (n.kind === 'router' || n.kind === 'rule' || n.kind === 'classifier') {
      const labels =
        n.kind === 'router'
          ? n.params.routes.map((r) => r.label)
          : n.kind === 'classifier'
            ? n.params.labels.map((r) => r.label)
            : n.params.rules.map((r) => r.label);
      const outs = (g.out.get(n.id) ?? []).map((e) => e.label).filter((l): l is string => !!l);
      for (const l of labels)
        if (!outs.includes(l))
          warn('flow.route_unconnected', `The route "${l}" has no connection, so choosing it ends nowhere.`, {
            node_id: n.id,
          });
      for (const e of g.out.get(n.id) ?? [])
        if (
          e.label &&
          !labels.includes(e.label) &&
          !(n.kind === 'rule' && e.label === n.params.default_route)
        )
          err(
            'flow.route_mismatch',
            `This connection is labelled "${e.label}", which is not one of the routes.`,
            {
              edge_id: e.id,
            },
          );
      const def = n.kind === 'classifier' ? n.params.default_label : n.params.default_route;
      // A rule's default may be a line of its own that no rule names ("decide" in a Rules-then-router flow).
      const defOk = n.kind === 'rule' ? outs.includes(def ?? '') : labels.includes(def ?? '');
      if (def && !labels.includes(def) && !defOk)
        err('flow.route_mismatch', `The default route "${def}" is not one of the routes.`, { node_id: n.id });
    }
    validateNew(n, g, err, warn);
    if (n.kind === 'manager' && ![...(g.out.get(n.id) ?? [])].some((e) => g.workerEdges.has(e.id)))
      warn(
        'flow.manager_alone',
        'This Manager has no workers. Connect it to the models it should hand work to.',
        {
          node_id: n.id,
        },
      );
    if (n.kind === 'join' && n.params.mode === 'judge' && !n.params.judge_model)
      err('flow.judge_missing', 'Pick the model that judges which answer is best.', { node_id: n.id });
    if (n.kind === 'tool' && !deps.tool(n.params.tool))
      err('flow.tool_unknown', `There is no tool called ${n.params.tool}.`, { node_id: n.id });
    if (n.kind === 'tool') {
      try {
        JSON.parse(n.params.args.replace(/\{\{[\w-]+\}\}/g, 'x'));
      } catch {
        err('flow.tool_args', 'The tool arguments are not valid JSON.', { node_id: n.id });
      }
    }
    if (promptsOf(n).some((t) => SECRET.test(t)))
      err(
        'flow.secret_in_prompt',
        'This node has something that looks like a key in its text. Keys belong in Settings → Models, never in a prompt.',
        {
          node_id: n.id,
        },
      );
    if (
      (n.kind === 'model' || n.kind === 'manager') &&
      n.params.pinned_output !== undefined &&
      deps.published
    )
      warn(
        'flow.pinned_published',
        'This node answers with a pinned output instead of calling its model. Unpin it before relying on this flow.',
        {
          node_id: n.id,
        },
      );
    if (n.kind === 'model' || n.kind === 'manager') {
      const m = deps.model(n.params.model);
      const budget = (g.in.get(n.id) ?? []).map((e) => e.context?.budget_tokens).find((b) => b !== undefined);
      if (m && budget && budget > m.context_window)
        warn(
          'flow.context_too_big',
          `Up to ${budget.toLocaleString('en-GB')} tokens can reach ${m.display_name}, more than its ${m.context_window.toLocaleString('en-GB')}-token window. Lower the budget on its connection.`,
          {
            node_id: n.id,
          },
        );
    }
    if (n.kind === 'loop') {
      if (!(g.out.get(n.id) ?? []).some((e) => e.label === 'body'))
        err('flow.loop_body', "Connect what this Loop repeats with a connection labelled 'body'.", {
          node_id: n.id,
        });
      if (!n.params.until_model)
        warn(
          'flow.loop_uncapped',
          `No model judges when this Loop is done, so it always runs all ${n.params.max_iterations} times.`,
          {
            node_id: n.id,
          },
        );
    }
    if ((n.kind === 'router' || n.kind === 'rule') && deps.routeUsage?.has(n.id)) {
      const used = deps.routeUsage.get(n.id) as Set<string>;
      const labels =
        n.kind === 'router' ? n.params.routes.map((r) => r.label) : n.params.rules.map((r) => r.label);
      for (const l of labels)
        if (!used.has(l))
          warn('flow.route_unused', `The route "${l}" has not been chosen in 30 days.`, { node_id: n.id });
    }
    if (n.kind === 'factcheck' && !(g.out.get(n.id) ?? []).some((e) => e.label === 'unsure'))
      warn(
        'flow.factcheck_unsure',
        "Nothing is connected to 'unsure': an answer below the threshold goes the same way as one above it.",
        {
          node_id: n.id,
        },
      );
    if (n.kind === 'subflow') {
      if (deps.selfId && n.params.flow_id === deps.selfId)
        err('flow.subflow_self', 'A flow cannot run itself as a subflow.', { node_id: n.id });
      else if (!deps.flowExists(n.params.flow_id))
        err('flow.subflow_missing', 'The flow this node runs no longer exists.', { node_id: n.id });
    }
  }
  // Every answer would fail: the activate route refuses a flow like this.
  if (modelRefs > 0 && readyRefs === 0)
    warn(
      'flow.no_model_ready',
      'None of the models in this flow can answer yet. Add a key in Settings → Models, or choose models you have set up.',
    );

  // Estimates per path.
  const estimate = paths(g).map((p) => {
    let cost = 0;
    let ms = 0;
    const models: string[] = [];
    for (const id of p) {
      const n = g.nodes.get(id);
      if (!n || n.disabled) continue;
      const own = modelsOf(n)[0];
      const rounds = n.kind === 'manager' ? 2 : 1;
      if (n.kind === 'image') cost += estimateNode(n, g, deps).cost_usd;
      if (own) {
        const c = callCost(deps.model(own));
        cost += c.cost * rounds;
        ms += c.ms * rounds;
        models.push(own);
      }
      if (n.kind === 'manager')
        for (const e of g.out.get(id) ?? []) {
          if (!g.workerEdges.has(e.id)) continue;
          const w = g.nodes.get(e.to);
          const wm = w ? modelsOf(w)[0] : undefined;
          if (!wm) continue;
          const c = callCost(deps.model(wm));
          cost += c.cost;
          ms += c.ms;
          models.push(wm);
        }
    }
    return {
      nodes: p,
      models: [...new Set(models)],
      cost_usd: Math.round(cost * 1e6) / 1e6,
      latency_ms: Math.round(ms),
    };
  });
  if (g.input && g.output && estimate.length === 0 && !cycle)
    err('flow.no_path', 'There is no route from Input to Output.');

  // An edge the scheduler follows from a node with nothing after it except a worker call is fine; the
  // flow is ok when it has no errors.
  void flowEdges;
  const perNode = [...g.nodes.values()]
    .filter((n) => n.kind !== 'input' && n.kind !== 'output' && !isOwnedBody(g, n.id))
    .map((n) => estimateNode(n, g, deps))
    .filter((e) => e.cost_usd > 0 || e.note);
  return {
    ok: !issues.some((i) => i.level === 'error'),
    issues,
    estimate: { paths: estimate, nodes: perNode },
  };
}
