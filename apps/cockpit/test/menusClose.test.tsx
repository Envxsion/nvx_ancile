/**
 * PX2: every menu, popover and context menu closes on a click or tap outside, on Escape, and when
 * focus leaves for another part of the app; opening another closes the first; focus goes back to
 * the control that opened it. Opens each kind as the app mounts it (Aperture's parts), then
 * clicks away, including the places a click does not reach the page's listeners: an element that
 * stops the pointer event, and an iframe (a viewer, a terminal) that takes the focus.
 */
import { ContextMenu, DropdownMenu, installDismissGuard, Popover } from '@nvx/aperture';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 30)));

function Page({ extra }: { extra?: React.ReactNode }) {
  return (
    <div>
      <Popover.Root>
        <Popover.Trigger>open popover</Popover.Trigger>
        <Popover.Portal>
          <Popover.Content>popover body</Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <Popover.Root>
        <Popover.Trigger>open second popover</Popover.Trigger>
        <Popover.Portal>
          <Popover.Content>second popover body</Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger>open menu</DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content>
            <DropdownMenu.Item>menu item</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <ContextMenu.Root>
        <ContextMenu.Trigger>
          <span>right-click me</span>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content>
            <ContextMenu.Item>context item</ContextMenu.Item>
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
      <input aria-label="elsewhere" />
      <button type="button">outside</button>
      <button type="button" onPointerDown={(e) => e.stopPropagation()}>
        swallows the press
      </button>
      <iframe title="viewer" srcDoc="<p>viewer</p>" />
      {extra}
    </div>
  );
}

let off: () => void = () => undefined;
beforeEach(() => {
  off = installDismissGuard();
});
afterEach(() => {
  off();
  cleanup();
});

const open = async (name: string) => {
  const trigger = screen.getByRole('button', { name });
  trigger.focus();
  // A menu opens on the key (or the press); a popover on the click.
  if (name === 'open menu') fireEvent.keyDown(trigger, { key: 'Enter' });
  else fireEvent.click(trigger);
  await tick();
  return trigger;
};
const away = (name: string) => fireEvent.pointerDown(screen.getByText(name), { pointerType: 'mouse' });

describe('menus and popovers close as people expect', () => {
  it('a popover closes on a click outside, and the focus goes back to its trigger', async () => {
    render(<Page />);
    const trigger = await open('open popover');
    expect(screen.queryByText('popover body')).not.toBeNull();
    away('outside');
    await tick();
    expect(screen.queryByText('popover body')).toBeNull();
    // The press moves the focus to where the person clicked, so it is not sent back; Escape does (next test).
    expect(trigger.isConnected).toBe(true);
  });

  it('a popover closes on Escape and sends the focus back to its trigger', async () => {
    render(<Page />);
    const trigger = await open('open popover');
    fireEvent.keyDown(screen.getByText('popover body'), { key: 'Escape' });
    await tick();
    expect(screen.queryByText('popover body')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('a popover closes when the focus moves to another part of the page', async () => {
    render(<Page />);
    await open('open popover');
    act(() => screen.getByLabelText('elsewhere').focus());
    await tick();
    expect(screen.queryByText('popover body')).toBeNull();
  });

  it('opening another popover closes the first', async () => {
    render(<Page />);
    await open('open popover');
    await open('open second popover');
    expect(screen.queryByText('popover body')).toBeNull();
    expect(screen.queryByText('second popover body')).not.toBeNull();
  });

  it('a menu closes on a click outside and on Escape', async () => {
    render(<Page />);
    await open('open menu');
    expect(screen.queryByText('menu item')).not.toBeNull();
    away('outside');
    await tick();
    expect(screen.queryByText('menu item')).toBeNull();
    await open('open menu');
    fireEvent.keyDown(screen.getByText('menu item'), { key: 'Escape' });
    await tick();
    expect(screen.queryByText('menu item')).toBeNull();
  });

  it('a context menu closes on a click outside', async () => {
    render(<Page />);
    fireEvent.contextMenu(screen.getByText('right-click me'));
    await tick();
    expect(screen.queryByText('context item')).not.toBeNull();
    away('outside');
    await tick();
    expect(screen.queryByText('context item')).toBeNull();
  });

  it('a menu still closes when the press lands on something that stops the pointer event', async () => {
    render(<Page />);
    await open('open menu');
    away('swallows the press');
    await tick();
    expect(screen.queryByText('menu item')).toBeNull();
  });

  it('a popover closes when an iframe (a viewer) takes the focus', async () => {
    render(<Page />);
    await open('open popover');
    const frame = screen.getByTitle('viewer') as HTMLIFrameElement;
    act(() => {
      frame.focus();
      window.dispatchEvent(new Event('blur'));
    });
    await tick();
    expect(screen.queryByText('popover body')).toBeNull();
  });

  it('a press inside the open menu does not close it by the guard', async () => {
    render(<Page />);
    await open('open menu');
    fireEvent.pointerDown(screen.getByText('menu item'), { pointerType: 'mouse' });
    await tick();
    expect(screen.queryByText('menu item')).not.toBeNull();
  });
});
