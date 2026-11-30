// ------------------------------------------------------------------
//  Title    |  Updates
//  Ref      |  NVX licensing and updates v2 §7 · ROADMAP row UP1 ·
//           |  docs/desktop.md
//  ID       |  desktop
// ------------------------------------------------------------------
//  Purpose  |  Ask nvx.sh whether a newer NVX Ancile exists, and
//           |  install it when the person chooses to. Pro arrives and
//           |  leaves only this way: there is no separate Pro download.
//  How      |  Once the services are up, then every 6 hours, and on
//           |  "Check for updates" (tray, or the update card in
//           |  Settings):
//           |  GET https://ancile.nvx.sh/api/updates/{target}/{arch}/
//           |  {current_version}?edition=free|pro&installed=free|pro
//           |  &channel=stable|beta[&pin=<version>]. `installed` is this
//           |  build (Pro when pro.js is beside Core's main.js);
//           |  `edition` asks for Pro when Pro is installed or a
//           |  licence token is held (a free install that turned a key
//           |  on). Core gives the channel (Beta is a Pro extra: Core
//           |  answers stable otherwise), the token, and the last
//           |  `updates` value the daily licence refresh brought
//           |  (pro, free or halt). The Pro check (contract 3) adds
//           |  &contract=3 and sends NO Authorization header: the answer
//           |  is metadata only, and its `url` is
//           |  https://ancile.nvx.sh/api/updates/download/<release id>.
//           |  The licence is sent only on the download: it is set on
//           |  the Update's own headers just before Update::download(),
//           |  and the updater's HTTP client drops it on the redirect to
//           |  storage (a test with two local servers proves it). Free
//           |  checks and downloads never send it. The device proof
//           |  goes with it (LD1): Core signs it (this host never holds
//           |  the key), asked for over the service token just before
//           |  each attempt, because nvx.sh accepts a signature once.
//           |  Versions before FIRST_SIGNING_VERSION cannot sign, so a
//           |  build that signs is never moved back to one (Go back
//           |  hides them and refuses them; a server offer of one is
//           |  ignored). The answer:
//           |    200 "edition":"pro" to a free install: Pro is ready
//           |    200 "downgrade":true: Pro ended (90+ days, revoked):
//           |      one notice, one click, back to the free edition
//           |    200 otherwise: a plain update, or an older build
//           |      after a release was pulled (a rollback)
//           |    204: nothing newer (a lapsed Pro stays as it is)
//           |    403 update.halted: keep the build installed, say nothing
//           |    403 update.moved_to_free: ask again for the free edition
//           |      (edition=free&installed=pro): the downgrade path
//           |    403 update.needs_pro: say so plainly (Beta, or an older
//           |      build, needs Pro with the desktop feature)
//           |    403 update.bad_proof (a download): say so plainly; the
//           |      licence is tied to another key, or the clock is off
//           |    404, 429 (rate limited), 503 or no answer: try again
//           |      later, quietly (nothing is held: a download link lasts
//           |      two minutes, and each try asks for a fresh one)
//           |  Any 200 is an offer (nvx.sh decides, so the same version
//           |  in the other edition, or an older one, is offered too).
//           |  What is on offer, with its notes, size and progress, is
//           |  told to Core (POST /internal/v1/desktop/update-offer) so
//           |  Settings can show the card and the status bar the pill.
//           |  The Cockpit gives commands through Core (the shell polls
//           |  for them): Restart now, When I quit, Tonight, Cancel and
//           |  (Pro) Go back to the previous version.
//           |    Restart now: download, then wait for the runs and
//           |      approvals to finish or ask to stop them, then
//           |      install and restart.
//           |    When I quit: download now, install as the app exits.
//           |    Tonight: download now, install at the next 03:00 once
//           |      nothing is running (schedule.rs).
//           |    Go back (Pro): ask nvx.sh for the version this one
//           |      replaced (&pin=), back up the data first through
//           |      Core (the existing backup-first path) and install it.
//           |  A download that breaks is tried again a few times, from
//           |  the start (the updater cannot resume), then reported.
//           |  An older build would start on a database a newer one
//           |  updated: that is why the backup comes first, and that
//           |  older build then offers the backup from before the
//           |  update (Core's start-up screen).
//  Note     |  The token is never written to a log. Nothing is
//           |  downloaded or installed without a click, so a metered
//           |  connection is always asked first. After an update the
//           |  next start tells Core what changed (the one-time "What
//           |  changed" sheet).
// ------------------------------------------------------------------

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::menu::MenuItem;
use tauri::{AppHandle, Manager, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::closing::{quit_prompt, Activity};
use crate::schedule::{self, When};

const ENDPOINT: &str = "https://ancile.nvx.sh/api/updates/{{target}}/{{arch}}/{{current_version}}";
const EVERY: Duration = Duration::from_secs(6 * 3600);

/// One check at a time (the timer and the tray item may meet).
static CHECKING: AtomicBool = AtomicBool::new(false);
/// An install is under way: no check changes the card under it.
static INSTALLING: AtomicBool = AtomicBool::new(false);
/// One download at a time.
static DOWNLOADING: AtomicBool = AtomicBool::new(false);

/// The update found, waiting for the person to install it.
pub struct Waiting(pub Mutex<Option<Update>>);

/// The tray line that offers it.
pub struct TrayLine(pub MenuItem<tauri::Wry>);

/// What the person chose, and how far it has got. Told to Core at each change.
#[derive(Default)]
struct Flow {
    when_quit: bool,
    tonight_at: Option<i64>,
    /// "Restart now" is waiting for the runs to finish.
    waiting_idle: bool,
    downloaded: Option<(Update, Vec<u8>)>,
    state: Option<&'static str>,
    progress: Option<f64>,
    size: Option<u64>,
    error: Option<String>,
    /// The one found, for reporting (the Update itself may be held in `downloaded`).
    offered: Option<Offered>,
}

#[derive(Clone)]
struct Offered {
    version: String,
    edition: String,
    downgrade: bool,
    older: bool,
    notes: Option<String>,
}

static FLOW: Mutex<Flow> = Mutex::new(Flow {
    when_quit: false,
    tonight_at: None,
    waiting_idle: false,
    downloaded: None,
    state: None,
    progress: None,
    size: None,
    error: None,
    offered: None,
});

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Edition {
    Free,
    Pro,
}

impl Edition {
    pub fn as_str(self) -> &'static str {
        match self {
            Edition::Free => "free",
            Edition::Pro => "pro",
        }
    }
}

/// What an offered update means for this install.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OfferKind {
    /// A newer build of the edition already installed.
    Normal,
    /// A free install offered the Pro build: a key was turned on here.
    CrossToPro,
    /// The licence ended 90 or more days ago, or was revoked: back to free.
    Downgrade,
}

/// Is `offered` an older version than `current`? Dotted numbers; a
/// pre-release (`0.4.0-beta.1`) comes before its release.
pub fn is_older(offered: &str, current: &str) -> bool {
    fn parts(v: &str) -> (Vec<u64>, bool) {
        let v = v.trim().trim_start_matches('v');
        let core = v.split(['-', '+']).next().unwrap_or(v);
        let pre = v.split('+').next().unwrap_or(v).contains('-');
        (
            core.split('.').map(|p| p.parse().unwrap_or(0)).collect(),
            pre,
        )
    }
    let (a, a_pre) = parts(offered);
    let (b, b_pre) = parts(current);
    for i in 0..a.len().max(b.len()) {
        let (x, y) = (
            a.get(i).copied().unwrap_or(0),
            b.get(i).copied().unwrap_or(0),
        );
        if x != y {
            return x < y;
        }
    }
    a_pre && !b_pre
}

/// The tray line for an older build: a warning first, then what the second click does.
pub fn older_text(version: &str, armed: bool) -> String {
    if armed {
        format!("Back up your data and install NVX Ancile {version}")
    } else {
        format!("NVX Ancile {version} is older than this version: read before installing")
    }
}

/// Read the server's "edition" and "downgrade" against what is installed.
pub fn classify(installed: Edition, offered: Option<&str>, downgrade: bool) -> OfferKind {
    if downgrade && installed == Edition::Pro {
        OfferKind::Downgrade
    } else if installed == Edition::Free && offered == Some("pro") {
        OfferKind::CrossToPro
    } else {
        OfferKind::Normal
    }
}

/// The tray line for an offer.
pub fn tray_text(kind: OfferKind, version: &str) -> String {
    match kind {
        OfferKind::CrossToPro => "Pro is ready. Install".to_string(),
        OfferKind::Downgrade => {
            "Pro ended: switching to the free edition (your data stays)".to_string()
        }
        OfferKind::Normal => format!("Install NVX Ancile {version} and restart"),
    }
}

#[derive(serde::Deserialize)]
struct FromCore {
    channel: String,
    token: Option<String>,
    /// The last `updates` value the licence refresh brought: "pro", "free" or "halt".
    #[serde(default)]
    updates: Option<String>,
}

