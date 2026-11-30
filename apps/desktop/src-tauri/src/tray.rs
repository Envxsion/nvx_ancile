// ------------------------------------------------------------------
//  Title    |  Tray
//  ID       |  desktop
// ------------------------------------------------------------------
//  Purpose  |  NVX Ancile in the tray: whether it is ready (or, in
//           |  Pro with the window hidden, "Running in the background"),
//           |  a way back to the window, the logs folder, and Quit
//           |  (which first looks for runs and approvals, then stops
//           |  every service cleanly). With updates on: the update on
//           |  offer (Pro arriving, Pro ended, or a newer version) and
//           |  "Check for updates".
//           |  DK4 (Free): the icon shows a dot while an approval
//           |  waits and pulses softly while a run is live; the menu
//           |  says "N waiting for you" (which opens the approval),
//           |  starts a new thread and lists the last five threads.
//           |  FC1: while the app follows a checkout (follow.rs) the menu
//           |  gains "Restart on the latest checkout"; a normal install
//           |  never shows it.
//  How      |  Counts come from the poll the shell already makes, so
//           |  nothing wakes at rest: the pulse is one thread that
//           |  exists only while runs > 0 and ends when they stop.
//           |  A private notebook's thread is "Private thread" (Core
//           |  names it so; this file never sees its real title).
//  Note     |  TODO(phase-5): "Quick ask" once a quick-ask window
//           |  exists, and "Pause automations for 1 hour" once
//           |  automations have a global pause. Pro items (spend,
//           |  compute nodes, sync) are not here.
// ------------------------------------------------------------------

use crate::core_api::{TrayList, TrayThread};
use crate::supervisor::Status;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

const TRAY_ID: &str = "ancile";

/// How long each pulse frame stays: slow enough to be soft, and nothing runs when no run is live.
const FRAME_MS: u64 = 450;
/// The icon's strength through one soft pulse (1.0 is the icon as it is).
const PULSE: [f32; 4] = [1.0, 0.78, 0.58, 0.78];
/// Signal violet, for the live-state dot.
const DOT: [u8; 3] = [0x7c, 0x5c, 0xff];

/// What the icon and menu show for the counts. Pure, so a test can set the counts and read the state.
#[derive(Debug, PartialEq, Eq)]
pub struct Look {
    /// A dot on the icon: an approval waits.
    pub dot: bool,
    /// The soft pulse: a run is live.
    pub pulse: bool,
    /// The menu line, present only while something waits.
    pub waiting: Option<String>,
}

pub fn look(approvals: u32, runs: u32) -> Look {
    Look {
        dot: approvals > 0,
        pulse: runs > 0,
        waiting: (approvals > 0).then(|| format!("{approvals} waiting for you")),
    }
}

/// The menu label of a thread. Core already names a private one; this makes sure of it here too.
pub fn thread_label(t: &TrayThread) -> String {
    if t.private {
        return "Private thread".to_string();
    }
    let title = t.title.trim();
    if title.is_empty() {
        "Untitled thread".to_string()
    } else {
        title.to_string()
    }
}

/// Only plain ids become a route: nothing else goes into an address.
pub fn thread_route(id: &str) -> Option<String> {
    let ok = !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    ok.then(|| format!("/t/{id}"))
}

/// Where "N waiting for you" goes: the oldest approval, or the start page when it is already answered.
pub fn approval_route(id: Option<&str>) -> String {
    match id {
        Some(id) if thread_route(id).is_some() => format!("/open/approval/{id}"),
        _ => "/".to_string(),
    }
}

/// The icon at `strength` (its own pixels scaled toward clear), with the violet dot at top right if asked.
pub fn paint(base: &[u8], w: u32, h: u32, strength: f32, dot: bool) -> Vec<u8> {
    let mut px = base.to_vec();
    for p in px.chunks_exact_mut(4) {
        p[3] = (p[3] as f32 * strength.clamp(0.0, 1.0)).round() as u8;
    }
    if dot {
        let r = (w.min(h) as f32 * 0.2).max(2.0);
        let (cx, cy) = (w as f32 - r - 1.0, r + 1.0);
        for y in 0..h {
            for x in 0..w {
                let d = ((x as f32 + 0.5 - cx).powi(2) + (y as f32 + 0.5 - cy).powi(2)).sqrt();
                if d <= r {
                    let i = ((y * w + x) * 4) as usize;
                    px[i..i + 3].copy_from_slice(&DOT);
                    px[i + 3] = 255;
                }
            }
        }
    }
    px
}

struct Menus {
    menu: Menu<tauri::Wry>,
    waiting: MenuItem<tauri::Wry>,
    new_thread: MenuItem<tauri::Wry>,
    recent: Submenu<tauri::Wry>,
    /// FC1: "Restart on the latest checkout", in the menu only while the app follows a checkout.
    follow: MenuItem<tauri::Wry>,
    open: MenuItem<tauri::Wry>,
}

