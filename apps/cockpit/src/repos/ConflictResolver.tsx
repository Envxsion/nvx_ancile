/**
 * ------------------------------------------------------------------
 *  Title    |  Resolve conflicts, side by side
 *  Ref      |  DESIGN.md §17 · RP1bc items 3 and 4 · docs/repos.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  After a merge (or a rebase, cherry-pick, revert or a
 *           |  stash) stops on conflicts: the files listed, and for
 *           |  each the two sides of every conflicting part next to
 *           |  each other, with Keep mine, Keep theirs, Keep both or
 *           |  your own text. Continue finishes the operation.
 *  How      |  Core reads the file (GET /repos/:id/conflicts/file)
 *           |  and, on Continue, reassembles it from these choices
 *           |  (`merge_continue`); nothing here writes a file, and
 *           |  nothing is written before Continue. A file that is
 *           |  binary, or deleted on a side, takes a whole side
 *           |  instead of parts. Continue waits until every part of
 *           |  every file is chosen, and says how many are left.
 *  Note     |  "Mine" is the side you are on; in a rebase that is
 *           |  your commit, and Core already says so in the sides'
 *           |  names. A model's suggestion only sets a choice you can
 *           |  still change; it is added in item 4 of RP1bc.
 * ------------------------------------------------------------------
 */

import { Button, Dialog, RadioGroup, TextArea } from '@nvx/aperture';
import type {
  ConflictFile,
  ConflictFileInfo,
  ConflictResolution,
  ConflictSegment,
  ConflictSuggestion,
  PartChoice,
} from '@nvx/contracts';
import { useQueries } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useLayer } from '../keys/dispatch';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { reportFailure } from '../ops/common';
import { Icon } from '../ui/Icon';
import { Skeleton } from '../ui/primitives';
import { repoKeys, suggestResolution, useConflicts } from './data';
import type { Run } from './run';

type Take = 'mine' | 'theirs' | 'both' | 'edit';
type Whole = 'mine' | 'theirs' | 'folder';
type PartKind = Extract<ConflictSegment, { kind: 'conflict' }>;

const TAKES: { value: Take; label: string }[] = [
  { value: 'mine', label: 'Keep mine' },
  { value: 'theirs', label: 'Keep theirs' },
  { value: 'both', label: 'Keep both' },
  { value: 'edit', label: 'Edit' },
];

const TAKE_WORDS = { mine: 'keep mine', theirs: 'keep theirs', both: 'keep both' } as const;
const adviceKey = (f: ConflictFile) => `${f.path}@${f.digest}`;

/**
 * Ask for advice on a file's parts, and use it. The advice is a choice and a reason for each part, from a model
 * Core picked (on this computer only for a private notebook); using one sets that part's choice, which you can
 * still change. It never touches the file.
 */
