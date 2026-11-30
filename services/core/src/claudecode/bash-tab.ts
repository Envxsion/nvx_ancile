/**
 * ------------------------------------------------------------------
 *  Title    |  Claude Code's Bash results in an agent tab
 *  Ref      |  docs/terminal.md (Output agents can use) · TS3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  When Claude Code runs a Bash command in a thread, show
 *           |  the command and what it printed in the run's read-only
 *           |  agent tab, as engine terminals already do, so the
 *           |  person can watch it.
 *  How      |  start() writes `$ command` when the call begins; end()
 *           |  writes the result when it arrives and marks the command
 *           |  ended with its outcome. One tab per run (the terminal
 *           |  manager's agentTab), so later commands of the run join
 *           |  the same tab.
 *  Note     |  Claude Code runs the command itself; this only shows
 *           |  what it reported. The tab is an agent tab: the person
 *           |  can read and copy but nobody can type there, and an
 *           |  agent's terminal_send refuses it (only Your shell takes
 *           |  typing).
 * ------------------------------------------------------------------
 */

export interface BashTab {
  write(text: string): void;
  end(code: number | null): void;
}

export type OpenBashTab = (a: { runId: string; title: string; cwd: string | null }) => BashTab | null;

/** The text of a tool result's content: a string, or text blocks. */
export function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) =>
      b && typeof b === 'object' && typeof (b as { text?: unknown }).text === 'string'
        ? (b as { text: string }).text
        : '',
    )
    .filter(Boolean)
    .join('\n');
}

/** The command line of a Bash tool call's input, or null when it has none. */
export function bashCommand(name: string, input: unknown): string | null {
  if (name !== 'Bash' || !input || typeof input !== 'object') return null;
  const c = (input as { command?: unknown }).command;
  return typeof c === 'string' && c.trim() ? c : null;
}

export class BashTabs {
  private readonly open = new Map<string, BashTab>();

  constructor(private readonly tabFor: OpenBashTab | undefined) {}

  /** A Bash call began. */
  start(a: { callId: string; runId: string; command: string; cwd: string | null; title: string }): void {
    if (!this.tabFor || this.open.has(a.callId)) return;
    const tab = this.tabFor({ runId: a.runId, title: a.title, cwd: a.cwd });
    if (!tab) return;
    this.open.set(a.callId, tab);
    tab.write(`$ ${a.command}\n`);
  }

  /** Its result arrived (or the run ended without one). */
  end(callId: string, a: { output: string; ok: boolean }): void {
    const tab = this.open.get(callId);
    if (!tab) return;
    this.open.delete(callId);
    if (a.output) tab.write(a.output.endsWith('\n') ? a.output : `${a.output}\n`);
    tab.end(a.ok ? 0 : 1);
  }

  /** The run is over: close what never got a result so the tab does not read as running. */
  endAll(): void {
    for (const [id, tab] of this.open) {
      this.open.delete(id);
      tab.end(130);
    }
  }
}