static APPROVALS: AtomicU32 = AtomicU32::new(0);
static RUNS: AtomicU32 = AtomicU32::new(0);
static PULSING: AtomicBool = AtomicBool::new(false);
static WAITING_SHOWN: AtomicBool = AtomicBool::new(false);
static FOLLOW_SHOWN: AtomicBool = AtomicBool::new(false);
/// The last list drawn, so an unchanged answer redraws nothing.
static LIST: Mutex<Option<TrayList>> = Mutex::new(None);
static BASE: OnceLock<(Vec<u8>, u32, u32)> = OnceLock::new();

fn base_of(app: &AppHandle) -> Option<&'static (Vec<u8>, u32, u32)> {
    if let Some(b) = BASE.get() {
        return Some(b);
    }
    let icon = app.default_window_icon()?;
    Some(BASE.get_or_init(|| (icon.rgba().to_vec(), icon.width(), icon.height())))
}

fn set_frame(app: &AppHandle, frame: usize) {
    let (Some(tray), Some((base, w, h))) = (app.tray_by_id(TRAY_ID), base_of(app)) else {
        return;
    };
    let dot = APPROVALS.load(Ordering::SeqCst) > 0;
    let img = Image::new_owned(paint(base, *w, *h, PULSE[frame % PULSE.len()], dot), *w, *h);
    let _ = tray.set_icon(Some(img));
}

/// The pulse: one thread while runs are live, none at rest. It ends when the runs do, and the icon
/// settles on its still frame (with the dot, if an approval waits).
fn pulse(app: AppHandle) {
    if PULSING.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        let mut i = 0usize;
        loop {
            while RUNS.load(Ordering::SeqCst) > 0 {
                set_frame(&app, i);
                i = (i + 1) % PULSE.len();
                std::thread::sleep(Duration::from_millis(FRAME_MS));
            }
            set_frame(&app, 0);
            PULSING.store(false, Ordering::SeqCst);
            // A run began between the last look and the flag going down: carry on rather than miss it.
            if RUNS.load(Ordering::SeqCst) > 0 && !PULSING.swap(true, Ordering::SeqCst) {
                continue;
            }
            return;
        }
    });
}

/// The poll's counts. Called on every answer; changes the icon and the "waiting" line only when they move.
pub fn set_counts(app: &AppHandle, approvals: u32, runs: u32) {
    let before = APPROVALS.swap(approvals, Ordering::SeqCst);
    RUNS.store(runs, Ordering::SeqCst);
    let l = look(approvals, runs);
    if l.pulse {
        pulse(app.clone());
    } else if before != approvals && !PULSING.load(Ordering::SeqCst) {
        // At rest: one still icon, drawn only when the dot appears or goes.
        set_frame(app, 0);
    }
    if before != approvals {
        show_waiting(app, l.waiting.as_deref());
    }
}

fn show_waiting(app: &AppHandle, line: Option<&str>) {
    let Some(m) = app.try_state::<Menus>() else {
        return;
    };
    match line {
        Some(text) => {
            let _ = m.waiting.set_text(text);
            if !WAITING_SHOWN.swap(true, Ordering::SeqCst) {
                let at = m
                    .menu
                    .items()
                    .ok()
                    .and_then(|v| v.iter().position(|i| i.id() == m.new_thread.id()))
                    .unwrap_or(0);
                let _ = m.menu.insert(&m.waiting, at);
            }
        }
        None => {
            if WAITING_SHOWN.swap(false, Ordering::SeqCst) {
                let _ = m.menu.remove(&m.waiting);
            }
        }
    }
}

/// What the menu line for following a checkout is, and whether it is there: only while following.
pub const FOLLOW_ITEM: &str = "Restart on the latest checkout";

/// Put the "Restart on the latest checkout" line in the menu while the app follows a checkout, and take it
/// out otherwise. Quiet by default: a normal install never shows it.
pub fn show_follow(app: &AppHandle, on: bool) {
    let Some(m) = app.try_state::<Menus>() else {
        return;
    };
    if on {
        if !FOLLOW_SHOWN.swap(true, Ordering::SeqCst) {
            let at = m
                .menu
                .items()
                .ok()
                .and_then(|v| v.iter().position(|i| i.id() == m.open.id()))
                .unwrap_or(0);
            let _ = m.menu.insert(&m.follow, at);
        }
    } else if FOLLOW_SHOWN.swap(false, Ordering::SeqCst) {
        let _ = m.menu.remove(&m.follow);
    }
}

