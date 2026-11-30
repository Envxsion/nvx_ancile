/**
 * ------------------------------------------------------------------
 *  Title    |  Thread details
 *  Ref      |  ROADMAP W2, CS1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The thread's info panel: its tags (add, take off) and
 *           |  where it is stored. Quiet by default (QU1): one small
 *           |  icon beside the title, and the tags themselves only
 *           |  when the thread has some.
 *  How      |  A popover. Tags save at once, with Undo from the
 *           |  notice. "Stored in" is read when the panel opens.
 *           |  A tag chip in the header opens Ctrl+K on "tag:word".
 * ------------------------------------------------------------------
 */

import { IconButton, Popover } from '@nvx/aperture';
import { useState } from 'react';
import { useThreads } from '../lib/data';
import { setThreadTags } from '../lib/tags';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { TagPanel } from '../tags/TagPanel';
import { Icon } from '../ui/Icon';
import { Tip } from '../ui/primitives';
import { StoredIn } from './StoredIn';

export function ThreadTags({ tags }: { tags: readonly string[] }) {
  if (!tags.length) return null;
  return (
    <ul className="thread__tags" aria-label="Tags">
      {tags.map((t) => (
        <li key={t.toLowerCase()}>
          <button
            type="button"
            className="tagchip tagchip--link"
            onClick={() => useUi.getState().openPalette('all', `tag:${t}`)}
          >
            <span className="tagchip__text" dir="auto">
              #{t}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function ThreadDetails({ threadId }: { threadId: string }) {
  const [open, setOpen] = useState(false);
  const threads = useThreads();
  const tags = threads.data?.find((t) => t.id === threadId)?.tags ?? [];

  const save = async (next: string[], said: string) => {
    const before = tags;
    if (await setThreadTags(threadId, next, before))
      notify({ level: 'success', title: said, undo: () => void setThreadTags(threadId, before, next) });
  };

  return (
    <>
      <ThreadTags tags={tags} />
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Tip label="Tags and where this thread is stored">
          <Popover.Trigger asChild>
            <IconButton
              type="button"
              size="sm"
              className="thread__details"
              label="Thread details"
              tip={false}
            >
              <Icon name={tags.length ? 'tag' : 'info'} size={14} />
            </IconButton>
          </Popover.Trigger>
        </Tip>
        <Popover.Portal>
          <Popover.Content className="threaddetails" align="start" sideOffset={6} collisionPadding={12}>
            <TagPanel
              threads={1}
              have={tags.map((tag) => ({ tag }))}
              onAdd={(tag) => void save([...tags, tag], `Tagged #${tag}`)}
              onRemove={(tag) =>
                void save(
                  tags.filter((x) => x.toLowerCase() !== tag.toLowerCase()),
                  `Took off #${tag}`,
                )
              }
            />
            <StoredIn threadId={threadId} enabled={open} />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
}
