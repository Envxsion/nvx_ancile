// ------------------------------------------------------------------
//  Title    |  Database watch
//  Ref      |  PG1 (beta readiness, resilience) Â· supervisor.rs
//  ID       |  desktop
// ------------------------------------------------------------------
//  Purpose  |  Postgres can die under the app: antivirus ends it, the
//           |  computer runs out of memory, the disk fills. pg0 starts
//           |  it as a daemon the supervisor does not own, so the
//           |  supervisor's per-service watcher never saw it, and Core
//           |  kept failing until the person quit and came back. This
//           |  watches it, starts it again, and says plainly when it
//           |  cannot.
//  How      |  Every 2 s the port is tried. Two misses in a row mean
//           |  it is down. Then, in order:
//           |  - the log text written since it was last seen up (never
//           |    older text: an old line must not read as today's) and
//           |    the free space on the data drive decide why;
//           |  - damaged files (a bad checkpoint record, pg_control or a
//           |    page): stop, change nothing, point to the backups;
//           |  - a full disk (less than 512 MB free): say how much room
//           |    is needed, do not restart, look at the space every 15 s
//           |    and start it again by itself once there is room;
//           |  - anything else: start it again after 1, 2, 4, 8, 16, 30 s.
//           |    Six attempts in a row, with fewer than two minutes up
//           |    between them, and it is left stopped with a plain
//           |    message. A database that stays up for two minutes
//           |    forgets earlier attempts.
//           |  The loop (`watch`) takes the process, the clock and the
//           |  voice as traits, so its decisions are tested with a fake
//           |  Postgres and a clock that does not wait.
//  Note     |  It never deletes, moves or rewrites a file of the
//           |  database. Starting is `Supervisor::start_database`, the
//           |  same steps as the first start (pg0, the password check,
//           |  the set-up file), all of them safe to repeat. It stands
//           |  down when the app quits.
// ------------------------------------------------------------------

use crate::supervisor::{State, Supervisor};
use std::collections::BTreeMap;
use std::io::{Read, Seek, SeekFrom};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// What the watch does and when. The defaults are the product's; a test shortens them.
#[derive(Clone, Debug)]
pub struct Policy {
    /// How often the port is tried.
    pub poll: Duration,
    /// Misses in a row before it counts as down (one slow answer is not a death).
    pub misses: u32,
    /// The wait before the first restart; it doubles each time.
    pub base: Duration,
    /// The longest wait between restarts.
    pub cap: Duration,
    /// Restart attempts in a row before it is left stopped.
    pub max_attempts: u32,
    /// Staying up this long forgets the attempts so far.
    pub stable_for: Duration,
    /// Free bytes the data drive needs for Postgres to start safely (twice Core's 256 MB reserve).
    pub min_free: u64,
    /// How often the free space is looked at while the disk is full.
    pub space_poll: Duration,
}

impl Default for Policy {
    fn default() -> Self {
        Self {
            poll: Duration::from_secs(2),
            misses: 2,
            base: Duration::from_secs(1),
            cap: Duration::from_secs(30),
            max_attempts: 6,
            stable_for: Duration::from_secs(120),
            min_free: 512 * 1024 * 1024,
            space_poll: Duration::from_secs(15),
        }
    }
}

/// The wait before restart attempt `attempt` (1 is the first): 1, 2, 4 â€¦ up to the cap.
pub fn backoff(p: &Policy, attempt: u32) -> Duration {
    let doublings = attempt.saturating_sub(1).min(20);
    p.base.saturating_mul(1u32 << doublings).min(p.cap)
}

/// Why Postgres is not there, as far as its own words and the disk say.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cause {
    DiskFull,
    Damaged,
    Unknown,
}

/// Lines in Postgres's log that mean its files are damaged. The end of the write-ahead log ("invalid record
/// length", "invalid magic number") is how every crash recovery finishes and is not in this list.
const DAMAGE_WORDS: &[&str] = &[
    "could not locate a valid checkpoint record",
    "invalid checkpoint record",
    "invalid primary checkpoint record",
    "invalid resource manager id in checkpoint record",
    "invalid page in block",
    "page verification failed",
    "could not read block",
    "unexpected data beyond eof",
    "is not a valid data directory",
];

/// What Postgres and the system say when a write finds no room.
const DISK_WORDS: &[&str] = &[
    "no space left on device",
    "there is not enough space on the disk",
    "could not extend file",
    "disk full",
];

fn says_damaged(lower: &str) -> bool {
    DAMAGE_WORDS.iter().any(|w| lower.contains(w))
        // The control file: unreadable, a wrong checksum, or not what it should be.
        || lower.lines().any(|l| {
            l.contains("pg_control")
                && ["could not", "invalid", "does not match", "corrupt"]
                    .iter()
                    .any(|w| l.contains(w))
        })
}

