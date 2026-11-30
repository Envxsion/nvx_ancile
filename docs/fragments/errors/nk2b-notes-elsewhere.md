## Notes in the rest of NVX Ancile (NK2b)
| Code | Status | Message / what to do |
|---|---|---|
| `note.paragraph_not_found` | 404 | "The note has no such paragraph." / The note may have changed since you looked. Open it again and choose the paragraph. |
| `note.selection_not_found` | 404 | "Those words are not in the note." / The note may have changed since you selected them. Select them again. Memory proposals take their words from the note, never from the request, so words that are not in it are refused. |
| `note.memory_passage_too_long` | 422 | "That passage is too long to remember as one thing." / Select the sentence you mean, and propose that. |
| `note.memory_scope_private` | 403 | "Words from a private notebook stay in that notebook." / Propose it for this notebook, or copy the words out yourself if you mean to share them. |
| `note.memory_unavailable` | 503 | "Memory is not ready." / Wait a moment and try again. If it keeps failing, open Settings, Health. |
| `keystone.read_target_missing` | 422 | Also answers "Ask about this note" confirmed (`read.note`) with no `note_id`. |
| `keystone.read_target_gone` | 404 | Also answers "Ask about this note" for a note that is not there any more. |
| `flow.note_missing` | 422 | "<node> found no note called ...". / Check the title, or name the note by its id. A note in a private notebook is never found from a flow in another notebook. |
| `flow.note_unnamed` | 422 | "<node> has no note to work on." / Name a note by its title, or let the text reaching the step be the note's title. Also a check in the flow editor. |
| `flow.note_query_empty` | 422 | "<node> has nothing to look for." / Say what to look for in the notes. Also a check in the flow editor. |
| `flow.note_suggest_empty` | 422 | A check in the flow editor: "Say what to suggest." |
