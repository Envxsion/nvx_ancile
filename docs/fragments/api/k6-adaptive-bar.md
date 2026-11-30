## Keystone: the model decides, with tools (adaptive bar)

Enter on Answer asks the model of the `utility.keystone` task class (Settings, Models, Background jobs, Search bar answers) and gives it tools. No word rule chooses a route.

`POST /api/v1/keystone/answer` takes two new fields:

- `preview?: true`: the person chose the free preview row ("Drawn from Open-Meteo. No model asked"). Core draws the view the words name and asks no model. Without it, a question that names a view still goes to the model, which has the same lookups as tools.
- `guide` is now up to five passages the app found, as candidates. They reach the model only when it calls `guide_search`.

Two new events, beside `start`, `delta`, `surface_*`, `done` and `error`:

- `step` `{ id, tool, label, state: running|done|failed, sources? }`: one thing the model looked up, in words ("Looked up the weather in Hobart", "Searched the web: Vice Beach GTA 6 map", "Read 2 pages"), sent when it starts and again when it ends. `sources` are `{ title, url?, n? }`.
- `citations` `{ add: [KeystoneCitation] }`: sources the tools found, numbered after the ones in `start`. A citation's `kind` may now be `web` (with `url`, opened in a new tab) or `guide` (with `section`).

`done` gains `answer_id` when the answer used a tool or drew a card. `POST /api/v1/keystone/answer/thread` takes it back (`answer_id`) and carries the tool results into the new thread as tool calls and results, and every card the answer drew (not only the first), so the thread's model can follow up.

The tools: `lookup_weather {place}`, `lookup_stocks {tickers, range}` (any company or ticker, on any exchange; prices in the currency their exchange quotes), `guide_search {query}`, `workspace_search {query}`, `web_search {query}` and `web_fetch {url}`, and the cards (`surface_emit`, up to three). `lookup_weather`, `lookup_stocks` and `guide_search` are also registered tools, so a thread's model has them. Each call is put to the permission gate on its real arguments (`lookup.weather`, `lookup.stocks`, `guide.search`, `knowledge.search`, `web.search`, `web.fetch`); a private notebook or thread looks nothing up and searches no web, `lookups.online` off does the same, and a hosted model sees only workspace hits from notebooks that are not private. `web_fetch` opens only an address a search returned in this answer, or one the person typed.

`GET /api/v1/keystone/guide` answers `{ version, passages }` and `PUT /api/v1/keystone/guide` takes `{ version, passages: [{ title, section?, text }] }`: the guide lives in the Cockpit, which pushes the whole of it once so Core can search it for a thread's model too. Held in memory only; a push with the version Core holds changes nothing. A paired browser's write, as the rest of `/keystone`.
