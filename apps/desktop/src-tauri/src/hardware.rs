// ------------------------------------------------------------------
//  Title    |  Hardware facts for the Effects pick
//  Ref      |  FG1 · DESIGN.md §5 (Fidelity)
//  ID       |  desktop
// ------------------------------------------------------------------
//  Purpose  |  Tell the Cockpit what the page cannot see for itself:
//           |  the graphics adapters this computer has, whether this
//           |  is a remote desktop session, and whether the web view
//           |  can composite on the graphics card.
//  How      |  Read once at start. The result rides in the same
//           |  initialisation script as __NVX_DESKTOP__ (the Cockpit
//           |  is a remote page and gets no commands), as
//           |  __NVX_DESKTOP__.hardware. The page still reads the
//           |  renderer it actually draws with and weighs both.
//  Note     |  Facts only; the choice (Performance, Balanced or
//           |  Beautiful) is made in the Cockpit
//           |  (runtime/fidelity.ts), where it can be tested.
// ------------------------------------------------------------------

use serde::Serialize;
use std::sync::OnceLock;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Hardware {
    /// Every graphics adapter by name, in the order the system lists them.
    pub gpus: Vec<String>,
    /// A remote desktop session: pixels are sent over a wire, not shown on a panel.
    pub remote: bool,
    /// False when the web view has been told not to composite on the graphics card.
    pub compositing: bool,
}

/// Adapter names from `reg query ... /s /v DriverDesc` output. Pure, so it is tested.
pub fn parse_driver_desc(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if !line.starts_with("DriverDesc") {
            continue;
        }
        // "DriverDesc    REG_SZ    NVIDIA GeForce RTX 4070"
        if let Some(rest) = line.split("REG_SZ").nth(1) {
            let name = rest.trim();
            if !name.is_empty() && !out.iter().any(|g| g == name) {
                out.push(name.to_string());
            }
        }
    }
    out
}

/// The web view is not compositing on the card when the environment says so (WebKitGTK).
pub fn compositing_from(disable: Option<&str>) -> bool {
    !matches!(disable, Some(v) if !v.is_empty() && v != "0")
}

#[cfg(windows)]
fn adapters() -> Vec<String> {
    use std::os::windows::process::CommandExt;
    const NO_WINDOW: u32 = 0x0800_0000;
    let out = std::process::Command::new("reg")
        .args([
            "query",
            r"HKLM\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11cd-bfc1-08002be10318}",
            "/s",
            "/v",
            "DriverDesc",
        ])
        .creation_flags(NO_WINDOW)
        .output();
    match out {
        Ok(o) => parse_driver_desc(&String::from_utf8_lossy(&o.stdout)),
        Err(_) => Vec::new(),
    }
}

#[cfg(not(windows))]
fn adapters() -> Vec<String> {
    // The page reads the renderer it draws with; there is no cheap, reliable list here.
    Vec::new()
}

#[cfg(windows)]
fn remote_session() -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_REMOTESESSION};
    // SAFETY: a plain query with no pointers.
    unsafe { GetSystemMetrics(SM_REMOTESESSION) != 0 }
}

#[cfg(not(windows))]
fn remote_session() -> bool {
    std::env::var_os("SSH_CONNECTION").is_some()
        && std::env::var_os("DISPLAY").is_some_and(|d| !d.is_empty() && d != ":0")
}

/// Read once, then reused for every window.
pub fn read() -> &'static Hardware {
    static HW: OnceLock<Hardware> = OnceLock::new();
    HW.get_or_init(|| Hardware {
        gpus: adapters(),
        remote: remote_session(),
        compositing: compositing_from(std::env::var("WEBKIT_DISABLE_COMPOSITING_MODE").ok().as_deref()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adapters_are_read_from_the_registry_listing() {
        let text = "\r\nHKEY_LOCAL_MACHINE\\...\\0000\r\n    DriverDesc    REG_SZ    Intel(R) UHD Graphics\r\n\r\nHKEY...\\0001\r\n    DriverDesc    REG_SZ    NVIDIA GeForce RTX 4070\r\n\r\n    DriverDesc    REG_SZ    NVIDIA GeForce RTX 4070\r\n";
        assert_eq!(
            parse_driver_desc(text),
            vec!["Intel(R) UHD Graphics".to_string(), "NVIDIA GeForce RTX 4070".to_string()]
        );
    }

    #[test]
    fn no_listing_means_no_adapters() {
        assert!(parse_driver_desc("").is_empty());
    }

    #[test]
    fn compositing_is_off_only_when_the_environment_says_so() {
        assert!(compositing_from(None));
        assert!(compositing_from(Some("0")));
        assert!(compositing_from(Some("")));
        assert!(!compositing_from(Some("1")));
    }

    #[test]
    fn the_facts_serialise_for_the_page() {
        let s = serde_json::to_string(&Hardware { gpus: vec!["A".into()], remote: true, compositing: false }).unwrap();
        assert!(s.contains("\"remote\":true") && s.contains("\"compositing\":false") && s.contains("\"gpus\":[\"A\"]"));
    }
}
