/**
 * ------------------------------------------------------------------
 *  Title    |  The one shell the built-in runner starts
 *  Ref      |  DESIGN.md §5.9 · spec GH1 (A1)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The gate was told which grammar this runner speaks
 *           |  (permissions/auto/grammar.ts runnerGrammar), so the
 *           |  runner must start exactly that shell: cmd.exe from the
 *           |  system folder on Windows (never ComSpec, which a profile
 *           |  can point elsewhere), with the same `/d /s /c "…"` line
 *           |  Node's `shell: true` used; /bin/sh through `shell: true`
 *           |  everywhere else, unchanged.
 *  Note     |  Git Bash and WSL are never used by this runner: an agent
 *           |  on Windows always gets cmd.exe here. Claude Code's Bash
 *           |  tool is its own runner (bash) and is read as POSIX.
 * ------------------------------------------------------------------
 */

export interface SpawnPlan {
  file: string;
  args: string[];
  options: { shell: boolean; windowsVerbatimArguments?: boolean };
}

/** What to spawn for `command`, on `platform`. */
export function spawnPlan(command: string, platform: NodeJS.Platform = process.platform): SpawnPlan {
  if (platform === 'win32') {
    const root = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows';
    return {
      file: `${root}\\System32\\cmd.exe`,
      args: ['/d', '/s', '/c', `"${command}"`],
      options: { shell: false, windowsVerbatimArguments: true },
    };
  }
  return { file: command, args: [], options: { shell: true } };
}
