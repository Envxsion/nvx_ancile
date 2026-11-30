/**
 * ------------------------------------------------------------------
 *  Title    |  Dialog, ConfirmDialog
 *  Ref      |  UO1b · DX1 §05 (layer 5)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The dialogs family: a slab lifted to the gate layer over
 *           |  a scrim, with a title, a body, a foot of answers, an
 *           |  optional close button and a size (small, medium, large,
 *           |  or a sheet from the edge). ConfirmDialog is the one
 *           |  confirm: it names what happens and what is lost, and its
 *           |  button says the action again.
 *  How      |  Radix Dialog underneath (focus trap and return, Escape,
 *           |  the scrim's click). `Dialog` is the whole thing from
 *           |  props; `Dialog.Root`, `.Trigger`, `.Portal`, `.Overlay`,
 *           |  `.Content`, `.Title`, `.Description`, `.Close` are the
 *           |  parts for a screen that lays out its own body. Each part
 *           |  adds the family classes; `bare` keeps the behaviour and
 *           |  adds no look (the palette, the lightbox, a full view).
 *  Note     |  The face is clipped to its cut, which swallows a
 *           |  box-shadow, so the shadow is a filter on a frame round
 *           |  the face (dialog.css). The frame covers the window and
 *           |  takes no pointer, so a screen's rule that places the
 *           |  dialog (top, width, height) still reads the window.
 * ------------------------------------------------------------------
 */

import * as RD from '@radix-ui/react-dialog';
import { type ComponentPropsWithRef, type ReactNode, useId, useState } from 'react';
import { Button } from './button';

export type DialogSize = 'sm' | 'md' | 'lg' | 'sheet';

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

type Bare = { /** Keep the behaviour, add no family look. */ bare?: boolean };

function Overlay({ bare, className, ...rest }: ComponentPropsWithRef<typeof RD.Overlay> & Bare) {
  return <RD.Overlay {...rest} className={bare ? className : cx('ap-scrim', className)} />;
}

export interface DialogContentProps extends ComponentPropsWithRef<typeof RD.Content>, Bare {
  /** sm 400, md 560 (default), lg 760, sheet (full height from the right edge). */
  size?: DialogSize;
}

/** What had focus when the dialog opened, so focus goes back there when it closes (a dialog opened from state has no trigger). */
function useReturnFocus(onCloseAutoFocus: DialogContentProps['onCloseAutoFocus']) {
  const [opener] = useState(() =>
    typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null),
  );
  // UO1g: opened with the pointer, the opener takes its focus back without a ring (a violet box left drawn round
  // the bell after the centre closed). The first key pressed, or leaving it, brings the ring back; opened by
  // keyboard, focus returns with its ring as before.
  const [keyboard] = useState(() => {
    try {
      return !!opener?.matches(':focus-visible');
    } catch {
      return true;
    }
  });
  return (e: Event) => {
    onCloseAutoFocus?.(e);
    if (e.defaultPrevented || !opener?.isConnected || opener === document.body) return;
    e.preventDefault();
    if (!keyboard) {
      opener.setAttribute('data-quiet-return', '');
      const clear = () => {
        opener.removeAttribute('data-quiet-return');
        document.removeEventListener('keydown', clear, true);
        opener.removeEventListener('blur', clear);
      };
      document.addEventListener('keydown', clear, { capture: true, once: true });
      opener.addEventListener('blur', clear, { once: true });
    }
    opener.focus();
  };
}

function Content({ size = 'md', bare, className, children, onCloseAutoFocus, ...rest }: DialogContentProps) {
  const returnFocus = useReturnFocus(onCloseAutoFocus);
  if (bare)
    return (
      <RD.Content {...rest} onCloseAutoFocus={returnFocus} className={className}>
        {children}
      </RD.Content>
    );
  return (
    <div className="ap-dialog-frame" data-size={size}>
      <RD.Content
        {...rest}
        onCloseAutoFocus={returnFocus}
        className={cx('ap-dialog', className)}
        data-size={size}
      >
        {children}
      </RD.Content>
    </div>
  );
}

function Title({ bare, className, ...rest }: ComponentPropsWithRef<typeof RD.Title> & Bare) {
  return <RD.Title {...rest} className={bare ? className : cx('ap-dialog__title', className)} />;
}

function Description({ bare, className, ...rest }: ComponentPropsWithRef<typeof RD.Description> & Bare) {
  return <RD.Description {...rest} className={bare ? className : cx('ap-dialog__lede', className)} />;
}

/** The foot of answers: stays at the bottom of a long dialog while its body scrolls. */
export function DialogFooter({
  className,
  children,
  ...rest
}: ComponentPropsWithRef<'div'> & { children: ReactNode }) {
  return (
    <div {...rest} className={cx('ap-dialog__actions', className)}>
      {children}
    </div>
  );
}

