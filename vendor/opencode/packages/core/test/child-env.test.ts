/**
 * ------------------------------------------------------------------
 *  Title    |  The environment a command the engine starts gets
 *  Ref      |  vendor/opencode/PATCHES.md (patch 6)
 *  ID       |  engine
 *  Purpose  |  The allow-list keeps what a shell, a build or a sign-in needs. The engine's own names, and any
 *           |  value equal to one of its secrets, never pass, whatever the caller adds. Made-up values only.
 * ------------------------------------------------------------------
 */
import { describe, expect, test } from "bun:test"
import { childEnv, inheritedEnv, passesToChild, scrub } from "@opencode-ai/core/child-env"

// Built from two pieces so no whole secret-shaped string sits in the file.
const PASSWORD = ["engine", "password", "0001"].join("-")
const GATEWAY = ["gateway", "credential", "0001"].join("-")

/** What the engine's own environment holds on a Windows machine: the launcher's names and the person's. */
const ENGINE: Record<string, string> = {
  PATH: "C:\\tools;C:\\Windows",
  Path: "C:\\tools;C:\\Windows",
  PATHEXT: ".EXE;.CMD",
  SystemRoot: "C:\\Windows",
  USERPROFILE: "C:\\Users\\t",
  HOME: "C:\\Users\\t",
  APPDATA: "C:\\Users\\t\\AppData\\Roaming",
  TEMP: "C:\\Users\\t\\AppData\\Local\\Temp",
  LANG: "en_AU.UTF-8",
  LC_ALL: "C",
  HTTPS_PROXY: "http://proxy.example.test:3128",
  NODE_EXTRA_CA_CERTS: "C:\\certs\\corp.pem",
  GIT_SSH_COMMAND: "ssh -o BatchMode=yes",
  JAVA_HOME: "C:\\jdk",
  XDG_DATA_HOME: "C:\\data\\agent\\data",
  AGENT: "1",
  OPENCODE: "1",
  // What the launcher gives the engine on purpose.
  OPENCODE_SERVER_PASSWORD: PASSWORD,
  OPENCODE_SERVER_USERNAME: "opencode",
  OPENCODE_CONFIG_CONTENT: '{"provider":{"ancile":{}}}',
  OPENCODE_DISABLE_AUTOUPDATE: "1",
  OPENCODE_PID: "4242",
  ANCILE_GATEWAY_TOKEN: GATEWAY,
  // Names that must never pass from the engine's own environment.
  ANCILE_SERVICE_TOKEN: "service-credential-0001",
  AGENT_GATEWAY_TOKEN: GATEWAY,
  DATABASE_URL: "postgres://x",
  POSTGRES_PASSWORD: "database-password-0001",
  OPENAI_API_KEY: "provider-credential-0001",
  GITHUB_TOKEN: "forge-credential-0001",
  MY_SERVICE_KEY: "some-credential-0001",
  MY_APP_SECRET: "some-secret-0001",
  GIT_ASKPASS_PASSWORD: "git-credential-0001",
  // Something unknown: neither on the list nor a secret by name.
  MY_APP_SETTING: "blue",
}

const LAUNCHER_NAMES = [
  "OPENCODE_SERVER_PASSWORD",
  "OPENCODE_SERVER_USERNAME",
  "OPENCODE_CONFIG_CONTENT",
  "OPENCODE_DISABLE_AUTOUPDATE",
  "OPENCODE_PID",
  "ANCILE_GATEWAY_TOKEN",
  "ANCILE_SERVICE_TOKEN",
  "AGENT_GATEWAY_TOKEN",
  "DATABASE_URL",
  "POSTGRES_PASSWORD",
  "OPENAI_API_KEY",
  "GITHUB_TOKEN",
  "MY_SERVICE_KEY",
  "MY_APP_SECRET",
  "GIT_ASKPASS_PASSWORD",
]

