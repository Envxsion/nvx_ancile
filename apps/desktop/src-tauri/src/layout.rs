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
//  Note     |  ANCILE_DESKTOP_DATA_DIR and ANCILE_DESKTOP_PORT_BASE
//           |  move both, so a test run never touches your workspace.
//           |  FC1: `CodePaths` is where each service's code and the
//           |  shared files are: the install's bundle, or the build
//           |  output of a checkout the app follows (follow.rs). The
//           |  data folder and the ports never depend on it.
// ------------------------------------------------------------------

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
        Ok(Self {
            sidecars: resources.join("sidecars"),
            data,
            logs,
            ports,
        })
    }

    pub fn sidecar(&self, rel: &str) -> PathBuf {
        self.sidecars.join(rel)
    }

    pub fn has(&self, rel: &str) -> bool {
        self.sidecar(rel).exists()
    }

    pub fn core_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.ports.core)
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
}
