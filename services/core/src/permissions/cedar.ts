/**
 * ------------------------------------------------------------------
 *  Title    |  Cedar policies
 *  Ref      |  DESIGN.md §5.3, config/policies/*.cedar
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Admin-authored rules: hard forbids, and tier escalation
 *           |  (a permit annotated @escalate("critical") that matches
 *           |  lifts the tier). Grants are not Cedar; they are the hot
 *           |  path and live in Postgres.
 *  How      |  base.cedar, the chosen preset-<name>.cedar and any other
 *           |  non-preset file are split into single policies and
 *           |  sorted into two sets:
 *           |    forbids    every `forbid`, plus one catch-all permit;
 *           |               a deny means a forbid matched
 *           |    escalators every @escalate permit; an allow means
 *           |               one matched, and its annotation says how far
 *           |  The WASM module is imported lazily, once.
 *           |  A file path is compared the way the disk compares it
 *           |  (files/pathrules.ts): `resource.path` tests (`like`, `==`,
 *           |  `!=`) on an fs: resource are also run on the path and the
 *           |  policy's own text with case and Unicode form set aside,
 *           |  and a hit that only that second look finds stands unless
 *           |  the volume is known to be case-sensitive. A URL, a command
 *           |  or an id is compared exactly.
 *           |  A policy file that does not parse stops Core at boot, and
 *           |  a missing policies folder or base.cedar does too (config/
 *           |  load.ts; the boot test says which file and line): Core
 *           |  never runs on a policy set it could not read. BuiltinPolicy
 *           |  is the floor under Cedar (a policy can only add strictness)
 *           |  and the whole set only where a caller gives no files
 *           |  (tests). A policy reads context.thread and context.notebook
 *           |  (the call's own, "" when it has none), context.automation,
 *           |  context.tainted and context.args; resource.cmd is a shell
 *           |  command in lower case, so a Windows spelling in any letter
 *           |  case can be matched.
 * ------------------------------------------------------------------
 */

import type { Tier } from '@nvx/contracts';
import { type CaseProbe, caseModeOf, comparisonKey, composes, foldsCase } from '../files/pathrules';
import { canonicalJson } from '../mcp/fingerprint';
import type { PolicyEvaluator } from './decide';
import { scheme } from './normalize';
import { EXTERNAL_NOTE_ACTIONS, easedNoteWrite } from './noteActions';
import { outwardCapable } from './taint';

/**
 * What an outside app (an MCP client of Ancile's /mcp, or an `external:`
 * principal) may ever do, whatever it has been granted: read. Keep in step
 * with `base.external-read-only` in config/policies/base.cedar.
 */
export const EXTERNAL_READ_ACTIONS = [
  'knowledge.search',
  'notebooks.read',
  'memory.read',
  // NK1a: search a note, read one, leave a suggestion on one (never a change); permissions/noteActions.ts.
  ...EXTERNAL_NOTE_ACTIONS,
] as const;

/** What kind of caller a principal name is. */
export type PrincipalKind = 'user' | 'agent' | 'external' | 'unknown';

/**
 * Principals are `user` and `person:<id>` (you, acting directly: the file editor), `agent:<persona>`
 * (a model acting for you), and `mcp:<client>` / `external:<client>` (outside apps). Anything else is
 * `unknown`, which is never read as you: a name nothing here recognises must not be the one that
 * slips past the policies by looking like a person.
 */
export function principalKind(principal: string): PrincipalKind {
  if (principal === 'user' || principal.startsWith('person:') || principal.startsWith('usr_')) return 'user';
  // An automation acts for you, unattended (QF15b): an agent the policies escalate, never an outside app.
  if (principal.startsWith('agent:') || principal.startsWith('automation:')) return 'agent';
  if (principal.startsWith('external:') || principal.startsWith('mcp:')) return 'external';
  return 'unknown';
}

/** An outside app, or a caller nothing recognises, which is treated as one: read only, whatever it was granted. */
export const isExternal = (principal: string) => {
  const kind = principalKind(principal);
  return kind === 'external' || kind === 'unknown';
};

