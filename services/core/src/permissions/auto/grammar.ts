/**
 * ------------------------------------------------------------------
 *  Title    |  Shell grammar: which shell will read a command
 *  Ref      |  DESIGN.md §5.9 · spec GH1 (A1)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The gate reads a command the way a POSIX shell does
 *           |  (auto/shell.ts). On Windows the built-in runner hands it
 *           |  to cmd.exe, where single quotes are not quotes, ` #` is
 *           |  not a comment, \" does not escape a quote and %VAR%
 *           |  expands inside double quotes. So every request says which
 *           |  grammar its runner uses, and the rungs that allow (the
 *           |  read-only list, rules-first) apply only where a reader
 *           |  exists for it: POSIX in full; cmd through cmdStrict(),
 *           |  which admits only text cmd.exe will run exactly as the
 *           |  POSIX reader split it; PowerShell has no reader, so those
 *           |  rungs are refused and the normal decision applies (an ask
 *           |  in Balanced, never an allow).
 *  How      |  runnerGrammar() is what terminal/agent/run.ts speaks on
 *           |  this platform; grammarOf() reads a request: its own
 *           |  `shell`, else Claude Code's tool name (Bash is bash on
 *           |  every OS, Git Bash on Windows), else the platform default.
 *           |  The floors that refuse keep reading every grammar: a
 *           |  refusal is never made unsound by a stricter reader.
 * ------------------------------------------------------------------
 */

export type ShellGrammar = 'cmd' | 'pwsh' | 'posix';

/** The grammar the built-in runner (terminal/agent/run.ts) speaks on this platform. */
export function runnerGrammar(platform: NodeJS.Platform = process.platform): ShellGrammar {
  return platform === 'win32' ? 'cmd' : 'posix';
}

/**
 * The grammar a request's runner will use. An explicit `shell` wins. Claude Code's Bash tool is bash on every
 * OS (Git Bash on Windows, per its public docs) and its PowerShell tool is PowerShell. Anything unnamed is read
 * as the platform's own shell: cmd on Windows (the strictest reader), sh elsewhere.
 */
export function grammarOf(
  req: { shell?: ShellGrammar; tool?: string },
  platform: NodeJS.Platform = process.platform,
): ShellGrammar {
  if (req.shell) return req.shell;
  if (req.tool === 'Bash') return 'posix';
  if (req.tool === 'PowerShell') return 'pwsh';
  return runnerGrammar(platform);
}

/** Characters cmd.exe treats specially (a `$` has no meaning to cmd, but none to refuse either). */
const CMD_SPECIAL = /[&|<>^%!()'`$#]/;
/** Plain printable ASCII only: no tab, no line break (cmd runs the first line), no control or non-ASCII character. */
const printable = (text: string) => [...text].every((ch) => ch >= ' ' && ch <= '~');
/** cmd's own commands, which split their arguments on `,` `;` and `=` as well as blanks. */
const CMD_BUILTINS = new Set([
  'type',
  'dir',
  'echo',
  'cd',
  'chdir',
  'set',
  'copy',
  'del',
  'erase',
  'md',
  'mkdir',
  'rd',
  'rmdir',
  'ren',
  'rename',
  'move',
  'call',
  'start',
  'for',
  'if',
  'rem',
  'title',
  'ver',
  'vol',
  'path',
  'prompt',
  'pushd',
  'popd',
  'cls',
  'color',
  'date',
  'time',
  'exit',
  'goto',
  'shift',
  'assoc',
  'ftype',
  'mklink',
  'verify',
  'setlocal',
  'endlocal',
  'break',
  'dpath',
  'keys',
]);

/**
 * True when cmd.exe will run `text` exactly as the POSIX reader splits it: no operator, escape, variable or
 * comment character; quotes only as plain balanced double quotes that start and end a word; no backslash right
 * before a quote (the C runtime reads `\"` as a literal quote, cmd does not); and for cmd's own commands none of
 * the `,` `;` `=` they also split on. Anything else is refused: the normal decision then applies.
 */
export function cmdStrict(text: string): boolean {
  if (text.trim() === '' || !printable(text) || CMD_SPECIAL.test(text)) return false;
  if (text.includes('\\"')) return false;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '"') continue;
    const prev = text[i - 1] ?? ' ';
    const next = text[i + 1] ?? ' ';
    // An opening quote follows a blank; a closing quote precedes one.
    if (quoted ? next !== ' ' : prev !== ' ') return false;
    quoted = !quoted;
  }
  if (quoted) return false;
  const name = (/^\s*@?([^\s"]+)/.exec(text)?.[1] ?? '').toLowerCase().replace(/\.(exe|com|cmd|bat)$/, '');
  if (CMD_BUILTINS.has(name) && /[,;=]/.test(text)) return false;
  return true;
}

/** cmd.exe's own commands that take `/x` switches: under the cmd grammar such a word is a switch, not a path. */
export const CMD_SWITCHED = new Set(['dir', 'type', 'findstr', 'tree', 'find', 'more', 'where', 'fc']);
export const CMD_SWITCH = /^\/[a-z]+(:[^/\\]*)?$/i;
