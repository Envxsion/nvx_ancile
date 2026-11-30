/**
 * ------------------------------------------------------------------
 *  Title    |  Which shell, and how it marks each command
 *  Ref      |  docs/terminal.md (Shell integration) · WS2 (decided 3, 6)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Pick the person's own shell and start it so that every
 *           |  command is marked with its exit code and duration
 *           |  (OSC 133: A prompt, B input, C command start, D end).
 *  How      |  Ancile writes small init files to its own data folder
 *           |  (`<data>/terminal/`) and starts the shell through them:
 *           |    bash        --rcfile <file>: it sources ~/.bashrc first
 *           |    zsh         ZDOTDIR=<folder>: its files source yours first
 *           |    PowerShell  -NoProfile -NoExit -Command ". '<file>'": the
 *           |                script dot-sources $PROFILE first
 *           |  Any other shell (fish, sh, cmd, nu) starts plain: it works,
 *           |  and its commands have no marks.
 *  Note     |  The person's own shell files are never edited. Windows
 *           |  starts PowerShell (pwsh when it is installed); elsewhere
 *           |  the shell is $SHELL, then /bin/sh.
 * ------------------------------------------------------------------
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

export type ShellFamily = 'bash' | 'zsh' | 'pwsh' | 'other';

export interface ShellPlan {
  shell: string;
  args: string[];
  env: Record<string, string>;
  family: ShellFamily;
  /** True when commands are marked (OSC 133). */
  marked: boolean;
}

export function familyOf(shell: string): ShellFamily {
  const n = basename(shell.replace(/\\/g, '/'))
    .toLowerCase()
    .replace(/\.exe$/, '');
  if (n === 'bash') return 'bash';
  if (n === 'zsh') return 'zsh';
  if (n === 'pwsh' || n === 'powershell') return 'pwsh';
  return 'other';
}

/** The person's default shell, as a command to start. `hasOnPath` says whether a program is installed (pwsh). */
export function defaultShell(
  platform: NodeJS.Platform,
  env: Record<string, string | undefined>,
  hasOnPath: (name: string) => boolean = () => false,
): string {
  if (platform === 'win32') return hasOnPath('pwsh.exe') ? 'pwsh.exe' : 'powershell.exe';
  const s = env.SHELL?.trim();
  return s?.startsWith('/') ? s : '/bin/sh';
}

const BASH =
  String.raw`# NVX Ancile shell integration (bash). Your own ~/.bashrc runs first; nothing of yours is changed.
[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc"
__ancile_t0=
__ancile_cmd() {
  local h
  h=$(HISTTIMEFORMAT= history 1 2>/dev/null)
  h="\${h#"\${h%%[![:space:]]*}"}"
  h="\${h#[0-9]* }"
  h="\${h#"\${h%%[![:space:]]*}"}"
  printf '%s' "$h" | base64 | tr -d '\n\r'
}
__ancile_prompt() {
  local c=$?
  if [ -n "$__ancile_t0" ]; then
    printf '\e]133;D;%s;%s\a' "$c" "$(( (\${EPOCHREALTIME/[.,]/} - __ancile_t0) / 1000 ))"
    __ancile_t0=
  fi
  printf '\e]133;A\a'
}
PROMPT_COMMAND="__ancile_prompt\${PROMPT_COMMAND:+;$PROMPT_COMMAND}"
PS1="$PS1\[\e]133;B\a\]"
PS0='\e]133;C;$(__ancile_cmd);$((__ancile_t0=\${EPOCHREALTIME/[.,]/}))\a'
`.replace(/\\\$/g, '$');

const ZSHENV = String.raw`# NVX Ancile: your own .zshenv runs first.
[ -f "\${ANCILE_USER_ZDOTDIR:-$HOME}/.zshenv" ] && . "\${ANCILE_USER_ZDOTDIR:-$HOME}/.zshenv"
`.replace(/\\\$/g, '$');

const ZSHRC =
  String.raw`# NVX Ancile shell integration (zsh). Your own .zshrc runs first; nothing of yours is changed.
ZDOTDIR="\${ANCILE_USER_ZDOTDIR:-$HOME}"
[ -f "$ZDOTDIR/.zshrc" ] && . "$ZDOTDIR/.zshrc"
zmodload zsh/datetime 2>/dev/null
__ancile_t0=
__ancile_preexec() {
  __ancile_t0=$EPOCHREALTIME
  printf '\e]133;C;%s\a' "$(printf '%s' "$1" | base64 | tr -d '\n\r')"
}
__ancile_precmd() {
  local c=$?
  if [ -n "$__ancile_t0" ]; then
    printf '\e]133;D;%s;%d\a' "$c" "$(( (EPOCHREALTIME - __ancile_t0) * 1000 ))"
    __ancile_t0=
  fi
  printf '\e]133;A\a'
}
autoload -Uz add-zsh-hook
add-zsh-hook preexec __ancile_preexec
add-zsh-hook precmd __ancile_precmd
PS1="$PS1%{$(printf '\e]133;B\a')%}"
`.replace(/\\\$/g, '$');

