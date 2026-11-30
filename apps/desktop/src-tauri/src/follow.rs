// ------------------------------------------------------------------
//  Title    |  Follow a checkout
//  Ref      |  ROADMAP BA1 (the built app) · docs/desktop.md (Follow a
//           |  checkout)
//  ID       |  desktop
// ------------------------------------------------------------------
//  Purpose  |  New work lands on the integration branch several times
//           |  a day, and the installed app only changes with a new
//           |  installer. With "Follow a checkout" on, the app runs
//           |  Core, Knowledge, the Controller and the lab, and serves
//           |  the Cockpit, from a local nvx_ancile checkout's build
//           |  output instead of the bundled sidecars.
//  How      |  The setting is a file in the data folder (follow.json,
//           |  written by Core when the Cockpit saves it). At start:
//           |  the folder must be a git checkout of nvx_ancile (its
//           |  root package.json is named "nvx-ancile", services/core
//           |  is there, and so is .git); its branch and short hash are
//           |  read; whatever is older than its sources is rebuilt
//           |  (the idea of scripts/lib/built.mjs, with the same
//           |  folders), each step shown on the start-up screen; then
//           |  CodePaths::checkout replaces the bundle. A step that
//           |  fails, or a folder that is not a checkout, keeps the
//           |  bundled code and says what failed (follow-status.json,
//           |  which Core reads for the Cockpit). Only code comes from
//           |  the checkout: the data folder, the embedded Postgres,
//           |  the ports and the keychain secrets are the app's own.
//           |  Schema: when the last start ran the checkout and this
//           |  one runs the bundle, the database's Core migrations are
//           |  compared with the bundle's. A name the bundle has never
//           |  heard of means the checkout migrated past it: nothing
//           |  starts, and a question offers "Keep following" or
//           |  "Update the app". Core's own preflight is the second
//           |  guard behind this one.
//  Note     |  The checkout is the person's own code. It runs with the
//           |  same job object and restart limits as the bundled
//           |  sidecars; its build steps get a plain environment with
//           |  none of the services' secrets. Updates from nvx.sh are
//           |  paused while following (updates.rs asks `following`).
//           |  TODO(phase-5): watch the checkout's HEAD and offer the
//           |  restart by itself; for now a restart is the person's.
// ------------------------------------------------------------------

use crate::closing::{self, Activity, Prompt};
use crate::layout::CodePaths;
use crate::supervisor::{quiet, State, Supervisor};
use serde::{Deserialize, Serialize};
use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

/// The setting: written by Core (services/core/src/system/follow.ts), read here.
pub const CONFIG_FILE: &str = "follow.json";
/// What happened at the last start: written here, read by Core for the Cockpit.
pub const STATUS_FILE: &str = "follow-status.json";
/// The marker: the root package.json of a checkout is named this, and only this project's is.
/// Kept the same as FOLLOW_ROOT_NAME in packages/contracts/src/follow.ts (a test in Core compares them).
pub const ROOT_NAME: &str = "nvx-ancile";
/// Core's own package, which must sit at services/core.
const CORE_NAME: &str = "@nvx/ancile-core";
/// What the tray says in place of an update line while the app follows a checkout.
#[cfg_attr(not(feature = "updater"), allow(dead_code))]
pub const PAUSED_LINE: &str = "Updates are paused while following a checkout";
/// Where "Update the app" goes.
pub const RELEASES_URL: &str = "https://github.com/Envxsion/nvx_ancile/releases";

/// What a build step may see of this machine, beyond the supervisor's SYSTEM_ENV: where the package
/// managers keep their programs and caches, and the proxy a download may need. Never a service secret.
pub const BUILD_ENV: &[&str] = &[
    "PNPM_HOME",
    "COREPACK_HOME",
    "UV_CACHE_DIR",
    "UV_PYTHON_INSTALL_DIR",
    "BUN_INSTALL",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "ProgramW6432",
    "ProgramData",
    "CommonProgramFiles",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
];

// ---- the setting ------------------------------------------------------------

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Config {
    #[serde(default)]
    pub enabled: bool,
    /// Kept when the setting is turned off, so turning it on again needs no typing.
    #[serde(default)]
    pub path: String,
}

/// A damaged or missing file is "off": never a reason not to start.
pub fn parse_config(text: &str) -> Config {
    serde_json::from_str(text).unwrap_or_default()
}

pub fn read_config(data: &Path) -> Config {
    std::fs::read_to_string(data.join(CONFIG_FILE))
        .map(|t| parse_config(&t))
        .unwrap_or_default()
}

/// Write the setting as Core writes it (a temporary file, then a rename).
pub fn write_config(data: &Path, config: &Config) -> std::io::Result<()> {
    let text = serde_json::to_string(config).map_err(std::io::Error::other)?;
    write_atomic(&data.join(CONFIG_FILE), &text)
}

fn write_atomic(path: &Path, text: &str) -> std::io::Result<()> {
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text)?;
    std::fs::rename(&tmp, path)
}

// ---- is this folder a checkout of nvx_ancile? --------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Empty,
    NotAbsolute,
    Missing,
    NotAFolder,
    NotNvxAncile,
    NotGit,
}

impl Refusal {
    /// What happened, in one plain line.
    pub fn title(self) -> &'static str {
        match self {
            Refusal::Empty => "No folder was chosen",
            Refusal::NotAbsolute => "That is not a full path",
            Refusal::Missing => "That folder does not exist",
            Refusal::NotAFolder => "That path is a file, not a folder",
            Refusal::NotNvxAncile => "That folder is not an nvx_ancile checkout",
            Refusal::NotGit => "That folder is not a git checkout",
        }
    }

    /// What to do about it.
    pub fn hint(self) -> &'static str {
        match self {
            Refusal::Empty => "Enter the full path of your nvx_ancile checkout.",
            Refusal::NotAbsolute => {
                "Enter the full path, from the drive or the root of the file system. A path with .. in it is refused."
            }
            Refusal::Missing => "Check the path, or choose the folder you cloned nvx_ancile into.",
            Refusal::NotAFolder => "Enter the folder that holds package.json, apps and services.",
            Refusal::NotNvxAncile => {
                "Choose the top folder of the checkout: its package.json is named nvx-ancile and services/core is inside it."
            }
            Refusal::NotGit => {
                "Following needs the git history to say which branch and commit it is on. Clone nvx_ancile with git and choose that folder."
            }
        }
    }
}

fn package_name(file: &Path) -> Option<String> {
    let text = std::fs::read_to_string(file).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    v.get("name")?.as_str().map(str::to_string)
}

/// Accept only a git checkout of nvx_ancile: a full path with no `..`, a folder, whose root
/// package.json is named "nvx-ancile" (the marker no other project has), with services/core beside it
/// and a .git (a folder, or the file a git worktree has). Nothing is read beyond those files.
pub fn check_checkout(path: &str) -> Result<PathBuf, Refusal> {
    let path = path.trim();
    if path.is_empty() {
        return Err(Refusal::Empty);
    }
    let root = PathBuf::from(path);
    if !root.is_absolute() || root.components().any(|c| c == Component::ParentDir) {
        return Err(Refusal::NotAbsolute);
    }
    let meta = std::fs::metadata(&root).map_err(|_| Refusal::Missing)?;
    if !meta.is_dir() {
        return Err(Refusal::NotAFolder);
    }
    if package_name(&root.join("package.json")).as_deref() != Some(ROOT_NAME)
        || package_name(&root.join("services/core/package.json")).as_deref() != Some(CORE_NAME)
    {
        return Err(Refusal::NotNvxAncile);
    }
    if !root.join(".git").exists() {
        return Err(Refusal::NotGit);
    }
    Ok(root)
}

