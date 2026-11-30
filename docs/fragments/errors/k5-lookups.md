## Lookups in Keystone (K5)
| Code | Status | Message / what to do |
|---|---|---|
| `surface.lookup_off` | 403 | "Online lookups are off." / Turn them on in Settings, Privacy, then ask again. Nothing was sent. |
| `surface.lookup_private` | 403 | "This notebook is private." / Nothing was sent to look it up. Ask from a notebook that is not private. |
| `surface.lookup_not_found` | 404 | "That place was not found." / Check the spelling, or add the country, like "weather in Paris, France". |
| `surface.lookup_down` | 502 | "The weather service did not answer." / Nothing was sent to a model. Try again in a minute. |
| `surface.lookup_ticker_not_found` | 404 | "That stock was not found." / Check the ticker, or use the company name, like "Apple stock price". Nothing was sent to a model. |
| `surface.lookup_prices_down` | 502 | "The price service did not answer." / Nothing was sent to a model. Try again in a minute. |
