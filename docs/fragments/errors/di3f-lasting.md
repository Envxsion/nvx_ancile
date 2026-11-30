## Surfaces that last: schedule and memory (DI3f)
| Code | Status | Message / what to do |
|---|---|---|
| `surface.wrong_kind` | 400 | "That card can't do that." / Only a schedule card has Create and Try it once, and only a memory card has Keep. Reload the thread if the card looks different. |
| `surface.bad_edit` | 400 | "That change doesn't fit." / The hint says what to change in the words or the time the person edited (a time written as five fields or not readable, a line that names a secret, text over its limit). Nothing was made. |
| `surface.already_made` | 409 | "That has already been done." / A second press, or a press while one is on its way, makes nothing more. Reload the card; Undo takes it back. |
| `surface.nothing_to_undo` | 409 | "There is nothing to take back here." / The card has not made anything yet, or it was already taken back. |
| `surface.refused` | 403 | "NVX Ancile's permissions don't allow that here." / The hint is the permission gate's own reason (a deny, a floor, or a protective rule that wants its own prompt). Change what the notebook or preset allows, then press again. |
| `surface.not_ready` | 503 | "<Automations, Memory or The permission gate> is not running yet." / NVX Ancile is still starting, or it is in safe mode. Try again in a moment. |

A press is the paired browser's alone: a script with the install key gets `auth.browser_session_required`.
