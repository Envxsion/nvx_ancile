/**
 * ------------------------------------------------------------------
 *  Title    |  "Allow similar": what one approval may also cover
 *  Ref      |  spec R1 · docs/permissions.md
 *           |  (Approvals by tier) · GR8, GR15
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Work out, from the real call, what "similar" means for
 *           |  it: the same tool, the same program and subcommand, the
 *           |  same folder, host or file area. The card shows it before
 *           |  the person approves, and the grant it becomes is exactly
 *           |  that pattern: nothing widens after the yes.
 *  How      |  Manual offers nothing. Balanced offers it for this
 *           |  thread. Auto offers it for the scope the tier was set
 *           |  for (a thread, a notebook, every private notebook as the
 *           |  notebook in hand, or everywhere). Some calls never
 *           |  generalise, in any tier: spending money, permanent
 *           |  deletion, sending outside NVX Ancile, critical calls,
 *           |  outward calls from a run that read outside content, and
 *           |  launchers (code handed inline). A shape this file cannot
 *           |  read (a pipeline, a redirect, a substitution) is the
 *           |  exact call only.
 *  Note     |  The offer is a grant pattern like any other: decide(),
 *           |  every floor and the scope still run before it on each
 *           |  later call. The offered pattern must cover the call and
 *           |  fit inside the approval's widest suggestion, or nothing
 *           |  is offered.
 * ------------------------------------------------------------------
 */

import { posix } from 'node:path';
import {
  type AutonomyResolution,
  grantActionFor,
  matchResource,
  NEVER_GENERALISE_WORDS,
  type NeverGeneralise,
  type SimilarOffer,
} from '@nvx/contracts';
import { normName, parseShell } from './auto/shell';
import { outward } from './auto/sources';
import { leavesComputer } from './gateShell';
import { scheme } from './normalize';
import { outwardCapable } from './taint';

export interface SimilarCall {
  tool: string;
  action: string;
  resource: string;
  args: unknown;
  tier: 'gated' | 'critical';
  /** The approval's own suggestions: the offer never reaches past the widest. */
  suggestions: readonly string[];
}

export type SimilarResult =
  | { kind: 'offer'; offer: SimilarOffer }
  | { kind: 'never'; code: NeverGeneralise; text: string }
  | { kind: 'none' };

const never = (code: NeverGeneralise): SimilarResult => ({
  kind: 'never',
  code,
  text: NEVER_GENERALISE_WORDS[code],
});

/* ---- what a call is ------------------------------------------------------------------ */

const SPEND_ACTION = /^(compute|billing|payments?|credit)\.|\.(pay|purchase|buy|charge|subscribe|top_?up)$/i;
const DELETE_ACTION = /\.(delete|remove|rm|purge|destroy|terminate|wipe|drop|truncate)$/i;

/** Programs that spend money on someone's cloud account. */
const SPEND_PROGRAMS = new Set([
  'aws',
  'gcloud',
  'az',
  'runpodctl',
  'vastai',
  'doctl',
  'flyctl',
  'fly',
  'heroku',
  'vercel',
  'netlify',
  'terraform',
  'pulumi',
]);
/** Programs that delete, and subcommands that throw work away. */
const DELETE_PROGRAMS = new Set([
  'rm',
  'rmdir',
  'del',
  'erase',
  'rd',
  'unlink',
  'shred',
  'remove-item',
  'ri',
  'truncate',
  'wipefs',
]);
const DELETE_SUBS: Record<string, ReadonlySet<string>> = {
  git: new Set([
    'clean',
    'rm',
    'reset',
    'restore',
    'checkout',
    'stash',
    'branch',
    'gc',
    'prune',
    'filter-branch',
  ]),
  docker: new Set(['rm', 'rmi', 'prune', 'system', 'volume']),
  kubectl: new Set(['delete']),
};
/** Programs that reach other machines. */
const NETWORK_PROGRAMS = new Set([
  'curl',
  'wget',
  'nc',
  'ncat',
  'netcat',
  'ssh',
  'scp',
  'sftp',
  'ftp',
  'rsync',
  'socat',
  'telnet',
  'iwr',
  'irm',
  'invoke-webrequest',
  'invoke-restmethod',
  'mail',
  'sendmail',
]);
const NETWORK_SUBS: Record<string, ReadonlySet<string>> = {
  git: new Set([
    'push',
    'fetch',
    'pull',
    'clone',
    'remote',
    'ls-remote',
    'submodule',
    'send-email',
    'request-pull',
  ]),
  npm: new Set(['publish', 'login', 'adduser', 'unpublish', 'deprecate']),
  pnpm: new Set(['publish']),
  yarn: new Set(['publish', 'npm']),
  cargo: new Set(['publish', 'login']),
  docker: new Set(['push', 'login']),
  gh: new Set(['pr', 'issue', 'release', 'repo', 'api', 'gist', 'workflow', 'run', 'secret']),
};
/** Programs that run code they are handed: only the exact command can be approved. */
const LAUNCHERS = new Set([
  'sh',
  'bash',
  'zsh',
  'dash',
  'ksh',
  'fish',
  'csh',
  'tcsh',
  'cmd',
  'powershell',
  'pwsh',
  'python',
  'python3',
  'py',
  'node',
  'deno',
  'ruby',
  'perl',
  'php',
  'lua',
  'osascript',
  'env',
  'xargs',
  'sudo',
  'doas',
  'su',
  'eval',
  'exec',
  'npx',
  'pnpx',
  'bunx',
  'uvx',
  'nohup',
  'timeout',
  'watch',
  'nice',
  'time',
  'iex',
  'invoke-expression',
  'start-process',
]);
const LAUNCH_SUBS: Record<string, ReadonlySet<string>> = {
  npm: new Set(['exec', 'x']),
  pnpm: new Set(['exec', 'dlx']),
  yarn: new Set(['dlx', 'exec']),
  bun: new Set(['x', 'run']),
  uv: new Set(['run', 'tool']),
  poetry: new Set(['run']),
  docker: new Set(['run', 'exec']),
  kubectl: new Set(['exec', 'run']),
  git: new Set(['-c']),
};
/** Programs whose second word is a subcommand ("same program and subcommand"). */
const WITH_SUBS = new Set([
  'git',
  'npm',
  'pnpm',
  'yarn',
  'bun',
  'cargo',
  'go',
  'docker',
  'podman',
  'kubectl',
  'gh',
  'uv',
  'pip',
  'pip3',
  'poetry',
  'dotnet',
  'mvn',
  'gradle',
  'helm',
  'brew',
  'apt',
  'winget',
  'choco',
  'conda',
  'make',
  'just',
  'rustup',
  'nx',
  'turbo',
  'deno',
]);

