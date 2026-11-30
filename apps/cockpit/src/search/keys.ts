/**
 * ------------------------------------------------------------------
 *  Title    |  Search engine keys, for the one list of keys
 *  Ref      |  WB2a · services/core/src/search/keys.ts ·
 *           |  credentials/ApiKeys.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The words for each search engine key: what it is for,
 *           |  where to get one, what stops when it is removed. They
 *           |  are saved and shown in Settings › Privacy and
 *           |  permissions › Search the web, not among model keys.
 *  Note     |  Plain data, so the first download stays small.
 * ------------------------------------------------------------------
 */

import type { CredentialMeta } from '../credentials/ApiKeys';

const row = (
  id: CredentialMeta['id'],
  name: string,
  desc: string,
  getUrl: string,
  removes = 'Searches stop using it; the free sources carry on.',
): CredentialMeta => ({
  id,
  name,
  desc,
  noun: 'API key',
  placeholder: 'Paste the key',
  getUrl,
  getLabel: 'Get a key',
  removes,
});

export const SEARCH_CREDENTIAL_META: CredentialMeta[] = [
  row(
    'brave',
    'Brave Search',
    'A general web index. A monthly credit on your account.',
    'https://api-dashboard.search.brave.com/',
  ),
  row(
    'mojeek',
    'Mojeek',
    'An independent web index, paid per search.',
    'https://www.mojeek.com/services/search/web-search-api/',
  ),
  row(
    'kagi',
    'Kagi',
    'A paid web search, used last and with its cost shown.',
    'https://kagi.com/settings?p=api',
  ),
  row(
    'guardian',
    'The Guardian',
    'News, under non-commercial terms on your own key.',
    'https://open-platform.theguardian.com/access/',
  ),
  row(
    'exa',
    'Exa',
    'Search built for agents. A monthly credit on your account.',
    'https://dashboard.exa.ai/api-keys',
  ),
  row('tavily', 'Tavily', 'Search built for agents. Free searches each month.', 'https://app.tavily.com/'),
  row('parallel', 'Parallel', 'Search built for agents, on your key.', 'https://platform.parallel.ai/'),
  row(
    'marginalia',
    'Marginalia',
    'The small, hand-made web. A free key, non-commercial terms.',
    'https://about.marginalia-search.com/article/api/',
  ),
  row(
    'stackexchange',
    'Stack Exchange',
    'Raises Stack Overflow searches from 300 to 10,000 a day.',
    'https://stackapps.com/apps/oauth/register',
    'Stack Overflow searches go back to 300 a day.',
  ),
];
