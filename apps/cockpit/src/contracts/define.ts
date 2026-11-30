/**
 * ------------------------------------------------------------------
 *  Title    |  defineContract
 *  Ref      |  UR3 · packages/contracts/src/design-contract.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a contract file calls: it checks the contract
 *           |  against the schema and hands back the typed copy.
 *  How      |  Every field is required and "None" is written, so a
 *           |  contract with a field missing or empty throws when the
 *           |  file loads, naming the contract and the fields. Names
 *           |  not yet in a registry are listed under `proposed`; the
 *           |  tests hold every other topic, action and Pro feature
 *           |  to its registry (test/designContracts.test.ts).
 * ------------------------------------------------------------------
 */

import { DesignContract, type DesignContractInput } from '@nvx/contracts/design-contract';

export function defineContract(input: DesignContractInput): DesignContract {
  const parsed = DesignContract.safeParse(input);
  if (!parsed.success)
    throw new Error(
      `The contract "${(input as { id?: string }).id ?? '(no id)'}" is not complete: ${parsed.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
        .join('; ')}`,
    );
  return parsed.data;
}
