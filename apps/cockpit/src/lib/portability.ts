/**
 * ------------------------------------------------------------------
 *  Title    |  Export and import: what the screen asks Core
 *  Ref      |  0.2.0 row EX1 · contracts/portability.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Start an export or an import, follow it, stop it, read
 *           |  the exports already on disk and check a folder before
 *           |  importing it, for Settings › Storage and history.
 *  How      |  useJobs() reads GET /portability/jobs once and again
 *           |  every second only while a job is running. The words a
 *           |  job shows (progressWords, countsWords) are pure so the
 *           |  stories and tests hold them. Starting a job answers at
 *           |  once; the work runs in Core and can be stopped.
 *  Note     |  Times are 12-hour (4:12 pm). Nothing here leaves this
 *           |  computer: an export is a folder on disk.
 * ------------------------------------------------------------------
 */

import type {
  ExportCounts,
  ExportListing,
  ExportRequest,
  ImportCheck,
  ImportRequest,
  PortabilityJob,
} from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { queryClient } from './query';

export const PORTABILITY_JOBS_KEY = ['portability', 'jobs'] as const;
export const PORTABILITY_EXPORTS_KEY = ['portability', 'exports'] as const;

const anyRunning = (xs: PortabilityJob[]) => xs.some((j) => j.status === 'running');

/** The newest jobs, polled once a second only while one is running. */
export function useJobs() {
  return useQuery({
    queryKey: PORTABILITY_JOBS_KEY,
    queryFn: () => api.get<{ items: PortabilityJob[] }>('/portability/jobs').then((r) => r.items),
    refetchInterval: (q) => (q.state.data && anyRunning(q.state.data) ? 1_000 : false),
    staleTime: 10_000,
  });
}

export function useExports() {
  return useQuery({
    queryKey: PORTABILITY_EXPORTS_KEY,
    queryFn: () => api.get<ExportListing>('/portability/exports'),
    staleTime: 30_000,
  });
}

async function refresh() {
  await queryClient.invalidateQueries({ queryKey: PORTABILITY_JOBS_KEY });
  await queryClient.invalidateQueries({ queryKey: PORTABILITY_EXPORTS_KEY });
}

export async function startExport(req: ExportRequest): Promise<PortabilityJob> {
  const job = await api.post<PortabilityJob>('/portability/exports', req);
  await refresh();
  return job;
}

export async function checkImport(path: string): Promise<ImportCheck> {
  return api.post<ImportCheck>('/portability/imports/check', { path });
}

export async function startImport(req: ImportRequest): Promise<PortabilityJob> {
  const job = await api.post<PortabilityJob>('/portability/imports', req);
  await refresh();
  return job;
}

export async function cancelJob(id: string): Promise<void> {
  await api.post(`/portability/jobs/${id}/cancel`, {});
  await refresh();
}

/** The newest job of a kind. */
export const latest = (jobs: PortabilityJob[] | undefined, kind: PortabilityJob['kind']) =>
  jobs?.find((j) => j.kind === kind) ?? null;

const n = (v: number) => v.toLocaleString('en-GB');
const plural = (v: number, one: string, many = `${one}s`) => `${n(v)} ${v === 1 ? one : many}`;

/** "12 threads, 3 notes, 2 sources", leaving out what is zero. */
export function countsWords(c: ExportCounts): string {
  const parts = [
    c.notebooks && plural(c.notebooks, 'notebook'),
    c.threads && plural(c.threads, 'thread'),
    c.notes && plural(c.notes, 'note'),
    c.sources && plural(c.sources, 'source'),
    c.images && plural(c.images, 'image'),
    c.memory_files && plural(c.memory_files, 'memory file'),
    c.flows && plural(c.flows, 'flow'),
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'nothing yet';
}

/** What a running job is doing, in a few words. */
export function progressWords(j: PortabilityJob): string {
  const of =
    j.total > 0 && j.phase === 'Threads' ? `, ${n(Math.min(j.done, j.total))} of ${n(j.total)} threads` : '';
  return `${j.kind === 'export' ? 'Exporting' : 'Importing'}: ${j.phase.toLowerCase()}${of}`;
}

/** 12-hour time with the day, for "made on". */
export function whenWords(iso: string): string {
  return new Date(iso)
    .toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    })
    .replace(/\s?(AM|PM)$/i, (m) => ` ${m.trim().toLowerCase()}`);
}