function SuggestBar({
  repoId,
  file,
  advice,
  undecided,
  onAdvice,
  onUseAll,
}: {
  repoId: string;
  file: ConflictFile;
  advice: ConflictSuggestion | undefined;
  undecided: number;
  onAdvice: (s: ConflictSuggestion) => void;
  onUseAll: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const ask = async () => {
    setAsking(true);
    try {
      onAdvice(await suggestResolution(repoId, file.path, file.digest));
    } catch (e) {
      reportFailure(e, 'Asking for a suggestion');
    } finally {
      setAsking(false);
    }
  };
  const got = advice?.available ? advice : null;
  return (
    <div className="cf-suggest">
      <Button type="button" size="sm" variant="quiet" disabled={asking} onClick={() => void ask()}>
        {asking ? 'Asking a model…' : advice ? 'Ask again' : 'Suggest a resolution'}
      </Button>
      {got ? (
        <>
          <span className="mute cf-suggest__by" role="status">
            {got.model ? `Suggested by ${got.model}${got.local ? ' on this computer' : ''}.` : 'Suggested.'}{' '}
            You choose.
          </span>
          {undecided > 0 ? (
            <Button type="button" size="sm" variant="quiet" onClick={onUseAll}>
              Use all suggestions
            </Button>
          ) : null}
        </>
      ) : advice ? (
        <span className="mute cf-suggest__by" role="status">
          {advice.reason}
        </span>
      ) : null}
    </div>
  );
}

/** The parts of a file in order, each with a little of the text around it. */
export function partsOf(file: ConflictFile): { part: PartKind; before: string[]; after: string[] }[] {
  const out: { part: PartKind; before: string[]; after: string[] }[] = [];
  file.segments.forEach((s, i) => {
    if (s.kind !== 'conflict') return;
    const prev = file.segments[i - 1];
    const next = file.segments[i + 1];
    out.push({
      part: s,
      before: prev?.kind === 'text' ? prev.lines.slice(-2) : [],
      after: next?.kind === 'text' ? next.lines.slice(0, 2) : [],
    });
  });
  return out;
}

export interface Chosen {
  /** path → part → choice */
  parts: Record<string, Record<number, PartChoice>>;
  /** path → the whole side kept (binary, deleted on a side, fixed by hand) */
  whole: Record<string, Whole>;
}

const wholeOptions = (
  f: ConflictFileInfo,
  mine: string,
  theirs: string,
): { value: Whole; label: string }[] => {
  if (f.by_hand) return [{ value: 'folder', label: 'Keep what is in the folder' }];
  const gone = f.kind === 'deleted_by_mine' ? 'mine' : f.kind === 'deleted_by_theirs' ? 'theirs' : null;
  return [
    { value: 'mine', label: gone === 'mine' ? `Keep it deleted (${mine})` : `Keep mine (${mine})` },
    { value: 'theirs', label: gone === 'theirs' ? `Keep it deleted (${theirs})` : `Keep theirs (${theirs})` },
  ];
};

/** Why a file is whole-file only, in a line. */
export function wholeWhy(f: ConflictFileInfo): string {
  if (f.by_hand) return 'No conflict markers are left in the folder’s copy.';
  if (f.kind === 'deleted_by_mine') return 'You deleted this file; the other side changed it.';
  if (f.kind === 'deleted_by_theirs') return 'The other side deleted this file; you changed it.';
  if (f.kind === 'both_added') return 'Both sides added this file, and it cannot be shown as text.';
  return 'It is binary, or too large to show side by side.';
}

/** How many parts of the files are chosen, and how many there are. */
export function progress(files: ConflictFileInfo[], loaded: Record<string, ConflictFile>, c: Chosen) {
  let done = 0;
  let total = 0;
  for (const f of files) {
    const n = f.text && (f.parts ?? 0) > 0 ? (loaded[f.path]?.parts ?? f.parts ?? 0) : 1;
    total += n;
    if (f.text && (f.parts ?? 0) > 0) done += Object.keys(c.parts[f.path] ?? {}).length;
    else if (c.whole[f.path]) done += 1;
  }
  return { done, total };
}

/** The resolutions Core's `merge_continue` takes, from the choices. Null while something is undecided. */
export function resolutionsOf(
  files: ConflictFileInfo[],
  loaded: Record<string, ConflictFile>,
  c: Chosen,
): ConflictResolution[] | null {
  const out: ConflictResolution[] = [];
  for (const f of files) {
    if (f.text && (f.parts ?? 0) > 0) {
      const file = loaded[f.path];
      const made = c.parts[f.path] ?? {};
      if (!file || Object.keys(made).length < file.parts) return null;
      out.push({ path: f.path, digest: file.digest, parts: Object.values(made) });
    } else {
      const w = c.whole[f.path];
      if (!w) return null;
      out.push({ path: f.path, whole: w });
    }
  }
  return out;
}

function Lines({ lines, kept }: { lines: string[]; kept: boolean }) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard to be read
    <pre className="cf-lines" data-kept={kept || undefined} tabIndex={0}>
      {lines.length ? lines.join('\n') : <span className="mute">(nothing)</span>}
    </pre>
  );
}