// ---- never the dev stack's -------------------------------------------------------

/// The dev stack's Postgres (`pnpm start`) listens here.
pub const DEV_PG_PORT: u16 = 5433;

fn lower(p: &Path) -> String {
    p.components()
        .map(|c| c.as_os_str().to_string_lossy().to_ascii_lowercase())
        .collect::<Vec<_>>()
        .join("/")
}

/// Would the app share the dev stack's database or data? That is its Postgres port, or a data folder inside
/// the checkout's `data/` or `.ancile/` (where `pnpm start` keeps its database, secrets and memory). Only code
/// comes from a checkout; if these were ever the same, nothing here may start.
pub fn shares_dev_stack(data: &Path, root: &Path, pg_port: u16) -> bool {
    if pg_port == DEV_PG_PORT {
        return true;
    }
    let data = lower(data);
    ["data", ".ancile"].iter().any(|dev| {
        let dev = lower(&root.join(dev));
        data == dev || data.starts_with(&format!("{dev}/"))
    })
}

// ---- which commit ---------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Head {
    pub branch: String,
    pub hash: String,
}

/// Read git's two answers (`symbolic-ref --short -q HEAD` and `rev-parse --short=8 HEAD`). The hash must
/// be hex; a branch is cut to one short plain line, and a detached HEAD says so.
pub fn head_from(branch_out: &str, hash_out: &str) -> Option<Head> {
    let hash = hash_out.trim();
    if hash.len() < 7 || hash.len() > 40 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let branch: String = branch_out
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(80)
        .collect();
    Some(Head {
        branch: if branch.is_empty() {
            "a detached HEAD".to_string()
        } else {
            branch
        },
        hash: hash.to_ascii_lowercase(),
    })
}

fn git(root: &Path, args: &[&str]) -> Result<String, String> {
    let out = quiet(std::process::Command::new("git"))
        .arg("-C")
        .arg(root)
        .arg("--no-optional-locks")
        .args(args)
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|e| format!("git could not run: {e}"))?;
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

pub fn read_head(root: &Path) -> Result<Head, String> {
    let hash = git(root, &["rev-parse", "--short=8", "HEAD"])?;
    let branch = git(root, &["symbolic-ref", "--short", "-q", "HEAD"])?;
    head_from(&branch, &hash).ok_or_else(|| "git did not say which commit this is".to_string())
}

/// The line the status bar shows, so nobody mistakes a followed build for a release.
pub fn version_line(head: &Head) -> String {
    format!("following {} at {}", head.branch, head.hash)
}

// ---- what is older than its sources -----------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tool {
    Pnpm,
    Uv,
}

impl Tool {
    pub fn name(self) -> &'static str {
        match self {
            Tool::Pnpm => "pnpm",
            Tool::Uv => "uv",
        }
    }
}

/// One thing that is built from sources, and the file that says when it was.
#[derive(Debug)]
pub struct Target {
    /// Also the row on the start-up screen and the log file's name.
    pub id: &'static str,
    /// "the Cockpit": completes "Building …" and "… did not build".
    pub label: &'static str,
    /// Files and folders it is built from, relative to the checkout.
    pub sources: &'static [&'static str],
    /// The file whose time says when it was built, relative to the checkout.
    pub output: &'static str,
    /// The step makes no such file itself, so one is written when it succeeds.
    pub stamp: bool,
    pub tool: Tool,
    pub args: &'static [&'static str],
    /// Where the step runs, relative to the checkout.
    pub dir: &'static str,
    pub minutes: u64,
}

/// In order: dependencies first, then each build. The sources are the ones `scripts/lib/built.mjs` names
/// for the Cockpit, and for each service its own folder and the workspace packages it bundles.
pub const TARGETS: &[Target] = &[
    Target {
        id: "build-deps",
        label: "the dependencies",
        sources: &["pnpm-lock.yaml", "pnpm-workspace.yaml"],
        output: "node_modules/.ancile-follow-installed",
        stamp: true,
        tool: Tool::Pnpm,
        args: &["install", "--frozen-lockfile"],
        dir: ".",
        minutes: 20,
    },
    Target {
        id: "build-cockpit",
        label: "the Cockpit",
        sources: &[
            "apps/cockpit/src",
            "apps/cockpit/index.html",
            "apps/cockpit/vite.config.ts",
            "apps/cockpit/public",
            "packages/contracts/src",
            "packages/aperture/src",
        ],
        output: "apps/cockpit/dist/index.html",
        stamp: false,
        tool: Tool::Pnpm,
        args: &["--filter", "@nvx/ancile-cockpit", "exec", "vite", "build"],
        dir: ".",
        minutes: 15,
    },
    Target {
        id: "build-core",
        label: "Core",
        sources: &[
            "services/core/src",
            "services/core/package.json",
            "services/core/tsup.config.ts",
            "packages/contracts/src",
            "packages/resilience/src",
            "packages/plugin-sdk/src",
        ],
        output: "services/core/dist/main.js",
        stamp: false,
        tool: Tool::Pnpm,
        args: &["--filter", "@nvx/ancile-core", "run", "build"],
        dir: ".",
        minutes: 15,
    },
    Target {
        id: "build-controller",
        label: "the Controller",
        sources: &[
            "services/controller/src",
            "services/controller/package.json",
            "services/controller/tsup.config.ts",
            "packages/contracts/src",
        ],
        output: "services/controller/dist/main.js",
        stamp: false,
        tool: Tool::Pnpm,
        args: &["--filter", "@nvx/ancile-controller", "run", "build"],
        dir: ".",
        minutes: 15,
    },
    Target {
        id: "build-bridge",
        label: "the Claude bridge",
        sources: &[
            "services/claude-bridge/src",
            "services/claude-bridge/package.json",
            "services/claude-bridge/tsup.config.ts",
        ],
        output: "services/claude-bridge/dist/main.js",
        stamp: false,
        tool: Tool::Pnpm,
        args: &["--filter", "@nvx/claude-bridge", "run", "build"],
        dir: ".",
        minutes: 15,
    },
    Target {
        id: "build-knowledge",
        label: "Knowledge's environment",
        sources: &[
            "services/knowledge/uv.lock",
            "services/knowledge/pyproject.toml",
        ],
        output: "services/knowledge/.venv/.ancile-follow-synced",
        stamp: true,
        tool: Tool::Uv,
        // Frozen: the lock file is read as it is. Inexact: nothing the dev stack installed is removed.
        args: &[
            "sync",
            "--frozen",
            "--inexact",
            "--extra",
            "embed",
            "--extra",
            "extract",
        ],
        dir: "services/knowledge",
        minutes: 20,
    },
];

/// Folders a source walk never enters (the same list as scripts/lib/built.mjs, plus what is not source).
const SKIP: &[&str] = &[
    "node_modules",
    "dist",
    "dist-gallery",
    "dist-contracts",
    ".turbo",
    "test",
    ".venv",
    "__pycache__",
    ".git",
];

