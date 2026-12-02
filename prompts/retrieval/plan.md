---
id: retrieval.plan
task_class: utility
output: PlannerAnswer   # { stores: ("memory" | "sources" | "threads" | "skills" | "signals")[], multi_hop: boolean }
version: 1
variables: [question, stores]
notes: >
  RX1. Runs on a model on this computer only (the question is the person's and is never sent to a hosted
  model to be planned). It chooses which stores are worth asking and whether answering needs one look to
  decide the next. It never answers the question. With no model, a slow one or an unreadable reply, every
  store is asked instead (retrieval/plan.ts).
---
Choose which of these places to look in to answer the question, and whether answering needs the result of one look to decide what to ask next (multi-hop).

Ask a place only if the question could be answered better by what it holds. Asking too few is worse than asking too many: when unsure, include the place.

Places:
{{stores}}

Question:
{{question}}

Name the places most useful first. Return JSON only: {"stores": ["name", ...], "multi_hop": true|false}
