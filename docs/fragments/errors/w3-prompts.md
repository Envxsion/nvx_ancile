## The prompt library, personas and transformations (W3)
| Code | Status | Message / what to do |
|---|---|---|
| `prompts.name_taken` | 409 | "You already have a prompt called <name>." / Choose another name, or change the one you have. The same words say "transformation" or "persona". |
| `prompts.transformation_variables` | 400 | "A transformation cannot have {{variables}}." / The source is added for you. Take the variables out, or save this as a prompt instead. |
| `prompts.too_many_variables` | 400 | "A prompt can ask for 12 things at most." / Take some out, or split it into two prompts. |
| `prompts.not_a_transformation` | 409 | "<Name> is a prompt, not a transformation." / Save it as a transformation to run it on a source. |
| `persona.other_notebook` | 409 | "<Name> belongs to another notebook." / Choose a persona from this notebook or one saved for every notebook. |
| `transformation.source_unreadable` | 409 | "This source's text could not be read." / Open the source and try reading it again, then run the transformation again. |

These are shown beside the thread, not as errors, when a persona is chosen and part of it cannot be applied (the rest is applied):

| Code | Message / what to do |
|---|---|
| `persona.model_gone` | "<Model> is no longer available." / The thread keeps the model it had (or the default model). Pick another model for the persona to set one. |
| `persona.model_not_ready` | "<Model> cannot answer right now." / The thread keeps its model. Check the model's key or switch, then choose the persona again. |
| `persona.model_not_allowed` | "<Model> is not allowed in this thread." / This notebook keeps its data on this computer, so the thread keeps its model. Choose a model on this computer for the persona. |
| `persona.tool_preset_missing` | "The tool preset for this persona is gone." / The thread's tools are unchanged. Choose another preset for the persona. |
| `persona.cleared` | "Persona taken off." / The model and tools it set stay as they are. Change them from the thread if you want them back. |

A transformation that kept nothing says why in its answer (`reason`): `empty` ("The model gave no answer to keep"), `length` ("The answer was cut off by the length limit": nothing is saved, because half a summary misleads), `refused` ("The model declined"), `not_in_scope` ("This source is not in that notebook"), `exists` ("This source already has that summary") and `not_ready` ("This source is not ready yet"). A source that does not exist is `request.not_found`, and a model call that failed or was refused (`embed.kept_local`, `model.not_configured`, `gateway.busy`) arrives with its own words.
