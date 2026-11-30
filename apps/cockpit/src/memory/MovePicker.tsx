/**
 * ------------------------------------------------------------------
 *  Title    |  Move to... (picker)
 *  Ref      |  ROADMAP 0.2.0 M6 · docs/memory.md "Changing one entry"
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Choose the memory file an entry moves to.
 *  How      |  A popover with a filter box over the files that exist,
 *           |  grouped as the browser groups them. Guide files never
 *           |  appear. A file that cannot take it is shown greyed with
 *           |  the reason (this file; a notebook that was deleted).
 *           |  About you and House rules say who reads them. Choosing a
 *           |  file moves at once: the row asks about sharing more
 *           |  widely only when Core says it matters.
 *  Note     |  Focus lands in the filter and returns to the row when
 *           |  the list closes; Esc closes it and nothing moves.
 * ------------------------------------------------------------------
 */

import { Popover } from '@nvx/aperture';
import type { MemoryFileSummary } from '@nvx/contracts';
import { Command } from 'cmdk';
import { type ReactNode, useMemo, useState } from 'react';
import { Icon } from '../ui/Icon';
import { GROUPS, isGuide } from './groups';

/** Why a file cannot take the entry, or null when it can. */
export function whyNot(f: Pick<MemoryFileSummary, 'path' | 'notebook'>, from: string): string | null {
  if (f.path === from) return 'Already here';
  if (f.notebook?.gone) return 'Its notebook was deleted';
  return null;
}

/** What a file's reach means for an entry moved into it, said only where it is not obvious. */
const REACH: Record<string, string> = { 'USER.md': 'every notebook', 'AGENTS.md': 'every notebook' };

export function MovePicker({
  open,
  onOpenChange,
  files,
  from,
  onPick,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  files: MemoryFileSummary[];
  from: string;
  onPick: (file: MemoryFileSummary) => void;
  /** The element the list opens beside. */
  children: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const grouped = useMemo(
    () =>
      GROUPS.map((g) => ({
        ...g,
        files: files
          .filter((f) => f.kind === g.kind && !isGuide(f.path))
          .sort((a, b) => a.path.localeCompare(b.path)),
      })).filter((g) => g.files.length > 0),
    [files],
  );

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        if (!o) setQuery('');
        onOpenChange(o);
      }}
    >
      <Popover.Anchor asChild>{children}</Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          className="mem-pick"
          align="end"
          sideOffset={6}
          collisionPadding={12}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('input')?.focus();
          }}
        >
          <Command label="Move this entry to a memory file" loop>
            <div className="mem-pick__search">
              <Icon name="search" size={13} />
              <Command.Input autoFocus placeholder="Move to…" value={query} onValueChange={setQuery} />
            </div>
            <Command.List className="mem-pick__list">
              <Command.Empty className="mem-pick__empty">No memory file matches.</Command.Empty>
              {grouped.map((g) => (
                <Command.Group key={g.kind} heading={g.label} className="mem-pick__group">
                  {g.files.map((f) => {
                    const why = whyNot(f, from);
                    const reach = REACH[f.path];
                    return (
                      <Command.Item
                        key={f.path}
                        value={`${f.title} ${f.path}`}
                        className="mem-pick__item"
                        disabled={why !== null}
                        onSelect={() => onPick(f)}
                      >
                        <span className="mem-pick__name">{f.title}</span>
                        <span className="mem-pick__path mute" data-num>
                          {f.path}
                        </span>
                        {why || reach ? (
                          <span className="mem-pick__note mute">{why ?? `Used by ${reach}`}</span>
                        ) : null}
                      </Command.Item>
                    );
                  })}
                </Command.Group>
              ))}
            </Command.List>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
