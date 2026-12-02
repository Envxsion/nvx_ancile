/**
 * Reach vets a folder as it really is (`realpath`), so the folders it is compared with must be read the same way. A
 * folder the person has, a private notebook's folder or a notebook's limits can be given through a link (macOS's /var)
 * or, on Windows, by a short name (C:\Users\RUNNER~1\...), and as text that never matches the real path. Held: such a
 * folder still counts as the person's, and a private notebook's folder given that way still stays in its notebook.
 */
import { mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { codeOf, type World, world } from './fixture';

let w: World;
afterEach(() => w?.cleanup());

const alias = (target: string, name: string): string | null => {
  const link = join(w.home, 'code', name);
  try {
    symlinkSync(target, link, 'junction');
    return link;
  } catch {
    return null; // links are not allowed here: the case cannot be built
  }
};

describe('a folder given by another spelling of it', () => {
  it('a folder the person has, given through a link, still counts as theirs', async () => {
    let spelt = '';
    w = world({ recent: async () => [spelt] });
    const link = alias(w.payments, 'alias-of-payments');
    if (!link) return;
    spelt = link;
    const linked = await w.svc.link({
      notebookId: 'nb_app',
      path: w.payments,
      mode: 'read',
      origin: 'message',
      source: 'person',
    });
    expect(linked.path.toLowerCase()).toBe(w.payments.toLowerCase());
  });

  it('a private notebook keeps its folder when that folder is given through a link', async () => {
    let spelt = '';
    w = world({
      mainFolders: async () => [
        { notebookId: 'nb_app', path: w.app },
        { notebookId: 'nb_priv', path: spelt },
      ],
    });
    const link = alias(w.secret, 'alias-of-secret');
    if (!link) return;
    spelt = link;
    w.state.privates.add('nb_priv');
    const err = w.svc.link({
      notebookId: 'nb_app',
      path: w.secret,
      mode: 'read',
      origin: 'manual',
      source: 'person',
    });
    expect(await codeOf(err)).toBe('reach.private_into_open');
  });

  it('a notebook limited to a folder given through a link can still link inside it', async () => {
    let limit = '';
    w = world({ scopeFolders: async () => [limit] });
    const inside = join(w.payments, 'sub');
    mkdirSync(inside, { recursive: true });
    const link = alias(w.payments, 'alias-of-the-limit');
    if (!link) return;
    limit = link;
    const linked = await w.svc.link({
      notebookId: 'nb_app',
      path: inside,
      mode: 'read',
      origin: 'manual',
      source: 'person',
    });
    expect(linked.path.toLowerCase()).toBe(inside.toLowerCase());
  });
});
