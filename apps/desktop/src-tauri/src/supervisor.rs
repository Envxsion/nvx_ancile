// ------------------------------------------------------------------
//  Title    |  Supervisor
//  ID       |  desktop
// ------------------------------------------------------------------
//  Purpose  |  Start every service in order, know when each is ready,
//           |  restart one that falls over, and stop them all when
//           |  the app quits, saying at each step what is happening.
//  How      |  Embedded Postgres first (pg0), then Core's preflight
//           |  (a backup before anything migrates). After that every
//           |  service starts at once, each in a lane of its own:
//           |  Knowledge (its migrations, then the server), the
//           |  Controller and the lab when they are bundled, and Core,
//           |  which serves the Cockpit. The window opens as soon as
//           |  Core is ready (`core_ready`) and the status bar shows
//           |  the rest warming up; a lane that fails leaves the app
//           |  open with that service marked failed. Ready means GET
//           |  /ready answers 200. A service
//           |  that exits is restarted after 1, 2, 4 … 30 s; five
//           |  exits in two minutes and it is left stopped, with the
//           |  log to read. Each service writes to logs/<name>.log.
//  Note     |  On Windows every child joins a job object that kills
//           |  the whole tree when the app goes, even if it crashes.
//           |  Postgres is stopped with `pg0 stop` first, cleanly.
//           |  GH1d: pg0 is started with a throwaway password and the real
//           |  one is set over the connection (pgpass.rs), so it is never
//           |  on a command line.
//           |  FC1: with "Follow a checkout" on (follow.rs) the code and
//           |  shared files come from a checkout's build output instead
//           |  of the bundle, rebuilt first where it is older than its
//           |  sources; the same spawn, job object and restart limits
//           |  apply, and the data folder and Postgres never change.
// ------------------------------------------------------------------

use crate::follow::{self, Followed};
use crate::layout::{exe, CodePaths, Layout};
use crate::pgpass::{self, Login};
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs::{File, OpenOptions};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

const PG_INSTANCE_PREFIX: &str = "ancile-desktop";
const READY_TIMEOUT: Duration = Duration::from_secs(180);
const MAX_EXITS: usize = 5;
const EXIT_WINDOW: Duration = Duration::from_secs(120);
/// Core's preflight may back up a large database first.
const PREFLIGHT_TIMEOUT: Duration = Duration::from_secs(35 * 60);
/// Core exits with this to ask for every service to start again (EX_TEMPFAIL,
/// services/core/src/system/startup.ts RESTART_ALL_EXIT).
pub const RESTART_ALL_EXIT: i32 = 75;

/// Is every service up, counting the ones left stopped on purpose (only Core
/// runs while its start-up screen is shown)?
pub fn all_ready(services: &[ServiceStatus]) -> bool {
    services
        .iter()
        .any(|s| s.name == "core" && s.state == State::Ready)
        && services
            .iter()
            .all(|s| matches!(s.state, State::Ready | State::Stopped))
}

/// Core is up and the database under it: the Cockpit can open.
pub fn core_ready(services: &[ServiceStatus]) -> bool {
    let state = |n: &str| services.iter().find(|s| s.name == n).map(|s| s.state);
    state("core") == Some(State::Ready) && state("database") != Some(State::Failed)
}

/// What each service is called when it is still warming up.
fn words(name: &str) -> &'static str {
    match name {
        "knowledge" => "sources and search",
        "controller" => "GPU nodes",
        "lab" => "the lab",
        "database" => "the database",
        _ => "a service",
    }
}

/// Services still starting once Core is open (Core is not in this list). The database is, when it died and is
/// being started again (PG1): the status bar then says "Warming up: the database".
pub fn warming(services: &[ServiceStatus]) -> Vec<String> {
    if !core_ready(services) {
        return Vec::new();
    }
    services
        .iter()
        .filter(|s| s.name != "core")
        .filter(|s| {
            matches!(
                s.state,
                State::Waiting | State::Starting | State::Restarting
            )
        })
        .map(|s| words(s.name).to_string())
        .collect()
}

/// The headline once Core is open: ready, still warming, or ready with something that did not start.
pub fn summary(services: &[ServiceStatus]) -> String {
    let failed: Vec<&str> = services
        .iter()
        .filter(|s| s.state == State::Failed)
        .map(|s| words(s.name))
        .collect();
    if !failed.is_empty() {
        return format!("Ready, but {} did not start", failed.join(" and "));
    }
    let warm = warming(services);
    if warm.is_empty() {
        "Ready".into()
    } else {
        format!("Ready. Warming up: {}", warm.join(", "))
    }
}

/// Which services start in a lane of their own after the preflight, and what a lane
/// does first. Core is the one the window waits for; the others never hold it up.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Lane {
    pub service: &'static str,
    /// Knowledge runs its migrations before its server starts.
    pub migrate_first: bool,
    /// A lane that fails leaves the app open (everything but Core).
    pub optional: bool,
}

pub fn lanes(names: &[&'static str]) -> Vec<Lane> {
    names
        .iter()
        .map(|n| Lane {
            service: n,
            migrate_first: *n == "knowledge",
            optional: *n != "core",
        })
        .collect()
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Waiting,
    Starting,
    Ready,
    Restarting,
    Failed,
    Stopped,
}

#[derive(Clone, Debug, Serialize)]
pub struct ServiceStatus {
    pub name: &'static str,
    pub state: State,
}

#[derive(Clone, Debug, Serialize)]
pub struct Status {
    pub message: String,
    pub hint: Option<String>,
    pub services: Vec<ServiceStatus>,
    /// Every service is up.
    pub ready: bool,
    /// Core is up: the Cockpit can open, whatever else is still warming.
    pub core_ready: bool,
    /// Services still starting after Core opened, in words ("sources and search").
    pub warming: Vec<String>,
}

/// A8: give the start-up page the status. No page has the Tauri global (withGlobalTauri is off, so a
/// script that reached a page could not call the shell's commands), so the status goes in as a call to
/// a function the start-up page defines (splash/index.html `window.ancileStatus`). The Cockpit page
/// defines none, so there this is nothing. The JSON is serde's, which is JavaScript, and it is a native
/// script injection, which the page's CSP does not cover.
pub fn push_status(app: &AppHandle, status: &Status) {
    let (Some(window), Ok(json)) = (app.get_webview_window("main"), serde_json::to_string(status)) else {
        return;
    };
    let _ = window.eval(&format!(
        "typeof window.ancileStatus === 'function' && window.ancileStatus({json});"
    ));
}

struct Spec {
    name: &'static str,
    program: PathBuf,
    args: Vec<String>,
    cwd: PathBuf,
    ready: Option<String>,
    /// Built from nothing instead of the services' environment: the lab runs
    /// commands a model chose, so it must not see any secret but its own.
    isolated: Option<BTreeMap<String, String>>,
}

/// What a process may see of this machine's environment when it must not see
/// the services' secrets: enough to find programs, a home and a temp folder
/// (the same list as scripts/runtime.mjs SYSTEM_ENV).
const SYSTEM_ENV: &[&str] = &[
    "PATH",
    "Path",
    "PATHEXT",
    "SystemRoot",
    "SYSTEMROOT",
    "windir",
    "ComSpec",
    "SystemDrive",
    "HOME",
    "USERPROFILE",
    "HOMEDRIVE",
    "HOMEPATH",
    "APPDATA",
    "LOCALAPPDATA",
    "TEMP",
    "TMP",
    "TMPDIR",
    "LANG",
    "LC_ALL",
    "TERM",
    "SHELL",
    "USER",
    "USERNAME",
    "NODE_EXTRA_CA_CERTS",
    "PROCESSOR_ARCHITECTURE",
    "NUMBER_OF_PROCESSORS",
    "OS",
];

/// Does this name look like a credential, or is it one of Ancile's own? The same rule as `ALWAYS_OUT` in
/// services/core/src/permissions/childEnv.ts, with a bare `_KEY` ending as well (the lab engine's copy in
/// vendor/opencode/packages/core/src/child-env.ts). No such name is ever taken from the app's own environment
/// for the lab, and the lab's environment holds exactly the two the engine needs itself.
fn looks_like_secret(name: &str) -> bool {
    const PREFIXES: &[&str] = &["ANCILE_", "NVX_", "POSTGRES_", "OPENCODE_SERVER_"];
    const EXACT: &[&str] = &[
        "DATABASE_URL",
        "CONTROLLER_TOKEN",
        "CONTROLLER_NODE_TOKEN",
        "AGENT_ENGINE_TOKEN",
        "AGENT_GATEWAY_TOKEN",
    ];
    const ENDINGS: &[&str] = &[
        "APIKEY",
        "API_KEY",
        "ACCESS_KEY",
        "ACCESS_KEY_ID",
        "SECRET",
        "SECRET_KEY",
        "AUTHTOKEN",
        "AUTH_TOKEN",
        "_TOKEN",
        "PASSWORD",
        "PASSWD",
        "CREDENTIAL",
        "CREDENTIALS",
        "PRIVATE_KEY",
        "CLIENT_SECRET",
        "_KEY",
    ];
    let n = name.to_ascii_uppercase();
    (n.starts_with("PG") && n.chars().all(|c| c.is_ascii_uppercase() || c == '_'))
        || PREFIXES.iter().any(|p| n.starts_with(p))
        || EXACT.contains(&n.as_str())
        || ENDINGS.iter().any(|e| n.ends_with(e))
}

/// Core reads one line from its standard input when this says so: the secret that pairs the app's own window
/// (host_secret.rs). The flag is not a secret; the secret itself is written to the pipe after the spawn.
fn open_host_pipe(cmd: &mut Command) {
    cmd.stdin(Stdio::piped()).env("ANCILE_HOST_PIPE", "1");
}

/// A process built from nothing (the lab): the basics from `source` (the app's own environment), then `own`.
/// A name that looks like a secret is never taken from `source`, even if someone adds it to SYSTEM_ENV.
fn isolated_env(
    source: impl Fn(&str) -> Option<String>,
    own: &BTreeMap<String, String>,
) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for k in SYSTEM_ENV {
        if looks_like_secret(k) {
            continue;
        }
        if let Some(v) = source(k) {
            out.insert((*k).to_string(), v);
        }
    }
    out.extend(own.iter().map(|(k, v)| (k.clone(), v.clone())));
    out
}

