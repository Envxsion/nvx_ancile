// ------------------------------------------------------------------
//  Title    |  NVX Ancile desktop
//  ID       |  desktop
// ------------------------------------------------------------------
//  Purpose  |  The app people install: a window, every service run
//           |  for them, no Node, Python or Docker to set up. More
//           |  windows on the same Cockpit when the Cockpit asks.
//  How      |  On launch: the window opens where it was left (hidden
//           |  until placed), the start-up screen, secrets from the OS
//           |  keychain, then the supervisor starts the services side
//           |  by side and the window moves to the Cockpit that Core
//           |  serves on its own host name (<label>.ancile.localhost, never
//           |  localhost: layout.rs) as soon as Core is ready, connected
//           |  to Core first (Core answers only its owner: the window
//           |  spends a one-time pairing code, core_api.rs, so the
//           |  install key never reaches the page). One
//           |  instance only; a second launch (or an ancile:// link,
//           |  deeplink.rs) focuses the first and opens the link in it.
//           |  "Open in new window" in the Cockpit is a window.open to
//           |  one of its own pages; `on_new_window` hears it and
//           |  `open_window` opens a real window of its own on that
//           |  page: paired with Core like the first, placed where the
//           |  last window on that monitor was (window_state.rs), and
//           |  titled from its page. Closing the window asks
//           |  once whether to keep running in the tray or quit, then
//           |  does that (shell.rs); quitting checks for live runs and
//           |  stops every service, Postgres last and cleanly.
//  Note     |  The Cockpit is a remote page to Tauri and gets no
//           |  native APIs (capabilities/default.json covers only the
//           |  start-up screen). It learns it runs on the desktop from
//           |  an initialisation script that sets __NVX_DESKTOP__.
// ------------------------------------------------------------------

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod closing;
mod core_api;
mod dbwatch;
mod deeplink;
mod follow;
mod hardware;
mod host_secret;
mod layout;
mod links;
mod notify;
mod pgpass;
// Update scheduling is used only by the updater.
#[cfg_attr(not(feature = "updater"), allow(dead_code))]
mod schedule;
mod secrets;
mod shell;
mod supervisor;
mod tray;
#[cfg(feature = "updater")]
mod updates;
mod window_state;

use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use supervisor::Supervisor;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_deep_link::DeepLinkExt;

/// Where to send the window once Core is ready (a deep link may set it).
struct Pending(Mutex<Option<String>>);

/// The link just opened: the same one arriving twice (the second launch and the
/// deep-link plugin both hear it) opens once.
static LAST_ROUTE: Mutex<Option<(String, Instant)>> = Mutex::new(None);

pub fn supervisor_of(app: &AppHandle) -> Option<Arc<Supervisor>> {
    app.try_state::<Arc<Supervisor>>().map(|s| Arc::clone(&s))
}

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Open a place in the Cockpit: a link, or a click on a notification. It only
/// opens a place; nothing is sent, approved or spent (deeplink.rs).
pub(crate) fn open_route(app: &AppHandle, route: String) {
    {
        let mut last = LAST_ROUTE.lock().unwrap();
        if let Some((r, at)) = last.as_ref() {
            if *r == route && at.elapsed() < Duration::from_millis(1500) {
                return;
            }
        }
        *last = Some((route.clone(), Instant::now()));
    }
    show_main(app);
    let ready = supervisor_of(app)
        .map(|s| s.status().core_ready)
        .unwrap_or(false);
    if !ready {
        *app.state::<Pending>().0.lock().unwrap() = Some(route);
        return;
    }
    navigate(app, &route);
}

/// Where the first window opens: the Cockpit's start page, or its safe mode (ST1c) when the app was started
/// with `--safe-mode` or `NVX_ANCILE_SAFE_MODE=1`. Safe mode starts with the default look, no extensions and
/// no custom CSS; the Cockpit says so and offers to find the cause.
pub(crate) fn start_route(args: impl IntoIterator<Item = String>, env: Option<String>) -> String {
    let flag = args.into_iter().any(|a| a == "--safe-mode") || env.as_deref() == Some("1");
    if flag { "/?safe=1".into() } else { "/".into() }
}

/// Every service started again (after a restore from Core's start-up screen): open the Cockpit afresh.
pub(crate) fn reload_main(app: &AppHandle) {
    navigate(app, "/");
}