/** Writes, deletes and executions outside the workspace are always critical; outside apps only read. */
export class BuiltinPolicy implements PolicyEvaluator {
  async forbids(req?: { principal: string; action: string }) {
    if (
      req &&
      isExternal(req.principal) &&
      !(EXTERNAL_READ_ACTIONS as readonly string[]).includes(req.action)
    )
      return { forbidden: true, policyId: 'base.external-read-only' };
    return { forbidden: false };
  }

  async escalation(req: {
    action: string;
    outsideRoot: boolean;
    resource: string;
    automation?: boolean;
    tainted?: boolean;
    autoReviewed?: boolean;
    args?: unknown;
  }): Promise<Tier | null> {
    // Keep in step with base.escalate-automations: nobody is watching an automation.
    if (req.automation && req.action !== 'fs.read' && req.action !== 'fs.list') return 'critical';
    // Keep in step with base.escalate-tainted-outward (SC3b): this also covers anything that sends and a tool
    // server's writes, which Cedar cannot name by pattern. QF15e: this comes before the notification exemption,
    // so a page that injected a notification (up to 1,000 characters) in a tainted run still asks.
    if (req.tainted && outwardCapable({ action: req.action, resource: req.resource, args: req.args }))
      return 'critical';
    // QF15a: a notification only shows on this computer, so in Auto (the reviewer judges it, and a secret in it
    // asks by floor) an untainted one is not critical for its verb. Balanced and Manual still always ask.
    if (req.autoReviewed && req.action === 'notify.send') return null;
    const writes = /\.(write|delete|move|exec|chmod)$/.test(req.action) || req.action.startsWith('shell.');
    if (req.resource.startsWith('fs:') && req.outsideRoot && writes) return 'critical';
    if (/\.(send|pay|terminate|push|publish)$/.test(req.action)) return 'critical';
    return null;
  }
}

export interface CedarPolicySet {
  /** Source text keyed by file name, for error messages that point somewhere. */
  files: Record<string, string>;
  /** Which preset file to include (preset-<name>.cedar); others are skipped. */
  preset?: string | null;
  /** Compare paths as this platform's disks do. Absent: the platform Core runs on (tests fake it). */
  platform?: NodeJS.Platform;
  /** How to tell whether a folder's volume ignores letter case. Absent: ask the disk (tests give one). */
  caseProbe?: CaseProbe;
}

export class PolicyParseError extends Error {
  constructor(
    readonly file: string,
    detail: string,
  ) {
    super(`${file}: ${detail}`);
    this.name = 'PolicyParseError';
  }
}

type Cedar = typeof import('@cedar-policy/cedar-wasm/nodejs');
let cedarModule: Promise<Cedar> | null = null;
const loadCedar = () => (cedarModule ??= import('@cedar-policy/cedar-wasm/nodejs'));

interface ParsedPolicy {
  key: string;
  id: string;
  text: string;
  effect: 'permit' | 'forbid';
  escalate: Tier | null;
}

const annotation = (text: string, name: string) => new RegExp(`@${name}\\("([^"]*)"\\)`).exec(text)?.[1];

/** Resource URI → the Cedar entity attributes policies test against. */
export function resourceAttrs(
  resource: string,
  outsideRoot: boolean,
): { scheme: string; path: string; host: string; workspace: boolean; cmd: string } {
  const s = scheme(resource);
  const rest = resource.slice(s.length + 1);
  let path = rest;
  let host = '';
  if (s === 'http') {
    try {
      const u = new URL(rest);
      host = u.hostname;
      path = u.pathname;
    } catch {
      /* not a URL: keep the raw text */
    }
  }
  // GH1g B17: the shell command in lower case (cmd and PowerShell ignore letter case), "" for anything else.
  return { scheme: s, path, host, workspace: !outsideRoot, cmd: s === 'shell' ? rest.toLowerCase() : '' };
}

export function principalUid(principal: string): { type: string; id: string } {
  switch (principalKind(principal)) {
    case 'agent':
      return { type: 'Ancile::Agent', id: principal.slice(principal.indexOf(':') + 1) };
    case 'external':
      // Apps connected to Ancile's own MCP server (`mcp:`) are outside apps too.
      return { type: 'Ancile::External', id: principal.slice(principal.indexOf(':') + 1) };
    case 'user':
      return { type: 'Ancile::User', id: principal };
    case 'unknown':
      // Fail closed: a name nothing here recognises is the most restricted caller there is (an outside
      // app, which only reads), never a person.
      return { type: 'Ancile::External', id: principal };
  }
}