pub struct Supervisor {
    app: AppHandle,
    layout: Layout,
    env: BTreeMap<String, String>,
    pg_instance: String,
    /// The keychain profile, to hand Core the licence tokens it holds (and no other service).
    profile: String,
    children: Mutex<BTreeMap<&'static str, Child>>,
    status: Mutex<Status>,
    shutting: AtomicBool,
    /// Bumped when every service starts again, so old watchers stand down.
    generation: AtomicUsize,
    /// FC1: the checkout the services run from, when the app follows one (follow.rs). None: the bundle.
    pub(crate) followed: Mutex<Option<Followed>>,
    #[cfg(windows)]
    job: Option<win32job::Job>,
}

impl Supervisor {
    pub fn new(
        app: AppHandle,
        layout: Layout,
        secrets: BTreeMap<&'static str, String>,
        profile: &str,
    ) -> Arc<Self> {
        let p = &layout.ports;
        let pg_password = secrets
            .get("POSTGRES_PASSWORD")
            .cloned()
            .unwrap_or_default();
        let mut env: BTreeMap<String, String> = BTreeMap::new();
        let mut set = |k: &str, v: String| {
            env.insert(k.to_string(), v);
        };
        for (k, v) in &secrets {
            set(k, v.clone());
        }
        set("NODE_ENV", "production".into());
        set("ANCILE_RUNTIME", "desktop".into());
        set("ANCILE_HOST", "127.0.0.1".into());
        set("ANCILE_PORT", p.core.to_string());
        set("ANCILE_PUBLIC_URL", layout.core_url());
        set("ANCILE_DATA_DIR", layout.data.display().to_string());
        // Where the code and the shared files are: the bundle here. A followed checkout's own paths are laid
        // over these for every child (`command`).
        let has_controller = layout.has("controller/dist/main.js");
        for (k, v) in CodePaths::bundled(&layout.sidecars).env() {
            // Its migrations (so Core's preflight backs up before the Controller migrates) are named only
            // when the Controller is bundled.
            if k == "ANCILE_CONTROLLER_MIGRATIONS_DIR" && !has_controller {
                continue;
            }
            // Knowledge's migrations too, so Core can tell a Knowledge schema newer than this build.
            set(k, v);
        }
        // The terminal helper (WS2), when this build bundles it; Core says "helper missing" when it does not.
        if layout.has(&format!("pty/{}", exe("ancile-pty"))) {
            set(
                "ANCILE_PTY_BIN",
                layout.sidecar(&format!("pty/{}", exe("ancile-pty"))).display().to_string(),
            );
        }
        set("ANCILE_OFFLINE_MODELS", "1".into());
        // Which NVX Ancile this is: Core records it beside each migration it
        // applies, so an older version started later can say who updated the data.
        set("ANCILE_APP_VERSION", env!("CARGO_PKG_VERSION").into());
        set("POSTGRES_USER", "ancile".into());
        set("POSTGRES_DB", "ancile".into());
        set("POSTGRES_PORT", p.postgres.to_string());
        set(
            "DATABASE_URL",
            format!(
                "postgres://ancile:{}@127.0.0.1:{}/ancile",
                pg_password, p.postgres
            ),
        );
        set("KNOWLEDGE_PORT", p.knowledge.to_string());
        set("KNOWLEDGE_URL", format!("http://127.0.0.1:{}", p.knowledge));
        set(
            "CORE_INTERNAL_URL",
            format!("http://127.0.0.1:{}/internal/v1", p.core),
        );
        // Models bundled with the app are used in place; otherwise they are
        // downloaded once into the data folder on the first source.
        let bundled_models = layout.sidecar("models");
        set(
            "KNOWLEDGE_MODEL_CACHE",
            if bundled_models.exists() {
                bundled_models
            } else {
                layout.data.join("models")
            }
            .display()
            .to_string(),
        );
        if has_controller {
            set("CONTROLLER_PORT", p.controller.to_string());
            // A9: this computer only. Core reaches it here; a node's heartbeats are optional.
            set("CONTROLLER_HOST", "127.0.0.1".into());
            set(
                "CONTROLLER_URL",
                format!("http://127.0.0.1:{}", p.controller),
            );
            // RunPod with no key: it manages nothing until a key is saved in
            // Settings → API keys. Core keeps the key and gives it to the
            // Controller each time it starts (it holds keys only in memory).
            set("CONTROLLER_PROVIDER", "runpod".into());
        }
        if layout.has(&format!("lab/{}", exe("ancile-lab"))) {
            set("AGENT_ENGINE_PORT", p.lab.to_string());
            set("AGENT_ENGINE_URL", format!("http://127.0.0.1:{}", p.lab));
        }

        let services = ["database", "knowledge", "controller", "lab", "core"]
            .iter()
            .filter(|n| match **n {
                "controller" => env.contains_key("CONTROLLER_URL"),
                "lab" => env.contains_key("AGENT_ENGINE_URL"),
                _ => true,
            })
            .map(|n| ServiceStatus {
                name: n,
                state: State::Waiting,
            })
            .collect();

        Arc::new(Self {
            app,
            pg_instance: format!("{PG_INSTANCE_PREFIX}-{profile}"),
            profile: profile.to_string(),
            layout,
            env,
            children: Mutex::new(BTreeMap::new()),
            status: Mutex::new(Status {
                message: "Starting".into(),
                hint: None,
                services,
                ready: false,
                core_ready: false,
                warming: Vec::new(),
            }),
            shutting: AtomicBool::new(false),
            generation: AtomicUsize::new(0),
            followed: Mutex::new(None),
            #[cfg(windows)]
            job: kill_on_close_job(),
        })
    }

    pub fn layout(&self) -> &Layout {
        &self.layout
    }

    pub(crate) fn app(&self) -> &AppHandle {
        &self.app
    }

    /// The checkout the services run from, when the app follows one.
    pub fn followed(&self) -> Option<Followed> {
        self.followed.lock().unwrap().clone()
    }

    /// Where the code and shared files are right now: the followed checkout's, else the bundle's.
    pub(crate) fn code(&self) -> CodePaths {
        match self.followed() {
            Some(f) => f.paths,
            None => CodePaths::bundled(&self.layout.sidecars),
        }
    }