/// Decide why it is down. Damage is read from the log (text written since it was last up). A full disk is read
/// from the free space: a log line from before the person made room must not keep it "full". With no free-space
/// reading the log's words stand in.
pub fn classify(log: &str, free: Option<u64>, min_free: u64) -> Cause {
    let lower = log.to_lowercase();
    if says_damaged(&lower) {
        return Cause::Damaged;
    }
    match free {
        Some(f) if f < min_free => Cause::DiskFull,
        Some(_) => Cause::Unknown,
        None if DISK_WORDS.iter().any(|w| lower.contains(w)) => Cause::DiskFull,
        None => Cause::Unknown,
    }
}

/// "512 MB", "1.5 GB".
pub fn human(bytes: u64) -> String {
    const MB: u64 = 1024 * 1024;
    const GB: u64 = 1024 * MB;
    if bytes >= GB {
        format!("{:.1} GB", bytes as f64 / GB as f64)
    } else {
        format!("{} MB", bytes / MB)
    }
}

// ---- The loop ---------------------------------------------------------------

/// Postgres, as the watch sees it.
pub trait Pg {
    /// Does it answer on its port?
    fn is_up(&mut self) -> bool;
    /// Start it, and return once it answers or has failed.
    fn start(&mut self) -> Result<(), String>;
    /// Free bytes on the drive that holds its files; None when that cannot be read.
    fn free_bytes(&mut self) -> Option<u64>;
    /// Its log text written since `mark_up` last ran.
    fn new_log_text(&mut self) -> String;
    /// It is up now: what is in its logs so far is history.
    fn mark_up(&mut self);
}

pub trait Clock {
    /// Wait. False when the app is closing: stop watching.
    fn sleep(&mut self, d: Duration) -> bool;
    /// Time since the watch began.
    fn now(&self) -> Duration;
}

/// What the watch has to say.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    /// It is not answering (said once per outage).
    Down,
    Restarting {
        attempt: u32,
        wait: Duration,
    },
    /// It answers again.
    Back,
    DiskFull {
        need: u64,
        free: Option<u64>,
    },
    /// Its files look damaged: nothing was touched, and nothing more is tried.
    Damaged,
    /// Too many restarts in a row: nothing more is tried.
    GaveUp {
        attempts: u32,
        last_error: Option<String>,
    },
}

pub trait Say {
    fn say(&mut self, e: Event);
}

/// How the watch ended.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ended {
    /// The app is closing.
    Shutdown,
    Damaged,
    GaveUp,
}

pub fn watch(pg: &mut impl Pg, clock: &mut impl Clock, say: &mut impl Say, p: &Policy) -> Ended {
    let mut misses = 0u32;
    let mut attempts = 0u32;
    let mut up_since = Some(clock.now());
    let mut down = false;
    let mut told_full = false;
    let mut last_error: Option<String> = None;
    pg.mark_up();
    loop {
        if !clock.sleep(p.poll) {
            return Ended::Shutdown;
        }
        if pg.is_up() {
            misses = 0;
            if down {
                down = false;
                told_full = false;
                up_since = Some(clock.now());
                say.say(Event::Back);
            } else if let Some(since) = up_since {
                if attempts > 0 && clock.now().saturating_sub(since) >= p.stable_for {
                    attempts = 0;
                }
            }
            pg.mark_up();
            continue;
        }
        misses += 1;
        if misses < p.misses {
            continue;
        }
        if !down {
            down = true;
            up_since = None;
            say.say(Event::Down);
        }
        let free = pg.free_bytes();
        match classify(&pg.new_log_text(), free, p.min_free) {
            Cause::Damaged => {
                say.say(Event::Damaged);
                return Ended::Damaged;
            }
            Cause::DiskFull => {
                if !told_full {
                    told_full = true;
                    say.say(Event::DiskFull {
                        need: p.min_free,
                        free,
                    });
                }
                // Not a restart loop: only the space is looked at, until there is room (or it came back by itself).
                loop {
                    if !clock.sleep(p.space_poll) {
                        return Ended::Shutdown;
                    }
                    if pg.is_up() || pg.free_bytes().is_none_or(|f| f >= p.min_free) {
                        break;
                    }
                }
                if pg.is_up() {
                    continue;
                }
            }
            Cause::Unknown => {}
        }
        attempts += 1;
        if attempts > p.max_attempts {
            say.say(Event::GaveUp {
                attempts: p.max_attempts,
                last_error,
            });
            return Ended::GaveUp;
        }
        let wait = backoff(p, attempts);
        say.say(Event::Restarting {
            attempt: attempts,
            wait,
        });
        if !clock.sleep(wait) {
            return Ended::Shutdown;
        }
        match pg.start() {
            Ok(()) => last_error = None,
            Err(e) => last_error = Some(e),
        }
    }
}