/// True when the system is set to light apps (Windows reads the personalisation key; elsewhere
/// the page's own `prefers-color-scheme` takes over once it paints). Any failure means dark.
fn os_prefers_light() -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let out = std::process::Command::new("reg")
            .args([
                "query",
                r"HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                "/v",
                "AppsUseLightTheme",
            ])
            .creation_flags(0x0800_0000)
            .output();
        return out
            .map(|o| String::from_utf8_lossy(&o.stdout).trim_end().ends_with("0x1"))
            .unwrap_or(false);
    }
    #[cfg(not(windows))]
    false
}

/// Open `route` in the window, connected to Core first. Core answers only its owner, so the window goes
/// through Core's pairing address (a one-time code, core_api::pair_address), which sets the window's
/// session and redirects to `route`. If Core cannot pair it, the window still opens the route, and
/// the Cockpit says it is not connected.
fn navigate(app: &AppHandle, route: &str) {
    let (Some(sup), Some(w)) = (supervisor_of(app), app.get_webview_window("main")) else {
        return;
    };
    let layout = sup.layout();
    let target = match core_api::pair_address(layout.ports.core, &layout.cockpit_url(), route) {
        Ok(address) => address,
        Err(why) => {
            log::warn!("the window could not be connected to Core: {why}");
            format!("{}{}", layout.cockpit_url(), route)
        }
    };
    if let Ok(url) = Url::parse(&target) {
        let _ = w.navigate(url);
    }
}

/// What every Cockpit window is built with: the first one and the ones opened later.
struct Chrome {
    /// The Cockpit's own origin (layout.rs cockpit_url): the only address a link may stay in this window on.
    core_url: String,
    /// The theme the Cockpit last saved (Core writes it to <data>/theme); None follows the system.
    theme: Option<tauri::Theme>,
    light: bool,
    theme_word: &'static str,
}

impl Chrome {
    fn read(data: &Path, core_url: String) -> Chrome {
        let saved = std::fs::read_to_string(data.join("theme"))
            .ok()
            .map(|t| t.trim().to_string());
        let light = match saved.as_deref() {
            Some("light") => true,
            Some("dark") => false,
            _ => os_prefers_light(),
        };
        Chrome {
            core_url,
            theme: match saved.as_deref() {
                Some("dark") => Some(tauri::Theme::Dark),
                Some("light") => Some(tauri::Theme::Light),
                _ => None,
            },
            light,
            theme_word: if light { "light" } else { "dark" },
        }
    }
}

/// Build a Cockpit window, hidden until it is placed. The first is labelled "main"; every window after
/// it takes its title from its page, and a window.open from any of them opens yet another (open_window).
fn cockpit_window(
    app: &AppHandle,
    label: &str,
    url: WebviewUrl,
    plan: &window_state::Plan,
    chrome: &Chrome,
) -> tauri::Result<tauri::WebviewWindow> {
    // Links: the Cockpit stays here, web and mail links go to the system, and every other scheme
    // does nothing (links.rs).
    let core_nav = chrome.core_url.clone();
    let core_new = chrome.core_url.clone();
    let opener = label.to_string();
    let handle = app.clone();
    let on_load = app.clone();
    let mut window = WebviewWindowBuilder::new(app, label, url)
        .title("NVX Ancile")
        .inner_size(plan.width, plan.height)
        .min_inner_size(
            window_state::MIN_SIZE.0.min(plan.width),
            window_state::MIN_SIZE.1.min(plan.height),
        )
        // Placed first, shown after: nothing jumps.
        .visible(false)
        // Follows the system theme; the paint behind the page matches it (D7).
        .theme(chrome.theme)
        .background_color(if chrome.light {
            tauri::webview::Color(246, 246, 242, 255)
        } else {
            tauri::webview::Color(8, 9, 10, 255)
        })
        .on_navigation(move |url| match links::decide(url, &core_nav) {
            links::Action::Stay => true,
            links::Action::External => {
                open_external(url);
                false
            }
            links::Action::Refuse => {
                log::warn!("refused a link with the scheme {}", url.scheme());
                false
            }
        })
        .on_new_window(move |url, _features| match links::decide(&url, &core_new) {
            links::Action::Stay => match links::cockpit_route(&url, &core_new) {
                // "Open in new window": a page of the Cockpit gets a window of its own.
                Some(route) => {
                    open_window(&handle, route, opener.clone());
                    NewWindowResponse::Deny
                }
                // A file Core serves (a source's original): its own window.
                None => NewWindowResponse::Allow,
            },
            links::Action::External => {
                open_external(&url);
                NewWindowResponse::Deny
            }
            links::Action::Refuse => {
                log::warn!("refused a link with the scheme {}", url.scheme());
                NewWindowResponse::Deny
            }
        })
        .initialization_script(format!(
            "window.__NVX_DESKTOP__ = Object.freeze({{ version: {:?}, hardware: {} }}); window.__NVX_THEME__ = {:?};",
            env!("CARGO_PKG_VERSION"),
            serde_json::to_string(hardware::read()).unwrap_or_else(|_| "{}".into()),
            chrome.theme_word
        ))
        // A8: the start-up page gets the status as it is once it has loaded (later changes are pushed
        // as they happen, supervisor.rs push_status). No page has the Tauri global.
        .on_page_load(move |_window, payload| {
            if payload.event() != PageLoadEvent::Finished {
                return;
            }
            if let Some(sup) = supervisor_of(&on_load) {
                supervisor::push_status(&on_load, &sup.status());
            }
        });
    if label != "main" {
        // The first window keeps its own title (it counts what waits for you); the others follow
        // their page, so the taskbar and Alt+Tab tell a thread from a notebook.
        window = window.on_document_title_changed(|w, title| {
            let _ = w.set_title(&shell::page_title(&title));
        });
    }
    if matches!(plan.spot, window_state::Spot::Centre) {
        window = window.center();
    }
    window.build()
}

