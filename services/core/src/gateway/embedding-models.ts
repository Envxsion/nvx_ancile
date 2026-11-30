/**
 * ------------------------------------------------------------------
 *  Title    |  What the common embedding models need
 *  Ref      |  docs/models.md (Meaning search) · SR4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Ollama and most servers add nothing to the text they
 *           |  embed, and several models want an instruction in front
 *           |  ("search_query: ..."); the wrong prefix does not fail,
 *           |  it quietly finds worse passages. This is where each
 *           |  known model says what it needs, so every caller of the
 *           |  gateway's embed gets it right.
 *  How      |  A model's own `embedding` block (models.yaml, a model
 *           |  you added) wins; otherwise the family is recognised from
 *           |  the name Ollama or the provider uses. Unknown models get
 *           |  no prefix and are probed for their size once.
 *  Note     |  Sizes are the publishers' own (model cards). A model
 *           |  that is not here still works.
 * ------------------------------------------------------------------
 */

import type { ModelConfig } from '@nvx/contracts';

export interface EmbeddingFacts {
  dim?: number;
  max_tokens?: number;
  query_prefix?: string;
  document_prefix?: string;
  multilingual: boolean;
}

const ARCTIC_QUERY = 'Represent this sentence for searching relevant passages: ';

/** First match wins; tested against the model's name without its tag ("bge-m3:latest" is "bge-m3"). */
const KNOWN: { match: RegExp; facts: EmbeddingFacts }[] = [
  { match: /(^|\/)bge-m3$/, facts: { dim: 1024, max_tokens: 8192, multilingual: true } },
  {
    match: /(^|\/)nomic-embed-text(-v2-moe)?$/,
    facts: {
      dim: 768,
      max_tokens: 2048,
      query_prefix: 'search_query: ',
      document_prefix: 'search_document: ',
      multilingual: false,
    },
  },
  {
    match: /(^|\/)mxbai-embed-large$/,
    facts: { dim: 1024, max_tokens: 512, query_prefix: ARCTIC_QUERY, multilingual: false },
  },
  {
    match: /(^|\/)snowflake-arctic-embed2$/,
    facts: { dim: 1024, max_tokens: 8192, query_prefix: ARCTIC_QUERY, multilingual: true },
  },
  {
    match: /(^|\/)snowflake-arctic-embed$/,
    facts: { dim: 1024, max_tokens: 512, query_prefix: ARCTIC_QUERY, multilingual: false },
  },
  {
    match: /(^|\/)embeddinggemma$/,
    facts: {
      dim: 768,
      max_tokens: 2048,
      query_prefix: 'task: search result | query: ',
      document_prefix: 'title: none | text: ',
      multilingual: true,
    },
  },
  { match: /(^|\/)all-minilm$/, facts: { dim: 384, max_tokens: 256, multilingual: false } },
  {
    match: /paraphrase-multilingual-minilm-l12-v2$/,
    facts: { dim: 384, max_tokens: 128, multilingual: true },
  },
  { match: /(^|\/)bge-small-en-v1\.5$/, facts: { dim: 384, max_tokens: 512, multilingual: false } },
  { match: /(^|\/)granite-embedding:278m$/, facts: { dim: 768, max_tokens: 512, multilingual: true } },
];

const MULTILINGUAL =
  /multilingual|(^|[-_./])m3($|[-_:])|labse|xlm|e5-large-multi|embeddinggemma|arctic-embed2/i;

/** The base name of a provider model: "hf.co/user/Model:Q4" and "bge-m3:latest" lose their tags. */
const baseOf = (name: string): string => name.toLowerCase().replace(/:latest$/, '');

/** What is known about this model's needs, from its own block first and its name second. */
export function embeddingFactsOf(m: Pick<ModelConfig, 'provider_model' | 'embedding'>): EmbeddingFacts {
  const name = baseOf(m.provider_model);
  const bare = name.split(':')[0] ?? name;
  const known = KNOWN.find((k) => k.match.test(bare) || k.match.test(name))?.facts;
  const own = m.embedding ?? {};
  return {
    ...(known?.dim !== undefined && { dim: known.dim }),
    ...(known?.max_tokens !== undefined && { max_tokens: known.max_tokens }),
    ...(known?.query_prefix !== undefined && { query_prefix: known.query_prefix }),
    ...(known?.document_prefix !== undefined && { document_prefix: known.document_prefix }),
    ...own,
    multilingual: known?.multilingual ?? MULTILINGUAL.test(name),
  };
}

/** The text a model should be given: queries and documents may each want an instruction first. */
export function withPrefix(
  facts: Pick<EmbeddingFacts, 'query_prefix' | 'document_prefix'>,
  texts: string[],
  inputType: 'query' | 'document',
): string[] {
  const prefix = inputType === 'query' ? facts.query_prefix : facts.document_prefix;
  return prefix ? texts.map((t) => `${prefix}${t}`) : texts;
}