function PartCard({
  index,
  count,
  part,
  before,
  after,
  mine,
  theirs,
  choice,
  advice,
  onChoose,
}: {
  index: number;
  count: number;
  part: PartKind;
  before: string[];
  after: string[];
  mine: string;
  theirs: string;
  choice: PartChoice | undefined;
  /** A model's advice for this part: a choice and a reason. It is only advice until it is used. */
  advice?: { take: 'mine' | 'theirs' | 'both'; reason: string } | undefined;
  onChoose: (c: PartChoice | null) => void;
}) {
  const take: Take | null = choice?.take ?? null;
  const set = (t: Take) => {
    if (t === 'edit')
      onChoose({
        part: part.index,
        take: 'edit',
        text: choice?.take === 'edit' ? choice.text : part.mine.join('\n'),
      });
    else onChoose({ part: part.index, take: t });
  };
  const id = `cf-part-${part.index}`;
  return (
    <section className="cf-part" data-take={take ?? 'undecided'} aria-labelledby={id}>
      <h4 id={id} className="cf-part__h">
        Part {index + 1} of {count}
        {take ? (
          <span className="cf-part__done" role="img" aria-label="Chosen">
            <Icon name="check" size={12} />
          </span>
        ) : null}
      </h4>
      {before.length ? <pre className="cf-ctx">{before.join('\n')}</pre> : null}
      <div className="cf-sides">
        <div className="cf-side" data-side="mine">
          <p className="cf-side__h mute">Mine · {mine}</p>
          <Lines lines={part.mine} kept={take === 'mine' || take === 'both'} />
        </div>
        <div className="cf-side" data-side="theirs">
          <p className="cf-side__h mute">Theirs · {theirs}</p>
          <Lines lines={part.theirs} kept={take === 'theirs' || take === 'both'} />
        </div>
      </div>
      {after.length ? <pre className="cf-ctx">{after.join('\n')}</pre> : null}
      <RadioGroup<Take>
        inline
        label={`What to keep for part ${index + 1}`}
        value={take}
        options={TAKES}
        onChange={set}
      />
      {advice ? (
        <p className="cf-advice" data-used={take === advice.take || undefined}>
          <span className="cf-advice__take">Suggested: {TAKE_WORDS[advice.take]}.</span>{' '}
          <span className="mute">{advice.reason}</span>
          {take === advice.take ? null : (
            <Button
              type="button"
              size="sm"
              variant="quiet"
              onClick={() => onChoose({ part: part.index, take: advice.take })}
            >
              Use this
            </Button>
          )}
        </p>
      ) : null}
      {choice?.take === 'edit' ? (
        <TextArea
          mono
          rows={Math.min(10, Math.max(3, choice.text.split('\n').length + 1))}
          aria-label={`Your text for part ${index + 1}`}
          value={choice.text}
          spellCheck={false}
          onChange={(e) => onChoose({ part: part.index, take: 'edit', text: e.target.value })}
        />
      ) : null}
    </section>
  );
}

