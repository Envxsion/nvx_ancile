/**
 * ------------------------------------------------------------------
 *  Title    |  Tag the selection
 *  Ref      |  ROADMAP W2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The bulk bar's "Tag": add and take off tags on every
 *           |  selected thread in one go, with one notice and one
 *           |  Undo that puts each thread's tags back exactly.
 *  How      |  Changes are staged in the panel and applied together.
 *           |  A thread that would pass 20 tags is skipped and named
 *           |  in the notice; the rest are tagged. A thread being
 *           |  answered is left alone, like every bulk action.
 * ------------------------------------------------------------------
 */

import { Button, Popover, segmentClass } from '@nvx/aperture';
import { editTags } from '@nvx/contracts';
import { useMemo, useState } from 'react';
import { useThreads } from '../lib/data';
import { tagThreads } from '../lib/tags';
import { Icon } from '../ui/Icon';
import { selectionTags, TagPanel } from './TagPanel';

export function BulkTag({ ids }: { ids: string[] }) {
  const [open, setOpen] = useState(false);
  const [add, setAdd] = useState<string[]>([]);
  const [remove, setRemove] = useState<string[]>([]);
  const threads = useThreads();
  const n = ids.length;
  const have = useMemo(() => {
    const picked = new Set(ids);
    return selectionTags((threads.data ?? []).filter((t) => picked.has(t.id)).map((t) => t.tags));
  }, [ids, threads.data]);

  // What the chips show: what the selection carries, less what is staged off, plus what is staged on.
  const shown = useMemo(() => {
    const gone = new Set(remove.map((r) => r.toLowerCase()));
    const kept = have.filter((h) => !gone.has(h.tag.toLowerCase()));
    return [
      ...kept,
      ...editTags([], add, [])
        .filter((a) => !kept.some((k) => k.tag.toLowerCase() === a.toLowerCase()))
        .map((tag) => ({ tag, count: n })),
    ];
  }, [have, add, remove, n]);

  const reset = () => {
    setAdd([]);
    setRemove([]);
  };
  const staged = add.length + remove.length;

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <Popover.Trigger asChild>
        <button type="button" className={segmentClass()} aria-haspopup="dialog">
          <Icon name="tag" size={13} />
          Tag
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="threaddetails"
          side="top"
          align="center"
          sideOffset={8}
          collisionPadding={12}
        >
          <TagPanel
            staged
            threads={n}
            have={shown}
            onAdd={(tag) => {
              setRemove((r) => r.filter((x) => x.toLowerCase() !== tag.toLowerCase()));
              setAdd((a) => (a.some((x) => x.toLowerCase() === tag.toLowerCase()) ? a : [...a, tag]));
            }}
            onRemove={(tag) => {
              if (add.some((x) => x.toLowerCase() === tag.toLowerCase()))
                setAdd((a) => a.filter((x) => x.toLowerCase() !== tag.toLowerCase()));
              else setRemove((r) => [...r, tag]);
            }}
          />
          <div className="tagpanel__foot">
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!staged}
              onClick={() => {
                const a = add;
                const r = remove;
                setOpen(false);
                reset();
                void tagThreads(ids, a, r);
              }}
            >
              {staged ? `Tag ${n} ${n === 1 ? 'thread' : 'threads'}` : 'Choose tags first'}
            </Button>
            <Button type="button" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