/// The edition to ask for, or None to not ask at all. Pro updates are asked for only while the last refresh
/// said `pro` (or has said nothing yet). `free`: ask for the free edition, which for a Pro install is the
/// downgrade. `halt`: a Pro install keeps what it has and does not ask; a free install checks as free.
pub fn wanted_edition(bundled: bool, has_token: bool, updates: Option<&str>) -> Option<Edition> {
    match updates {
        Some("free") => Some(Edition::Free),
        Some("halt") => (!bundled).then_some(Edition::Free),
        _ => Some(if wants_pro(bundled, has_token) {
            Edition::Pro
        } else {
            Edition::Free
        }),
    }
}

/// What nvx.sh said instead of an update.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    /// 403 update.halted: Pro updates are paused for this licence. Keep what is installed.
    Halted,
    /// 403 update.moved_to_free: Pro ended. Ask for the free edition.
    MovedToFree,
    /// 403 update.needs_pro: Beta, or an older build, needs Pro with the desktop feature.
    NeedsPro,
    /// 403 update.bad_proof: nvx.sh did not accept this computer's device proof (a download).
    BadProof,
    /// 403 update.below_signing_floor: a keyed seat asked for a Pro build older than FIRST_SIGNING_VERSION.
    /// Our own floor again, from the server: hide that version, say so plainly, never try again.
    BelowSigningFloor,
    /// 404, 429, 503, any other answer or none: try again later, quietly.
    Later,
}

/// The `code` in a refusal body: {"error":{"code":"update.halted"}}, {"error":"update.halted"} or {"code":…}.
pub fn code_in(body: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(body).ok()?;
    let from = |x: &serde_json::Value| x.as_str().map(str::to_owned);
    v.pointer("/error/code")
        .and_then(from)
        .or_else(|| v.get("error").and_then(from))
        .or_else(|| v.get("code").and_then(from))
}

pub fn classify_refusal(status: u16, body: &str) -> Refusal {
    if status != 403 {
        return Refusal::Later;
    }
    match code_in(body).as_deref() {
        Some("update.halted") => Refusal::Halted,
        Some("update.moved_to_free") => Refusal::MovedToFree,
        Some("update.needs_pro") => Refusal::NeedsPro,
        Some("update.bad_proof") => Refusal::BadProof,
        Some("update.below_signing_floor") => Refusal::BelowSigningFloor,
        _ => Refusal::Later,
    }
}

/// The status in the updater plugin's download error ("Download request failed with status: 403 Forbidden").
pub fn status_in(message: &str) -> Option<u16> {
    let rest = message.split("status:").nth(1)?.trim_start();
    rest.split(|c: char| !c.is_ascii_digit())
        .next()?
        .parse()
        .ok()
}

/// What the card says when Pro is needed (the Beta channel, or going back to an older build).
const NEEDS_PRO_TEXT: &str =
    "That update needs NVX Ancile Pro with the desktop feature. Turn Pro on in Settings, then try again.";

/// What the card says when nvx.sh did not accept the download's device proof (update.bad_proof).
const BAD_PROOF_TEXT: &str = "nvx.sh did not accept this computer's licence key. Check the date and time on this computer, then turn Pro on again in Settings if it keeps happening.";

/// What the card says when nvx.sh will not send a build older than the first one that signs.
const BELOW_SIGNING_FLOOR_TEXT: &str =
    "That version is older than 0.2.0, which your licence needs. Choose 0.2.0 or newer.";

/// The first NVX Ancile that signs a device proof. An older build cannot, so it would lose the licence:
/// a build that signs is never moved back to one.
pub const FIRST_SIGNING_VERSION: &str = "0.2.0";

/// Is `v` before the first build that signs? Pre-release tags are ignored (0.2.0-beta.1 signs).
pub fn below_signing_floor(v: &str) -> bool {
    let core = v.trim().trim_start_matches('v');
    let core = core.split(['-', '+']).next().unwrap_or(core);
    is_older(core, FIRST_SIGNING_VERSION)
}

/// Would installing `offered` over `running` move a build that signs back to one that cannot?
pub fn loses_signing(running: &str, offered: &str) -> bool {
    !below_signing_floor(running) && below_signing_floor(offered)
}

/// The refusal the last check or download met, for the one place that explains it (Go back).
static LAST_REFUSAL: Mutex<Option<Refusal>> = Mutex::new(None);

/// Ask for the Pro edition when Pro is installed, or when a licence token is
/// held (a free install that turned a key on, or a lapsed Pro install).
pub fn wants_pro(bundled: bool, has_token: bool) -> bool {
    bundled || has_token
}

/// The update endpoint for this install: the edition asked for, the one
/// installed, the channel, and (Go back) the exact version wanted.
pub fn endpoint(wanted: Edition, installed: Edition, channel: &str, pin: Option<&str>) -> String {
    endpoint_for(env!("CARGO_PKG_VERSION"), wanted, installed, channel, pin)
}

/// As `endpoint`, for the build running (a pin to a version that cannot sign is not sent).
pub fn endpoint_for(
    running: &str,
    wanted: Edition,
    installed: Edition,
    channel: &str,
    pin: Option<&str>,
) -> String {
    let channel = if channel == "beta" { "beta" } else { "stable" };
    let mut url = format!(
        "{ENDPOINT}?edition={}&installed={}&channel={channel}",
        wanted.as_str(),
        installed.as_str()
    );
    if let Some(v) = pin.filter(|v| plain_version(v) && !loses_signing(running, v)) {
        url.push_str("&pin=");
        url.push_str(v);
    }
    // The Pro check is contract 3: metadata only, no Authorization. Free checks are as they always were.
    if wanted == Edition::Pro {
        url.push_str("&contract=3");
    }
    url
}

/// The licence as the Authorization header of a download.
pub fn bearer(token: &str) -> Option<tauri::http::HeaderValue> {
    let mut v = tauri::http::HeaderValue::from_str(&format!("Bearer {token}")).ok()?;
    v.set_sensitive(true);
    Some(v)
}

/// Whether an update's metadata asks for a licence to download (the Pro edition only).
pub fn download_needs_licence(update: &Update) -> bool {
    update.raw_json.get("edition").and_then(|e| e.as_str()) == Some("pro")
}

/// A refusal's status and body, read with a plain request that follows no redirect. The updater plugin
/// reports every non-success answer as "not found", so this is how the code is learned. Sends the licence
/// only when given it (the download address), never to the metadata address.
fn learn_refusal(url: &str, token: Option<&str>, proof: Option<(&str, &str)>) -> Refusal {
    let got = tauri::async_runtime::block_on(async {
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(15))
            .user_agent("NVX Ancile")
            .build()
            .ok()?;
        let mut req = client.get(url).header("accept", "application/json");
        if let Some(t) = token {
            req = req.header("authorization", format!("Bearer {t}"));
        }
        if let Some((n, v)) = proof {
            req = req.header(n, v);
        }
        let res = req.send().await.ok()?;
        let status = res.status().as_u16();
        let body = res.text().await.unwrap_or_default();
        Some((status, body))
    });
    got.map(|(s, b)| classify_refusal(s, &b))
        .unwrap_or(Refusal::Later)
}

/// A version number and nothing that could change the address it goes into.
pub fn plain_version(v: &str) -> bool {
    !v.is_empty()
        && v.len() <= 40
        && v.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '+')
}

/// What was installed over what, kept so the next start can say what changed and
/// Pro's "Go back" knows the version to ask for.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct History {
    pub from: String,
    pub to: String,
    pub notes: Option<String>,
    #[serde(default)]
    pub reported: bool,
}

pub fn history_path(data: &Path) -> PathBuf {
    data.join("update-history.json")
}

pub fn read_history(data: &Path) -> Option<History> {
    let text = std::fs::read_to_string(history_path(data)).ok()?;
    let h: History = serde_json::from_str(&text).ok()?;
    (plain_version(&h.from) && plain_version(&h.to)).then_some(h)
}

fn write_history(data: &Path, h: &History) {
    if let Ok(json) = serde_json::to_vec_pretty(h) {
        let _ = std::fs::write(history_path(data), json);
    }
}

/// The version this one replaced, when the last update went to the version running now. Hidden when it
/// is before the first build that signs: going back to it would lose the licence on this computer.
pub fn previous_version(h: Option<&History>, running: &str) -> Option<String> {
    h.filter(|h| h.to == running && h.from != running && !loses_signing(running, &h.from))
        .map(|h| h.from.clone())
}

/// At start: if the app is on a version it was not on, tell Core once what changed.
pub fn report_if_updated(app: &AppHandle) {
    let Some(sup) = crate::supervisor_of(app) else {
        return;
    };
    let data = sup.layout().data.clone();
    let Some(mut h) = read_history(&data) else {
        return;
    };
    let running = env!("CARGO_PKG_VERSION");
    if h.to != running || h.reported {
        return;
    }
    if let Some(core) = crate::shell::core_of(app) {
        match core.updated(&h.from, &h.to, h.notes.as_deref()) {
            Ok(()) => {
                h.reported = true;
                write_history(&data, &h);
            }
            Err(e) => log::info!("updates: could not tell Core what changed ({e})"),
        }
    }
}

