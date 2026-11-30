## Surface views (DI3 part B)
| Code | Status | Message / what to do |
|---|---|---|
| `surface.view_unknown` | 404 | "That isn't something NVX Ancile can draw." / There is no view of that name. Ask for usage, runs or cache in Keystone (Ctrl K). |
| `surface.view_params` | 400 | "That view doesn't take those settings." / The hint names what the view takes (for example a range of 1 to 90 days). |
| `surface.view_slow` | 504 | "That took too long to read." / The view did not answer in time. Try a shorter range, or try again in a moment. |
| `surface.view_failed` | 502 | "That couldn't be read just now." / The view failed to read its data. Try again; if it keeps failing, restart NVX Ancile. |