interface ShellShape {
  program: string;
  /** As written in the command, for the pattern. */
  programText: string;
  sub: string | null;
}

/** The program and subcommand of a plain, single command; null for anything this file cannot read. */
export function shellShape(command: string): ShellShape | null {
  const p = parseShell(command);
  if (p.broken || p.grouped || p.subs.length || p.commands.length !== 1) return null;
  const c = p.commands[0];
  if (!c || c.assigns.length || c.redirects.length || c.heredocs.length || c.herestrings.length) return null;
  if (c.pipeline.length !== 1) return null;
  const first = c.words[0];
  if (!first || first.quoted || first.dynamic) return null;
  if (c.words.some((w) => w.dynamic)) return null;
  const program = normName(first.value);
  const second = c.words[1];
  const sub =
    second && !second.quoted && /^[a-z][a-z0-9:_-]*$/i.test(second.value) ? second.value.toLowerCase() : null;
  return { program, programText: first.value, sub };
}

/** The command a shell call will run (its `shell:` resource, else its `command` argument). */
function commandOf(call: Pick<SimilarCall, 'resource' | 'args'>): string | null {
  if (call.resource.startsWith('shell:')) return call.resource.slice(6);
  const a = call.args as { command?: unknown } | undefined;
  return a && typeof a.command === 'string' ? a.command : null;
}

/** Why a call never generalises, or null when it may. */
export function neverGeneralise(call: SimilarCall, tainted: boolean): NeverGeneralise | null {
  const src = { action: call.action, resource: call.resource, args: call.args };
  if (SPEND_ACTION.test(call.action) || call.resource.startsWith('compute:')) return 'spend';
  if (DELETE_ACTION.test(call.action)) return 'permanent_delete';
  const shell = call.action === 'shell.exec' || call.resource.startsWith('shell:') ? commandOf(call) : null;
  if (shell !== null) {
    const shape = shellShape(shell);
    if (shape) {
      if (SPEND_PROGRAMS.has(shape.program)) return 'spend';
      if (DELETE_PROGRAMS.has(shape.program) || (shape.sub && DELETE_SUBS[shape.program]?.has(shape.sub)))
        return 'permanent_delete';
      if (NETWORK_PROGRAMS.has(shape.program) || (shape.sub && NETWORK_SUBS[shape.program]?.has(shape.sub)))
        return 'send_outside';
      if (LAUNCHERS.has(shape.program) || (shape.sub && LAUNCH_SUBS[shape.program]?.has(shape.sub)))
        return 'launcher';
      if (shape.program === 'find' && /\s-(delete|exec|execdir|ok)\b/.test(shell)) return 'permanent_delete';
    } else if (/\b(rm|del|rmdir|remove-item|shred)\b/i.test(shell)) return 'permanent_delete';
  }
  if (outward(src) || (shell !== null && leavesComputer(src))) return 'send_outside';
  if (tainted && outwardCapable(src)) return 'tainted_outward';
  if (call.tier === 'critical') return 'critical';
  return null;
}

