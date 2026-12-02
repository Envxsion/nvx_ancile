/**
 * RP2b test fixture: a fake home folder in a temp folder, with the folders a person has (a project, a sibling
 * repository they know, one they have never used here), a system folder, a key folder and Downloads. Nothing
 * outside the temp folder is read or written.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AncileError } from '@nvx/contracts';
import { type ReachDeps, ReachService } from '../../src/reach/service';
import { MemoryReachStore } from '../../src/reach/store';

export type Tier = 'manual' | 'balanced' | 'auto';

export interface World {
  root: string;
  home: string;
  data: string;
  sys: string;
  downloads: string;
  app: string;
  payments: string;
  billing: string;
  stranger: string;
  secret: string;
  store: MemoryReachStore;
  svc: ReachService;
  state: {
    tier: Tier;
    tainted: boolean;
    privates: Set<string>;
    snapshots: { runId: string; folder: string }[];
  };
  cleanup(): void;
}

const dir = (...p: string[]) => {
  const d = join(...p);
  mkdirSync(d, { recursive: true });
  return d;
};

export function world(over: Partial<ReachDeps> = {}): World {
  // The real spelling: reach vets a folder as it really is, and a hosted Windows runner reaches its temp folder by a
  // short name (the names this fixture hands out are compared with what the service stores).
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'rp2b-')));
  const home = dir(root, 'home', 'me');
  const data = dir(root, 'data');
  const sys = dir(root, 'sys', 'etc');
  const downloads = dir(home, 'Downloads');
  dir(home, '.ssh');
  const app = dir(home, 'code', 'app');
  const payments = dir(home, 'code', 'payments-api');
  const billing = dir(home, 'code', 'billing-service');
  const stranger = dir(home, 'code', 'stranger');
  const secret = dir(home, 'code', 'secret-notes');
  const state: World['state'] = { tier: 'balanced', tainted: false, privates: new Set(), snapshots: [] };
  const mains: Record<string, string> = { nb_app: app, nb_priv: secret };
  const store = new MemoryReachStore();
  const svc = new ReachService({
    store,
    home: () => home,
    dataDir: data,
    downloadsDir: () => downloads,
    systemDirs: [join(root, 'sys')],
    isPrivate: async (nb) => state.privates.has(nb),
    tierOf: async () => state.tier,
    tainted: async () => state.tainted,
    mainFolders: async () => Object.entries(mains).map(([notebookId, path]) => ({ notebookId, path })),
    recent: async () => [payments, billing, secret],
    snapshot: async (a) => {
      state.snapshots.push(a);
    },
    ...over,
  });
  return {
    root,
    home,
    data,
    sys,
    downloads,
    app,
    payments,
    billing,
    stranger,
    secret,
    store,
    svc,
    state,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

export const file = (path: string, text = 'x') => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
};

/** The code of the AncileError a promise rejects with ('' when it resolves or rejects with something else). */
export const codeOf = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return '';
  } catch (e) {
    return e instanceof AncileError ? e.code : `not an AncileError: ${String(e)}`;
  }
};