/// Core's list for the menu: redrawn only when it differs from the last one drawn.
pub fn set_list(app: &AppHandle, list: TrayList) {
    {
        let mut last = LIST.lock().unwrap();
        if last.as_ref() == Some(&list) {
            return;
        }
        *last = Some(list.clone());
    }
    let Some(m) = app.try_state::<Menus>() else {
        return;
    };
    if let Ok(old) = m.recent.items() {
        for item in old {
            let _ = m.recent.remove(&item);
        }
    }
    for t in list
        .threads
        .iter()
        .filter(|t| thread_route(&t.id).is_some())
    {
        if let Ok(item) = MenuItem::with_id(
            app,
            format!("thread:{}", t.id),
            thread_label(t),
            true,
            None::<&str>,
        ) {
            let _ = m.recent.append(&item);
        }
    }
    let _ = m.recent.set_enabled(!list.threads.is_empty());
    if let Some(approvals) = app.try_state::<ApprovalId>() {
        *approvals.0.lock().unwrap() = list.approval;
    }
}

struct ApprovalId(Mutex<Option<String>>);

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let status = MenuItem::with_id(app, "status", "Starting", false, None::<&str>)?;
    let waiting = MenuItem::with_id(app, "waiting", "0 waiting for you", true, None::<&str>)?;
    let new_thread = MenuItem::with_id(app, "new_thread", "New thread", true, None::<&str>)?;
    let recent = Submenu::with_id(app, "recent", "Recent threads", false)?;
    let open = MenuItem::with_id(app, "open", "Open NVX Ancile", true, None::<&str>)?;
    // FC1: made now, put in the menu only while following (show_follow).
    let follow = MenuItem::with_id(app, "follow_restart", FOLLOW_ITEM, true, None::<&str>)?;
    let logs = MenuItem::with_id(app, "logs", "Open the logs folder", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit NVX Ancile", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    #[cfg(not(feature = "updater"))]
    let menu = Menu::with_items(
        app,
        &[
            &status,
            &sep,
            &new_thread,
            &recent,
            &sep,
            &open,
            &logs,
            &sep,
            &quit,
        ],
    )?;
    // With updates on, a line that offers an update once one is found.
    #[cfg(feature = "updater")]
    let menu = {
        let update = MenuItem::with_id(app, "update", "Up to date", false, None::<&str>)?;
        let check = MenuItem::with_id(app, "check", "Check for updates", true, None::<&str>)?;
        let menu = Menu::with_items(
            app,
            &[
                &status,
                &update,
                &check,
                &sep,
                &new_thread,
                &recent,
                &sep,
                &open,
                &logs,
                &sep,
                &quit,
            ],
        )?;
        app.manage(crate::updates::TrayLine(update));
        menu
    };
    app.manage(StatusItem(status));
    app.manage(ApprovalId(Mutex::new(None)));
    app.manage(Menus {
        menu: menu.clone(),
        waiting,
        new_thread,
        recent,
        follow,
        open,
    });

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(app.default_window_icon().cloned().expect("app icon"))
        .tooltip("NVX Ancile: starting")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => crate::show_main(app),
            "waiting" => {
                let id = app
                    .try_state::<ApprovalId>()
                    .and_then(|a| a.0.lock().unwrap().clone());
                crate::open_route(app, approval_route(id.as_deref()));
            }
            "new_thread" => crate::open_route(app, "/open/new".to_string()),
            other if other.starts_with("thread:") => {
                if let Some(route) = thread_route(&other["thread:".len()..]) {
                    crate::open_route(app, route);
                }
            }
            "follow_restart" => crate::follow::restart(app),
            "logs" => {
                if let Some(sup) = crate::supervisor_of(app) {
                    open_folder(&sup.layout().logs);
                }
            }
            "quit" => crate::shell::request_quit(app),
            #[cfg(feature = "updater")]
            "update" => crate::updates::install(app.clone()),
            #[cfg(feature = "updater")]
            "check" => crate::updates::check_now(app.clone()),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                crate::show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

struct StatusItem(MenuItem<tauri::Wry>);

/// Pro: the window is hidden and scheduled work carries on.
static BACKGROUND: AtomicBool = AtomicBool::new(false);
static HEADLINE: Mutex<String> = Mutex::new(String::new());

/// What the first line says: the background mode wins over "Ready".
pub fn line(headline: &str, background: bool) -> String {
    if background && (headline == "Ready" || headline.starts_with("Ready. Warming")) {
        "Running in the background".to_string()
    } else {
        headline.to_string()
    }
}

fn render(app: &AppHandle) {
    let text = line(&HEADLINE.lock().unwrap(), BACKGROUND.load(Ordering::SeqCst));
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(format!("NVX Ancile: {text}")));
    }
    if let Some(item) = app.try_state::<StatusItem>() {
        let _ = item.0.set_text(text);
    }
}

/// Mirror the supervisor's status in the tray tooltip and first menu line.
pub fn refresh(app: &AppHandle, status: &Status) {
    *HEADLINE.lock().unwrap() = status.message.clone();
    render(app);
}

