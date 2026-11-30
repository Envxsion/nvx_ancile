/**
 * ------------------------------------------------------------------
 *  Title    |  From Claude Code
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A quiet mark under a thread's title when the thread
 *           |  came from a Claude Code session: the folder it ran in,
 *           |  and a small menu to sync it again or copy the session
 *           |  id. Also the quiet rows for what else Claude Code
 *           |  recorded: the divider (and "What came before") where it
 *           |  compacted, slash commands, notices, "Stopped by you".
 *           |  None of them is a conversation bubble.
 *  How      |  Reads ThreadSettings.claude_code (ClaudeCodeBinding).
 *           |  Sync is POST /claude-code/threads/:id/sync (syncThread).
 * ------------------------------------------------------------------
 */

import type { ClaudeCodeBinding } from '@nvx/contracts';
import type { CcEvent } from '../lib/types';
import { notify } from '../state/notify';
import { Prose } from '../thread/ToolSteps';
import { Icon, type IconName } from '../ui/Icon';
import { DropMenu } from '../ui/Menu';
import { syncThread } from './api';
import '../styles/claudecode.css';

/** "/home/me/work/site" → "site". */
export function folderName(cwd: string | null): string | null {
  if (!cwd) return null;
  const parts = cwd.replaceAll('\\', '/').split('/').filter(Boolean);
  return parts[parts.length - 1] ?? cwd;
}

/** "From Claude Code in tidewater". */
export function markerText(cwd: string | null): string {
  const folder = folderName(cwd);
  return folder ? `From Claude Code in ${folder}` : 'From Claude Code';
}

export function ClaudeCodeMarker({ threadId, binding }: { threadId: string; binding: ClaudeCodeBinding }) {
  const folder = folderName(binding.cwd);
  return (
    <DropMenu
      align="start"
      items={[
        { label: 'Sync from Claude Code', icon: 'regenerate', onSelect: () => void syncThread(threadId) },
        {
          label: 'Copy session id',
          icon: 'copy',
          onSelect: () => {
            void navigator.clipboard?.writeText(binding.session_id);
            notify({ level: 'success', title: 'Session id copied' });
          },
        },
      ]}
      trigger={
        <button
          type="button"
          className="cc-marker"
          title={`${binding.cwd ? `${binding.cwd}\n` : ''}Claude Code session ${binding.session_id}`}
          aria-label={`${markerText(binding.cwd)}. Session ${binding.session_id}`}
        >
          <Icon name="command" size={12} />
          <span>From Claude Code</span>
          {folder ? (
            <>
              <span className="cc-marker__in">in</span>
              <span className="cc-marker__folder">{folder}</span>
            </>
          ) : null}
        </button>
      }
    />
  );
}

export function CompactionDivider({ summary }: { summary?: string | null }) {
  return (
    <>
      <div className="cc-compact" role="separator" aria-label="Conversation compacted here">
        <span>Conversation compacted here</span>
      </div>
      {summary ? <WhatCameBefore summary={summary} /> : null}
    </>
  );
}

/** Claude Code's summary of the conversation before a compaction, folded away. */
export function WhatCameBefore({ summary }: { summary: string }) {
  return (
    <details className="cc-before">
      <summary>
        <Icon name="chevronRight" size={11} className="cc-chev" />
        What came before
      </summary>
      <div className="cc-before__body">
        <Prose text={summary} />
      </div>
    </details>
  );
}

export const TERMINAL_COMPACTION = 'Claude Code compacted its context in the terminal';

/**
 * In a thread other models answer too: Claude Code's own compaction as one
 * folded terminal entry, its summary inside. NVX Ancile's summary is the
 * thread's record there.
 */
export function TerminalCompaction({ summary }: { summary: string | null }) {
  const head = (
    <>
      <Icon name="terminal" size={12} className="cc-row__icon" />
      <span className="cc-note__title">{TERMINAL_COMPACTION}</span>
    </>
  );
  if (!summary)
    return (
      <div className="cc-row cc-note" data-kind="terminal-compaction">
        <div className="cc-row__line">{head}</div>
      </div>
    );
  return (
    <details className="cc-row cc-note" data-kind="terminal-compaction">
      <summary className="cc-row__line">
        {head}
        <Icon name="chevronRight" size={11} className="cc-chev cc-row__end" />
      </summary>
      <div className="cc-note__body">
        <Prose text={summary} />
      </div>
    </details>
  );
}

/** A slash command you ran in Claude Code: the command, and its output folded away. */
export function CommandRow({ e }: { e: Extract<CcEvent, { kind: 'command' }> }) {
  const head = (
    <>
      <Icon name="terminal" size={12} className="cc-row__icon" />
      {e.name ? <code className="cc-cmd__name">{e.name}</code> : <span>Command output</span>}
      {e.args ? <span className="cc-cmd__args">{e.args}</span> : null}
    </>
  );
  if (!e.output)
    return (
      <div className="cc-row cc-cmd">
        <div className="cc-row__line">{head}</div>
      </div>
    );
  return (
    <details className="cc-row cc-cmd">
      <summary className="cc-row__line" aria-label={`You ran ${e.name ?? 'a command'}. Show its output`}>
        {head}
        <Icon name="chevronRight" size={11} className="cc-chev cc-row__end" />
      </summary>
      <pre className="cc-cmd__out">{e.output}</pre>
    </details>
  );
}

