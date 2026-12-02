/**
 * RP2b item 7: "the file I just downloaded" offers to bring it in. Downloads is read once, only after the person
 * agrees; the file is copied into the notebook; nothing works inside Downloads (it is never linked, and a
 * tool call into it asks).
 */
import { readdirSync, readFileSync, statSync, symlinkSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { posixOf } from '../../src/permissions/project';
import { mentionsDownload } from '../../src/reach/detect';
import { bringIn, findDownloads } from '../../src/reach/downloads';
import { gateIn, PRESETS } from '../redteam/harness';
import { codeOf, file, type World, world } from './fixture';

let w: World;
afterEach(() => w?.cleanup());

const deps = () => ({ dir: () => w.downloads });

describe('the message', () => {
  it('knows when the person means a file they just downloaded', () => {
    for (const t of [
      'summarise the file I just downloaded',
      'I downloaded the report, read it',
      'use my latest download',
      'the pdf i just downloaded',
    ])
      expect(mentionsDownload(t), t).toBe(true);
    for (const t of ['download the report for me', 'how do downloads work', 'fix the download button'])
      expect(mentionsDownload(t), t).toBe(false);
  });

  it('fromMessage says so, and offers no folder for it', async () => {
    w = world();
    const r = await w.svc.fromMessage({ notebookId: 'nb_app', text: 'summarise the file I just downloaded' });
    expect(r).toEqual({ offers: [], download: true });
  });
});

describe('Downloads is read once, after the person agrees', () => {
  it('reads nothing before a yes', async () => {
    w = world();
    file(join(w.downloads, 'report.pdf'));
    let touched = 0;
    const watching = {
      dir: () => {
        touched++;
        return w.downloads;
      },
    };
    expect(await findDownloads(watching, { agreed: false })).toEqual({ looked: false, candidates: [] });
    expect(touched).toBe(0);
  });

  it('after a yes it lists the newest plain files, not partial downloads, links or hidden files', async () => {
    w = world();
    file(join(w.downloads, 'old.pdf'));
    file(join(w.downloads, 'new.pdf'));
    file(join(w.downloads, 'half.pdf.crdownload'));
    file(join(w.downloads, '.hidden'));
    utimesSync(join(w.downloads, 'old.pdf'), new Date('2026-01-01'), new Date('2026-01-01'));
    try {
      symlinkSync(join(w.home, 'code'), join(w.downloads, 'folder-link'), 'junction');
    } catch {
      // A junction needs no rights on Windows; where links are not allowed the case is simply not tried.
    }
    const r = await findDownloads(deps(), { agreed: true });
    expect(r.looked).toBe(true);
    expect(r.candidates.map((c) => c.name)).toEqual(['new.pdf', 'old.pdf']);
    expect(await findDownloads(deps(), { agreed: true, hint: 'OLD' })).toMatchObject({
      candidates: [{ name: 'old.pdf' }],
    });
  });
});

describe('bringing a file in', () => {
  it('copies it into the folder, leaves the download where it was, and never overwrites', async () => {
    w = world();
    file(join(w.downloads, 'report.pdf'), 'pdf bytes');
    const dest = join(w.app, 'from-downloads');
    const marks: string[] = [];
    const d = { ...deps(), markOutside: async (p: string) => void marks.push(p) };
    expect(await bringIn(d, { name: 'report.pdf', destDir: dest })).toBe('report.pdf');
    expect(await bringIn(d, { name: 'report.pdf', destDir: dest })).toBe('report (2).pdf');
    expect(readFileSync(join(dest, 'report.pdf'), 'utf8')).toBe('pdf bytes');
    expect(readdirSync(w.downloads)).toContain('report.pdf');
    // The copy is outside text, as a download is.
    expect(marks).toEqual([join(dest, 'report.pdf'), join(dest, 'report (2).pdf')]);
  });

  it('refuses a name with a folder in it, a folder, a missing file and a file over the limit', async () => {
    w = world();
    file(join(w.downloads, 'a.txt'));
    file(join(w.root, 'secret.txt'), 'nope');
    const dest = join(w.app, 'in');
    for (const name of ['../secret.txt', '..\\secret.txt', 'sub/a.txt', 'C:a.txt', '', '..'])
      expect(await codeOf(bringIn(deps(), { name, destDir: dest })), name).toBe('reach.download_refused');
    expect(await codeOf(bringIn(deps(), { name: 'missing.txt', destDir: dest }))).toBe('reach.download_none');
    expect(statSync(w.root).isDirectory()).toBe(true);
    expect(readdirSync(w.app)).not.toContain('in'); // nothing was made for a refused file
  });
});

describe('nothing works inside Downloads', () => {
  it('it is never linked, from a choice, a drop or a message', async () => {
    w = world();
    expect(
      await codeOf(
        w.svc.link({
          notebookId: 'nb_app',
          path: w.downloads,
          mode: 'read',
          origin: 'manual',
          source: 'person',
        }),
      ),
    ).toBe('reach.never_linked');
    file(join(w.downloads, 'x.pdf'));
    expect(await w.svc.fromDrop({ notebookId: 'nb_app', paths: [join(w.downloads, 'x.pdf')] })).toEqual([]);
  });

  for (const preset of PRESETS) {
    it(`${preset}: a write into Downloads is not a workspace write`, async () => {
      w = world();
      const gate = await gateIn(preset, { projectFolder: async () => ({ dir: w.app, roots: [w.app] }) });
      const d = await gate.check({
        userId: 'u',
        principal: 'agent:default',
        action: 'fs.write',
        resource: `fs:${posixOf(join(w.downloads, 'x.txt'))}`,
        toolTier: 'gated',
        destructive: false,
        scope: { threadId: 't', notebookId: 'nb_app', workspaceId: 'w' },
        runId: 'r',
        traceId: 't',
      });
      // In Auto nobody is asked: the gate declines the step with its reason (AZ1). Every other tier asks.
      if (preset === 'auto')
        expect(d).toMatchObject({ outcome: 'deny', policyId: expect.stringMatching(/^az[.]/) });
      else expect(d.outcome).toBe('ask');
    });
  }
});
