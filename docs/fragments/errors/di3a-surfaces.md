## Surfaces (DI3 part A)
| Code | Status | Message / what to do |
|---|---|---|
| `surface.not_found` | 404 | "That question isn't there." / It may have been deleted with its thread. Ask for it again. |
| `surface.already_answered` | 409 | "That question has already been answered." / Only the first answer counts. If the run went on with a default, ask again in the thread. |
| `surface.behind_gate` | 409 | "A permission question comes first." / Answer the permission prompt in this thread, then answer this question. |
| `surface.bad_answer` | 400 | "That answer doesn't fit the question." / The hint says what to change (an option that was not offered, a form value outside its checks). |
| `surface.bad_press` | 400 | "That card can't do that." / Press one of the actions the card shows. A surface that is not an action card, an action that is not on the card, or a Core with no permission gate bound has nothing to press. |
