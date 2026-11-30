/**
 * ------------------------------------------------------------------
 *  Title    |  Tabs that come back after a restart
 *  Ref      |  docs/terminal.md (Tabs after a restart) · TS3 · orca-herdr.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Remember which of Your shell tabs were open, in what
 *           |  order and in which folder, so a restart brings each one
 *           |  back as a fresh shell in the same folder.
 *  How      |  A small JSON file, written atomically: the new content
 *           |  goes to a temporary file in the same folder and is then
 *           |  renamed over the old one, so a write cut short (a crash,
 *           |  a power cut) leaves the old file whole. A read that
 *           |  finds a missing, empty or damaged file returns no tabs
 *           |  and never throws; a leftover temporary file is ignored
 *           |  and removed.
 *  Note     |  Only the folder, the title and the order are kept. Never
 *           |  what was typed, what was printed, or a program that was
 *           |  running: nothing is run again. Agent and sign-in tabs
 *           |  are not saved.
 * ------------------------------------------------------------------
 */

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** At most this many tabs come back, so a damaged file cannot start a flood of shells. */
export const MAX_RESTORED_TABS = 8;

export interface SavedTab {
  title: string;
  cwd: string | null;
}

export interface TabFileOps {
  write(path: string, data: string): void;
  rename(from: string, to: string): void;
}

const real: TabFileOps = {
  write: (p, d) => writeFileSync(p, d, 'utf8'),
  rename: (a, b) => renameSync(a, b),
};

export class TabStore {
  constructor(
    private readonly file: string,
    private readonly ops: TabFileOps = real,
  ) {}

  /** The saved tabs in order; an unreadable file is no tabs. */
  load(): SavedTab[] {
    // A temporary file left by a write that was cut short is not the saved state.
    rmSync(`${this.file}.tmp`, { force: true });
    let raw: string;
    try {
      raw = readFileSync(this.file, 'utf8');
    } catch {
      return [];
    }
    try {
      const j = JSON.parse(raw) as { tabs?: unknown };
      if (!j || !Array.isArray(j.tabs)) return [];
      const out: SavedTab[] = [];
      for (const t of j.tabs) {
        if (!t || typeof t !== 'object') continue;
        const { title, cwd } = t as { title?: unknown; cwd?: unknown };
        out.push({
          title: typeof title === 'string' && title.trim() ? title.slice(0, 80) : 'Your shell',
          cwd: typeof cwd === 'string' && cwd !== '' ? cwd : null,
        });
        if (out.length >= MAX_RESTORED_TABS) break;
      }
      return out;
    } catch {
      return [];
    }
  }

  /** Replace the saved tabs. Returns false (and keeps the old file) when it could not write. */
  save(tabs: SavedTab[]): boolean {
    const tmp = `${this.file}.tmp`;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      this.ops.write(tmp, `${JSON.stringify({ version: 1, tabs }, null, 2)}\n`);
      this.ops.rename(tmp, this.file);
      return true;
    } catch {
      rmSync(tmp, { force: true });
      return false;
    }
  }
}

/** Where the file lives under Core's data folder. */
export const tabsPath = (dataDir: string) => join(dataDir, 'terminal', 'tabs.json');
