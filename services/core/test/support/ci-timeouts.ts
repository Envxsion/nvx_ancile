/**
 * ------------------------------------------------------------------
 *  Title    |  CI test timeouts
 *  Ref      |  services/core/vitest.config.ts (the unit project)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let a hosted CI runner take three times as long as a
 *           |  developer's machine on every test, including the files
 *           |  that set their own limit.
 *  How      |  vitest.config.ts allows 45 s in CI (15 s elsewhere), but
 *           |  a file that calls vi.setConfig({ testTimeout: 15_000 })
 *           |  replaces that with its own number, so on a hosted
 *           |  Windows or macOS runner a test that starts git a few
 *           |  times timed out at 15 or 20 s. This setup file, which
 *           |  runs before each test file, wraps vi.setConfig so that
 *           |  in CI its testTimeout and hookTimeout are multiplied by
 *           |  three. Without CI it does nothing.
 *  Note     |  A real hang still fails: it takes three times as long to.
 * ------------------------------------------------------------------
 */
import { vi } from 'vitest';

const CI_FACTOR = 3;

if (process.env.CI) {
  const setConfig = vi.setConfig.bind(vi);
  vi.setConfig = (config) =>
    setConfig({
      ...config,
      ...(config.testTimeout === undefined ? {} : { testTimeout: config.testTimeout * CI_FACTOR }),
      ...(config.hookTimeout === undefined ? {} : { hookTimeout: config.hookTimeout * CI_FACTOR }),
    });
}
