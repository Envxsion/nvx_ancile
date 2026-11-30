## The model's own web search (NW1)

The model's provider searches for it. A search that comes back with an error (the provider's own `max_uses_exceeded`, `too_many_requests`, `unavailable`, `query_too_long`, `invalid_tool_input`, `request_too_large`) is not an error of the turn: the step says it failed, a failed search is not billed, and the run carries on with NVX Ancile's search (a step says so: "The model's own search could not finish (unavailable). NVX Ancile's search carries on.", or "found nothing", or "reached its limit of 5 searches"). If nothing at all came back and the answer would end there, one NVX Ancile search is made with the same words, through the permission gate like any other call.

| Code | Status | Message / what to do |
|---|---|---|
| `search.native_not_enabled` | warning | "The model's own web search is not switched on for this account, so it was not used for this answer, and NVX Ancile's search is there instead." / Switch it on with the provider (for Anthropic, Console, Settings, Capabilities), or choose NVX Ancile's search in Settings, Search the web. The call was asked again once without the search tools and the model is remembered not to take them in this session. |