/// Core says Pro keeps scheduled work going, and the window is hidden.
pub fn set_background(app: &AppHandle, on: bool) {
    if BACKGROUND.swap(on, Ordering::SeqCst) != on {
        render(app);
    }
}

fn open_folder(path: &std::path::Path) {
    let program = if cfg!(windows) {
        "explorer"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    let _ = std::process::Command::new(program).arg(path).spawn();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_look_follows_the_counts() {
        assert_eq!(
            look(0, 0),
            Look {
                dot: false,
                pulse: false,
                waiting: None
            },
            "at rest: no dot, no pulse, no line"
        );
        assert_eq!(
            look(1, 0),
            Look {
                dot: true,
                pulse: false,
                waiting: Some("1 waiting for you".into())
            }
        );
        assert_eq!(
            look(3, 2),
            Look {
                dot: true,
                pulse: true,
                waiting: Some("3 waiting for you".into())
            }
        );
        let l = look(0, 1);
        assert!(l.pulse && !l.dot && l.waiting.is_none());
    }

    #[test]
    fn a_private_thread_is_named_so_whatever_its_title() {
        let t = TrayThread {
            id: "thr_1".into(),
            title: "Tax return 2026".into(),
            private: true,
        };
        assert_eq!(thread_label(&t), "Private thread");
        let open = TrayThread {
            id: "thr_2".into(),
            title: " Holiday ".into(),
            private: false,
        };
        assert_eq!(thread_label(&open), "Holiday");
        let blank = TrayThread {
            id: "thr_3".into(),
            title: "  ".into(),
            private: false,
        };
        assert_eq!(thread_label(&blank), "Untitled thread");
    }

    #[test]
    fn only_plain_ids_become_routes() {
        assert_eq!(thread_route("thr_1-a").as_deref(), Some("/t/thr_1-a"));
        assert_eq!(thread_route("../x"), None);
        assert_eq!(thread_route("a?b=c"), None);
        assert_eq!(thread_route(""), None);
        assert_eq!(approval_route(Some("apr_1")), "/open/approval/apr_1");
        assert_eq!(approval_route(Some("a/../b")), "/");
        assert_eq!(approval_route(None), "/");
    }

    #[test]
    fn the_icon_fades_for_the_pulse_and_gets_a_dot_for_a_waiting_request() {
        let (w, h) = (16u32, 16u32);
        let base = vec![200u8; (w * h * 4) as usize];
        let still = paint(&base, w, h, 1.0, false);
        assert_eq!(still, base, "the still frame is the icon itself");
        let faded = paint(&base, w, h, 0.5, false);
        assert_eq!(faded[3], 100);
        assert_eq!(faded[0], 200, "colour is kept; only strength moves");
        let dotted = paint(&base, w, h, 1.0, true);
        // The top-right corner holds the violet dot, fully drawn; the opposite corner is untouched.
        let at = |x: u32, y: u32| ((y * w + x) * 4) as usize;
        let i = at(w - 4, 4);
        assert_eq!(&dotted[i..i + 4], &[0x7c, 0x5c, 0xff, 255]);
        let j = at(0, h - 1);
        assert_eq!(&dotted[j..j + 4], &base[j..j + 4]);
        // Every pulse frame is a valid strength, and the cycle starts and returns to full.
        assert!(PULSE.iter().all(|s| *s > 0.0 && *s <= 1.0));
        assert_eq!(PULSE[0], 1.0);
    }

    #[test]
    fn the_follow_line_says_what_it_does_in_the_houses_words() {
        assert_eq!(FOLLOW_ITEM, "Restart on the latest checkout");
        assert!(!FOLLOW_ITEM.contains('\u{2014}'));
        // Sentence case, and it names the action, as the Cockpit's button for the same thing does.
        assert!(FOLLOW_ITEM.starts_with("Restart"));
        assert_eq!(FOLLOW_ITEM.chars().filter(|c| c.is_uppercase()).count(), 1);
    }

    #[test]
    fn the_background_line_replaces_ready_but_never_a_problem() {
        assert_eq!(line("Ready", true), "Running in the background");
        assert_eq!(
            line("Ready. Warming up: sources and search", true),
            "Running in the background"
        );
        assert_eq!(line("Ready", false), "Ready");
        assert_eq!(
            line("Ready, but sources and search did not start", false),
            "Ready, but sources and search did not start"
        );
        assert_eq!(
            line("Ready, but sources and search did not start", true),
            "Ready, but sources and search did not start",
            "a problem is never hidden behind the background line"
        );
        assert_eq!(
            line("A service keeps stopping", true),
            "A service keeps stopping"
        );
        assert_eq!(line("Starting", true), "Starting");
    }
}
