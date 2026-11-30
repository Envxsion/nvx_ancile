/**
 * ------------------------------------------------------------------
 *  Title    |  Claude Code: this folder wants to run
 *  Ref      |  docs/claude-code.md (Folder trust) · GET and POST
 *           |  /claude-code/threads/:id/folder-trust · DESIGN §5.14
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A folder's own Claude Code settings (.claude/settings
 *           |  .json hooks, .mcp.json servers, helper commands) are the
 *           |  folder's author's code and run outside NVX Ancile's gate.
 *           |  Until the person has seen them once and trusted the
 *           |  folder, a session loads only their user settings. This
 *           |  card, above the composer, lists what the folder would
 *           |  run and offers "Trust this folder", "Not now" and
 *           |  "Don't ask again for this folder".
 *  How      |  Shown from the live state (folder_trust.state untrusted
 *           |  or changed). Trust sends the hash the list was read
 *           |  with, so a folder that changed meanwhile is refused and
 *           |  the new list shown. Not now hides the card for this
 *           |  thread and this hash (sessionStorage); the safe default
 *           |  stays and the thread still works. Don't ask again is
 *           |  kept in Core (POST .../folder-trust/dismiss, the hash
 *           |  shown): the folder stays untrusted and the card stays
 *           |  hidden in every tab until a settings file changes (a new
 *           |  hash). The way back is the Undo on its toast and "Review
 *           |  folder settings" on the Why panel's line, which says when
 *           |  a first turn ran without the folder's settings.
 *  Note     |  Quiet: six lines, then "and N more" to unfold. Env
 *           |  values are never shown (Core sends names only).
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { ClaudeCodeFolderTrust, ClaudeCodeFolderWant } from '@nvx/contracts';
import { useState } from 'react';
import { ApiCallError, api } from '../lib/api';
import { notify } from '../state/notify';
import { Icon } from '../ui/Icon';
import { refreshLive } from './live';

const SHOW_FIRST = 6;

const KIND_WORD: Record<ClaudeCodeFolderWant['kind'], string> = {
  hook: 'Hook',
  server: 'Server',
  helper: 'Command',
  env: 'Env',
  plugin: 'Plugin',
  file: 'File',
};

const dismissedKey = (threadId: string, hash: string) => `cc-trust-not-now:${threadId}:${hash}`;

function isDismissed(threadId: string, hash: string): boolean {
  try {
    return sessionStorage.getItem(dismissedKey(threadId, hash)) === '1';
  } catch {
    return false;
  }
}

function dismiss(threadId: string, hash: string): void {
  try {
    sessionStorage.setItem(dismissedKey(threadId, hash), '1');
  } catch {
    /* no storage: the card comes back on the next visit, which is the safe way round */
  }
}

/** Forget every "Not now" for this thread (the key holds the hash, which the Why panel does not know). */
function clearNotNow(threadId: string): void {
  try {
    const prefix = `cc-trust-not-now:${threadId}:`;
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
    }
  } catch {
    /* no storage: nothing was kept */
  }
}

/**
 * Whether the card should show for this live state: something to trust, not put off for this hash in this
 * tab ("Not now"), and not put off for this folder as it is now ("Don't ask again", kept in Core, so it
 * holds in every tab and thread until a settings file changes and the hash is new).
 */
export function wantsTrustCard(threadId: string, trust: ClaudeCodeFolderTrust | undefined): boolean {
  if (!trust?.hash) return false;
  if (trust.state !== 'untrusted' && trust.state !== 'changed') return false;
  if (trust.dismissed_at) return false;
  return !isDismissed(threadId, trust.hash);
}

/** "Don't ask again for this folder", for the settings as shown (their hash). The folder stays untrusted. */
export async function dismissClaudeCodeFolder(
  threadId: string,
  hash: string,
): Promise<ClaudeCodeFolderTrust> {
  const r = await api.post<ClaudeCodeFolderTrust>(`/claude-code/threads/${threadId}/folder-trust/dismiss`, {
    hash,
  });
  refreshLive(threadId);
  return r;
}

/** The way back from both quiet choices: the card is asked again here and in every tab. */
export async function askAboutClaudeCodeFolderAgain(threadId: string): Promise<void> {
  clearNotNow(threadId);
  await api.del<ClaudeCodeFolderTrust>(`/claude-code/threads/${threadId}/folder-trust/dismiss`);
  refreshLive(threadId);
}

/** Trust the folder as shown (its hash). Throws the ApiCallError Core refused with. */
export async function trustClaudeCodeFolder(threadId: string, hash: string): Promise<ClaudeCodeFolderTrust> {
  const r = await api.post<ClaudeCodeFolderTrust>(`/claude-code/threads/${threadId}/folder-trust`, { hash });
  refreshLive(threadId);
  return r;
}