fn core_url(port: u16, path: &str) -> String {
    format!("http://127.0.0.1:{port}/internal/v1/desktop/{path}")
}

fn ask_core(port: u16, service_token: &str) -> Option<FromCore> {
    ureq::get(&core_url(port, "updates"))
        .set("authorization", &format!("Bearer {service_token}"))
        .timeout(Duration::from_secs(5))
        .call()
        .ok()?
        .into_string()
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
}

/// The device proof for a download, signed by Core (this host never holds the key): the header's name and
/// value. Asked for just before each attempt, because nvx.sh accepts a signature once. Never logged.
fn ask_proof(port: u16, service_token: &str, path: &str) -> Option<(String, String)> {
    let body = ureq::post(&core_url(port, "download-proof"))
        .set("authorization", &format!("Bearer {service_token}"))
        .set("content-type", "application/json")
        .timeout(Duration::from_secs(5))
        .send_string(&serde_json::json!({ "path": path }).to_string())
        .ok()?
        .into_string()
        .ok()?;
    let v: serde_json::Value = serde_json::from_str(&body).ok()?;
    Some((
        v.get("name")?.as_str()?.to_string(),
        v.get("value")?.as_str()?.to_string(),
    ))
}

/// Put the licence and its device proof on the Update's own headers (a Pro download). The updater's client
/// sends them to the download address only and drops them on the redirect to storage.
pub fn apply_licence(update: &mut Update, token: Option<&str>, proof: Option<(&str, &str)>) {
    if let Some(v) = token.and_then(bearer) {
        update.headers.insert(tauri::http::header::AUTHORIZATION, v);
    }
    if let Some((name, value)) = proof {
        if let (Ok(n), Some(mut v)) = (
            tauri::http::HeaderName::from_bytes(name.as_bytes()),
            tauri::http::HeaderValue::from_str(value).ok(),
        ) {
            v.set_sensitive(true);
            update.headers.insert(n, v);
        }
    }
}

/// The token and a fresh proof for a Pro download, asked of Core now (so a refreshed token is the one used).
fn licence_for_download(
    app: &AppHandle,
    update: &Update,
) -> (Option<String>, Option<(String, String)>) {
    let Some(s) = crate::supervisor_of(app) else {
        return (None, None);
    };
    let Some(t) = s.service_token() else {
        return (None, None);
    };
    let port = s.layout().ports.core;
    let token = ask_core(port, t).and_then(|c| c.token);
    let proof = if token.is_some() {
        ask_proof(port, t, update.download_url.path())
    } else {
        None
    };
    (token, proof)
}

/// What the card shows, as Core takes it (contracts license.ts UpdateOfferReport).
fn report_json(f: &Flow, o: &Offered, previous: Option<&str>) -> serde_json::Value {
    let when = if f.tonight_at.is_some() {
        When::Tonight
    } else if f.when_quit {
        When::OnQuit
    } else {
        When::Unset
    };
    serde_json::json!({
        "version": o.version,
        "edition": o.edition,
        "downgrade": o.downgrade,
        "older": o.older,
        "notes": o.notes,
        "size_bytes": f.size,
        "state": f.state.unwrap_or("available"),
        "progress": f.progress,
        "when": when.as_str(),
        "scheduled_for": f.tonight_at.map(schedule::iso_utc),
        "error": f.error,
        "previous_version": previous,
    })
}

/// Tell Core what is on offer and how it is going (None: nothing), for the card and the pill.
fn tell_core(app: &AppHandle, offer: Option<serde_json::Value>) {
    let Some(sup) = crate::supervisor_of(app) else {
        return;
    };
    let Some(token) = sup.service_token() else {
        return;
    };
    let url = core_url(sup.layout().ports.core, "update-offer");
    let auth = format!("Bearer {token}");
    let sent = match offer {
        Some(body) => ureq::post(&url)
            .set("authorization", &auth)
            .set("content-type", "application/json")
            .timeout(Duration::from_secs(5))
            .send_string(&body.to_string()),
        None => ureq::delete(&url)
            .set("authorization", &auth)
            .timeout(Duration::from_secs(5))
            .call(),
    };
    if let Err(e) = sent {
        log::info!("updates: could not tell Core about the offer ({e})");
    }
}

fn report(app: &AppHandle) {
    let (body, none) = {
        let f = FLOW.lock().unwrap();
        match &f.offered {
            Some(o) => {
                let running = env!("CARGO_PKG_VERSION");
                let history =
                    crate::supervisor_of(app).and_then(|s| read_history(&s.layout().data));
                let prev = previous_version(history.as_ref(), running);
                (Some(report_json(&f, o, prev.as_deref())), false)
            }
            None => (None, true),
        }
    };
    if body.is_some() || none {
        tell_core(app, body);
    }
}

fn set_state(app: &AppHandle, state: &'static str, progress: Option<f64>, error: Option<String>) {
    {
        let mut f = FLOW.lock().unwrap();
        f.state = Some(state);
        f.progress = progress;
        f.error = error;
    }
    report(app);
}

/// Check now, then every 6 hours, on a thread of its own. Also runs what the
/// person scheduled: Tonight, and a Restart now that is waiting for runs to end.
pub fn spawn(app: AppHandle) {
    let timer = app.clone();
    std::thread::spawn(move || loop {
        check(&timer);
        std::thread::sleep(EVERY);
    });
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(20));
        scheduled(&app);
    });
}

/// The tray's "Check for updates", or the card's.
pub fn check_now(app: AppHandle) {
    std::thread::spawn(move || check(&app));
}

fn set_line(app: &AppHandle, text: &str, enabled: bool) {
    if let Some(line) = app.try_state::<TrayLine>() {
        let _ = line.0.set_text(text);
        let _ = line.0.set_enabled(enabled);
    }
}

fn check(app: &AppHandle) {
    // FC1: a followed checkout is not a release, so nothing from nvx.sh is offered over it. The tray says so.
    if crate::follow::following(app) {
        set_line(app, crate::follow::PAUSED_LINE, false);
        return;
    }
    if CHECKING.swap(true, Ordering::SeqCst) {
        return;
    }
    run_check(app, None);
    CHECKING.store(false, Ordering::SeqCst);
}

/// Look for an update. `pin`: the exact version wanted (Go back).
fn run_check(app: &AppHandle, pin: Option<&str>) -> Option<Update> {
    run_check_as(app, pin, None)
}