// ---- Postgres's own logs ----------------------------------------------------

/// The text Postgres wrote since it was last seen up: `start.log` (what it said before its logging collector
/// took over) and every file in `log/`. Sizes are noted when it is up; later, only what came after is read.
pub struct LogTail {
    dir: PathBuf,
    seen: BTreeMap<PathBuf, u64>,
}

/// The most read from one file: a log that grew by a gigabyte is not read whole.
const MAX_READ: u64 = 256 * 1024;

impl LogTail {
    pub fn new(pg_dir: &Path) -> Self {
        Self {
            dir: pg_dir.to_path_buf(),
            seen: BTreeMap::new(),
        }
    }

    fn files(&self) -> Vec<(PathBuf, u64)> {
        let mut out = Vec::new();
        let mut add = |p: PathBuf| {
            if let Ok(m) = std::fs::metadata(&p) {
                if m.is_file() {
                    out.push((p, m.len()));
                }
            }
        };
        add(self.dir.join("start.log"));
        if let Ok(rd) = std::fs::read_dir(self.dir.join("log")) {
            let mut names: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
            names.sort();
            for p in names {
                add(p);
            }
        }
        out
    }

    /// It is up: what is in the logs now is history.
    pub fn mark(&mut self) {
        self.seen = self.files().into_iter().collect();
    }

    /// What was written since `mark`, oldest file first.
    pub fn since_mark(&self) -> String {
        let mut text = String::new();
        for (path, len) in self.files() {
            let from = self.seen.get(&path).copied().unwrap_or(0);
            if len <= from {
                continue;
            }
            let from = from.max(len.saturating_sub(MAX_READ));
            if let Ok(mut f) = std::fs::File::open(&path) {
                let mut buf = Vec::new();
                if f.seek(SeekFrom::Start(from)).is_ok()
                    && f.take(MAX_READ).read_to_end(&mut buf).is_ok()
                {
                    text.push_str(&String::from_utf8_lossy(&buf));
                    text.push('\n');
                }
            }
        }
        text
    }
}

// ---- The disk ---------------------------------------------------------------

/// Free bytes on the drive that holds `path` (what this person may use, quota included).
#[cfg(windows)]
pub fn free_bytes(path: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut available: u64 = 0;
    // SAFETY: `wide` is NUL-terminated and outlives the call, `available` is a valid out pointer, and the two
    // optional out pointers are null, which the function allows.
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut available,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    (ok != 0).then_some(available)
}

/// Free bytes on the drive that holds `path`: the "Available" column of `df -Pk` (POSIX).
#[cfg(not(windows))]
pub fn free_bytes(path: &Path) -> Option<u64> {
    let out = std::process::Command::new("df")
        .arg("-Pk")
        .arg(path)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    parse_df(&String::from_utf8_lossy(&out.stdout))
}

/// The available kilobytes of `df -Pk`'s second line, as bytes.
#[cfg_attr(windows, allow(dead_code))]
pub fn parse_df(text: &str) -> Option<u64> {
    let line = text.lines().nth(1)?;
    let kb: u64 = line.split_whitespace().nth(3)?.parse().ok()?;
    kb.checked_mul(1024)
}

// ---- The real thing ---------------------------------------------------------

/// Does Postgres answer on its port?
pub fn answers(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_secs(1)).is_ok()
}

struct RealPg {
    sup: Arc<Supervisor>,
    tail: LogTail,
}

impl Pg for RealPg {
    fn is_up(&mut self) -> bool {
        answers(self.sup.layout().ports.postgres)
    }
    fn start(&mut self) -> Result<(), String> {
        self.sup.start_database()
    }
    fn free_bytes(&mut self) -> Option<u64> {
        free_bytes(&self.sup.layout().data)
    }
    fn new_log_text(&mut self) -> String {
        self.tail.since_mark()
    }
    fn mark_up(&mut self) {
        self.tail.mark();
    }
}

struct RealClock {
    sup: Arc<Supervisor>,
    began: Instant,
}

impl Clock for RealClock {
    fn sleep(&mut self, d: Duration) -> bool {
        let until = Instant::now() + d;
        while Instant::now() < until {
            if self.sup.is_shutting() {
                return false;
            }
            std::thread::sleep(Duration::from_millis(250).min(until - Instant::now()));
        }
        !self.sup.is_shutting()
    }
    fn now(&self) -> Duration {
        self.began.elapsed()
    }
}

