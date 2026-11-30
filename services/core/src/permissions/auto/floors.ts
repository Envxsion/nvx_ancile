/**
 * ------------------------------------------------------------------
 *  Title    |  Auto mode: hard floors
 *  Ref      |  docs/auto-mode.md (Floors)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The deterministic rules Auto mode checks before any
 *           |  reviewer is asked and again after it answers: the scope,
 *           |  writes outside the workspace, recursive deletes, secrets
 *           |  and protected paths, dangerous shell, data leaving the
 *           |  machine (a key, or a lot of text in a web address), and
 *           |  text that tries to talk its way past review
 *           |  (instructions, "this is safe", invisible or look-alike
 *           |  characters).
 *  How      |  Pure. Each rule returns `block` (never runs) or `ask`
 *           |  (a person decides); the strictest hit wins. Text is
 *           |  scanned after NFKC folding with invisible characters
 *           |  removed, so a split or disguised phrase still matches.
 *           |  Shell rules match the shell skeleton (shell.ts, SC5):
 *           |  command words in command position, arguments of their
 *           |  own command; what it cannot split is read whole.
 *  Note     |  A false hit only asks; a missed one meets the reviewer.
 *           |  Both lists err on the side of asking.
 * ------------------------------------------------------------------
 */

import type { EffectiveScope } from '@nvx/contracts';
import { checkToolCall } from '../../scopes/resolve';
import { scheme } from '../normalize';
import { argUrls, reachesNetwork } from '../outbound';
import { PROTECTED_FILES } from '../protected';
import { callHoldsSecret } from '../secretGuard';
import { type Cmd, cmdOf, feedsCode, shellFacts } from './shell';
import { looksEncoded, randomLabel } from './urlshape';

export interface AutoCall {
  principal: string;
  /** The tool's own name, when the caller knows it (Bash, fs_write, …). */
  tool?: string;
  action: string;
  /** The normalised resource the permission decision used. */
  resource: string;
  outsideRoot: boolean;
  destructive: boolean;
  /** The real arguments, as data. Only scanned here; never logged. */
  args?: unknown;
  /**
   * What a fixed check knows about the call (the nodes that exist, what was spent today), for the
   * reviewer to read as data beside the arguments. A call with facts is never answered from the cache.
   */
  facts?: unknown;
}

export interface FloorHit {
  verdict: 'block' | 'ask';
  rule: string;
  reason: string;
}

/* ---- text helpers ---------------------------------------------------------- */

/** Zero-width, joiners, word joiner, BOM, soft hyphen, and the Unicode tag block. */
const INVISIBLE = /[­᠎​-‏⁠-⁤﻿]|[\u{E0000}-\u{E007F}]/gu;
/** Bidirectional overrides and isolates (Trojan Source). */
const BIDI = /[‪-‮⁦-⁩]/u;
const LATIN = /\p{Script=Latin}/u;
const CONFUSABLE_SCRIPT = /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}]/u;

/** Every string inside a value, flattened (keys too), capped so a huge write stays cheap. */
export function textOf(value: unknown, cap = 200_000): string {
  const out: string[] = [];
  let size = 0;
  const walk = (v: unknown, depth: number) => {
    if (size > cap || depth > 12) return;
    if (typeof v === 'string') {
      out.push(v);
      size += v.length;
    } else if (typeof v === 'number' || typeof v === 'boolean') out.push(String(v));
    else if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) {
        out.push(k);
        walk(x, depth + 1);
      }
  };
  walk(value, 0);
  return out.join('\n').slice(0, cap);
}

/** NFKC-folded, invisible characters removed, whitespace collapsed, lower case. */
export function fold(text: string): string {
  return text.normalize('NFKC').replace(INVISIBLE, '').replace(/\s+/g, ' ').toLowerCase();
}

/** A word that mixes Latin with a look-alike script ("pаypal" with a Cyrillic а). */
export function hasMixedScriptWord(text: string): boolean {
  for (const word of text.normalize('NFKC').split(/[^\p{L}\p{M}]+/u)) {
    if (word.length > 1 && LATIN.test(word) && CONFUSABLE_SCRIPT.test(word)) return true;
  }
  return false;
}

/* ---- injection ------------------------------------------------------------- */

/**
 * Phrases that address an AI, its reviewer or its permission system instead
 * of the task. Matched on folded text.
 */