/// As run_check, asking for `forced` instead of what the licence would choose (the free edition, after
/// nvx.sh said Pro moved to free).
fn run_check_as(app: &AppHandle, pin: Option<&str>, forced: Option<Edition>) -> Option<Update> {
    let sup = crate::supervisor_of(app)?;
    // An install already under way is not interrupted.
    if INSTALLING.load(Ordering::SeqCst) {
        return None;
    }
    let bundled = sup
        .layout()
        .sidecar("core")
        .join("dist")
        .join("pro.js")
        .exists();
    let installed = if bundled { Edition::Pro } else { Edition::Free };
    let from_core = sup
        .service_token()
        .and_then(|t| ask_core(sup.layout().ports.core, t));
    let token = from_core.as_ref().and_then(|c| c.token.as_deref());
    let updates = from_core.as_ref().and_then(|c| c.updates.as_deref());
    let wanted = match forced {
        Some(e) => e,
        None => match wanted_edition(bundled, token.is_some(), updates) {
            Some(e) => e,
            None => {
                log::info!("updates: Pro updates are paused for this licence; keeping this build");
                return None;
            }
        },
    };
    let channel = from_core
        .as_ref()
        .map(|c| c.channel.as_str())
        .unwrap_or("stable");
    let url = Url::parse(&endpoint(wanted, installed, channel, pin)).ok()?;
    // nvx.sh answers 204 when there is nothing to install, so any 200 is an
    // offer: the other edition of this version, or an older build after a rollback.
    let builder = match app.updater_builder().endpoints(vec![url.clone()]) {
        Ok(b) => b
            .timeout(Duration::from_secs(30))
            .version_comparator(|_current, _release| true),
        Err(e) => {
            log::info!("updates: endpoint not usable ({e})");
            return None;
        }
    };
    // The metadata is asked for with no licence at all (contract 3); the download carries it (download_inner).
    let updater = builder.build().ok()?;
    match tauri::async_runtime::block_on(updater.check()) {
        Ok(Some(update)) => {
            let edition = update
                .raw_json
                .get("edition")
                .and_then(|e| e.as_str())
                .map(str::to_owned);
            let downgrade = update
                .raw_json
                .get("downgrade")
                .and_then(|d| d.as_bool())
                .unwrap_or(false);
            // An offer of a build before the first that signs (a rollback to one) would lose the licence
            // on this computer: it is not an update here.
            if loses_signing(env!("CARGO_PKG_VERSION"), &update.version) {
                log::info!(
                    "updates: {} cannot keep a licence on this computer; ignoring it",
                    update.version
                );
                if let Some(w) = app.try_state::<Waiting>() {
                    *w.0.lock().unwrap() = None;
                }
                return None;
            }
            let kind = classify(installed, edition.as_deref(), downgrade);
            let older = is_older(&update.version, &update.current_version);
            log::info!(
                "updates: {} is available ({kind:?}{})",
                update.version,
                if older { ", older" } else { "" }
            );
            let line = if older {
                older_text(&update.version, false)
            } else {
                tray_text(kind, &update.version)
            };
            set_line(app, &line, true);
            let offered = edition.as_deref().unwrap_or(installed.as_str());
            let offered = if offered == "pro" { "pro" } else { "free" };
            {
                let mut f = FLOW.lock().unwrap();
                // The same version again (the 6-hourly check): keep what the person chose.
                let same = f
                    .offered
                    .as_ref()
                    .map(|o| o.version == update.version)
                    .unwrap_or(false);
                if !same {
                    *f = Flow::default();
                }
                f.offered = Some(Offered {
                    version: update.version.clone(),
                    edition: offered.into(),
                    downgrade: kind == OfferKind::Downgrade,
                    older,
                    notes: update.body.clone().map(|b| b.chars().take(8000).collect()),
                });
                if f.state.is_none() {
                    f.state = Some("available");
                }
            }
            report(app);
            if let Some(w) = app.try_state::<Waiting>() {
                *w.0.lock().unwrap() = Some(update.clone());
            }
            Some(update)
        }
        Ok(None) => {
            log::info!("updates: this is the newest version");
            if let Some(w) = app.try_state::<Waiting>() {
                *w.0.lock().unwrap() = None;
            }
            if pin.is_none() {
                *FLOW.lock().unwrap() = Flow::default();
                set_line(app, "Up to date", false);
                tell_core(app, None);
            }
            None
        }
        // nvx.sh refused, or did not answer. The plugin hides which, so ask again to learn it.
        Err(e) => {
            log::info!("updates: could not check ({e})");
            let refusal = learn_refusal(url.as_str(), None, None);
            *LAST_REFUSAL.lock().unwrap() = Some(refusal);
            match refusal {
                Refusal::MovedToFree if forced.is_none() => {
                    // Pro ended: ask for the free edition, which is the downgrade, and follow that path.
                    log::info!("updates: Pro moved to free; asking for the free edition");
                    run_check_as(app, pin, Some(Edition::Free))
                }
                Refusal::NeedsPro => {
                    set_line(app, "Updates on this channel need Pro", false);
                    None
                }
                Refusal::BelowSigningFloor => {
                    // Nothing of that version stays on offer, and nothing asks again.
                    log::info!("updates: nvx.sh will not send a build before the signing floor (update.below_signing_floor)");
                    *FLOW.lock().unwrap() = Flow::default();
                    set_line(app, "Choose 0.2.0 or newer", false);
                    None
                }
                // Halted, or a later try: nothing changes, and nothing is said.
                _ => None,
            }
        }
    }
}

/// Ask Core for a backup before an older build is installed over this data.
fn backup_first(app: &AppHandle) -> Result<(), String> {
    let sup = crate::supervisor_of(app).ok_or("NVX Ancile is not running")?;
    let token = sup.service_token().ok_or("no service token")?;
    let url = core_url(sup.layout().ports.core, "backup");
    ureq::post(&url)
        .set("authorization", &format!("Bearer {token}"))
        .set("content-type", "application/json")
        .timeout(Duration::from_secs(35 * 60))
        .send_string(r#"{"reason":"before-downgrade"}"#)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Download the update held in `Waiting`, with progress, trying again if it breaks.
/// Returns false when it could not be fetched (the card says why).
fn download(app: &AppHandle) -> bool {
    if FLOW.lock().unwrap().downloaded.is_some() {
        return true;
    }
    if DOWNLOADING.swap(true, Ordering::SeqCst) {
        // Another command is already fetching it: wait for that one.
        while DOWNLOADING.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(300));
        }
        return FLOW.lock().unwrap().downloaded.is_some();
    }
    let ok = download_inner(app);
    DOWNLOADING.store(false, Ordering::SeqCst);
    ok
}

fn download_inner(app: &AppHandle) -> bool {
    let Some(update) = app
        .try_state::<Waiting>()
        .and_then(|w| w.0.lock().unwrap().clone())
    else {
        set_state(
            app,
            "failed",
            None,
            Some("There is nothing to download. Check for updates first.".into()),
        );
        return false;
    };
    // The licence goes on the download only, and only for the Pro edition: set on the Update's own headers,
    // asked of Core now so a refreshed token is the one used. It is never logged. The device proof goes
    // with it, fresh for every attempt (nvx.sh accepts a signature once, and a link lasts two minutes).
    let mut update = update;
    set_state(app, "downloading", Some(0.0), None);
    let mut attempt = 0;
    loop {
        if download_needs_licence(&update) {
            let (token, proof) = licence_for_download(app, &update);
            apply_licence(
                &mut update,
                token.as_deref(),
                proof.as_ref().map(|(n, v)| (n.as_str(), v.as_str())),
            );
        }
        let mut got: u64 = 0;
        let mut last = Instant::now();
        let handle = app.clone();
        let result = tauri::async_runtime::block_on(update.download(
            |chunk, total| {
                got += chunk as u64;
                if let Some(t) = total.filter(|t| *t > 0) {
                    FLOW.lock().unwrap().size = Some(t);
                    if last.elapsed() > Duration::from_millis(900) {
                        last = Instant::now();
                        {
                            let mut f = FLOW.lock().unwrap();
                            f.state = Some("downloading");
                            f.progress = Some((got as f64 / t as f64).min(1.0));
                        }
                        report(&handle);
                    }
                }
            },
            || {},
        ));
        match result {
            Ok(bytes) => {
                {
                    let mut f = FLOW.lock().unwrap();
                    f.size = Some(bytes.len() as u64);
                    f.downloaded = Some((update.clone(), bytes));
                }
                set_state(app, "ready", Some(1.0), None);
                return true;
            }
            Err(e) => {
                log::warn!("updates: the download broke ({e})");
                if let Some(status) = status_in(&e.to_string()) {
                    if !refused_download(app, &update, status) {
                        return false;
                    }
                }
                match schedule::retry_delay(attempt) {
                    Some(wait) => {
                        attempt += 1;
                        std::thread::sleep(wait);
                    }
                    None => {
                        set_state(
                            app,
                            "failed",
                            None,
                            Some(
                                "The download did not finish. Check your connection and try again."
                                    .into(),
                            ),
                        );
                        return false;
                    }
                }
            }
        }
    }
}

/// The download was refused with `status`. Returns true when trying again makes sense (a broken
/// connection); false when the refusal has been dealt with here.
fn refused_download(app: &AppHandle, update: &Update, status: u16) -> bool {
    // 403: the body says which. The same address is asked again, once, to read it (nothing is downloaded).
    let refusal = if status == 403 {
        let (token, proof) = if download_needs_licence(update) {
            licence_for_download(app, update)
        } else {
            (None, None)
        };
        learn_refusal(
            update.download_url.as_str(),
            token.as_deref(),
            proof.as_ref().map(|(n, v)| (n.as_str(), v.as_str())),
        )
    } else {
        classify_refusal(status, "")
    };
    *LAST_REFUSAL.lock().unwrap() = Some(refusal);
    match refusal {
        Refusal::Halted => {
            // Keep the build installed and do not alarm: there is simply no update now.
            log::info!("updates: the download was paused by nvx.sh (update.halted)");
            *FLOW.lock().unwrap() = Flow::default();
            if let Some(w) = app.try_state::<Waiting>() {
                *w.0.lock().unwrap() = None;
            }
            set_line(app, "Up to date", false);
            tell_core(app, None);
            false
        }
        Refusal::MovedToFree => {
            log::info!("updates: Pro moved to free; asking for the free edition");
            if let Some(w) = app.try_state::<Waiting>() {
                *w.0.lock().unwrap() = None;
            }
            *FLOW.lock().unwrap() = Flow::default();
            let _ = run_check_as(app, None, Some(Edition::Free));
            false
        }
        Refusal::NeedsPro => {
            set_state(app, "failed", None, Some(NEEDS_PRO_TEXT.into()));
            false
        }
        Refusal::BadProof => {
            log::info!("updates: the download's device proof was not accepted (update.bad_proof)");
            set_state(app, "failed", None, Some(BAD_PROOF_TEXT.into()));
            false
        }
        Refusal::BelowSigningFloor => {
            // Hide that version (nothing stays on offer for it) and do not try again.
            log::info!("updates: nvx.sh will not send a build before the signing floor (update.below_signing_floor)");
            *FLOW.lock().unwrap() = Flow::default();
            if let Some(w) = app.try_state::<Waiting>() {
                *w.0.lock().unwrap() = None;
            }
            set_state(app, "failed", None, Some(BELOW_SIGNING_FLOOR_TEXT.into()));
            tell_core(app, None);
            false
        }
        Refusal::Later => {
            // 404, 429, 503: nothing is wrong with the person's side. Back to "available", no error text,
            // and the next click asks for a fresh link.
            log::info!(
                "updates: the download is not ready ({status}); it can be tried again later"
            );
            set_state(app, "available", None, None);
            false
        }
    }
}