static NEXT_WINDOW: AtomicU32 = AtomicU32::new(1);

/// Open a page of the Cockpit in a window of its own. `opener` is the label of the window that asked:
/// the new one opens on its monitor. Runs on its own thread: it asks Core for a pairing code and
/// builds a window, and neither may stall the window that asked.
pub(crate) fn open_window(app: &AppHandle, route: String, opener: String) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(why) = open_window_now(&app, &route, &opener) {
            log::warn!("could not open a new window: {why}");
        }
    });
}

fn open_window_now(app: &AppHandle, route: &str, opener: &str) -> Result<(), String> {
    let sup = supervisor_of(app).ok_or("the app is still starting")?;
    if !sup.status().core_ready {
        return Err("Core is not ready yet".into());
    }
    let layout = sup.layout().clone();
    let shell = shell::shell_of(app).ok_or("the shell is not up")?;
    let chrome = Chrome::read(&layout.data, layout.cockpit_url());
    // Where: the monitor of the window that asked, at the place that monitor remembers.
    let (screens, primary) = shell::monitors(app);
    let opener_at = shell::monitor_key_of(app, opener);
    let plan = window_state::plan_new(
        &shell.places(),
        &screens,
        primary,
        opener_at.as_deref(),
        &shell::window_positions(app),
    );
    // Connected to Core the way the first window is (a one-time code, core_api::pair_address).
    let target = match core_api::pair_address(layout.ports.core, &layout.cockpit_url(), route) {
        Ok(address) => address,
        Err(why) => {
            log::warn!("a new window could not be connected to Core: {why}");
            format!("{}{}", layout.cockpit_url(), route)
        }
    };
    let url = Url::parse(&target).map_err(|e| e.to_string())?;
    let label = format!("w{}", NEXT_WINDOW.fetch_add(1, Ordering::SeqCst));
    let window = cockpit_window(app, &label, WebviewUrl::External(url), &plan, &chrome)
        .map_err(|e| e.to_string())?;
    shell::apply_plan(&window, &plan);
    let _ = window.show();
    let _ = window.set_focus();
    Ok(())
}

/// A web or mail link from the Cockpit: the system browser or mail client
/// opens it, never this window.
fn open_external(url: &Url) {
    if let Err(e) = tauri_plugin_opener::open_url(url.as_str(), None::<&str>) {
        log::warn!("could not open a link outside the app: {e}");
    }
}

fn init_logging(dir: &std::path::Path) {
    use simplelog::{Config, LevelFilter, WriteLogger};
    if let Ok(file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("desktop.log"))
    {
        let _ = WriteLogger::init(LevelFilter::Info, Config::default(), file);
    }
}

