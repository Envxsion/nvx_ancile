// ------------------------------------------------------------------
//  Title    |  Links out of the window
//  ID       |  desktop
// ------------------------------------------------------------------
//  Purpose  |  Decide what a click on a link does in the Cockpit
//           |  window: stay (the Cockpit and the start-up screen),
//           |  open in the system browser (http, https, mailto), or
//           |  nothing at all (every other scheme).
//  How      |  main.rs calls decide() from the webview's navigation
//           |  and new-window handlers, and opens external links with
//           |  the opener plugin from Rust. The Cockpit never gets the
//           |  plugin's commands: capabilities/default.json is unchanged.
//           |  A window.open to one of the Cockpit's own pages (a thread,
//           |  a notebook, Settings...) is the Cockpit asking for a
//           |  window of its own (W1): `cockpit_route` says which page,
//           |  and main.rs opens a real window on it. Any other address
//           |  on Core (a source's original file) keeps the plain window.
//  Note     |  Without a new-window handler WebView2 swallows every
//           |  target="_blank" click, which is why links did nothing.
// ------------------------------------------------------------------

use tauri::Url;

#[derive(Debug, PartialEq, Eq)]
pub enum Action {
    /// Load it in this window: the Cockpit or the start-up screen.
    Stay,
    /// Hand it to the system browser or mail client.
    External,
    /// Do nothing.
    Refuse,
}

/// `core` is Core's origin, e.g. `http://127.0.0.1:8787`.
pub fn decide(url: &Url, core: &str) -> Action {
    match url.scheme() {
        // The bundled start-up screen (tauri://localhost on macOS and Linux,
        // http://tauri.localhost on Windows).
        "tauri" => Action::Stay,
        "about" if url.as_str() == "about:blank" => Action::Stay,
        "http" | "https" => {
            let origin = url.origin().ascii_serialization();
            if origin == core.trim_end_matches('/') || url.host_str() == Some("tauri.localhost") {
                Action::Stay
            } else {
                Action::External
            }
        }
        "mailto" => Action::External,
        _ => Action::Refuse,
    }
}

/// The first path segment of every page the Cockpit routes (apps/cockpit/src/router.tsx). Anything
/// else under Core's origin (`/api/...`) is a resource, not a page.
const PAGES: [&str; 8] = [
    "t",
    "n",
    "settings",
    "admin",
    "flows",
    "automations",
    "setup",
    "open",
];

/// The path (with its query and fragment) of a Cockpit page on `core`, for a window of its own.
/// None for anything else: another origin, the start-up screen, a file or an API address.
pub fn cockpit_route(url: &Url, core: &str) -> Option<String> {
    if !matches!(url.scheme(), "http" | "https")
        || url.origin().ascii_serialization() != core.trim_end_matches('/')
    {
        return None;
    }
    let path = url.path();
    let first = path.trim_start_matches('/').split('/').next().unwrap_or("");
    if path != "/" && !PAGES.contains(&first) {
        return None;
    }
    let mut route = path.to_string();
    if let Some(q) = url.query() {
        route.push('?');
        route.push_str(q);
    }
    if let Some(f) = url.fragment() {
        route.push('#');
        route.push_str(f);
    }
    Some(route)
}

#[cfg(test)]
mod tests {
    use super::*;

    const CORE: &str = "http://127.0.0.1:8787";

    fn route(s: &str) -> Option<String> {
        cockpit_route(&Url::parse(s).unwrap(), CORE)
    }

    #[test]
    fn a_cockpit_page_is_a_request_for_a_window_with_its_view() {
        assert_eq!(
            route("http://127.0.0.1:8787/t/thr_1?panel=sources&m=msg_2").as_deref(),
            Some("/t/thr_1?panel=sources&m=msg_2")
        );
        assert_eq!(
            route("http://127.0.0.1:8787/n/nbk_1").as_deref(),
            Some("/n/nbk_1")
        );
        assert_eq!(
            route("http://127.0.0.1:8787/admin/logs?level=error&follow=1").as_deref(),
            Some("/admin/logs?level=error&follow=1")
        );
        assert_eq!(
            route("http://127.0.0.1:8787/t/thr_1#msg_9").as_deref(),
            Some("/t/thr_1#msg_9")
        );
        assert_eq!(route("http://127.0.0.1:8787/").as_deref(), Some("/"));
    }

    #[test]
    fn files_the_api_and_other_places_keep_the_plain_window() {
        // A source's original opens as Core serves it, in a window of its own, as before.
        assert_eq!(route("http://127.0.0.1:8787/api/v1/sources/s1/file"), None);
        assert_eq!(
            route("http://127.0.0.1:8787/internal/v1/desktop/poll"),
            None
        );
        assert_eq!(route("http://127.0.0.1:8787/events"), None);
        // A dot segment cannot walk out of a page into the API.
        assert_eq!(route("http://127.0.0.1:8787/t/../api/v1/threads"), None);
        // Not Core, not http: not ours to open a window on.
        assert_eq!(route("http://127.0.0.1:9999/t/thr_1"), None);
        assert_eq!(route("https://example.com/t/thr_1"), None);
        assert_eq!(route("tauri://localhost/index.html"), None);
        assert_eq!(route("javascript:alert(1)"), None);
    }

    fn d(s: &str) -> Action {
        decide(&Url::parse(s).unwrap(), CORE)
    }

    #[test]
    fn the_cockpit_and_the_start_up_screen_stay() {
        assert_eq!(d("http://127.0.0.1:8787/notebooks/abc"), Action::Stay);
        assert_eq!(d("http://tauri.localhost/index.html"), Action::Stay);
        assert_eq!(d("tauri://localhost/index.html"), Action::Stay);
        assert_eq!(d("about:blank"), Action::Stay);
    }

    #[test]
    fn web_and_mail_links_open_outside() {
        assert_eq!(d("https://nvx.sh/docs"), Action::External);
        assert_eq!(d("http://example.com"), Action::External);
        assert_eq!(d("mailto:hello@nvx.sh"), Action::External);
        // Another port on this machine is not the Cockpit.
        assert_eq!(d("http://127.0.0.1:9999/"), Action::External);
    }

    #[test]
    fn other_schemes_do_nothing() {
        assert_eq!(d("file:///C:/Windows/System32/calc.exe"), Action::Refuse);
        assert_eq!(d("javascript:alert(1)"), Action::Refuse);
        assert_eq!(d("ms-settings:privacy"), Action::Refuse);
        assert_eq!(d("data:text/html,hi"), Action::Refuse);
    }
}
