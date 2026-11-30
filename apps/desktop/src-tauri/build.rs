// ------------------------------------------------------------------
//  Title    |  Desktop build script
//  Ref      |  docs/desktop.md (Signed updates) · FB review A7
//  ID       |  desktop
// ------------------------------------------------------------------
//  Purpose  |  Tauri's build step, and one check before it: a build
//           |  that carries the updater (the `updater` feature, which
//           |  only release builds turn on) must carry the public key
//           |  the updater verifies every download with.
//  How      |  The key lives in one committed place, tauri.conf.json
//           |  `plugins.updater.pubkey`. With the feature on and that
//           |  value empty, the build stops here with the
//           |  steps. `tauri dev` has no updater and is not affected.
//  Note     |  The private key never comes near this file or the repo:
//           |  the signer reads TAURI_SIGNING_PRIVATE_KEY at bundle
//           |  time, in CI, from a secret.
// ------------------------------------------------------------------

fn main() {
    if std::env::var_os("CARGO_FEATURE_UPDATER").is_some() {
        println!("cargo:rerun-if-changed=tauri.conf.json");
        let conf = std::fs::read_to_string("tauri.conf.json").expect("tauri.conf.json beside Cargo.toml");
        if updater_pubkey(&conf).is_none() {
            panic!(
                "updater: tauri.conf.json has no public key (plugins.updater.pubkey). Make the pair once with \
                 `pnpm --filter @nvx/ancile-desktop tauri signer generate -w <a path off this machine>`, keep the \
                 private key offline, paste the public key into tauri.conf.json and commit it (docs/desktop.md, \
                 Signed updates)."
            );
        }
    }
    tauri_build::build()
}

/// The value of `"pubkey"` in the config's JSON text, when it is a non-empty string. A small reader, so
/// the build script needs no JSON crate: the key is one line of base64 with no quote in it.
fn updater_pubkey(conf: &str) -> Option<String> {
    let at = conf.find("\"pubkey\"")?;
    let rest = conf[at + "\"pubkey\"".len()..].trim_start();
    let rest = rest.strip_prefix(':')?.trim_start();
    let rest = rest.strip_prefix('"')?;
    let end = rest.find('"')?;
    let key = rest[..end].trim();
    (!key.is_empty()).then(|| key.to_string())
}
