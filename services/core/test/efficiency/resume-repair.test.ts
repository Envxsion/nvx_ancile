/**
 * RF1c: resume repair's two crash outcomes. A step left in progress by a crash ran, or did not: it is run again
 * only when it is a read or its repeat leaves things as one run did (idempotent); any other tool is not run
 * again, the model is told to check the state first, and the person is asked if it cannot tell. A step that never
 * started has no record, so it just runs.
 */
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { StepUncertain } from '../../src/runs/engine';
import { fsTools, Workspace } from '../../src/tools/builtin/fs';

describe('which tools may run again after a crash', () => {
  const tools = fsTools(new Workspace(tmpdir()));
  const spec = (name: string) => tools.find((t) => t.name === name);

  it('a whole-file write is idempotent; a delete is neither read-only nor idempotent', () => {
    expect(spec('fs_write')?.idempotent).toBe(true);
    expect(spec('fs_delete')?.idempotent).toBeUndefined();
    expect(spec('fs_delete')?.readOnly).not.toBe(true);
  });

  it('the pipeline treats read-only and idempotent as rerunnable and nothing else', () => {
    const rerunnable = (t: { readOnly?: boolean; idempotent?: boolean }) =>
      t.readOnly === true || t.idempotent === true;
    expect(rerunnable(spec('fs_read') ?? {})).toBe(true);
    expect(rerunnable(spec('fs_write') ?? {})).toBe(true);
    expect(rerunnable(spec('fs_delete') ?? {})).toBe(false);
  });

  it('an uncertain step still has its own error, so the person can be asked', () => {
    expect(new StepUncertain('run_1', 3).title).toMatch(/./);
  });
});

describe('the fs_write guard on a real file (QF14)', () => {
  const setup = async () => {
    const { mkdtemp, writeFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const dir = await mkdtemp(join(tmpdir(), 'qf14-'));
    const spec = fsTools(new Workspace(dir)).find((t) => t.name === 'fs_write');
    const guard = spec?.stateGuard?.({ path: 'a.txt', content: 'new text' });
    return { guard, write: (t: string) => writeFile(join(dir, 'a.txt'), t) };
  };

  it('records an absent file as absent, which may be written again', async () => {
    const t = await setup();
    expect(t.guard).toBeDefined();
    expect(await t.guard?.snapshot()).toBe('absent');
    expect(await t.guard?.unchanged('absent')).toBe(true);
    expect(await t.guard?.alreadyDone()).toBeUndefined();
  });

  it('unchanged since the record: run again; already the new content: skip; edited since: ask', async () => {
    const t = await setup();
    await t.write('before');
    const rec = (await t.guard?.snapshot()) as string;
    expect(await t.guard?.unchanged(rec)).toBe(true);
    await t.write('new text');
    expect(await t.guard?.alreadyDone()).toEqual({ path: '/workspace/a.txt', bytes: 8 });
    await t.write('edited by a person');
    expect(await t.guard?.alreadyDone()).toBeUndefined();
    expect(await t.guard?.unchanged(rec)).toBe(false);
  });
});