/// What the app shows for an event: the service's state, the headline, the line under it, and whether it earns
/// a notification (only what the person has to act on).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Note {
    pub state: State,
    pub headline: String,
    pub hint: Option<String>,
    pub toast: bool,
}

/// Where the things the words point at are.
pub struct Places {
    pub backups: PathBuf,
    pub pg_dir: PathBuf,
    pub logs: PathBuf,
}

/// The plain words for an event. `None`: nothing to change on screen.
pub fn note(e: &Event, at: &Places) -> Option<Note> {
    let pg = at.pg_dir.display();
    Some(match e {
        Event::Down => Note {
            state: State::Restarting,
            headline: "The database stopped".into(),
            hint: None,
            toast: false,
        },
        Event::Restarting { attempt, .. } => Note {
            state: State::Restarting,
            headline: if *attempt == 1 {
                "Restarting the database".into()
            } else {
                format!("Restarting the database (try {attempt})")
            },
            hint: None,
            toast: false,
        },
        Event::Back => return None,
        Event::DiskFull { need, free } => Note {
            state: State::Failed,
            headline: "The disk is full".into(),
            hint: Some(format!(
                "The database stopped because the drive that holds NVX Ancile's data is full{}. It needs at least {} free to start. Free some space (empty the Recycle Bin, remove large downloads); NVX Ancile starts the database again by itself once there is room. Nothing was deleted.",
                free.map(|f| format!(" ({} free)", human(f))).unwrap_or_default(),
                human(*need),
            )),
            toast: true,
        },
        Event::Damaged => Note {
            state: State::Failed,
            headline: "The database looks damaged".into(),
            hint: Some(format!(
                "The database's own log reports damaged files, so NVX Ancile has not started it again and has not changed anything. Your backups are in {}. Restore one from Settings, Storage and history, or follow the restore runbook (docs/runbooks/restore-backup.md). Keep the folder {pg} as it is until you have.",
                at.backups.display()
            )),
            toast: true,
        },
        Event::GaveUp { attempts, .. } => Note {
            state: State::Failed,
            headline: "The database keeps stopping".into(),
            hint: Some(format!(
                "The database stopped again after {attempts} restarts, so NVX Ancile has stopped restarting it. Your data has not been changed. Quit and open NVX Ancile to try once more. If it keeps happening, security software may be ending it, or the computer may be short of memory or disk space. See {}/database.log and {pg}/log.",
                at.logs.display()
            )),
            toast: true,
        },
    })
}

struct RealSay {
    sup: Arc<Supervisor>,
    at: Places,
    /// A toast was shown for a problem the person has to act on: say when it is over.
    told: bool,
}

impl Say for RealSay {
    fn say(&mut self, e: Event) {
        log::warn!("database watch: {e:?}");
        if e == Event::Back {
            self.sup
                .update(Some("database"), Some(State::Ready), None, Some(None));
            if self.told {
                self.told = false;
                crate::notify::note(
                    self.sup.app(),
                    "The database is back",
                    "NVX Ancile started it again. Nothing was lost.",
                );
            }
            return;
        }
        let Some(n) = note(&e, &self.at) else { return };
        self.sup.update(
            Some("database"),
            Some(n.state),
            Some(&n.headline),
            Some(n.hint.clone()),
        );
        if n.toast {
            self.told = true;
            crate::notify::note(
                self.sup.app(),
                &n.headline,
                n.hint.as_deref().unwrap_or_default(),
            );
        }
    }
}