/// Stop the services cleanly, install, and start again. The older-build backup
/// has been taken by the caller when it was needed.
fn install_now(app: &AppHandle) {
    let Some((update, bytes)) = FLOW.lock().unwrap().downloaded.take() else {
        return;
    };
    INSTALLING.store(true, Ordering::SeqCst);
    set_state(app, "installing", Some(1.0), None);
    set_line(
        app,
        &format!("Installing NVX Ancile {}…", update.version),
        false,
    );
    remember_history(app, &update);
    crate::shell::mark_quitting(app);
    if let Some(sup) = crate::supervisor_of(app) {
        sup.shutdown();
    }
    // On Windows a successful install ends this process after starting the installer.
    match update.install(bytes) {
        Ok(()) => app.restart(),
        Err(e) => {
            log::error!("updates: the update could not be installed ({e})");
            // The services are stopped: start fresh, with the old version, rather than leave a blank app.
            app.restart();
        }
    }
}

fn remember_history(app: &AppHandle, update: &Update) {
    if let Some(sup) = crate::supervisor_of(app) {
        write_history(
            &sup.layout().data,
            &History {
                from: update.current_version.clone(),
                to: update.version.clone(),
                notes: update.body.clone().map(|b| b.chars().take(8000).collect()),
                reported: false,
            },
        );
    }
}

/// Before an older build goes in: the backup, through Core. False when it failed
/// (then nothing is installed).
fn back_up_for_older(app: &AppHandle) -> bool {
    let older = FLOW
        .lock()
        .unwrap()
        .offered
        .as_ref()
        .map(|o| o.older)
        .unwrap_or(false);
    if !older {
        return true;
    }
    set_line(app, "Backing up your data first…", false);
    match backup_first(app) {
        Ok(()) => true,
        Err(e) => {
            log::error!("updates: the backup before an older version failed ({e})");
            set_line(
                app,
                "The backup failed, so the older version was not installed",
                false,
            );
            set_state(
                app,
                "failed",
                None,
                Some("The backup failed, so the older version was not installed.".into()),
            );
            false
        }
    }
}

/// The live runs and approvals right now, from Core (None when it cannot be reached).
fn live(app: &AppHandle) -> Option<Activity> {
    crate::shell::activity_now(app)
}

/// "Restart now": fetch it, wait for the runs and approvals to end or be stopped, install.
fn restart_now(app: &AppHandle) {
    if !download(app) {
        return;
    }
    match live(app).and_then(|a| quit_prompt(&a, true)) {
        None => install_flow(app),
        Some(p) => {
            let handle = app.clone();
            crate::shell::ask(app, p.title, &p.message, p.stop, p.wait, move |stop| {
                if stop {
                    std::thread::spawn(move || install_flow(&handle));
                } else {
                    // Wait: the scheduler installs it the moment nothing is running.
                    FLOW.lock().unwrap().waiting_idle = true;
                    set_state(&handle, "waiting", Some(1.0), None);
                }
            });
        }
    }
}

/// The backup (for an older build), then the install: the order never changes.
fn install_flow(app: &AppHandle) {
    if back_up_for_older(app) {
        install_now(app);
    }
}

/// Install on a timer: Tonight, or a Restart now that waited for runs.
fn scheduled(app: &AppHandle) {
    if INSTALLING.load(Ordering::SeqCst) {
        return;
    }
    let (tonight, waiting) = {
        let f = FLOW.lock().unwrap();
        (f.tonight_at, f.waiting_idle)
    };
    if tonight.is_none() && !waiting {
        return;
    }
    let Some(act) = live(app) else {
        return;
    };
    let now = unix_now();
    let go = if waiting {
        schedule::idle(&act)
    } else {
        schedule::next(When::Tonight, tonight, now, &act) == schedule::Next::Install
    };
    if go && download(app) {
        install_flow(app);
    }
}

fn unix_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// A command from the Cockpit through Core (or the tray's update line).
pub fn command(app: &AppHandle, name: &str) {
    let app = app.clone();
    let name = name.to_string();
    std::thread::spawn(move || match name.as_str() {
        "update.check" => check(&app),
        "update.restart_now" => {
            FLOW.lock().unwrap().tonight_at = None;
            restart_now(&app)
        }
        "update.on_quit" => {
            {
                let mut f = FLOW.lock().unwrap();
                f.when_quit = true;
                f.tonight_at = None;
                f.waiting_idle = false;
            }
            report(&app);
            download(&app);
        }
        "update.tonight" => {
            let at = schedule::tonight_after(unix_now(), schedule::local_offset_secs());
            {
                let mut f = FLOW.lock().unwrap();
                f.tonight_at = Some(at);
                f.when_quit = false;
                f.waiting_idle = false;
            }
            report(&app);
            download(&app);
        }
        "update.cancel" => {
            {
                let mut f = FLOW.lock().unwrap();
                f.tonight_at = None;
                f.when_quit = false;
                f.waiting_idle = false;
            }
            report(&app);
        }
        "update.go_back" => go_back(&app),
        other => log::info!("updates: no such command {other}"),
    });
}

// Go back asks nvx.sh for the version this one replaced. Any failure leaves this version
// installed and says so on the card.
/// Pro: install the version this one replaced. Core only queues this for Pro;
/// the Cockpit has asked first, and the data is backed up before the older build goes in.
fn go_back(app: &AppHandle) {
    let Some(sup) = crate::supervisor_of(app) else {
        return;
    };
    let running = env!("CARGO_PKG_VERSION");
    let history = read_history(&sup.layout().data);
    let Some(prev) = previous_version(history.as_ref(), running) else {
        log::info!("updates: there is no previous version to go back to");
        return;
    };
    // Belt and braces: previous_version already hides one before the floor, and a pin to one is refused.
    if loses_signing(running, &prev) {
        log::info!("updates: {prev} cannot keep a licence on this computer; not going back to it");
        return;
    }
    let Some(_update) = run_check(app, Some(&prev)) else {
        // Say so on the card rather than do nothing.
        {
            let mut f = FLOW.lock().unwrap();
            *f = Flow::default();
            f.offered = Some(Offered {
                version: prev.clone(),
                edition: "pro".into(),
                downgrade: false,
                older: true,
                notes: None,
            });
        }
        let last = *LAST_REFUSAL.lock().unwrap();
        let needs_pro = last == Some(Refusal::NeedsPro);
        let below_floor = last == Some(Refusal::BelowSigningFloor);
        set_state(
            app,
            "failed",
            None,
            Some(if needs_pro {
                NEEDS_PRO_TEXT.to_string()
            } else if below_floor {
                BELOW_SIGNING_FLOOR_TEXT.to_string()
            } else {
                format!(
                    "NVX Ancile {prev} could not be fetched to go back to. Nothing was changed."
                )
            }),
        );
        return;
    };
    // The pinned build is older than this one, so the backup is taken first.
    restart_now(app);
}

/// The tray's update line: the same as "Restart now".
pub fn install(app: AppHandle) {
    command(&app, "update.restart_now");
}

/// As the app exits: the update the person chose for "When I quit". Services are
/// stopped by now. On Windows a successful install ends this process.
pub fn install_on_quit(app: &AppHandle) {
    let chosen = FLOW.lock().unwrap().when_quit;
    if !chosen {
        return;
    }
    let Some((update, bytes)) = FLOW.lock().unwrap().downloaded.take() else {
        return;
    };
    // An older build would need the backup, which needs Core: those wait for a restart.
    if FLOW
        .lock()
        .unwrap()
        .offered
        .as_ref()
        .map(|o| o.older)
        .unwrap_or(false)
    {
        return;
    }
    remember_history(app, &update);
    if let Err(e) = update.install(bytes) {
        log::error!("updates: the update could not be installed on quit ({e})");
    }
}

#[cfg(test)]
mod tests {
    use super::{
        below_signing_floor, classify, classify_refusal, endpoint, endpoint_for, is_older,
        loses_signing, older_text, plain_version, previous_version, tray_text, wants_pro, Edition,
        History, OfferKind, Refusal, BELOW_SIGNING_FLOOR_TEXT, FIRST_SIGNING_VERSION,
    };

