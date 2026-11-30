/**
 * ------------------------------------------------------------------
 *  Title    |  The raised layers' behaviour and sheets
 *  Ref      |  UO1b (§8)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Each family answers the keyboard and the hand the way
 *           |  its contract says: a dialog keeps focus inside and gives
 *           |  it back, Escape closes; a confirm names what is lost; a
 *           |  menu moves with the arrows, Home, End and a typed letter
 *           |  and opens a submenu to the right; a tooltip is never a
 *           |  control's only name and opens on a long press; a toast
 *           |  closes, swipes away and goes back from a short drag.
 *           |  The sheets use tokens only and key Reduced motion on
 *           |  Ancile's own setting.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Button,
  ConfirmDialog,
  Dialog,
  DropdownMenu as DM,
  hasOwnName,
  ToastFace,
  Tooltip,
  TooltipProvider,
  useSwipeAway,
} from '@nvx/aperture';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const APERTURE = join(__dirname, '..', '..', '..', 'packages', 'aperture', 'src');

/* ---- Dialogs --------------------------------------------------------------- */

function Opener({ onOpenChange }: { onOpenChange?: (o: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const change = (o: boolean) => {
    setOpen(o);
    onOpenChange?.(o);
  };
  return (
    <>
      <button type="button" onClick={() => change(true)}>
        Rename
      </button>
      <Dialog
        open={open}
        onOpenChange={change}
        title="Rename notebook"
        description="The new name shows in the rail."
        footer={
          <>
            <Button onClick={() => change(false)}>Cancel</Button>
            <Button variant="primary">Rename notebook</Button>
          </>
        }
      >
        <input aria-label="Name" />
      </Dialog>
    </>
  );
}

describe('dialogs', () => {
  it('moves focus inside on open, keeps it there, and gives it back on close', async () => {
    render(<Opener />);
    const opener = screen.getByRole('button', { name: 'Rename' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Rename notebook' });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    expect(dialog).toHaveAccessibleDescription('The new name shows in the rail.');
    // The family's face and the frame that carries its shadow.
    expect(dialog).toHaveClass('ap-dialog');
    expect(dialog.parentElement).toHaveClass('ap-dialog-frame');
    // Focus leaving the last control comes back round (the trap).
    const last = screen.getByRole('button', { name: 'Rename notebook' });
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('closes on Escape and says so', async () => {
    const changed = vi.fn();
    render(<Opener onOpenChange={changed} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(changed).toHaveBeenLastCalledWith(false);
  });

  it('has a close mark named Close, and the parts add the family classes or none when bare', async () => {
    render(
      <Dialog.Root open>
        <Dialog.Portal>
          <Dialog.Overlay data-testid="scrim" />
          <Dialog.Content aria-describedby={undefined} size="lg" className="own">
            <Dialog.Title>Add a model</Dialog.Title>
            <Dialog.CloseButton />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Add a model' });
    expect(dialog).toHaveClass('ap-dialog', 'own');
    expect(dialog).toHaveAttribute('data-size', 'lg');
    expect(screen.getByTestId('scrim')).toHaveClass('ap-scrim');
    expect(screen.getByText('Add a model')).toHaveClass('ap-dialog__title');
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('a bare part keeps the behaviour and adds no look', async () => {
    render(
      <Dialog.Root open>
        <Dialog.Portal>
          <Dialog.Content bare aria-describedby={undefined} className="palette">
            <Dialog.Title bare className="sr-only">
              Keystone
            </Dialog.Title>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Keystone' });
    expect(dialog.className).toBe('palette');
    expect(dialog.parentElement).not.toHaveClass('ap-dialog-frame');
  });

  it('a destructive confirm names what is lost, and its button says the action again', async () => {
    const confirm = vi.fn();
    const close = vi.fn();
    render(
      <ConfirmDialog
        copy={{
          title: 'Delete notebook Research?',
          body: 'It leaves the rail.',
          lost: '12 threads and their history are deleted for good.',
          action: 'Delete notebook',
        }}
        onConfirm={confirm}
        onClose={close}
      />,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Delete notebook Research?' });
    expect(dialog).toHaveAccessibleDescription(/12 threads and their history are deleted for good/);
    const act = screen.getByRole('button', { name: 'Delete notebook' });
    expect(act).toHaveClass('ap-btn--danger');
    fireEvent.click(act);
    expect(confirm).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalled();
  });
});

/* ---- Menus ------------------------------------------------------------------ */

function Menu({ onPick = () => undefined }: { onPick?: (v: string) => void }) {
  const [pin, setPin] = useState(false);
  return (
    <DM.Root modal={false}>
      <DM.Trigger asChild>
        <button type="button">Notebook</button>
      </DM.Trigger>
      <DM.Portal>
        <DM.Content>
          <DM.Item onSelect={() => onPick('copy')}>Copy link</DM.Item>
          <DM.Item disabled onSelect={() => onPick('share')}>
            Share
          </DM.Item>
          <DM.Item onSelect={() => onPick('branch')}>Branch</DM.Item>
          <DM.CheckboxItem checked={pin} onCheckedChange={(v) => setPin(v === true)}>
            Pin
          </DM.CheckboxItem>
          <DM.Sub>
            <DM.SubTrigger>Move to</DM.SubTrigger>
            <DM.Portal>
              <DM.SubContent>
                <DM.Item onSelect={() => onPick('archive')}>Archive</DM.Item>
              </DM.SubContent>
            </DM.Portal>
          </DM.Sub>
          <DM.Item danger onSelect={() => onPick('delete')}>
            Delete
          </DM.Item>
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}

const focused = () => document.activeElement?.textContent;

describe('menus', () => {
  async function open() {
    const trigger = screen.getByRole('button', { name: 'Notebook' });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    await waitFor(() => expect(focused()).toBe('Copy link'));
    return menu;
  }

  it('moves with the arrows, skipping a disabled item, and with Home and End', async () => {
    render(<Menu />);
    const menu = await open();
    expect(menu).toHaveClass('ap-menu');
    // Radix moves focus a tick after the key (it never focuses inside a keydown), so each step waits for it.
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' });
    await waitFor(() => expect(focused()).toBe('Branch'));
    fireEvent.keyDown(document.activeElement as Element, { key: 'End' });
    await waitFor(() => expect(focused()).toBe('Delete'));
    fireEvent.keyDown(document.activeElement as Element, { key: 'Home' });
    await waitFor(() => expect(focused()).toBe('Copy link'));
  });

  it('jumps to an item by its first letter (type-ahead)', async () => {
    render(<Menu />);
    await open();
    fireEvent.keyDown(document.activeElement as Element, { key: 'd' });
    await waitFor(() => expect(focused()).toBe('Delete'));
  });

  it('opens a submenu to the right and comes back to the left', async () => {
    const pick = vi.fn();
    render(<Menu onPick={pick} />);
    await open();
    const sub = screen.getByRole('menuitem', { name: 'Move to' });
    sub.focus();
    fireEvent.keyDown(sub, { key: 'ArrowRight' });
    await waitFor(() => expect(focused()).toBe('Archive'));
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowLeft' });
    await waitFor(() => expect(focused()).toContain('Move to'));
  });

  it('ticks a check item in ink, and marks a danger item', async () => {
    render(<Menu />);
    await open();
    const pin = screen.getByRole('menuitemcheckbox', { name: 'Pin' });
    expect(pin).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(pin);
    // The menu closes on a pick; open it again to read the tick.
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await open();
    expect(screen.getByRole('menuitemcheckbox', { name: 'Pin' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toHaveAttribute('data-danger');
  });

  it('closes on Escape and gives focus back to its trigger', async () => {
    render(<Menu />);
    await open();
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Notebook' }));
  });
});

/* ---- Tooltips ---------------------------------------------------------------- */

describe('tooltips', () => {
  afterEach(() => vi.useRealTimers());

  it('is never the only name: the control keeps its own, the tooltip describes it', async () => {
    render(
      <TooltipProvider>
        <Tooltip content="Copy the answer">
          <button type="button" aria-label="Copy">
            C
          </button>
        </Tooltip>
      </TooltipProvider>,
    );
    const btn = screen.getByRole('button', { name: 'Copy' });
    btn.focus();
    fireEvent.focus(btn);
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent('Copy the answer');
    expect(btn).toHaveAccessibleName('Copy');
  });

  it('reports a control that has no name of its own', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(
      <TooltipProvider>
        <Tooltip content="Copy">
          <button type="button">
            <svg aria-hidden="true" />
          </button>
        </Tooltip>
      </TooltipProvider>,
    );
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/no name of its own/), expect.anything());
    warn.mockRestore();
    const named = document.createElement('button');
    named.setAttribute('aria-label', 'Copy');
    expect(hasOwnName(named)).toBe(true);
    expect(hasOwnName(document.createElement('button'))).toBe(false);
  });

  it('opens on a long press by touch, and a tap still works the control', async () => {
    vi.useFakeTimers();
    const tap = vi.fn();
    render(
      <TooltipProvider>
        <Tooltip content="Copy the answer">
          <button type="button" aria-label="Copy" onClick={tap}>
            C
          </button>
        </Tooltip>
      </TooltipProvider>,
    );
    const btn = screen.getByRole('button', { name: 'Copy' });
    const down = new MouseEvent('pointerdown', { bubbles: true, button: 0 });
    Object.defineProperty(down, 'pointerType', { value: 'touch' });
    act(() => {
      btn.dispatchEvent(down);
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getAllByText('Copy the answer').length).toBeGreaterThan(0);
    fireEvent.click(btn);
    expect(tap).toHaveBeenCalledOnce();
  });
});

/* ---- Toasts ------------------------------------------------------------------ */

function Toast({ onAway }: { onAway: () => void }) {
  const swipe = useSwipeAway(onAway);
  return (
    <div className="ap-toast" data-testid="toast" style={swipe.style} {...swipe.handlers}>
      <ToastFace
        level="success"
        icon={<span />}
        title="Moved 3 notes"
        onClose={onAway}
        closeIcon={<span />}
        actions={<Button variant="link">Undo</Button>}
      />
    </div>
  );
}

const pointer = (el: Element, type: string, clientX: number) => {
  const e = new MouseEvent(type, { bubbles: true, clientX, button: 0 });
  act(() => {
    el.dispatchEvent(e);
  });
};

describe('toasts', () => {
  it('closes from its close button', () => {
    const away = vi.fn();
    render(<Toast onAway={away} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(away).toHaveBeenCalledOnce();
  });

  it('a swipe past the line sends it away; a short drag puts it back', () => {
    const away = vi.fn();
    render(<Toast onAway={away} />);
    const toast = screen.getByTestId('toast');
    // A short drag (and too short to be a flick) goes back.
    pointer(toast, 'pointerdown', 100);
    pointer(toast, 'pointermove', 120);
    expect(toast.style.translate).toBe('20px 0');
    pointer(toast, 'pointerup', 120);
    expect(away).not.toHaveBeenCalled();
    expect(toast.style.translate).toBe('');
    pointer(toast, 'pointerdown', 100);
    pointer(toast, 'pointermove', 220);
    pointer(toast, 'pointerup', 220);
    expect(away).toHaveBeenCalledOnce();
  });

  it('a press on its Undo never starts a swipe', () => {
    const away = vi.fn();
    render(<Toast onAway={away} />);
    const undo = screen.getByRole('button', { name: 'Undo' });
    pointer(undo, 'pointerdown', 100);
    pointer(screen.getByTestId('toast'), 'pointermove', 300);
    pointer(screen.getByTestId('toast'), 'pointerup', 300);
    expect(away).not.toHaveBeenCalled();
  });
});

/* ---- The sheets ---------------------------------------------------------------- */

describe('the five sheets', () => {
  const SHEETS = ['dialog.css', 'menu.css', 'popover.css', 'tooltip.css', 'toast.css'];
  const read = (f: string) => readFileSync(join(APERTURE, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  it('use tokens only: no literal colour outside forced colours', () => {
    for (const f of SHEETS) {
      const css = read(f).replace(/@media \(forced-colors: active\) \{[\s\S]*$/, '');
      expect(css, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(css, f).not.toMatch(/\brgba?\(\s*\d/);
    }
  });

  it('key Reduced motion on Ancile’s setting, never the media query', () => {
    for (const f of SHEETS) {
      const css = read(f);
      expect(css, f).not.toMatch(/prefers-reduced-motion/);
      if (/animation:/.test(css) && !/animation: none/.test(css.split('\n')[0] ?? ''))
        expect(css, f).toMatch(/:root\[data-motion='reduced'\]/);
    }
  });

  it('give every raised face its shadow on a frame, never on the clipped face', () => {
    expect(read('dialog.css')).toMatch(/\.ap-dialog-frame \{[^}]*filter: var\(--drop-5\)/);
    expect(read('menu.css')).toMatch(/:has\(> \.ap-menu\) \{\s*filter: var\(--drop-4\)/);
    expect(read('popover.css')).toMatch(/:has\(> \.ap-pop\) \{\s*filter: var\(--drop-4\)/);
    expect(read('toast.css')).toMatch(/\.ap-toaster \{[^}]*filter: var\(--drop-4\)/);
  });
});
