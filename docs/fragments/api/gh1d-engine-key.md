## Stored keys for engines (GH1d)

`POST /api/v1/engines/:id/key` with `{ "key": "google" }` chooses one of the keys saved in Settings, API keys for this engine; `{ "key": null }` turns it off (the default). The body names the key by its credential id (`google`, `openai`, `github`, `deepseek`, `moonshot`, `mistral`), never a value, and nothing else is accepted. The answer is the engine cards, as for `/engines/:id/terms`. Each card that can take a key has `stored_key`: `{ env, chosen, missing, choices }`, where `env` is the variable the engine reads (a name, not a value), `chosen` is `{ id, name }` or null, `missing` is true when the chosen key is no longer saved, and `choices` lists the saved keys that fit. A card never carries a key's value.

The route is the paired browser's alone (session write). Errors: `engine.key_unsupported` (400), `engine.key_wrong_kind` (400), `engine.key_not_saved` (409), `engine.unknown` (404).
