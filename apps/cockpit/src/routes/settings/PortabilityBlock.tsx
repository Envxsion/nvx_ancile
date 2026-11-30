/**
 * ------------------------------------------------------------------
 *  Title    |  Settings: Export and import
 *  Ref      |  0.2.0 row EX1 · contracts/portability.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Take everything you keep out of NVX Ancile in open
 *           |  formats, or one notebook, and bring such an export
 *           |  back. One home for both, beside Backups.
 *  How      |  PortabilityView draws the two rows from what Core says
 *           |  (the stories draw it with fixed data). The container
 *           |  starts a job, follows it (lib/portability.ts polls only
 *           |  while one runs), and offers Stop. Import is two steps:
 *           |  Check reads the manifest and says what is inside, then
 *           |  Import does it.
 *  Note     |  Private notebooks are left out unless the switch is on,
 *           |  and the result says so. Keys and passwords are never in
 *           |  an export; the result names what was left out and why.
 *           |  Both are paired-browser actions.
 * ------------------------------------------------------------------
 */

import { Button, Input, Select, Switch } from '@nvx/aperture';
import type { ExportListing, ImportCheck, PortabilityJob } from '@nvx/contracts';
import { useId, useMemo, useState } from 'react';
import { ApiCallError } from '../../lib/api';
import { useNotebooks } from '../../lib/data';
import {
  cancelJob,
  checkImport,
  countsWords,
  latest,
  progressWords,
  startExport,
  startImport,
  useExports,
  useJobs,
  whenWords,
} from '../../lib/portability';
import { reportFailure } from '../../ops/common';
import { LoadFailed } from '../../ui/LoadFailed';
import { Skeleton } from '../../ui/primitives';
import '../../styles/recovered.css';
import '../../styles/setup.css';

export interface PortabilityViewProps {
  notebooks: { id: string; title: string }[];
  /** '' is everything; otherwise a notebook id. */
  scope: string;
  onScope?: (id: string) => void;
  includePrivate: boolean;
  onIncludePrivate?: (on: boolean) => void;
  exportJob: PortabilityJob | null;
  onExport?: () => void;
  exportBusy?: boolean;
  /** Exports already on this computer, to pick one to import. */
  exports: ExportListing['items'];
  importPath: string;
  onImportPath?: (p: string) => void;
  check: ImportCheck | null;
  /** Why the folder cannot be imported (a newer format, not an export, a swapped file list). */
  checkError: { title: string; hint: string } | null;
  onCheck?: () => void;
  checkBusy?: boolean;
  intoNotebook: string;
  onIntoNotebook?: (id: string) => void;
  importJob: PortabilityJob | null;
  onImport?: () => void;
  importBusy?: boolean;
  onStop?: (job: PortabilityJob) => void;
}

const running = (j: PortabilityJob | null) => j?.status === 'running';

function Bar({ job }: { job: PortabilityJob }) {
  const ratio = job.total > 0 ? Math.min(1, job.done / job.total) : 0;
  return (
    <div
      className="chatimp__bar"
      role="progressbar"
      aria-label={progressWords(job)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(ratio * 100)}
    >
      <span style={{ transform: `scaleX(${ratio})` }} />
    </div>
  );
}

