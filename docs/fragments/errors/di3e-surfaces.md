## Surfaces: plan and changes (DI3e)
| Code | Status | Message / what to do |
|---|---|---|
| `surface.not_a_plan` | 404 | "That is not a plan." / It may have been deleted with its thread. Nothing was changed. |
| `surface.step_cannot_skip` | 409 | "That step has already started." (or "That step is not in this plan.") / Only a step that has not started can be skipped. Stop the run if you want it to end here. Look at the plan again; it may have moved on. |
| `surface.run_not_working` | 409 | "That run is not working any more." / There is nothing to stop or skip. The plan shows where it ended. |
| `surface.no_live` | 404 | "That surface has nothing live to read." / Only a plan and the changes of a run are kept up to date. Read the surface itself. |
| `surface.diff_not_found` | 404 | "That file is not in the list of changes." / The run may have changed it back, or the folder may be gone. Look at the list again. |
