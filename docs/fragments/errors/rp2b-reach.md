## The folders a notebook can reach (RP2b)
| Code | Status | Message / what to do |
|---|---|---|
| `reach.never_linked` | 422 | "That folder cannot be linked." / The hint says which kind: a whole drive, the home folder (or a folder above it), a system folder, a folder with keys or sign-ins (or one that holds one), NVX Ancile's own data, a folder you took out of reach, or Downloads. Choose the folder of one project instead. |
| `reach.outside_scope` | 403 | "This notebook's limits do not allow that folder." / The notebook's limits name the folders it may use, and a link is never a way round them. Allow the folder in the notebook's limits first, then link it. |
| `reach.not_yours_to_widen` | 403 | "Only you can give a notebook more folders." / A web page, a file or a tool cannot add one, and a thread that has read outside text cannot offer one. Choose the folder yourself from the notebook's folders. |
| `reach.not_yours` | 409 | "That is not one of your folders yet." / NVX Ancile only offers folders you already use (recent folders, linked repositories, Claude Code folders, other notebooks' folders). Choose it yourself to link it. |
| `reach.not_a_folder` | 400 | "That is not a folder." / Choose a folder that exists on this computer. |
| `reach.private_into_open` | 403 | "A private notebook's folder stays in that notebook." / Link a different folder, or make this notebook private too. |
| `reach.already_reachable` | 409 | "The notebook already reaches that folder." / It is inside the project folder. Nothing to link. |
| `reach.offer_gone` | 404 | "That offer is no longer there." / It was answered or removed. Link the folder again from the notebook's folders. |
| `reach.not_linked` | 403 | "I can't reach payments-api yet. Link it?" (or "I can't change files in X yet. Link it for writing?") / A tool needed a folder you already have. Tap "Link it" on the card, or open the notebook's folders. With the thread's outside text the sentence says it will not be offered; link the folder yourself. |
| `reach.download_none` | 404 | "That file is not in Downloads." / Check the name, or drop the file into the notebook. |
| `reach.download_refused` | 422 | "That file cannot be brought in." / The hint says why: the name has a folder in it, it is a shortcut or a folder, it is over 512 MB, or there is nowhere to put it yet. |
| `reach.downloads_not_agreed` | 403 | "Downloads has not been opened." / Say yes to looking in Downloads first. |