const PWSH = String.raw`# NVX Ancile shell integration (PowerShell). Your own profile runs first; nothing of yours is changed.
try { if (Test-Path $PROFILE) { . $PROFILE } } catch { }
$global:__ancile_esc = [char]27
$global:__ancile_bel = [char]7
$global:__ancile_last = 0
$global:__ancile_primed = $false
$global:__ancile_prev_prompt = if (Test-Path function:\prompt) { (Get-Item function:\prompt).ScriptBlock } else { { "PS $($executionContext.SessionState.Path.CurrentLocation)$('>' * ($nestedPromptLevel + 1)) " } }
function global:prompt {
  $ok = $?
  $native = $global:LASTEXITCODE
  $out = ''
  $h = Get-History -Count 1 -ErrorAction SilentlyContinue
  if (-not $global:__ancile_primed) {
    # The first prompt follows the command that loaded this script: it is not the person's, so it gets no mark.
    $global:__ancile_primed = $true
    if ($h) { $global:__ancile_last = $h.Id }
  } elseif ($h -and $h.Id -ne $global:__ancile_last) {
    $global:__ancile_last = $h.Id
    $c = 0
    if (-not $ok) { $c = if ($native -is [int] -and $native -ne 0) { $native } else { 1 } }
    $ms = [int](($h.EndExecutionTime - $h.StartExecutionTime).TotalMilliseconds)
    $out += "$($global:__ancile_esc)]133;D;$c;$ms$($global:__ancile_bel)"
  }
  $out += "$($global:__ancile_esc)]133;A$($global:__ancile_bel)"
  $p = & $global:__ancile_prev_prompt
  $global:LASTEXITCODE = $native
  return $out + $p + "$($global:__ancile_esc)]133;B$($global:__ancile_bel)"
}
try {
  Set-PSReadLineKeyHandler -Key Enter -ScriptBlock {
    $line = $null; $cursor = $null
    [Microsoft.PowerShell.PSConsoleReadLine]::GetBufferState([ref]$line, [ref]$cursor)
    if ($line) {
      $b = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($line))
      [Console]::Out.Write("$($global:__ancile_esc)]133;C;$b$($global:__ancile_bel)")
    }
    [Microsoft.PowerShell.PSConsoleReadLine]::AcceptLine()
  }
} catch { }
`;

/** Write the init files and return the folder. Safe to call every time a terminal opens. */
export function writeIntegrationFiles(dir: string): string {
  const root = join(dir, 'terminal');
  mkdirSync(join(root, 'zsh'), { recursive: true });
  writeFileSync(join(root, 'ancile.bashrc'), BASH, 'utf8');
  writeFileSync(join(root, 'ancile.ps1'), PWSH, 'utf8');
  writeFileSync(join(root, 'zsh', '.zshenv'), ZSHENV, 'utf8');
  writeFileSync(join(root, 'zsh', '.zshrc'), ZSHRC, 'utf8');
  return root;
}

/** How to start `shell` so its commands are marked. A shell this does not know starts plain. */
export function shellPlan(shell: string, root: string, env: Record<string, string | undefined>): ShellPlan {
  const family = familyOf(shell);
  const fwd = (p: string) => p.replace(/\\/g, '/');
  switch (family) {
    case 'bash':
      return {
        shell,
        args: ['--rcfile', fwd(join(root, 'ancile.bashrc')), '-i'],
        env: {},
        family,
        marked: true,
      };
    case 'zsh':
      return {
        shell,
        args: ['-i'],
        env: { ZDOTDIR: join(root, 'zsh'), ANCILE_USER_ZDOTDIR: env.ZDOTDIR ?? env.HOME ?? '' },
        family,
        marked: true,
      };
    case 'pwsh':
      return {
        shell,
        args: [
          '-NoLogo',
          '-NoProfile',
          '-NoExit',
          '-Command',
          `. '${join(root, 'ancile.ps1').replace(/'/g, "''")}'`,
        ],
        env: {},
        family,
        marked: true,
      };
    default:
      return { shell, args: [], env: {}, family, marked: false };
  }
}
