// ------------------------------------------------------------------
//  Title    |  The database password, off the command line
//  Ref      |  DESIGN.md §5.12 · §7 · GH1d (review A5)
//  ID       |  desktop
// ------------------------------------------------------------------
//  Purpose  |  pg0 (the bundled Postgres launcher) takes the role's
//           |  password only as `--password`, so a process list shows
//           |  it to anything running as the person. The supervisor
//           |  starts pg0 with a fixed throwaway password that is not
//           |  a secret, then sets the real one over the connection.
//           |  This module holds what is decided without running
//           |  anything: the arguments, the statement, the file edit
//           |  and how an answer from psql is read, so tests need no
//           |  Postgres. scripts/lib/pgpass.mjs is the same thing for
//           |  the development runner.
//  How      |  pg0 v0.15.2 (proved on a throwaway instance, see
//           |  spec GH1d): a fresh data folder
//           |  takes the password given to `start` and pg0 writes it
//           |  to ~/.pg0/instances/<name>/instance.json; a restart does
//           |  not re-apply it to the role, but a password that differs
//           |  from instance.json makes `start` fail; after `ALTER
//           |  ROLE`, `pg0 info` says "not running" (it asks with the
//           |  stored password), so readiness is asked of the database.
//  Note     |  The throwaway is public on purpose. A role holds it for
//           |  about a second on the first start of a data folder, and
//           |  again only after a crash in between. Postgres listens
//           |  on 127.0.0.1 only.
// ------------------------------------------------------------------

use std::path::{Path, PathBuf};

/// What pg0 is started with. Not a secret: it is in the source, and only ever holds a role for a moment.
pub const BOOTSTRAP_PASSWORD: &str = "ancile-bootstrap-not-a-secret";