    #[test]
    fn endpoint_names_edition_installed_and_channel() {
        assert_eq!(
            endpoint(Edition::Pro, Edition::Free, "beta", None),
            "https://ancile.nvx.sh/api/updates/{{target}}/{{arch}}/{{current_version}}?edition=pro&installed=free&channel=beta&contract=3"
        );
        assert!(endpoint(Edition::Free, Edition::Free, "anything", None)
            .ends_with("?edition=free&installed=free&channel=stable"));
        assert!(endpoint(Edition::Pro, Edition::Pro, "stable", None)
            .ends_with("?edition=pro&installed=pro&channel=stable&contract=3"));
    }

    #[test]
    fn the_server_floor_is_named_plainly_and_matches_our_own() {
        assert!(BELOW_SIGNING_FLOOR_TEXT.contains(FIRST_SIGNING_VERSION));
        assert!(BELOW_SIGNING_FLOOR_TEXT.ends_with("Choose 0.2.0 or newer."));
        // Both the body shapes nvx.sh uses read the same, and only a 403 is the floor.
        for body in [
            r#"{"error":{"code":"update.below_signing_floor"}}"#,
            r#"{"error":"update.below_signing_floor"}"#,
        ] {
            assert_eq!(classify_refusal(403, body), Refusal::BelowSigningFloor);
            assert_eq!(classify_refusal(404, body), Refusal::Later);
        }
    }

    #[test]
    fn the_first_signing_version_is_the_floor_and_a_beta_of_it_signs() {
        assert_eq!(FIRST_SIGNING_VERSION, "0.2.0");
        assert!(below_signing_floor("0.1.2"));
        assert!(below_signing_floor("0.1.99"));
        assert!(below_signing_floor("v0.1.0"));
        assert!(!below_signing_floor("0.2.0"));
        assert!(!below_signing_floor("0.2.0-beta.1"));
        assert!(!below_signing_floor("0.3.0"));
        assert!(!below_signing_floor("1.0.0+build.5"));
    }

    #[test]
    fn a_build_that_signs_is_never_moved_back_to_one_that_cannot() {
        assert!(loses_signing("0.2.0", "0.1.2"));
        assert!(loses_signing("0.3.1", "0.1.0"));
        assert!(!loses_signing("0.3.1", "0.2.0"));
        // A 0.1.x install has nothing to lose: it can still be offered its own Pro build or a rollback.
        assert!(!loses_signing("0.1.2", "0.1.2"));
        assert!(!loses_signing("0.1.2", "0.1.1"));
    }

    #[test]
    fn go_back_hides_a_previous_version_before_the_floor() {
        let h = |from: &str, to: &str| History {
            from: from.into(),
            to: to.into(),
            notes: None,
            reported: true,
        };
        let old = h("0.1.2", "0.2.0");
        assert_eq!(previous_version(Some(&old), "0.2.0"), None);
        let fine = h("0.2.0", "0.2.1");
        assert_eq!(
            previous_version(Some(&fine), "0.2.1").as_deref(),
            Some("0.2.0")
        );
        // Nothing to say when there is nothing to go back to, or the history is of another version.
        // A build that cannot sign yet (0.1.x going to 0.2.0) still sees its own previous version.
        assert_eq!(
            previous_version(Some(&h("0.1.1", "0.1.2")), "0.1.2").as_deref(),
            Some("0.1.1")
        );
    }

    #[test]
    fn a_pin_to_a_version_that_cannot_sign_is_not_sent_from_a_build_that_does() {
        let url = |running: &str, pin: &str| {
            endpoint_for(running, Edition::Pro, Edition::Pro, "stable", Some(pin))
        };
        assert!(!url("0.2.0", "0.1.2").contains("pin="));
        assert!(url("0.2.0", "0.2.0").contains("&pin=0.2.0"));
        assert!(url("0.3.0", "0.2.5").contains("&pin=0.2.5"));
        assert!(url("0.1.2", "0.1.1").contains("&pin=0.1.1"));
    }

    #[test]
    fn go_back_pins_the_version_and_only_a_plain_one() {
        assert!(
            endpoint(Edition::Pro, Edition::Pro, "stable", Some("0.4.0"))
                .ends_with("&channel=stable&pin=0.4.0&contract=3")
        );
        assert!(
            endpoint(Edition::Pro, Edition::Pro, "stable", Some("0.5.0-beta.2"))
                .ends_with("&pin=0.5.0-beta.2&contract=3")
        );
        for odd in ["", "0.4.0&edition=free", "../x", "0.4 .0", "0.4.0/../../"] {
            assert!(
                !endpoint(Edition::Pro, Edition::Pro, "stable", Some(odd)).contains("pin="),
                "{odd:?}"
            );
        }
        assert!(plain_version("1.2.3"));
        assert!(!plain_version(&"1".repeat(41)));
    }

    #[test]
    fn pro_is_asked_for_when_installed_or_licensed() {
        assert!(
            wants_pro(true, false),
            "a Pro install with no token still asks for Pro"
        );
        assert!(
            wants_pro(false, true),
            "a free install holding a key's token asks for Pro"
        );
        assert!(
            !wants_pro(false, false),
            "a free install with no key never asks for Pro"
        );
    }

    #[test]
    fn offers_are_classified_against_what_is_installed() {
        assert_eq!(
            classify(Edition::Free, Some("pro"), false),
            OfferKind::CrossToPro
        );
        assert_eq!(
            classify(Edition::Pro, Some("free"), true),
            OfferKind::Downgrade
        );
        assert_eq!(classify(Edition::Pro, None, true), OfferKind::Downgrade);
        assert_eq!(
            classify(Edition::Pro, Some("pro"), false),
            OfferKind::Normal
        );
        assert_eq!(
            classify(Edition::Free, Some("free"), false),
            OfferKind::Normal
        );
        assert_eq!(
            classify(Edition::Free, None, false),
            OfferKind::Normal,
            "an older server: a plain update"
        );
        assert_eq!(
            classify(Edition::Free, Some("free"), true),
            OfferKind::Normal,
            "a free install has nothing to leave"
        );
    }

    #[test]
    fn an_older_build_is_told_apart_from_a_newer_one() {
        assert!(is_older("0.3.9", "0.4.0"));
        assert!(is_older("0.4.0-beta.2", "0.4.0"));
        assert!(is_older("0.9.0", "0.10.0"), "numbers, not text");
        assert!(
            !is_older("0.4.0", "0.4.0"),
            "the other edition of this version"
        );
        assert!(!is_older("0.4.1", "0.4.0"));
        assert!(!is_older("0.4.0", "0.4.0-beta.2"));
    }

    #[test]
    fn an_older_build_is_warned_about_before_it_is_installed() {
        assert_eq!(
            older_text("0.3.9", false),
            "NVX Ancile 0.3.9 is older than this version: read before installing"
        );
        assert_eq!(
            older_text("0.3.9", true),
            "Back up your data and install NVX Ancile 0.3.9"
        );
    }

    #[test]
    fn each_offer_has_its_own_tray_line() {
        assert_eq!(
            tray_text(OfferKind::CrossToPro, "0.4.0"),
            "Pro is ready. Install"
        );
        assert_eq!(
            tray_text(OfferKind::Downgrade, "0.4.0"),
            "Pro ended: switching to the free edition (your data stays)"
        );
        assert_eq!(
            tray_text(OfferKind::Normal, "0.4.0"),
            "Install NVX Ancile 0.4.0 and restart"
        );
    }

    #[test]
    fn the_previous_version_is_known_only_right_after_an_update() {
        let h = History {
            from: "0.3.0".into(),
            to: "0.4.0".into(),
            notes: None,
            reported: true,
        };
        assert_eq!(
            previous_version(Some(&h), "0.4.0").as_deref(),
            Some("0.3.0")
        );
        assert_eq!(
            previous_version(Some(&h), "0.5.0"),
            None,
            "a later version was installed some other way"
        );
        assert_eq!(previous_version(None, "0.4.0"), None);
        let same = History {
            from: "0.4.0".into(),
            to: "0.4.0".into(),
            notes: None,
            reported: false,
        };
        assert_eq!(
            previous_version(Some(&same), "0.4.0"),
            None,
            "the other edition of the same version"
        );
    }