    /// Core's service token (the desktop host's way into /internal/v1).
    #[allow(dead_code)] // used only with the updater feature
    pub fn service_token(&self) -> Option<&str> {
        self.env.get("ANCILE_SERVICE_TOKEN").map(String::as_str)
    }

    /// The app is quitting: no new work, no restarts.
    pub fn is_shutting(&self) -> bool {
        self.shutting.load(Ordering::SeqCst)
    }

    pub fn status(&self) -> Status {
        self.status.lock().unwrap().clone()
    }

    pub(crate) fn update(
        &self,
        name: Option<&'static str>,
        state: Option<State>,
        message: Option<&str>,
        hint: Option<Option<String>>,
    ) {
        let snapshot = {
            let mut s = self.status.lock().unwrap();
            if let (Some(n), Some(st)) = (name, state) {
                if let Some(svc) = s.services.iter_mut().find(|x| x.name == n) {
                    svc.state = st;
                }
            }
            if let Some(m) = message {
                s.message = m.to_string();
            }
            if let Some(h) = hint {
                s.hint = h;
            }
            s.ready = all_ready(&s.services);
            s.core_ready = core_ready(&s.services);
            s.warming = warming(&s.services);
            // Core is open and the headline was not set on purpose: say what is left.
            if s.core_ready && message.is_none() && name.is_some() {
                s.message = summary(&s.services);
            }
            s.clone()
        };
        log::info!("status: {} {:?}", snapshot.message, name.zip(state));
        let _ = self.app.emit("ancile://status", &snapshot);
        push_status(&self.app, &snapshot);
        crate::tray::refresh(&self.app, &snapshot);
        // What is still warming up is something Core tells the Cockpit, and the shell is waiting on a long
        // poll, not looking every two seconds: say so now. (Nothing happens until Core is up.)
        crate::shell::report_window(&self.app);
    }

    fn log_file(&self, name: &str) -> File {
        let path = self.layout.logs.join(format!("{name}.log"));
        // Keep one previous log; start fresh above 20 MB.
        if std::fs::metadata(&path)
            .map(|m| m.len() > 20 * 1024 * 1024)
            .unwrap_or(false)
        {
            let _ = std::fs::rename(&path, self.layout.logs.join(format!("{name}.1.log")));
        }
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .expect("log file")
    }

    fn command(&self, program: &PathBuf, args: &[String], cwd: &PathBuf, log: &str) -> Command {
        let mut cmd = Command::new(program);
        cmd.args(args)
            .current_dir(cwd)
            .envs(&self.env)
            .stdin(Stdio::null());
        // A followed checkout's code and shared files replace the bundle's (the data folder never moves).
        if let Some(f) = self.followed() {
            cmd.envs(f.paths.env());
        }
        let out = self.log_file(log);
        let err = out.try_clone().expect("log file handle");
        cmd.stdout(Stdio::from(out)).stderr(Stdio::from(err));
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        cmd
    }

    /// Run a short command to completion (migrations, pg0 helpers).
    fn run_once(
        &self,
        program: &PathBuf,
        args: &[String],
        cwd: &PathBuf,
        log: &str,
        timeout: Duration,
    ) -> Result<(), String> {
        self.run_once_with(program, args, cwd, log, timeout, &[])
    }

