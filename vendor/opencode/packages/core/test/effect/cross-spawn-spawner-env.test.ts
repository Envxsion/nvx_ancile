/**
 * ------------------------------------------------------------------
 *  Title    |  What a command started by the engine can see of the engine's environment
 *  Ref      |  vendor/opencode/PATCHES.md (patch 6)
 *  ID       |  engine
 *  Purpose  |  The engine holds its own server password and the gateway token. A command an agent runs must
 *           |  see neither, however the spawner is asked to build its environment: extended, copied from the
 *           |  engine's own, or not mentioned at all. Made-up values only.
 * ------------------------------------------------------------------
 */
import { describe, expect } from "bun:test"
import { Effect, Stream } from "effect"
import type * as PlatformError from "effect/PlatformError"
import { ChildProcess } from "effect/unstable/process"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { testEffect } from "../lib/effect"

const fx = testEffect(LayerNode.compile(CrossSpawnSpawner.node))

// Built from two pieces so no whole secret-shaped string sits in the file.
const PASSWORD = ["engine", "password", "0001"].join("-")
const GATEWAY = ["gateway", "credential", "0001"].join("-")
const SERVICE = ["service", "credential", "0001"].join("-")

/** What the launcher puts in the engine's environment. */
const ENGINE_ENV: Record<string, string> = {
  OPENCODE_SERVER_PASSWORD: PASSWORD,
  OPENCODE_SERVER_USERNAME: "opencode",
  OPENCODE_CONFIG_CONTENT: '{"provider":{}}',
  ANCILE_GATEWAY_TOKEN: GATEWAY,
  ANCILE_SERVICE_TOKEN: SERVICE,
  AGENT_GATEWAY_TOKEN: GATEWAY,
}

// Prints which of the engine's secrets this process can see, and whether a program path survived.
const PROBE = [
  "const secrets = [",
  JSON.stringify(PASSWORD),
  ",",
  JSON.stringify(GATEWAY),
  ",",
  JSON.stringify(SERVICE),
  "];",
  "const seen = Object.entries(process.env)",
  ".filter(([k, v]) => /^(OPENCODE_SERVER_|OPENCODE_CONFIG_CONTENT|ANCILE_|AGENT_GATEWAY)/i.test(k) || secrets.includes(v))",
  ".map(([k]) => k);",
  "const path = Object.keys(process.env).some((k) => k.toLowerCase() === 'path');",
  "process.stdout.write(JSON.stringify({ seen, path }))",
].join("")

const text = (stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>) =>
  Stream.runCollect(stream).pipe(
    Effect.map((chunks) => Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8").trim()),
  )

const probe = (opts?: ChildProcess.CommandOptions) =>
  Effect.gen(function* () {
    const handle = yield* ChildProcess.make(process.execPath, ["-e", PROBE], opts)
    return JSON.parse(yield* text(handle.stdout)) as { seen: string[]; path: boolean }
  })

const inEngineEnv = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const before = Object.fromEntries(Object.keys(ENGINE_ENV).map((k) => [k, process.env[k]]))
      Object.assign(process.env, ENGINE_ENV)
      return before
    }),
    () => self,
    (before) =>
      Effect.sync(() => {
        for (const [k, v] of Object.entries(before)) {
          if (v === undefined) delete process.env[k]
          else process.env[k] = v
        }
      }),
  )

describe("a command the engine starts", () => {
  fx.effect(
    "does not see the engine's secrets when the spawner extends the environment",
    inEngineEnv(
      Effect.gen(function* () {
        const seen = yield* probe({ extendEnv: true })
        expect(seen.seen).toEqual([])
        expect(seen.path).toBe(true)
      }),
    ),
  )

  fx.effect(
    "does not see them when the caller copies the engine's whole environment (the shell tool)",
    inEngineEnv(
      Effect.gen(function* () {
        const seen = yield* probe({ env: { ...process.env } })
        expect(seen.seen).toEqual([])
        expect(seen.path).toBe(true)
      }),
    ),
  )

  fx.effect(
    "does not see them when no environment is given at all",
    inEngineEnv(
      Effect.gen(function* () {
        const seen = yield* probe()
        expect(seen.seen).toEqual([])
        expect(seen.path).toBe(true)
      }),
    ),
  )

  fx.effect(
    "does not see a secret handed on under another name",
    inEngineEnv(
      Effect.gen(function* () {
        const seen = yield* probe({ extendEnv: true, env: { MY_RENAMED_COPY: PASSWORD } })
        expect(seen.seen).toEqual([])
      }),
    ),
  )

  fx.effect(
    "still gets what the caller asks for on purpose",
    inEngineEnv(
      Effect.gen(function* () {
        const handle = yield* ChildProcess.make(
          process.execPath,
          ["-e", "process.stdout.write(process.env.ASKED_FOR_ON_PURPOSE ?? '')"],
          { extendEnv: true, env: { ASKED_FOR_ON_PURPOSE: "yes" } },
        )
        expect(yield* text(handle.stdout)).toBe("yes")
      }),
    ),
  )
})
