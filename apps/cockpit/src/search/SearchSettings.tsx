/**
 * ------------------------------------------------------------------
 *  Title    |  Settings › Privacy and permissions › Search the web
 *  Ref      |  WB2a · settings registry privacy.search · contracts/
 *           |  searchSettings.ts · docs/search.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One home for the search layer: the sources on or off and
 *           |  how each is doing, keys for the sources that take one,
 *           |  your SearXNG, and what leaves with a search (the query
 *           |  shown first, a contact address, a proxy, whether a
 *           |  model's or a paid search may answer last).
 *  How      |  SearchSettingsView draws everything from plain data (the
 *           |  gallery draws it with fixtures); Search fetches
 *           |  /search/engines and /search/settings and saves through
 *           |  PUT /search/settings and PUT /credentials/:id.
 *  Note     |  Quiet by default (QU1): each source shows its name, its
 *           |  state and a switch; terms, rate, allowance, reliability
 *           |  and the key field are behind its "Details". Times are
 *           |  12-hour.
 * ------------------------------------------------------------------
 */

import { Button, Input, Segmented, Switch } from '@nvx/aperture';
import type {
  CredentialId,
  PutWebSearchSettings,
  WebEngineInfo,
  WebEngineList,
  WebRotationEntry,
  WebRotationView,
  WebSearchSettingsView,
  WebShowQueries,
} from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { Block } from '../routes/settings/rows';
import { notify } from '../state/notify';
import { Skeleton } from '../ui/primitives';
import '../styles/search.css';

const at = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: true });

const REST_WORDS: Record<string, string> = {
  rate: 'it asked us to slow down',
  captcha: 'it showed a bot check, which is never solved',
  timeout: 'it stopped answering',
  misses: 'it stopped answering',
  parse: 'its replies changed shape',
  quota: 'its allowance is nearly used',
  key: 'it refused the key',
};

export function stateWords(e: WebEngineInfo): string {
  switch (e.state) {
    case 'ready':
      return e.key_set && e.key !== 'none' ? 'Ready, on your key' : 'Ready';
    case 'off':
      return 'Off';
    case 'no_key':
      return 'Add your key to use it';
    case 'no_address':
      return 'Add your SearXNG address below';
    case 'rested':
      return `Resting until ${e.rested_until ? at(e.rested_until) : 'later'}: ${REST_WORDS[e.rest_reason ?? ''] ?? 'it failed'}`;
  }
}

const TIER_WORDS: Record<WebEngineInfo['tier'], string> = {
  free: 'Free',
  free_tier: 'A free allowance on your key',
  paid: 'Paid on your key, used last, with its cost shown',
};

function EngineRow({
  e,
  onToggle,
  onKey,
}: {
  e: WebEngineInfo;
  onToggle: (id: WebEngineInfo['id'], on: boolean) => void;
  onKey?: (id: CredentialId, value: string) => void;
}) {
  const [key, setKey] = useState('');
  const keyId = useId();
  return (
    <li className="search-engine">
      <span className="search-engine__name">
        <span>{e.name}</span>
        <span className="search-engine__state" data-state={e.state}>
          {stateWords(e)}
        </span>
      </span>
      <Switch label={`Use ${e.name}`} checked={e.enabled} onChange={(on) => onToggle(e.id, on)} />
      <details className="search-engine__more">
        <summary>Details</summary>
        <p>
          {TIER_WORDS[e.tier]}. {e.terms}{' '}
          <a href={e.terms_url} target="_blank" rel="noopener noreferrer">
            Its terms
          </a>
        </p>
        <p>Held to {e.rate}.</p>
        {e.quota ? (
          <p>
            {e.quota.used} of {e.quota.limit} this {e.quota.period}; it rests at 90%.
          </p>
        ) : null}
        {e.cost_per_query_usd ? (
          <p>About ${e.cost_per_query_usd.toFixed(3)} a search past the allowance.</p>
        ) : null}
        {e.reliability !== null ? <p>Held up for you: {Math.round(e.reliability * 100)}%.</p> : null}
        {e.note ? <p>{e.note}</p> : null}
        {e.credential && e.key !== 'none' && onKey ? (
          <form
            className="search-engine__key"
            onSubmit={(ev) => {
              ev.preventDefault();
              if (key.trim().length >= 4) onKey(e.credential as CredentialId, key.trim());
              setKey('');
            }}
          >
            <label htmlFor={keyId} className="sr-only">
              {e.name} key
            </label>
            <Input
              id={keyId}
              type="password"
              autoComplete="off"
              placeholder={e.key_set ? 'Saved. Paste a new key to replace it' : `Paste your ${e.name} key`}
              value={key}
              onChange={(ev) => setKey(ev.target.value)}
            />
            <Button type="submit" variant="quiet" size="sm" disabled={key.trim().length < 4}>
              Save key
            </Button>
          </form>
        ) : null}
      </details>
    </li>
  );
}

