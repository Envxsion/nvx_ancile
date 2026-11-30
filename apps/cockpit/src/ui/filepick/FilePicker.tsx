/**
 * ------------------------------------------------------------------
 *  Title    |  File picker and drop zone
 *  Ref      |  ROADMAP FP1 · DESIGN.md (One file picker)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one way to give NVX Ancile files: attachments,
 *           |  sources, imports, backups, avatars. A drop area that
 *           |  shows only while you drag and says what will happen
 *           |  ("Add 3 files as sources"); paste for files and links;
 *           |  folders; limits said before you choose; progress; and
 *           |  the native dialog opens only from its own Browse button.
 *  How      |  `useDropTarget` listens for a drag over the window (or
 *           |  one element) and hands the drop to `onIntake`. The
 *           |  newest enabled window target wins, so a dialog over a
 *           |  page takes the drop. `FilePicker` is the resting
 *           |  control: Browse button, limits line, paste, refusals,
 *           |  progress. `DropVeil` is the zone. `BrowseButton` is
 *           |  the small form for toolbars.
 *  Note     |  Without a pointer: Browse is a real button, the group
 *           |  takes Ctrl+V, and a status line reads out what was
 *           |  taken and what was left out. The zone is decoration
 *           |  (aria-hidden) because it only exists mid-drag.
 *           |  Desktop app: TODO(phase-3): the native dialog remembers
 *           |  the last folder per kind (DK5 with the Tauri dialog).
 * ------------------------------------------------------------------
 */