export function ConflictDialog({
  repoId,
  open,
  busy,
  run,
  onClose,
}: {
  repoId: string;
  open: boolean;
  busy: string | null;
  run: Run;
  onClose: () => void;
}) {
  useLayer(open);
  const list = useConflicts(repoId, open);
  const files = list.data?.files ?? [];
  const textFiles = files.filter((f) => f.text && (f.parts ?? 0) > 0);
  const loadedQ = useQueries({
    queries: textFiles.map((f) => ({
      queryKey: repoKeys.conflict(repoId, f.path),
      queryFn: () =>
        api.get<ConflictFile>(`/repos/${repoId}/conflicts/file?path=${encodeURIComponent(f.path)}`),
      enabled: open,
      staleTime: 0,
      retry: false,
    })),
  });
  const loaded: Record<string, ConflictFile> = {};
  for (const q of loadedQ) if (q.data) loaded[q.data.path] = q.data;
  const [chosen, setChosen] = useState<Chosen>({ parts: {}, whole: {} });
  const [at, setAt] = useState<string | null>(null);
  // Advice, per file as it was read: the same path with other contents is another question.
  const [advice, setAdvice] = useState<Record<string, ConflictSuggestion>>({});
  const current = files.find((f) => f.path === at) ?? files[0] ?? null;

  useEffect(() => {
    if (!open) {
      setChosen({ parts: {}, whole: {} });
      setAt(null);
      setAdvice({});
    }
  }, [open]);

  const op = list.data?.operation ?? null;
  const mine = list.data?.mine ?? 'mine';
  const theirs = list.data?.theirs ?? 'theirs';
  const { done, total } = progress(files, loaded, chosen);
  const resolutions = resolutionsOf(files, loaded, chosen);
  const loading = list.isPending || loadedQ.some((q) => q.isPending);
  const finish =
    op === 'rebase' ? 'rebase' : op === 'cherry-pick' ? 'cherry-pick' : op === 'revert' ? 'revert' : 'merge';

  const choosePart = (path: string, part: number, c: PartChoice | null) =>
    setChosen((s) => {
      const mineParts = { ...(s.parts[path] ?? {}) };
      if (c) mineParts[part] = c;
      else delete mineParts[part];
      return { ...s, parts: { ...s.parts, [path]: mineParts } };
    });

  const cont = async () => {
    if (!resolutions) return;
    const r = await run(
      op === 'rebase' ? 'Continuing the rebase' : op ? `Finishing the ${finish}` : 'Saving your choices',
      { op: 'merge_continue', resolutions },
      op === 'merge' ? 'Merge finished' : op ? `Continued the ${finish}` : 'Conflicts resolved',
    );
    if (!r) return;
    if (r.conflicts?.length) {
      // The next commit of a rebase stopped too: start on its files.
      setChosen({ parts: {}, whole: {} });
      setAt(null);
      setAdvice({});
      await queryClient.invalidateQueries({ queryKey: repoKeys.conflicts(repoId) });
      for (const f of textFiles) queryClient.removeQueries({ queryKey: repoKeys.conflict(repoId, f.path) });
    } else onClose();
  };

  const file = current ? loaded[current.path] : undefined;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={op === 'rebase' ? 'Resolve the rebase' : 'Resolve conflicts'}
      description={
        files.length
          ? `${files.length} ${files.length === 1 ? 'file' : 'files'} in conflict. Nothing is written until you continue.`
          : 'No file is in conflict. Continue to finish.'
      }
      footer={
        <>
          <span className="cf-progress mute" data-num role="status">
            {total > 0 ? `${done} of ${total} chosen` : ''}
          </span>
          <Button type="button" variant="quiet" onClick={onClose}>
            Resolve later
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!resolutions || !!busy}
            onClick={() => void cont()}
          >
            {op === 'rebase' ? 'Continue rebase' : op === 'merge' ? 'Finish merge' : 'Continue'}
          </Button>
        </>
      }
    >
      <div className="cf" data-tour="conflicts">
        {loading ? <Skeleton lines={4} label="Reading the conflicts" /> : null}
        {list.error ? (
          <p className="repo__warn">The conflicts cannot be read now. Close this and open it again.</p>
        ) : null}
        {files.length > 1 ? (
          <ul className="cf-files" aria-label="Files in conflict">
            {files.map((f) => {
              const n = f.text && (f.parts ?? 0) > 0 ? (f.parts ?? 0) : 1;
              const d =
                f.text && (f.parts ?? 0) > 0
                  ? Object.keys(chosen.parts[f.path] ?? {}).length
                  : chosen.whole[f.path]
                    ? 1
                    : 0;
              return (
                <li key={f.path}>
                  <button
                    type="button"
                    className="cf-file"
                    aria-current={current?.path === f.path ? 'true' : undefined}
                    data-done={d >= n || undefined}
                    onClick={() => setAt(f.path)}
                    title={f.path}
                  >
                    <code>{f.path}</code>
                    <span className="mute" data-num>
                      {d >= n ? <Icon name="check" size={11} /> : `${d}/${n}`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
        {current ? (
          <div className="cf-file-body">
            {files.length === 1 ? (
              <code className="cf-path" title={current.path}>
                {current.path}
              </code>
            ) : null}
            {current.text && (current.parts ?? 0) > 0 ? (
              file ? (
                <>
                  <SuggestBar
                    repoId={repoId}
                    file={file}
                    advice={advice[adviceKey(file)]}
                    undecided={file.parts - Object.keys(chosen.parts[file.path] ?? {}).length}
                    onAdvice={(s) => setAdvice((a) => ({ ...a, [adviceKey(file)]: s }))}
                    onUseAll={() => {
                      for (const a of advice[adviceKey(file)]?.parts ?? [])
                        if (!chosen.parts[file.path]?.[a.part])
                          choosePart(file.path, a.part, { part: a.part, take: a.take });
                    }}
                  />
                  {partsOf(file).map((p, i, all) => (
                    <PartCard
                      key={`${file.path}:${p.part.index}`}
                      index={i}
                      count={all.length}
                      part={p.part}
                      before={p.before}
                      after={p.after}
                      mine={mine}
                      theirs={theirs}
                      choice={chosen.parts[current.path]?.[p.part.index]}
                      advice={advice[adviceKey(file)]?.parts.find((a) => a.part === p.part.index)}
                      onChoose={(c) => choosePart(current.path, p.part.index, c)}
                    />
                  ))}
                </>
              ) : loadedQ.some((q) => q.error) ? (
                <p className="repo__warn">
                  That file cannot be read now. It may have changed; close and open this again.
                </p>
              ) : null
            ) : (
              <section className="cf-part cf-whole" data-take={chosen.whole[current.path] ?? 'undecided'}>
                <p className="mute">{wholeWhy(current)}</p>
                <RadioGroup<Whole>
                  label={`What to keep of ${current.path}`}
                  value={chosen.whole[current.path] ?? null}
                  options={wholeOptions(current, mine, theirs)}
                  onChange={(w) => setChosen((s) => ({ ...s, whole: { ...s.whole, [current.path]: w } }))}
                />
              </section>
            )}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