/// The newest modification time of a file, or of any file under a folder (None: nothing there).
pub fn newest_mtime(path: &Path) -> Option<SystemTime> {
    let meta = std::fs::metadata(path).ok()?;
    if meta.is_file() {
        return meta.modified().ok();
    }
    let mut newest: Option<SystemTime> = None;
    let mut stack = vec![path.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for e in entries.flatten() {
            if e.file_name()
                .to_str()
                .map(|n| SKIP.contains(&n))
                .unwrap_or(false)
            {
                continue;
            }
            let Ok(kind) = e.file_type() else { continue };
            if kind.is_dir() {
                stack.push(e.path());
            } else if let Ok(t) = e.metadata().and_then(|m| m.modified()) {
                newest = Some(newest.map_or(t, |n| n.max(t)));
            }
        }
    }
    newest
}

/// Is it to be built again: never built, or a source is newer than the build? A target with no sources on
/// disk (a folder an older checkout did not have) has nothing to be older than.
pub fn is_stale(output: Option<SystemTime>, newest_source: Option<SystemTime>) -> bool {
    match (output, newest_source) {
        (None, _) => true,
        (Some(_), None) => false,
        (Some(built), Some(source)) => source > built,
    }
}

/// The targets to build, given how to look up each one's build time and newest source time.
pub fn stale_from(
    targets: &'static [Target],
    output_at: impl Fn(&Target) -> Option<SystemTime>,
    source_at: impl Fn(&Target) -> Option<SystemTime>,
) -> Vec<&'static Target> {
    targets
        .iter()
        .filter(|t| is_stale(output_at(t), source_at(t)))
        .collect()
}

pub fn stale_targets(root: &Path) -> Vec<&'static Target> {
    stale_from(
        TARGETS,
        |t| newest_mtime(&root.join(t.output)),
        |t| {
            t.sources
                .iter()
                .filter_map(|s| newest_mtime(&root.join(s)))
                .max()
        },
    )
}

/// Say a step was done: the stamp it leaves is written, and a build's own output is touched so a build that
/// changed nothing is not asked for again.
pub fn mark_built(root: &Path, t: &Target) {
    let file = root.join(t.output);
    if t.stamp {
        if let Some(dir) = file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = std::fs::write(&file, format!("{now}\n"));
    } else if let Ok(f) = std::fs::OpenOptions::new().write(true).open(&file) {
        let _ = f.set_modified(SystemTime::now());
    }
}

/// The full path of a program on PATH (`pnpm` is `pnpm.cmd` on Windows).
pub fn on_path(name: &str, path_var: Option<&OsStr>) -> Option<PathBuf> {
    let var = path_var?;
    let names: Vec<String> = if cfg!(windows) {
        ["exe", "cmd", "bat"]
            .iter()
            .map(|e| format!("{name}.{e}"))
            .collect()
    } else {
        vec![name.to_string()]
    };
    std::env::split_paths(var).find_map(|dir| {
        names
            .iter()
            .map(|n| dir.join(n))
            .find(|candidate| candidate.is_file())
    })
}

pub fn tool_path(tool: Tool) -> Option<PathBuf> {
    on_path(tool.name(), std::env::var_os("PATH").as_deref())
}

/// The lab from the checkout's own source, as `pnpm start` runs it, when Bun and the lab's packages are
/// there. Otherwise the lab stays the installed one (it is built rarely and needs a pinned Bun).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LabRun {
    pub program: PathBuf,
    pub dir: PathBuf,
}

pub fn lab_run(root: &Path, bun: Option<PathBuf>) -> Option<LabRun> {
    let dir = root.join("vendor/opencode/packages/opencode");
    let usable =
        dir.join("src/index.ts").is_file() && root.join("vendor/opencode/node_modules").is_dir();
    match (usable, bun) {
        (true, Some(program)) => Some(LabRun { program, dir }),
        _ => None,
    }
}

// ---- what happened, for Core and the Cockpit -----------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    /// The installed code runs. Follow is off.
    Off,
    /// The checkout's code runs.
    Following,
    /// Follow is on but the checkout could not be used, so the installed code runs.
    Fallback,
    /// The data was updated past what the installed code knows, so nothing started.
    Refused,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StepRecord {
    pub name: String,
    /// "fresh" (nothing to do), "built" or "failed".
    pub state: String,
    pub seconds: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Problem {
    pub title: String,
    pub hint: String,
    /// The end of the build's output, a few lines.
    pub tail: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Status {
    pub mode: Mode,
    pub path: Option<String>,
    pub branch: Option<String>,
    pub hash: Option<String>,
    pub steps: Vec<StepRecord>,
    pub problem: Option<Problem>,
    /// Unix seconds.
    pub at: u64,
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

impl Status {
    pub fn off() -> Self {
        Self {
            mode: Mode::Off,
            path: None,
            branch: None,
            hash: None,
            steps: Vec::new(),
            problem: None,
            at: now_secs(),
        }
    }

    pub fn following(path: &Path, head: &Head, steps: Vec<StepRecord>) -> Self {
        Self {
            mode: Mode::Following,
            path: Some(path.display().to_string()),
            branch: Some(head.branch.clone()),
            hash: Some(head.hash.clone()),
            steps,
            problem: None,
            at: now_secs(),
        }
    }

    pub fn fallback(
        path: &str,
        head: Option<&Head>,
        steps: Vec<StepRecord>,
        problem: Problem,
    ) -> Self {
        Self {
            mode: Mode::Fallback,
            path: Some(path.to_string()).filter(|p| !p.is_empty()),
            branch: head.map(|h| h.branch.clone()),
            hash: head.map(|h| h.hash.clone()),
            steps,
            problem: Some(problem),
            at: now_secs(),
        }
    }

    pub fn refused(path: &str, problem: Problem) -> Self {
        Self {
            mode: Mode::Refused,
            path: Some(path.to_string()).filter(|p| !p.is_empty()),
            branch: None,
            hash: None,
            steps: Vec::new(),
            problem: Some(problem),
            at: now_secs(),
        }
    }
}

pub fn write_status(data: &Path, status: &Status) {
    let result = serde_json::to_string(status)
        .map_err(std::io::Error::other)
        .and_then(|text| write_atomic(&data.join(STATUS_FILE), &text));
    if let Err(e) = result {
        log::warn!("follow: the status could not be written ({e})");
    }
}

pub fn read_status(data: &Path) -> Option<Status> {
    let text = std::fs::read_to_string(data.join(STATUS_FILE)).ok()?;
    serde_json::from_str(&text).ok()
}

/// Remove colour codes (and other escape sequences) a build tool wrote, so the tail is plain words.
pub fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for n in chars.by_ref() {
                    if n.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(c);
    }
    out
}

/// The last `max` non-empty lines of some output, plain, each cut to a readable length.
pub fn tail_lines(text: &str, max: usize) -> Vec<String> {
    let lines: Vec<String> = strip_ansi(text)
        .lines()
        .map(|l| l.trim_end().chars().take(300).collect::<String>())
        .filter(|l| !l.trim().is_empty())
        .collect();
    let from = lines.len().saturating_sub(max);
    lines[from..].to_vec()
}

/// What a log file gained since `from` bytes: the end of this step's output, not the earlier ones.
pub fn log_tail(path: &Path, from: u64, max: usize) -> Vec<String> {
    let Ok(bytes) = std::fs::read(path) else {
        return Vec::new();
    };
    let start = (from as usize).min(bytes.len());
    tail_lines(&String::from_utf8_lossy(&bytes[start..]), max)
}

// ---- the data against the bundled code ------------------------------------------

/// Migration names, as `core._migrations` holds them: one per line of `psql -tA` output.
pub fn parse_names(psql_out: &str) -> Vec<String> {
    psql_out
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(str::to_string)
        .collect()
}

/// The migrations a build carries (`NNNN_name.sql`, as Core reads them).
pub fn known_migrations(dir: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| {
            let b = n.as_bytes();
            n.ends_with(".sql")
                && n.len() > 5
                && b[..4].iter().all(u8::is_ascii_digit)
                && b[4] == b'_'
        })
        .collect();
    names.sort();
    names
}

/// What the database holds that the bundled build has never heard of.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ahead {
    /// The database's newest migration.
    pub applied_latest: String,
    /// The bundled build's newest.
    pub known_latest: String,
    /// How many applied migrations the bundled build does not have.
    pub unknown: usize,
}