export function FolderTrustNotice({ threadId, trust }: { threadId: string; trust: ClaudeCodeFolderTrust }) {
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const [fail, setFail] = useState<{ title: string; hint: string } | null>(null);
  const [, bump] = useState(0);
  const wants = trust.wants;
  const shown = all ? wants : wants.slice(0, SHOW_FIRST);
  const more = wants.length - shown.length;
  const changed = trust.state === 'changed';
  // A stable key per line: the same hook named twice in one file gets a count, never the list index.
  const seen = new Map<string, number>();
  const keyed = shown.map((w) => {
    const base = `${w.file}:${w.kind}:${w.name}:${w.detail}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { w, key: n === 1 ? base : `${base}#${n}` };
  });

  const trustIt = async () => {
    if (!trust.hash) return;
    setBusy(true);
    setFail(null);
    try {
      await trustClaudeCodeFolder(threadId, trust.hash);
      notify({
        level: 'success',
        title: 'Folder trusted',
        body: "Your next message starts a Claude Code session that loads this folder's own settings.",
      });
    } catch (error) {
      setFail(
        error instanceof ApiCallError
          ? { title: error.body.error.title, hint: error.body.error.hint }
          : { title: "This didn't reach Core", hint: 'Check that NVX Ancile is running, then try again.' },
      );
      // A refused hash means the folder changed: the live state brings the new list.
      refreshLive(threadId);
    } finally {
      setBusy(false);
    }
  };

  const notNow = () => {
    if (trust.hash) dismiss(threadId, trust.hash);
    bump((n) => n + 1);
  };

  // The folder stays untrusted; only the question goes away, until a settings file changes.
  const dontAsk = async () => {
    if (!trust.hash) return;
    setBusy(true);
    setFail(null);
    try {
      await dismissClaudeCodeFolder(threadId, trust.hash);
      notify({
        level: 'info',
        title: "Won't ask again for this folder",
        body: 'It stays untrusted, so only your user Claude Code settings load. The question comes back if its settings change.',
        undo: () => {
          void askAboutClaudeCodeFolderAgain(threadId).catch(() => undefined);
        },
      });
    } catch (error) {
      setFail(
        error instanceof ApiCallError
          ? { title: error.body.error.title, hint: error.body.error.hint }
          : { title: "This didn't reach Core", hint: 'Check that NVX Ancile is running, then try again.' },
      );
      // A refused hash means the folder changed: the live state brings the new list.
      refreshLive(threadId);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cc-notice cc-trust" data-kind="folder_trust" role="status">
      <Icon name="shield" size={14} className="cc-notice__icon" />
      <div className="cc-notice__text">
        <p>
          <strong>
            {changed ? "This folder's Claude Code settings changed." : 'This folder wants to run:'}
          </strong>{' '}
          {changed
            ? 'Its hooks and servers stay off until you trust the new list.'
            : wants.length
              ? 'Hooks and servers in its Claude Code settings run outside NVX Ancile’s checks.'
              : 'Its Claude Code settings name no hook or server, but they are its own.'}
        </p>
        {wants.length ? (
          <ul className="cc-trust__list">
            {keyed.map(({ w, key }) => (
              <li key={key}>
                <span className="cc-trust__kind">{KIND_WORD[w.kind]}</span>
                <span className="cc-trust__name">{w.name}</span>
                {w.detail ? (
                  <span className="cc-trust__detail" data-mono title={w.detail}>
                    {w.detail}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {more > 0 ? (
          <Button type="button" variant="link" onClick={() => setAll(true)}>
            and {more} more
          </Button>
        ) : null}
        <p className="mute cc-trust__files">
          From {trust.files.join(', ')}. Until you trust the folder, only your user Claude Code settings load
          and the thread still works.
        </p>
        {fail ? (
          <p className="field__error" role="alert">
            <strong>{fail.title}.</strong> {fail.hint}
          </p>
        ) : null}
      </div>
      <div className="cc-notice__acts">
        <Button type="button" variant="primary" size="sm" disabled={busy} onClick={() => void trustIt()}>
          {changed ? 'Trust again' : 'Trust this folder'}
        </Button>
        <Button type="button" size="sm" disabled={busy} onClick={notNow}>
          Not now
        </Button>
        <Button type="button" variant="quiet" size="sm" disabled={busy} onClick={() => void dontAsk()}>
          Don't ask again for this folder
        </Button>
      </div>
    </div>
  );
}