function AddressField({
  label,
  hint,
  value,
  placeholder,
  type = 'url',
  readOnly,
  onSave,
  button,
}: {
  label: string;
  hint: string;
  value: string | null;
  placeholder: string;
  type?: 'url' | 'email';
  readOnly?: string;
  onSave: (v: string | null) => void;
  button: string;
}) {
  const [draft, setDraft] = useState(value ?? '');
  const id = useId();
  return (
    <div className="setting" data-stack>
      <form
        className="search-field"
        onSubmit={(ev) => {
          ev.preventDefault();
          onSave(draft.trim() || null);
        }}
      >
        <label className="setting__label" htmlFor={id}>
          {label}
        </label>
        <p className="setting__desc">{readOnly ?? hint}</p>
        <div className="search-engine__key">
          <Input
            id={id}
            type={type}
            value={draft}
            placeholder={placeholder}
            readOnly={!!readOnly}
            onChange={(ev) => setDraft(ev.target.value)}
          />
          {readOnly ? null : (
            <Button type="submit" variant="quiet" size="sm" disabled={draft.trim() === (value ?? '')}>
              {button}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

const LANE_WORDS: Record<WebRotationEntry['lane'], string> = {
  quality: 'On your key',
  free: 'Free',
  niche: 'Kept for what it suits',
};

function entryWords(e: WebRotationEntry): string {
  const lane = LANE_WORDS[e.lane];
  switch (e.state) {
    case 'ready':
      return e.quota ? `${lane}, ${e.quota.used} of ${e.quota.limit} this ${e.quota.period}` : lane;
    case 'rested':
      return `${lane}, resting until ${e.rested_until ? at(e.rested_until) : 'later'}`;
    case 'off':
      return `${lane}, off`;
    case 'no_key':
      return `${lane}, needs your key`;
    case 'no_address':
      return `${lane}, needs your address`;
  }
}

/** The rotation: the order the next general question asks, which source answered last, and what can be added. */
function Rotation({ r }: { r: WebRotationView }) {
  const left = r.add.filter((a) => !a.done);
  return (
    <Block
      title="Rotation"
      lede="Sources on your keys go first, a free allowance before a paid one. Free sources are taken in turn, so none is leaned on until it slows down."
    >
      <p className="setting__desc">
        {r.last ? `The last answer came from ${r.last.name} at ${at(r.last.at)}.` : 'No search has run yet.'}
      </p>
      <ol className="search-engines" aria-label="Search rotation">
        {r.entries.map((e) => (
          <li className="search-engine" key={e.engine}>
            <span className="search-engine__name">
              <span>{e.position ? `${e.position}. ${e.name}` : e.name}</span>
              <span className="search-engine__state" data-state={e.state}>
                {entryWords(e)}
              </span>
            </span>
          </li>
        ))}
      </ol>
      {left.length ? (
        <ul className="search-engines" aria-label="Add to the rotation">
          {left.map((a) => (
            <li className="search-engine" key={a.engine}>
              <span className="search-engine__name">
                <span>Add {a.name}</span>
                <span className="search-engine__state">{a.how}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </Block>
  );
}

export interface SearchSettingsViewProps {
  state: 'loading' | 'ready' | 'error' | 'offline';
  engines?: WebEngineInfo[];
  view?: WebSearchSettingsView;
  rotation?: WebRotationView;
  userAgent?: string;
  /** A private notebook is open: say what changes there. */
  privateOpen?: boolean;
  onToggle: (id: WebEngineInfo['id'], on: boolean) => void;
  onSave: (patch: PutWebSearchSettings) => void;
  onKey?: (id: CredentialId, value: string) => void;
  onRetry?: () => void;
  error?: unknown;
}

const SHOW: { value: WebShowQueries; label: string }[] = [
  { value: 'never', label: 'Never' },
  { value: 'private', label: 'Private notebooks' },
  { value: 'always', label: 'Always' },
];

export function SearchSettingsView(p: SearchSettingsViewProps) {
  if (p.state === 'loading')
    return (
      <Block title="Search the web">
        <div className="setting" data-stack>
          <Skeleton lines={4} label="Loading search sources" />
        </div>
      </Block>
    );
  if (p.state !== 'ready' || !p.engines || !p.view)
    return (
      <Block title="Search the web">
        <div className="setting search-settings" data-stack role="alert">
          <p className="setting__label">
            {p.state === 'offline' ? 'Core is not answering' : 'The search settings could not be read'}
          </p>
          <p className="setting__desc">
            {p.state === 'offline'
              ? 'They show again when NVX Ancile is back. Searches wait until then.'
              : 'Check that NVX Ancile is running, then try again.'}
          </p>
          {p.onRetry ? (
            <Button type="button" variant="quiet" size="sm" onClick={p.onRetry}>
              Try again
            </Button>
          ) : null}
        </div>
      </Block>
    );
  const s = p.view.settings;
  const searxng = p.view.searxng;
  return (
    <div className="search-settings">
      <Block
        title="Free web search"
        lede="DuckDuckGo and others answer general questions, with no key and no set-up. Only the words of the search leave this computer."
      >
        <div className="setting">
          <div className="setting__words">
            <div className="setting__label">Use free web search</div>
            <p className="setting__desc">
              A source that asks us to slow down or shows a robot check is skipped and left alone for a while.
              Nothing is solved or got round.
            </p>
          </div>
          <div className="setting__control">
            <Switch
              label="Use free web search"
              checked={s.free_web}
              onChange={(on) => p.onSave({ free_web: on })}
            />
          </div>
        </div>
      </Block>
      <Block
        title="Sources"
        lede="Reference, academic and code sources need no key. Free web search, your SearXNG and your keys add the general web, keys first. Only the query leaves this computer."
      >
        {p.privateOpen ? (
          <p className="setting__desc">
            This notebook is private: it never searches the web from chat or flows.
          </p>
        ) : null}
        <ul className="search-engines" aria-label="Search sources">
          {p.engines
            .filter((e) => e.id !== 'ddgs')
            .map((e) => (
              <EngineRow key={e.id} e={e} onToggle={p.onToggle} {...(p.onKey && { onKey: p.onKey })} />
            ))}
        </ul>
      </Block>
      {p.rotation ? <Rotation r={p.rotation} /> : null}
      <Block title="Your SearXNG">
        <AddressField
          label="SearXNG address"
          hint="Your own instance answers general questions under your terms."
          value={searxng.url}
          placeholder="http://localhost:8080"
          {...(searxng.from_environment && {
            readOnly: 'Set by SEARXNG_URL where NVX Ancile starts. Change it there.',
          })}
          onSave={(v) => p.onSave({ searxng_url: v })}
          button="Save the address"
        />
      </Block>
      <Block title="What leaves with a search">
        <div className="setting" data-stack>
          <div className="setting__words">
            <div className="setting__label">Show each search before it leaves</div>
            <p className="setting__desc">The query and where it goes, before anything is sent.</p>
          </div>
          <div className="setting__control">
            <Segmented
              size="sm"
              label="Show each search before it leaves"
              value={s.show_queries}
              options={SHOW}
              onChange={(v) => p.onSave({ show_queries: v })}
            />
          </div>
        </div>
        <AddressField
          label="Contact address"
          hint="Sent only to Wikimedia, Crossref, NCBI and Open Library, which allow more searches when they know who asks. Empty, none is sent."
          value={s.contact}
          placeholder="you@example.org"
          type="email"
          onSave={(v) => p.onSave({ contact: v })}
          button="Save the address"
        />
        <AddressField
          label="Proxy"
          hint="Every search and page read goes through it. Searches to https sites stay encrypted."
          value={s.proxy_url}
          placeholder="http://proxy.example:3128"
          onSave={(v) => p.onSave({ proxy_url: v })}
          button="Save the proxy"
        />
        <div className="setting">
          <div className="setting__words">
            <div className="setting__label">A model’s web search, when free sources find too little</div>
            <p className="setting__desc">Counted in Usage like any call, within the daily web budget.</p>
          </div>
          <div className="setting__control">
            <Switch
              label="Let a model’s web search answer"
              checked={s.model_search}
              onChange={(on) => p.onSave({ model_search: on })}
            />
          </div>
        </div>
        <div className="setting">
          <div className="setting__words">
            <div className="setting__label">A paid source, last</div>
            <p className="setting__desc">Only on a key you added, with its cost shown.</p>
          </div>
          <div className="setting__control">
            <Switch
              label="Let a paid source answer last"
              checked={s.paid}
              onChange={(on) => p.onSave({ paid: on })}
            />
          </div>
        </div>
        {p.userAgent ? (
          <p className="search-look__note">Every request says who it is: {p.userAgent}</p>
        ) : null}
      </Block>
    </div>
  );
}

const ENGINES = ['search', 'engines'] as const;
const SETTINGS = ['search', 'settings'] as const;
const ROTATION = ['search', 'rotation'] as const;

const failed = () =>
  notify({ level: 'error', title: 'Not saved', body: 'Check that NVX Ancile is running, then try again.' });

/** The panel, with Core's data. */
export function Search() {
  const engines = useQuery({
    queryKey: ENGINES,
    queryFn: () => api.get<WebEngineList>('/search/engines'),
    staleTime: 15_000,
  });
  const settings = useQuery({
    queryKey: SETTINGS,
    queryFn: () => api.get<WebSearchSettingsView>('/search/settings'),
    staleTime: 30_000,
  });
  const rotation = useQuery({
    queryKey: ROTATION,
    queryFn: () => api.get<WebRotationView>('/search/rotation'),
    staleTime: 10_000,
  });
  const save = useMutation({
    mutationFn: (patch: PutWebSearchSettings) => api.put<WebSearchSettingsView>('/search/settings', patch),
    onSuccess: (v) => {
      queryClient.setQueryData(SETTINGS, v);
      void queryClient.invalidateQueries({ queryKey: ENGINES });
      void queryClient.invalidateQueries({ queryKey: ROTATION });
    },
    onError: failed,
  });
  const key = useMutation({
    mutationFn: (v: { id: CredentialId; value: string }) =>
      api.put(`/credentials/${v.id}`, { value: v.value }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ENGINES });
      void queryClient.invalidateQueries({ queryKey: ['credentials'] });
      notify({ level: 'info', title: 'Key saved', body: 'It is kept encrypted and never shown again.' });
    },
    onError: failed,
  });
  const off = settings.data?.settings.off ?? [];
  const state =
    engines.isPending || settings.isPending ? 'loading' : engines.data && settings.data ? 'ready' : 'error';
  return (
    <SearchSettingsView
      state={state}
      {...(engines.data && { engines: engines.data.items, userAgent: engines.data.user_agent })}
      {...(settings.data && { view: settings.data })}
      {...(rotation.data && { rotation: rotation.data })}
      error={engines.error ?? settings.error}
      onRetry={() => {
        void engines.refetch();
        void settings.refetch();
      }}
      onToggle={(id, on) =>
        save.mutate({ off: on ? off.filter((x) => x !== id) : [...new Set([...off, id])] })
      }
      onSave={(patch) => save.mutate(patch)}
      onKey={(id, value) => key.mutate({ id, value })}
    />
  );
}
