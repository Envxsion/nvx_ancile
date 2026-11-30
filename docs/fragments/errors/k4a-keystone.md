## Keystone answers (K4a)
| Code | Status | Message / what to do |
|---|---|---|
| `keystone.needs_local_model` | 409 | "This notebook is private, so the answer needs a model on this computer." / Nothing was searched or sent. Pull a model with Ollama or turn on a compute node you run, then ask again. |
| `keystone.read_target_missing` | 422 | "There is no notebook (or thread) to read." / Open one first, or turn the chip off and ask again. |
| `keystone.read_target_gone` | 404 | "That notebook (or thread) is not there any more." / It may have been deleted. Turn the chip off, or open another one, and ask again. |
| `keystone.no_answer` | 502 | "No model could answer that." / Check Settings › Health, or use "Open as a thread" to ask a larger model in a thread of its own. Sent as an `error` event when the stream had already begun. |
| `keystone.unreachable` | none (Cockpit) | "NVX Ancile could not be reached." / Check that it is running, then ask again. Made by the Cockpit when the request never arrived; Core does not send it. |
| `keystone.demo` | none (Cockpit) | "Answers need NVX Ancile running." / This is sample data. Connect to your own NVX Ancile to ask a question. Made by the Cockpit in the demo; Core does not send it. |
