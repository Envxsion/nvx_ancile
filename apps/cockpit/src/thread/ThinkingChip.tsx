/**
 * ------------------------------------------------------------------
 *  Title    |  Thinking toggle
 *  Ref      |  ROADMAP.md 0.1.1 · docs/prompt-caching.md · thread/EffortChip.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Beside the effort chip, for a model that can reason:
 *           |  turn extended thinking on or off for this thread.
 *  How      |  Shown when the model's capabilities (Core sends the
 *           |  effective list) include reasoning. Choosing saves it on
 *           |  the thread (PATCH /threads/:id { thinking }); every later
 *           |  message in the thread sends it.
 *  Note     |  Unlike effort, this starts a new prompt epoch
 *           |  (`thinking_toggled`), so the next turn reads the whole
 *           |  conversation again. The menu says so, once, in its footer.
 * ------------------------------------------------------------------
 */

import { useQuery } from '@tanstack/react-query';
import { useChipMenus } from '../chips/useChipMenus';
import { api } from '../lib/api';
import { keys, useThread } from '../lib/data';
import { queryClient } from '../lib/query';
import type { ThreadView } from '../lib/types';
import { notify } from '../state/notify';
import { Icon } from '../ui/Icon';
import { COMPOSER_ICONS } from '../ui/icons/surfaces';
import { DropMenu, type MenuEntry } from '../ui/Menu';
import { BarLabel, Tip } from '../ui/primitives';

/** Turn extended thinking on or off for the thread. */
export async function setThinking(threadId: string, thinking: boolean): Promise<boolean> {
  try {
    await api.patch(`/threads/${threadId}`, { thinking });
    queryClient.setQueryData<ThreadView>(keys.thread(threadId), (t) => (t ? { ...t, thinking } : t));
    void queryClient.invalidateQueries({ queryKey: keys.thread(threadId) });
    return true;
  } catch {
    notify({
      level: 'error',
      title: "Thinking didn't reach Core",
      body: 'Nothing changed. Check that NVX Ancile is running, then try again.',
    });
    return false;
  }
}

export function ThinkingChip({ threadId }: { threadId: string }) {
  const thread = useThread(threadId).data;
  // A thread that chose nothing follows the default in Settings › Models (the one home for effort and thinking).
  const standing =
    useQuery({
      queryKey: ['models', 'defaults'],
      queryFn: () => api.get<{ thinking: boolean }>('/models/defaults'),
      staleTime: 60_000,
      retry: false,
    }).data?.thinking === true;
  const on = thread?.thinking === undefined || thread.thinking === null ? standing : thread.thinking === true;
  const word = on ? 'On' : 'Off';
  const said = `Thinking: ${word.toLowerCase()}`;
  // Scope in words, Make default and Open in Settings, and the right-click menu (CX1 section 3).
  // A thread keeps an explicit On or Off once it is set (it can't go back to "follow"), so only a value that
  // differs from the default counts as the thread's own choice.
  const own = on !== standing ? on : null;
  const menus = useChipMenus('thinking', {
    value: own,
    valueWords: word,
    defaultWords: standing ? 'On' : 'Off',
    reset: () => void setThinking(threadId, standing),
    notebookReason: 'Pro',
  });
  const items: MenuEntry[] = [
    { kind: 'label', label: 'Let the model think before it answers' },
    { label: 'On', icon: on ? 'check' : undefined, onSelect: () => void setThinking(threadId, true) },
    { label: 'Off', icon: on ? undefined : 'check', onSelect: () => void setThinking(threadId, false) },
    ...menus.foot,
    { kind: 'label', label: 'Changing this re-reads the conversation on the next turn' },
  ];
  return (
    <DropMenu
      align="start"
      side="top"
      items={items}
      context={menus.context}
      trigger={
        <Tip label={said}>
          <button
            type="button"
            className="effort-chip"
            data-set={on || undefined}
            data-tour="thinking-chip"
            aria-label={`${said}. Change`}
          >
            <Icon name={COMPOSER_ICONS.thinking} size={12} />
            <BarLabel full={`Thinking: ${word}`} short="Thinking" />
            <Icon name="chevronDown" size={10} className="composer__chev" />
          </button>
        </Tip>
      }
    />
  );
}