    /// `run_once` with variables for this one command (a password goes here, never in the arguments).
    fn run_once_with(
        &self,
        program: &PathBuf,
        args: &[String],
        cwd: &PathBuf,
        log: &str,
        timeout: Duration,
        extra_env: &[(&str, &str)],
    ) -> Result<(), String> {
        let mut cmd = self.command(program, args, cwd, log);
        cmd.envs(extra_env.iter().copied());
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("{} could not start: {e}", program.display()))?;
        self.adopt(&child);
        let started = Instant::now();
        loop {
            match child.try_wait() {
                Ok(Some(s)) if s.success() => return Ok(()),
                Ok(Some(s)) => return Err(format!("{log} ended with {s}")),
                Ok(None) if started.elapsed() > timeout => {
                    let _ = child.kill();
                    return Err(format!("{log} took longer than {} s", timeout.as_secs()));
                }
                Ok(None) => thread::sleep(Duration::from_millis(200)),
                Err(e) => return Err(e.to_string()),
            }
        }
    }

    /// One build step of a followed checkout (follow.rs). The checkout is the person's own code, but it still
    /// gets a plain environment (system basics and where the package managers live, never the services'
    /// secrets), joins the same job object, writes to logs/<log>.log, and stops at once when the app quits.
    pub(crate) fn run_build(
        &self,
        program: &PathBuf,
        args: &[String],
        cwd: &PathBuf,
        log: &str,
        timeout: Duration,
    ) -> Result<(), String> {
        let mut cmd = self.command(program, args, cwd, log);
        cmd.env_clear();
        for k in SYSTEM_ENV.iter().chain(follow::BUILD_ENV) {
            if let Ok(v) = std::env::var(k) {
                cmd.env(k, v);
            }
        }
        // No colour codes in the log, and no question a build tool could ask with no one to answer it.
        cmd.env("NO_COLOR", "1")
            .env("FORCE_COLOR", "0")
            .env("CI", "true");
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("{} could not start: {e}", program.display()))?;
        self.adopt(&child);
        let started = Instant::now();
        loop {
            if self.shutting.load(Ordering::SeqCst) {
                let _ = child.kill();
                let _ = child.wait();
                return Err("NVX Ancile was closed while it was building".into());
            }
            match child.try_wait() {
                Ok(Some(s)) if s.success() => return Ok(()),
                Ok(Some(s)) => return Err(format!("{log} ended with {s}")),
                Ok(None) if started.elapsed() > timeout => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!(
                        "{log} took longer than {} minutes",
                        timeout.as_secs() / 60
                    ));
                }
                Ok(None) => thread::sleep(Duration::from_millis(250)),
                Err(e) => return Err(e.to_string()),
            }
        }
    }

    /// Rows on the start-up screen for work that is not a service (a followed checkout's rebuild steps), in
    /// front of the services, each waiting.
    pub(crate) fn add_steps(&self, names: &[&'static str]) {
        {
            let mut s = self.status.lock().unwrap();
            let rows: Vec<ServiceStatus> = names
                .iter()
                .filter(|n| !s.services.iter().any(|x| x.name == **n))
                .map(|n| ServiceStatus {
                    name: n,
                    state: State::Waiting,
                })
                .collect();
            for (i, row) in rows.into_iter().enumerate() {
                s.services.insert(i, row);
            }
        }
        self.update(None, None, None, None);
    }

    /// The rebuild is over (done, or given up on): a step that failed or never ran is shown as stopped, so
    /// the headline says what is true and no service is blamed for a build.
    pub(crate) fn stop_steps(&self) {
        let open: Vec<&'static str> = {
            let s = self.status.lock().unwrap();
            s.services
                .iter()
                .filter(|x| x.name.starts_with("build-") && !matches!(x.state, State::Ready))
                .map(|x| x.name)
                .collect()
        };
        for name in open {
            self.update(Some(name), Some(State::Stopped), None, None);
        }
    }

    /// The names in `core._migrations`, newest last. An error is any reason to have no answer (the table is
    /// not there yet, the database did not answer): the caller then leaves the question to Core's preflight.
    pub(crate) fn applied_core_migrations(&self) -> Result<Vec<String>, String> {
        let args = pgpass::psql_args(
            &self.pg_instance,
            "ancile",
            self.layout.ports.postgres,
            "ancile",
            &["-tAc", "select name from core._migrations order by name"],
        );
        let out = quiet(Command::new(self.pg0()))
            .args(&args)
            .env("PGPASSWORD", self.real_password())
            .env("PGCONNECT_TIMEOUT", "5")
            .stdin(Stdio::null())
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err("the migrations could not be listed".into());
        }
        Ok(follow::parse_names(&String::from_utf8_lossy(&out.stdout)))
    }

    fn adopt(&self, child: &Child) {
        #[cfg(windows)]
        if let Some(job) = &self.job {
            use std::os::windows::io::AsRawHandle;
            let _ = job.assign_process(child.as_raw_handle() as isize);
        }
        #[cfg(not(windows))]
        let _ = child;
    }

    fn wait_ready(&self, url: &str) -> bool {
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(2))
            .build();
        let started = Instant::now();
        while started.elapsed() < READY_TIMEOUT {
            if self.shutting.load(Ordering::SeqCst) {
                return false;
            }
            if matches!(agent.get(url).call(), Ok(r) if r.status() == 200) {
                return true;
            }
            thread::sleep(Duration::from_millis(300));
        }
        false
    }

    // ---- Postgres -------------------------------------------------------------

    fn pg0(&self) -> PathBuf {
        self.layout.sidecar(&format!("pg0/{}", exe("pg0")))
    }

    /// Start Postgres and make it ready. Every step is safe to repeat, so the database watch (dbwatch.rs) runs
    /// the same function to start it again after it died.
    pub(crate) fn start_database(&self) -> Result<(), String> {
        self.update(
            Some("database"),
            Some(State::Starting),
            Some("Starting the database"),
            None,
        );
        let pg0 = self.pg0();
        let pg_dir = self.layout.data.join("pg");
        std::fs::create_dir_all(&pg_dir).map_err(|e| e.to_string())?;
        // GH1d: pg0 takes a password only as an argument, and a process list shows arguments to anything running as
        // the person. So it is started with a fixed throwaway (pgpass.rs), and the real password is set over the
        // connection below, before any service starts. The real one is only ever in PGPASSWORD and on stdin.
        self.reset_stored_password();
        let args = pgpass::pg0_start_args(
            &self.pg_instance,
            self.layout.ports.postgres,
            &pg_dir.display().to_string(),
            "ancile",
            "ancile",
        );
        // pg0 starts the server in the background and returns. It prints the
        // connection URI, password included (the throwaway), so its output is never kept.
        let mut cmd = self.command(&pg0, &args, &self.layout.data, "database");
        cmd.stdout(Stdio::null()).stderr(Stdio::null());
        let child = cmd
            .spawn()
            .map_err(|e| format!("The database could not start: {e}"))?;
        self.adopt(&child);
        self.children.lock().unwrap().insert("pg0-start", child);
        let started = Instant::now();
        // Ready starts at an open port. pg0's own "running" answer is not used: it asks with the password it
        // stored, which stops matching the role once the real one is set (a login is asked of the database below).
        while started.elapsed() < Duration::from_secs(90) {
            if std::net::TcpStream::connect(("127.0.0.1", self.layout.ports.postgres)).is_ok() {
                break;
            }
            if let Some(Some(status)) = self
                .children
                .lock()
                .unwrap()
                .get_mut("pg0-start")
                .map(|c| c.try_wait().ok().flatten())
            {
                if !status.success() {
                    return Err(format!(
                        "The database did not start (pg0 ended with {status}). See database.log."
                    ));
                }
            }
            thread::sleep(Duration::from_millis(400));
        }
        if std::net::TcpStream::connect(("127.0.0.1", self.layout.ports.postgres)).is_err() {
            return Err("The database did not start within 90 s. See database.log.".into());
        }
        self.adopt_password()?;
        // Extensions and schemas: idempotent, run on every start. The full address of the database: pg0's own
        // default connection uses the password it stored, which is not the real one.
        let init = self.code().init_sql.display().to_string();
        let real = self.real_password();
        self.run_once_with(
            &pg0,
            &pgpass::psql_args(
                &self.pg_instance,
                "ancile",
                self.layout.ports.postgres,
                "ancile",
                &["-f", init.as_str()],
            ),
            &self.layout.data,
            "database",
            Duration::from_secs(60),
            &[("PGPASSWORD", real.as_str())],
        )?;
        self.update(Some("database"), Some(State::Ready), None, None);
        Ok(())
    }

    /// The real database password (made once by `secrets.rs`); the throwaway when there is none.
    fn real_password(&self) -> String {
        self.env
            .get("POSTGRES_PASSWORD")
            .filter(|p| !p.is_empty())
            .cloned()
            .unwrap_or_else(|| pgpass::BOOTSTRAP_PASSWORD.to_string())
    }

    /// An instance started by an earlier version remembers the real password, which pg0 had on its command line;
    /// pg0 then refuses to start with any other. Put the throwaway there, once.
    fn reset_stored_password(&self) {
        let Some(home) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
            .map(PathBuf::from)
        else {
            return;
        };
        let file = pgpass::instance_file(&home, &self.pg_instance);
        let Ok(text) = std::fs::read_to_string(&file) else {
            return;
        };
        if let Some(changed) = pgpass::with_bootstrap_stored(&text) {
            match std::fs::write(&file, changed) {
                Ok(()) => log::info!("the database password was moved off the command line"),
                Err(e) => log::warn!("pg0's instance file could not be updated: {e}"),
            }
        }
    }

    /// One login attempt through `pg0 psql`. The password is in PGPASSWORD, never in the arguments.
    fn db_login(&self, password: &str) -> Login {
        let args = pgpass::psql_args(
            &self.pg_instance,
            "ancile",
            self.layout.ports.postgres,
            "postgres",
            &["-tAc", "SELECT 1"],
        );
        match quiet(Command::new(self.pg0()))
            .args(&args)
            .env("PGPASSWORD", password)
            .env("PGCONNECT_TIMEOUT", "5")
            .stdin(Stdio::null())
            .output()
        {
            Ok(o) => pgpass::read_login(
                o.status.success(),
                &format!(
                    "{}{}",
                    String::from_utf8_lossy(&o.stdout),
                    String::from_utf8_lossy(&o.stderr)
                ),
            ),
            Err(_) => Login::Unreachable,
        }
    }

    /// Make sure the role has the real password, before any service is started. The real one already works: nothing
    /// to do. Only the throwaway works (a fresh data folder, or a start cut off before this ran): set the real one
    /// over that login. Neither works: say so, and never change the password for the person.
    fn adopt_password(&self) -> Result<(), String> {
        let real = self.real_password();
        for _ in 0..20 {
            let with_real = self.db_login(&real);
            if with_real == Login::Ok {
                return Ok(());
            }
            let with_throwaway = self.db_login(pgpass::BOOTSTRAP_PASSWORD);
            if with_throwaway == Login::Ok {
                self.set_password(&real)?;
                return if self.db_login(&real) == Login::Ok {
                    log::info!("the database password was set");
                    Ok(())
                } else {
                    Err("The database did not take its password. See database.log.".into())
                };
            }
            if with_real == Login::Denied && with_throwaway == Login::Denied {
                return Err(
                    "The database refused the password NVX Ancile saved for it. The saved password and the database no longer match, so NVX Ancile changed neither. See database.log."
                        .into(),
                );
            }
            thread::sleep(Duration::from_millis(500));
        }
        Err("The database did not accept a login within 10 s. See database.log.".into())
    }

    /// `ALTER ROLE`, sent on stdin over the throwaway login, so the statement is in no argument list.
    fn set_password(&self, real: &str) -> Result<(), String> {
        use std::io::Write;
        let args = pgpass::psql_args(
            &self.pg_instance,
            "ancile",
            self.layout.ports.postgres,
            "postgres",
            &["-f", "-"],
        );
        let mut child = quiet(Command::new(self.pg0()))
            .args(&args)
            .env("PGPASSWORD", pgpass::BOOTSTRAP_PASSWORD)
            .env("PGCONNECT_TIMEOUT", "5")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("The database password could not be set: {e}"))?;
        self.adopt(&child);
        if let Some(mut stdin) = child.stdin.take() {
            let sql = pgpass::alter_role_sql("ancile", real);
            stdin
                .write_all(sql.as_bytes())
                .map_err(|e| format!("The database password could not be set: {e}"))?;
        }
        let status = child.wait().map_err(|e| e.to_string())?;
        if status.success() {
            Ok(())
        } else {
            Err("The database password could not be set. See database.log.".into())
        }
    }

    fn stop_database(&self) {
        let _ = quiet(Command::new(self.pg0()))
            .args(["stop", "--name", &self.pg_instance])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }

    // ---- Services -------------------------------------------------------------

    fn python(&self) -> PathBuf {
        self.code().knowledge_python
    }

    /// The lab's whole environment, as `agentEnv()` builds it in development
    /// (scripts/runtime.mjs): its own server password, a gateway token that
    /// can only ask Core for model calls, the injected config, its state
    /// folders, and the engine's phone-home features switched off. No
    /// service token, database URL or provider key.
    fn lab_env(&self) -> BTreeMap<String, String> {
        lab_env_for(&self.env, &self.layout.data, self.layout.ports.core)
    }

    fn node(&self) -> PathBuf {
        self.layout.sidecar(&format!("node/{}", exe("node")))
    }

    fn specs(&self) -> Vec<Spec> {
        let p = &self.layout.ports;
        let code = self.code();
        let followed = self.followed();
        let mut out = vec![Spec {
            name: "knowledge",
            program: self.python(),
            args: [
                "-m",
                "uvicorn",
                "ancile_knowledge.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                &p.knowledge.to_string(),
                "--no-access-log",
            ]
            .iter()
            .map(|s| s.to_string())
            .collect(),
            cwd: code.knowledge_dir.clone(),
            ready: Some(format!("http://127.0.0.1:{}/ready", p.knowledge)),
            isolated: None,
        }];
        if self.env.contains_key("CONTROLLER_URL") {
            out.push(Spec {
                name: "controller",
                program: self.node(),
                args: vec!["dist/main.js".into()],
                cwd: code.controller_dir.clone(),
                ready: Some(format!("http://127.0.0.1:{}/ready", p.controller)),
                isolated: None,
            });
        }
        if self.env.contains_key("AGENT_ENGINE_URL") {
            // A followed checkout's lab runs from its source with Bun, as `pnpm start` runs it, when Bun and
            // the lab's packages are there; otherwise the installed lab stays.
            let from_source = followed.as_ref().and_then(|f| f.lab.clone());
            let (program, args, cwd) = match from_source {
                Some(lab) => (
                    lab.program,
                    vec!["run".to_string(), "./src/index.ts".into(), "serve".into()],
                    lab.dir,
                ),
                None => (
                    self.layout.sidecar(&format!("lab/{}", exe("ancile-lab"))),
                    vec!["serve".to_string()],
                    self.layout.data.clone(),
                ),
            };
            let mut args = args;
            args.extend([
                "--port".to_string(),
                p.lab.to_string(),
                "--hostname".into(),
                "127.0.0.1".into(),
            ]);
            out.push(Spec {
                name: "lab",
                program,
                args,
                cwd,
                ready: None,
                isolated: Some(self.lab_env()),
            });
        }
        out.push(Spec {
            name: "core",
            program: self.node(),
            args: vec!["--enable-source-maps".into(), "dist/main.js".into()],
            cwd: code.core_dir.clone(),
            ready: Some(format!("http://127.0.0.1:{}/ready", p.core)),
            isolated: None,
        });
        out
    }

    fn spawn(&self, spec: &Spec) -> Result<(), String> {
        let mut cmd = self.command(&spec.program, &spec.args, &spec.cwd, spec.name);
        // Core alone is handed the licence tokens, from the keychain, as it is handed the other secrets.
        if spec.name == "core" {
            cmd.envs(crate::secrets::read_licence(
                &crate::secrets::Keychain::new(&self.profile),
            ));
        }
        if let Some(own) = &spec.isolated {
            cmd.env_clear();
            cmd.envs(isolated_env(|k| std::env::var(k).ok(), own));
        }
        // Core is handed the secret that pairs this app's own window on its standard input (never in a file, an
        // argument or the environment), each time it is started.
        let hands_secret = spec.name == "core";
        if hands_secret {
            open_host_pipe(&mut cmd);
        }
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("{} could not start: {e}", spec.name))?;
        if hands_secret {
            if let Some(mut stdin) = child.stdin.take() {
                if let Err(e) = crate::host_secret::feed(&mut stdin, crate::host_secret::secret()) {
                    // The window then cannot pair itself; it says so, and the person can use `pnpm pair`.
                    log::warn!("could not hand Core the window's pairing secret: {e}");
                }
            }
        }
        self.adopt(&child);
        self.children.lock().unwrap().insert(spec.name, child);
        Ok(())
    }

    fn start_service(self: &Arc<Self>, spec: Spec) -> Result<(), String> {
        self.update(Some(spec.name), Some(State::Starting), None, None);
        self.spawn(&spec)?;
        if let Some(url) = &spec.ready {
            if !self.wait_ready(url) {
                self.update(Some(spec.name), Some(State::Failed), None, None);
                return Err(format!(
                    "{} did not become ready. See {}.log.",
                    spec.name, spec.name
                ));
            }
        }
        self.update(Some(spec.name), Some(State::Ready), None, None);
        self.watch(spec);
        Ok(())
    }

    /// Restart a service that exits, with backoff, until the app quits.
    fn watch(self: &Arc<Self>, spec: Spec) {
        let me = Arc::clone(self);
        let generation = self.generation.load(Ordering::SeqCst);
        thread::spawn(move || {
            let mut exits: Vec<Instant> = Vec::new();
            loop {
                thread::sleep(Duration::from_millis(500));
                if me.shutting.load(Ordering::SeqCst) {
                    return;
                }
                // Every service is being started again: a new watcher takes over.
                if me.generation.load(Ordering::SeqCst) != generation {
                    return;
                }
                let exited = {
                    let mut kids = me.children.lock().unwrap();
                    match kids.get_mut(spec.name) {
                        Some(c) => match c.try_wait() {
                            Ok(Some(status)) => Some(status.code()),
                            _ => None,
                        },
                        None => Some(None),
                    }
                };
                let Some(code) = exited else {
                    continue;
                };
                if spec.name == "core" && code == Some(RESTART_ALL_EXIT) {
                    me.restart_services();
                    return;
                }
                let now = Instant::now();
                exits.retain(|t| now.duration_since(*t) < EXIT_WINDOW);
                exits.push(now);
                log::warn!(
                    "{} exited ({} in the last two minutes)",
                    spec.name,
                    exits.len()
                );
                if exits.len() >= MAX_EXITS {
                    me.update(
                        Some(spec.name),
                        Some(State::Failed),
                        Some("A service keeps stopping"),
                        Some(Some(format!(
                            "{} stopped {} times in two minutes. Its log is in {}.",
                            spec.name,
                            MAX_EXITS,
                            me.layout.logs.display()
                        ))),
                    );
                    return;
                }
                let wait = Duration::from_secs((1u64 << (exits.len() - 1)).min(30));
                let restarting = format!("Restarting {}", spec.name);
                me.update(
                    Some(spec.name),
                    Some(State::Restarting),
                    Some(&restarting),
                    None,
                );
                thread::sleep(wait);
                if me.shutting.load(Ordering::SeqCst) {
                    return;
                }
                if me.spawn(&spec).is_ok() {
                    let ok = spec
                        .ready
                        .as_deref()
                        .map(|u| me.wait_ready(u))
                        .unwrap_or(true);
                    let (state, message) = if ok {
                        (State::Ready, "Ready")
                    } else {
                        (State::Failed, "A service did not come back")
                    };
                    me.update(Some(spec.name), Some(state), Some(message), None);
                }
            }
        });
    }

    /// Start everything in order. Returns when Core is ready, or why not.
    pub fn start_all(self: &Arc<Self>) -> Result<(), String> {
        let missing = |me: &Arc<Self>| {
            let msg = "This copy of NVX Ancile is missing its services";
            me.update(
                None,
                None,
                Some(msg),
                Some(Some("Reinstall NVX Ancile. If you built it yourself, run `pnpm --filter @nvx/ancile-desktop sidecars` first.".into())),
            );
            Err(msg.to_string())
        };
        if !self.pg0().exists() || !self.node().exists() {
            return missing(self);
        }
        // FC1: where the code comes from (the bundle, or a followed checkout, rebuilt where it is older than
        // its sources), before the database starts, because the database's set-up file is the code's too.
        let prepared = self.follow_prepare();
        if self.is_shutting() {
            return Err("NVX Ancile was closed while it was starting".into());
        }
        if !self.python().exists() {
            return missing(self);
        }
        let fail = |me: &Arc<Self>, e: String| {
            me.update(
                None,
                None,
                Some("NVX Ancile could not start"),
                Some(Some(format!("{e} Logs: {}", me.layout.logs.display()))),
            );
            e
        };
        self.start_database().map_err(|e| fail(self, e))?;
        // PG1: Postgres is a daemon pg0 started, not a child, so the per-service watcher never sees it die.
        crate::dbwatch::spawn(self);
        // The installed code on data the checkout may have migrated: look before anything starts.
        if prepared.guard && self.followed().is_none() {
            self.follow_guard(&prepared)?;
        }
        follow::write_status(&self.layout.data, &prepared.status);
        self.start_services().map_err(|e| fail(self, e))?;
        self.settle();
        Ok(())
    }

    /// Core is open: the headline says what is left to warm up or did not start, and a
    /// hint set by a failed service stays.
    fn settle(&self) {
        let st = self.status();
        let any_failed = st.services.iter().any(|s| s.state == State::Failed);
        let message = summary(&st.services);
        self.update(
            None,
            None,
            Some(&message),
            if any_failed { None } else { Some(None) },
        );
    }

    /// Core's preflight: refuse a database a newer NVX Ancile wrote, check
    /// the disk, and back up before anything migrates (Knowledge's
    /// migrations run next). False when Core must show its start-up screen.
    fn preflight(&self) -> bool {
        self.update(None, None, Some("Checking your data"), None);
        let ok = self.run_once(
            &self.node(),
            &[
                "--enable-source-maps".into(),
                "dist/main.js".into(),
                "--preflight".into(),
            ],
            &self.code().core_dir,
            "core",
            PREFLIGHT_TIMEOUT,
        );
        if let Err(e) = &ok {
            log::warn!("preflight stopped ({e}): starting Core alone to show why");
        }
        ok.is_ok()
    }

    /// Everything after the database: the preflight, Knowledge's migrations,
    /// then each service. When the preflight stops (a newer database, a
    /// failed backup, a full disk) only Core starts, to show why and offer
    /// what can be done; nothing else touches the database.
    fn start_services(self: &Arc<Self>) -> Result<(), String> {
        let safe = self.preflight();
        if !safe {
            for name in ["knowledge", "controller", "lab"] {
                self.update(Some(name), Some(State::Stopped), None, None);
            }
            let core = self
                .specs()
                .into_iter()
                .find(|s| s.name == "core")
                .ok_or_else(|| "Core is missing from this copy of NVX Ancile.".to_string())?;
            self.update(None, None, Some("Starting Core"), None);
            return self.start_service(core);
        }

        // Every service starts at once, each in a lane of its own. The window
        // waits for Core only; Knowledge, the Controller and the lab warm up
        // beside it and the status bar says so (P6).
        let specs = self.specs();
        let names: Vec<&'static str> = specs.iter().map(|s| s.name).collect();
        let plan = lanes(&names);
        self.update(None, None, Some("Starting Core"), None);
        let mut core = None;
        for spec in specs {
            let lane = plan
                .iter()
                .find(|l| l.service == spec.name)
                .cloned()
                .expect("every spec has a lane");
            if !lane.optional {
                core = Some(spec);
                continue;
            }
            let me = Arc::clone(self);
            thread::spawn(move || me.run_lane(spec, lane));
        }
        let core =
            core.ok_or_else(|| "Core is missing from this copy of NVX Ancile.".to_string())?;
        self.start_service(core)
    }

    /// One service that does not hold the window up: its migrations (Knowledge), then
    /// the service itself. A failure is told in words and leaves the rest running.
    fn run_lane(self: &Arc<Self>, spec: Spec, lane: Lane) {
        let name = spec.name;
        let logs = self.layout.logs.display().to_string();
        let failed = |me: &Arc<Self>, what: &str, e: &str| {
            log::warn!("{name}: {e}");
            me.update(
                Some(name),
                Some(State::Failed),
                None,
                Some(Some(format!("{what} Its log is in {logs}."))),
            );
        };
        if lane.migrate_first {
            self.update(Some(name), Some(State::Starting), None, None);
            let migrate = self.run_once(
                &self.python(),
                &[
                    "-m".into(),
                    "alembic".into(),
                    "upgrade".into(),
                    "head".into(),
                ],
                &self.code().knowledge_dir,
                "knowledge",
                Duration::from_secs(180),
            );
            if let Err(e) = migrate {
                failed(self, "The sources database could not be prepared.", &e);
                return;
            }
        }
        if let Err(e) = self.start_service(spec) {
            failed(self, "This service did not start.", &e);
        }
    }

    /// Core asked for every service to start again (RESTART_ALL_EXIT: after
    /// a backup was restored, or "Try again" on its start-up screen). The
    /// database stays up; everything else stops, then starts in order.
    fn restart_services(self: &Arc<Self>) {
        log::info!("Core asked for every service to start again");
        self.generation.fetch_add(1, Ordering::SeqCst);
        {
            let mut kids = self.children.lock().unwrap();
            let names: Vec<&'static str> =
                kids.keys().copied().filter(|n| *n != "pg0-start").collect();
            for n in names {
                if let Some(mut child) = kids.remove(n) {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
        }
        for name in ["knowledge", "controller", "lab", "core"] {
            self.update(
                Some(name),
                Some(State::Waiting),
                Some("Starting again"),
                None,
            );
        }
        let me = Arc::clone(self);
        thread::spawn(move || match me.start_services() {
            Ok(()) => {
                me.settle();
                crate::reload_main(&me.app);
            }
            Err(e) => me.update(
                None,
                None,
                Some("NVX Ancile could not start"),
                Some(Some(format!("{e} Logs: {}", me.layout.logs.display()))),
            ),
        });
    }

    /// Stop everything: services first, then Postgres, cleanly.
    pub fn shutdown(&self) {
        if self.shutting.swap(true, Ordering::SeqCst) {
            return;
        }
        log::info!("stopping services");
        let pg0_start = {
            let mut kids = self.children.lock().unwrap();
            let pg0_start = kids.remove("pg0-start");
            for (_, child) in kids.iter_mut() {
                let _ = child.kill();
                let _ = child.wait();
            }
            kids.clear();
            pg0_start
        };
        // Postgres gets a clean shutdown; only then is pg0's own process reaped.
        self.stop_database();
        if let Some(mut c) = pg0_start {
            if !matches!(c.try_wait(), Ok(Some(_))) {
                let _ = c.kill();
            }
            let _ = c.wait();
        }
        // DR1: every service is stopped and Postgres is closed cleanly: say so, so the next start knows
        // the stop was a normal one (Core reads and removes this file; a crash leaves none).
        write_clean_exit(&self.layout.data);
        self.update(None, None, Some("Stopped"), None);
    }
}

/// The file Core's `system/recovery.ts` looks for at start. Its absence means the last stop was not clean.
pub const CLEAN_EXIT_FILE: &str = "clean-exit";

/// Say that this quit was a normal one. A failure is only logged: the next start then reads the stop as
/// unclean, which costs a quiet look at what was recovered and never data.
pub fn write_clean_exit(data: &std::path::Path) {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Err(e) = std::fs::create_dir_all(data)
        .and_then(|_| std::fs::write(data.join(CLEAN_EXIT_FILE), format!("{stamp}\n")))
    {
        log::warn!("could not write the clean-exit marker: {e}");
    }
}

#[cfg(windows)]
fn kill_on_close_job() -> Option<win32job::Job> {
    let job = win32job::Job::create().ok()?;
    let mut info = job.query_extended_limit_info().ok()?;
    info.limit_kill_on_job_close();
    job.set_extended_limit_info(&info).ok()?;
    Some(job)
}

/// The lab's environment from the services' one (see `Supervisor::lab_env`).
/// Core's hosted MCP tools reach the lab as one remote server, `ancile` at
/// Core's /mcp/lab, behind the gateway token the lab already holds; no MCP
/// server's secrets ever enter this environment.
fn lab_env_for(
    env: &BTreeMap<String, String>,
    data: &std::path::Path,
    core_port: u16,
) -> BTreeMap<String, String> {
    let get = |k: &str| env.get(k).cloned().unwrap_or_default();
    let base = data.join("agent");
    let core = format!("http://127.0.0.1:{core_port}");
    let config = serde_json::json!({
        "$schema": "https://opencode.ai/config.json",
        "provider": {
            "ancile": {
                "npm": "@ai-sdk/openai-compatible",
                "name": "NVX Ancile",
                "options": {
                    "baseURL": format!("{core}/internal/v1/openai"),
                    "apiKey": "{env:ANCILE_GATEWAY_TOKEN}"
                },
                "models": {
                    "ancile": {
                        "name": "Ancile routing",
                        "tool_call": true,
                        "limit": { "context": 200000, "output": 32000 }
                    }
                }
            }
        },
        "enabled_providers": ["ancile"],
        "model": "ancile/ancile",
        "small_model": "ancile/ancile",
        "share": "disabled",
        "autoupdate": false,
        "snapshot": true,
        "mcp": {
            "ancile": {
                "type": "remote",
                "url": format!("{core}/mcp/lab"),
                "headers": { "Authorization": "Bearer {env:ANCILE_GATEWAY_TOKEN}" },
                "oauth": false,
                "enabled": true
            }
        },
        "permission": {
            "*": "ask",
            "question": "deny",
            "skill": "deny",
            "todowrite": "allow",
            "task": "allow",
            "lsp": "allow"
        }
    });
    let mut e = BTreeMap::new();
    let dir = |sub: &str| base.join(sub).display().to_string();
    e.insert("OPENCODE_SERVER_PASSWORD".into(), get("AGENT_ENGINE_TOKEN"));
    e.insert("ANCILE_GATEWAY_TOKEN".into(), get("AGENT_GATEWAY_TOKEN"));
    e.insert("OPENCODE_CONFIG_CONTENT".into(), config.to_string());
    e.insert("OPENCODE_DISABLE_PROJECT_CONFIG".into(), "1".into());
    e.insert("XDG_DATA_HOME".into(), dir("data"));
    e.insert("XDG_CONFIG_HOME".into(), dir("config"));
    e.insert("XDG_CACHE_HOME".into(), dir("cache"));
    e.insert("XDG_STATE_HOME".into(), dir("state"));
    for flag in [
        "OPENCODE_DISABLE_AUTOUPDATE",
        "OPENCODE_DISABLE_SHARE",
        "OPENCODE_DISABLE_MODELS_FETCH",
        "OPENCODE_DISABLE_CLAUDE_CODE",
        "OPENCODE_DISABLE_CLAUDE_CODE_PROMPT",
        "OPENCODE_DISABLE_CLAUDE_CODE_SKILLS",
        "OPENCODE_DISABLE_EXTERNAL_SKILLS",
        "OPENCODE_DISABLE_DEFAULT_PLUGINS",
        "OPENCODE_DISABLE_EMBEDDED_WEB_UI",
        "OPENCODE_DISABLE_LSP_DOWNLOAD",
        // Patch 7 (vendor/opencode/PATCHES.md): no plugin or tool file from a config folder runs inside the engine.
        "OPENCODE_PURE",
        // Patch 8: config comes from OPENCODE_CONFIG_CONTENT alone, never from a file an agent could write.
        "OPENCODE_CONFIG_LOCKED",
    ] {
        e.insert(flag.into(), "1".into());
    }
    e
}

#[cfg(test)]
mod ready_tests {
    use super::*;

    fn svc(name: &'static str, state: State) -> ServiceStatus {
        ServiceStatus { name, state }
    }

    #[test]
    fn core_alone_on_its_start_up_screen_counts_as_ready() {
        // The preflight stopped (a newer database): only Core runs, to say why.
        assert!(all_ready(&[
            svc("database", State::Ready),
            svc("knowledge", State::Stopped),
            svc("core", State::Ready),
        ]));
        assert!(!all_ready(&[
            svc("database", State::Ready),
            svc("knowledge", State::Ready),
            svc("core", State::Starting),
        ]));
        assert!(!all_ready(&[
            svc("database", State::Ready),
            svc("knowledge", State::Failed),
            svc("core", State::Ready),
        ]));
        assert!(!all_ready(&[svc("database", State::Stopped)]));
    }

    #[test]
    fn the_window_opens_when_core_is_ready_whatever_else_is_warming() {
        let mut v = vec![
            svc("database", State::Ready),
            svc("knowledge", State::Starting),
            svc("controller", State::Waiting),
            svc("core", State::Starting),
        ];
        assert!(!core_ready(&v), "Core still starting");
        v[3].state = State::Ready;
        assert!(core_ready(&v), "open now");
        assert!(!all_ready(&v), "but not everything is up");
        assert_eq!(warming(&v), vec!["sources and search", "GPU nodes"]);
        assert_eq!(
            summary(&v),
            "Ready. Warming up: sources and search, GPU nodes"
        );
        v[1].state = State::Ready;
        v[2].state = State::Ready;
        assert!(warming(&v).is_empty());
        assert_eq!(summary(&v), "Ready");
    }

    #[test]
    fn nothing_is_warming_before_core_opens() {
        let v = vec![
            svc("database", State::Ready),
            svc("knowledge", State::Starting),
            svc("core", State::Starting),
        ];
        assert!(warming(&v).is_empty());
        assert!(!core_ready(&[
            svc("database", State::Failed),
            svc("core", State::Ready)
        ]));
    }

    #[test]
    fn a_database_being_started_again_after_it_died_is_said_as_warming() {
        // PG1: Core is open, Postgres died, and the watch is starting it again.
        let v = vec![
            svc("database", State::Restarting),
            svc("knowledge", State::Ready),
            svc("core", State::Ready),
        ];
        assert!(core_ready(&v), "the window stays open");
        assert_eq!(warming(&v), vec!["the database"]);
        assert_eq!(summary(&v), "Ready. Warming up: the database");
        // When it cannot be started, that is a failure, said as one.
        let mut f = v.clone();
        f[0].state = State::Failed;
        assert!(warming(&f).is_empty());
        assert_eq!(summary(&f), "Ready, but the database did not start");
    }

    #[test]
    fn knowledge_failing_while_core_works_leaves_the_app_open_and_says_so() {
        let v = vec![
            svc("database", State::Ready),
            svc("knowledge", State::Failed),
            svc("core", State::Ready),
        ];
        assert!(core_ready(&v));
        assert!(!all_ready(&v));
        assert_eq!(summary(&v), "Ready, but sources and search did not start");
        assert!(warming(&v).is_empty(), "a failed service is not warming");
    }

    #[test]
    fn every_service_has_a_lane_and_only_core_holds_the_window() {
        let l = lanes(&["knowledge", "controller", "lab", "core"]);
        assert_eq!(l.len(), 4);
        assert!(l
            .iter()
            .find(|x| x.service == "core")
            .is_some_and(|c| !c.optional && !c.migrate_first));
        assert!(l.iter().filter(|x| x.service != "core").all(|x| x.optional));
        // Only Knowledge has migrations to run first, and they run in its own lane,
        // beside Core, not in front of it.
        assert_eq!(
            l.iter()
                .filter(|x| x.migrate_first)
                .map(|x| x.service)
                .collect::<Vec<_>>(),
            vec!["knowledge"]
        );
        assert_eq!(
            lanes(&["core"]).len(),
            1,
            "without the optional services Core is alone"
        );
    }

    #[test]
    fn the_restart_code_matches_core() {
        // services/core/src/system/startup.ts RESTART_ALL_EXIT
        assert_eq!(RESTART_ALL_EXIT, 75);
    }

    #[test]
    fn a_normal_quit_leaves_the_marker_core_looks_for() {
        // services/core/src/system/recovery.ts CLEAN_EXIT_FILE
        assert_eq!(CLEAN_EXIT_FILE, "clean-exit");
        let dir = std::env::temp_dir().join(format!("ancile-clean-exit-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        write_clean_exit(&dir);
        assert!(dir.join(CLEAN_EXIT_FILE).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod lab_tests {
    use super::*;

    #[test]
    fn the_lab_sees_none_of_the_services_secrets() {
        let mut env = BTreeMap::new();
        for (k, v) in [
            ("ANCILE_SERVICE_TOKEN", "svc"),
            ("ANCILE_SECRET_KEY", "key"),
            ("DATABASE_URL", "postgres://x"),
            ("CONTROLLER_TOKEN", "ctl"),
            ("CONTROLLER_NODE_TOKEN", "node"),
            ("POSTGRES_PASSWORD", "pg"),
            ("AGENT_ENGINE_TOKEN", "engine"),
            ("AGENT_GATEWAY_TOKEN", "gateway"),
        ] {
            env.insert(k.to_string(), v.to_string());
        }
        let lab = lab_env_for(&env, std::path::Path::new("/data"), 7700);
        let all: String = lab.values().cloned().collect::<Vec<_>>().join(
            "
",
        );
        for secret in ["svc", "key", "postgres://x", "ctl", "node", "pg"] {
            assert!(!lab.values().any(|v| v == secret), "{secret} leaked");
        }
        assert!(!all.contains("postgres://"));
        assert_eq!(lab["OPENCODE_SERVER_PASSWORD"], "engine");
        assert_eq!(lab["ANCILE_GATEWAY_TOKEN"], "gateway");
        assert!(lab["OPENCODE_CONFIG_CONTENT"].contains("http://127.0.0.1:7700/internal/v1/openai"));
        let config: serde_json::Value =
            serde_json::from_str(&lab["OPENCODE_CONFIG_CONTENT"]).expect("config is JSON");
        assert_eq!(
            config["mcp"]["ancile"]["url"],
            "http://127.0.0.1:7700/mcp/lab"
        );
        assert_eq!(
            config["mcp"]["ancile"]["headers"]["Authorization"],
            "Bearer {env:ANCILE_GATEWAY_TOKEN}"
        );
        assert!(
            !lab["OPENCODE_CONFIG_CONTENT"].contains("gateway"),
            "token inlined in config"
        );
        assert_eq!(lab["OPENCODE_DISABLE_AUTOUPDATE"], "1");
        assert_eq!(lab["OPENCODE_PURE"], "1");
        assert_eq!(lab["OPENCODE_CONFIG_LOCKED"], "1");
    }

    #[test]
    fn the_lab_holds_exactly_two_secrets_the_engine_needs_itself() {
        let mut env = BTreeMap::new();
        env.insert("AGENT_ENGINE_TOKEN".to_string(), "engine".to_string());
        env.insert("AGENT_GATEWAY_TOKEN".to_string(), "gateway".to_string());
        let lab = lab_env_for(&env, std::path::Path::new("/data"), 7700);
        let mut secret_shaped: Vec<&str> = lab
            .keys()
            .map(|k| k.as_str())
            .filter(|k| looks_like_secret(k))
            .collect();
        secret_shaped.sort();
        // Its own server password and the gateway token: nothing else in its environment may look like a
        // credential, so a new name has to be a deliberate change to this test.
        assert_eq!(
            secret_shaped,
            vec!["ANCILE_GATEWAY_TOKEN", "OPENCODE_SERVER_PASSWORD"]
        );
    }

    #[test]
    fn the_lab_is_built_from_nothing_and_takes_no_secret_from_the_apps_environment() {
        // What the app's own environment holds: the basics, and every secret the services have.
        let app: BTreeMap<&str, &str> = [
            ("PATH", "/bin"),
            ("USERPROFILE", "/home/t"),
            ("TEMP", "/tmp"),
            ("ANCILE_SERVICE_TOKEN", "svc"),
            ("ANCILE_SECRET_KEY", "key"),
            ("DATABASE_URL", "postgres://x"),
            ("CONTROLLER_TOKEN", "ctl"),
            ("POSTGRES_PASSWORD", "pg"),
            ("OPENAI_API_KEY", "provider"),
            ("GITHUB_TOKEN", "forge"),
            ("OPENCODE_SERVER_PASSWORD", "from-the-app"),
        ]
        .into_iter()
        .collect();
        let mut own = BTreeMap::new();
        own.insert("OPENCODE_SERVER_PASSWORD".to_string(), "engine".to_string());
        own.insert("ANCILE_GATEWAY_TOKEN".to_string(), "gateway".to_string());
        let env = isolated_env(|k| app.get(k).map(|v| v.to_string()), &own);
        assert_eq!(env["PATH"], "/bin");
        assert_eq!(env["USERPROFILE"], "/home/t");
        assert_eq!(env["TEMP"], "/tmp");
        // Only the lab's own two, with the lab's own values.
        assert_eq!(env["OPENCODE_SERVER_PASSWORD"], "engine");
        assert_eq!(env["ANCILE_GATEWAY_TOKEN"], "gateway");
        for k in [
            "ANCILE_SERVICE_TOKEN",
            "ANCILE_SECRET_KEY",
            "DATABASE_URL",
            "CONTROLLER_TOKEN",
            "POSTGRES_PASSWORD",
            "OPENAI_API_KEY",
            "GITHUB_TOKEN",
        ] {
            assert!(!env.contains_key(k), "{k} reached the lab");
        }
        for leaked in [
            "svc",
            "key",
            "postgres://x",
            "ctl",
            "pg",
            "provider",
            "forge",
            "from-the-app",
        ] {
            assert!(
                !env.values().any(|v| v == leaked),
                "{leaked} reached the lab"
            );
        }
    }

    #[test]
    fn no_name_the_lab_may_take_from_the_app_looks_like_a_secret() {
        for k in SYSTEM_ENV {
            assert!(!looks_like_secret(k), "{k} looks like a secret");
        }
    }

    #[test]
    fn what_looks_like_a_secret_matches_core() {
        for k in [
            "ANCILE_SERVICE_TOKEN",
            "NVX_TIER",
            "DATABASE_URL",
            "PGPASSWORD",
            "PGHOST",
            "POSTGRES_USER",
            "CONTROLLER_NODE_TOKEN",
            "AGENT_GATEWAY_TOKEN",
            "OPENCODE_SERVER_PASSWORD",
            "OPENCODE_SERVER_USERNAME",
            "OPENAI_API_KEY",
            "anthropic_auth_token",
            "GITHUB_TOKEN",
            "AWS_SECRET_ACCESS_KEY",
            "MY_SERVICE_KEY",
            "GIT_SSH_PASSWORD",
        ] {
            assert!(looks_like_secret(k), "{k} should look like a secret");
        }
        for k in [
            "PATH",
            "Path",
            "USERPROFILE",
            "TEMP",
            "LANG",
            "NODE_EXTRA_CA_CERTS",
            "OPENCODE_CONFIG_CONTENT",
            "OPENCODE_DISABLE_AUTOUPDATE",
            "XDG_DATA_HOME",
            "HTTPS_PROXY",
        ] {
            assert!(!looks_like_secret(k), "{k} should not look like a secret");
        }
    }
}

#[cfg(test)]
mod host_pipe_tests {
    use super::*;

    #[test]
    fn core_is_told_a_line_is_coming_and_the_secret_is_in_no_variable_and_no_argument() {
        let mut cmd = Command::new("core");
        open_host_pipe(&mut cmd);
        let flagged = cmd
            .get_envs()
            .any(|(k, v)| k == "ANCILE_HOST_PIPE" && v == Some(std::ffi::OsStr::new("1")));
        assert!(flagged, "Core is not told to read its pipe");
        let secret = crate::host_secret::secret();
        assert!(
            !cmd.get_envs()
                .any(|(_, v)| v.is_some_and(|v| v.to_string_lossy().contains(secret))),
            "the secret is in an environment variable"
        );
        assert!(!cmd.get_args().any(|a| a.to_string_lossy().contains(secret)));
    }

    #[test]
    fn only_core_is_handed_the_secret_and_it_is_not_in_the_names_services_get() {
        // The supervisor writes the secret to Core's pipe and to no other service's.
        let src = include_str!("supervisor.rs");
        let code = src.split("#[cfg(test)]").next().unwrap();
        assert!(code.contains(r#"let hands_secret = spec.name == "core";"#));
        assert_eq!(code.matches("host_secret::feed(").count(), 1);
        // And the lab's environment, built from nothing, never names it.
        assert!(!code.contains("HOST_SECRET"));
    }

    #[test]
    fn the_secret_is_not_one_of_the_names_the_lab_may_take() {
        // ANCILE_HOST_PIPE is a flag and looks like a secret by name, so it is never forwarded to the lab either.
        assert!(looks_like_secret("ANCILE_HOST_PIPE"));
        assert!(!SYSTEM_ENV.contains(&"ANCILE_HOST_PIPE"));
    }
}

/// A short helper command (pg0 info, pg0 stop) runs with no console window on Windows: without
/// this flag each call flashes a terminal on screen while NVX Ancile starts or quits.
pub(crate) fn quiet(mut cmd: Command) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}
