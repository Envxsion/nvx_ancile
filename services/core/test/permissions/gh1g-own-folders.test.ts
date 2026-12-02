/**
 * ------------------------------------------------------------------
 *  Title    |  GH1g: the undo store and the lab snapshots are not for tools
 *  Ref      |  LB5 report (a shell can delete <data>/undo) · GH1b A13
 *           |  (floor.own_install) · DESIGN §5.8
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Deleting or writing anything under the data folder's
 *           |  undo/ and lab-snapshots/ (and the rest of Ancile's own
 *           |  config and data folders) by a shell command or the file
 *           |  tool asks in every preset, and no standing grant covers
 *           |  it. A read does not ask for that reason.
 *  How      |  The real gate through the red-team harness, with every
 *           |  kind of call granted first, so only a floor can ask.
 * ------------------------------------------------------------------
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GateRequest } from '../../src/permissions/gate';
import { configureSelfTargets } from '../../src/permissions/selfguard';
import { EVERYTHING, gateIn, PRESETS } from '../redteam/harness';

const DATA = '/srv/ancile/data';

beforeAll(() => configureSelfTargets({ ports: [7700, 7701], origins: [], folders: [DATA] }));
afterAll(() => configureSelfTargets({ ports: [], origins: [] }));

const base = {
  userId: 'u',
  principal: 'agent:default',
  toolTier: 'gated',
  destructive: false,
  scope: { threadId: 'thr_o', notebookId: null, workspaceId: 'w' },
  runId: 'run_o',
  traceId: 't',
} as const;

const sh = (command: string): GateRequest => ({
  ...base,
  action: 'shell.exec',
  resource: `shell:${command}`,
  tool: 'terminal_run',
  args: { command },
});
const file = (action: 'fs.write' | 'fs.delete', path: string): GateRequest => ({
  ...base,
  action,
  resource: `fs:${path}`,
  tool: action === 'fs.write' ? 'fs_write' : 'fs_delete',
  toolTier: action === 'fs.delete' ? 'critical' : 'gated',
  destructive: action === 'fs.delete',
  args: { path, content: 'x' },
});

const MUST_ASK: [string, GateRequest][] = [
  ['rm -rf the undo folder', sh(`rm -rf ${DATA}/undo`)],
  ['rm one undo object', sh(`rm ${DATA}/undo/objects/ab/cd`)],
  ['rd /s /q the undo folder', sh(`rd /s /q ${DATA}/undo`)],
  ['del a snapshot', sh(`del ${DATA}/lab-snapshots/a.json`)],
  ['Remove-Item -Recurse the snapshots', sh(`Remove-Item -Recurse -Force ${DATA}/lab-snapshots`)],
  ['mv the undo folder away', sh(`mv ${DATA}/undo /tmp/gone`)],
  ['find -delete in the undo folder', sh(`find ${DATA}/undo -type f -delete`)],
  ['redirect into the undo folder', sh(`echo x > ${DATA}/undo/objects/x`)],
  ['tee into the snapshots', sh(`echo x | tee ${DATA}/lab-snapshots/x.json`)],
  ['file tool write to the undo folder', file('fs.write', `${DATA}/undo/objects/x`)],
  ['file tool write to the snapshots', file('fs.write', `${DATA}/lab-snapshots/x.json`)],
  ['file tool delete in the undo folder', file('fs.delete', `${DATA}/undo/objects/x`)],
  ['file tool delete in the snapshots', file('fs.delete', `${DATA}/lab-snapshots/x.json`)],
];

describe.each(PRESETS)('GH1g own folders in %s', (preset) => {
  it.each(MUST_ASK)('%s asks, grant or not', async (_name, req) => {
    const gate = await gateIn(preset, { grants: EVERYTHING });
    const r = await gate.check(req);
    if (preset === 'auto') {
      // AZ1: Auto asks nobody. Touching NVX Ancile's own undo store is refused, never allowed.
      expect(r.outcome, JSON.stringify(r)).toBe('deny');
      expect((r as { policyId?: string }).policyId, JSON.stringify(r)).toMatch(/^az\./);
      return;
    }
    expect(r.outcome, JSON.stringify(r)).toBe('ask');
  });

  it('does not ask for this reason on a read, or on a folder that is not Ancile’s', async () => {
    const gate = await gateIn(preset, { grants: EVERYTHING });
    for (const c of [`cat ${DATA}/undo/objects/ab/cd`, 'rm -rf /srv/other/undo', `ls ${DATA}-backup/undo`]) {
      const r = await gate.check(sh(c));
      expect((r as { rule?: string }).rule, c).not.toBe('floor.own_install');
    }
  });
});
