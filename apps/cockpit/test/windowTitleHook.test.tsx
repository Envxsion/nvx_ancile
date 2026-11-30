/**
 * ------------------------------------------------------------------
 *  Title    |  The page's title follows the screen, and keeps private
 *           |  names out
 *  Ref      |  ROADMAP W1 · app/useWindowTitle.ts
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  A link to a private notebook opens only once the app
 *           |  is unlocked, and its name never reaches the title: not
 *           |  while the connect screen is up, not while Core is still
 *           |  saying whether it is private, and not after.
 *  How      |  The hook with the lists and scope answers stood in for,
 *           |  and document.title read the way the operating system's
 *           |  title bar would be.
 * ------------------------------------------------------------------
 */

import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({
  threads: [] as { id: string; title: string }[],
  notebooks: [] as { id: string; title: string }[],
  /** undefined: Core has not answered yet. */
  threadPrivate: undefined as boolean | undefined,
  notebookPrivate: undefined as boolean | undefined,
}));

vi.mock('../src/lib/data', () => ({
  useThreads: () => ({ data: world.threads }),
  useNotebooks: () => ({ data: world.notebooks }),
  useThread: (id?: string) => ({ data: world.threads.find((t) => t.id === id) }),
}));
vi.mock('../src/scopes/api', () => ({
  useThreadScope: (id?: string) => ({
    data:
      id && world.threadPrivate !== undefined ? { effective: { private: world.threadPrivate } } : undefined,
  }),
  useNotebookScope: (id?: string) => ({
    data:
      id && world.notebookPrivate !== undefined
        ? { effective: { private: world.notebookPrivate } }
        : undefined,
  }),
}));

import { useWindowTitle } from '../src/app/useWindowTitle';

function Title({ path, locked }: { path: string; locked: boolean }) {
  useWindowTitle(path, locked);
  return null;
}
const titleAt = (path: string, locked = false) => {
  render(<Title path={path} locked={locked} />);
  return document.title;
};

beforeEach(() => {
  document.title = 'NVX Ancile';
  world.threads = [{ id: 'thr_1', title: 'Tide tables' }];
  world.notebooks = [{ id: 'nbk_1', title: 'My diary' }];
  world.threadPrivate = undefined;
  world.notebookPrivate = undefined;
});

describe('a notebook', () => {
  it('has the product’s name until Core says whether it is private', () => {
    expect(titleAt('/n/nbk_1')).toBe('NVX Ancile');
    expect(document.title).not.toContain('diary');
  });

  it('shows its name once it is known not to be private', () => {
    world.notebookPrivate = false;
    expect(titleAt('/n/nbk_1')).toBe('My diary · NVX Ancile');
  });

  it('never shows the name of a private one, only that it is private', () => {
    world.notebookPrivate = true;
    expect(titleAt('/n/nbk_1')).toBe('Private notebook · NVX Ancile');
    expect(document.title).not.toContain('diary');
  });

  it('keeps the name out before the app is unlocked, whatever Core says', () => {
    world.notebookPrivate = false;
    expect(titleAt('/n/nbk_1', true)).toBe('NVX Ancile');
  });
});

describe('a thread', () => {
  it('shows its name once its notebook is known not to be private', () => {
    world.threadPrivate = false;
    expect(titleAt('/t/thr_1')).toBe('Tide tables · NVX Ancile');
  });

  it('has the product’s name while it is not known, and says "Private thread" when it is', () => {
    expect(titleAt('/t/thr_1')).toBe('NVX Ancile');
  });

  it('never shows the name of a thread in a private notebook', () => {
    world.threadPrivate = true;
    expect(titleAt('/t/thr_1')).toBe('Private thread · NVX Ancile');
    expect(document.title).not.toContain('Tide');
  });

  it('keeps the name out before the app is unlocked', () => {
    world.threadPrivate = false;
    expect(titleAt('/t/thr_1', true)).toBe('NVX Ancile');
  });
});

describe('everywhere else', () => {
  it('is the product’s name', () => {
    for (const path of ['/', '/settings/keys', '/admin/logs', '/flows', '/n/nbk_1/flow'])
      expect(titleAt(path), path).toBe('NVX Ancile');
  });
});
