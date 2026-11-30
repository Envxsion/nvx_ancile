## Notebook merge: unreadable memory
| Code | Status | Message / what to do |
|---|---|---|
| `notebook.merge_memory_unreadable` | 503 | "The notebook memory could not be read." / Nothing was merged. Only a memory file that is not there counts as no memory; any other failure to read it (a locked or damaged memory folder) stops the merge, so notebook B's memory is never left behind. Try again; if it keeps failing, check that the memory folder is readable. The log names the file. |
