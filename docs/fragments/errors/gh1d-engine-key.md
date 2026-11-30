## Stored keys for engines (GH1d)
| Code | Status | Message / what to do |
|---|---|---|
| `engine.key_unsupported` | 400 | "<Engine> does not take a stored key." / It signs in with its own program. Press Sign in on its card in Settings, Models, Engines. |
| `engine.key_wrong_kind` | 400 | "<Engine> cannot use a <Name> key." / It takes a <Name> key. Choose that one on its card, or add it in Settings, API keys. |
| `engine.key_not_saved` | 409 | "There is no saved <Name> key." / Add it in Settings, API keys, then choose it again. Nothing is handed to the engine until you do. |
