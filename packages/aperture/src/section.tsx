/**
 * ------------------------------------------------------------------
 *  Title    |  Section, Sections
 *  Ref      |  Clarity pass (25 Nov) · design note: clarity pass
 *           |  · Paseo design law (one card of rows, a hairline between)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  Segmentation you can see: a group of related controls
 *           |  or rows is one section, with a header (a title and at
 *           |  most one line of caption), a hairline under it, and
 *           |  its body on the closed spacing scale. A page that used
 *           |  to be one long run of rows becomes a few distinct
 *           |  blocks, each saying what it holds.
 *  How      |  `<Section title caption actions>` for a block that is
 *           |  always open; add `collapsible` (and `open`,
 *           |  `onToggle`, a one-line `summary` for the closed state)
 *           |  for one that folds, whose header is then one button
 *           |  with the chevron, the title and the summary on a
 *           |  line. `flush` leaves the body without padding, for
 *           |  rows that draw their own. `<Sections>` stacks several
 *           |  at one gap. section.css draws it and reads tokens
 *           |  only: spacing from --sp-1 to --sp-7, never a pixel.
 *  Note     |  The caption is one line; more words belong behind a
 *           |  help mark or a "More" in the body, not in the header
 *           |  (QU1). A collapsed body is inert and stays mounted,
 *           |  so the browser's find and `aria-controls` keep working.
 * ------------------------------------------------------------------
 */

import { type HTMLAttributes, type ReactNode, type Ref, useId } from 'react';

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

export interface SectionProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  /** The section's name. It is the heading, so it names the region for a screen reader. */
  title: ReactNode;
  /** One line under the title: what is in here. Muted, 13 px. */
  caption?: ReactNode;
  /** After the title on the right: a link or one small button ("Put back the defaults"). */
  actions?: ReactNode;
  /** The heading level, so the section sits right in the page's outline. */
  level?: 2 | 3 | 4;
  /** No padding in the body: its rows (or a table) bring their own. */
  flush?: boolean;
  /** Folds shut: the header becomes one button. */
  collapsible?: boolean;
  open?: boolean;
  onToggle?: () => void;
  /** Said beside the title while it is folded: what is in it. */
  summary?: ReactNode;
  /** Extra classes for the header button of a collapsible section (a screen's own recipe on top of ours). */
  toggleClassName?: string;
  /** Between the chevron and the summary in a collapsible header (a mark that belongs to the title). */
  titleEnd?: ReactNode;
  ref?: Ref<HTMLElement>;
}

export function Section({
  title,
  caption,
  actions,
  level = 2,
  flush,
  collapsible,
  open = true,
  onToggle,
  summary,
  toggleClassName,
  titleEnd,
  className,
  children,
  ...rest
}: SectionProps) {
  const bodyId = useId();
  const Heading = `h${level}` as 'h2' | 'h3' | 'h4';
  const shown = !collapsible || open;
  return (
    <section
      {...rest}
      className={cx('ap-section', collapsible && 'ap-section--fold', className)}
      data-open={collapsible ? open : undefined}
    >
      {collapsible ? (
        <header className="ap-section__head">
          <Heading className="ap-section__fold">
            <button
              type="button"
              className={cx('ap-section__toggle', toggleClassName)}
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={onToggle}
            >
              <svg className="ap-section__chev" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path
                  d="M6 4l4 4-4 4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span className="ap-section__title">{title}</span>
              {titleEnd}
              {!open && summary ? (
                <span
                  className="ap-section__summary"
                  title={typeof summary === 'string' ? summary : undefined}
                >
                  {summary}
                </span>
              ) : null}
            </button>
          </Heading>
          {actions ? <div className="ap-section__actions">{actions}</div> : null}
        </header>
      ) : (
        <header className="ap-section__head">
          <div className="ap-section__words">
            <Heading className="ap-section__title">{title}</Heading>
            {caption ? <p className="ap-section__caption">{caption}</p> : null}
          </div>
          {actions ? <div className="ap-section__actions">{actions}</div> : null}
        </header>
      )}
      {collapsible ? (
        <div className="ap-section__collapse" id={bodyId} data-open={open} inert={!open}>
          <div className="ap-section__clip">
            <div className={cx('ap-section__body', flush && 'ap-section__body--flush')}>{children}</div>
          </div>
        </div>
      ) : children !== undefined && children !== null && children !== false ? (
        // A section with nothing under its header (a title, a caption and a control beside them) draws no body.
        <div className={cx('ap-section__body', flush && 'ap-section__body--flush')}>
          {shown ? children : null}
        </div>
      ) : null}
    </section>
  );
}

/** Several sections one under the other, at the one gap between blocks. */
export function Sections({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={cx('ap-sections', className)}>
      {children}
    </div>
  );
}