/// pg0's `start` arguments. There is no parameter for the real password, on purpose.
pub fn pg0_start_args(
    instance: &str,
    port: u16,
    data_dir: &str,
    user: &str,
    database: &str,
) -> Vec<String> {
    let args: Vec<String> = [
        "start",
        "--name",
        instance,
        "--port",
        &port.to_string(),
        "--data-dir",
        data_dir,
        "--username",
        user,
        "--password",
        BOOTSTRAP_PASSWORD,
        "--database",
        database,
        // DR1: a power cut must not lose a committed write. Postgres's defaults, pinned so a change is deliberate.
        "-c",
        "synchronous_commit=on",
        "-c",
        "fsync=on",
        "-c",
        "full_page_writes=on",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    args
}

/// The arguments of one `pg0 psql` call. The password goes in PGPASSWORD, never here; `-w` never asks for one.
pub fn psql_args(instance: &str, user: &str, port: u16, database: &str, extra: &[&str]) -> Vec<String> {
    let mut args: Vec<String> = [
        "psql",
        "--name",
        instance,
        "--",
        "-w",
        "-d",
        &format!("postgresql://{user}@127.0.0.1:{port}/{database}"),
        "-v",
        "ON_ERROR_STOP=1",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    args.extend(extra.iter().map(|s| s.to_string()));
    args
}

fn quote_ident(s: &str) -> String {
    format!("\"{}\"", s.replace('"', "\"\""))
}

fn quote_literal(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

/// The statements that set the role's password, sent on stdin so they are in no argument list. Statement logging
/// is switched off for the session first, so a failure cannot put the password in the server log.
pub fn alter_role_sql(user: &str, password: &str) -> String {
    format!(
        "SET log_statement = 'none';\nSET log_min_error_statement = 'panic';\nALTER ROLE {} WITH PASSWORD {};\n",
        quote_ident(user),
        quote_literal(password)
    )
}

/// Where pg0 keeps what it knows about an instance.
pub fn instance_file(home: &Path, instance: &str) -> PathBuf {
    home.join(".pg0")
        .join("instances")
        .join(instance)
        .join("instance.json")
}

/// An instance started before this change was given the real password on argv, and pg0 stored it; a start with any
/// other password then fails. Given the file's text, the text with the throwaway in its place, or None when there is
/// nothing to change (already the throwaway, or not something this reads).
pub fn with_bootstrap_stored(json: &str) -> Option<String> {
    let mut v: serde_json::Value = serde_json::from_str(json).ok()?;
    let obj = v.as_object_mut()?;
    match obj.get("password") {
        Some(serde_json::Value::String(p)) if p != BOOTSTRAP_PASSWORD => {
            obj.insert(
                "password".into(),
                serde_json::Value::String(BOOTSTRAP_PASSWORD.into()),
            );
            serde_json::to_string_pretty(&v).ok().map(|s| s + "\n")
        }
        _ => None,
    }
}

/// How one psql login attempt went.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Login {
    Ok,
    /// The server answered and refused the password.
    Denied,
    /// Not up yet, or no such instance: try again.
    Unreachable,
}

pub fn read_login(success: bool, output: &str) -> Login {
    if success {
        Login::Ok
    } else if output.to_lowercase().contains("password authentication failed") {
        Login::Denied
    } else {
        Login::Unreachable
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const REAL: &str = "made-up-real-password-for-the-test-7Qx";

    #[test]
    fn pg0_is_started_with_the_throwaway_and_no_other_password() {
        let args = pg0_start_args("ancile-desktop-main", 5433, "C:\\data\\pg", "ancile", "ancile");
        let at = args.iter().position(|a| a == "--password").unwrap();
        assert_eq!(args[at + 1], BOOTSTRAP_PASSWORD);
        assert_eq!(args.iter().filter(|a| *a == "--password").count(), 1);
        assert!(!args.join(" ").contains(REAL));
        // The durability options are still there (DR1).
        for s in ["synchronous_commit=on", "fsync=on", "full_page_writes=on"] {
            assert!(args.iter().any(|a| a == s), "{s}");
        }
    }

    #[test]
    fn a_psql_call_names_no_password_and_never_asks_for_one() {
        let args = psql_args("i", "ancile", 5433, "postgres", &["-tAc", "SELECT 1"]);
        assert!(args.contains(&"-w".to_string()));
        assert!(args
            .iter()
            .any(|a| a == "postgresql://ancile@127.0.0.1:5433/postgres"));
        assert!(!args.iter().any(|a| a.contains("password")));
        assert_eq!(&args[args.len() - 2..], ["-tAc", "SELECT 1"]);
    }

    #[test]
    fn the_statement_is_quoted_and_keeps_the_password_out_of_the_server_log() {
        let sql = alter_role_sql("anc\"ile", "it's \"odd\"");
        let alter = sql.find("ALTER ROLE").unwrap();
        assert!(sql.find("log_statement").unwrap() < alter);
        assert!(sql.find("log_min_error_statement = 'panic'").unwrap() < alter);
        assert!(sql.contains("ALTER ROLE \"anc\"\"ile\" WITH PASSWORD 'it''s \"odd\"';"));
    }

    #[test]
    fn an_older_installs_stored_password_is_moved_to_the_throwaway_once() {
        let old = format!(
            "{{\"pid\":1,\"port\":5,\"username\":\"ancile\",\"password\":\"{REAL}\",\"database\":\"ancile\"}}"
        );
        let new = with_bootstrap_stored(&old).expect("changed");
        let v: serde_json::Value = serde_json::from_str(&new).unwrap();
        assert_eq!(v["password"], BOOTSTRAP_PASSWORD);
        assert_eq!(v["username"], "ancile");
        assert_eq!(v["port"], 5);
        assert!(!new.contains(REAL));
        assert!(
            with_bootstrap_stored(&new).is_none(),
            "a second call changes nothing"
        );
        assert!(with_bootstrap_stored("not json").is_none());
        assert!(with_bootstrap_stored("{\"pid\":1}").is_none());
    }

    #[test]
    fn a_login_answer_is_read_three_ways() {
        assert_eq!(read_login(true, ""), Login::Ok);
        assert_eq!(
            read_login(
                false,
                "psql: error: connection to server failed: FATAL:  password authentication failed for user \"ancile\""
            ),
            Login::Denied
        );
        assert_eq!(
            read_login(false, "FATAL:  the database system is starting up"),
            Login::Unreachable
        );
        assert_eq!(
            read_login(false, "Error: No running instance found"),
            Login::Unreachable
        );
    }

    #[test]
    fn the_instance_file_is_under_pg0s_own_folder() {
        let p = instance_file(Path::new("/home/x"), "ancile-desktop-main");
        assert!(p.ends_with(
            Path::new(".pg0")
                .join("instances")
                .join("ancile-desktop-main")
                .join("instance.json")
        ));
    }
}
