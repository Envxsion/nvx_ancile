// ------------------------------------------------------------------
//  Title    |  The secret that pairs the desktop's own window
//  Ref      |  docs/desktop.md · docs/permissions.md (Owner actions)
//  ID       |  desktop
// ------------------------------------------------------------------
//  Purpose  |  The desktop's window is the owner's, and it must be
//           |  paired without a click and without the install key (a
//           |  file any program of yours can read). It proves itself to
//           |  Core with a secret that only this app and Core hold.
//  How      |  One random secret per run of the app, 32 bytes, made in
//           |  memory (a OnceLock). The supervisor writes it as one line
//           |  to Core's standard input when it starts Core (and starts
//           |  it again), with ANCILE_HOST_PIPE=1 to say a line is
//           |  coming; the pairing address (core_api::pair_address)
//           |  sends it as a Bearer token to ask Core for a code for
//           |  this window, which Core turns into a session at once.
//  Note     |  It is in no file, no environment variable and no argument
//           |  list, and no Debug or log line prints it. Core keeps only
//           |  its hash, in memory.
// ------------------------------------------------------------------

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rand::RngCore;
use std::io::{self, Write};
use std::sync::OnceLock;

static SECRET: OnceLock<String> = OnceLock::new();

/// 32 random bytes, as 43 URL-safe characters: a fresh one each call.
pub fn generate() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

/// This run's secret: made the first time it is asked for, the same after.
pub fn secret() -> &'static str {
    SECRET.get_or_init(generate)
}

/// What Core reads on its standard input: the secret and a newline, and nothing else.
pub fn line(secret: &str) -> String {
    format!("{secret}\n")
}

/// Hand the secret to Core over its pipe. The writer is closed by the caller when it is dropped.
pub fn feed(to: &mut impl Write, secret: &str) -> io::Result<()> {
    to.write_all(line(secret).as_bytes())?;
    to.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_secret_is_32_random_bytes_and_never_the_same_twice() {
        let a = generate();
        let b = generate();
        assert_eq!(a.len(), 43);
        assert_eq!(URL_SAFE_NO_PAD.decode(&a).unwrap().len(), 32);
        assert!(a
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'));
        assert_ne!(a, b);
    }

    #[test]
    fn the_app_has_one_secret_for_its_whole_run() {
        assert_eq!(secret(), secret());
        assert_eq!(secret().len(), 43);
    }

    #[test]
    fn core_is_handed_one_line_and_nothing_else() {
        let mut pipe: Vec<u8> = Vec::new();
        feed(&mut pipe, "abc").unwrap();
        assert_eq!(pipe, b"abc\n");
        assert_eq!(line("xyz"), "xyz\n");
    }

    #[test]
    fn the_secret_is_not_the_install_key_and_is_not_read_from_a_file() {
        // The module reads no file and no environment variable: it only makes a value.
        let src = include_str!("host_secret.rs");
        let code = src.split("#[cfg(test)]").next().unwrap();
        assert!(!code.contains("std::fs"));
        assert!(!code.contains("env::var"));
        // The key file's name is spelled in two pieces so that this file never names it (Core's key-stays-home test).
        assert!(!code.contains(concat!("local-api", ".key")));
    }
}