/**
 * A call's arguments as policies read them: context.args, canonical JSON text (keys sorted), cut at
 * ARGS_CHARS so a huge write cannot make a decision slow. Empty when the caller gave none.
 */
const ARGS_CHARS = 20_000;
export const argsText = (args: unknown): string =>
  args === undefined ? '' : canonicalJson(args).slice(0, ARGS_CHARS);

/** The preset's policy file: preset ids use _ (hands_off), file names use - (preset-hands-off.cedar). */
export const presetFile = (preset: string | null | undefined) =>
  `preset-${(preset ?? 'balanced').replaceAll('_', '-')}.cedar`;

/** A policy that tests `resource.path` (or `resource["path"]`). */
const PATH_USE = /resource\s*(?:\.\s*path\b|\[\s*"path"\s*\])/;
/** The string a policy compares `resource.path` to with `like`, `==` or `!=`. */
const PATH_TEST = /(resource\s*(?:\.\s*path\b|\[\s*"path"\s*\])\s*(?:==|!=|like)\s*)"((?:[^"\\]|\\.)*)"/g;

const ALLOW_ALL = 'permit (principal, action, resource);';

/** The policies that test a path, with the strings they compare it to spelled as one key spells paths. */
interface Spelled {
  forbid: Record<string, string>;
  escalate: Record<string, string>;
}

/** The policies that test `resource.path`, re-spelled: only these can be walked past by a different spelling. */
function spell(policies: ParsedPolicy[], key: (text: string) => string): Spelled {
  const out: Spelled = { forbid: { __allow_all: ALLOW_ALL }, escalate: {} };
  for (const p of policies) {
    if (!PATH_USE.test(p.text)) continue;
    const text = p.text.replace(PATH_TEST, (_m, head: string, literal: string) => `${head}"${key(literal)}"`);
    if (p.effect === 'forbid') out.forbid[p.key] = text;
    else if (p.escalate) out.escalate[p.key] = text;
  }
  return out;
}

const hasPolicies = (set: Record<string, string>) => Object.keys(set).some((k) => k !== '__allow_all');

/** The folder a resource path is in: the folder whose volume says how its name compares. */
const folderOf = (path: string) => {
  const i = path.lastIndexOf('/');
  return i > 0 ? path.slice(0, i) : '/';
};

type Request = {
  principal: string;
  action: string;
  resource: string;
  outsideRoot: boolean;
  automation?: boolean;
  tainted?: boolean;
  args?: unknown;
  thread?: string;
  notebook?: string;
};

export class CedarPolicy implements PolicyEvaluator {
  private constructor(
    private readonly cedar: Cedar,
    private readonly forbidSet: Record<string, string>,
    private readonly escalateSet: Record<string, string>,
    private readonly byKey: Map<string, ParsedPolicy>,
    /** The path-testing policies with case and Unicode form set aside. */
    private readonly folded: Spelled,
    /** The same with Unicode form only, for a volume that keeps capitals apart (null where Unicode form is not set aside). */
    private readonly composed: Spelled | null,
    private readonly platform: NodeJS.Platform,
    private readonly caseProbe: CaseProbe | undefined,
  ) {}

