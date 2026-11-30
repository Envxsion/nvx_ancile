/**
 * ------------------------------------------------------------------
 *  Title    |  The search look
 *  Ref      |  WB2a · contracts/searchLook.ts · DX1 (Search)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  How a web search reads in a thread: the query, a light
 *           |  running along a faint line while it searches, then the
 *           |  results, each with a quiet mark naming where it came
 *           |  from, and one line saying how many sources answered.
 *  How      |  searchViewOf() reads a web_search step's result (the
 *           |  shape services/core/src/search/tools.ts hands a model)
 *           |  into plain view data; the wrapper around snippets is
 *           |  taken off for display only, and text is never treated
 *           |  as markup. Loaded with the step cards, never at start.
 *  Note     |  Quiet by default (QU1): the sources that did not
 *           |  answer are behind the note's tooltip, not listed.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { WebSearchState } from '@nvx/contracts';
import { useId } from 'react';
import { useClaim } from '../runtime/attention';
import { SafeLink } from '../ui/SafeLink';
import '../styles/search.css';

export interface SearchResultView {
  title: string;
  url: string;
  site: string;
  from: string;
  published: string | null;
  snippet: string;
}

export interface SearchView {
  query: string;
  state: WebSearchState;
  note: string | null;
  results: SearchResultView[];
  answers: { title: string; text: string; url: string | null; from: string }[];
  /** The sources that did not answer, for the note's tooltip. */
  quiet?: string[];
}

const STATES: readonly WebSearchState[] = [
  'ok',
  'partial',
  'empty',
  'none',
  'private',
  'needs_confirm',
  'off',
];

/** The untrusted wrapper taken off, for display only (the model always got it wrapped). */
export function unwrap(text: unknown): string {
  if (typeof text !== 'string') return '';
  return text
    .replace(/^<untrusted [^>]*>\n?/, '')
    .replace(/\n?<\/untrusted id="[0-9a-f]{12}">[\s\S]*$/, '')
    .trim();
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** A web_search result in view form, or null when the result is not the search layer's. */
export function searchViewOf(result: unknown): SearchView | null {
  let r = result;
  if (typeof r === 'string')
    try {
      r = JSON.parse(r);
    } catch {
      return null;
    }
  if (!r || typeof r !== 'object') return null;
  const o = r as Record<string, unknown>;
  if (!STATES.includes(o.state as WebSearchState) || !Array.isArray(o.results) || typeof o.rule !== 'string')
    return null;
  return {
    query: str(o.query),
    state: o.state as WebSearchState,
    note: typeof o.note === 'string' ? o.note : null,
    results: (o.results as Record<string, unknown>[]).flatMap((x) =>
      /^https?:\/\//.test(str(x.url))
        ? [
            {
              title: str(x.title) || str(x.site),
              url: str(x.url),
              site: str(x.site),
              from: str(x.from),
              published: typeof x.published === 'string' ? x.published : null,
              snippet: unwrap(x.snippet),
            },
          ]
        : [],
    ),
    answers: (Array.isArray(o.answers) ? (o.answers as Record<string, unknown>[]) : []).map((a) => ({
      title: str(a.title),
      text: unwrap(a.text),
      url: typeof a.url === 'string' ? a.url : null,
      from: str(a.from),
    })),
  };
}

/** While searching: the query, and a light running along a faint line. */
export function SearchBeacon({ query, dark = false }: { query: string; dark?: boolean }) {
  // The running light is live work: it moves only when the arbiter grants it the view's move (UR2), else it
  // is a still point, as under Reduced motion.
  const id = useId();
  const grant = useClaim(
    dark
      ? null
      : {
          id: `search-beacon:${id}`,
          class: 'live',
          kind: 'motion',
          text: 'searching the web',
          how: 'a light along a faint line',
        },
  );
  const moving = !dark && grant?.state === 'granted' && !grant.still;
  return (
    <div className="search-look" aria-busy={!dark}>
      <p className="search-look__query">
        <span className="sr-only">{dark ? 'Not searching: ' : 'Searching the web for '}</span>
        {query}
      </p>
      <div
        className={`search-beacon${dark ? ' search-beacon--dark' : moving ? '' : ' search-beacon--still'}`}
        aria-hidden="true"
      >
        <span className="search-beacon__light" />
      </div>
      <p className="search-look__note" role="status">
        {dark ? 'Core is not answering, so the web cannot be searched.' : 'Searching'}
      </p>
    </div>
  );
}

/** The results, each with the mark of where it came from, and one line on how many sources answered. */
export function SearchResults({
  view,
  onRetry,
  onWithout,
}: {
  view: SearchView;
  /** "Try again" when no source answered. */
  onRetry?: () => void;
  /** "Ask without the web" when no source answered. */
  onWithout?: () => void;
}) {
  const warn = view.state === 'none' || view.state === 'off' || view.state === 'private';
  return (
    <div className="search-look">
      {view.answers.map((a) => (
        <div className="search-answer" key={`${a.title}:${a.url ?? ''}`}>
          <span className="search-answer__title">{a.title}</span>
          <p className="search-answer__text">{a.text}</p>
          <span className="search-result__meta">
            <span className="search-mark">{a.from}</span>
          </span>
        </div>
      ))}
      {view.results.length ? (
        <ol className="search-results" aria-label="Web results">
          {view.results.map((r) => (
            <li className="search-result" key={r.url}>
              <SafeLink
                href={r.url}
                className="search-result__title"
                target="_blank"
                rel="noopener noreferrer"
              >
                {r.title}
              </SafeLink>
              {r.snippet ? <p className="search-result__snippet">{r.snippet}</p> : null}
              <span className="search-result__meta">
                <span className="search-mark" title={`Found by ${r.from}`}>
                  {r.from}
                </span>
                <span>{r.site}</span>
                {r.published ? <span>{r.published}</span> : null}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {view.note ? (
        <p
          className="search-look__note"
          data-tone={warn ? 'warn' : undefined}
          title={view.quiet?.length ? `Did not answer: ${view.quiet.join(', ')}` : undefined}
        >
          {view.note}
        </p>
      ) : null}
      {view.state === 'none' && (onRetry || onWithout) ? (
        <div className="search-look__actions">
          {onRetry ? (
            <Button type="button" variant="quiet" size="sm" onClick={onRetry}>
              Try again
            </Button>
          ) : null}
          {onWithout ? (
            <Button type="button" variant="quiet" size="sm" onClick={onWithout}>
              Ask without the web
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
