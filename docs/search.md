# Search the web

NVX Ancile has its own search layer (`services/core/src/search`, row WB2). Fact check, the chat tools `web_search` and `read_page`, flows (through the Tool node), Ancile's MCP server and the Cockpit all use it. SearXNG (AGPL-3.0) was studied for ideas only; no code was read or copied.

## Engines

Each engine is data plus a small adapter (`search/engines/*.ts`, the contract in `search/engine.ts`): its kinds of question, how it builds a request and reads the reply, its polite rate, its allowance, whether it needs a key, its terms in a line with a link, and how long its results may be kept.

| Engine | Kinds | Key | Rate we hold to | Terms |
|---|---|---|---|---|
| Wikipedia, Wikidata | reference | none | 1 a second, one at a time | https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use |
| Open Library | reference | none | 1 a second (3 with a contact address) | https://openlibrary.org/developers/api |
| OpenStreetMap Nominatim | reference | none | 1 every 1.1 s | https://operations.osmfoundation.org/policies/nominatim/ |
| OpenAlex | academic | none | 5 a second | https://help.openalex.org/how-to-use-the-api/rate-limits-and-authentication |
| Crossref | academic | none | 1 a second (3 with a contact address) | https://www.crossref.org/documentation/retrieve-metadata/rest-api/ |
| arXiv | academic | none | 1 every 3 s, one connection | https://info.arxiv.org/help/api/tou.html |
| Semantic Scholar | academic | none | 1 a second | https://www.semanticscholar.org/product/api |
| PubMed | academic | none | about 3 a second | https://www.ncbi.nlm.nih.gov/books/NBK25497/ |
| GitHub | code | optional (`github`) | 9 a minute, 28 with a token | https://docs.github.com/en/rest/search/search |
| Stack Overflow | code | optional | 2 a second; 300 a day, 10,000 with a key; `backoff` obeyed | https://api.stackexchange.com/docs/throttle |
| Hacker News (Algolia) | code, news | none | 2 a second | https://hn.algolia.com/api |
| Free web search (DDGS) | general, news | none | 1 every 1.5 s, one at a time; our own cap of 500 a day | https://github.com/deedy5/ddgs |
| Marginalia | general | your own (non-commercial) | 1 every 2 s | https://about.marginalia-search.com/article/api/ |
| The Guardian | news | your own (non-commercial) | 1 a second, 5,000 a day | https://open-platform.theguardian.com/access/ |
| Your SearXNG | every kind | none | about 3 a second | your instance (its JSON output must be on, see Engine notes) |
| Brave Search | general, news | yours | 1 a second, 1,000 a month (never cached) | https://api-dashboard.search.brave.com/terms-of-service |
| Exa, Tavily, Parallel | general, news | yours | 2 a second, 1,000 a month | their pricing pages |
| Mojeek, Kagi | general | yours (paid) | 1 a second | their API pages |

Wikimedia's figure was re-read on 7 Nov 2026 at https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits (page edited 15 Oct 2026): 200 requests a minute for a bot with a compliant User-Agent, 10 without, at most 3 at once. The others are from the research note of 26 Oct 2026. Never used: DuckDuckGo's pages, Google's or Bing's pages, scraping resellers, Reddit scraping, solving a CAPTCHA.

## Free web search (DDGS)

A general web search that needs no key and no set-up, for any model. The Knowledge service runs the DDGS library (PyPI `ddgs`, MIT, pinned to 9.16.1; see NOTICE.md), which tries DuckDuckGo, Bing, Google, Brave, Mojeek and others in turn and falls back when one fails (`backend="auto"`). Core asks it at `POST /kn/v1/websearch` through `@nvx/resilience`, as the engine `ddgs`. Settings › Privacy and permissions › Search the web has one switch, "Free web search", on by default. Only the words of the search leave this computer, through Core's proxy when you set one; they are never logged.

When a backend throttles us, shows a robot check or times out, it is skipped and named on the engine's row in the reply ("Bing asked us to slow down."). When every backend refuses, the reply says `throttled` or `blocked`, and Core rests the engine: 15 minutes for a throttle, 30 minutes for a robot check. A robot check is never solved and never got round. The engine also holds itself to 500 searches a day, resting at 90%: that cap is ours, to be polite to public pages.

## The rotation

For a general or news question with no engines named, the layer takes the engines in three lanes (`search/rotation.ts`, modelled on the free-mode model rotator in `services/core/src/free`):

