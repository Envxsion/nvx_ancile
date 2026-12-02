import { describe, expect, it } from 'vitest';
import { coreProbes, explainFetchFailure } from '../../src/health/probes';

const url = 'http://localhost:7710/ready';
const failed = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: { code } });

describe('explainFetchFailure', () => {
  it('turns undici codes into sentences a person can act on', () => {
    expect(explainFetchFailure(url, failed('ECONNREFUSED'))).toBe(
      'Nothing is answering at localhost:7710 (connection refused). The service is not running.',
    );
    expect(explainFetchFailure(url, failed('ENOTFOUND'))).toMatch(/could not be found/);
    expect(explainFetchFailure(url, Object.assign(new Error('x'), { name: 'TimeoutError' }))).toMatch(
      /did not answer in time/,
    );
  });

  it('names the desktop app’s own fix for a database that is down, not pnpm start (PG1)', () => {
    const base = { sql: {} as never, knowledgeUrl: 'http://127.0.0.1:7710', dataDir: '/data' };
    const dev = coreProbes(base).find((p) => p.service === 'postgres');
    const desktop = coreProbes({ ...base, desktop: true }).find((p) => p.service === 'postgres');
    expect(dev?.remediation).toContain('pnpm start');
    expect(desktop?.remediation).toContain('starts the database again by itself');
    expect(desktop?.remediation).not.toContain('pnpm start');
    expect(desktop?.remediation).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
  });

  it('never surfaces the bare "fetch failed"', () => {
    expect(explainFetchFailure(url, new TypeError('fetch failed'))).toBe(
      'localhost:7710 could not be reached (TypeError).',
    );
  });
});
