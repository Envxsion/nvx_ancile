# A2UI 1.0 fixtures (test data)

Pinned, read on Mon 23 Nov 2026 for DI3 part A item 6. Used only as test data; no A2UI package is installed and none of its code is used.

- Source: https://github.com/a2ui-project/a2ui, commit 24d1bf9c830071f74c9c908433e73cc6cbe0aa33 (11 Nov 2026, the last change to specification/v1_0/json).
- Licence: Apache-2.0 (the repository's own). Credit is in NOTICE.md (see the DI3a handoff for the text).
- agent_to_renderer.json, common_types.json, renderer_to_agent.json: copied unchanged from specification/v1_0/json/ at that commit.
- basic_catalog.json: added Tue 24 Nov 2026 for XP7a. Copied unchanged from catalogs/basic/v1/catalog.json at the same commit (the basic catalogue: eighteen components and the function list). It is what a lowered surface (surface-basic.ts) and the demo files are checked against, in test/a2ui-schema.ts.
- data_model.cases.json: the get, set and delete cases of conformance/core/data_model.yaml at that commit, converted from YAML to JSON by a one-off script (cases with observers, errors or dispose steps are left out; the file's own cases are otherwise unchanged).

To move to a later A2UI release: change the commit above, download the same files again, run packages/contracts/test/surface-wire.test.ts, and read the failures. They are the work list. Only services/core/src/surfaces/a2ui/ and packages/contracts/src/surface-wire.ts know A2UI's names.