/// Is the database ahead of the bundled build? It is when it holds a migration the build does not carry:
/// a newer build wrote it, and older code must never open that. (Comparing only the newest names would
/// miss a gap; the ledger is compared as Core's own preflight compares it.) An empty list on either side
/// means nothing can be said, which is not a refusal: Core's preflight is the next guard.
pub fn schema_ahead(applied: &[String], known: &[String]) -> Option<Ahead> {
    let known_latest = known.iter().max()?;
    let applied_latest = applied.iter().max()?;
    let unknown = applied.iter().filter(|a| !known.contains(a)).count();
    (unknown > 0).then(|| Ahead {
        applied_latest: applied_latest.clone(),
        known_latest: known_latest.clone(),
        unknown,
    })
}

fn plain_name(migration: &str) -> &str {
    migration.strip_suffix(".sql").unwrap_or(migration)
}

/// Why nothing started, in one plain line.
pub fn refusal_line(a: &Ahead) -> String {
    format!(
        "The checkout you were following changed your data (up to {}), and this installed version only knows up to {}.",
        plain_name(&a.applied_latest),
        plain_name(&a.known_latest)
    )
}

pub const REFUSAL_TITLE: &str = "NVX Ancile cannot open your data yet";
pub const REFUSAL_HINT: &str =
    "Keep following to carry on with the checkout, or update the app to a version that includes those changes. Your data has not been touched.";

// ---- the running state ------------------------------------------------------------

/// The checkout the services run from.
#[derive(Clone, Debug)]
pub struct Followed {
    pub root: PathBuf,
    pub head: Head,
    pub paths: CodePaths,
    pub lab: Option<LabRun>,
}

/// What `follow_prepare` decided, for the rest of the start.
pub struct Prepared {
    /// Written once the data has been checked (so a refusal replaces it).
    pub status: Status,
    /// The last start ran the checkout, so a start on the bundle must look at the schema first.
    pub guard: bool,
}

fn record(name: &str, state: &str, seconds: Option<u64>) -> StepRecord {
    StepRecord {
        name: name.to_string(),
        state: state.to_string(),
        seconds,
    }
}

fn problem(title: impl Into<String>, hint: impl Into<String>, tail: Vec<String>) -> Problem {
    Problem {
        title: title.into(),
        hint: hint.into(),
        tail,
    }
}

const SWITCH_BACK: &str = "NVX Ancile is running the installed version instead. To switch back for good, turn off Follow a checkout in Settings, This computer, Desktop.";

impl Supervisor {
    /// Decide where the code comes from, and build what is older than its sources. It never fails the
    /// start: a checkout that cannot be used leaves the bundled code in place, and the status says why.
    pub fn follow_prepare(self: &Arc<Self>) -> Prepared {
        let data = self.layout().data.clone();
        let config = read_config(&data);
        let previous = read_status(&data).map(|s| s.mode).unwrap_or(Mode::Off);
        // Anything but a plain "off" last time means the checkout's code may have migrated the database.
        let guard = previous != Mode::Off;
        if !config.enabled {
            return Prepared {
                status: Status::off(),
                guard,
            };
        }
        self.update(None, None, Some("Checking the checkout"), None);
        let root = match check_checkout(&config.path) {
            Ok(r) => r,
            Err(why) => {
                let p = problem(
                    why.title(),
                    format!("{} {SWITCH_BACK}", why.hint()),
                    Vec::new(),
                );
                return self.fall_back(&config.path, None, Vec::new(), p, guard);
            }
        };
        if shares_dev_stack(&data, &root, self.layout().ports.postgres) {
            let p = problem(
                "That would share the dev stack's data",
                format!(
                    "Following uses the checkout's code only, never its database or data. NVX Ancile's own database port or data folder is the dev stack's here, so nothing from the checkout was started. {SWITCH_BACK}"
                ),
                Vec::new(),
            );
            return self.fall_back(&config.path, None, Vec::new(), p, guard);
        }
        let head = match read_head(&root) {
            Ok(h) => h,
            Err(e) => {
                let p = problem(
                    "The checkout's branch could not be read",
                    format!("Is git installed and on your PATH? {SWITCH_BACK}"),
                    vec![e],
                );
                return self.fall_back(&config.path, None, Vec::new(), p, guard);
            }
        };
        let due = stale_targets(&root);
        let mut steps: Vec<StepRecord> = TARGETS
            .iter()
            .filter(|t| !due.iter().any(|d| d.id == t.id))
            .map(|t| record(t.label, "fresh", None))
            .collect();
        for t in &due {
            if tool_path(t.tool).is_none() {
                let p = problem(
                    format!("{} was not found", t.tool.name()),
                    format!(
                        "NVX Ancile needs {} on your PATH to rebuild {}. Install it, then restart. {SWITCH_BACK}",
                        t.tool.name(),
                        t.label
                    ),
                    Vec::new(),
                );
                return self.fall_back(&config.path, Some(&head), steps, p, guard);
            }
        }
        let ids: Vec<&'static str> = due.iter().map(|t| t.id).collect();
        self.add_steps(&ids);
        for t in &due {
            if self.is_shutting() {
                return self.fall_back(
                    &config.path,
                    Some(&head),
                    steps,
                    problem("Stopped", "", Vec::new()),
                    guard,
                );
            }
            self.update(
                Some(t.id),
                Some(State::Starting),
                Some(&format!("Building {}", t.label)),
                None,
            );
            let program = tool_path(t.tool).unwrap_or_else(|| PathBuf::from(t.tool.name()));
            let log = self.layout().logs.join(format!("{}.log", t.id));
            let from = std::fs::metadata(&log).map(|m| m.len()).unwrap_or(0);
            let args: Vec<String> = t.args.iter().map(|a| a.to_string()).collect();
            let started = Instant::now();
            let ran = self.run_build(
                &program,
                &args,
                &root.join(t.dir),
                t.id,
                Duration::from_secs(t.minutes * 60),
            );
            let seconds = started.elapsed().as_secs();
            match ran {
                Ok(()) => {
                    mark_built(&root, t);
                    self.update(Some(t.id), Some(State::Ready), None, None);
                    steps.push(record(t.label, "built", Some(seconds)));
                }
                Err(e) => {
                    log::warn!("follow: {} did not build ({e})", t.id);
                    self.update(Some(t.id), Some(State::Failed), None, None);
                    steps.push(record(t.label, "failed", Some(seconds)));
                    let mut tail = log_tail(&log, from, 25);
                    if tail.is_empty() {
                        tail.push(e);
                    }
                    let p = problem(
                        format!("Building {} failed", t.label),
                        format!(
                            "Run `{} {}` in {} to see the whole error. {SWITCH_BACK}",
                            t.tool.name(),
                            t.args.join(" "),
                            root.join(t.dir).display()
                        ),
                        tail,
                    );
                    return self.fall_back(&config.path, Some(&head), steps, p, guard);
                }
            }
        }
        let paths = CodePaths::checkout(&root);
        if !paths.knowledge_python.exists() || !paths.core_dir.join("dist/main.js").exists() {
            let p = problem(
                "The checkout has no build to run",
                format!("Run `pnpm install` and `pnpm --filter @nvx/ancile-core run build` in {}. {SWITCH_BACK}", root.display()),
                Vec::new(),
            );
            return self.fall_back(&config.path, Some(&head), steps, p, guard);
        }
        let lab = lab_run(&root, tool_path_named("bun"));
        log::info!("follow: {} ({})", version_line(&head), root.display());
        let line = version_line(&head);
        *self.followed.lock().unwrap() = Some(Followed {
            root: root.clone(),
            head: head.clone(),
            paths,
            lab,
        });
        crate::tray::show_follow(self.app(), true);
        self.update(None, None, Some(&line), None);
        Prepared {
            status: Status::following(&root, &head, steps),
            guard: false,
        }
    }