/** The close mark in the corner; its name is "Close" unless the screen says what closing does. */
export function DialogCloseButton({ label = 'Close' }: { label?: string }) {
  return (
    <RD.Close asChild>
      <Button variant="bar" icon aria-label={label} className="ap-dialog__close">
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </Button>
    </RD.Close>
  );
}

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Names the thing: "Add a model", "Remove repo ancile?". */
  title: ReactNode;
  /** One or two lines under the title; read out as the dialog's description. */
  description?: ReactNode;
  size?: DialogSize;
  /** The answers, right-aligned; the main one last. */
  footer?: ReactNode;
  /** A close mark in the corner (default true). Escape and the scrim close it either way. */
  close?: boolean;
  /** Where the portal goes (the protected layer for a permission decision). */
  container?: HTMLElement | null;
  className?: string;
  /** Wait before closing on a press outside (a form that would lose typing). */
  onPointerDownOutside?: DialogContentProps['onPointerDownOutside'];
  onEscapeKeyDown?: DialogContentProps['onEscapeKeyDown'];
  children?: ReactNode;
}

function DialogBox({
  open,
  onOpenChange,
  title,
  description,
  size = 'md',
  footer,
  close = true,
  container,
  className,
  onPointerDownOutside,
  onEscapeKeyDown,
  children,
}: DialogProps) {
  return (
    <RD.Root open={open} onOpenChange={onOpenChange}>
      <RD.Portal container={container ?? undefined}>
        <Overlay />
        <Content
          size={size}
          className={className}
          // Radix names the description itself; with none, the dialog is described by nothing.
          {...(description ? {} : { 'aria-describedby': undefined })}
          onPointerDownOutside={onPointerDownOutside}
          onEscapeKeyDown={onEscapeKeyDown}
        >
          <div className="ap-dialog__head">
            <Title>{title}</Title>
            {close ? <DialogCloseButton /> : null}
          </div>
          {description ? (
            <RD.Description asChild>
              <div className="ap-dialog__lede">{description}</div>
            </RD.Description>
          ) : null}
          {children ? <div className="ap-dialog__body">{children}</div> : null}
          {footer ? <DialogFooter>{footer}</DialogFooter> : null}
        </Content>
      </RD.Portal>
    </RD.Root>
  );
}

/**
 * The dialogs family. `<Dialog open onOpenChange title footer>` draws one from props; the parts
 * (`Dialog.Root` … `Dialog.Close`) are Radix's with the family classes, for a screen that lays out its own.
 */
export const Dialog = /* @__PURE__ */ Object.assign(DialogBox, {
  Root: RD.Root,
  Trigger: RD.Trigger,
  Portal: RD.Portal,
  Close: RD.Close,
  Overlay,
  Content,
  Title,
  Description,
  Footer: DialogFooter,
  CloseButton: DialogCloseButton,
});

/* ---- Confirm ------------------------------------------------------------- */

export interface ConfirmCopy {
  /** A question naming the thing: "Remove repo ancile?" */
  title: string;
  /** What happens, and what does not. */
  body: ReactNode;
  /** What is lost for good, said plainly ("12 notes and their history"). A destructive confirm names it. */
  lost?: ReactNode;
  /** Says what happens: "Remove repo", "Revoke permission". */
  action: string;
  /** The way out. Defaults to "Cancel". */
  keep?: string;
  /** `primary` for a choice that is not destructive (sharing more widely); the default is `danger`. */
  tone?: 'danger' | 'primary';
}

export function ConfirmDialog({
  copy,
  onConfirm,
  onClose,
  container,
}: {
  /** null is closed. */
  copy: ConfirmCopy | null;
  onConfirm: () => void;
  onClose: () => void;
  container?: HTMLElement | null;
}) {
  const id = useId();
  const desc = `${id}-desc`;
  const danger = copy?.tone !== 'primary';
  return (
    <RD.Root open={Boolean(copy)} onOpenChange={(o) => !o && onClose()}>
      <RD.Portal container={container ?? undefined}>
        <Overlay />
        <Content
          size="sm"
          className="ap-confirm"
          aria-describedby={desc}
          data-tone={danger ? 'danger' : 'primary'}
        >
          <Title>{copy?.title}</Title>
          <div id={desc} className="ap-dialog__lede">
            {copy?.body}
            {copy?.lost ? (
              <p className="ap-confirm__lost">
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                  <path d="M7 1.5l6 11H1z" fill="none" stroke="currentColor" strokeWidth="1.4" />
                  <path
                    d="M7 5.5v3.2M7 10.4v.1"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                </svg>
                <span>{copy.lost}</span>
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" onClick={onClose}>
              {copy?.keep ?? 'Cancel'}
            </Button>
            <Button
              type="button"
              variant={danger ? 'danger' : 'primary'}
              onClick={() => {
                onConfirm();
                onClose();
              }}
            >
              {copy?.action}
            </Button>
          </DialogFooter>
        </Content>
      </RD.Portal>
    </RD.Root>
  );
}