import { Button, buttonClass } from '@nvx/aperture';
import {
  type ButtonHTMLAttributes,
  forwardRef,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { Icon } from '../Icon';
import {
  acceptAttr,
  dragCount,
  dropWords,
  type Intake,
  limitsLine,
  type PickKind,
  type PickRules,
  privateLine,
  type Refusal,
  RULES,
  readDrop,
  readPaste,
  settle,
} from './intake';

export interface Picked {
  files: File[];
  links: string[];
}

/* ---------------------------------------------------------------- drop target */

interface Target {
  id: number;
  enabled: () => boolean;
}
const stack: Target[] = [];
let nextId = 1;
const topOf = (id: number) => [...stack].reverse().find((t) => t.enabled())?.id === id;

export interface DropState {
  dragging: boolean;
  /** Files in the drag (names are not readable until the drop). */
  files: number;
  link: boolean;
}

const IDLE: DropState = { dragging: false, files: 0, link: false };

/**
 * Listen for a drag of files or a link. `scope: 'window'` takes any drag over the page unless
 * it is over an element marked `data-filepick-scope` (which has a target of its own); a ref takes
 * only drags over that element. The drop is read inside the drop event.
 */
export function useDropTarget(opts: {
  enabled?: boolean;
  rules: PickRules;
  scope?: 'window' | RefObject<HTMLElement | null>;
  onIntake: (i: Intake) => void;
}): DropState {
  const { enabled = true, rules, scope = 'window', onIntake } = opts;
  const [state, setState] = useState<DropState>(IDLE);
  const live = useRef({ onIntake, rules, enabled });
  live.current = { onIntake, rules, enabled };
  const idRef = useRef(0);

  useEffect(() => {
    const el = scope === 'window' ? document : scope.current;
    if (!el) return;
    const win = scope === 'window';
    const id = nextId++;
    idRef.current = id;
    if (win) stack.push({ id, enabled: () => live.current.enabled });
    let depth = 0;
    const mine = (e: Event) => {
      if (!live.current.enabled) return false;
      if (win) {
        if (!topOf(id)) return false;
        const t = e.target as Element | null;
        if (t && 'closest' in t && t.closest('[data-filepick-scope]')) return false;
      }
      return true;
    };
    const carries = (e: DragEvent) => {
      const d = dragCount(e.dataTransfer);
      return d.hasFiles || (live.current.rules.links && d.hasLink) ? d : null;
    };
    const enter = (e: Event) => {
      const de = e as DragEvent;
      const d = carries(de);
      if (!d || !mine(e)) return;
      depth++;
      de.preventDefault();
      setState({ dragging: true, files: d.files, link: d.hasLink });
    };
    const over = (e: Event) => {
      const de = e as DragEvent;
      if (!carries(de) || !mine(e)) return;
      de.preventDefault();
      if (de.dataTransfer) de.dataTransfer.dropEffect = 'copy';
      setState((s) =>
        s.dragging ? s : { dragging: true, files: dragCount(de.dataTransfer).files, link: false },
      );
    };
    const leave = (e: Event) => {
      if (!mine(e) && depth === 0) return;
      depth = Math.max(0, depth - 1);
      // A drag that leaves the window has no relatedTarget.
      if (depth === 0 || !(e as DragEvent).relatedTarget) {
        depth = 0;
        setState(IDLE);
      }
    };
    const drop = (e: Event) => {
      const de = e as DragEvent;
      depth = 0;
      setState(IDLE);
      if (!carries(de) || !mine(e) || !de.dataTransfer) return;
      de.preventDefault();
      const { rules: r } = live.current;
      void readDrop(de.dataTransfer, { folders: r.folders, links: r.links }).then((i) =>
        live.current.onIntake(i),
      );
    };
    // A drag cancelled with Escape fires no leave on some browsers.
    const end = () => {
      depth = 0;
      setState(IDLE);
    };
    el.addEventListener('dragenter', enter);
    el.addEventListener('dragover', over);
    el.addEventListener('dragleave', leave);
    el.addEventListener('drop', drop);
    window.addEventListener('dragend', end);
    window.addEventListener('blur', end);
    return () => {
      el.removeEventListener('dragenter', enter);
      el.removeEventListener('dragover', over);
      el.removeEventListener('dragleave', leave);
      el.removeEventListener('drop', drop);
      window.removeEventListener('dragend', end);
      window.removeEventListener('blur', end);
      const at = stack.findIndex((t) => t.id === id);
      if (at >= 0) stack.splice(at, 1);
    };
  }, [scope]);

  return state;
}

/* ---------------------------------------------------------------- the zone */

/** The drop area. It exists only while a drag is over: nothing sits on the screen waiting. */
export function DropVeil({
  show,
  words,
  blockedWords,
  fixed = true,
  icon = 'upload',
  note,
}: {
  show: boolean;
  /** What will happen: "Add 3 files as sources". */
  words: string;
  /** Set when a drop would be refused: the words say why and the zone turns neutral. */
  blockedWords?: string;
  /** Over the whole window (the default), or over its nearest positioned parent. */
  fixed?: boolean;
  icon?: 'upload' | 'notebook';
  /** One quiet line under the words (private notebooks). */
  note?: string;
}) {
  if (!show) return null;
  return (
    <div
      className="filepick__veil"
      data-fixed={fixed || undefined}
      data-blocked={blockedWords ? true : undefined}
      aria-hidden="true"
    >
      <Icon name={icon} size={24} />
      <span className="filepick__veil-words">{blockedWords ?? words}</span>
      {note ? <span className="filepick__veil-note">{note}</span> : null}
    </div>
  );
}

/* ---------------------------------------------------------------- Browse */

type BrowseProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'type' | 'children'> & {
  kind: PickKind;
  rules?: PickRules;
  onFiles: (files: File[], fromFolder: boolean) => void;
  /** Choose a folder instead of files. */
  folder?: boolean;
  icon?: 'upload' | 'folder' | 'attach' | 'image' | 'file';
  /** Narrow the native dialog (the composer's image button offers only images). */
  accept?: string;
  children?: ReactNode;
};

/**
 * The only way the native dialog opens. One real button; the file input is made when it is
 * pressed, so the button can sit under a tooltip or in a toolbar as a single element.
 */
export const BrowseButton = forwardRef<HTMLButtonElement, BrowseProps>(function BrowseButton(
  {
    kind,
    rules: given,
    onFiles,
    folder = false,
    icon = 'upload',
    accept,
    children,
    className = buttonClass({ variant: 'quiet' }),
    ...rest
  },
  ref,
) {
  const rules = given ?? RULES[kind];
  const open = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = rules.multiple || folder;
    const attr = accept ?? acceptAttr(rules);
    if (folder) {
      input.setAttribute('webkitdirectory', '');
      input.setAttribute('directory', '');
    } else if (attr) input.accept = attr;
    input.onchange = () => {
      const list = Array.from(input.files ?? []);
      if (list.length) onFiles(list, folder);
    };
    input.click();
  };
  return (
    <button ref={ref} type="button" className={className} {...rest} onClick={open}>
      <Icon name={icon} size={14} />
      {children}
    </button>
  );
});

/* ---------------------------------------------------------------- the picker */

export interface UploadRow {
  name: string;
  size: number;
  /** 0 to 1. */
  progress: number;
  state: 'waiting' | 'sending' | 'done' | 'failed';
}