describe("inheritedEnv", () => {
  test("keeps path, home, temp, locale, proxy, certificate and toolchain names", () => {
    const out = inheritedEnv(ENGINE)
    for (const k of [
      "PATH",
      "Path",
      "PATHEXT",
      "SystemRoot",
      "USERPROFILE",
      "HOME",
      "APPDATA",
      "TEMP",
      "LANG",
      "LC_ALL",
      "HTTPS_PROXY",
      "NODE_EXTRA_CA_CERTS",
      "GIT_SSH_COMMAND",
      "JAVA_HOME",
      "XDG_DATA_HOME",
      "AGENT",
      "OPENCODE",
    ])
      expect(out[k], k).toBe(ENGINE[k])
  })

  test("drops the engine's own names, the service tokens and every credential-shaped name", () => {
    const out = inheritedEnv(ENGINE)
    for (const k of LAUNCHER_NAMES) expect(out[k], k).toBeUndefined()
    expect(Object.values(out)).not.toContain(PASSWORD)
    expect(Object.values(out)).not.toContain(GATEWAY)
  })

  test("drops a name it does not know", () => {
    expect(inheritedEnv(ENGINE).MY_APP_SETTING).toBeUndefined()
  })

  test("is shaped like Core's: the name decides, not the case", () => {
    expect(passesToChild("path")).toBe(true)
    expect(passesToChild("LC_MESSAGES")).toBe(true)
    expect(passesToChild("GIT_DIR")).toBe(true)
    expect(passesToChild("GIT_TOKEN")).toBe(false)
    expect(passesToChild("lc_token")).toBe(false)
    expect(passesToChild("OPENCODE_SERVER_PASSWORD")).toBe(false)
    expect(passesToChild("opencode_server_username")).toBe(false)
    expect(passesToChild("ANCILE_ANYTHING")).toBe(false)
  })
})

describe("childEnv", () => {
  test("adds what the caller asks for on purpose, and keeps the inherited names", () => {
    const out = childEnv({ GOBIN: "C:\\bin", MY_APP_SETTING: "red" }, ENGINE)
    expect(out.GOBIN).toBe("C:\\bin")
    expect(out.MY_APP_SETTING).toBe("red")
    expect(out.PATH).toBe(ENGINE.PATH)
  })

  test("passes a credential a person set for one server (an MCP server's own token)", () => {
    const out = childEnv({ GITHUB_TOKEN: "per-server-credential-0001" }, ENGINE)
    expect(out.GITHUB_TOKEN).toBe("per-server-credential-0001")
  })

  test("never passes the engine's own names, even when a caller names them", () => {
    const out = childEnv(
      {
        OPENCODE_SERVER_PASSWORD: PASSWORD,
        OPENCODE_SERVER_USERNAME: "opencode",
        OPENCODE_CONFIG_CONTENT: "{}",
        ANCILE_GATEWAY_TOKEN: GATEWAY,
        AGENT_ENGINE_TOKEN: PASSWORD,
        DATABASE_URL: "postgres://x",
      },
      ENGINE,
    )
    for (const k of Object.keys(out)) expect(LAUNCHER_NAMES.includes(k), k).toBe(false)
  })

  test("never passes a secret under another name", () => {
    const out = childEnv({ RENAMED_PASSWORD_COPY: PASSWORD, RENAMED_GATEWAY_COPY: GATEWAY }, ENGINE)
    expect(out.RENAMED_PASSWORD_COPY).toBeUndefined()
    expect(out.RENAMED_GATEWAY_COPY).toBeUndefined()
  })

  test("drops undefined values", () => {
    expect("X" in childEnv({ X: undefined }, ENGINE)).toBe(false)
  })
})

describe("scrub", () => {
  test("keeps a finished environment but takes out the engine's names and secrets", () => {
    const out = scrub({ ...ENGINE, COPY: PASSWORD, MY_APP_SETTING: "blue" }, ENGINE)
    expect(out.PATH).toBe(ENGINE.PATH)
    expect(out.MY_APP_SETTING).toBe("blue")
    expect(out.COPY).toBeUndefined()
    expect(out.OPENCODE_SERVER_PASSWORD).toBeUndefined()
    expect(out.ANCILE_GATEWAY_TOKEN).toBeUndefined()
    expect(out.OPENCODE_CONFIG_CONTENT).toBeUndefined()
    // A credential-shaped name that is not the engine's own, and whose value is the person's, still passes.
    expect(scrub({ SOME_TOKEN: "abc" }, {}).SOME_TOKEN).toBe("abc")
  })
})