    /// The checkout cannot be used: say why on the start-up screen and in the status, and run the bundle.
    fn fall_back(
        &self,
        path: &str,
        head: Option<&Head>,
        steps: Vec<StepRecord>,
        p: Problem,
        guard: bool,
    ) -> Prepared {
        self.stop_steps();
        self.update(
            None,
            None,
            Some("The checkout could not be used, so the installed version is starting"),
            Some(Some(format!("{}. {}", p.title, p.hint))),
        );
        crate::tray::show_follow(self.app(), false);
        Prepared {
            status: Status::fallback(path, head, steps, p),
            guard,
        }
    }

    /// Before the services start on the bundle with a database the checkout may have migrated: compare the
    /// two. Ahead means refuse, say why, and ask. An error from here is the reason nothing started.
    pub fn follow_guard(self: &Arc<Self>, prepared: &Prepared) -> Result<(), String> {
        let known = known_migrations(&self.code().core_dir.join("dist/migrations"));
        let applied = match self.applied_core_migrations() {
            Ok(a) => a,
            Err(e) => {
                log::info!("follow: the schema was not compared ({e}); Core's preflight is next");
                return Ok(());
            }
        };
        let Some(ahead) = schema_ahead(&applied, &known) else {
            return Ok(());
        };
        let line = refusal_line(&ahead);
        log::warn!("follow: refusing to start the installed code: {line}");
        let data = self.layout().data.clone();
        let path = prepared
            .status
            .path
            .clone()
            .unwrap_or_else(|| read_config(&data).path);
        write_status(
            &data,
            &Status::refused(
                &path,
                problem(REFUSAL_TITLE, format!("{line} {REFUSAL_HINT}"), Vec::new()),
            ),
        );
        self.stop_steps();
        for name in ["knowledge", "controller", "lab", "core"] {
            self.update(Some(name), Some(State::Stopped), None, None);
        }
        self.update(
            None,
            None,
            Some(REFUSAL_TITLE),
            Some(Some(format!("{line} {REFUSAL_HINT}"))),
        );
        let app = self.app().clone();
        let again = self.app().clone();
        crate::shell::ask(
            &app,
            REFUSAL_TITLE,
            &format!("{line}\n\n{REFUSAL_HINT}"),
            "Keep following",
            "Update the app",
            move |keep| {
                if keep {
                    let data = crate::supervisor_of(&again).map(|s| s.layout().data.clone());
                    if let Some(data) = data {
                        let mut c = read_config(&data);
                        c.enabled = true;
                        if let Err(e) = write_config(&data, &c) {
                            log::warn!("follow: the setting could not be turned back on ({e})");
                        }
                    }
                    restart_now(&again);
                } else if let Err(e) = tauri_plugin_opener::open_url(RELEASES_URL, None::<&str>) {
                    log::warn!("follow: could not open the releases page ({e})");
                }
            },
        );
        Err(format!("{REFUSAL_TITLE}. {line}"))
    }
}

fn tool_path_named(name: &str) -> Option<PathBuf> {
    on_path(name, std::env::var_os("PATH").as_deref())
}

// ---- the app's side ----------------------------------------------------------------

/// Is the app running a checkout's code right now? (Updates from nvx.sh are paused while it is.)
#[cfg_attr(not(feature = "updater"), allow(dead_code))]
pub fn following(app: &AppHandle) -> bool {
    crate::supervisor_of(app)
        .map(|s| s.followed().is_some())
        .unwrap_or(false)
}

/// The question before a restart that would cut off a run.
pub fn restart_prompt(a: &Activity) -> Option<Prompt> {
    let what = closing::what(a)?;
    Some(Prompt {
        title: "Restart on the latest checkout?",
        message: format!("{what}. Stop and restart now, or wait until they are done?"),
        stop: "Stop and restart",
        wait: "Wait",
    })
}

/// The tray's "Restart on the latest checkout", and the Cockpit's button: look for runs and approvals
/// first, then stop every service cleanly and start the app again, which rebuilds what changed.
pub fn restart(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        match crate::shell::activity_now(&app).and_then(|a| restart_prompt(&a)) {
            None => restart_now(&app),
            Some(p) => {
                let handle = app.clone();
                crate::shell::ask(&app, p.title, &p.message, p.stop, p.wait, move |stop| {
                    if stop {
                        std::thread::spawn(move || restart_now(&handle));
                    }
                });
            }
        }
    });
}

