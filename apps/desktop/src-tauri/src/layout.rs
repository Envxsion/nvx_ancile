// ------------------------------------------------------------------
//  Title    |  Layout: where everything is
//  ID       |  desktop
// ------------------------------------------------------------------
//  Purpose  |  One place that knows the read-only install (sidecars
//           |  bundled as resources), the writable data folder, the
//           |  logs folder and the ports, so the supervisor never
//           |  guesses a path.
//  How      |  Data lives in the OS data folder under "NVX Ancile"
//           |  (AppData\Roaming on Windows, Application Support on a
//           |  Mac, ~/.local/share on Linux). Ports prefer a fixed set
//           |  so bookmarks keep working, and fall back to any free
//           |  port when one is taken.
//           |  The window opens on the Cockpit's own host name,
//           |  <label>.ancile.localhost (packages/contracts/src/
//           |  cockpit-host.ts), never on 127.0.0.1: a session cookie
//           |  belongs to a name, and other apps share the loopback ones.
//           |  The label is made once and kept in <data>/cockpit-host,
//           |  the same file Core reads; whoever starts first makes it.
//  Note     |  ANCILE_DESKTOP_DATA_DIR and ANCILE_DESKTOP_PORT_BASE
//           |  move both, so a test run never touches your workspace.
//           |  FC1: `CodePaths` is where each service's code and the
//           |  shared files are: the install's bundle, or the build
//           |  output of a checkout the app follows (follow.rs). The
//           |  data folder and the ports never depend on it.
// ------------------------------------------------------------------

use rand::RngCore;
use std::net::TcpListener;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug)]
pub struct Ports {
    pub postgres: u16,
    pub core: u16,
    pub knowledge: u16,
    pub controller: u16,
    pub lab: u16,
}

#[derive(Clone, Debug)]
pub struct Layout {
    /// The bundled sidecars (read-only).
    pub sidecars: PathBuf,
    /// Everything the user owns: database, memory, sources, settings.
    pub data: PathBuf,
    pub logs: PathBuf,
    pub ports: Ports,
    /// The Cockpit's label (cockpit-host in the data folder), or None when it could not be made or read.
    pub cockpit_label: Option<String>,
}

/// The ports NVX Ancile prefers on the desktop. Away from the dev stack
/// (7700) and the test stack (7800) so all three can run on one machine.
const DEFAULT_BASE: u16 = 17700;

fn free(preferred: u16) -> u16 {
    if TcpListener::bind(("127.0.0.1", preferred)).is_ok() {
        return preferred;
    }
    TcpListener::bind(("127.0.0.1", 0))
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .unwrap_or(preferred)
}

impl Layout {
    pub fn new(resources: &Path, os_data: &Path) -> std::io::Result<Self> {
        let data = std::env::var_os("ANCILE_DESKTOP_DATA_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| os_data.join("NVX Ancile"));
        let logs = data.join("logs");
        std::fs::create_dir_all(&logs)?;
        let base = std::env::var("ANCILE_DESKTOP_PORT_BASE")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(DEFAULT_BASE);
        let ports = Ports {
            core: free(base),
            knowledge: free(base + 10),
            controller: free(base + 20),
            lab: free(base + 30),
            postgres: free(base + 33),
        };
        let cockpit_label = ensure_label(&data).ok();
        Ok(Self {
            sidecars: resources.join("sidecars"),
            data,
            logs,
            ports,
            cockpit_label,
        })
    }

    pub fn sidecar(&self, rel: &str) -> PathBuf {
        self.sidecars.join(rel)
    }

    pub fn has(&self, rel: &str) -> bool {
        self.sidecar(rel).exists()
    }

    /// Core on the loopback address: what the shell and the services call (not what a browser opens).
    pub fn core_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.ports.core)
    }

    /// The address the window opens on: the Cockpit's own host name, same port. Without a label (the data folder
    /// could not be written) it is the loopback address, which Core sends a browser on from anyway.
    pub fn cockpit_url(&self) -> String {
        match &self.cockpit_label {
            Some(label) => format!("http://{label}{COCKPIT_HOST_SUFFIX}:{}", self.ports.core),
            None => self.core_url(),
        }
    }
}

