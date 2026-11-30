## The free catalogue (FR1)
| Code | Status | Message / what to do |
|---|---|---|
| `free.check_off` | 409 | "The free models check is off." / Turn it on in Settings, Models, Free models. It reads two public lists once a day and sends nothing about you but this computer's address. |
| `free.check_too_soon` | 429 | "The free models were checked a moment ago." / The list can be checked again after a minute. Try again shortly. |
| `free.look_not_needed` | 409 | "<Offer> has nothing waiting for you." / Only a paused offer waits for you to look. A quarantined offer stays out of use: its name imitates another maker's model. |
| `free.source_too_big` | 502 | "<Host> sent more than NVX Ancile will read." / The free models list was left as it was. NVX Ancile asks again later; if this keeps happening, the service may have changed or been tampered with. |

A source that cannot be read in the daily check shows the model watch's own codes, `models.list_unavailable` (it answered with an error or was busy) and `models.list_failed` (it could not be read, or its list was not in the documented shape), against `openrouter.ai` or `models.dev` in the check's `sources`.