export function FilePicker({
  kind,
  rules: given,
  onPick,
  have = [],
  privateNotebook,
  disabledReason,
  uploads,
  browseLabel,
  pasteHint = true,
  scope = 'window',
  veilWords,
  name,
  seed,
}: {
  kind: PickKind;
  rules?: PickRules;
  /** What was taken. Files already judged; links as typed or dropped. */
  onPick: (picked: Picked) => void;
  /** Names already added, so a repeat is said rather than doubled. */
  have?: string[];
  privateNotebook?: boolean;
  /** Set when picking is off right now: it says why, and Browse is disabled. */
  disabledReason?: string;
  uploads?: UploadRow[];
  browseLabel?: string;
  pasteHint?: boolean;
  /** 'window': a drag anywhere on the page lands here (the default). 'self': only on this control. */
  scope?: 'window' | 'self';
  /** Overrides the zone's words (for a pick with its own meaning). */
  veilWords?: (n: { files: number; link: boolean }) => string;
  /** Accessible name of the group. */
  name?: string;
  /** The gallery draws states that need a drag or a refusal in hand: they start from here. */
  seed?: { refused?: Refusal[]; drag?: { files: number; link: boolean } };
}) {
  const rules = given ?? RULES[kind];
  const root = useRef<HTMLDivElement>(null);
  const limitsId = useId();
  const [refused, setRefused] = useState<Refusal[]>(seed?.refused ?? []);
  const [status, setStatus] = useState('');
  const off = !!disabledReason;

  const take = useCallback(
    (i: Intake) => {
      const s = settle(i, rules, have);
      setRefused(s.refused);
      const took = s.files.length + s.links.length;
      const parts: string[] = [];
      if (took)
        parts.push(
          `${s.files.length ? `${s.files.length} ${s.files.length === 1 ? rules.noun.one : rules.noun.many}` : ''}${s.files.length && s.links.length ? ' and ' : ''}${s.links.length ? `${s.links.length} ${s.links.length === 1 ? 'link' : 'links'}` : ''} taken.`,
        );
      if (s.refused.length) parts.push(`${s.refused.length} left out.`);
      setStatus(parts.join(' '));
      if (took) onPick({ files: s.files, links: s.links });
    },
    [rules, have, onPick],
  );

  const live = useDropTarget({
    enabled: !off,
    rules,
    scope: scope === 'self' ? root : 'window',
    onIntake: take,
  });
  const drag: DropState = seed?.drag ? { dragging: true, ...seed.drag } : live;

  const words = veilWords
    ? veilWords({ files: drag.files, link: drag.link })
    : dropWords(rules, { files: drag.files, links: drag.link && !drag.files ? 1 : 0 });

  return (
    <div
      ref={root}
      className="filepick"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the group takes pasted files and links from the keyboard
      tabIndex={0}
      role="group"
      aria-label={name ?? `Add ${rules.noun.many}`}
      aria-describedby={limitsId}
      data-filepick-scope={scope === 'self' ? '' : undefined}
      data-off={off || undefined}
      data-covered={(scope === 'self' && drag.dragging) || undefined}
      onPaste={(e) => {
        if (off) return;
        const i = readPaste(e.clipboardData, { links: rules.links });
        if (!i.files.length && !i.links.length) return;
        e.preventDefault();
        take(i);
      }}
    >
      <div className="filepick__row">
        <BrowseButton
          kind={kind}
          rules={rules}
          disabled={off}
          aria-describedby={limitsId}
          className={buttonClass({ variant: 'primary' })}
          onFiles={(files) => take({ files, links: [], folders: 0, unreadable: [], capped: false })}
        >
          {browseLabel ?? (rules.multiple ? 'Browse files' : 'Browse')}
        </BrowseButton>
        {rules.folders ? (
          <BrowseButton
            kind={kind}
            rules={rules}
            folder
            icon="folder"
            disabled={off}
            className={buttonClass({ variant: 'quiet' })}
            onFiles={(files) => take({ files, links: [], folders: 0, unreadable: [], capped: false })}
          >
            Browse a folder
          </BrowseButton>
        ) : null}
      </div>
      <p id={limitsId} className="filepick__limits mute">
        {disabledReason ?? limitsLine(rules)}
        {!off && pasteHint ? (
          <>
            {' '}
            {rules.links
              ? 'Paste files or links here, or drag them in.'
              : 'Paste a file here, or drag it in.'}
          </>
        ) : null}
      </p>
      {privateNotebook ? <p className="filepick__private mute">{privateLine}</p> : null}

      {uploads?.length ? (
        <ul className="filepick__uploads" aria-label="Uploads">
          {uploads.map((u, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the same name can be sent twice
            <li key={`${u.name}-${i}`} data-state={u.state}>
              <span className="filepick__upname" dir="auto">
                {u.name}
              </span>
              {u.state === 'sending' || u.state === 'waiting' ? (
                <span
                  className="filepick__bar"
                  role="progressbar"
                  aria-label={`Sending ${u.name}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(u.progress * 100)}
                >
                  <span style={{ transform: `scaleX(${u.progress})` }} />
                </span>
              ) : (
                <span className="mute">{u.state === 'done' ? 'Added' : 'Could not send'}</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {refused.length ? (
        <div className="filepick__refused" role="alert">
          <ul>
            {refused.slice(0, 5).map((r, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: names can repeat across reasons
              <li key={`${r.name}-${i}`} data-reason={r.reason}>
                <Icon name="warn" size={13} />
                <span dir="auto">{r.words}</span>
              </li>
            ))}
          </ul>
          {refused.length > 5 ? <p className="mute">And {refused.length - 5} more left out.</p> : null}
          <Button type="button" size="sm" onClick={() => setRefused([])}>
            Dismiss
          </Button>
        </div>
      ) : null}

      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>
      <DropVeil
        show={drag.dragging}
        words={words}
        fixed={scope === 'window'}
        note={privateNotebook ? privateLine : undefined}
      />
    </div>
  );
}