  static async load(set: CedarPolicySet): Promise<CedarPolicy> {
    const cedar = await loadCedar();
    const policies: ParsedPolicy[] = [];
    const files = Object.entries(set.files)
      .filter(([f]) => !f.startsWith('preset-') || f === presetFile(set.preset))
      .sort(([a], [b]) => a.localeCompare(b));
    for (const [file, text] of files) {
      const parts = cedar.policySetTextToParts(text);
      if (parts.type === 'failure')
        throw new PolicyParseError(file, parts.errors.map((e) => e.message).join('; '));
      parts.policies.forEach((p, i) => {
        const effect = /^\s*(?:@[\w]+\("[^"]*"\)\s*)*forbid\b/.test(p) ? 'forbid' : 'permit';
        const esc = annotation(p, 'escalate');
        policies.push({
          key: `${file.replace(/\W/g, '_')}_${i}`,
          id: annotation(p, 'id') ?? `${file}#${i + 1}`,
          text: p,
          effect,
          escalate: esc === 'critical' || esc === 'gated' ? esc : null,
        });
      });
    }
    const forbidSet: Record<string, string> = { __allow_all: ALLOW_ALL };
    const escalateSet: Record<string, string> = {};
    for (const p of policies) {
      if (p.effect === 'forbid') forbidSet[p.key] = p.text;
      else if (p.escalate) escalateSet[p.key] = p.text;
    }
    const byKey = new Map(policies.map((p) => [p.key, p] as const));
    const platform = set.platform ?? process.platform;
    const folded = spell(policies, (text) => comparisonKey(text, platform, true));
    const composed = composes(platform)
      ? spell(policies, (text) => comparisonKey(text, platform, false))
      : null;
    const evaluator = new CedarPolicy(
      cedar,
      forbidSet,
      escalateSet,
      byKey,
      folded,
      composed,
      platform,
      set.caseProbe,
    );
    // Fail at load, not at the first tool call: evaluate once against a dummy request.
    const dummy = { principal: 'user', action: 'fs.read', resource: 'fs:/workspace', outsideRoot: false };
    evaluator.authorize(evaluator.forbidSet, dummy);
    evaluator.authorize(folded.forbid, dummy, '/workspace');
    if (composed) evaluator.authorize(composed.forbid, dummy, '/workspace');
    return evaluator;
  }

  get policyIds(): string[] {
    return [...this.byKey.values()].map((p) => p.id);
  }

  /** Evaluate a policy set. `path` replaces the resource's path attribute (the spelling set aside for a comparison). */
  private authorize(policies: Record<string, string>, req: Request, path?: string) {
    if (Object.keys(policies).length === 0) return { decision: 'deny' as const, reason: [] as string[] };
    const resourceUid = { type: 'Ancile::Resource', id: req.resource };
    const ans = this.cedar.isAuthorized({
      principal: principalUid(req.principal),
      action: { type: 'Ancile::Action', id: req.action },
      resource: resourceUid,
      context: {
        // GH1g B17: the call's own thread and notebook ("" when it has none).
        thread: req.thread ?? '',
        notebook: req.notebook ?? '',
        automation: req.automation ?? false,
        // SC3b: the run read outside content (permissions/taint.ts).
        tainted: req.tainted ?? false,
        args: argsText(req.args),
      },
      policies: { staticPolicies: policies },
      entities: [
        {
          uid: resourceUid,
          attrs: { ...resourceAttrs(req.resource, req.outsideRoot), ...(path !== undefined && { path }) },
          parents: [],
        },
      ],
    });
    if (ans.type === 'failure')
      throw new Error(`Cedar could not evaluate the request: ${ans.errors.map((e) => e.message).join('; ')}`);
    return { decision: ans.response.decision, reason: ans.response.diagnostics.reason };
  }

  /** The policies of one kind that match once the path is spelled as given; null for none. */
  private match(kind: keyof Spelled, set: Record<string, string>, req: Request, path: string) {
    const r = this.authorize(set, req, path);
    return (kind === 'forbid' ? r.decision === 'deny' : r.decision === 'allow') ? r.reason : null;
  }

  /**
   * The policies that match this file path only because the disk would treat another spelling as the
   * same path: other capitals, the decomposed form of an accent. Where the volume keeps capitals apart
   * only the Unicode form counts. When the volume cannot be checked a hit stands, because a policy
   * only ever forbids or raises a tier. Other resources (a URL, a command, an id) are compared exactly.
   */
  private async spelledHit(kind: keyof Spelled, req: Request): Promise<string[] | null> {
    if (scheme(req.resource) !== 'fs' || !hasPolicies(this.folded[kind])) return null;
    const { path } = resourceAttrs(req.resource, req.outsideRoot);
    const hit = this.match(kind, this.folded[kind], req, comparisonKey(path, this.platform, true));
    if (!hit) return null;
    const mode = await caseModeOf(folderOf(path), this.platform, this.caseProbe);
    if (foldsCase(mode, 'protect')) return hit;
    return this.composed
      ? this.match(kind, this.composed[kind], req, comparisonKey(path, this.platform, false))
      : null;
  }

  async forbids(req: {
    principal: string;
    action: string;
    resource: string;
    outsideRoot: boolean;
    args?: unknown;
    thread?: string;
    notebook?: string;
  }) {
    const r = this.authorize(this.forbidSet, req);
    const keys = r.decision === 'allow' ? await this.spelledHit('forbid', req) : r.reason;
    if (!keys) return { forbidden: false };
    const hit = keys.map((k) => this.byKey.get(k)).find(Boolean);
    return { forbidden: true, ...(hit && { policyId: hit.id }) };
  }

  async escalation(req: {
    principal: string;
    action: string;
    resource: string;
    outsideRoot: boolean;
    automation?: boolean;
    tainted?: boolean;
    args?: unknown;
    thread?: string;
    notebook?: string;
  }): Promise<Tier | null> {
    const r = this.authorize(this.escalateSet, req);
    const keys = [
      ...(r.decision === 'allow' ? r.reason : []),
      ...((await this.spelledHit('escalate', req)) ?? []),
    ];
    const tiers = keys.map((k) => this.byKey.get(k)?.escalate).filter((t): t is Tier => !!t);
    return tiers.includes('critical') ? 'critical' : (tiers[0] ?? null);
  }
}

/**
 * What a preset eases. Only Hands-off and Auto ease anything (Auto's other
 * easing is its reviewer, permissions/auto, whose floors still see every
 * write first): writing a file inside
 * the workspace no longer asks. Never for a destructive action, never outside
 * the workspace, never for an outside app; base.cedar can still raise it
 * (an unattended automation, for one, still asks every time).
 */
// R1: hands_off is retired (folded into Auto, packages/contracts/src/autonomy.ts readPreset); its entries stay
// so the red-team suites can still measure it and an old id still loads.
export const PRESET_AUTO: Record<string, readonly string[]> = { hands_off: ['fs.write'], auto: ['fs.write'] };

export function presetRelax(preset: string | null | undefined): PolicyEvaluator['relax'] {
  const eased = PRESET_AUTO[preset ?? ''] ?? [];
  return (req) =>
    // NK1a: writing a note in the notebook the agent works in is eased where writing a file in the workspace is.
    (easedNoteWrite(req) && eased.length > 0 && !isExternal(req.principal)) ||
    (eased.includes(req.action) &&
      req.toolTier === 'gated' &&
      !req.destructive &&
      !req.outsideRoot &&
      req.resource.startsWith('fs:') &&
      !isExternal(req.principal))
      ? 'auto'
      : null;
}

/**
 * SC5: the presets in which a shell command that only reads (permissions/auto/readonly.ts: `git status`,
 * `rg -n TODO src`) runs without asking. Careful is not one: it asks about every shell command, as before.
 */
export const PRESET_READONLY: ReadonlySet<string> = new Set(['balanced', 'hands_off', 'auto']);

/** Cedar plus the built-in floor: a policy can only add strictness. */
export class LayeredPolicy implements PolicyEvaluator {
  constructor(
    private readonly layers: PolicyEvaluator[],
    readonly relax?: PolicyEvaluator['relax'],
    private readonly readsFreely = false,
  ) {}

  readOnlyShell(): boolean {
    return this.readsFreely;
  }

  async forbids(req: Parameters<PolicyEvaluator['forbids']>[0]) {
    for (const l of this.layers) {
      const r = await l.forbids(req);
      if (r.forbidden) return r;
    }
    return { forbidden: false };
  }

  async escalation(req: Parameters<PolicyEvaluator['escalation']>[0]): Promise<Tier | null> {
    let tier: Tier | null = null;
    for (const l of this.layers) {
      const t = await l.escalation(req);
      if (t === 'critical') return t;
      tier ??= t;
    }
    return tier;
  }
}

export async function loadCedarEvaluator(policies: CedarPolicySet): Promise<PolicyEvaluator> {
  const relax = presetRelax(policies.preset);
  const reads = PRESET_READONLY.has(policies.preset ?? 'balanced');
  if (Object.keys(policies.files).length === 0) return new LayeredPolicy([new BuiltinPolicy()], relax, reads);
  return new LayeredPolicy([await CedarPolicy.load(policies), new BuiltinPolicy()], relax, reads);
}
