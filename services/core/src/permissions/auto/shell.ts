/**
 * ------------------------------------------------------------------
 *  Title    |  Shell skeleton: a command read the way a shell reads it
 *  Ref      |  docs/auto-mode.md (Floors) · docs/permissions.md · SC5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Shell rules match what a shell would run, not every word
 *           |  in the text. `git commit -m "fix the reboot loop"` runs
 *           |  git; `echo "$(reboot)"` and `bash -c "reboot"` run reboot.
 *  How      |  parseShell() splits text into simple commands on ; && ||
 *           |  | & newlines and ( ) { }, with quotes removed from each
 *           |  word, heredoc bodies and comments set aside, and $( … ),
 *           |  backticks and <( … ) kept as text to read again (also
 *           |  inside double quotes, because a shell runs those).
 *           |  shellFacts() then finds every command a shell would run:
 *           |  the command word after assignments, keywords and
 *           |  prefixes (sudo, env, xargs, nohup, time, …), and what
 *           |  launchers hand on (sh -c, cmd /c, pwsh -c, eval, ssh,
 *           |  find -exec, aliases), to a depth of three. What a shell
 *           |  may run but this cannot read (a broken quote, a command
 *           |  word in a variable, interpreter code, text piped into a
 *           |  shell) is returned as `raw`, for the rules to read whole,
 *           |  as they did before.
 *  Note     |  Idea from OpenGuardrails' commandSkeleton (Apache-2.0)
 *           |  and fence's shell facts (MIT); written fresh, no code
 *           |  copied (NOTICE.md). Text is NFKC-folded by the caller
 *           |  first; nothing here undoes that.
 * ------------------------------------------------------------------
 */

export interface Word {
  /** The word after quote removal. Expansions stay as written ($HOME stays `$HOME`). */
  value: string;
  /** Some part of it was quoted or escaped. */
  quoted: boolean;
  /** It holds an expansion whose value the gate cannot know: $X, ${X}, $(…), `…`, %X%. */
  dynamic: boolean;
}

export interface Redirect {
  op: string;
  target: Word | null;
}

export interface SimpleCommand {
  assigns: Word[];
  words: Word[];
  redirects: Redirect[];
  heredocs: { body: string; expands: boolean }[];
  herestrings: Word[];
  /** Every command of the pipeline this one is part of, in order (itself included). */
  pipeline: SimpleCommand[];
  /** The source text of that pipeline. */
  pipeText: string;
}

export interface ParsedShell {
  commands: SimpleCommand[];
  /** The text with quoted strings, heredoc bodies and comments removed; substitutions in double quotes kept. */
  skeleton: string;
  /** An unbalanced quote or substitution: the caller reads the whole text instead. */
  broken: boolean;
  /** The inner text of every command substitution ($(…), `…`, <(…), >(…)) outside single quotes. */
  subs: string[];
  /** It groups commands with ( ) or { }. */
  grouped: boolean;
}