1. **Quality.** Engines on a key you added: a free allowance first (Brave, Exa, Tavily, Parallel, each counted against its month), then, when paid engines are allowed, Kagi and Mojeek by price. At most two are asked, one at a time, and the next only when too little came back. "Stop after the free engines" (`fallback: false`) skips this lane.
2. **Free.** Free web search (DDGS), your SearXNG, Marginalia on your key, the Guardian for news. The engine asked longest ago goes first, so none is leaned on until it throttles; one past 80% of its allowance goes after the others; one that is resting or off is left out. At most three are asked, one at a time, until there are enough results.
3. **Niche.** Wikipedia (and Hacker News for news), only when the first two found too little. Reference, academic, code and place questions keep their own engines as before.

Then, if there are still fewer than three results, a model's own web search (the existing second step). The old free-tier and paid steps are now the quality lane for these two kinds. What held up for you still weights the merged list (see Reliability); the rotation only orders the asking. Its state (which engine was asked and answered when, and how many answers) is engine ids, times and counts, never a query, and survives a restart (`search.rotation`). `GET /search/rotation` and Settings › Search the web › Rotation show the order, each source's allowance, which source answered last, and how to add Tavily or your SearXNG.

## A query

1. **Privacy.** A private notebook never searches from chat or flows (the scope refuses `web.search`, and the layer refuses again). A fact-check lookup that Settings › Private notebooks allowed goes on, and its query is shown on the check. "Show each search before it leaves" returns `needs_confirm` with the exact query first, and the engines it may go to.
2. **Kind.** Free rules on the words pick academic, code, news, reference or general (`search/kind.ts`).
3. **The free step.** For general and news questions, the rotation above. For every other kind, the kind's defaults plus free engines with your key fan out at once: 4 s each, 6 s in all. A late reply is dropped from this answer and still cached.
4. **The rest of the rotation**, only when that found fewer than three results: a model's own web search (fact check's model routes, within `web_daily_cap_usd`) and, for the other kinds, the free allowances on your keys, then the cheapest paid engine on your key. Each step's cost is in the reply and in Usage (`web`).
5. **Merge.** Addresses are normalised and de-duplicated; lists are fused by reciprocal rank, weighted by each engine's learned reliability; a site's record nudges the score.
6. **Pages.** The top `read` results are read (robots.txt, SC6's floors, 8 s and 2 MiB, readable text with title, date and author).

## Engine notes

- **SearXNG needs JSON output on.** Its default `settings.yml` lists only `html` under `search: formats:`, so a request for JSON is refused (403) or answered with a web page. Add `- json` under `formats:` and restart it. Until then the engine rests for 30 minutes with the error `search.searxng_json_off` and a Health note that says what to change.
- **Kagi** is asked at the v1 API first (`POST /api/v1/search`, `Authorization: Bearer`, a JSON body with `query`); v0 (`Bot`) answers only when v1 does not, and never past a rate limit. v1's reply shape was not confirmed in the provider-auth audit (25 Nov 2026), so it is read tolerantly (a `data` or `results` list, and every result needs a link). `TODO(phase-5)`: pin it from a live key and drop v0 once Kagi gives a sunset date.
- **Marginalia** is asked at the new API first (`api2.marginalia-search.com/search`, the key in an `API-Key` header); the old address (the key in the path) answers only when the new one does not. The audit confirmed the host and the header; the path and its parameters are unconfirmed against a live key. `TODO(phase-5)`: drop the old address once a live key has confirmed the new one.

## Health

A 429 or a Retry-After rests an engine for exactly that long. Free web search rests 15 minutes when every backend throttled and 30 when a robot check stopped the rest. A CAPTCHA or block page rests it 24 hours and is never solved. A refused key or a reply in a new shape rests it 30 minutes (the second with a Health note). Three straight misses rest it 5 minutes, doubling to an hour while probes fail. An allowance rests it at 90% until the reset. Rests survive a restart (`core.settings` `search.health`). The bus carries `search.engine.rested` and `search.engine.back`.

## Reliability

`core.search_reliability` keeps decayed counts per engine and per site, per kind: kept, contradicted, cited. A fact check counts its decisive verdicts' web evidence; `POST /search/outcome` lets any caller report one. The score is the lower bound of a Wilson interval; 5% of routine queries explore with a Thompson draw. A trial counts a tenth. IL1 reads the table and `search.reliability.changed`.

## Identity and privacy

Every request carries `NVXAncile/<version> (+https://nvx.sh/ancile; self-hosted; bot)`, set last so nothing can send a browser's string. Your contact address is added only for Wikimedia, Crossref, NCBI and Open Library, and only when you entered one. Only the query leaves: never notebook text, memory or the conversation. An http proxy you set is told the checked address (CONNECT for https), so pinning holds through it. `TODO(phase-5)`: SOCKS proxies (Tor).

## The model's own search

Before any engine above is asked, a chat turn or a Ctrl+K answer can let the model's own provider search for it (Anthropic's `web_search` and `web_fetch`, Gemini's Google Search, OpenAI's web search, OpenRouter's web plugin), on your own key, billed per search and counted in the answer's cost. Settings, Search the web, "Web search in answers": the model searches itself (the default where it can), NVX Ancile's search, or off. A model with no search of its own, and any private notebook or thread, uses the engines above. Every search and page it read is a step in the run.

### One search at a time, and the model merges

NVX Ancile does not run both searches on every question (decision of 27 Nov 2026, below). With the model's own search on, the model's provider searches first. NVX Ancile's search is there for the questions the provider's cannot answer, and for the model to use when it asks for it: its specialist tools (reference, academic and code engines, reading one page, notes, lookups) stay beside the provider's search, and the model decides when to use them. When it has both, it is the one that merges what they found. Nothing here looks at the words of a question to decide; no phrase list or keyword gates it.

### One list of sources

Whatever found a page, an answer has one numbered list of sources (`conductor/web-sources.ts`):

- The pages the provider tied to the answer's words are numbered where it tied them, and the thread's text gets a `[n]` marker right there (for Anthropic, where the citation arrives in the stream). The pages NVX Ancile's `web_search` and `read_page` return are numbered as the model is handed them, so it can cite them in the same way (the result says: cite by number, in square brackets, using only the numbers shown).
- A page found twice is one entry. Addresses are compared with the scheme and host in lower case, no fragment, no trailing slash, no `utm_` parameters and no login details; only `http` and `https` pages are listed.
- The numbers continue after the passages a notebook gave the turn, and the notebook's source tools go on from the same counter, so no number means two things.
- The list is the pages the text cites. When the text cites none, the provider's cited pages (or, failing those, the pages its search returned, five at most) and then the pages NVX Ancile read close the answer as one line of markers, so you can open them. A page that was only searched, and never cited, is not listed.
- A marker draws as the usual citation chip (hover for the title and address, press to open the page in a new tab). The chip's card shows the title and the address and nothing of the page's text, because page text is a stranger's data. A web page is not a source the seal of a grounded answer vouches for.
- A later turn reads an earlier `[3]` as the page's title, as it does for a passage.

### Off means off, and the setting per notebook and thread

"Web search in answers" can differ for a notebook and for a thread (the thread's own value, else its notebook's, else everywhere; `resolveWebSearch` in contracts). In a thread's quick settings it is one row beside the Saver, shown only inside a thread: the value, which level it applies to, and "Use the notebook's setting" to inherit again. A private notebook or thread keeps its value, but the model's own search is never used there (`native` reads as NVX Ancile's search, which still follows the private rules).

Off stops both searches in threads. NVX Ancile's `web_search` and `read_page` are left out of what a thread with Off is offered, and a call to one that comes anyway (an earlier turn declared it, a flow calls it) is refused at the permission gate with the code `scope.web_search_off`: "Web search is off for this thread. Switch it on in Settings, under Web search in answers, or in this thread's quick settings." The model is told it is a setting, not something to approve. A setting that cannot be read refuses too (any doubt is off). The fact-check's own lookups and the search bar follow their own settings.

### When the model's own search cannot carry on

If the provider's search errors, is refused, hits its limit (five searches) or finds nothing, the rest of the turn is left to NVX Ancile's search and a step in the run says so ("The model's own search could not finish (unavailable). NVX Ancile's search carries on."). If nothing at all came back and the answer would end there, one NVX Ancile search is made with the same words, as an ordinary call through the permission gate (so a private scope, Off or an ask still apply). A provider that refuses the search outright is repaired as before: the call is asked again without it, with a notice. The `ancile` setting never switches to the model's own search, however a turn goes.

### Decisions

- **27 Nov 2026: do not combine the two searches on every question.** The question was whether NVX Ancile should combine the provider's search results with its own. Running both on every question doubles the wait, the tokens and the cost (Anthropic charges $0.01 a search plus the result tokens) and gives two overlapping source lists; DDGS and SearXNG already merge many engines, and the model is the one that merges when it has both. What was built instead: one numbered list of sources per answer; the fallback above; the specialist tools beside the provider's search, chosen by the model; and Off, per notebook and per thread.
## Not yet

- `TODO(phase-5)`: a per-thread cache of the pages a thread has already found (title, address, snippet, time, kept 24 hours) so a follow-up can reuse them; the model may still search again. Not started: an earlier answer's tool results already stay in the thread's history, so it only adds the pages the provider found out of NVX Ancile's sight.
- `TODO(phase-5)`: V1's headless render for pages that need scripts; a decision model when the kind rules are unsure; query rewriting by a tiny model; Knowledge's readability as a second reader; dedicated Search and Read page flow nodes; XP0 engines from extensions; the signed engine list from nvx.sh.
- `TODO(phase-6)`: Pro seam (`SearchProHooks`, `CacheStore`).
