/**
 * ------------------------------------------------------------------
 *  Title    |  The disk guard
 *  Ref      |  DESIGN.md §7.4 · 0.2.0 row C2 · system/disk.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Watch the disk holding your data and the disk holding
 *           |  the database, warn once before either fills, and hold
 *           |  back writes that can wait before it does.
 *  How      |  statfs on each folder (system/disk.ts diskSpace, the
 *           |  same call the pre-job checks use) every 30 s. Warn
 *           |  below 5 GB, once per episode, the episode ending above
 *           |  6 GB. Below 2 GB writes that can wait (backups,
 *           |  sources, downloads) wait and engine turns pause at a
 *           |  step; above 2.5 GB everything resumes. The database
 *           |  keeps room for its own log because the line sits well
 *           |  above what it needs.
 *  Note     |  The drive is named "C:" on Windows and the folder
 *           |  elsewhere (driveOf). A reading that fails says
 *           |  "unknown", logs once and blocks nothing.
 * ------------------------------------------------------------------
 */

import { type DiskLevel, diskLevel, diskLines, type GuardDisk } from '@nvx/contracts';
import { logFor } from '../obs/logger';
import { type DiskSpace, diskSpace, type StatFs } from '../system/disk';

const log = logFor('guard');

export interface WatchedFolder {
  /** What it holds, in words: "Your data", "The database". */
  holds: string;
  path: string;
}

export interface DiskGuardDeps {
  folders: () => WatchedFolder[] | Promise<WatchedFolder[]>;
  prefs?: () => { warnGb?: number; pauseGb?: number };
  statfs?: StatFs;
  platform?: NodeJS.Platform;
  /** Called when the worst level changes. `episodeStart` is true once per episode of "warn" or worse. */
  onChange?: (level: DiskLevel, was: DiskLevel, episodeStart: boolean) => void;
  /** Replaced in tests. */
  space?: (path: string) => Promise<DiskSpace>;
}

const ORDER: Record<DiskLevel, number> = { unknown: -1, ok: 0, warn: 1, paused: 2 };

export class DiskGuard {
  private readonly levels = new Map<string, DiskLevel>();
  private disks: GuardDisk[] = [];
  private worst: DiskLevel = 'ok';
  private inEpisode = false;
  private readonly warned = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: DiskGuardDeps) {}

  async sample(): Promise<DiskLevel> {
    const lines = diskLines(this.deps.prefs?.() ?? {});
    const folders = await this.deps.folders();
    const read =
      this.deps.space ??
      ((p: string) =>
        diskSpace(p, {
          ...(this.deps.statfs && { statfs: this.deps.statfs }),
          ...(this.deps.platform && { platform: this.deps.platform }),
        }));
    const disks: GuardDisk[] = [];
    // Two folders on one drive are one reading: the drive is what fills.
    const byDrive = new Map<string, GuardDisk>();
    for (const f of folders) {
      let free: number | null = null;
      let drive = f.path;
      try {
        const s = await read(f.path);
        free = s.free;
        drive = s.drive;
        this.warned.delete(f.path);
      } catch {
        if (!this.warned.has(f.path)) {
          this.warned.add(f.path);
          log.warn({ holds: f.holds }, 'could not read free disk space; the disk guard shows Unknown');
        }
      }
      const prev = this.levels.get(drive) ?? 'ok';
      const level = diskLevel(free, lines, prev);
      this.levels.set(drive, level);
      const seen = byDrive.get(drive);
      if (seen) {
        seen.holds = `${seen.holds} and ${f.holds.toLowerCase()}`;
        continue;
      }
      const d: GuardDisk = {
        drive,
        holds: f.holds,
        free_bytes: free,
        level: free === null ? 'unknown' : level,
      };
      byDrive.set(drive, d);
      disks.push(d);
    }
    this.disks = disks;
    const was = this.worst;
    let next: DiskLevel = 'ok';
    for (const d of disks) if (ORDER[d.level] > ORDER[next]) next = d.level;
    if (disks.length && disks.every((d) => d.level === 'unknown')) next = was;
    this.worst = next;
    if (next !== was) {
      // One warning per episode: it starts when a disk drops to warn or paused, and ends only when none is below
      // the end line (diskLevel's hysteresis), so a hovering reading does not warn again.
      const episodeStart = !this.inEpisode && next !== 'ok';
      if (next !== 'ok') this.inEpisode = true;
      else this.inEpisode = false;
      this.deps.onChange?.(next, was, episodeStart);
    }
    return this.worst;
  }

  start(ms = 30_000): void {
    if (this.timer) return;
    void this.sample().catch(() => undefined);
    this.timer = setInterval(() => void this.sample().catch(() => undefined), ms);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  get current(): DiskLevel {
    return this.worst;
  }

  get snapshot(): { disks: GuardDisk[]; level: DiskLevel } {
    return { disks: this.disks, level: this.disks.length ? this.worst : 'unknown' };
  }
}
