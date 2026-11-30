# Remote compute

Ancile can run models on your own GPUs: a RunPod pod today, other providers through the same interface later. The **Controller** (`services/controller`) manages them. It's a separate service, and Ancile works perfectly well without it.

Remote nodes are ephemeral and stateless. Your data, memory and history stay on your machine. Model weights live on a network volume so a node can be stopped, started or replaced without downloading them again.

## Setting up RunPod

1. Create an API key in RunPod (Settings → API Keys) with read and write access to pods. In NVX Ancile, paste it in **Settings → API keys → RunPod**, the one place keys are entered (**Connect RunPod** in Settings → Models opens it there). The Controller checks it with RunPod before anything changes, and NVX Ancile keeps it encrypted on this computer. Until then Compute is empty: there are no sample nodes or invented prices. Removing the key there disconnects RunPod, once no real node is left (Settings → Models's ⋯ menu has **Change or remove the RunPod key**).

   The Controller holds the key only in memory, so it starts without one every time it starts (every launch of the desktop app). Core gives it the saved key back by itself: at start, whenever the Controller's event stream reconnects, once a minute, and before Compute reads the provider. A key RunPod refused (one you revoked) is not sent again until you save another.

   On a server, `RUNPOD_API_KEY` in `.env` does the same, with `CONTROLLER_URL=http://localhost:7720`.
2. Create a **network volume** in the region you want, for the model weights.
3. Create a pod with the volume mounted at `/workspace` and HTTP port `8000`, running the node bootstrap. Settings → Models → *Setting the pod up yourself?* shows the command and environment with your key filled in, ready to copy.
   - From a CUDA image with Python (for example `runpod/pytorch`), set it as the start command. The bootstrap installs vLLM on the volume once.
   - From `vllm/vllm-openai:v0.11.0` (what the app uses), set it as the container **entrypoint** instead, because that image's own entrypoint is `vllm serve`. Nothing is installed, so the first start takes minutes, not tens of minutes.

   ```bash
   bash -c "(curl -fsSL https://raw.githubusercontent.com/Envxsion/nvx_ancile/main/infra/node/bootstrap.sh || python3 -c …) | bash"
   ```
   Then set these env vars on the pod:
   - `ANCILE_MODEL` (e.g. `Qwen/Qwen3-32B-AWQ`)
   - `ANCILE_NODE_API_KEY`: **the same value as `CONTROLLER_NODE_TOKEN` in your `.env`**. The Controller sends that value to the node with every request, and vLLM refuses anything else, so a different value means every chat routed to the node fails with 401.
   - `CONTROLLER_NODE_TOKEN`: that same value again, so the node's heartbeats are accepted
   - `CONTROLLER_URL`, if your Controller is reachable from the internet; otherwise the Controller polls instead
   Set `CONTROLLER_NODE_TOKEN` in `.env` first if it is empty: any long random string, for example from `openssl rand -hex 32`. Restart the Controller after changing it.

   Pods you create from the app (GPU fleet, Pro) need none of this: the Controller gives them its own value.
4. In Ancile, open Settings → Models → **Add node**. Pick the pod and the models it serves, and set the hourly and storage rates if RunPod doesn't report them.
5. Add a model with `via: controller` (Settings → Models does this for you), and put it in a routing chain.

The bootstrap:
- uses the image's vLLM, or installs a pinned one, and starts it with an OpenAI-compatible API on the pod
- verifies `/v1/models` before reporting ready
- runs a watchdog that stops the pod after a period of idleness, even if Ancile is offline

Ancile uses RunPod's REST **v2** API (`POST /v2/pods/{id}/action`). The v1 API is retired on 15 November 2026.

## Testing against RunPod

`pnpm test:runpod` checks the real API with the key from `.env` (it never prints it):

| Command | What it does | Cost |
|---|---|---|
| `pnpm test:runpod` | The key is accepted, and the pod list reads as v2 | Free |
| `pnpm test:runpod --create` | Creates a pod with vLLM serving a small model, waits for an answer through the RunPod proxy, stops it, starts it again, gets a second answer, then terminates it | A few US cents |
| `pnpm test:runpod --create --bootstrap` | The same, but the pod runs this checkout's `infra/node/` scripts in the vLLM image (the setup above; `--scripts-url URL` fetches them instead), shows the node's own log if vLLM never answers, and then waits for the watchdog to stop the idle pod by itself with no Controller in reach | A few US cents |

Options: `--gpu "NVIDIA RTX A4000"`, `--secure` (community cloud by default), `--region EU-RO-1`, `--model Qwen/Qwen2.5-0.5B-Instruct`, `--max-usd-hour 0.40`, `--image REF` (with `--bootstrap`; a CUDA image without vLLM tests the install path), `--max-minutes 30` (50 with `--bootstrap`, which also gives the pod a 20 GB volume so the restart reuses vLLM and the weights). The pod it creates is terminated whatever happens: on success, on a failure, on Ctrl+C, and at the time cap. A pod over the price cap is terminated as soon as its price is known. With `--keep` it is stopped instead, so you can add it in Settings → Models; terminate it in RunPod yourself when you are done.

## Starting and stopping, with a confirmation chain

Every action shows its progress as a four-link chain in the UI, not just in the logs:

```
Requested ──── Acknowledged ──── In progress ──── Confirmed
 03:12:04       03:12:05          03:12:06         03:13:31
                RunPod accepted    Pulling image,   vLLM answered /v1/models
                the start          loading weights
```

Each link lights as it happens, with the provider's own words underneath.
- **Confirmed** means verified: a start is confirmed only when the model server answers, and a stop only when RunPod reports the pod exited.
- **On failure**, the failing link turns red and shows the exact provider message and a suggested fix:

  > **Failed at Acknowledged.** RunPod: "There are no longer any instances available with the requested specifications."
  > Try another region with your network volume's datacentre, or a different GPU type. Your volume and weights are untouched.

- **Terminate** is always critical and asks every time, because it destroys the pod's container disk. The network volume survives.

## Costs

Settings → Models shows, per node and in total:

| Figure | How it's worked out |
|---|---|
| Hourly rate | From RunPod's `cost` field, or the rate you set |
| Hours this month | Sum of running intervals in `usage_intervals` |
| Compute cost to date | Hours × rate, per interval, so price changes are respected |
| Storage cost | Volume size × the monthly storage rate, prorated |
| Projected month | Cost to date + (average daily running hours × days left × rate) + full-month storage |

A stopped pod still costs storage. Ancile shows that separately so it isn't a surprise.

## Rules

| Rule | Example | What happens |
|---|---|---|
| Idle timeout | Stop after 20 minutes with no requests | The Controller stops the node and you're notified. The in-pod watchdog is the backup. |
| Schedule | Stop every node at 19:00, Mon to Fri | Cron in the rule's time zone, narrowed to the chosen weekdays |
| Cost cap | $150 a month: stop nodes / block routing / notify only | At the cap, routing returns `402 cost_cap`, and Ancile falls back to cloud models |

Rules run in the Controller, so they still apply when the Cockpit is closed.

**Which nodes.** `node_ids` is `'*'` (every node) or a non-empty list of node ids. Idle timeouts and schedules act only on those nodes. A cost cap's spend always counts every node; its optional `node_ids` says which nodes `stop_nodes` stops (absent means all).

**Which days.** A schedule's optional `weekdays` (`'mon'` to `'sun'`, at least one) limits it to those days, read in the rule's `tz`, on top of the cron. Absent means every day the cron allows, so rules saved before the field existed behave as before. The Cockpit writes `M H * * *` plus `weekdays`; a schedule with any other cron (set over the API) is shown as its cron and edited over the API only.

**In the Cockpit.** Settings → Models → Where models run. New rules open a dialog with empty fields (minutes, amount or time, with a hint in the placeholder); **Add rule** stays off until the field reads. Each rule has a switch and a ⋯ menu with **Edit rule** and **Remove rule**. Removing asks first, and the notice that follows has **Undo**, which saves the rule again under the same id. Editing is a `POST /rules` with the rule's id: rules are upserted. Rule config is stored as JSON (`controller.rules.config`), so new fields need no migration.

## Requests while a node sleeps

When a request needs a model that's only on a stopped node:
1. The Controller queues it, starts the node, and answers `503 node_waking` with an estimate.
2. Ancile shows "Waking your GPU node · about 90 s" and offers a cloud model instead.

Queued requests run in order once the node is healthy. Any that pass their deadline (`CONTROLLER_QUEUE_DEADLINE_S`) fall back. See [self-healing](self-healing.md#when-your-gpu-node-is-asleep).

## Creating a node

A provider that can create machines implements the optional `create(spec)`, and the Controller then accepts `POST /control/v1/nodes/create` with `{name, spec, idempotency_key, served_models?}`. `spec` names the GPU type and count, an image or a template, the region, secure or community cloud, disk and volume sizes, ports and environment (`CreateNodeSpec` in `packages/contracts/src/controller.ts`). The new node goes through the same four-link chain as a start (requested, acknowledged when the provider has created it, in progress, confirmed once it runs), and the same idempotency key never creates a second machine. RunPod creates pods with `POST /v2/pods`; the local-network provider cannot create and answers 501 (`provider.cannot_create`). Creating pods from the app, with the price shown first, is part of GPU fleet in NVX Ancile Pro; the free edition manages one node you add by its id.

## Using a different provider

Implement `ComputeProvider` in `services/controller/src/providers/` (`getNode`, `action`, `ping`, optionally `create`, and errors as `ProviderError` → `{code, provider_message, suggestion}`). The operation state machine, queue, rules and the UI work unchanged. The conformance suite in `services/controller/test/contract` checks the result.

If a node won't start, see [the runbook](runbooks/node-wont-start.md).
