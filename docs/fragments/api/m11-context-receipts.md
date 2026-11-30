## Context receipts: what went into an answer (M11)

`GET /api/v1/messages/:id/context` answers what went into the context of one answer, and what was left out:

- `mode` and `mode_reason`: `minimal`, `balanced`, `deep` or `handoff`, and why (`default`, `deep_job`, `handoff`, `small_window`). Balanced is the default; the deep chat job gets `deep`; a turn that carries on after a handover waiting for you gets `handoff`; a window under 24,000 tokens gets `minimal` whatever else the turn is.
- `window` and `room`: the model's window, and the tokens context (notes, passages, task state) could take of it in this mode.
- `sections`: one line each for `rules`, `facts`, `recent` and `evidence`, in the order of authority: the `budget` it was given, what it `used`, and how many items were `included` and `left_out`. A section may spend room another left unused, never more than the whole room.
- `items`: a line for each note or passage looked at, kept ones first. `id` is a note as `path#key` or a passage's chunk id; `source` is the memory file or the source's title; `score` is the note's relevance or confidence, or the passage's search score (null for a note read whole); `state` is `confirmed`, `suggested`, `disputed`, `summary` or `linked`; `marker` is the number the model could cite a passage by; `form` is `line` for a note the Saver listed in the index; `included` says whether it went in, and `reason` says why not: `budget`, `low_score`, `scope`, `private`, `state` or `duplicate`. A receipt never holds the text of a note or a passage.
- `counts`: how many items were included and left out, and how many for each reason, over every item looked at. `items` keeps the first 120 included and the first 120 left out lines; `not_listed` says how many more there were.

Answers written before the compiler, by Claude Code in a terminal, or from a flow step that packed nothing have no receipt: 404 `request.not_found`. The route is open to the paired browser and to a script with the install key, like `/messages/:id/explain`.