fn main() {
    #[allow(unused_mut)] // reassigned only with the updater feature
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            // A second launch: bring this one forward, and open the link it was
            // given (the deep-link plugin hears it too; open_route opens it once).
            show_main(app);
            for url in deeplink::links_in_args(&argv) {
                if let Some(route) = deeplink::route_for(&url) {
                    open_route(app, route);
                }
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init());
    #[cfg(not(windows))]
    {
        builder = builder.plugin(tauri_plugin_notification::init());
    }
    #[cfg(feature = "updater")]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    let app = builder
        .on_window_event(shell::on_window_event)
        .setup(|app| {
            let handle = app.handle().clone();
            let mut resources = app.path().resource_dir()?;
            // `cargo run` does not copy bundled resources: use the source tree's.
            if cfg!(debug_assertions) && !resources.join("sidecars").exists() {
                resources = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
            }
            let os_data = app.path().data_dir()?;
            let layout = layout::Layout::new(&resources, &os_data)?;
            init_logging(&layout.logs);
            let shell = shell::init(&handle, &layout.data);
            // Where the window opens: where it was left, fitted to the screens connected now.
            let (screens, primary) = shell::monitors(&handle);
            let plan = window_state::plan(shell.saved().as_ref(), &screens, primary);
            log::info!(
                "NVX Ancile {} starting; data in {}",
                env!("CARGO_PKG_VERSION"),
                layout.data.display()
            );

            let chrome = Chrome::read(&layout.data, layout.cockpit_url());
            let window = cockpit_window(
                &handle,
                "main",
                WebviewUrl::App("index.html".into()),
                &plan,
                &chrome,
            )?;
            shell::apply_plan(&window, &plan);
            let _ = window.show();

            app.manage(Pending(Mutex::new(None)));
            #[cfg(feature = "updater")]
            app.manage(updates::Waiting(Mutex::new(None)));
            // No tray (some Linux desktops): closing the window quits instead of hiding it.
            if let Err(e) = tray::install(&handle) {
                log::warn!("no tray icon, so closing the window will quit: {e}");
                shell.set_tray(false);
            }

            #[cfg(any(windows, target_os = "linux"))]
            if cfg!(debug_assertions) {
                // Installers register ancile:// for real; a dev build registers itself.
                let _ = app.deep_link().register_all();
            }
            let links = handle.clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    if let Some(route) = deeplink::route_for(&url) {
                        open_route(&links, route);
                    }
                }
            });
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                if let Some(route) = urls.iter().find_map(deeplink::route_for) {
                    *app.state::<Pending>().0.lock().unwrap() = Some(route);
                }
            }

            let profile =
                std::env::var("ANCILE_DESKTOP_PROFILE").unwrap_or_else(|_| "default".into());
            let secrets = match secrets::load_or_create(&profile) {
                Ok(s) => s,
                Err(e) => {
                    log::error!("{e}");
                    std::collections::BTreeMap::new()
                }
            };
            let sup = Supervisor::new(handle.clone(), layout, secrets, &profile);
            app.manage(Arc::clone(&sup));

            std::thread::spawn(move || match sup.start_all() {
                Ok(()) => {
                    let route = handle
                        .state::<Pending>()
                        .0
                        .lock()
                        .unwrap()
                        .take()
                        .unwrap_or_else(|| start_route(std::env::args(), std::env::var("NVX_ANCILE_SAFE_MODE").ok()));
                    navigate(&handle, &route);
                    // Core is up: poll it for notifications and commands (shell.rs).
                    shell::start_polling(handle.clone());
                    // Services are up: say what changed if this start follows an update,
                    // then look for an update now, and every few hours.
                    #[cfg(feature = "updater")]
                    {
                        updates::report_if_updated(&handle);
                        updates::spawn(handle.clone());
                    }
                }
                Err(e) => log::error!("start-up failed: {e}"),
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("NVX Ancile could not start its window");

    app.run(|app, event| {
        shell::on_run_event(app, &event);
        if let tauri::RunEvent::Exit = event {
            if let Some(sup) = supervisor_of(app) {
                sup.shutdown();
            }
            // "When I quit": the update the person chose goes in as the app leaves.
            #[cfg(feature = "updater")]
            updates::install_on_quit(app);
        }
    });
}

#[cfg(test)]
mod start_route_tests {
    use super::start_route;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn opens_the_start_page_unless_asked_for_safe_mode() {
        assert_eq!(start_route(args(&["ancile"]), None), "/");
        assert_eq!(start_route(args(&["ancile"]), Some("0".into())), "/");
        assert_eq!(start_route(args(&["ancile", "--safe-mode"]), None), "/?safe=1");
        assert_eq!(start_route(args(&["ancile"]), Some("1".into())), "/?safe=1");
    }
}
