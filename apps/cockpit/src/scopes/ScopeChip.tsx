/**
 * ------------------------------------------------------------------
 *  Title    |  The scope chip
 *  Ref      |  docs/scopes.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A small chip in the thread's header, only when what the
 *           |  thread may use is narrower than the default ("Local
 *           |  only", "Private", "Narrowed"). It opens the scope
 *           |  editor; its tooltip is the one-line summary.
 * ------------------------------------------------------------------
 */

import { useWindowSession } from '../chips/session';
import { useChipMenus } from '../chips/useChipMenus';
import { openEditor } from '../editors/store';
import { ContextMenu } from '../ui/ContextMenu';
import { Icon } from '../ui/Icon';
import { Tip } from '../ui/primitives';
import { scopeChip, scopeSummary, useThreadScope } from './api';

export function ScopeChip({ threadId }: { threadId: string }) {
  const scope = useThreadScope(threadId).data?.effective;
  const label = scopeChip(scope);
  // A scope is a safety setting: it changes only in the Ancile window (its editor writes through the routes
  // that check that), so a window without the session shows the chip and does not open the editor.
  const fromWindow = useWindowSession();
  const menus = useChipMenus('scope', {
    value: label,
    valueWords: label ?? 'Anything Ancile allows',
    defaultWords: 'Anything Ancile allows',
    notebookReason: 'Pro',
  });
  if (!scope || !label) return null;
  const clamped = scope.clamped.length > 0;
  return (
    <ContextMenu items={menus.context}>
      <Tip
        label={
          fromWindow
            ? `${scopeSummary(scope)}. Change what this thread may use`
            : `${scopeSummary(scope)}. Privacy and safety settings change only in the Ancile window.`
        }
      >
        <button
          type="button"
          className="scope-chip"
          data-private={scope.private || undefined}
          aria-disabled={fromWindow ? undefined : true}
          onClick={() => fromWindow && openEditor({ kind: 'scope', level: 'thread', id: threadId })}
          aria-label={`Scope: ${label}. ${scopeSummary(scope)}. ${fromWindow ? 'Change what this thread may use' : 'Read-only here'}`}
        >
          <Icon name={scope.private ? 'lock' : 'shield'} size={11} />
          {label}
          {clamped ? <span className="scope-chip__dot" aria-hidden="true" /> : null}
        </button>
      </Tip>
    </ContextMenu>
  );
}