/** A short list behind a button: quiet until asked for. */
function Reasons({ label, items }: { label: string; items: { what: string; why: string }[] }) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  return (
    <>
      <Button type="button" variant="quiet" size="sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {open ? `Hide ${label.toLowerCase()}` : label}
      </Button>
      {open ? (
        <ul className="backup-test__checks">
          {items.map((i) => (
            <li key={`${i.what}|${i.why}`}>
              {i.what}. {i.why}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function ExportResult({ job }: { job: PortabilityJob }) {
  if (job.status === 'running')
    return (
      <>
        <Bar job={job} />
        <p className="setting__desc" role="status" aria-live="polite">
          {progressWords(job)}. You can carry on; this runs in the background.
        </p>
      </>
    );
  if (job.status === 'failed')
    return (
      <p className="setting__desc" role="alert">
        {job.error?.title}. {job.error?.hint}
      </p>
    );
  if (job.status === 'cancelled')
    return (
      <p className="setting__desc" role="status">
        Stopped. Nothing was kept.
      </p>
    );
  return (
    <>
      <p className="setting__desc" role="status">
        Exported {countsWords(job.counts)} to <span data-mono>{job.path}</span>.
      </p>
      <Reasons label="What was left out" items={job.left_out} />
    </>
  );
}

function ImportResult({ job }: { job: PortabilityJob }) {
  if (job.status === 'running')
    return (
      <>
        <Bar job={job} />
        <p className="setting__desc" role="status" aria-live="polite">
          {progressWords(job)}.
        </p>
      </>
    );
  if (job.status === 'failed')
    return (
      <p className="setting__desc" role="alert">
        {job.error?.title}. {job.error?.hint}
      </p>
    );
  if (job.status === 'cancelled')
    return (
      <p className="setting__desc" role="status">
        Stopped. What was imported before you stopped is kept; importing again carries on.
      </p>
    );
  const here = job.already_here;
  return (
    <>
      <p className="setting__desc" role="status">
        Imported {countsWords(job.counts)}
        {here > 0
          ? `. ${here.toLocaleString('en-GB')} ${here === 1 ? 'item was' : 'items were'} already here and left alone`
          : ''}
        .
        {job.skipped.length > 0
          ? ` ${job.skipped.length.toLocaleString('en-GB')} ${job.skipped.length === 1 ? 'file was' : 'files were'} skipped.`
          : ''}
      </p>
      <Reasons label="What was skipped" items={job.skipped} />
    </>
  );
}

/** Both rows, drawn from what Core says. */
export function PortabilityView(p: PortabilityViewProps) {
  const scopeId = useId();
  const pickId = useId();
  const pathId = useId();
  const intoId = useId();
  const exporting = running(p.exportJob);
  const importing = running(p.importJob);
  return (
    <>
      <div className="setting backup-row" data-stack>
        <div className="setting__words">
          <div className="setting__label">
            <span>Export your data</span>
          </div>
          <p className="setting__desc">
            Writes a folder of Markdown, JSON, mbox and your original files. Keys and passwords are never
            included.
          </p>
          <div className="backup-test">
            <label htmlFor={scopeId} className="setting__desc">
              What to export
            </label>
            <Select
              id={scopeId}
              size="sm"
              value={p.scope}
              onChange={(e) => p.onScope?.(e.target.value)}
              disabled={exporting}
            >
              <option value="">Everything</option>
              {p.notebooks.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title}
                </option>
              ))}
            </Select>
            <p className="setting__desc">
              <Switch
                label="Include private notebooks"
                checked={p.includePrivate}
                disabled={exporting}
                onChange={(on) => p.onIncludePrivate?.(on)}
              />{' '}
              Include private notebooks
            </p>
            {p.exportJob ? <ExportResult job={p.exportJob} /> : null}
          </div>
        </div>
        <div className="setting__control">
          {exporting && p.exportJob ? (
            <Button type="button" size="sm" onClick={() => p.exportJob && p.onStop?.(p.exportJob)}>
              Stop
            </Button>
          ) : (
            <Button type="button" variant="primary" size="sm" busy={p.exportBusy} onClick={p.onExport}>
              Export
            </Button>
          )}
        </div>
      </div>

      <div className="setting backup-row" data-stack>
        <div className="setting__words">
          <div className="setting__label">
            <span>Import an export</span>
          </div>
          <p className="setting__desc">
            Reads a folder an export made. Anything already here is left alone, and a file that does not match
            its checksum is skipped and named.
          </p>
          <div className="backup-test">
            {p.exports.length > 0 ? (
              <>
                <label htmlFor={pickId} className="setting__desc">
                  Exports on this computer
                </label>
                <Select
                  id={pickId}
                  size="sm"
                  value={p.exports.some((e) => e.path === p.importPath) ? p.importPath : ''}
                  onChange={(e) => p.onImportPath?.(e.target.value)}
                  disabled={importing}
                >
                  <option value="">Choose one</option>
                  {p.exports.map((e) => (
                    <option key={e.path} value={e.path}>
                      {whenWords(e.created_at)}: {countsWords(e.counts)}
                    </option>
                  ))}
                </Select>
              </>
            ) : null}
            <label htmlFor={pathId} className="setting__desc">
              Folder of an export
            </label>
            <Input
              id={pathId}
              size="sm"
              mono
              value={p.importPath}
              placeholder="Paste the folder's path"
              onChange={(e) => p.onImportPath?.(e.target.value)}
              disabled={importing}
            />
            {p.checkError ? (
              <p className="setting__desc" role="alert">
                {p.checkError.title}. {p.checkError.hint}
              </p>
            ) : null}
            {p.check ? (
              <>
                <p className="setting__desc" role="status">
                  Made {whenWords(p.check.created_at)}: {countsWords(p.check.counts)}.
                </p>
                <Reasons label="What it left out" items={p.check.left_out} />
                <label htmlFor={intoId} className="setting__desc">
                  Where to put it
                </label>
                <Select
                  id={intoId}
                  size="sm"
                  value={p.intoNotebook}
                  onChange={(e) => p.onIntoNotebook?.(e.target.value)}
                  disabled={importing}
                >
                  <option value="">Recreate its notebooks</option>
                  {p.notebooks.map((n) => (
                    <option key={n.id} value={n.id}>
                      Into {n.title}
                    </option>
                  ))}
                </Select>
              </>
            ) : null}
            {p.importJob ? <ImportResult job={p.importJob} /> : null}
          </div>
        </div>
        <div className="setting__control">
          {importing && p.importJob ? (
            <Button type="button" size="sm" onClick={() => p.importJob && p.onStop?.(p.importJob)}>
              Stop
            </Button>
          ) : p.check ? (
            <Button type="button" variant="primary" size="sm" busy={p.importBusy} onClick={p.onImport}>
              Import
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              busy={p.checkBusy}
              disabled={!p.importPath.trim()}
              onClick={p.onCheck}
            >
              Check the folder
            </Button>
          )}
        </div>
      </div>
    </>
  );
}

export function PortabilityBlock() {
  const jobs = useJobs();
  const exportsQ = useExports();
  const nbs = useNotebooks();
  const [scope, setScope] = useState('');
  const [includePrivate, setIncludePrivate] = useState(false);
  const [importPath, setImportPath] = useState('');
  const [check, setCheck] = useState<ImportCheck | null>(null);
  const [checkError, setCheckError] = useState<{ title: string; hint: string } | null>(null);
  const [into, setInto] = useState('');
  const [busy, setBusy] = useState<'export' | 'check' | 'import' | null>(null);
  const notebooks = useMemo(() => (nbs.data ?? []).map((n) => ({ id: n.id, title: n.title })), [nbs.data]);

  if (jobs.isError && !jobs.data)
    return (
      <div className="setting" data-stack>
        <LoadFailed error={jobs.error} what="Export and import" onRetry={() => jobs.refetch()} compact />
      </div>
    );
  if (!jobs.data)
    return (
      <div className="setting" data-stack>
        <Skeleton lines={3} label="Loading export and import" />
      </div>
    );

  const run = async (kind: 'export' | 'check' | 'import', what: string, fn: () => Promise<unknown>) => {
    setBusy(kind);
    try {
      await fn();
    } catch (e) {
      if (kind === 'check' && e instanceof ApiCallError) {
        setCheck(null);
        setCheckError({ title: e.body.error.title, hint: e.body.error.hint });
      } else reportFailure(e, what);
    } finally {
      setBusy(null);
    }
  };

  return (
    <PortabilityView
      notebooks={notebooks}
      scope={scope}
      onScope={setScope}
      includePrivate={includePrivate}
      onIncludePrivate={setIncludePrivate}
      exportJob={latest(jobs.data, 'export')}
      exportBusy={busy === 'export'}
      onExport={() =>
        void run('export', 'Exporting', () =>
          startExport({
            scope: scope ? { kind: 'notebook', notebook_id: scope } : { kind: 'workspace' },
            include_private: includePrivate,
          }),
        )
      }
      exports={exportsQ.data?.items ?? []}
      importPath={importPath}
      onImportPath={(v) => {
        setImportPath(v);
        setCheck(null);
        setCheckError(null);
      }}
      check={check}
      checkError={checkError}
      checkBusy={busy === 'check'}
      onCheck={() =>
        void run('check', 'Checking the folder', async () => {
          setCheckError(null);
          setCheck(await checkImport(importPath.trim()));
        })
      }
      intoNotebook={into}
      onIntoNotebook={setInto}
      importJob={latest(jobs.data, 'import')}
      importBusy={busy === 'import'}
      onImport={() =>
        void run('import', 'Importing', async () => {
          await startImport({ path: importPath.trim(), ...(into && { into_notebook_id: into }) });
          setCheck(null);
        })
      }
      onStop={(j) => void run(j.kind === 'export' ? 'export' : 'import', 'Stopping', () => cancelJob(j.id))}
    />
  );
}
