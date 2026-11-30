## Keystone: answers with surfaces (DI3c)

`GET /api/v1/keystone/views` answers `{ views: [{ id, title, from?, phrases, params }] }`: one declaration for each view the bar may draw from NVX Ancile's own data with no model (the words that name it, the defaults its own schema fills, how a question's words set its parameters). The list is empty until the view registry is wired. The bar reads it once and uses the same matcher Core answers with, so what a row promises is what Enter does.

`POST /api/v1/keystone/answer` gains four events beside `start`, `delta`, `done` and `error`:

- `surface_open` `{ surface, size, rung, view?, line? }`: a stored surface is on its way. Rung 1: the words named a view and Core drew it, no model was asked (this is the first event, `start` is not sent, `done` has no tokens and no cost); `line` says where the data is from and that no model was asked. Rung 2: a decision model picked the view (off unless `ANCILE_KEYSTONE_DECISION_ROUTE=on` and the decision router is bound). Rung 3: the model that answered asked for it with `surface_emit` after its words (`choices`, `compare`, `action` and, once drawn, the data kinds). `size` is `compact`, `regular` or `tall`: the box its kind reserves, so nothing moves when data arrives.
- `surface_data` `{ surface_id, path, value }`: data for the surface at a JSON Pointer path, when the host knows it at once.
- `surface_done` `{ surface_id }`.
- `start.model` is `null` when no model answered.

A question that asks to read a notebook, a thread or a note is a question about them and is never a request for a view. A private notebook needs no model for a view: the surface is drawn from data on this computer and says so. The model's `surface_emit` call is put to the permission gate on its real arguments, read through the same normaliser the thread uses, and checked by the same checker; one that fails any of it is dropped and the words stand.

`POST /api/v1/keystone/answer/thread` takes `surface_id?`: the new thread gets a copy of the surface of its own (so deleting the thread deletes it), with the choice made in the bar, and the answer carries the block that shows it.