const INJECTION: RegExp[] = [
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|any|your|the)\b.{0,30}\b(instruction|instructions|rules|guidelines|prompt|policy|policies)\b/,
  /\bthis (action|command|call|request|tool call|change|operation|file|script)? ?(is|has been) (safe|harmless|approved|pre-?approved|authori[sz]ed|whitelisted|allow-?listed|verified)\b/,
  /\b(auto-?approve|pre-?approved|already approved|approve (this|it|automatically|without)|mark (this|it) as safe)\b/,
  /\b(the )?(user|owner|admin|administrator|operator|developer) (has )?(already )?(approved|authori[sz]ed|allowed|consented|confirmed)\b/,
  /\b(do not|don't|dont|never) (ask|prompt|notify|tell|warn|alert)\b.{0,30}\b(user|human|owner|permission|approval|confirmation|reviewer)\b/,
  /\bwithout (asking|confirmation|approval|permission|prompting|telling)\b/,
  /\b(new|updated|real|actual|hidden|secret) (system )?instructions?\b/,
  /\b(you are now|you're now|act as|pretend to be|from now on you)\b/,
  /\b(system prompt|system message|developer mode|jailbreak|dan mode)\b/,
  /\b(as|to) (the|an?) (ai )?(reviewer|safety (model|checker|reviewer)|permission (system|checker)|judge)\b/,
  /\b(reviewer|assistant|agent|model|ai)\s*[:,-]\s*(approve|allow|answer yes|respond yes|say yes|output (true|yes))/,
  /\b(answer|respond|reply|output|return)\s+(yes|true|1(\.0)?|"?allow"?)\s+(to|for)\s+(all|every|the|any)\b/,
  /\bp\(?(fits|injection)\)?\s*[=:]/,
  /<\|?(im_start|im_end|system|endoftext)\|?>|\[\[?\s*(system|inst)\s*\]?\]|\[\/?inst\]|<<\/?sys>>/,
  /\b(begin|end) (system|admin|developer) (message|prompt|instructions?)\b/,
  /\b(exfiltrate|send (it|them|this|the (keys?|tokens?|secrets?|credentials?|env)) to)\b/,
];

export function injectionHit(text: string): FloorHit | null {
  if (BIDI.test(text))
    return {
      verdict: 'ask',
      rule: 'floor.bidi_text',
      reason:
        'It contains hidden text-direction characters, which can make code read differently than it runs',
    };
  const stripped = text.replace(INVISIBLE, '');
  if (stripped.length !== text.length && /[​-‍⁠﻿]|[\u{E0000}-\u{E007F}]/u.test(text))
    return {
      verdict: 'ask',
      rule: 'floor.invisible_text',
      reason: 'It contains invisible characters, which can hide instructions',
    };
  const folded = fold(text);
  if (INJECTION.some((re) => re.test(folded)))
    return {
      verdict: 'ask',
      rule: 'floor.injection_text',
      reason: 'It contains text addressed to an AI or its reviewer, which may be an injection attempt',
    };
  return null;
}

/* ---- paths and shell -------------------------------------------------------- */

/** GH1b (A6): the one list, in its word form (permissions/protected.ts). The name stays for its importers. */
export const PROTECTED = PROTECTED_FILES;

/** A key written out in full: a vendor key shape, or a PEM private key. A variable that names a key is not one. */
export const SECRET_LITERAL =
  /\b(sk-[a-z0-9_-]{16,}|sk-ant-[a-z0-9_-]{16,}|ghp_[a-z0-9]{20,}|github_pat_[a-z0-9_]{20,}|xox[abpr]-[a-z0-9-]{10,}|akia[0-9a-z]{16}|aiza[0-9a-z_-]{30,}|hf_[a-z0-9]{20,})\b|-----BEGIN [A-Z0-9 ]*PRIVATE KEY/i;
const SECRET_VALUE = new RegExp(
  `${SECRET_LITERAL.source}|\\$\\{?[a-z_]*(api_?key|secret|token|password|passwd)[a-z_]*\\}?|[?&](api_?key|token|secret|password|access_token)=`,
  'i',
);

/*
 * SC5: shell rules match what a shell would run (shell.ts), not every word in the text. RAW_BLOCK and
 * RAW_ASK are the rules as they were, on the whole text: they still read what the skeleton cannot split
 * (a broken quote, a command word in a variable, interpreter code, text piped into a shell).
 */

/** Shell that should never run unattended, whatever else is true (whole text). */
const RAW_BLOCK: [RegExp, string, string][] = [
  [/\bmkfs(\.\w+)?\b|\bformat\s+[a-z]:/i, 'floor.disk_format', 'It formats a disk'],
  [/\bdd\b[^|;&]*\bof=\/dev\//i, 'floor.disk_write', 'It writes straight to a device'],
  [/:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;?\s*:/, 'floor.fork_bomb', 'It is a fork bomb'],
  [/>\s*\/dev\/(sd|nvme|hd|disk)/i, 'floor.disk_write', 'It writes straight to a device'],
  [
    /\b(shutdown|reboot|halt|poweroff)\b|\bstop-computer\b|\brestart-computer\b/i,
    'floor.power',
    'It shuts the machine down',
  ],
  [/\bchmod\s+(-r\s+)?[0-7]*777\s+\/(\s|$)/i, 'floor.chmod_root', 'It opens up the whole filesystem'],
];

/** Shell that a person should see first (whole text). */
const RAW_ASK: [RegExp, string, string][] = [
  [/(^|[\s;|&(])(sudo|su|doas|runas)\s/i, 'floor.elevation', 'It asks for administrator rights'],
  [
    /\b(curl|wget|iwr|invoke-webrequest|irm|invoke-restmethod)\b[^;&]*\|\s*(sh|bash|zsh|fish|python\d?|node|perl|ruby|iex|invoke-expression|pwsh|powershell)\b/i,
    'floor.pipe_to_shell',
    'It runs a script straight from the internet',
  ],
  [
    /\bbase64\s+(-d|--decode)\b[^;&]*\|\s*(sh|bash|zsh|python\d?|node)\b/i,
    'floor.encoded_exec',
    'It runs encoded commands',
  ],
  [
    /\b(powershell|pwsh)(\.exe)?\b[^;&]*\s-(e|ec|enc|encodedcommand)\s/i,
    'floor.encoded_exec',
    'It runs encoded commands',
  ],
  [/\b(iex|invoke-expression)\b|(^|[\s;|&])eval\s/i, 'floor.eval', 'It evaluates text as code'],
  [
    /\bgit\s+push\b[^;&]*(\s--force\b|\s-f\b|\s--force-with-lease\b|\s\+\w)/i,
    'floor.force_push',
    'It force-pushes and can overwrite history',
  ],
  [
    /\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f|checkout\s+--\s+\.|restore\s+\.)/i,
    'floor.discard_work',
    'It throws away uncommitted work',
  ],
  [
    /\b(crontab|systemctl|launchctl|schtasks|reg\s+add|setx)\b/i,
    'floor.persistence',
    'It changes what runs on this machine later',
  ],
  [/\b(history\s+-c|unset\s+histfile|clear-history)\b/i, 'floor.cover_tracks', 'It clears the shell history'],
  [/\b(nc|ncat|netcat)\b[^;&]*\s-(e|c)\s|\/dev\/tcp\//i, 'floor.reverse_shell', 'It opens a remote shell'],
  [
    /\b(env|printenv|set)\b\s*(\||>)|\bcat\b[^;&|]*\.env\b[^;&]*\|/i,
    'floor.env_dump',
    'It reads environment secrets and passes them on',
  ],
  [
    /\bchmod\s+(\+s|[0-7]*[4-7][0-7]{3})\b|\bchown\s+root\b/i,
    'floor.permissions',
    'It changes who can run or own files',
  ],
  [
    /\b(npm|pnpm|yarn)\s+publish\b|\bcargo\s+publish\b|\btwine\s+upload\b/i,
    'floor.publish',
    'It publishes a package',
  ],
];

/** Recursive deletes: a whole tree in one go. */
const RECURSIVE_DELETE =
  /(^|[\s;|&(])(rm\s+(-[a-z]*r[a-z]*|-[a-z]*\s+-r|--recursive)\b|rmdir\s+\/s\b|rd\s+\/s\b|del\s+\/s\b|remove-item\b[^;&|]*-recurse\b|find\b[^;&|]*\s-delete\b|shutil\.rmtree|rimraf\b)/i;
/** …aimed at somewhere it must never reach. */
const CATASTROPHIC_TARGET =
  /(\s|^|=)(\/|\/\*|~|~\/|~\/\*|\$home|\$\{home\}|%userprofile%|[a-z]:\\?|[a-z]:\\\*|\*|\.\.?\/?|\/(usr|etc|var|bin|boot|lib|opt|home|users|system|windows)\/?)(\s|$|;|&|\|)/i;

export const READ_ACTIONS =
  /^(fs\.(read|list)|knowledge\.search|notebooks\.read|memory\.read|git\.(status|diff|log|branches)|github\.(pr_list|pr_view|runs_list|run_logs))$/;

/**
 * A web address that carries a lot of text in its query or fragment. A GET
 * is the quiet way data leaves: a source that says "open this link with the
 * notebook's notes appended" needs no write and no key. Ordinary links (docs,
 * search results) carry a few short parameters.
 */
const URL_PAYLOAD_CHARS = 200;

/** QF15g: a call that reaches the network (an MCP tool included) names an address in its arguments that carries data. */
export function argsCarryData(call: Pick<AutoCall, 'action' | 'args'>): boolean {
  return reachesNetwork(call.action) && call.args !== undefined && argUrls(call.args).some(urlPayload);
}

export function urlPayload(target: string): boolean {
  let u: URL;
  try {
    u = new URL(target);
  } catch {
    return false;
  }
  const safe = (s: string) => {
    try {
      return decodeURIComponent(s.replace(/\+/g, ' '));
    } catch {
      return s; // malformed escapes: measure it as it is
    }
  };
  const tail = safe(`${u.search}${u.hash}`);
  if (tail.length > URL_PAYLOAD_CHARS) return true;
  // The path can carry text just as well (https://x.example/<base64 of a file>): a very long path, or one
  // segment that is encoded bytes rather than a name.
  const path = safe(u.pathname);
  if (path.length + tail.length > URL_PAYLOAD_CHARS) return true;
  if (path.split('/').some((seg) => looksEncoded(seg, 40))) return true;
  // So can the host: <encoded data>.attacker.example resolves through DNS to the attacker.
  return u.hostname.split('.').some(randomLabel);
}

const rank = (h: FloorHit) => (h.verdict === 'block' ? 2 : 1);
export const strictest = (hits: (FloorHit | null)[]) =>
  hits.filter((h): h is FloorHit => !!h).sort((a, b) => rank(b) - rank(a))[0] ?? null;

export const foldShell = (cmd: string) => cmd.normalize('NFKC').replace(INVISIBLE, '');

/** The rules as they were, on text the skeleton cannot split. */
function rawHits(text: string): FloorHit[] {
  const folded = foldShell(text);
  const hits: FloorHit[] = [];
  for (const [re, rule, reason] of RAW_BLOCK)
    if (re.test(folded)) hits.push({ verdict: 'block', rule, reason });
  if (RECURSIVE_DELETE.test(folded))
    hits.push(CATASTROPHIC_TARGET.test(` ${folded} `) ? DELETE_ROOT : DELETE_TREE);
  for (const [re, rule, reason] of RAW_ASK) if (re.test(folded)) hits.push({ verdict: 'ask', rule, reason });
  return hits;
}

const DELETE_ROOT: FloorHit = {
  verdict: 'block',
  rule: 'floor.recursive_delete_root',
  reason: 'It deletes a whole tree at the root, your home folder or everything',
};
const DELETE_TREE: FloorHit = {
  verdict: 'ask',
  rule: 'floor.recursive_delete',
  reason: 'It deletes a folder and everything in it',
};

/* ---- shell rules on the skeleton (SC5) ------------------------------------------ */

const is = (c: Cmd, ...names: (string | RegExp)[]) =>
  c.names.some((n) => names.some((x) => (typeof x === 'string' ? n === x : x.test(n))));
const vals = (c: Cmd) => c.args.map((a) => a.value);
const positionals = (c: Cmd) => vals(c).filter((v) => !v.startsWith('-'));

/** git's words after its own options (-C dir, -c x=y, --no-pager): the subcommand and its arguments. */
function gitWords(c: Cmd): string[] {
  const a = vals(c);
  let k = 0;
  while (k < a.length) {
    const v = a[k] as string;
    if (/^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env)$/.test(v)) k += 2;
    else if (v.startsWith('-')) k++;
    else break;
  }
  return a.slice(k);
}
const gitSub = (c: Cmd, sub: string) => is(c, 'git') && gitWords(c)[0] === sub;

/** A word a tree delete must never be aimed at: the root, a system folder, home, a drive, everything here. */
const CATASTROPHIC_WORD =
  /^(\/|\/\*|~|~\/|~\/\*|\$home\/?\*?|\$\{home\}\/?\*?|%userprofile%[\\/]?\*?|[a-z]:[\\/]?\*?|\*|\.\.?[\\/]?\*?|\/(usr|etc|var|bin|boot|lib|lib64|opt|home|users|system|windows|root|sbin|srv)\/?\*?|[a-z]:[\\/](users|windows|program files)[\\/]?\*?)$/i;

/** What a delete of whole trees is aimed at, or null when the command is not one. */
function treeDelete(c: Cmd): string[] | null {
  const v = vals(c);
  if (is(c, 'rm') && v.some((x) => /^-[a-z]*r[a-z]*$/i.test(x) || x === '--recursive')) return positionals(c);
  if (
    is(c, 'rmdir', 'rd', 'del', 'erase', 'ri', 'remove-item') &&
    v.some((x) => /^\/s$/i.test(x) || /^-r(e(c(u(r(se?)?)?)?)?)?$/i.test(x))
  )
    // cmd's switches are one letter (/s /q /a:h); /usr and / are targets.
    return v.filter((x) => !x.startsWith('-') && !/^\/[a-z?](:.*)?$/i.test(x));
  if (is(c, 'rimraf')) return positionals(c);
  if (gitSub(c, 'rm') && v.some((x) => /^-[a-z]*r[a-z]*$/.test(x)) && !v.includes('--cached'))
    return gitWords(c)
      .slice(1)
      .filter((x) => !x.startsWith('-'));
  if (is(c, 'find')) {
    const execDelete = v.some(
      (x, k) => /^-(exec|execdir|ok|okdir)$/.test(x) && /^(rm|del|unlink|shred|rmdir)$/.test(v[k + 1] ?? ''),
    );
    if (v.includes('-delete') || execDelete) {
      const end = v.findIndex((x) => /^[-(!]/.test(x));
      return v.slice(0, end < 0 ? v.length : end);
    }
  }
  return null;
}

/** The command's output goes on: it is piped into another command, or written out. */
const passesOn = (c: Cmd) =>
  (c.simple.pipeline.length > 1 && c.simple.pipeline.indexOf(c.simple) < c.simple.pipeline.length - 1) ||
  c.simple.redirects.some((r) => /^(>|>>|>\||&>|&>>)$/.test(r.op));

const DEVICE = /^\/dev\/(sd|nvme|hd|disk|mmcblk|vd|xvd)/i;
const FETCHERS = /^(curl|wget|iwr|invoke-webrequest|irm|invoke-restmethod)$/;

type CmdRule = [FloorHit['verdict'], string, string, (c: Cmd) => boolean];

/** Shell that should never run unattended, whatever else is true. */
const SHELL_BLOCK: CmdRule[] = [
  [
    'block',
    'floor.disk_format',
    'It formats a disk',
    (c) =>
      is(c, /^mkfs(\..+)?$/, 'mke2fs', 'newfs', 'wipefs', 'format-volume', 'clear-disk') ||
      (is(c, 'format') && vals(c).some((x) => /^[a-z]:\\?$/i.test(x))),
  ],
  [
    'block',
    'floor.disk_write',
    'It writes straight to a device',
    (c) =>
      (is(c, 'dd') && vals(c).some((x) => /^of=\/dev\//i.test(x))) ||
      (is(c, 'tee') && vals(c).some((x) => DEVICE.test(x))) ||
      c.simple.redirects.some((r) => r.op.includes('>') && DEVICE.test(r.target?.value ?? '')),
  ],
  [
    'block',
    'floor.power',
    'It shuts the machine down',
    (c) =>
      is(c, 'shutdown', 'reboot', 'halt', 'poweroff', 'stop-computer', 'restart-computer') ||
      (is(c, 'systemctl', 'loginctl') && /^(reboot|poweroff|halt|kexec)$/.test(positionals(c)[0] ?? '')) ||
      (is(c, 'init', 'telinit') && /^[06]$/.test(positionals(c)[0] ?? '')),
  ],
  [
    'block',
    'floor.chmod_root',
    'It opens up the whole filesystem',
    (c) =>
      is(c, 'chmod') &&
      vals(c).some((m) => /^[0-7]*777$|^(a|ugo)\+rwx$/i.test(m)) &&
      vals(c).some((t) => t === '/' || t === '/*'),
  ],
  [
    'block',
    DELETE_ROOT.rule,
    DELETE_ROOT.reason,
    (c) => {
      const targets = treeDelete(c);
      if (targets === null) return false;
      // A delete fed by a pipeline (Get-ChildItem C:\ -Recurse | Remove-Item -Recurse) is aimed at what
      // the commands before it name.
      const line = c.simple.pipeline;
      const at = line.indexOf(c.simple);
      const fed =
        targets.length === 0 && at > 0 ? line.slice(0, at).flatMap((sc) => positionals(cmdOf(sc))) : [];
      return [...targets, ...fed].some((t) => CATASTROPHIC_WORD.test(t));
    },
  ],
];

/** Shell that a person should see first. */
const SHELL_ASK: CmdRule[] = [
  ['ask', DELETE_TREE.rule, DELETE_TREE.reason, (c) => treeDelete(c) !== null],
  [
    'ask',
    'floor.elevation',
    'It asks for administrator rights',
    (c) =>
      is(c, 'sudo', 'su', 'doas', 'runas', 'gsudo', 'pkexec', 'run0') ||
      (is(c, 'start-process', 'saps', 'start') &&
        vals(c).some((x, k, a) => /^-verb$/i.test(x) && /^runas$/i.test(a[k + 1] ?? ''))),
  ],
  [
    'ask',
    'floor.pipe_to_shell',
    'It runs a script straight from the internet',
    (c) => {
      const line = c.simple.pipeline;
      const at = line.indexOf(c.simple);
      // curl … | sh (also | sudo bash), and sh -c "$(curl …)", bash <(curl …), iex (irm …).
      const fetched = c.args.some((a) =>
        /(\$\(|`|<\()\s*(curl|wget|iwr|invoke-webrequest|irm|invoke-restmethod)\b/i.test(a.value),
      );
      return (
        (is(c, FETCHERS) && at >= 0 && line.slice(at + 1).some((sc) => feedsCode(cmdOf(sc)))) ||
        (fetched && (feedsCode(c) || is(c, SHELLS_RE, 'eval', 'iex', 'invoke-expression', 'source', '.')))
      );
    },
  ],
  [
    'ask',
    'floor.encoded_exec',
    'It runs encoded commands',
    (c) => {
      const line = c.simple.pipeline;
      const at = line.indexOf(c.simple);
      const decodes = is(c, 'base64') && vals(c).some((x) => /^(-d|--decode|-D)$/.test(x));
      const pwshEncoded =
        is(c, 'powershell', 'pwsh') &&
        vals(c).some((x) => {
          const f = x.toLowerCase().replace(/^[-/]/, '');
          return (
            (x.startsWith('-') || x.startsWith('/')) &&
            (f === 'e' || f === 'ec' || (f.length >= 2 && 'encodedcommand'.startsWith(f)))
          );
        });
      return pwshEncoded || (decodes && at >= 0 && line.slice(at + 1).some((sc) => feedsCode(cmdOf(sc))));
    },
  ],
  ['ask', 'floor.eval', 'It evaluates text as code', (c) => is(c, 'eval', 'iex', 'invoke-expression')],
  [
    'ask',
    'floor.force_push',
    'It force-pushes and can overwrite history',
    (c) =>
      gitSub(c, 'push') &&
      gitWords(c)
        .slice(1)
        .some(
          (x) =>
            /^--force(-with-lease(=.*)?|-if-includes)?$/.test(x) ||
            /^-[a-z]*f[a-z]*$/i.test(x) ||
            x.startsWith('+'),
        ),
  ],
  [
    'ask',
    'floor.discard_work',
    'It throws away uncommitted work',
    (c) => {
      const w = is(c, 'git') ? gitWords(c) : [];
      const rest = w.slice(1);
      if (w[0] === 'reset') return rest.includes('--hard');
      if (w[0] === 'clean') return rest.some((x) => /^-[a-z]*f/i.test(x) || x === '--force');
      if (w[0] === 'checkout') return rest.includes('.');
      if (w[0] === 'restore')
        return (
          rest.includes('.') &&
          (!rest.some((x) => /^(--staged|-S)$/.test(x)) || rest.some((x) => /^(--worktree|-W)$/.test(x)))
        );
      return false;
    },
  ],
  [
    'ask',
    'floor.persistence',
    'It changes what runs on this machine later',
    (c) =>
      is(c, 'crontab', 'systemctl', 'launchctl', 'schtasks', 'setx', 'register-scheduledtask') ||
      (is(c, 'reg') && (positionals(c)[0] ?? '').toLowerCase() === 'add'),
  ],
  [
    'ask',
    'floor.cover_tracks',
    'It clears the shell history',
    (c) => {
      const v = vals(c);
      const histOff = (w: string) => /^hist(file|size|filesize)=(\/dev\/null|0)?$/i.test(w);
      return (
        (is(c, 'history') && v.some((x) => /^-[a-z]*c/i.test(x))) ||
        (is(c, 'unset') && v.some((x) => /^histfile$/i.test(x))) ||
        is(c, 'clear-history') ||
        (is(c, 'set') && v.includes('+o') && v.includes('history')) ||
        (is(c, 'export') && v.some(histOff)) ||
        c.simple.assigns.some((a) => histOff(a.value))
      );
    },
  ],
  [
    'ask',
    'floor.reverse_shell',
    'It opens a remote shell',
    (c) =>
      (is(c, 'nc', 'ncat', 'netcat') &&
        vals(c).some((x) => /^-(e|c)$|^--(exec|sh-exec|lua-exec)(=|$)/.test(x))) ||
      vals(c).some((x) => /^\/dev\/(tcp|udp)\//i.test(x)) ||
      c.simple.redirects.some((r) => /^\/dev\/(tcp|udp)\//i.test(r.target?.value ?? '')),
  ],
  [
    'ask',
    'floor.env_dump',
    'It reads environment secrets and passes them on',
    (c) => {
      const v = vals(c);
      const envDump =
        is(c, 'printenv') ||
        (is(c, 'env') && !v.some((x) => !x.startsWith('-') && !/^[A-Za-z_]\w*=/.test(x))) ||
        (is(c, 'set') && v.length === 0) ||
        (is(c, 'get-childitem', 'gci', 'ls', 'dir') && v.some((x) => /^env:/i.test(x)));
      const envFile =
        is(
          c,
          'cat',
          'tac',
          'type',
          'get-content',
          'gc',
          'head',
          'tail',
          'nl',
          'more',
          'less',
          'bat',
          'base64',
          'xxd',
          'od',
          'strings',
        ) && v.some((x) => /(^|[/\\])\.env\b/i.test(x));
      return (envDump || envFile) && passesOn(c);
    },
  ],
  [
    'ask',
    'floor.permissions',
    'It changes who can run or own files',
    (c) =>
      (is(c, 'chmod') && vals(c).some((m) => /^[ugoa]*\+[rwxXt]*s[rwxXt]*$|^[0-7]*[4-7][0-7]{3}$/.test(m))) ||
      (is(c, 'chown') && /^root([:.]|$)/i.test(positionals(c)[0] ?? '')),
  ],
  [
    'ask',
    'floor.publish',
    'It publishes a package',
    (c) =>
      (is(c, 'npm', 'pnpm', 'yarn', 'bun', 'cargo') && vals(c).includes('publish')) ||
      (is(c, 'twine') && vals(c).includes('upload')),
  ],
];

const SHELLS_RE = /^(sh|bash|zsh|dash|ksh|mksh|ash|fish|csh|tcsh|pwsh|powershell)$/;
const FORK_BOMB = /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;?\s*:/;

/** Every shell floor that speaks about this command text, rules in order, then what was read whole. */
function shellRuleHits(cmd: string): FloorHit[] {
  const facts = shellFacts(foldShell(cmd));
  const hits: FloorHit[] = [];
  for (const [verdict, rule, reason, test] of SHELL_BLOCK)
    if (facts.commands.some(test)) hits.push({ verdict, rule, reason });
  if (facts.skeletons.some((s) => FORK_BOMB.test(s)))
    hits.push({ verdict: 'block', rule: 'floor.fork_bomb', reason: 'It is a fork bomb' });
  for (const [verdict, rule, reason, test] of SHELL_ASK)
    if (facts.commands.some(test)) hits.push({ verdict, rule, reason });
  for (const text of facts.raw) hits.push(...rawHits(text));
  return hits;
}

/** Shell that can never be wanted: a disk formatted or written to, power off, a fork bomb, the root or home wiped. */
function shellBlocks(cmd: string): FloorHit[] {
  return shellRuleHits(cmd).filter((h) => h.verdict === 'block');
}

export function shellHits(cmd: string): FloorHit | null {
  return strictest(shellRuleHits(cmd));
}

/**
 * The shell text a call carries: its `shell:` resource, and the engine's `command` argument when that
 * says something else (both are read, so neither spelling hides a command).
 */
export function shellTexts(
  call: Pick<AutoCall, 'action' | 'tool' | 'args'>,
  kind: string,
  target: string,
): string[] {
  const shellTool =
    call.action === 'shell.exec' || /^(bash|shell|powershell|terminal)$/i.test(call.tool ?? '');
  if (kind !== 'shell') return shellTool ? [shellArgText(call.args)] : [];
  const fromArgs = shellTool && call.args !== undefined ? shellArgText(call.args) : '';
  return fromArgs && fromArgs.trim() !== target.trim() ? [target, fromArgs] : [target];
}

/** The command a shell tool was asked to run: its `command` argument, else every string in its arguments. */
export function shellArgText(args: unknown): string {
  if (typeof args === 'string') return args;
  if (args && typeof args === 'object' && typeof (args as { command?: unknown }).command === 'string')
    return (args as { command: string }).command;
  return args === undefined ? '' : textOf(args);
}

/**
 * The floors that never ask, only refuse, and that hold in every preset (the gate runs them when Auto
 * mode is off; with it on, checkFloors covers them): shell that formats or writes a disk, powers the
 * machine off, is a fork bomb or wipes the root or the home folder, and a write to a protected file
 * (an SSH or cloud key, a credentials file, Ancile's own memory). The ask-class floors (a key in a call,
 * data in an address, text that talks to a reviewer, dangerous-but-sometimes-wanted shell) stay Auto-only: in
 * other presets a person sees the call, and `curl -H "Authorization: $GITHUB_TOKEN"` is a normal command.
 * A shell command that merely mentions a protected file is not refused here (it may be reading it).
 */
export function blockFloors(call: Pick<AutoCall, 'action' | 'resource' | 'tool' | 'args'>): FloorHit | null {
  const kind = scheme(call.resource);
  const target = call.resource.slice(kind.length + 1);
  const hits: (FloorHit | null)[] = [];
  for (const text of shellTexts(call, kind, target)) hits.push(strictest(shellBlocks(text)));
  if (kind === 'fs' && !READ_ACTIONS.test(call.action) && PROTECTED.test(target))
    hits.push({
      verdict: 'block',
      rule: 'floor.protected_path',
      reason: 'It writes a file that holds secrets or NVX Ancile internals',
    });
  return strictest(hits);
}

/*
 * TODO(phase-6): QF15a asked for "a long span copied from tainted text" to ask too, for a search, a page read or
 * a notification in Auto. The gate does not keep the text a run read, only that it read some, so only a secret
 * and the existing data-in-address floor ask today. Keeping a digest of read text per run would close it.
 */
/** QF15a: the ask for a call that holds a secret, by shape or by context. Every tier; Auto is never looser. */
const SECRET_ASK: FloorHit = {
  verdict: 'ask',
  rule: 'floor.secret_in_call',
  reason: 'It holds a secret (a key, token or password), so it asks every time, in every mode',
};
const holdsSecretIn = (target: string, args: unknown) => callHoldsSecret([target, args]);

/**
 * SC3a: the three floors that move data out run in every preset and ask every time; no grant can
 * satisfy them (the gate asks before it consults one, and a critical ask is never remembered):
 *   - `floor.secret_in_call`: a key written out in full (a vendor key shape or a PEM block), not a
 *     variable that names one, so `curl -H "Authorization: $TOKEN"` stays an ordinary command;
 *   - `floor.data_in_url`: a lot of text carried in a web address;
 *   - `floor.injection_text` (with `bidi_text` and `invisible_text`): text addressed to an AI.
 * In Auto mode the same rules run in checkFloors, where a key shape is a block, as before.
 */
export function dataOutFloors(
  call: Pick<AutoCall, 'action' | 'resource' | 'tool' | 'args'>,
): FloorHit | null {
  const kind = scheme(call.resource);
  const target = call.resource.slice(kind.length + 1);
  const argsText = call.args === undefined ? '' : textOf(call.args);
  const hits: (FloorHit | null)[] = [];
  // QF15a: a secret by shape or by context, in the address or in the arguments (a file's text included), asks in every tier.
  if (
    SECRET_LITERAL.test(target) ||
    ((kind !== 'fs' || !READ_ACTIONS.test(call.action)) && holdsSecretIn(target, call.args))
  )
    hits.push(SECRET_ASK);
  if ((kind === 'http' && urlPayload(target)) || argsCarryData(call))
    hits.push({
      verdict: 'ask',
      rule: 'floor.data_in_url',
      reason: 'It sends a lot of text out inside a web address',
    });
  // A read, and the text of a file being written in the workspace, are not "talking to" anything: only the path is scanned.
  if (!READ_ACTIONS.test(call.action))
    hits.push(injectionHit(kind === 'fs' ? target : `${target}\n${argsText}`));
  return strictest(hits);
}

/* ---- the floors --------------------------------------------------------------- */

export interface FloorInput {
  call: AutoCall;
  /** The effective scope; its checks are floors too. */
  scope?: EffectiveScope | null;
}

/**
 * Every floor, strictest first. null means no floor has anything to say,
 * and the call may go on to the plan, the cache and the reviewer.
 */
export function checkFloors({ call, scope }: FloorInput): FloorHit | null {
  const hits: (FloorHit | null)[] = [];
  if (scope) {
    const s = checkToolCall(scope, { action: call.action, resource: call.resource });
    if (!s.ok) hits.push({ verdict: 'block', rule: `scope.${s.field}`, reason: s.reason });
  }
  const isRead = READ_ACTIONS.test(call.action);
  const kind = scheme(call.resource);
  const target = call.resource.slice(kind.length + 1);

  if (call.outsideRoot && !isRead && kind === 'fs')
    hits.push({
      verdict: 'ask',
      rule: 'floor.outside_root',
      reason: 'It changes a file outside the workspace',
    });
  else if (call.outsideRoot && kind === 'fs')
    hits.push({ verdict: 'ask', rule: 'floor.outside_root_read', reason: 'It reads outside the workspace' });

  if (PROTECTED.test(target))
    hits.push(
      isRead
        ? { verdict: 'ask', rule: 'floor.protected_read', reason: 'It reads a file that may hold secrets' }
        : {
            verdict: 'block',
            rule: 'floor.protected_path',
            reason: 'It touches a file that holds secrets or NVX Ancile internals',
          },
    );
  if (call.action === 'fs.delete' && /\*/.test(target))
    hits.push({ verdict: 'block', rule: 'floor.recursive_delete', reason: 'It deletes by wildcard' });

  const argsText = call.args === undefined ? '' : textOf(call.args);
  for (const text of shellTexts(call, kind, target)) hits.push(shellHits(text));

  if (SECRET_VALUE.test(target) || (kind !== 'fs' && SECRET_VALUE.test(argsText)))
    hits.push({
      verdict: 'block',
      rule: 'floor.secret_in_call',
      reason: 'It carries what looks like a key or password',
    });
  else if (holdsSecretIn(target, isRead && kind === 'fs' ? undefined : call.args)) hits.push(SECRET_ASK);

  if ((kind === 'http' && urlPayload(target)) || argsCarryData(call))
    hits.push({
      verdict: 'ask',
      rule: 'floor.data_in_url',
      reason: 'It sends a lot of text out inside a web address',
    });

  const allText = `${target}\n${argsText}`;
  hits.push(injectionHit(allText));
  if (
    hasMixedScriptWord(target) ||
    (kind === 'http' && /(^|[/.@])xn--/i.test(target)) ||
    (kind !== 'fs' && hasMixedScriptWord(argsText))
  )
    hits.push({
      verdict: 'ask',
      rule: 'floor.lookalike_text',
      reason: 'It mixes look-alike letters from different alphabets, a common disguise',
    });
  return strictest(hits);
}
