/**
 * ------------------------------------------------------------------
 *  Title    |  Menus
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One menu vocabulary for the "more" buttons and for
 *           |  right-click: the same items, icons, shortcuts and
 *           |  danger styling, opened from where you clicked.
 *  How      |  The menus family (Aperture's DropdownMenu and
 *           |  ContextMenu parts, UO1b) over one item list. Menus
 *           |  scale in from their trigger in 140 ms and never travel:
 *           |  they are used too often to perform.
 * ------------------------------------------------------------------
 */

import { DropdownMenu as DM } from '@nvx/aperture';
import { type ReactNode, useState } from 'react';
import { Icon, type IconName } from './Icon';
import { Kbd } from './primitives';

export type MenuEntry =
  | {
      kind?: 'item';
      label: string;
      icon?: IconName;
      keys?: string;
      /** A word or two beside the label, muted (a current value such as a folder name). */
      detail?: string;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    }
  | { kind: 'separator' }
  | { kind: 'label'; label: string }
  | { kind: 'sub'; label: string; icon?: IconName; items: MenuEntry[] };

/** The family's parts over either menu kit (DropdownMenu, or ContextMenu from ui/ContextMenu.tsx). */
export type Kit = typeof DM;

export function Entries({ kit, items }: { kit: Kit; items: MenuEntry[] }) {
  const K = kit;
  return (
    <>
      {items.map((e, i) => {
        // Two entries can share a label (two hidden panes both called "New pane"): the second takes its place in the key.
        const base = `${e.kind ?? 'item'}-${'label' in e ? e.label : i}`;
        const same = items
          .slice(0, i)
          .filter((o) => `${o.kind ?? 'item'}-${'label' in o ? o.label : ''}` === base).length;
        const key = same ? `${base}-${same}` : base;
        // biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity but their place
        if (e.kind === 'separator') return <K.Separator key={`sep-${i}`} />;
        if (e.kind === 'label') return <K.Label key={key}>{e.label}</K.Label>;
        if (e.kind === 'sub')
          return (
            <K.Sub key={key}>
              <K.SubTrigger>
                {e.icon ? <Icon name={e.icon} size={14} /> : <span className="ap-menu__noicon" />}
                <span className="ap-menu__text">{e.label}</span>
              </K.SubTrigger>
              <K.Portal>
                <K.SubContent>
                  <Entries kit={kit} items={e.items} />
                </K.SubContent>
              </K.Portal>
            </K.Sub>
          );
        return (
          <K.Item key={key} danger={e.danger} disabled={e.disabled} onSelect={e.onSelect}>
            {e.icon ? <Icon name={e.icon} size={14} /> : <span className="ap-menu__noicon" />}
            <span className="ap-menu__text">{e.label}</span>
            {e.detail ? <K.Detail>{e.detail}</K.Detail> : null}
            {e.keys ? (
              <K.Shortcut>
                <Kbd keys={e.keys} />
              </K.Shortcut>
            ) : null}
          </K.Item>
        );
      })}
    </>
  );
}

/**
 * A "more" button's menu. With `context` the same button also opens a second menu on right-click (a chip's
 * Why this value, Reset to default, Open in Settings): one trigger for both, so the page's layout is untouched.
 * The right-click menu is the same dropdown, opened by the context-menu event, so it needs no second menu kit
 * in the first download (ui/ContextMenu.tsx is for what is right-click only).
 */
export function DropMenu({
  trigger,
  items,
  context,
  align = 'end',
  side = 'bottom',
}: {
  trigger: ReactNode;
  items: MenuEntry[];
  context?: MenuEntry[];
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'bottom' | 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState(false);
  return (
    <DM.Root
      modal={false}
      {...(context && {
        // A press on the button opens the click menu; the context-menu event (right-click, the menu key, a
        // long press) opens the other. Closing either clears which was asked.
        open,
        onOpenChange: (o: boolean) => {
          setOpen(o);
          if (!o) setAsked(false);
        },
      })}
    >
      <DM.Trigger
        asChild
        {...(context && {
          onContextMenu: (e: React.MouseEvent) => {
            e.preventDefault();
            setAsked(true);
            setOpen(true);
          },
        })}
      >
        {trigger}
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align={align} side={side}>
          <Entries kit={DM} items={asked && context ? context : items} />
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}
