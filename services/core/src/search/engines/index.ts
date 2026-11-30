/**
 * ------------------------------------------------------------------
 *  Title    |  Every engine, in one list
 *  Ref      |  WB2 §2 (Sources, in order) · docs/search.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The engines the layer may ask, in the order WB2 lists
 *           |  them, and the defaults for each kind of question.
 *  How      |  ENGINES is keyed by id. DEFAULTS_BY_KIND names the
 *           |  engines a kind of question asks first; an engine whose
 *           |  kinds include it but which is not named (Exa, Kagi...)
 *           |  joins in the rotation's later steps.
 *  Note     |  News leans on a model's web search early (WB2 §2: the
 *           |  weakest kind). GDELT is not here: its terms were not
 *           |  confirmed (research note, U).
 * ------------------------------------------------------------------
 */

import type { WebEngineId, WebSearchKind } from '@nvx/contracts';
import type { Engine } from '../engine';
import { arxiv, crossref, openalex, pubmed, semanticScholar } from './academic';
import { github, hackernews, stackexchange } from './code';
import { ddgs } from './ddgs';
import { nominatim, openlibrary, wikidata, wikipedia } from './reference';
import { brave, exa, guardian, kagi, marginalia, mojeek, parallel, searxng, tavily } from './web';

export type EngineKey = Exclude<WebEngineId, 'model'>;

export const ENGINES: Readonly<Record<EngineKey, Engine>> = {
  wikipedia,
  wikidata,
  openlibrary,
  nominatim,
  openalex,
  crossref,
  arxiv,
  semantic_scholar: semanticScholar,
  pubmed,
  github,
  stackexchange,
  hackernews,
  marginalia,
  ddgs,
  searxng,
  brave,
  mojeek,
  kagi,
  guardian,
  exa,
  tavily,
  parallel,
};

/**
 * The free step's engines for each kind (WB2 §2's table); SearXNG joins every kind it is set up for. For a
 * general or news question these are the members of the rotation (rotation.ts decides the order); the
 * niche engines (Wikipedia, Hacker News) come last, the others are kept for the kinds they suit.
 */
export const DEFAULTS_BY_KIND: Readonly<Record<WebSearchKind, readonly WebEngineId[]>> = {
  general: ['ddgs', 'searxng', 'marginalia', 'wikipedia'],
  academic: ['openalex', 'crossref', 'arxiv', 'semantic_scholar', 'pubmed'],
  code: ['github', 'stackexchange', 'hackernews', 'searxng'],
  news: ['ddgs', 'guardian', 'hackernews', 'searxng'],
  reference: ['wikipedia', 'wikidata', 'openlibrary', 'nominatim'],
};