/// The file in the data folder that holds the label, and what follows it in the host name.
const COCKPIT_HOST_FILE: &str = "cockpit-host";
const COCKPIT_HOST_SUFFIX: &str = ".ancile.localhost";
const LABEL_ALPHABET: &[u8; 32] = b"abcdefghijklmnopqrstuvwxyz234567";

fn is_label(s: &str) -> bool {
    s.len() == 16 && s.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
}

/// 80 random bits as 16 characters of a 32-letter alphabet (every 5 bits is one character).
fn new_label() -> String {
    let mut bytes = [0u8; 10];
    rand::thread_rng().fill_bytes(&mut bytes);
    label_from(&bytes)
}

fn label_from(bytes: &[u8; 10]) -> String {
    let mut out = String::with_capacity(16);
    let (mut bits, mut value) = (0u32, 0u32);
    for b in bytes {
        value = (value << 8) | u32::from(*b);
        bits += 8;
        while bits >= 5 {
            out.push(LABEL_ALPHABET[((value >> (bits - 5)) & 31) as usize] as char);
            bits -= 5;
        }
        value &= (1 << bits) - 1;
    }
    out
}

/// The label in the data folder, or None: no file yet, or something that is not a label.
pub fn read_label(data: &Path) -> Option<String> {
    let text = std::fs::read_to_string(data.join(COCKPIT_HOST_FILE)).ok()?;
    let label = text.trim();
    is_label(label).then(|| label.to_string())
}

/// The label for this data folder: read it, or make it. Written whole under a temporary name and linked into place,
/// which never replaces one that is already there, so Core starting at the same moment ends with the same label.
pub fn ensure_label(data: &Path) -> std::io::Result<String> {
    if let Some(label) = read_label(data) {
        return Ok(label);
    }
    std::fs::create_dir_all(data)?;
    let label = new_label();
    let path = data.join(COCKPIT_HOST_FILE);
    let tmp = data.join(format!("{COCKPIT_HOST_FILE}.{}.tmp", std::process::id()));
    std::fs::write(&tmp, format!("{label}\n"))?;
    let linked = std::fs::hard_link(&tmp, &path);
    let _ = std::fs::remove_file(&tmp);
    match linked {
        Ok(()) => Ok(label),
        // Someone made it first, or hard links are not available here (some file systems): theirs if it is a label,
        // else ours is written in place (a file that is not a label is replaced).
        Err(_) => match read_label(data) {
            Some(theirs) => Ok(theirs),
            None => std::fs::write(&path, format!("{label}\n")).map(|()| label),
        },
    }
}

/// The executable name on this platform.
pub fn exe(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

/// Where each service's code and the shared files live. The same eleven paths whether they come from the
/// bundled sidecars or from a followed checkout, so the supervisor never asks which one it is running.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CodePaths {
    /// Core's working folder; it runs `dist/main.js` from here.
    pub core_dir: PathBuf,
    /// The Controller's working folder; it runs `dist/main.js` from here.
    pub controller_dir: PathBuf,
    /// The built Cockpit that Core serves.
    pub cockpit_dist: PathBuf,
    pub config_dir: PathBuf,
    pub prompts_dir: PathBuf,
    pub memory_template_dir: PathBuf,
    /// Extensions and schemas, run on every start.
    pub init_sql: PathBuf,
    /// The Python Knowledge runs on.
    pub knowledge_python: PathBuf,
    /// Knowledge's working folder: `alembic.ini` is here, and its migrations run from here.
    pub knowledge_dir: PathBuf,
    /// Knowledge's Alembic revisions, so Core can tell a Knowledge schema newer than this build.
    pub knowledge_versions: PathBuf,
    /// The Controller's SQL migrations, so Core's preflight backs up before it migrates.
    pub controller_migrations: PathBuf,
}

