## The lab's engine tools
| Code | Status | Message / what to do |
|---|---|---|
| `lab.tool_switch_on` | 500 | "The lab was about to switch a tool on." / Report this as a bug. Core only ever hides the lab engine's own tools (today its subagent tool); it never switches one on, because the engine would take that as permission and skip Core's questions. Nothing was sent to the lab. |