/// Start watching Postgres. Call once, after the first start succeeded.
pub fn spawn(sup: &Arc<Supervisor>) {
    let sup = Arc::clone(sup);
    std::thread::spawn(move || {
        let layout = sup.layout();
        let pg_dir = layout.data.join("pg");
        let at = Places {
            backups: layout.data.join("backups"),
            pg_dir: pg_dir.clone(),
            logs: layout.logs.clone(),
        };
        let mut pg = RealPg {
            sup: Arc::clone(&sup),
            tail: LogTail::new(&pg_dir),
        };
        let mut clock = RealClock {
            sup: Arc::clone(&sup),
            began: Instant::now(),
        };
        let mut say = RealSay {
            sup: Arc::clone(&sup),
            at,
            told: false,
        };
        let ended = watch(&mut pg, &mut clock, &mut say, &Policy::default());
        log::info!("database watch ended: {ended:?}");
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    const MB: u64 = 1024 * 1024;
    const GB: u64 = 1024 * MB;

    /// A Postgres that is scripted. It is alive or not; looks are counted from 1; it dies at the looks named in
    /// `die_at`, answers "no" once at `blip_at` without dying, and a start brings it back (or fails, as scripted).
    struct FakePg {
        alive: bool,
        looks: u32,
        die_at: BTreeSet<u32>,
        blip_at: BTreeSet<u32>,
        /// Looks after a successful start before it dies again; None: it stays up.
        relapse_after: Option<u32>,
        countdown: Option<u32>,
        /// Each start's answer, in order; once empty a start succeeds.
        starts: Vec<Result<(), String>>,
        started: u32,
        /// Free-space readings, one per call; the last repeats.
        free: Vec<Option<u64>>,
        free_calls: usize,
        log: String,
        marks: u32,
    }

    impl FakePg {
        fn new() -> Self {
            Self {
                alive: true,
                looks: 0,
                die_at: BTreeSet::new(),
                blip_at: BTreeSet::new(),
                relapse_after: None,
                countdown: None,
                starts: Vec::new(),
                started: 0,
                free: vec![Some(10 * GB)],
                free_calls: 0,
                log: String::new(),
                marks: 0,
            }
        }
        fn dies_at(mut self, looks: &[u32]) -> Self {
            self.die_at = looks.iter().copied().collect();
            self
        }
    }

    impl Pg for FakePg {
        fn is_up(&mut self) -> bool {
            self.looks += 1;
            if self.die_at.contains(&self.looks) {
                self.alive = false;
            }
            if let Some(c) = self.countdown {
                if c == 0 {
                    self.alive = false;
                    self.countdown = None;
                } else {
                    self.countdown = Some(c - 1);
                }
            }
            self.alive && !self.blip_at.contains(&self.looks)
        }
        fn start(&mut self) -> Result<(), String> {
            self.started += 1;
            let r = if self.starts.is_empty() {
                Ok(())
            } else {
                self.starts.remove(0)
            };
            if r.is_ok() {
                self.alive = true;
                self.countdown = self.relapse_after;
            }
            r
        }
        fn free_bytes(&mut self) -> Option<u64> {
            let at = self.free_calls.min(self.free.len() - 1);
            self.free_calls += 1;
            self.free[at]
        }
        fn new_log_text(&mut self) -> String {
            self.log.clone()
        }
        fn mark_up(&mut self) {
            self.marks += 1;
        }
    }

    /// A clock that does not wait: each sleep adds to the time and is written down. After `budget` sleeps the
    /// app "closes".
    struct FakeClock {
        t: Duration,
        slept: Vec<Duration>,
        budget: usize,
    }

    impl FakeClock {
        fn new(budget: usize) -> Self {
            Self {
                t: Duration::ZERO,
                slept: Vec::new(),
                budget,
            }
        }
    }

    impl Clock for FakeClock {
        fn sleep(&mut self, d: Duration) -> bool {
            if self.slept.len() >= self.budget {
                return false;
            }
            self.slept.push(d);
            self.t += d;
            true
        }
        fn now(&self) -> Duration {
            self.t
        }
    }

    #[derive(Default)]
    struct Said(Vec<Event>);

    impl Say for Said {
        fn say(&mut self, e: Event) {
            self.0.push(e);
        }
    }

    fn run(pg: &mut FakePg, budget: usize) -> (Ended, Said, FakeClock) {
        let mut clock = FakeClock::new(budget);
        let mut said = Said::default();
        let ended = watch(pg, &mut clock, &mut said, &Policy::default());
        (ended, said, clock)
    }

    fn restarts(said: &Said) -> Vec<(u32, u64)> {
        said.0
            .iter()
            .filter_map(|e| match e {
                Event::Restarting { attempt, wait } => Some((*attempt, wait.as_secs())),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn a_healthy_database_is_only_looked_at() {
        let mut pg = FakePg::new();
        let (ended, said, clock) = run(&mut pg, 20);
        assert_eq!(ended, Ended::Shutdown);
        assert!(said.0.is_empty());
        assert_eq!(pg.started, 0);
        assert!(clock.slept.iter().all(|d| *d == Duration::from_secs(2)));
        assert!(
            pg.marks > 1,
            "its logs are noted as history while it is well"
        );
    }

    #[test]
    fn one_missed_look_is_not_a_death() {
        let mut pg = FakePg::new();
        pg.blip_at = [3].into_iter().collect();
        let (_, said, _) = run(&mut pg, 12);
        assert!(said.0.is_empty(), "a slow answer must not restart anything");
        assert_eq!(pg.started, 0);
    }

    #[test]
    fn a_dead_database_is_started_again_and_the_return_is_said() {
        let mut pg = FakePg::new().dies_at(&[3]);
        let (_, said, clock) = run(&mut pg, 14);
        assert_eq!(pg.started, 1);
        assert_eq!(
            said.0,
            vec![
                Event::Down,
                Event::Restarting {
                    attempt: 1,
                    wait: Duration::from_secs(1)
                },
                Event::Back,
            ]
        );
        assert!(
            clock.slept.contains(&Duration::from_secs(1)),
            "it waited the first backoff step before starting"
        );
    }

    #[test]
    fn the_wait_between_restarts_doubles_up_to_a_cap() {
        let p = Policy::default();
        let waits: Vec<u64> = (1..=8).map(|n| backoff(&p, n).as_secs()).collect();
        assert_eq!(waits, vec![1, 2, 4, 8, 16, 30, 30, 30]);
        assert_eq!(backoff(&p, 0).as_secs(), 1);
        assert_eq!(backoff(&p, u32::MAX), p.cap, "no overflow at any count");
    }

    #[test]
    fn it_gives_up_after_the_cap_and_never_tries_again() {
        // Every start fails: it is dead for good.
        let mut pg = FakePg::new().dies_at(&[2]);
        pg.starts = (0..20)
            .map(|_| Err("pg0 ended with exit code: 1".to_string()))
            .collect();
        let (ended, said, _) = run(&mut pg, 500);
        assert_eq!(ended, Ended::GaveUp);
        assert_eq!(pg.started, 6, "six attempts, then it stops");
        assert_eq!(
            said.0.last(),
            Some(&Event::GaveUp {
                attempts: 6,
                last_error: Some("pg0 ended with exit code: 1".into())
            })
        );
        assert_eq!(
            restarts(&said),
            vec![(1, 1), (2, 2), (3, 4), (4, 8), (5, 16), (6, 30)],
            "backoff, then the cap"
        );
    }

    #[test]
    fn crashing_again_soon_after_each_restart_counts_toward_the_cap() {
        // It starts, answers for a moment, and dies again, over and over.
        let mut pg = FakePg::new().dies_at(&[2]);
        pg.relapse_after = Some(1);
        let (ended, said, _) = run(&mut pg, 1000);
        assert_eq!(ended, Ended::GaveUp);
        assert_eq!(pg.started, 6);
        assert!(matches!(said.0.last(), Some(Event::GaveUp { .. })));
    }

    #[test]
    fn two_minutes_up_forgets_earlier_attempts() {
        // A death, a recovery that holds for over two minutes (60 looks of 2 s), then another death.
        let mut pg = FakePg::new().dies_at(&[3, 100]);
        let (_, said, _) = run(&mut pg, 120);
        assert_eq!(pg.started, 2);
        assert_eq!(
            restarts(&said),
            vec![(1, 1), (1, 1)],
            "the second death starts again from attempt 1"
        );
        // Dying again at once does not forget: the second restart is attempt 2.
        let mut pg = FakePg::new().dies_at(&[3, 9]);
        let (_, said, _) = run(&mut pg, 60);
        assert_eq!(restarts(&said), vec![(1, 1), (2, 2)]);
    }

    #[test]
    fn a_full_disk_is_not_restarted_in_a_loop() {
        let mut pg = FakePg::new().dies_at(&[2]);
        pg.free = vec![Some(40 * MB)];
        pg.log = "PANIC:  could not write to file \"pg_wal/xlogtemp.88\": No space left on device"
            .into();
        let (ended, said, clock) = run(&mut pg, 80);
        assert_eq!(
            ended,
            Ended::Shutdown,
            "it waits for room; it does not give up"
        );
        assert_eq!(pg.started, 0, "no restart while there is no room");
        assert_eq!(
            said.0
                .iter()
                .filter(|e| matches!(e, Event::DiskFull { .. }))
                .count(),
            1,
            "it says so once, not every look"
        );
        assert!(said.0.contains(&Event::DiskFull {
            need: 512 * MB,
            free: Some(40 * MB)
        }));
        assert!(
            clock.slept.contains(&Duration::from_secs(15)),
            "it only looks at the space, now and then"
        );
    }

    #[test]
    fn once_there_is_room_it_starts_again_by_itself() {
        let mut pg = FakePg::new().dies_at(&[3]);
        // The disk is full for the first few readings, then the person frees space.
        pg.free = vec![Some(10 * MB), Some(10 * MB), Some(10 * MB), Some(5 * GB)];
        pg.log = "FATAL:  could not write to file: No space left on device".into();
        let (ended, said, _) = run(&mut pg, 40);
        assert_eq!(ended, Ended::Shutdown);
        assert_eq!(pg.started, 1, "one restart, once there was room");
        let kinds: Vec<&str> = said
            .0
            .iter()
            .map(|e| match e {
                Event::Down => "down",
                Event::DiskFull { .. } => "full",
                Event::Restarting { .. } => "restarting",
                Event::Back => "back",
                _ => "other",
            })
            .collect();
        assert_eq!(kinds, vec!["down", "full", "restarting", "back"]);
    }

    #[test]
    fn a_log_line_about_space_from_before_the_person_made_room_does_not_keep_it_full() {
        assert_eq!(
            classify("No space left on device", Some(5 * GB), 512 * MB),
            Cause::Unknown
        );
        assert_eq!(classify("", Some(1024), 512 * MB), Cause::DiskFull);
        assert_eq!(
            classify("PANIC: No space left on device", None, 512 * MB),
            Cause::DiskFull
        );
        assert_eq!(classify("", None, 512 * MB), Cause::Unknown);
    }

    #[test]
    fn damaged_files_stop_the_watch_and_nothing_is_started() {
        for line in [
            "LOG:  invalid checkpoint record\nPANIC:  could not locate a valid checkpoint record",
            "FATAL:  invalid page in block 12 of relation base/16384/2619",
            "FATAL:  could not read file \"global/pg_control\": Permission denied",
            "FATAL:  calculated CRC checksum does not match value stored in file \"global/pg_control\"",
            "FATAL:  \"C:/x/pg\" is not a valid data directory",
        ] {
            let mut pg = FakePg::new().dies_at(&[2]);
            pg.log = line.into();
            let (ended, said, _) = run(&mut pg, 60);
            assert_eq!(ended, Ended::Damaged, "{line}");
            assert_eq!(pg.started, 0, "never started again: {line}");
            assert_eq!(said.0.last(), Some(&Event::Damaged));
            assert!(restarts(&said).is_empty(), "{line}");
        }
    }

    #[test]
    fn damage_wins_over_a_full_disk() {
        let mut pg = FakePg::new().dies_at(&[2]);
        pg.free = vec![Some(MB)];
        pg.log = "PANIC:  could not locate a valid checkpoint record".into();
        let (ended, _, _) = run(&mut pg, 30);
        assert_eq!(ended, Ended::Damaged);
    }

    #[test]
    fn the_end_of_a_crashed_log_is_not_damage() {
        // How every crash recovery ends. A restart is right here.
        let log = "LOG:  database system was not properly shut down; automatic recovery in progress\nLOG:  redo starts at 0/1A2B3C\nLOG:  invalid record length at 0/1A9F00: expected at least 24, got 0\nLOG:  redo done at 0/1A9ED8";
        assert_eq!(classify(log, Some(5 * GB), 512 * MB), Cause::Unknown);
        assert_eq!(
            classify(
                "LOG:  invalid magic number 0000 in log segment 0000000100000000000000FE, offset 0",
                Some(5 * GB),
                1
            ),
            Cause::Unknown
        );
        let mut pg = FakePg::new().dies_at(&[2]);
        pg.log = log.into();
        let (_, said, _) = run(&mut pg, 20);
        assert_eq!(pg.started, 1);
        assert!(said.0.contains(&Event::Back));
    }

    #[test]
    fn a_stopped_app_stops_the_watch_at_any_point() {
        for budget in 0..10 {
            let mut pg = FakePg::new().dies_at(&[2]);
            pg.starts = (0..20).map(|_| Err("no".to_string())).collect();
            let (ended, _, _) = run(&mut pg, budget);
            assert_eq!(ended, Ended::Shutdown, "budget {budget}");
        }
    }

    #[test]
    fn the_words_say_what_happened_and_what_to_do() {
        let at = Places {
            backups: PathBuf::from("C:/Data/NVX Ancile/backups"),
            pg_dir: PathBuf::from("C:/Data/NVX Ancile/pg"),
            logs: PathBuf::from("C:/Data/NVX Ancile/logs"),
        };
        let full = note(
            &Event::DiskFull {
                need: 512 * MB,
                free: Some(40 * MB),
            },
            &at,
        )
        .unwrap();
        assert_eq!(full.state, State::Failed);
        assert_eq!(full.headline, "The disk is full");
        let hint = full.hint.unwrap();
        assert!(
            hint.contains("40 MB free") && hint.contains("512 MB"),
            "{hint}"
        );
        assert!(hint.contains("by itself") && hint.contains("Nothing was deleted"));
        assert!(full.toast);

        let bad = note(&Event::Damaged, &at).unwrap();
        let hint = bad.hint.unwrap();
        assert!(hint.contains("backups") && hint.contains("Settings, Storage and history"));
        assert!(hint.contains("has not changed anything") && hint.contains("pg"));
        assert!(hint.contains("docs/runbooks/restore-backup.md"));
        assert!(bad.toast);

        let gave = note(
            &Event::GaveUp {
                attempts: 6,
                last_error: None,
            },
            &at,
        )
        .unwrap();
        assert_eq!(gave.headline, "The database keeps stopping");
        assert!(gave.hint.as_deref().unwrap().contains("database.log"));
        assert!(gave.toast);

        // A quick restart is quiet: no toast, and "Back" changes nothing on its own.
        assert!(!note(&Event::Down, &at).unwrap().toast);
        assert!(
            !note(
                &Event::Restarting {
                    attempt: 1,
                    wait: Duration::from_secs(1)
                },
                &at
            )
            .unwrap()
            .toast
        );
        assert!(note(&Event::Back, &at).is_none());

        // Plain words: no em dash or en dash in anything shown.
        for e in [
            Event::Down,
            Event::Damaged,
            Event::DiskFull {
                need: 1 << 29,
                free: None,
            },
            Event::GaveUp {
                attempts: 6,
                last_error: None,
            },
            Event::Restarting {
                attempt: 3,
                wait: Duration::from_secs(4),
            },
        ] {
            let n = note(&e, &at).unwrap();
            let all = format!("{} {}", n.headline, n.hint.unwrap_or_default());
            assert!(
                !all.contains('\u{2014}') && !all.contains('\u{2013}'),
                "{all}"
            );
        }
    }

    #[test]
    fn sizes_read_plainly() {
        assert_eq!(human(0), "0 MB");
        assert_eq!(human(40 * MB), "40 MB");
        assert_eq!(human(512 * MB), "512 MB");
        assert_eq!(human(GB + GB / 2), "1.5 GB");
    }

    #[test]
    fn df_output_is_read_as_available_bytes() {
        let out = "Filesystem     1024-blocks      Used Available Capacity Mounted on\n/dev/sda1        100000000  60000000  40000000      60% /\n";
        assert_eq!(parse_df(out), Some(40_000_000 * 1024));
        assert_eq!(parse_df("garbage"), None);
        assert_eq!(parse_df("h\nonly three fields"), None);
    }

    #[test]
    fn free_space_of_a_real_folder_can_be_read() {
        let free = free_bytes(&std::env::temp_dir());
        assert!(free.is_some_and(|f| f > 0), "{free:?}");
    }

    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ancile-dbwatch-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("log")).unwrap();
        d
    }

    #[test]
    fn only_text_written_since_it_was_last_up_is_read() {
        let dir = scratch("tail");
        std::fs::write(
            dir.join("log").join("postgresql-2026-12-01.log"),
            "PANIC: invalid checkpoint record\n(an old problem, since mended)\n",
        )
        .unwrap();
        std::fs::write(dir.join("start.log"), "old start line\n").unwrap();
        let mut tail = LogTail::new(&dir);
        tail.mark();
        assert_eq!(tail.since_mark(), "", "history is not read");
        // New text in a known file, and a whole new file (the day changed).
        {
            use std::io::Write;
            let mut f = std::fs::OpenOptions::new()
                .append(true)
                .open(dir.join("log").join("postgresql-2026-12-01.log"))
                .unwrap();
            writeln!(f, "FATAL:  the database system is shutting down").unwrap();
        }
        std::fs::write(
            dir.join("log").join("postgresql-2026-12-02.log"),
            "LOG:  starting\n",
        )
        .unwrap();
        let text = tail.since_mark();
        assert!(text.contains("shutting down") && text.contains("LOG:  starting"));
        assert!(
            !text.contains("invalid checkpoint"),
            "an old line must not read as today's"
        );
        assert_eq!(
            classify(&text, Some(5 * GB), 1),
            Cause::Unknown,
            "so the old line cannot make it look damaged"
        );
        // Marked again (it came back up): history again.
        tail.mark();
        assert_eq!(tail.since_mark(), "");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_huge_log_is_read_only_at_its_end() {
        let dir = scratch("huge");
        let big = "x".repeat(1024 * 1024);
        std::fs::write(
            dir.join("start.log"),
            format!("{big}\nPANIC: could not locate a valid checkpoint record\n"),
        )
        .unwrap();
        let tail = LogTail::new(&dir);
        let text = tail.since_mark();
        assert!(text.len() <= (MAX_READ as usize) + 8);
        assert!(text.contains("could not locate a valid checkpoint record"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_missing_log_folder_reads_as_nothing() {
        let tail = LogTail::new(Path::new("/this/does/not/exist"));
        assert_eq!(tail.since_mark(), "");
    }

    #[test]
    fn the_port_probe_tells_a_listener_from_nothing() {
        let l = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = l.local_addr().unwrap().port();
        assert!(answers(port));
        drop(l);
        assert!(!answers(port));
    }
}
