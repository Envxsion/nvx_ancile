## Learned skills (M13a)
| Code | Status | Message / what to do |
|---|---|---|
| `skills.not_found` | 404 | "That skill is not there." / It may have been removed to make room. Open Memory › Skills to see what the notebook has. |
| `skills.run_not_found` | 404 | "That run is not there." / Open the thread it was in and mark the answer from there. |
| `skills.not_proposed` | 409 | "That skill is already published" or "That skill was rejected." / A published skill can be edited or stopped. A rejected one stays rejected; a new one is proposed when the same kind of work goes well twice more. |
| `skills.not_editable` | 409 | "A rejected skill cannot be edited." / It stays as it is. |
| `skills.bad_text` | 400 | "That is not a skill." / A skill is numbered steps, a Tools line and bullet checks, at most 12 steps, 12 tools and 8 checks. |
| `skills.bad_args` | 400 | "That skill_patch call is not valid." / The hint names the argument. |
| `skills.read_only_run` | 403 | "This run can read skills, not change them." / Only work you started yourself (a turn you typed, or a Coding lab run) can suggest a change. A background run, an automation or a helper can only read. |
| `skills.patch_not_published` | 409 | "Only a published skill can be patched." / Review the skill first. Until it is published no agent reads it. |
| `skills.patch_edited` | 409 | "You edited this skill, so it is left alone." / An agent never changes a skill you edited. Change it yourself, or reject it and let a new one be proposed. |
| `skills.patch_stale` | 409 | "The skill changed since it was read." / Read it again and send the change against the new revision. |
| `skills.patch_not_found` | 409 | "That passage is not in the skill." / Copy the passage exactly as the skill reads. |
| `skills.patch_ambiguous` | 409 | "That passage appears more than once." / Include enough around it that it matches in one place only. |
| `skills.patch_breaks` | 409 | "That change would leave something that is not a skill." / Keep the steps, the Tools line and the checks in their shape. |
| `skills.patch_nothing` | 400 | "That change changes nothing." / The new passage reads the same as the old one. |
| `skills.patch_waiting` | 409 | "10 changes to this skill are already waiting for review." / Your person looks at them in Memory › Skills. Wait for them before sending more. |
| `skills.patch_decided` | 409 | "That change was already decided." / It was applied or rejected earlier. Open the skill to see how it reads now. |
| `skills.patch_seen_other` | 409 | "The skill changed while you were looking at it." / Open it again to see the change against the words as they are now. |

Saying a run went well is never an error when it teaches nothing: its answer says why (`reason`): `no_steps` ("The run used no tool that worked, so there is nothing to learn"), `no_notebook` ("A thread outside a notebook has nowhere to keep a skill"), `rejected_before` ("You rejected this kind of skill") and `full` ("The notebook holds 30 skills and every one was edited by you; remove one to make room").
