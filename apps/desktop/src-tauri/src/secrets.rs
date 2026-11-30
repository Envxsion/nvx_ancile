// ------------------------------------------------------------------
//  Title    |  Secrets in the OS keychain
//  ID       |  desktop
// ------------------------------------------------------------------
//  Purpose  |  The keys that protect your workspace (the key that
//           |  encrypts provider keys, the tokens the services use
//           |  with each other, the database password) are made on
//           |  first run and kept in the OS keychain, never in a file.
//  How      |  keyring: Windows Credential Manager, macOS Keychain,
//           |  the Secret Service on Linux. One entry per secret under
//           |  the service "NVX Ancile". They reach the sidecars as
//           |  environment variables of those processes only.
//  Note     |  Deleting these entries does not delete your data, but
//           |  provider keys saved in the app would have to be entered
//           |  again, and the database password must match the one
//           |  the database was created with (see docs/desktop.md).
// ------------------------------------------------------------------

use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use rand::RngCore;
use std::collections::BTreeMap;

const SERVICE: &str = "NVX Ancile";

/// Every secret the services need, and how each is made.
const SECRETS: &[(&str, Kind)] = &[
    ("ANCILE_SECRET_KEY", Kind::Key32),
    ("ANCILE_SERVICE_TOKEN", Kind::Token),
    ("AGENT_ENGINE_TOKEN", Kind::Token),
    ("AGENT_GATEWAY_TOKEN", Kind::Token),
    ("CONTROLLER_TOKEN", Kind::Token),
    ("CONTROLLER_NODE_TOKEN", Kind::Token),
    ("POSTGRES_PASSWORD", Kind::Token),
];

#[derive(Clone, Copy)]
enum Kind {
    /// 32 random bytes, base64: AES-256 key material.
    Key32,
    /// 24 random bytes, base64url: a bearer token or password.
    Token,
}

fn make(kind: Kind) -> String {
    let mut bytes = vec![0u8; if matches!(kind, Kind::Key32) { 32 } else { 24 }];
    rand::thread_rng().fill_bytes(&mut bytes);
    match kind {
        Kind::Key32 => STANDARD.encode(bytes),
        Kind::Token => URL_SAFE_NO_PAD.encode(bytes),
    }
}

/// Read every secret, creating any that are missing. `account` separates
/// a test profile from your workspace.
pub fn load_or_create(account: &str) -> Result<BTreeMap<&'static str, String>, String> {
    let mut out = BTreeMap::new();
    for (name, kind) in SECRETS {
        let entry = keyring::Entry::new(SERVICE, &format!("{account}/{name}"))
            .map_err(|e| format!("The keychain could not be opened: {e}"))?;
        let value = match entry.get_password() {
            Ok(v) if !v.is_empty() => v,
            Ok(_) | Err(keyring::Error::NoEntry) => {
                let v = make(*kind);
                entry
                    .set_password(&v)
                    .map_err(|e| format!("A secret could not be saved in the keychain: {e}"))?;
                v
            }
            Err(e) => return Err(format!("The keychain refused to read a secret: {e}")),
        };
        out.insert(*name, value);
    }
    Ok(out)
}

/// The licence tokens nvx.sh gave this computer, and this computer's device key (LD1: the Ed25519 key the
/// licence seat is bound to). They live in the keychain beside the secrets above, but are not made here,
/// so they are only ever read or written, never created: Core makes the device key on the first start that
/// has none. Core is handed them in its environment (and no other service is); Core hands a new one back
/// over the service token (`GET /internal/v1/desktop/licence`) and this host writes it here (shell.rs).
/// The device key is the private half: it goes from the keychain to Core and back, and nowhere else.
pub const LICENCE_NAMES: [&str; 3] = [
    "ANCILE_LICENSE_TOKEN",
    "ANCILE_LICENSE_LAST_TOKEN",
    "ANCILE_DEVICE_KEY",
];

/// The keychain profile: separates a test profile from your workspace.
pub fn profile() -> String {
    std::env::var("ANCILE_DESKTOP_PROFILE").unwrap_or_else(|_| "default".into())
}

/// Somewhere a named secret is kept. The keychain in the app; a map in the tests.
pub trait Vault {
    fn get(&self, name: &str) -> Result<Option<String>, String>;
    fn set(&self, name: &str, value: &str) -> Result<(), String>;
    fn delete(&self, name: &str) -> Result<(), String>;
}

/// The OS keychain, one entry per name under the service "NVX Ancile".
pub struct Keychain {
    account: String,
}

impl Keychain {
    pub fn new(account: &str) -> Keychain {
        Keychain {
            account: account.to_string(),
        }
    }

    fn entry(&self, name: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, &format!("{}/{name}", self.account))
            .map_err(|e| format!("The keychain could not be opened: {e}"))
    }
}

impl Vault for Keychain {
    fn get(&self, name: &str) -> Result<Option<String>, String> {
        match self.entry(name)?.get_password() {
            Ok(v) if !v.is_empty() => Ok(Some(v)),
            Ok(_) | Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("The keychain refused to read a secret: {e}")),
        }
    }

    fn set(&self, name: &str, value: &str) -> Result<(), String> {
        self.entry(name)?
            .set_password(value)
            .map_err(|e| format!("A secret could not be saved in the keychain: {e}"))
    }

    fn delete(&self, name: &str) -> Result<(), String> {
        match self.entry(name)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!(
                "A secret could not be removed from the keychain: {e}"
            )),
        }
    }
}

