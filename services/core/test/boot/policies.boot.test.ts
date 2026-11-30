import { resolve } from 'node:path';
import { describe } from 'vitest';
import { BASE_POLICY, loadPolicies } from '../../src/config/load';
import { bootCheck } from './check';

const CONFIG_DIR = resolve(
  process.env.ANCILE_CONFIG_DIR ?? resolve(import.meta.dirname, '../../../../config'),
);

/**
 * GH1b (A13): NVX Ancile does not run without its own rules. The policies folder, base.cedar and (when the
 * installer wrote one) the manifest's hashes are checked before anything listens.
 */
describe('policy files', () => {
  bootCheck(
    `${CONFIG_DIR}/policies holds ${BASE_POLICY} and matches its manifest`,
    'Restore config/policies (base.cedar and the preset files) from the installer or the repository. If you edited a policy on purpose, delete policies/manifest.json; if you did not, reinstall NVX Ancile and check this computer.',
    async () => {
      const policies = await loadPolicies(CONFIG_DIR);
      if (!(BASE_POLICY in policies)) throw new Error(`${BASE_POLICY} is missing`);
    },
  );
});