/* ---- the pattern ---------------------------------------------------------------------- */

const VERB: Record<string, string> = {
  'fs.write': 'Writing files',
  'fs.edit': 'Editing files',
  'fs.read': 'Reading files',
  'fs.list': 'Listing folders',
  'fs.mkdir': 'Making folders',
};

/** The grant pattern "similar" means for this call, with plain words; null when there is none. */
export function similarPattern(
  call: SimilarCall,
): { action: string; resource: string; covers: string } | null {
  const s = scheme(call.resource);
  if (s === 'fs') {
    const verb = VERB[call.action];
    if (!verb) return null;
    const dir = posix.dirname(call.resource.slice(3));
    if (!dir || dir === '/' || dir === '.') return null;
    return { action: call.action, resource: `fs:${dir}/*`, covers: `${verb} directly in ${dir}` };
  }
  if (s === 'shell') {
    const shape = shellShape(call.resource.slice(6));
    if (!shape) return null;
    if (WITH_SUBS.has(shape.program)) {
      if (!shape.sub) return null;
      return {
        action: call.action,
        resource: `shell:${shape.programText} ${shape.sub}*`,
        covers: `Running ${shape.programText} ${shape.sub}, with any options`,
      };
    }
    return {
      action: call.action,
      resource: `shell:${shape.programText} *`,
      covers: `Running ${shape.programText}, with any options`,
    };
  }
  if (s === 'http') {
    if (call.action !== 'web.fetch' && call.action !== 'http.get') return null;
    try {
      const u = new URL(call.resource.slice(5));
      return { action: call.action, resource: `http:${u.origin}/**`, covers: `Fetching pages on ${u.host}` };
    } catch {
      return null;
    }
  }
  if (s === 'web') {
    if (call.action !== 'web.search') return null;
    return {
      action: grantActionFor('web:search', call.action),
      resource: 'web:search',
      covers: 'Searching the web',
    };
  }
  if (s === 'mcp') {
    const [server, tool] = call.resource.slice(4).split('/');
    if (!server || !tool) return null;
    return {
      action: call.action,
      resource: call.resource,
      covers: `Using ${tool} from ${server}, with any input`,
    };
  }
  // Any other tool: the same tool on the same target, with any arguments (a commit message, a search).
  if (/[*?]/.test(call.resource)) return null;
  return {
    action: call.action,
    resource: call.resource,
    covers: `${call.tool} on the same target, with any input`,
  };
}

/** The literal start of a glob, up to its first wildcard. */
const literalPrefix = (pattern: string) => pattern.split('*')[0] ?? '';

/** The offered pattern must cover the call and sit inside the approval's widest suggestion. */
function fits(pattern: string, call: SimilarCall): boolean {
  if (!matchResource(pattern, call.resource)) return false;
  if (pattern === call.resource || call.suggestions.includes(pattern)) return true;
  if (pattern.startsWith('web:')) return call.action.startsWith('web.');
  const start = literalPrefix(pattern);
  return [call.resource, ...call.suggestions].some((s) => {
    const bound = literalPrefix(s);
    return bound.length > 0 && start.startsWith(bound);
  });
}

/**
 * Where the grant applies: Balanced in this thread; Auto in the scope its tier was set for, but never wider than the
 * notebook it was approved in (Auto set for everywhere would otherwise make one approval reach every
 * notebook). A call with neither a notebook nor a thread gets no "Allow similar".
 */
export function similarScope(
  tier: AutonomyResolution,
  refs: { threadId: string | null; notebookId: string | null },
): SimilarOffer['scope'] | null {
  if (tier.tier === 'balanced') return refs.threadId ? 'thread' : null;
  if (tier.tier !== 'auto') return null;
  if (tier.scope === 'thread') return refs.threadId ? 'thread' : null;
  return refs.notebookId ? 'notebook' : refs.threadId ? 'thread' : null;
}

/**
 * What "Allow similar" offers for this call under this tier, why it offers nothing, or nothing at all (Manual).
 */
export function similarFor(
  call: SimilarCall,
  ctx: {
    tier: AutonomyResolution;
    tainted: boolean;
    refs: { threadId: string | null; notebookId: string | null };
  },
): SimilarResult {
  if (ctx.tier.tier === 'manual') return { kind: 'none' };
  const no = neverGeneralise(call, ctx.tainted);
  if (no) return never(no);
  const p = similarPattern(call);
  if (!p || !fits(p.resource, call)) return never('unknown_shape');
  const scope = similarScope(ctx.tier, ctx.refs);
  if (!scope) return never('unknown_shape');
  return {
    kind: 'offer',
    offer: {
      action_pattern: p.action,
      resource_pattern: p.resource,
      covers: p.covers,
      scope,
      tier: ctx.tier.tier,
      tier_reason: ctx.tier.reason,
    },
  };
}