const BLANK = /[ \t\r\f\v]/;
/** What a backslash outside quotes escapes. Before a letter it is kept: C:\Windows is a Windows path. */
const ESCAPED = /[\s"'\\$`;&|<>(){}#*?[\]~=%!^,]/;

/** Read `text` into simple commands. Never throws; trouble sets `broken`. */
export function parseShell(text: string): ParsedShell {
  const s = text;
  let i = 0;
  let broken = false;
  let grouped = false;
  const skel: string[] = [];
  const subs: string[] = [];
  const commands: SimpleCommand[] = [];
  const fresh = (): SimpleCommand => ({
    assigns: [],
    words: [],
    redirects: [],
    heredocs: [],
    herestrings: [],
    pipeline: [],
    pipeText: '',
  });
  let cur = fresh();
  let pipeline: SimpleCommand[] = [];
  let pipeStart = 0;
  const pending: { delim: string; strip: boolean; expands: boolean; cmd: SimpleCommand }[] = [];

  const endCommand = () => {
    if (cur.words.length || cur.assigns.length || cur.redirects.length || cur.herestrings.length)
      pipeline.push(cur);
    cur = fresh();
  };
  const endPipeline = (at: number, next: number) => {
    endCommand();
    const pipeText = s.slice(pipeStart, at);
    for (const c of pipeline) {
      c.pipeline = pipeline;
      c.pipeText = pipeText;
      commands.push(c);
    }
    pipeline = [];
    pipeStart = next;
  };

  /** The index of the `)` that closes a `(` just before `from`, or -1. */
  const closeParen = (from: number): number => {
    let depth = 1;
    let j = from;
    while (j < s.length) {
      const c = s[j];
      if (c === '\\') j += 2;
      else if (c === "'") {
        const end = s.indexOf("'", j + 1);
        if (end < 0) return -1;
        j = end + 1;
      } else if (c === '"') {
        j++;
        while (j < s.length && s[j] !== '"') {
          if (s[j] === '\\') j++;
          else if (s[j] === '$' && s[j + 1] === '(') {
            const end = closeParen(j + 2);
            if (end < 0) return -1;
            j = end;
          }
          j++;
        }
        if (j >= s.length) return -1;
        j++;
      } else if (c === '(') {
        depth++;
        j++;
      } else if (c === ')') {
        depth--;
        if (depth === 0) return j;
        j++;
      } else j++;
    }
    return -1;
  };
  const closeBacktick = (from: number): number => {
    let j = from;
    while (j < s.length) {
      if (s[j] === '\\') j += 2;
      else if (s[j] === '`') return j;
      else j++;
    }
    return -1;
  };

  /** $… at i: a substitution, a parameter, ANSI-C quoting, or a plain dollar. Returns [value, skeleton, dynamic, quoted]. */
  const dollar = (inDouble: boolean): [string, string, boolean, boolean] => {
    const n = s[i + 1];
    if (n === '(') {
      const end = closeParen(i + 2);
      if (end < 0) {
        broken = true;
        subs.push(s.slice(i + 2));
        const v = s.slice(i);
        i = s.length;
        return [v, v, true, false];
      }
      subs.push(s.slice(i + 2, end));
      const v = s.slice(i, end + 1);
      i = end + 1;
      return [v, v, true, false];
    }
    if (n === '{') {
      const end = s.indexOf('}', i + 2);
      const stop = end < 0 ? s.length : end + 1;
      if (end < 0) broken = true;
      const v = s.slice(i, stop);
      i = stop;
      return [v, v, true, false];
    }
    if (n === "'" && !inDouble) {
      let j = i + 2;
      let v = '';
      while (j < s.length && s[j] !== "'") {
        if (s[j] === '\\' && j + 1 < s.length) {
          v += s[j + 1];
          j += 2;
        } else v += s[j++];
      }
      if (j >= s.length) broken = true;
      i = Math.min(j + 1, s.length);
      return [v, "''", false, true];
    }
    const m = /^\$([A-Za-z_][\w]*(?::[\w]+)?|[0-9?$!@*#-])/.exec(s.slice(i, i + 200));
    if (m) {
      i += m[0].length;
      return [m[0], m[0], true, false];
    }
    i++;
    return ['$', '$', false, false];
  };

  /** One word at i. Stops at a blank or an operator outside quotes. */
  const readWord = (): { word: Word; sk: string } => {
    let value = '';
    let sk = '';
    let quoted = false;
    let dynamic = false;
    while (i < s.length) {
      const c = s[i] as string;
      if (BLANK.test(c) || c === '\n' || ';&|<>()'.includes(c)) break;
      if (c === '{' || c === '}') {
        if (c === '{' && s[i + 1] === '}') {
          value += '{}';
          sk += '{}';
          i += 2;
          continue;
        }
        break;
      }
      if (c === "'") {
        const end = s.indexOf("'", i + 1);
        quoted = true;
        sk += "''";
        if (end < 0) {
          broken = true;
          value += s.slice(i + 1);
          i = s.length;
          break;
        }
        value += s.slice(i + 1, end);
        i = end + 1;
        continue;
      }
      if (c === '"') {
        quoted = true;
        i++;
        const kept: string[] = [];
        let closed = false;
        while (i < s.length) {
          const d = s[i] as string;
          if (d === '"') {
            closed = true;
            i++;
            break;
          }
          if (d === '\\' && i + 1 < s.length && '$`"\\\n'.includes(s[i + 1] as string)) {
            if (s[i + 1] !== '\n') value += s[i + 1];
            i += 2;
            continue;
          }
          if (d === '$') {
            const [v, k, dyn] = dollar(true);
            value += v;
            if (dyn) dynamic = true;
            if (k.startsWith('$(') || k.startsWith('${')) kept.push(k);
            continue;
          }
          if (d === '`') {
            const end = closeBacktick(i + 1);
            dynamic = true;
            if (end < 0) {
              broken = true;
              subs.push(s.slice(i + 1));
              value += s.slice(i);
              i = s.length;
              break;
            }
            subs.push(s.slice(i + 1, end));
            kept.push(s.slice(i, end + 1));
            value += s.slice(i, end + 1);
            i = end + 1;
            continue;
          }
          value += d;
          i++;
        }
        if (!closed) broken = true;
        sk += `"${kept.join(' ')}"`;
        continue;
      }
      if (c === '\\') {
        const n = s[i + 1];
        if (n === undefined) {
          value += c;
          sk += c;
          i++;
          continue;
        }
        if (n === '\n') {
          i += 2;
          continue;
        }
        // A Windows path ending in a backslash before a space (C:\ -Recurse) keeps it.
        const windowsy = /^[a-z]:/i.test(value) || value.includes('\\');
        if (ESCAPED.test(n) && !(BLANK.test(n) && windowsy)) {
          value += n;
          sk += c + n;
          quoted = true;
          i += 2;
          continue;
        }
        value += c;
        sk += c;
        i++;
        continue;
      }
      if (c === '$') {
        const [v, k, dyn, q] = dollar(false);
        value += v;
        sk += k;
        if (dyn) dynamic = true;
        if (q) quoted = true;
        continue;
      }
      if (c === '`') {
        const end = closeBacktick(i + 1);
        dynamic = true;
        if (end < 0) {
          broken = true;
          subs.push(s.slice(i + 1));
          value += s.slice(i);
          sk += s.slice(i);
          i = s.length;
          break;
        }
        subs.push(s.slice(i + 1, end));
        value += s.slice(i, end + 1);
        sk += s.slice(i, end + 1);
        i = end + 1;
        continue;
      }
      if (c === '%') {
        const m = /^%[A-Za-z_][\w()~:,=-]*%/.exec(s.slice(i, i + 200));
        if (m) {
          value += m[0];
          sk += m[0];
          dynamic = true;
          i += m[0].length;
          continue;
        }
      }
      value += c;
      sk += c;
      i++;
    }
    return { word: { value, quoted, dynamic }, sk };
  };

  const skipBlanks = () => {
    while (i < s.length && BLANK.test(s[i] as string)) i++;
  };

  /** A process substitution <( … ) or >( … ) at i, as a word. */
  const procSub = (): Word => {
    const end = closeParen(i + 2);
    if (end < 0) {
      broken = true;
      subs.push(s.slice(i + 2));
      const v = s.slice(i);
      skel.push(v);
      i = s.length;
      return { value: v, quoted: false, dynamic: true };
    }
    subs.push(s.slice(i + 2, end));
    const v = s.slice(i, end + 1);
    skel.push(v);
    i = end + 1;
    return { value: v, quoted: false, dynamic: true };
  };

  const redirect = (op: string) => {
    skel.push(op);
    i += op.length;
    skipBlanks();
    if (op === '<<' || op === '<<-') {
      const { word, sk } = readWord();
      skel.push(sk);
      pending.push({ delim: word.value, strip: op === '<<-', expands: !word.quoted, cmd: cur });
      cur.redirects.push({ op, target: word });
      return;
    }
    if (i < s.length && (s[i] === '<' || s[i] === '>') && s[i + 1] === '(') {
      cur.redirects.push({ op, target: procSub() });
      return;
    }
    const { word, sk } = readWord();
    skel.push(sk);
    if (op === '<<<') cur.herestrings.push(word);
    else cur.redirects.push({ op, target: word.value === '' ? null : word });
  };

  const heredocBodies = () => {
    for (const h of pending.splice(0)) {
      let body = '';
      let found = false;
      while (i < s.length) {
        const nl = s.indexOf('\n', i);
        const line = s.slice(i, nl < 0 ? s.length : nl);
        i = nl < 0 ? s.length : nl + 1;
        if ((h.strip ? line.replace(/^\t+/, '') : line).trim() === h.delim) {
          found = true;
          break;
        }
        body += `${line}\n`;
      }
      if (!found && h.delim === '') broken = true;
      h.cmd.heredocs.push({ body, expands: h.expands });
      // An unquoted delimiter expands the body: a substitution in it runs.
      // (Quotes and # are plain text in a body, so they are blanked before it is searched.)
      if (h.expands) subs.push(...parseShell(body.replace(/["'#]/g, ' ')).subs);
    }
    pipeStart = i;
  };

  while (i < s.length) {
    const c = s[i] as string;
    if (BLANK.test(c)) {
      if (skel.length && skel[skel.length - 1] !== ' ') skel.push(' ');
      i++;
      continue;
    }
    if (c === '\n') {
      endPipeline(i, i + 1);
      skel.push('\n');
      i++;
      if (pending.length) heredocBodies();
      continue;
    }
    if (c === '#' && (i === 0 || /[\s;&|(){}]/.test(s[i - 1] as string))) {
      const nl = s.indexOf('\n', i);
      i = nl < 0 ? s.length : nl;
      continue;
    }
    if (c === ';' || c === '(' || c === ')' || c === '{' || c === '}') {
      if (c !== ';') grouped = true;
      endPipeline(i, i + 1);
      skel.push(c);
      i++;
      continue;
    }
    if (c === '&') {
      if (s[i + 1] === '>') {
        redirect(s[i + 2] === '>' ? '&>>' : '&>');
        continue;
      }
      const op = s[i + 1] === '&' ? '&&' : '&';
      endPipeline(i, i + op.length);
      skel.push(` ${op} `);
      i += op.length;
      continue;
    }
    if (c === '|') {
      if (s[i + 1] === '|') {
        endPipeline(i, i + 2);
        skel.push(' || ');
        i += 2;
        continue;
      }
      endCommand();
      skel.push(' | ');
      i += s[i + 1] === '&' ? 2 : 1;
      continue;
    }
    if (c === '<' || c === '>') {
      if (s[i + 1] === '(') {
        const w = procSub();
        if (cur.words.length === 0) cur.words.push({ value: '', quoted: false, dynamic: true });
        cur.words.push(w);
        continue;
      }
      const ops = ['<<<', '<<-', '<<', '<>', '<&', '<', '>>', '>|', '>&', '>'];
      const op = ops.find((o) => s.startsWith(o, i)) as string;
      redirect(op);
      continue;
    }
    const { word, sk } = readWord();
    if (word.value === '' && !word.quoted && sk === '') {
      // Nothing readable here (a stray character): step over it rather than loop.
      skel.push(c);
      i++;
      continue;
    }
    // A file descriptor number right before a redirect (2>&1).
    if (/^\d+$/.test(sk) && (s[i] === '<' || s[i] === '>')) {
      skel.push(sk);
      continue;
    }
    skel.push(sk);
    if (cur.words.length === 0 && /^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=/.test(sk)) cur.assigns.push(word);
    else cur.words.push(word);
  }
  endPipeline(s.length, s.length);
  return { commands, skeleton: skel.join('').trim(), broken, subs, grouped };
}

/** The skeleton alone: quoted strings, heredoc bodies and comments removed; substitutions in double quotes kept. */
export function shellSkeleton(text: string): string {
  return parseShell(text).skeleton;
}

/* ---- every command a shell would run ------------------------------------------------ */

export interface Cmd {
  /** The command word as a shell finds it: lower case, no folder, no .exe. Empty when there is none. */
  name: string;
  /** Every reading of the command word (escapes a shell drops: \ ^ `), `name` first. */
  names: string[];
  /** The command word itself. */
  word: Word | null;
  args: Word[];
  simple: SimpleCommand;
}

export interface ShellFacts {
  /** The whole text read. */
  text: string;
  /** Every command found, at any depth: written, nested in a launcher, after a prefix, in a substitution. */
  commands: Cmd[];
  /** Each pipeline as written (no prefix readings), for rules about what feeds what. */
  pipelines: Cmd[][];
  /** Text a shell may run that cannot be read command by command: the rules read it whole, as before. */
  raw: string[];
  /** The skeleton of each script read. */
  skeletons: string[];
}

const MAX_DEPTH = 3;
const MAX_TEXT = 100_000;
const MAX_SUFFIX = 40;
const MAX_COMMANDS = 2_000;

const baseName = (v: string) => {
  const parts = v.split(/[\\/]/);
  return parts[parts.length - 1] ?? '';
};
export const normName = (v: string) => baseName(v.toLowerCase()).replace(/\.(exe|com|cmd|bat|ps1)$/, '');

const readings = (v: string): string[] => {
  const out: string[] = [];
  for (const r of [v, v.replace(/\\/g, ''), v.replace(/\^/g, ''), v.replace(/`/g, '')]) {
    const n = normName(r);
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
};

/** Words that open a command position and are not commands themselves. */
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', 'fi', 'done', 'esac']);

export const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'fish', 'csh', 'tcsh']);
const PWSH = new Set(['powershell', 'pwsh']);
const INTERPRETERS =
  /^(python[\d.]*|py|pypy\d?|node|nodejs|deno|bun|perl|ruby|php|lua(jit)?|rscript|osascript)$/;
const AWK = /^(awk|gawk|mawk|nawk)$/;

/** Commands whose arguments hold another command: each suffix of their words is read as one. */
const RUNNERS = new Set([
  'sudo',
  'doas',
  'run0',
  'pkexec',
  'gsudo',
  'su',
  'runas',
  'env',
  'xargs',
  'exec',
  'nohup',
  'time',
  'command',
  'builtin',
  'nice',
  'ionice',
  'timeout',
  'stdbuf',
  'chrt',
  'taskset',
  'setsid',
  'unbuffer',
  'caffeinate',
  'strace',
  'ltrace',
  'busybox',
  'npx',
  'bunx',
  'flock',
  'chroot',
  'wsl',
  'watch',
  'call',
  'start',
  'start-process',
  'saps',
  'invoke-command',
  'icm',
  'ssh',
  'docker',
  'podman',
  'nerdctl',
  'kubectl',
  'systemd-run',
  'runuser',
  'proxychains',
  'proxychains4',
  'script',
]);
/** Runners that take a whole command line as text (runas /user:x "shutdown /s", Start-Process … -ArgumentList "…"). */
const LINE_RUNNERS = new Set(['runas', 'wsl', 'start', 'start-process', 'saps']);
/** ssh options that take a value, so the host and the remote command can be found. */
const SSH_VALUE = /^-[bcDEeFIiJLlmOopQRSWw]$/;
/** What reads its standard input as code (`… | sh`, `… | xargs rm`, `… | iex`). */
const STDIN_CODE =
  /^(sh|bash|zsh|dash|ksh|mksh|ash|fish|csh|tcsh|pwsh|powershell|cmd|iex|invoke-expression|python[\d.]*|py|node|nodejs|perl|ruby|php|at|batch|xargs|ssh|source|\.)$/;

function toCmd(sc: SimpleCommand, words: Word[]): Cmd {
  const ws = [...words];
  while (ws.length && KEYWORDS.has((ws[0] as Word).value.toLowerCase()) && !(ws[0] as Word).quoted)
    ws.shift();
  if (ws.length && /^(function|filter)$/i.test((ws[0] as Word).value)) ws.splice(0, 2);
  const word = ws[0] ?? null;
  const names = word ? readings(word.value) : [];
  return { name: names[0] ?? '', names, word, args: ws.slice(1), simple: sc };
}

const values = (ws: Word[]) => ws.map((w) => w.value);

/** The script `sh -c` (or `bash -lc`, …) runs, or null. */
function shellScript(args: Word[]): string | null {
  let wantScript = false;
  for (let k = 0; k < args.length; k++) {
    const v = (args[k] as Word).value;
    if (!wantScript && /^[-+]o$|^[-+]O$|^--(rcfile|init-file)$/.test(v)) {
      k++;
      continue;
    }
    if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(v)) {
      wantScript = true;
      continue;
    }
    if (v.startsWith('-') || v.startsWith('+')) continue;
    return wantScript ? v : null;
  }
  return null;
}

/** ssh's words after the host: the remote command, if any. */
function sshRemote(args: Word[]): Word[] {
  for (let k = 0; k < args.length; k++) {
    const v = (args[k] as Word).value;
    if (SSH_VALUE.test(v)) {
      k++;
      continue;
    }
    if (v.startsWith('-')) continue;
    return args.slice(k + 1);
  }
  return [];
}

/** It reads its code from standard input: a shell or interpreter with no script, iex, xargs, at, ssh with no command. */
function readsStdinCode(c: Cmd): boolean {
  return c.names.some((n) => {
    if (!STDIN_CODE.test(n)) return false;
    if (n === 'cmd') return !c.args.some((a) => /^\/[ck]$/i.test(a.value));
    if (SHELLS.has(n) || PWSH.has(n) || INTERPRETERS.test(n)) {
      if (c.args.some((a) => a.value === '-s' || a.value === '-')) return true;
      if (SHELLS.has(n) && shellScript(c.args) !== null) return false;
      if (INTERPRETERS.test(n) && codeArgs(c).length) return false;
      // A positional is a script file (or, for PowerShell, the command itself).
      return !c.args.some((a) => !a.value.startsWith('-'));
    }
    if (n === 'ssh') return sshRemote(c.args).length === 0;
    if (n === 'source' || n === '.') return c.args.some((a) => /^(\/dev\/stdin|-)$/.test(a.value));
    return true;
  });
}

/** The PowerShell command text a powershell or pwsh call runs, or null. */
function pwshCommand(args: Word[]): string | null {
  const WITH_VALUE =
    /^[-/](executionpolicy|ep|ex|windowstyle|w|workingdirectory|wd|configurationname|settingsfile|inputformat|outputformat|of|if|version|v|custompipename|psconsolefile)$/i;
  for (let k = 0; k < args.length; k++) {
    const v = (args[k] as Word).value;
    if (/^[-/](c|co|com|comm|comma|comman|command|commandwithargs|cwa)$/i.test(v))
      return values(args.slice(k + 1)).join(' ');
    if (/^[-/](f|file)$/i.test(v)) return null;
    if (WITH_VALUE.test(v)) {
      k++;
      continue;
    }
    if (v.startsWith('-') || v.startsWith('/')) continue;
    return values(args.slice(k)).join(' ');
  }
  return null;
}

/** Interpreter, awk, sed and editor code given as an argument: what the rules read whole. */
function codeArgs(c: Cmd): string[] {
  const out: string[] = [];
  const a = c.args;
  const after = (k: number) => (a[k + 1] as Word | undefined)?.value;
  for (const n of c.names) {
    if (INTERPRETERS.test(n)) {
      for (let k = 0; k < a.length; k++) {
        const v = (a[k] as Word).value;
        if (/^-[a-zA-Z]*[ceEr]$|^--(eval|print|exec)$|^-p$|^-pe$/.test(v)) {
          const code = after(k);
          if (code !== undefined) out.push(code);
        } else if (/^--(eval|print)=/.test(v)) out.push(v.slice(v.indexOf('=') + 1));
      }
      if (n === 'deno' && a[0]?.value === 'eval') out.push(values(a.slice(1)).join(' '));
    } else if (AWK.test(n) || n === 'sed' || n === 'gsed') {
      // The program can sit behind options that take values; every argument is read, as before.
      out.push(values(a).join(' '));
    } else if (/^(vim?|nvim|ex|view)$/.test(n)) {
      for (let k = 0; k < a.length; k++) {
        const v = (a[k] as Word).value;
        if (v === '-c' || v === '--cmd') {
          const code = after(k);
          if (code !== undefined) out.push(code);
        } else if (v.startsWith('+')) out.push(v.slice(1));
      }
    } else if (n === 'git') {
      // git's own -c (before the subcommand, or on clone) sets config that can run (core.pager=…, alias.x=!…);
      // after any other subcommand -c is that command's flag (`git switch -c branch`, `git log -c`).
      let sub: string | null = null;
      for (let k = 0; k < a.length; k++) {
        const v = (a[k] as Word).value;
        if (v === '-c' && (sub === null || sub === 'clone')) out.push(after(k) ?? '');
        else if (sub === null && /^(-C|--git-dir|--work-tree|--namespace|--exec-path)$/.test(v)) k++;
        else if (sub === null && !v.startsWith('-')) sub = v;
      }
    } else if (n === 'tar' || n === 'gtar' || n === 'bsdtar') {
      for (let k = 0; k < a.length; k++) {
        const v = (a[k] as Word).value;
        if (/^--(to-command|checkpoint-action|use-compress-program|info-script|new-volume-script)=/.test(v))
          out.push(v.slice(v.indexOf('=') + 1));
        else if (v === '-I' || v === '-F') out.push(after(k) ?? '');
      }
    } else if (n === 'rsync') {
      for (let k = 0; k < a.length; k++) {
        const v = (a[k] as Word).value;
        if (v === '-e') out.push(after(k) ?? '');
        else if (/^--(rsh|rsync-path)=/.test(v)) out.push(v.slice(v.indexOf('=') + 1));
      }
    } else if (n === 'ssh' || n === 'scp' || n === 'sftp') {
      for (let k = 0; k < a.length; k++) {
        const v = (a[k] as Word).value;
        if (v === '-o') out.push(after(k) ?? '');
        else if (/^-o./.test(v)) out.push(v.slice(2));
      }
    }
  }
  return out.filter(Boolean);
}

/** Read every command a shell would run in `text` (already NFKC-folded). */
export function shellFacts(text: string): ShellFacts {
  const out: ShellFacts = { text, commands: [], pipelines: [], raw: [], skeletons: [] };
  walk(text, 0, out);
  out.raw = [...new Set(out.raw)];
  return out;
}

/** It runs a file a script may just have written: ./x.sh, source x, bash x.sh, python x.py. */
function runsLocalFile(c: Cmd): boolean {
  const w = c.word;
  if (!w || w.dynamic) return false;
  if (/^(\.{1,2}[\\/]|[\\/]|~[\\/])/.test(w.value)) return true;
  if (c.names.some((n) => n === 'source' || n === '.')) return c.args.length > 0;
  const positional = c.args.some((x) => !x.value.startsWith('-'));
  if (c.names.some((n) => SHELLS.has(n))) return shellScript(c.args) === null && positional;
  if (c.names.some((n) => PWSH.has(n) || INTERPRETERS.test(n))) return codeArgs(c).length === 0 && positional;
  return false;
}

/** It writes a file: an output redirect (not to the null device), or tee. */
const writesFile = (c: Cmd) =>
  c.names.includes('tee') ||
  c.simple.redirects.some(
    (r) => /^(>|>>|>\||&>|&>>)$/.test(r.op) && !/^(\/dev\/null|nul|\$null)$/i.test(r.target?.value ?? ''),
  );

function walk(text: string, depth: number, out: ShellFacts): void {
  if (!text.trim()) return;
  if (depth > MAX_DEPTH || text.length > MAX_TEXT) {
    out.raw.push(text);
    return;
  }
  const p = parseShell(text);
  out.skeletons.push(p.skeleton);
  if (p.broken) out.raw.push(text);
  for (const sub of p.subs) walk(sub, depth + 1, out);

  const byPipe = new Map<SimpleCommand[], Cmd[]>();
  for (const sc of p.commands) {
    const cmd = toCmd(sc, sc.words);
    const line = byPipe.get(sc.pipeline) ?? [];
    line.push(cmd);
    byPipe.set(sc.pipeline, line);
    expand(cmd, depth, out, text);
  }
  // Write a script, then run it (echo 'reboot' > x.sh && sh x.sh): what was written is code, read as before.
  const all = [...byPipe.values()].flat();
  if (all.some(writesFile) && all.some(runsLocalFile)) out.raw.push(out.text);
  for (const line of byPipe.values()) {
    out.pipelines.push(line);
    // Text piped into a shell (`echo reboot | sh`, `… | xargs rm -rf`) is code the gate cannot split.
    if (line.slice(1).some((c) => readsStdinCode(c) || runnerSuffixes(c).some(readsStdinCode))) {
      const first = line[0]?.simple;
      const bodies = line.flatMap((c) => c.simple.heredocs.map((h) => h.body)).join('\n');
      out.raw.push(`${first?.pipeText ?? ''}\n${bodies}`);
    }
  }
}

/** A simple command as a Cmd (its command word after keywords). */
export const cmdOf = (sc: SimpleCommand): Cmd => toCmd(sc, sc.words);

/** It runs what it is fed as code: `sh`, `xargs rm`, `iex`, and the same behind a prefix (`sudo bash`). */
export const feedsCode = (c: Cmd): boolean => readsStdinCode(c) || runnerSuffixes(c).some(readsStdinCode);

/** Each suffix of a runner's words read as a command (`sudo -u root reboot` → `reboot`). */
function runnerSuffixes(c: Cmd): Cmd[] {
  const out: Cmd[] = [];
  let args: Word[] | null = null;
  if (c.names.some((n) => RUNNERS.has(n))) args = c.args;
  else if (
    c.names.some((n) => /^(pnpm|npm|yarn|bun)$/.test(n)) &&
    /^(exec|dlx|x)$/.test(c.args[0]?.value ?? '')
  )
    args = c.args.slice(1);
  if (!args) return out;
  const words = args.slice(0, MAX_SUFFIX);
  for (let k = 0; k < words.length; k++) out.push(toCmd(c.simple, words.slice(k)));
  return out;
}

function expand(cmd: Cmd, depth: number, out: ShellFacts, script: string): void {
  // Stacked prefixes multiply the readings (sudo sudo sudo …): past a cap, the text is read whole instead.
  if (out.commands.length >= MAX_COMMANDS) {
    out.raw.push(out.text);
    return;
  }
  out.commands.push(cmd);
  if (!cmd.word) return;
  const a = cmd.args;
  const n = cmd.names;
  // A command word read from a variable or a substitution ($X, $(…)), or a launcher handed code that
  // way (bash -c "$X", eval "$(…)"): the shell may run whatever the text names anywhere
  // (X=reboot; bash -c "$X"), so the whole text is read as before.
  const launches = n.some(
    (x) =>
      SHELLS.has(x) ||
      PWSH.has(x) ||
      LINE_RUNNERS.has(x) ||
      /^(cmd|eval|iex|invoke-expression|su|script|flock|runuser|trap|watch|alias|doskey|ssh)$/.test(x),
  );
  if (cmd.word.dynamic || (launches && a.some((w) => w.dynamic))) out.raw.push(out.text);
  if (depth > MAX_DEPTH) return;
  const next = depth + 1;
  const nested = (words: Word[]) => {
    if (words.length) expand(toCmd(cmd.simple, words), next, out, script);
  };

  // Shells: sh -c '…', and code fed by a heredoc or a here-string.
  if (n.some((x) => SHELLS.has(x))) {
    const script = shellScript(a);
    if (script !== null) walk(script, next, out);
    for (const h of cmd.simple.heredocs) walk(h.body, next, out);
    for (const w of cmd.simple.herestrings) walk(w.value, next, out);
  }
  if (n.includes('cmd')) {
    const k = a.findIndex((w) => /^\/[ck]$/i.test(w.value));
    if (k >= 0) walk(values(a.slice(k + 1)).join(' '), next, out);
  }
  if (n.some((x) => PWSH.has(x))) {
    const line = pwshCommand(a);
    if (line !== null) walk(line, next, out);
  }
  if (n.some((x) => /^(eval|iex|invoke-expression)$/.test(x)) && a.length)
    walk(values(a.filter((w) => !/^-command$/i.test(w.value))).join(' '), next, out);
  if (n.some((x) => /^(su|script|flock|runuser)$/.test(x))) {
    const k = a.findIndex((w) => w.value === '-c' || w.value === '--command');
    if (k >= 0 && a[k + 1]) walk((a[k + 1] as Word).value, next, out);
  }
  if (n.includes('env')) {
    const k = a.findIndex((w) => w.value === '-S' || w.value === '--split-string');
    if (k >= 0 && a[k + 1]) walk((a[k + 1] as Word).value, next, out);
  }
  if (n.includes('trap') && a[0]) walk(a[0].value, next, out);
  if (n.includes('watch')) {
    const rest = a.filter((w, k) => !w.value.startsWith('-') && !/^-n$/.test(a[k - 1]?.value ?? ''));
    walk(values(rest).join(' '), next, out);
  }
  // Aliases and macros defined here: their bodies are commands.
  if (n.includes('alias') || n.includes('doskey'))
    for (const w of a) {
      const eq = w.value.indexOf('=');
      if (eq > 0) walk(w.value.slice(eq + 1), next, out);
    }
  if (n.some((x) => /^(set-alias|new-alias|sal|nal)$/.test(x)))
    for (const w of a) if (!w.value.startsWith('-')) nested([w]);
  // find -exec cmd {} ; (and -execdir, -ok, -okdir).
  if (n.includes('find') || n.includes('fd') || n.includes('fdfind'))
    for (let k = 0; k < a.length; k++) {
      if (!/^-(exec|execdir|ok|okdir|x|-exec|X|-exec-batch)$/.test((a[k] as Word).value)) continue;
      const end = a.findIndex((w, j) => j > k && /^(\\?;|\+)$/.test(w.value));
      nested(a.slice(k + 1, end < 0 ? a.length : end));
    }
  // Prefixes and runners: every suffix of their words is read as a command.
  for (const s of runnerSuffixes(cmd)) expand(s, next, out, script);
  // ssh host 'sudo reboot': the remote command is a command line.
  if (n.includes('ssh')) walk(values(sshRemote(a)).join(' '), next, out);
  if (n.some((x) => LINE_RUNNERS.has(x))) {
    walk(values(a).join(' '), next, out);
    for (const w of a) if (/\s/.test(w.value.trim())) walk(w.value, next, out);
  }
  // Code the gate cannot read command by command: interpreter one-liners, awk and sed programs, editor commands.
  out.raw.push(...codeArgs(cmd));
}
