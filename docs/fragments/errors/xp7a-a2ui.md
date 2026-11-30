## A2UI (XP7a)
| Code | Status | Message / what to do |
|---|---|---|
| `surface.bad_catalog` | 400 | "That isn't a catalogue NVX Ancile can write a surface for." / Ask for catalog=basic (A2UI basic catalogue, readable by any A2UI client) or leave it out for our own. |
| `surface.a2ui_unreadable` | 400 | "That isn't A2UI." / The hint says what is wrong with the file (not JSON, no createSurface, too large, too many messages, nothing that can be drawn). |
| `surface.a2ui_no_thread` | 404 | "Open a thread first." / A file of A2UI messages is opened into a thread you are reading. Open one, then try again. |