impl CodePaths {
    /// What the installer carries: `sidecars/` beside the app, read-only.
    pub fn bundled(sidecars: &Path) -> Self {
        let share = sidecars.join("share");
        let python = if cfg!(windows) {
            sidecars.join("knowledge/python/python.exe")
        } else {
            sidecars.join("knowledge/python/bin/python3")
        };
        Self {
            core_dir: sidecars.join("core"),
            controller_dir: sidecars.join("controller"),
            cockpit_dist: sidecars.join("cockpit"),
            config_dir: share.join("config"),
            prompts_dir: share.join("prompts"),
            memory_template_dir: share.join("memory-template"),
            init_sql: share.join("db/init.sql"),
            knowledge_python: python,
            knowledge_dir: sidecars.join("knowledge/app"),
            knowledge_versions: sidecars.join("knowledge/app/alembic/versions"),
            controller_migrations: sidecars.join("controller/migrations"),
        }
    }

    /// What a followed checkout builds in place (`pnpm` and `uv`, see follow.rs): the same programs the
    /// installer is made from, run where they were built.
    pub fn checkout(root: &Path) -> Self {
        let knowledge = root.join("services/knowledge");
        let python = if cfg!(windows) {
            knowledge.join(".venv/Scripts/python.exe")
        } else {
            knowledge.join(".venv/bin/python")
        };
        Self {
            core_dir: root.join("services/core"),
            controller_dir: root.join("services/controller"),
            cockpit_dist: root.join("apps/cockpit/dist"),
            config_dir: root.join("config"),
            prompts_dir: root.join("prompts"),
            memory_template_dir: root.join("memory-template"),
            init_sql: root.join("infra/db/init.sql"),
            knowledge_python: python,
            knowledge_versions: knowledge.join("alembic/versions"),
            knowledge_dir: knowledge,
            controller_migrations: root.join("services/controller/migrations"),
        }
    }