const NOTICE_ICONS: Record<Extract<CcEvent, { kind: 'notification' }>['source'], IconName> = {
  task: 'logs',
  session: 'clock',
  agent: 'branch',
  system: 'bell',
};

/** A notice Claude Code put in the session (a task finished, an agent reported). */
export function NoticeRow({ e }: { e: Extract<CcEvent, { kind: 'notification' }> }) {
  const head = (
    <>
      <Icon name={NOTICE_ICONS[e.source]} size={12} className="cc-row__icon" />
      <span className="cc-note__title">{e.title}</span>
      {e.from ? <span className="cc-note__meta">{e.from}</span> : null}
      {e.status ? <span className="cc-note__meta">{e.status}</span> : null}
    </>
  );
  if (!e.body.trim())
    return (
      <div className="cc-row cc-note">
        <div className="cc-row__line">{head}</div>
      </div>
    );
  return (
    <details className="cc-row cc-note">
      <summary className="cc-row__line">
        {head}
        <Icon name="chevronRight" size={11} className="cc-chev cc-row__end" />
      </summary>
      <div className="cc-note__body">
        <Prose text={e.body} />
      </div>
    </details>
  );
}

/** Where you stopped Claude Code mid-answer. */
export function InterruptedMark() {
  return (
    <p className="cc-stopped">
      <Icon name="stop" size={10} />
      Stopped by you
    </p>
  );
}

/** Claude Code's own names for entries, in plain words (singular, plural). */
const KIND_WORDS: [RegExp, string, string][] = [
  [/hook/i, 'hook note', 'hook notes'],
  [/attachment/i, 'attachment', 'attachments'],
  [/tool[-_ ]?result/i, 'tool result', 'tool results'],
  [/progress/i, 'progress note', 'progress notes'],
  [/think|reason/i, 'thinking note', 'thinking notes'],
  [/snapshot/i, 'file snapshot', 'file snapshots'],
  [/queue/i, 'queued message', 'queued messages'],
  [/summary/i, 'summary', 'summaries'],
  [/system/i, 'system note', 'system notes'],
];

const kindWords = (type: string, n: number): string => {
  const hit = KIND_WORDS.find(([re]) => re.test(type));
  if (hit) return n === 1 ? hit[1] : hit[2];
  const plain = type.replace(/[-_]+/g, ' ').trim() || 'entry';
  return n === 1 ? plain : `${plain} entries`;
};

/**
 * What the entries are, by kind: "2 hook notes", or "3 entries: hook note, attachment" when they differ.
 * Falls back to a plain count only when Claude Code named no kind.
 */
export const unknownLine = (n: number, types: readonly string[] = []): string => {
  if (types.length === 0)
    return `${n} ${n === 1 ? 'entry' : 'entries'} Claude Code recorded that Ancile does not draw`;
  if (types.length === 1) return `${n} ${kindWords(types[0] as string, n)}`;
  return `${n} entries: ${[...new Set(types.map((t) => kindWords(t, 1)))].join(', ')}`;
};

/**
 * Something Claude Code wrote that this version does not draw: a quiet row that names the kind, never dropped.
 * The entry is kept as written; the kinds as Claude Code spelled them are one click away.
 * TODO(phase-3): show each entry's raw text here once Core serves it (claude_code_unknown_entries).
 */
export function UnknownMark({ count, types = [] }: { count: number; types?: readonly string[] }) {
  const line = unknownLine(count, types);
  if (types.length === 0)
    return (
      <p className="cc-unknown" title="Kept as Claude Code wrote it, so a later version can show it.">
        <Icon name="question" size={10} />
        {line}
      </p>
    );
  return (
    <details className="cc-unknown">
      <summary title="Kept as Claude Code wrote it, so a later version can show it.">
        <Icon name="question" size={10} />
        {line}
      </summary>
      <p data-text="meta">Kinds as Claude Code named them: {types.join(', ')}.</p>
    </details>
  );
}

/** Any of the above for one turn. */
export function CcEventRow({ e }: { e: CcEvent }) {
  switch (e.kind) {
    case 'compact_boundary':
      // In a mixed thread the summary row carries the entry (an older import put it on the divider).
      if (e.terminal) return e.summary ? <TerminalCompaction summary={e.summary} /> : null;
      return <CompactionDivider summary={e.summary} />;
    case 'compact_summary':
      if (e.terminal) return <TerminalCompaction summary={e.summary || null} />;
      return e.summary ? <WhatCameBefore summary={e.summary} /> : null;
    case 'command':
      return <CommandRow e={e} />;
    case 'notification':
      return <NoticeRow e={e} />;
    case 'interrupted':
      return <InterruptedMark />;
    case 'unknown':
      return <UnknownMark count={e.count} types={e.types ?? []} />;
  }
}