/// The licence tokens that are held, by their environment names. A keychain that will not answer is
/// the same as no token: the person turns Pro on again, and nothing else is affected.
pub fn read_licence(vault: &dyn Vault) -> BTreeMap<&'static str, String> {
    let mut out = BTreeMap::new();
    for name in LICENCE_NAMES {
        match vault.get(name) {
            Ok(Some(v)) => {
                out.insert(name, v);
            }
            Ok(None) => {}
            Err(e) => log::warn!("{e}"),
        }
    }
    out
}

/// Keep what Core holds: a token is saved, no token removes the entry. Values are never logged.
/// The device key is only ever saved or left as it is: Core not holding one (it is made at start, so that
/// is a read that failed) never removes the one in the keychain, which would unbind the licence.
pub fn store_licence(
    vault: &dyn Vault,
    token: Option<&str>,
    last_token: Option<&str>,
    device_key: Option<&str>,
) -> Result<(), String> {
    for (name, value) in [(LICENCE_NAMES[0], token), (LICENCE_NAMES[1], last_token)] {
        match value {
            Some(v) if !v.is_empty() => vault.set(name, v)?,
            _ => vault.delete(name)?,
        }
    }
    if let Some(k) = device_key.filter(|k| !k.is_empty()) {
        vault.set(LICENCE_NAMES[2], k)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    /// A keychain that is only a map: tests never touch the real one.
    #[derive(Default)]
    struct Fake(RefCell<BTreeMap<String, String>>);

    impl Vault for Fake {
        fn get(&self, name: &str) -> Result<Option<String>, String> {
            Ok(self.0.borrow().get(name).cloned())
        }
        fn set(&self, name: &str, value: &str) -> Result<(), String> {
            self.0.borrow_mut().insert(name.into(), value.into());
            Ok(())
        }
        fn delete(&self, name: &str) -> Result<(), String> {
            self.0.borrow_mut().remove(name);
            Ok(())
        }
    }

    struct Broken;
    impl Vault for Broken {
        fn get(&self, _: &str) -> Result<Option<String>, String> {
            Err("locked".into())
        }
        fn set(&self, _: &str, _: &str) -> Result<(), String> {
            Err("locked".into())
        }
        fn delete(&self, _: &str) -> Result<(), String> {
            Err("locked".into())
        }
    }

    #[test]
    fn licence_tokens_are_kept_and_handed_over_by_their_environment_names() {
        let v = Fake::default();
        assert!(read_licence(&v).is_empty());
        store_licence(&v, Some("tok"), Some("last"), Some("seed")).unwrap();
        let held = read_licence(&v);
        assert_eq!(held["ANCILE_LICENSE_TOKEN"], "tok");
        assert_eq!(held["ANCILE_LICENSE_LAST_TOKEN"], "last");
        assert_eq!(held["ANCILE_DEVICE_KEY"], "seed");
    }

    #[test]
    fn the_device_key_is_saved_and_handed_back_but_never_removed_by_a_snapshot_without_it() {
        let v = Fake::default();
        store_licence(&v, None, None, Some("seed")).unwrap();
        assert_eq!(read_licence(&v)["ANCILE_DEVICE_KEY"], "seed");
        // A later snapshot with no key (or an empty one) leaves it: tokens go, the key stays.
        store_licence(&v, Some("tok"), None, None).unwrap();
        store_licence(&v, None, None, Some("")).unwrap();
        let held = read_licence(&v);
        assert_eq!(held["ANCILE_DEVICE_KEY"], "seed");
        assert!(!held.contains_key("ANCILE_LICENSE_TOKEN"));
    }

    #[test]
    fn a_token_core_no_longer_holds_is_removed_and_the_last_one_stays_when_core_says_so() {
        let v = Fake::default();
        store_licence(&v, Some("tok"), Some("last"), None).unwrap();
        store_licence(&v, None, Some("last"), None).unwrap();
        let held = read_licence(&v);
        assert!(!held.contains_key("ANCILE_LICENSE_TOKEN"));
        assert_eq!(held["ANCILE_LICENSE_LAST_TOKEN"], "last");
        store_licence(&v, None, None, None).unwrap();
        assert!(read_licence(&v).is_empty());
    }

    #[test]
    fn a_locked_keychain_reads_as_no_token_and_a_write_to_it_is_an_error_without_the_value() {
        assert!(read_licence(&Broken).is_empty());
        let e = store_licence(&Broken, Some("secret-value"), None, Some("key-value")).unwrap_err();
        assert!(!e.contains("secret-value") && !e.contains("key-value"));
    }

    #[test]
    fn keys_and_tokens_have_the_right_shape() {
        let k = make(Kind::Key32);
        assert_eq!(STANDARD.decode(&k).unwrap().len(), 32);
        let t = make(Kind::Token);
        assert_eq!(URL_SAFE_NO_PAD.decode(&t).unwrap().len(), 24);
        assert_ne!(make(Kind::Token), t);
    }
}