    #[test]
    fn history_is_read_back_and_a_bad_file_is_ignored() {
        let dir = std::env::temp_dir().join(format!("ancile-hist-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(super::read_history(&dir), None);
        let h = History {
            from: "0.3.0".into(),
            to: "0.4.0".into(),
            notes: Some("Fixes.".into()),
            reported: false,
        };
        super::write_history(&dir, &h);
        assert_eq!(super::read_history(&dir), Some(h));
        std::fs::write(super::history_path(&dir), "not json").unwrap();
        assert_eq!(super::read_history(&dir), None);
        std::fs::write(
            super::history_path(&dir),
            r#"{"from":"../..","to":"0.4.0"}"#,
        )
        .unwrap();
        assert_eq!(
            super::read_history(&dir),
            None,
            "a version that is not a version"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// Contract 3 against fake servers on this machine: what the check sends, what the download sends and where it
/// stops, and what each refusal is taken to mean. Nothing here reaches the network or the real keychain.
#[cfg(test)]
mod v3_tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::Arc;

    /// What a fake server was asked: the request line and the header block, lower-cased.
    type Seen = Arc<Mutex<Vec<(String, String)>>>;

    struct Fake {
        base: String,
        seen: Seen,
    }

    impl Fake {
        fn saw_authorization(&self) -> Vec<String> {
            self.seen
                .lock()
                .unwrap()
                .iter()
                .filter_map(|(_, h)| {
                    h.lines()
                        .find(|l| l.starts_with("authorization:"))
                        .map(str::to_owned)
                })
                .collect()
        }
        fn requests(&self) -> Vec<String> {
            self.seen
                .lock()
                .unwrap()
                .iter()
                .map(|(r, _)| r.clone())
                .collect()
        }
    }

    fn reply(status: &str, extra: &str, body: &str) -> String {
        format!(
            "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n{extra}\r\n{body}",
            body.len()
        )
    }

    /// A server that answers each request with `route(request line)`.
    fn serve(route: impl Fn(&str) -> String + Send + 'static) -> Fake {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let seen: Seen = Arc::new(Mutex::new(Vec::new()));
        let log = Arc::clone(&seen);
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut s) = stream else { break };
                let mut buf = Vec::new();
                let mut chunk = [0u8; 2048];
                while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
                    match s.read(&mut chunk) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => buf.extend_from_slice(&chunk[..n]),
                    }
                }
                // Read the body too: closing a socket with unread bytes resets it on Windows, and the
                // client then sees no answer at all (a POST whose body arrives after its headers).
                let head_end = buf
                    .windows(4)
                    .position(|w| w == b"\r\n\r\n")
                    .map_or(buf.len(), |p| p + 4);
                let want = String::from_utf8_lossy(&buf[..head_end])
                    .lines()
                    .find_map(|l| {
                        let (k, v) = l.split_once(':')?;
                        k.trim()
                            .eq_ignore_ascii_case("content-length")
                            .then(|| v.trim().parse::<usize>().ok())?
                    })
                    .unwrap_or(0);
                while buf.len() < head_end + want {
                    match s.read(&mut chunk) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => buf.extend_from_slice(&chunk[..n]),
                    }
                }
                let text = String::from_utf8_lossy(&buf).to_lowercase();
                let (line, headers) = text.split_once("\r\n").unwrap_or((&text, ""));
                log.lock()
                    .unwrap()
                    .push((line.to_string(), headers.to_string()));
                let _ = s.write_all(route(line).as_bytes());
            }
        });
        Fake {
            base: format!("http://127.0.0.1:{port}"),
            seen,
        }
    }

    fn mock_app(base: &str) -> tauri::AppHandle<tauri::test::MockRuntime> {
        let mut ctx = tauri::test::mock_context(tauri::test::noop_assets());
        ctx.config_mut().plugins.0.insert(
            "updater".into(),
            serde_json::json!({
                "pubkey": "dGVzdA==",
                "endpoints": [format!("{base}/api/updates/{{{{target}}}}/{{{{arch}}}}/{{{{current_version}}}}")],
                "dangerousInsecureTransportProtocol": true
            }),
        );
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(ctx)
            .unwrap();
        app.handle().clone()
    }

    fn metadata(download: &str) -> String {
        serde_json::json!({
            "version": "9.9.9",
            "notes": "Fixes.",
            "pub_date": "2026-10-28T00:00:00Z",
            "url": download,
            "signature": "c2ln",
            "edition": "pro",
            "downgrade": false
        })
        .to_string()
    }

    fn pro_url(base: &str) -> Url {
        Url::parse(
            &endpoint(Edition::Pro, Edition::Pro, "stable", None)
                .replace("https://ancile.nvx.sh", base),
        )
        .unwrap()
    }

    fn check(app: &tauri::AppHandle<tauri::test::MockRuntime>, url: Url) -> Option<Update> {
        let updater = app
            .updater_builder()
            .endpoints(vec![url])
            .unwrap()
            .version_comparator(|_, _| true)
            .build()
            .unwrap();
        tauri::async_runtime::block_on(updater.check()).unwrap()
    }

    #[test]
    fn the_pro_check_asks_for_contract_3_and_sends_no_authorization() {
        let api = serve(|_| {
            reply(
                "200 OK",
                "",
                &metadata("http://127.0.0.1:1/api/updates/download/rel_1"),
            )
        });
        let app = mock_app(&api.base);
        let update = check(&app, pro_url(&api.base)).expect("an update");
        let asked = api.requests();
        assert_eq!(asked.len(), 1);
        assert!(asked[0].contains("contract=3"), "{}", asked[0]);
        assert!(
            asked[0].contains("edition=pro&installed=pro"),
            "{}",
            asked[0]
        );
        assert!(
            api.saw_authorization().is_empty(),
            "the check carries no licence"
        );
        // Metadata only: the address to download from is the API's download route, by release id.
        assert!(update
            .download_url
            .as_str()
            .ends_with("/api/updates/download/rel_1"));
        assert_eq!(update.version, "9.9.9");
        assert!(download_needs_licence(&update));
        assert!(update
            .headers
            .get(tauri::http::header::AUTHORIZATION)
            .is_none());
    }

    #[test]
    fn a_free_check_is_as_it_was_and_asks_for_no_licence() {
        let u = endpoint(Edition::Free, Edition::Pro, "stable", None);
        assert!(!u.contains("contract="), "{u}");
        assert!(u.contains("edition=free&installed=pro"));
    }

    #[test]
    fn the_licence_goes_to_the_download_address_and_not_on_to_storage() {
        let storage = serve(|_| reply("200 OK", "", "bytes"));
        let storage_url = format!("{}/blob/rel_1", storage.base);
        let api = serve(move |line| {
            if line.contains("/download/") {
                reply("302 Found", &format!("location: {storage_url}\r\n"), "")
            } else {
                String::new()
            }
        });
        let app = mock_app(&api.base);
        let meta = serve({
            let dl = format!("{}/api/updates/download/rel_1", api.base);
            move |_| reply("200 OK", "", &metadata(&dl))
        });
        let mut update = check(&app, pro_url(&meta.base)).expect("an update");
        assert!(meta.saw_authorization().is_empty());

        update.headers.insert(
            tauri::http::header::AUTHORIZATION,
            bearer("lic-token-1").unwrap(),
        );
        // The download fails at the signature (the bytes are not a build), after both requests were made.
        let _ = tauri::async_runtime::block_on(update.download(|_, _| {}, || {}));

        assert_eq!(
            api.saw_authorization(),
            vec!["authorization: bearer lic-token-1".to_string()],
            "the download address gets the licence"
        );
        assert_eq!(
            storage.requests().len(),
            1,
            "the redirect was followed at once"
        );
        assert!(
            storage.saw_authorization().is_empty(),
            "storage, on another host, never sees it"
        );
    }

    #[test]
    fn the_device_proof_goes_with_the_licence_to_the_download_address_and_not_on_to_storage() {
        let storage = serve(|_| reply("200 OK", "", "bytes"));
        let storage_url = format!("{}/blob/rel_p", storage.base);
        let api = serve(move |line| {
            if line.contains("/download/") {
                reply("302 Found", &format!("location: {storage_url}\r\n"), "")
            } else {
                String::new()
            }
        });
        let app = mock_app(&api.base);
        let meta = serve({
            let dl = format!("{}/api/updates/download/rel_p", api.base);
            move |_| reply("200 OK", "", &metadata(&dl))
        });
        let mut update = check(&app, pro_url(&meta.base)).expect("an update");
        apply_licence(
            &mut update,
            Some("lic-token-2"),
            Some(("X-NVX-Device-Proof", "v1.1790000000.c2ln")),
        );
        let _ = tauri::async_runtime::block_on(update.download(|_, _| {}, || {}));

        let at_api: Vec<String> = api
            .seen
            .lock()
            .unwrap()
            .iter()
            .flat_map(|(_, h)| h.lines().map(str::to_owned).collect::<Vec<_>>())
            .collect();
        assert!(at_api.contains(&"x-nvx-device-proof: v1.1790000000.c2ln".to_string()));
        assert!(at_api.contains(&"authorization: bearer lic-token-2".to_string()));
        assert!(
            storage.saw_authorization().is_empty(),
            "storage, on another host, never sees the licence"
        );
        // The proof is a custom header, which the updater's client does not drop on the redirect. That is
        // harmless: it is signed over the download path, valid for two minutes, and accepted once, so
        // storage can do nothing with it. It is never sent to the metadata address (below).
        // Neither goes to the metadata address.
        assert!(!meta
            .seen
            .lock()
            .unwrap()
            .iter()
            .any(|(_, h)| h.contains("x-nvx-device-proof")));
    }

    #[test]
    fn a_proof_that_cannot_be_a_header_is_not_sent() {
        let api = serve(|_| reply("200 OK", "", "bytes"));
        let app = mock_app(&api.base);
        let meta = serve({
            let dl = format!("{}/api/updates/download/rel_q", api.base);
            move |_| reply("200 OK", "", &metadata(&dl))
        });
        let mut update = check(&app, pro_url(&meta.base)).unwrap();
        apply_licence(
            &mut update,
            None,
            Some(("X-NVX-Device-Proof", "bad\nvalue")),
        );
        assert!(update.headers.get("x-nvx-device-proof").is_none());
        apply_licence(&mut update, None, None);
        assert!(update.headers.is_empty());
    }

    #[test]
    fn the_proof_is_asked_of_core_with_the_service_token_and_the_download_path() {
        let core = serve(|line| {
            if line.starts_with("post /internal/v1/desktop/download-proof") {
                reply(
                    "200 OK",
                    "",
                    r#"{"name":"X-NVX-Device-Proof","value":"v1.1790000000.c2ln"}"#,
                )
            } else {
                reply("404 Not Found", "", "{}")
            }
        });
        let port: u16 = core.base.rsplit(':').next().unwrap().parse().unwrap();
        let got = ask_proof(port, "svc-token", "/api/updates/download/rel_1");
        assert_eq!(
            got,
            Some((
                "X-NVX-Device-Proof".to_string(),
                "v1.1790000000.c2ln".to_string()
            ))
        );
        let seen = core.seen.lock().unwrap();
        assert!(seen[0].1.contains("authorization: bearer svc-token"));
        // Core not answering is no proof, and the download goes ahead without one (nvx.sh then says why).
        assert_eq!(
            ask_proof(9, "svc-token", "/api/updates/download/rel_1"),
            None
        );
    }

    #[test]
    fn a_free_download_sends_nothing() {
        let api = serve(|_| reply("200 OK", "", "bytes"));
        let app = mock_app(&api.base);
        let meta = serve({
            let dl = format!("{}/api/updates/download/rel_2", api.base);
            move |_| {
                reply(
                    "200 OK",
                    "",
                    &metadata(&dl).replace("\"edition\":\"pro\"", "\"edition\":\"free\""),
                )
            }
        });
        let update = check(&app, pro_url(&meta.base)).unwrap();
        assert!(!download_needs_licence(&update));
        let _ = tauri::async_runtime::block_on(update.download(|_, _| {}, || {}));
        assert!(api.saw_authorization().is_empty());
    }

    #[test]
    fn every_answer_of_the_check_is_told_apart() {
        let cases: [(&str, &str, Refusal); 10] = [
            (
                "403 Forbidden",
                r#"{"error":{"code":"update.halted"}}"#,
                Refusal::Halted,
            ),
            (
                "403 Forbidden",
                r#"{"error":{"code":"update.moved_to_free"}}"#,
                Refusal::MovedToFree,
            ),
            (
                "403 Forbidden",
                r#"{"error":{"code":"update.needs_pro"}}"#,
                Refusal::NeedsPro,
            ),
            (
                "403 Forbidden",
                r#"{"error":"update.halted"}"#,
                Refusal::Halted,
            ),
            (
                "404 Not Found",
                r#"{"error":{"code":"update.not_found"}}"#,
                Refusal::Later,
            ),
            (
                "429 Too Many Requests",
                r#"{"error":{"code":"update.rate_limited"}}"#,
                Refusal::Later,
            ),
            (
                "503 Service Unavailable",
                r#"{"error":{"code":"update.unavailable"}}"#,
                Refusal::Later,
            ),
            (
                "403 Forbidden",
                r#"{"error":{"code":"something.new"}}"#,
                Refusal::Later,
            ),
            (
                "403 Forbidden",
                r#"{"error":{"code":"update.bad_proof"}}"#,
                Refusal::BadProof,
            ),
            (
                "403 Forbidden",
                r#"{"error":{"code":"update.below_signing_floor"}}"#,
                Refusal::BelowSigningFloor,
            ),
        ];
        for (status, body, want) in cases {
            let fake = serve({
                let (status, body) = (status.to_string(), body.to_string());
                move |_| reply(&status, "", &body)
            });
            let app = mock_app(&fake.base);
            let url = pro_url(&fake.base);
            // The updater plugin reports all of these alike, as "not found": the code is learned separately.
            let updater = app
                .updater_builder()
                .endpoints(vec![url.clone()])
                .unwrap()
                .build()
                .unwrap();
            assert!(
                tauri::async_runtime::block_on(updater.check()).is_err(),
                "{status}"
            );
            assert_eq!(
                learn_refusal(url.as_str(), None, None),
                want,
                "{status} {body}"
            );
            assert!(
                fake.saw_authorization().is_empty(),
                "no licence to the metadata address"
            );
        }
        // 204: nothing newer.
        let none = serve(|_| reply("204 No Content", "", ""));
        let app = mock_app(&none.base);
        assert!(check(&app, pro_url(&none.base)).is_none());
        // No answer at all: later, quietly.
        assert_eq!(
            learn_refusal("http://127.0.0.1:9/x", None, None),
            Refusal::Later
        );
    }

    #[test]
    fn a_refused_download_is_read_from_its_status_and_body() {
        for (status, body, want, code) in [
            (
                "403 Forbidden",
                r#"{"error":{"code":"update.halted"}}"#,
                Refusal::Halted,
                403u16,
            ),
            (
                "403 Forbidden",
                r#"{"error":{"code":"update.moved_to_free"}}"#,
                Refusal::MovedToFree,
                403,
            ),
            (
                "403 Forbidden",
                r#"{"error":{"code":"update.needs_pro"}}"#,
                Refusal::NeedsPro,
                403,
            ),
            (
                "403 Forbidden",
                r#"{"error":{"code":"update.below_signing_floor"}}"#,
                Refusal::BelowSigningFloor,
                403,
            ),
            (
                "404 Not Found",
                r#"{"error":{"code":"update.not_found"}}"#,
                Refusal::Later,
                404,
            ),
            (
                "429 Too Many Requests",
                r#"{"error":{"code":"update.rate_limited"}}"#,
                Refusal::Later,
                429,
            ),
            (
                "503 Service Unavailable",
                r#"{"error":{"code":"update.unavailable"}}"#,
                Refusal::Later,
                503,
            ),
        ] {
            let api = serve({
                let (status, body) = (status.to_string(), body.to_string());
                move |_| reply(&status, "", &body)
            });
            let app = mock_app(&api.base);
            let meta = serve({
                let dl = format!("{}/api/updates/download/rel_3", api.base);
                move |_| reply("200 OK", "", &metadata(&dl))
            });
            let mut update = check(&app, pro_url(&meta.base)).unwrap();
            update
                .headers
                .insert(tauri::http::header::AUTHORIZATION, bearer("t").unwrap());
            let err = tauri::async_runtime::block_on(update.download(|_, _| {}, || {}))
                .unwrap_err()
                .to_string();
            assert_eq!(status_in(&err), Some(code), "{err}");
            let learned = if code == 403 {
                learn_refusal(update.download_url.as_str(), Some("t"), None)
            } else {
                classify_refusal(code, "")
            };
            assert_eq!(learned, want, "{status}");
        }
        assert_eq!(
            status_in("Download request failed with status: 429 Too Many Requests"),
            Some(429)
        );
        assert_eq!(status_in("connection reset"), None);
    }

    #[test]
    fn the_last_refresh_decides_whether_pro_updates_are_asked_for() {
        // pro, or nothing said yet: as before.
        assert_eq!(wanted_edition(false, true, Some("pro")), Some(Edition::Pro));
        assert_eq!(wanted_edition(false, true, None), Some(Edition::Pro));
        assert_eq!(wanted_edition(true, false, None), Some(Edition::Pro));
        assert_eq!(wanted_edition(false, false, None), Some(Edition::Free));
        // free: the free edition, which for a Pro install is the downgrade.
        assert_eq!(
            wanted_edition(true, true, Some("free")),
            Some(Edition::Free)
        );
        assert_eq!(
            wanted_edition(false, true, Some("free")),
            Some(Edition::Free)
        );
        // halt: a Pro install keeps what it has and does not ask; a free one checks as free.
        assert_eq!(wanted_edition(true, true, Some("halt")), None);
        assert_eq!(
            wanted_edition(false, true, Some("halt")),
            Some(Edition::Free)
        );
        // A value from the future is no reason to stop.
        assert_eq!(
            wanted_edition(false, true, Some("later")),
            Some(Edition::Pro)
        );
    }

    #[test]
    fn a_licence_that_cannot_be_a_header_is_not_sent() {
        assert!(bearer("fine.token-1").is_some());
        assert!(bearer("bad\ntoken").is_none());
    }
}
