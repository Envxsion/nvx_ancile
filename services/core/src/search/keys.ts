/**
 * ------------------------------------------------------------------
 *  Title    |  Search engine keys
 *  Ref      |  WB2 §2 · docs/search.md (Keys) · credentials/routes.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The keys the search layer's engines take, as rows of
 *           |  Settings › API keys' one table, so each is saved once,
 *           |  encrypted, and never comes back out.
 *  How      |  Each row names its secret and the environment variable
 *           |  that wins over it (the same name). Checked by shape
 *           |  only: a test search would spend a query of the person's
 *           |  allowance.
 *  Note     |  GitHub search reuses the `github` token. The Guardian
 *           |  and Marginalia keys are free under non-commercial terms,
 *           |  so they are always the person's own (WB2 §2).
 * ------------------------------------------------------------------
 */

import type { CredentialId, WebEngineId } from '@nvx/contracts';

export type SearchCredentialId = Extract<
  CredentialId,
  'brave' | 'mojeek' | 'kagi' | 'guardian' | 'exa' | 'tavily' | 'parallel' | 'marginalia' | 'stackexchange'
>;

interface Row {
  name: string;
  secret: string;
  env: string;
  check: 'format';
}

const row = (name: string, env: string): Row => ({ name, secret: env, env, check: 'format' });

export const SEARCH_CREDENTIALS: Record<SearchCredentialId, Row> = {
  brave: row('Brave Search', 'BRAVE_SEARCH_API_KEY'),
  mojeek: row('Mojeek', 'MOJEEK_API_KEY'),
  kagi: row('Kagi', 'KAGI_API_KEY'),
  guardian: row('The Guardian', 'GUARDIAN_API_KEY'),
  exa: row('Exa', 'EXA_API_KEY'),
  tavily: row('Tavily', 'TAVILY_API_KEY'),
  parallel: row('Parallel', 'PARALLEL_API_KEY'),
  marginalia: row('Marginalia', 'MARGINALIA_API_KEY'),
  stackexchange: row('Stack Exchange', 'STACKEXCHANGE_KEY'),
};

/** The credential an engine's key is saved under; GitHub's is the repositories token. */
export const ENGINE_CREDENTIAL: Partial<Record<WebEngineId, CredentialId>> = {
  brave: 'brave',
  mojeek: 'mojeek',
  kagi: 'kagi',
  guardian: 'guardian',
  exa: 'exa',
  tavily: 'tavily',
  parallel: 'parallel',
  marginalia: 'marginalia',
  stackexchange: 'stackexchange',
  github: 'github',
};