fn restart_now(app: &AppHandle) {
    crate::shell::mark_quitting(app);
    if let Some(sup) = crate::supervisor_of(app) {
        sup.shutdown();
    }
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ancile-follow-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn checkout(name: &str) -> PathBuf {
        let root = scratch(name);
        fs::create_dir_all(root.join("services/core")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(
            root.join("package.json"),
            r#"{ "name": "nvx-ancile", "version": "0.1.2" }"#,
        )
        .unwrap();
        fs::write(
            root.join("services/core/package.json"),
            r#"{ "name": "@nvx/ancile-core" }"#,
        )
        .unwrap();
        // Old files, so a test that sets a time sets the only one that matters.
        touch(&root.join("package.json"), 1);
        touch(&root.join("services/core/package.json"), 1);
        root
    }

    fn at(secs: u64) -> SystemTime {
        UNIX_EPOCH + Duration::from_secs(secs)
    }

    fn touch(path: &Path, secs: u64) {
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir).unwrap();
        }
        if !path.exists() {
            fs::write(path, "x").unwrap();
        }
        fs::OpenOptions::new()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(at(secs))
            .unwrap();
    }

    // ---- the folder ----

    #[test]
    fn a_real_checkout_is_accepted() {
        let root = checkout("ok");
        assert_eq!(check_checkout(root.to_str().unwrap()), Ok(root.clone()));
        // The path may carry spaces around it from a paste.
        assert_eq!(
            check_checkout(&format!("  {}  ", root.display())),
            Ok(root.clone())
        );
        // A git worktree has a .git file, not a folder.
        fs::remove_dir_all(root.join(".git")).unwrap();
        fs::write(root.join(".git"), "gitdir: ../elsewhere").unwrap();
        assert!(check_checkout(root.to_str().unwrap()).is_ok());
    }

    #[test]
    fn a_path_that_is_not_a_full_path_is_refused() {
        assert_eq!(check_checkout(""), Err(Refusal::Empty));
        assert_eq!(check_checkout("   "), Err(Refusal::Empty));
        assert_eq!(check_checkout("nvx_ancile"), Err(Refusal::NotAbsolute));
        assert_eq!(check_checkout("./nvx_ancile"), Err(Refusal::NotAbsolute));
        let root = checkout("dots");
        let sneaky = root.join("services").join("..");
        assert_eq!(
            check_checkout(sneaky.to_str().unwrap()),
            Err(Refusal::NotAbsolute),
            "a .. is refused even when it would land on a checkout"
        );
    }

    #[test]
    fn a_folder_that_is_not_there_or_not_a_folder_is_refused() {
        let root = scratch("gone");
        let missing = root.join("nope");
        assert_eq!(
            check_checkout(missing.to_str().unwrap()),
            Err(Refusal::Missing)
        );
        let file = root.join("a-file");
        fs::write(&file, "x").unwrap();
        assert_eq!(
            check_checkout(file.to_str().unwrap()),
            Err(Refusal::NotAFolder)
        );
    }

    #[test]
    fn the_marker_is_the_root_package_json_named_nvx_ancile() {
        let root = checkout("marker");
        // Another project's package.json is not the marker.
        fs::write(root.join("package.json"), r#"{ "name": "some-other-app" }"#).unwrap();
        assert_eq!(
            check_checkout(root.to_str().unwrap()),
            Err(Refusal::NotNvxAncile)
        );
        // Nor is a damaged one, or none.
        fs::write(root.join("package.json"), "{ not json").unwrap();
        assert_eq!(
            check_checkout(root.to_str().unwrap()),
            Err(Refusal::NotNvxAncile)
        );
        fs::remove_file(root.join("package.json")).unwrap();
        assert_eq!(
            check_checkout(root.to_str().unwrap()),
            Err(Refusal::NotNvxAncile)
        );
        // The right name is not enough without Core beside it.
        fs::write(root.join("package.json"), r#"{ "name": "nvx-ancile" }"#).unwrap();
        fs::remove_file(root.join("services/core/package.json")).unwrap();
        assert_eq!(
            check_checkout(root.to_str().unwrap()),
            Err(Refusal::NotNvxAncile)
        );
        assert_eq!(ROOT_NAME, "nvx-ancile");
    }

    #[test]
    fn a_checkout_with_no_git_is_refused() {
        let root = checkout("nogit");
        fs::remove_dir_all(root.join(".git")).unwrap();
        assert_eq!(check_checkout(root.to_str().unwrap()), Err(Refusal::NotGit));
    }

    #[test]
    fn every_refusal_says_what_happened_and_what_to_do() {
        for r in [
            Refusal::Empty,
            Refusal::NotAbsolute,
            Refusal::Missing,
            Refusal::NotAFolder,
            Refusal::NotNvxAncile,
            Refusal::NotGit,
        ] {
            assert!(!r.title().is_empty() && !r.hint().is_empty());
            assert!(
                !r.title().contains('\u{2014}') && !r.hint().contains('\u{2014}'),
                "no em dashes"
            );
        }
    }

    // ---- the setting ----

    #[test]
    fn the_setting_is_read_as_core_writes_it_and_a_bad_file_means_off() {
        assert_eq!(
            parse_config(r#"{"enabled":true,"path":"C:\\work\\nvx_ancile"}"#),
            Config {
                enabled: true,
                path: "C:\\work\\nvx_ancile".into()
            }
        );
        assert_eq!(parse_config(r#"{"path":"/x"}"#).enabled, false);
        assert_eq!(parse_config("not json"), Config::default());
        assert_eq!(parse_config(""), Config::default());
        let dir = scratch("config");
        assert_eq!(read_config(&dir), Config::default(), "no file is off");
        let c = Config {
            enabled: true,
            path: "/work/x".into(),
        };
        write_config(&dir, &c).unwrap();
        assert_eq!(read_config(&dir), c);
        assert!(
            !dir.join("follow.json.tmp").exists(),
            "the temporary file is gone"
        );
    }

    // ---- never the dev stack's ----

    #[test]
    fn the_dev_stacks_database_and_data_are_never_shared() {
        let root = Path::new("/work/nvx_ancile");
        let own = Path::new("/home/me/.local/share/NVX Ancile");
        // The app's own data and its own ports are fine.
        assert!(!shares_dev_stack(own, root, 17733));
        assert!(!shares_dev_stack(own, root, 18933));
        // The dev stack's Postgres port is not.
        assert!(shares_dev_stack(own, root, DEV_PG_PORT));
        // Neither is a data folder that is, or is inside, the checkout's data/ or .ancile/.
        assert!(shares_dev_stack(&root.join("data"), root, 17733));
        assert!(shares_dev_stack(&root.join("data/pg"), root, 17733));
        assert!(shares_dev_stack(&root.join(".ancile"), root, 17733));
        assert!(shares_dev_stack(&root.join(".ancile/bin"), root, 17733));
        // A sibling that only starts with the same letters is not inside it.
        assert!(!shares_dev_stack(&root.join("data-try"), root, 17733));
        assert!(!shares_dev_stack(
            Path::new("/work/nvx_ancile_data"),
            root,
            17733
        ));
    }

    #[test]
    fn the_dev_stack_check_ignores_case_as_a_windows_path_does() {
        let root = Path::new("C:/Work/nvx_ancile");
        assert!(shares_dev_stack(
            Path::new("c:/work/NVX_ANCILE/Data/pg"),
            root,
            17733
        ));
        assert_eq!(DEV_PG_PORT, 5433);
    }

    // ---- which commit ----

    #[test]
    fn the_head_is_a_branch_and_a_short_hash() {
        let h = head_from("integrate-1125b\n", "703f9209\n").unwrap();
        assert_eq!(h.branch, "integrate-1125b");
        assert_eq!(h.hash, "703f9209");
        assert_eq!(version_line(&h), "following integrate-1125b at 703f9209");
        // A detached HEAD has no branch name, and says so.
        let d = head_from("", "ABCDEF12").unwrap();
        assert_eq!(d.branch, "a detached HEAD");
        assert_eq!(d.hash, "abcdef12");
        assert_eq!(version_line(&d), "following a detached HEAD at abcdef12");
    }

    #[test]
    fn what_git_says_is_checked_before_it_is_shown() {
        assert!(head_from("main", "").is_none());
        assert!(head_from("main", "xyz12345").is_none(), "not hex");
        assert!(head_from("main", "abc").is_none(), "too short");
        assert!(head_from("main", &"a".repeat(41)).is_none(), "too long");
        let odd = head_from("feat/\u{7}bell\u{1b}[31m", "703f9209").unwrap();
        assert!(!odd.branch.chars().any(|c| c.is_control()));
        let long = head_from(&"b".repeat(500), "703f9209").unwrap();
        assert_eq!(long.branch.chars().count(), 80);
    }

    // ---- what is older than its sources ----

    #[test]
    fn nothing_built_or_an_older_build_is_stale_and_a_newer_one_is_not() {
        assert!(is_stale(None, Some(at(10))), "never built");
        assert!(is_stale(None, None), "never built, nothing to compare");
        assert!(is_stale(Some(at(10)), Some(at(11))), "a source is newer");
        assert!(
            !is_stale(Some(at(10)), Some(at(10))),
            "the same second is fresh"
        );
        assert!(!is_stale(Some(at(11)), Some(at(10))), "the build is newer");
        assert!(
            !is_stale(Some(at(10)), None),
            "no sources, nothing to be older than"
        );
    }

    #[test]
    fn only_what_is_older_than_its_sources_is_built_again() {
        // The Cockpit is built at 100, Core at 50; a contracts file changed at 70 and Core's own at 40.
        let built = |t: &Target| match t.id {
            "build-cockpit" => Some(at(100)),
            "build-core" => Some(at(50)),
            "build-deps" | "build-controller" | "build-bridge" | "build-knowledge" => Some(at(200)),
            _ => None,
        };
        let newest = |t: &Target| match t.id {
            "build-core" => Some(at(70)),
            "build-cockpit" => Some(at(70)),
            _ => Some(at(10)),
        };
        let due: Vec<&str> = stale_from(TARGETS, built, newest)
            .iter()
            .map(|t| t.id)
            .collect();
        assert_eq!(
            due,
            vec!["build-core"],
            "the Cockpit's build is newer than its sources"
        );
    }

    #[test]
    fn the_sources_are_walked_and_the_noise_is_not() {
        let root = scratch("walk");
        touch(&root.join("src/deep/a.tsx"), 100);
        touch(&root.join("src/b.ts"), 300);
        // Build output, dependencies and tests never make a build stale.
        touch(&root.join("src/node_modules/x/index.js"), 900);
        touch(&root.join("src/dist/out.js"), 900);
        touch(&root.join("src/test/t.test.ts"), 900);
        assert_eq!(newest_mtime(&root.join("src")), Some(at(300)));
        // A single file is its own time.
        assert_eq!(newest_mtime(&root.join("src/deep/a.tsx")), Some(at(100)));
        assert_eq!(newest_mtime(&root.join("nope")), None);
    }

    #[test]
    fn a_checkout_is_checked_target_by_target_from_the_disk() {
        let root = checkout("targets");
        // Everything missing: everything is due, dependencies first.
        let all: Vec<&str> = stale_targets(&root).iter().map(|t| t.id).collect();
        assert_eq!(all.first(), Some(&"build-deps"));
        assert_eq!(all.len(), TARGETS.len());
        // The Cockpit is built after its newest source.
        touch(&root.join("apps/cockpit/src/main.tsx"), 100);
        touch(&root.join("packages/contracts/src/a.ts"), 120);
        touch(&root.join("apps/cockpit/dist/index.html"), 200);
        let ids: Vec<&str> = stale_targets(&root).iter().map(|t| t.id).collect();
        assert!(!ids.contains(&"build-cockpit"));
        // A merge changes a contracts file: the Cockpit is due again, and Core and the Controller with it.
        touch(&root.join("packages/contracts/src/a.ts"), 300);
        touch(&root.join("services/core/src/main.ts"), 250);
        touch(&root.join("services/core/dist/main.js"), 400);
        touch(&root.join("services/controller/src/main.ts"), 100);
        touch(&root.join("services/controller/dist/main.js"), 200);
        let ids: Vec<&str> = stale_targets(&root).iter().map(|t| t.id).collect();
        assert!(ids.contains(&"build-cockpit"));
        assert!(
            !ids.contains(&"build-core"),
            "Core was built at 400, after the contracts at 300"
        );
        assert!(
            ids.contains(&"build-controller"),
            "the Controller bundles the contracts too"
        );
    }

    #[test]
    fn knowledge_is_synced_again_only_when_its_lock_file_changed() {
        let root = checkout("uv");
        touch(&root.join("services/knowledge/uv.lock"), 100);
        touch(&root.join("services/knowledge/pyproject.toml"), 100);
        touch(
            &root.join("services/knowledge/.venv/.ancile-follow-synced"),
            200,
        );
        let ids: Vec<&str> = stale_targets(&root).iter().map(|t| t.id).collect();
        assert!(!ids.contains(&"build-knowledge"));
        touch(&root.join("services/knowledge/uv.lock"), 300);
        let ids: Vec<&str> = stale_targets(&root).iter().map(|t| t.id).collect();
        assert!(ids.contains(&"build-knowledge"));
    }

    #[test]
    fn a_step_that_made_no_file_of_its_own_leaves_a_stamp() {
        let root = checkout("stamp");
        let deps = TARGETS.iter().find(|t| t.id == "build-deps").unwrap();
        assert!(deps.stamp);
        mark_built(&root, deps);
        assert!(root.join(deps.output).is_file());
        // A build touches its own output so a build that changed nothing is not asked for again.
        let core = TARGETS.iter().find(|t| t.id == "build-core").unwrap();
        touch(&root.join(core.output), 10);
        mark_built(&root, core);
        let now = SystemTime::now();
        let t = newest_mtime(&root.join(core.output)).unwrap();
        assert!(now.duration_since(t).unwrap_or_default() < Duration::from_secs(60));
    }

    #[test]
    fn the_build_list_is_ordered_and_runs_nothing_it_should_not() {
        assert_eq!(TARGETS[0].id, "build-deps", "dependencies come first");
        for t in TARGETS {
            assert!(t.id.starts_with("build-"));
            assert!(!t.sources.is_empty() && !t.output.is_empty());
            // No build step installs or runs anything but the checkout's own scripts and the locked sync.
            assert!(matches!(t.tool, Tool::Pnpm | Tool::Uv));
            assert!(!t.args.contains(&"--no-frozen-lockfile") && !t.args.contains(&"--upgrade"));
        }
        let knowledge = TARGETS.iter().find(|t| t.id == "build-knowledge").unwrap();
        assert!(
            knowledge.args.contains(&"--frozen"),
            "the lock file is read, never rewritten"
        );
        let deps = &TARGETS[0];
        assert!(deps.args.contains(&"--frozen-lockfile"));
    }

    #[test]
    fn a_program_is_found_on_the_path_with_its_windows_extension() {
        let dir = scratch("path");
        let name = if cfg!(windows) { "pnpm.cmd" } else { "pnpm" };
        fs::write(dir.join(name), "").unwrap();
        let path =
            std::env::join_paths([PathBuf::from("/definitely/not/here"), dir.clone()]).unwrap();
        assert_eq!(on_path("pnpm", Some(&path)), Some(dir.join(name)));
        assert_eq!(on_path("uv", Some(&path)), None);
        assert_eq!(on_path("pnpm", None), None);
    }

    #[test]
    fn the_lab_runs_from_the_checkout_only_when_bun_and_its_packages_are_there() {
        let root = checkout("lab");
        let bun = Some(PathBuf::from("/bin/bun"));
        assert_eq!(lab_run(&root, bun.clone()), None, "no lab source yet");
        touch(
            &root.join("vendor/opencode/packages/opencode/src/index.ts"),
            1,
        );
        assert_eq!(
            lab_run(&root, bun.clone()),
            None,
            "its packages are not installed"
        );
        fs::create_dir_all(root.join("vendor/opencode/node_modules")).unwrap();
        let run = lab_run(&root, bun).unwrap();
        assert!(run.dir.ends_with("packages/opencode"));
        assert_eq!(
            lab_run(&root, None),
            None,
            "no Bun: the installed lab stays"
        );
    }

    // ---- what a failed build shows ----

    #[test]
    fn the_end_of_a_builds_output_is_plain_words() {
        let out =
            "\u{1b}[31merror\u{1b}[0m: Cannot find module 'x'\n\n  at a.ts:1\n   \nbuild failed\n";
        assert_eq!(
            tail_lines(out, 2),
            vec!["  at a.ts:1".to_string(), "build failed".to_string()]
        );
        assert_eq!(tail_lines(out, 10)[0], "error: Cannot find module 'x'");
        assert!(tail_lines("", 5).is_empty());
        let long = "x".repeat(1000);
        assert_eq!(tail_lines(&long, 1)[0].chars().count(), 300);
    }

    #[test]
    fn only_what_this_step_wrote_is_in_the_tail() {
        let dir = scratch("log");
        let log = dir.join("build-cockpit.log");
        fs::write(&log, "old failure\n").unwrap();
        let from = fs::metadata(&log).unwrap().len();
        let mut text = fs::read_to_string(&log).unwrap();
        text.push_str("starting\nboom\n");
        fs::write(&log, text).unwrap();
        assert_eq!(
            log_tail(&log, from, 5),
            vec!["starting".to_string(), "boom".to_string()]
        );
        assert!(log_tail(&dir.join("missing.log"), 0, 5).is_empty());
        assert_eq!(
            log_tail(&log, 9_999, 5),
            Vec::<String>::new(),
            "an offset past the end is nothing"
        );
    }

    // ---- the data against the bundled code ----

    fn names(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn a_database_the_bundle_knows_is_not_ahead() {
        let known = names(&["0001_a.sql", "0002_b.sql", "0003_c.sql"]);
        assert_eq!(
            schema_ahead(&names(&["0001_a.sql", "0002_b.sql"]), &known),
            None
        );
        assert_eq!(schema_ahead(&known, &known), None);
    }

    #[test]
    fn a_migration_the_bundle_has_never_heard_of_means_the_database_is_ahead() {
        let known = names(&["0001_a.sql", "0002_b.sql", "0003_c.sql"]);
        let applied = names(&[
            "0001_a.sql",
            "0002_b.sql",
            "0003_c.sql",
            "0004_d.sql",
            "0005_e.sql",
        ]);
        let ahead = schema_ahead(&applied, &known).unwrap();
        assert_eq!(ahead.applied_latest, "0005_e.sql");
        assert_eq!(ahead.known_latest, "0003_c.sql");
        assert_eq!(ahead.unknown, 2);
        assert_eq!(
            refusal_line(&ahead),
            "The checkout you were following changed your data (up to 0005_e), and this installed version only knows up to 0003_c."
        );
    }

    #[test]
    fn a_gap_in_the_numbers_is_caught_where_the_newest_names_would_agree() {
        // The bundle has 0003 as its newest and so does the database, but the database also holds a 0002b
        // the bundle never had: comparing only the newest names would let it through.
        let known = names(&["0001_a.sql", "0003_c.sql"]);
        let applied = names(&["0001_a.sql", "0002_b.sql", "0003_c.sql"]);
        let ahead = schema_ahead(&applied, &known).unwrap();
        assert_eq!(ahead.unknown, 1);
        assert_eq!(ahead.applied_latest, ahead.known_latest);
    }

    #[test]
    fn nothing_can_be_said_without_both_lists_and_that_is_never_a_refusal() {
        let known = names(&["0001_a.sql"]);
        assert_eq!(
            schema_ahead(&[], &known),
            None,
            "an empty database is nobody's"
        );
        assert_eq!(
            schema_ahead(&names(&["0009_z.sql"]), &[]),
            None,
            "a bundle with no list cannot judge"
        );
    }

    #[test]
    fn the_ledger_and_the_bundle_are_read_as_core_reads_them() {
        assert_eq!(
            parse_names(" 0001_a.sql \n\n0002_b.sql\r\n"),
            names(&["0001_a.sql", "0002_b.sql"])
        );
        let dir = scratch("migrations");
        for f in [
            "0002_b.sql",
            "0001_a.sql",
            "README.md",
            "x_y.sql",
            "0003_c.txt",
        ] {
            fs::write(dir.join(f), "").unwrap();
        }
        assert_eq!(known_migrations(&dir), names(&["0001_a.sql", "0002_b.sql"]));
        assert!(known_migrations(&dir.join("gone")).is_empty());
    }

    #[test]
    fn the_refusal_is_one_plain_line_and_a_way_on() {
        assert!(!REFUSAL_HINT.contains('\u{2014}') && !REFUSAL_TITLE.contains('\u{2014}'));
        assert!(REFUSAL_HINT.contains("Keep following") && REFUSAL_HINT.contains("update the app"));
        assert!(REFUSAL_HINT.contains("not been touched"));
    }

    // ---- the status ----

    #[test]
    fn the_status_is_what_core_reads_back() {
        let dir = scratch("status");
        assert_eq!(read_status(&dir), None);
        let head = Head {
            branch: "integrate-1125b".into(),
            hash: "703f9209".into(),
        };
        let s = Status::following(
            Path::new("/work/x"),
            &head,
            vec![record("the Cockpit", "built", Some(42))],
        );
        write_status(&dir, &s);
        assert_eq!(read_status(&dir), Some(s));
        let text = fs::read_to_string(dir.join(STATUS_FILE)).unwrap();
        assert!(text.contains(r#""mode":"following""#));
        assert!(text.contains(r#""branch":"integrate-1125b""#));
        let f = Status::fallback(
            "/work/x",
            None,
            vec![],
            problem(
                "Building the Cockpit failed",
                "Run it by hand.",
                vec!["boom".into()],
            ),
        );
        write_status(&dir, &f);
        let back = read_status(&dir).unwrap();
        assert_eq!(back.mode, Mode::Fallback);
        assert_eq!(back.problem.unwrap().tail, vec!["boom".to_string()]);
        assert!(text.len() < 4096);
    }

    #[test]
    fn the_last_mode_decides_whether_the_schema_is_looked_at() {
        // Anything but a plain off means the checkout may have migrated the database.
        for (mode, guard) in [
            (Mode::Off, false),
            (Mode::Following, true),
            (Mode::Fallback, true),
            (Mode::Refused, true),
        ] {
            assert_eq!(mode != Mode::Off, guard);
        }
        assert_eq!(Status::off().mode, Mode::Off);
        assert_eq!(
            Status::refused("/x", problem("a", "b", vec![])).mode,
            Mode::Refused
        );
    }

    #[test]
    fn a_restart_asks_only_when_something_would_be_cut_off() {
        assert!(restart_prompt(&Activity::default()).is_none());
        let p = restart_prompt(&Activity {
            runs: 2,
            approvals: 0,
        })
        .unwrap();
        assert_eq!(p.title, "Restart on the latest checkout?");
        assert_eq!(
            p.message,
            "2 runs in progress. Stop and restart now, or wait until they are done?"
        );
        assert_eq!(p.stop, "Stop and restart");
    }

    #[test]
    fn the_build_environment_carries_no_service_secret() {
        for k in BUILD_ENV {
            let upper = k.to_ascii_uppercase();
            for secret in ["TOKEN", "PASSWORD", "SECRET", "KEY", "DATABASE"] {
                assert!(!upper.contains(secret), "{k} looks like a secret");
            }
        }
    }

    #[test]
    fn the_marker_matches_the_one_the_cockpit_and_core_check() {
        // packages/contracts/src/follow.ts FOLLOW_ROOT_NAME, which Core's check uses.
        assert_eq!(ROOT_NAME, "nvx-ancile");
        assert_eq!(CONFIG_FILE, "follow.json");
        assert_eq!(STATUS_FILE, "follow-status.json");
    }
}
