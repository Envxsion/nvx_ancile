/**
 * ------------------------------------------------------------------
 *  Title    |  The machine a report came from
 *  Ref      |  EF1 §2 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  Say which machine, which power source and which commit
 *           |  a report is about, so reports from a laptop on battery,
 *           |  the same laptop on mains and a desktop are told apart,
 *           |  and so a comparison can warn when two reports
 *           |  are not from the same kind of machine.
 *  How      |  Plain OS calls; anything that cannot be read is
 *           |  "unknown" rather than a guess.
 * ------------------------------------------------------------------
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { ROOT } from '../lib.mjs';

const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 20_000, windowsHide: true, ...opts });
  return r.status === 0 ? r.stdout.trim() : null;
};

/** mains, battery, or unknown. A machine with no battery is on mains. */
export function powerSource() {
  try {
    if (platform() === 'win32') {
      const out = sh('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '$b = Get-CimInstance Win32_Battery; if ($null -eq $b) { "none" } else { @($b)[0].BatteryStatus }',
      ]);
      if (out === null) return 'unknown';
      if (out === 'none') return 'mains (no battery)';
      return out === '1' ? 'battery' : 'mains';
    }
    if (platform() === 'linux') {
      const base = '/sys/class/power_supply';
      if (!existsSync(base)) return 'unknown';
      const bats = readdirSync(base).filter((n) => n.startsWith('BAT'));
      if (!bats.length) return 'mains (no battery)';
      return bats.some((b) => readFileSync(`${base}/${b}/status`, 'utf8').trim() === 'Discharging')
        ? 'battery'
        : 'mains';
    }
    if (platform() === 'darwin') {
      const out = sh('pmset', ['-g', 'batt']);
      if (out === null) return 'unknown';
      return /Battery Power/.test(out) ? 'battery' : 'mains';
    }
  } catch {
    /* fall through */
  }
  return 'unknown';
}

export function hostInfo() {
  const c = cpus();
  return {
    platform: platform(),
    arch: arch(),
    release: release(),
    cpuModel: c[0]?.model?.trim() ?? 'unknown',
    cores: c.length,
    memoryGB: Math.round((totalmem() / 1073741824) * 10) / 10,
    node: process.version,
    runner: process.env.CI ? 'ci' : 'local',
    power: powerSource(),
  };
}

export function gitInfo() {
  const commit = sh('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT });
  const branch = sh('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT });
  return { commit, branch };
}