    /// The environment the services read these from (ANCILE_CONFIG_DIR and the others), as the supervisor
    /// sets them for every child.
    pub fn env(&self) -> Vec<(&'static str, String)> {
        let s = |p: &Path| p.display().to_string();
        vec![
            ("ANCILE_CONFIG_DIR", s(&self.config_dir)),
            ("ANCILE_PROMPTS_DIR", s(&self.prompts_dir)),
            ("ANCILE_MEMORY_TEMPLATE_DIR", s(&self.memory_template_dir)),
            ("ANCILE_COCKPIT_DIST", s(&self.cockpit_dist)),
            (
                "ANCILE_KNOWLEDGE_MIGRATIONS_DIR",
                s(&self.knowledge_versions),
            ),
            (
                "ANCILE_CONTROLLER_MIGRATIONS_DIR",
                s(&self.controller_migrations),
            ),
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_bundle_keeps_the_paths_it_always_had() {
        let side = Path::new("/app/sidecars");
        let p = CodePaths::bundled(side);
        assert_eq!(p.core_dir, side.join("core"));
        assert_eq!(p.cockpit_dist, side.join("cockpit"));
        assert_eq!(p.config_dir, side.join("share").join("config"));
        assert_eq!(p.init_sql, side.join("share").join("db/init.sql"));
        assert_eq!(p.knowledge_dir, side.join("knowledge/app"));
        assert_eq!(
            p.knowledge_versions,
            side.join("knowledge/app/alembic/versions")
        );
        assert_eq!(p.controller_migrations, side.join("controller/migrations"));
        let py = p.knowledge_python.to_string_lossy().replace('\\', "/");
        assert!(py.ends_with(if cfg!(windows) {
            "knowledge/python/python.exe"
        } else {
            "knowledge/python/bin/python3"
        }));
    }

    #[test]
    fn a_checkout_runs_from_where_it_builds() {
        let root = Path::new("/work/nvx_ancile");
        let p = CodePaths::checkout(root);
        assert_eq!(p.core_dir, root.join("services/core"));
        assert_eq!(p.controller_dir, root.join("services/controller"));
        assert_eq!(p.cockpit_dist, root.join("apps/cockpit/dist"));
        assert_eq!(p.config_dir, root.join("config"));
        assert_eq!(p.init_sql, root.join("infra/db/init.sql"));
        assert_eq!(p.knowledge_dir, root.join("services/knowledge"));
        let py = p.knowledge_python.to_string_lossy().replace('\\', "/");
        assert!(py.contains("services/knowledge/.venv/"));
        // Knowledge's migrations are the checkout's own, so Core's preflight reads the right ones.
        assert_eq!(
            p.knowledge_versions,
            root.join("services/knowledge/alembic/versions")
        );
    }

    #[test]
    fn the_environment_names_every_path_once() {
        let env = CodePaths::checkout(Path::new("/work/x")).env();
        let keys: Vec<_> = env.iter().map(|(k, _)| *k).collect();
        assert_eq!(
            keys,
            [
                "ANCILE_CONFIG_DIR",
                "ANCILE_PROMPTS_DIR",
                "ANCILE_MEMORY_TEMPLATE_DIR",
                "ANCILE_COCKPIT_DIST",
                "ANCILE_KNOWLEDGE_MIGRATIONS_DIR",
                "ANCILE_CONTROLLER_MIGRATIONS_DIR",
            ]
        );
        // The data folder is not among them: only code and shared files move with a checkout.
        assert!(!keys.contains(&"ANCILE_DATA_DIR"));
    }

    #[test]
    fn a_taken_port_falls_back_to_a_free_one() {
        let held = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = held.local_addr().unwrap().port();
        let got = free(port);
        assert_ne!(got, port);
        assert!(TcpListener::bind(("127.0.0.1", got)).is_ok());
    }

    #[test]
    fn a_label_is_sixteen_characters_of_the_agreed_alphabet_and_the_same_as_cores() {
        // The same arithmetic as Core's newCockpitLabel (services/core/src/http/cockpitHost.ts): 5 bits a character.
        assert_eq!(label_from(&[0u8; 10]), "aaaaaaaaaaaaaaaa");
        assert_eq!(label_from(&[0xffu8; 10]), "7777777777777777");
        assert_eq!(
            label_from(&[0x00, 0x44, 0x32, 0x14, 0xc7, 0x42, 0x54, 0xb6, 0x35, 0xcf]),
            "abcdefghijklmnop"
        );
        let made = new_label();
        assert!(is_label(&made));
        assert_ne!(made, new_label());
    }

    #[test]
    fn the_window_opens_on_the_cockpits_own_name_and_never_on_the_loopback_one() {
        let dir = std::env::temp_dir().join(format!("ancile-label-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let first = ensure_label(&dir).unwrap();
        assert!(is_label(&first));
        // Read again, never made again; a damaged file is replaced.
        assert_eq!(ensure_label(&dir).unwrap(), first);
        std::fs::write(dir.join(COCKPIT_HOST_FILE), "not a label").unwrap();
        let second = ensure_label(&dir).unwrap();
        assert!(is_label(&second));
        assert_eq!(read_label(&dir).as_deref(), Some(second.as_str()));
        let layout = Layout {
            sidecars: PathBuf::new(),
            data: dir.clone(),
            logs: dir.join("logs"),
            ports: Ports {
                postgres: 1,
                core: 17700,
                knowledge: 2,
                controller: 3,
                lab: 4,
            },
            cockpit_label: Some(second.clone()),
        };
        assert_eq!(
            layout.cockpit_url(),
            format!("http://{second}.ancile.localhost:17700")
        );
        assert_eq!(layout.core_url(), "http://127.0.0.1:17700");
        let none = Layout {
            cockpit_label: None,
            ..layout
        };
        assert_eq!(none.cockpit_url(), "http://127.0.0.1:17700");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
