// ------------------------------------------------------------------
//  Title    |  Core's desktop API
//  Ref      |  packages/contracts/src/desktop.ts · docs/desktop.md
//  ID       |  desktop
// ------------------------------------------------------------------
//  Purpose  |  The shell's short, plain-HTTP conversation with Core on
//           |  127.0.0.1: the poll, the window report, the close
//           |  choice, and the one button press on a notification.
//  How      |  Every call under /internal/v1 carries the service token,
//           |  which only this host holds, and a short timeout: Core being slow or
//           |  not started yet is an answer ("not now"), never a
//           |  hang. Nothing here is a model call or leaves the
//           |  machine, so it does not go through the resilience
//           |  layer's retry (the next poll is the retry).
//           |  The poll is a long poll: Core holds the question up to
//           |  55 s and answers when a notification or command is
//           |  queued or a count moves, so the shell asks again at once
//           |  (Pacer) and nothing wakes at rest but that one open
//           |  request. A failure is retried with a growing pause, and a
//           |  Core that does not hold (an older one) is asked every 2 s
//           |  as it always was.
//           |  The window itself is connected to Core the same way
//           |  `pnpm pair` connects a browser: pair_address() asks for
//           |  a one-time code with the install key (the file
//           |  local-api.key that Core keeps in this app's data
//           |  folder) and returns the address that spends it. Core
//           |  sets the window's session cookie and redirects to the
//           |  Cockpit, so the key never goes into an address, a log,
//           |  the window's scripts or a child process.
//  Note     |  The token and the key are never logged.
// ------------------------------------------------------------------

use crate::notify::Item;
use serde::Deserialize;
use std::path::Path;
use std::time::Duration;
use tauri::Url;

/// How long Core is asked to hold a poll (packages/contracts/src/desktop.ts DESKTOP_HOLD_MAX_S).
const HOLD_S: u64 = 55;
/// The request's own timeout while held: past Core's hold, so a normal answer is never a timeout.
const HELD_TIMEOUT: Duration = Duration::from_secs(HOLD_S + 10);
/// Between two answers, so a stream of changes can never spin the loop.
const MIN_GAP: Duration = Duration::from_millis(100);
/// How often a Core that does not hold the question (an older one, or a proxy that answers at once) is asked.
pub const POLL_EVERY: Duration = Duration::from_secs(2);
/// After a failure: 1 s, then 2, 4, 8, 15, and 15 from then on (Core still starting, or restarting).
const RETRY_STEPS_S: [u64; 5] = [1, 2, 4, 8, 15];

/// The file in Core's data folder that holds the install key (packages/contracts/src/session.ts).
const LOCAL_KEY_FILE: &str = "local-api.key";

/// What Core holds of the licence, for the keychain. No Debug: the values never reach a log.
#[derive(Deserialize)]
pub struct LicenceSnapshot {
    pub rev: u64,
    #[serde(default)]
    pub token: Option<String>,
    #[serde(default)]
    pub last_token: Option<String>,
    /// This computer's licence key (LD1). Kept in the keychain beside the tokens, never logged.
    #[serde(default)]
    pub device_key: Option<String>,
}

#[derive(Deserialize)]
struct PairCode {
    code: String,
}

/// The install key, if Core has made it: 32 bytes as 43 base64url characters.
fn read_key(data: &Path) -> Result<String, String> {
    let key = std::fs::read_to_string(data.join(LOCAL_KEY_FILE))
        .map_err(|_| "Core has not made its install key yet".to_string())?;
    let key = key.trim();
    if key.len() == 43
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        Ok(key.to_string())
    } else {
        Err("the install key file is not a key".to_string())
    }
}

/// The address that connects this window to Core, then goes on to `next` (a path on Core's site).
/// The one-time code in it is good for 60 seconds, once. The key itself is not in it.
pub fn pair_address(data: &Path, port: u16, next: &str) -> Result<String, String> {
    let key = read_key(data)?;
    let base = format!("http://127.0.0.1:{port}");
    let body = ureq::post(&format!("{base}/api/v1/session/pair-codes"))
        .set("authorization", &format!("Bearer {key}"))
        .timeout(Duration::from_secs(4))
        .call()
        .map_err(|e| match e {
            // The status only: never the request, which carries the key.
            ureq::Error::Status(code, _) => format!("Core answered {code} to the pairing request"),
            _ => "Core did not answer the pairing request".to_string(),
        })?
        .into_string()
        .map_err(|e| e.to_string())?;
    let PairCode { code } = serde_json::from_str(&body).map_err(|e| e.to_string())?;
    let mut url = Url::parse(&format!("{base}/api/v1/session/pair")).map_err(|e| e.to_string())?;
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("code", &code);
        if next != "/" && next.starts_with('/') {
            q.append_pair("next", next);
        }
    }
    Ok(url.to_string())
}

/// One thread in the tray menu (packages/contracts/src/desktop.ts DesktopTray).
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct TrayThread {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub private: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct TrayList {
    #[serde(default)]
    pub threads: Vec<TrayThread>,
    /// The oldest approval waiting: an id, never its content.
    #[serde(default)]
    pub approval: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Command {
    pub command: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Poll {
    pub seq: u64,
    #[serde(default)]
    pub notifications: Vec<Item>,
    #[serde(default)]
    pub commands: Vec<Command>,
    #[serde(default)]
    pub close: String,
    #[serde(default)]
    pub approvals: u32,
    #[serde(default)]
    pub runs: u32,
    #[serde(default)]
    pub background: bool,
    /// Counts every change worth an answer. Absent from a Core that cannot hold the question.
    #[serde(default)]
    pub epoch: Option<u64>,
}

/// How the shell paces its questions to Core: ask at once after an answer, back off after a failure, and
/// notice when Core started again (its epoch went back).
#[derive(Debug, Default)]
pub struct Pacer {
    failures: u32,
    epoch: Option<u64>,
}

impl Pacer {
    /// The epoch to send with the next question. `None` the first time (and after a failure): the question is
    /// answered at once, so the shell has the current state before it settles to wait.
    pub fn ask(&self) -> Option<u64> {
        if self.failures > 0 {
            None
        } else {
            self.epoch
        }
    }

    /// An answer arrived after `took`. Says how long to wait before asking again, and whether Core started
    /// again meanwhile (so the shell tells it what its window is doing).
    pub fn answered(&mut self, asked: Option<u64>, p: &Poll, took: Duration) -> (Duration, bool) {
        self.failures = 0;
        let restarted = matches!((self.epoch, p.epoch), (Some(before), Some(now)) if now < before);
        self.epoch = p.epoch;
        let pause = match p.epoch {
            // An older Core: it answers at once, so ask on the old rhythm.
            None => POLL_EVERY,
            // Asked to hold and answered at once with nothing new: something between us is not holding.
            Some(now) if asked == Some(now) && took < Duration::from_millis(500) => POLL_EVERY,
            Some(_) => MIN_GAP,
        };
        (pause, restarted)
    }

    /// The question failed (Core is down, starting or restarting): how long to wait before the next.
    pub fn failed(&mut self) -> Duration {
        let step = (self.failures as usize).min(RETRY_STEPS_S.len() - 1);
        self.failures = self.failures.saturating_add(1);
        Duration::from_secs(RETRY_STEPS_S[step])
    }
}

/// The path of a poll: `after` the last notification seen, and, to hold the question, the last epoch.
pub fn poll_path(after: u64, epoch: Option<u64>) -> String {
    match epoch {
        Some(e) => format!("poll?after={after}&epoch={e}&wait={HOLD_S}"),
        None => format!("poll?after={after}"),
    }
}

#[derive(Clone)]
pub struct Core {
    port: u16,
    token: String,
}

impl Core {
    pub fn new(port: u16, token: &str) -> Core {
        Core {
            port,
            token: token.to_string(),
        }
    }

    fn url(&self, path: &str) -> String {
        format!("http://127.0.0.1:{}/internal/v1/desktop/{path}", self.port)
    }

    fn auth(&self) -> String {
        format!("Bearer {}", self.token)
    }

    /// What is new since `after`: notifications and commands, and the counts. With the `epoch` of the last
    /// answer, Core holds the question until something changes (a long poll); without one it answers at once.
    pub fn poll(&self, after: u64, epoch: Option<u64>) -> Result<Poll, String> {
        match epoch {
            Some(e) => self.poll_with(&poll_path(after, Some(e)), HELD_TIMEOUT),
            None => self.poll_with(&poll_path(after, None), Duration::from_secs(4)),
        }
    }

    /// What the tray menu lists besides its counts: the newest threads (a private one already named
    /// "Private thread" by Core) and the oldest approval waiting.
    pub fn tray(&self) -> Result<TrayList, String> {
        let body = ureq::get(&self.url("tray"))
            .set("authorization", &self.auth())
            .timeout(Duration::from_secs(4))
            .call()
            .map_err(|e| e.to_string())?
            .into_string()
            .map_err(|e| e.to_string())?;
        serde_json::from_str(&body).map_err(|e| e.to_string())
    }

    /// Only the counts (runs working, approvals waiting): the quit check.
    pub fn counts(&self) -> Result<Poll, String> {
        self.poll_with("poll?counts=1", Duration::from_secs(4))
    }

    fn poll_with(&self, path: &str, timeout: Duration) -> Result<Poll, String> {
        let body = ureq::get(&self.url(path))
            .set("authorization", &self.auth())
            .timeout(timeout)
            .call()
            .map_err(|e| e.to_string())?
            .into_string()
            .map_err(|e| e.to_string())?;
        serde_json::from_str(&body).map_err(|e| e.to_string())
    }

    fn send(&self, method: &str, path: &str, body: serde_json::Value) -> Result<String, String> {
        ureq::request(method, &self.url(path))
            .set("authorization", &self.auth())
            .set("content-type", "application/json")
            .timeout(Duration::from_secs(5))
            .send_string(&body.to_string())
            .map_err(|e| match e {
                // Core's own words for a refusal (title and hint), without the token.
                ureq::Error::Status(code, r) => {
                    let text = r.into_string().unwrap_or_default();
                    format!("{code}: {text}")
                }
                other => other.to_string(),
            })?
            .into_string()
            .map_err(|e| e.to_string())
    }

    /// The licence tokens Core holds now, to keep in the keychain (shell.rs).
    pub fn licence(&self) -> Result<LicenceSnapshot, String> {
        let body = ureq::get(&self.url("licence"))
            .set("authorization", &self.auth())
            .timeout(Duration::from_secs(5))
            .call()
            .map_err(|e| match e {
                ureq::Error::Status(code, _) => format!("{code}"),
                other => other.to_string(),
            })?
            .into_string()
            .map_err(|e| e.to_string())?;
        serde_json::from_str(&body)
            .map_err(|_| "Core's licence answer was not understood".to_string())
    }

    /// The tokens up to `rev` are in the keychain: Core may forget its old copy.
    pub fn licence_saved(&self, rev: u64) -> Result<(), String> {
        self.send("POST", "licence/saved", serde_json::json!({ "rev": rev }))
            .map(|_| ())
    }

    /// The person's answer to "Keep running in the tray or Quit".
    pub fn put_close(&self, close: &str) -> Result<(), String> {
        self.send("PUT", "close", serde_json::json!({ "close": close }))
            .map(|_| ())
    }

    /// What the window is doing, and what is still warming up.
    pub fn window(&self, visible: bool, focused: bool, warming: &[String]) -> Result<(), String> {
        self.send(
            "POST",
            "window",
            serde_json::json!({ "visible": visible, "focused": focused, "warming": warming }),
        )
        .map(|_| ())
    }

    /// The app started on a version it was not before.
    #[cfg_attr(not(feature = "updater"), allow(dead_code))]
    pub fn updated(&self, from: &str, to: &str, notes: Option<&str>) -> Result<(), String> {
        self.send(
            "POST",
            "updated",
            serde_json::json!({ "from": from, "to": to, "notes": notes }),
        )
        .map(|_| ())
    }

    /// Approve or Deny pressed on a notification (Pro). Core decides whether that is allowed.
    pub fn approval_action(&self, approval_id: &str, approve: bool) -> Result<(), String> {
        self.send(
            "POST",
            "approval-action",
            serde_json::json!({
                "approval_id": approval_id,
                "action": if approve { "approve" } else { "deny" }
            }),
        )
        .map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_poll_reads_what_core_sends_and_tolerates_what_it_adds() {
        let json = r#"{
            "seq": 7,
            "notifications": [
              {"seq":6,"id":"approval:apr_1","kind":"approval","title":"A request needs your go-ahead",
               "body":null,"href":"/open/approval/apr_1","approval_id":"apr_1",
               "actions":[{"id":"approve","label":"Approve once"},{"id":"deny","label":"Decline"}],"extra":1}
            ],
            "commands": [{"seq":7,"command":"update.tonight"}],
            "close": "tray", "approvals": 1, "runs": 2, "background": true, "future_field": []
        }"#;
        let p: Poll = serde_json::from_str(json).unwrap();
        assert_eq!(p.seq, 7);
        assert_eq!(p.notifications[0].actions.len(), 2);
        assert_eq!(p.notifications[0].body, None);
        assert_eq!(p.commands[0].command, "update.tonight");
        assert_eq!(
            (p.close.as_str(), p.approvals, p.runs, p.background),
            ("tray", 1, 2, true)
        );
    }

    #[test]
    fn the_install_key_is_read_only_when_it_is_a_key() {
        let dir = std::env::temp_dir().join(format!("ancile-key-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(read_key(&dir).is_err(), "no file yet");
        std::fs::write(dir.join(LOCAL_KEY_FILE), "not a key\n").unwrap();
        assert!(read_key(&dir).is_err(), "wrong shape");
        let key = "A".repeat(43);
        std::fs::write(dir.join(LOCAL_KEY_FILE), format!("{key}\n")).unwrap();
        assert_eq!(read_key(&dir).unwrap(), key);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_refused_pairing_never_repeats_the_key() {
        let dir = std::env::temp_dir().join(format!("ancile-pair-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let key = "B".repeat(43);
        std::fs::write(dir.join(LOCAL_KEY_FILE), &key).unwrap();
        // Nothing listens on port 9: the error says Core did not answer, and carries no secret.
        let err = pair_address(&dir, 9, "/").unwrap_err();
        assert!(err.contains("did not answer"), "{err}");
        assert!(!err.contains(&key));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn an_old_core_with_less_to_say_still_parses() {
        let p: Poll = serde_json::from_str(r#"{"seq":0}"#).unwrap();
        assert!(p.notifications.is_empty() && p.commands.is_empty());
        assert_eq!(p.close, "");
        assert_eq!(p.epoch, None);
    }

    fn answer(epoch: Option<u64>) -> Poll {
        Poll {
            seq: 1,
            notifications: vec![],
            commands: vec![],
            close: String::new(),
            approvals: 0,
            runs: 0,
            background: false,
            epoch,
        }
    }

    #[test]
    fn the_first_question_is_answered_at_once_and_the_next_waits() {
        assert_eq!(poll_path(0, None), "poll?after=0");
        assert_eq!(poll_path(7, Some(3)), "poll?after=7&epoch=3&wait=55");
        let mut pacer = Pacer::default();
        assert_eq!(pacer.ask(), None, "nothing to compare yet: answer now");
        let (pause, restarted) = pacer.answered(None, &answer(Some(3)), Duration::from_millis(20));
        assert_eq!((pause, restarted), (MIN_GAP, false));
        assert_eq!(pacer.ask(), Some(3), "now Core may hold the question");
    }

    #[test]
    fn an_answer_that_ends_a_hold_is_followed_by_the_next_question_at_once() {
        let mut pacer = Pacer::default();
        pacer.answered(None, &answer(Some(3)), Duration::from_millis(5));
        // A notification arrived 30 s into the hold: the epoch moved on, and the shell asks again straight away.
        let (pause, _) = pacer.answered(Some(3), &answer(Some(4)), Duration::from_secs(30));
        assert_eq!(pause, MIN_GAP);
        assert_eq!(pacer.ask(), Some(4));
        // A hold that simply ran out (55 s, nothing changed) is asked again just as fast.
        let (pause, _) = pacer.answered(Some(4), &answer(Some(4)), Duration::from_secs(55));
        assert_eq!(pause, MIN_GAP);
    }

    #[test]
    fn a_core_that_does_not_hold_is_asked_on_the_old_rhythm_not_in_a_loop() {
        let mut pacer = Pacer::default();
        // An older Core says no epoch at all.
        let (pause, _) = pacer.answered(None, &answer(None), Duration::from_millis(3));
        assert_eq!(pause, POLL_EVERY);
        assert_eq!(pacer.ask(), None);
        // A Core that has an epoch but was answered at once with nothing new (something between us gave up the hold).
        let mut pacer = Pacer::default();
        pacer.answered(None, &answer(Some(9)), Duration::from_millis(3));
        let (pause, _) = pacer.answered(Some(9), &answer(Some(9)), Duration::from_millis(4));
        assert_eq!(pause, POLL_EVERY);
    }

    #[test]
    fn a_failure_backs_off_to_fifteen_seconds_and_a_good_answer_forgets_it() {
        let mut pacer = Pacer::default();
        pacer.answered(None, &answer(Some(5)), Duration::from_millis(1));
        let waits: Vec<u64> = (0..7).map(|_| pacer.failed().as_secs()).collect();
        assert_eq!(waits, vec![1, 2, 4, 8, 15, 15, 15]);
        // After a failure the next question is answered at once, so the state is current again before it waits.
        assert_eq!(pacer.ask(), None);
        pacer.answered(None, &answer(Some(5)), Duration::from_millis(1));
        assert_eq!(pacer.failed().as_secs(), 1);
    }

    #[test]
    fn a_core_that_started_again_is_noticed_by_its_epoch_going_back() {
        let mut pacer = Pacer::default();
        pacer.answered(None, &answer(Some(40)), Duration::from_millis(1));
        let (_, restarted) = pacer.answered(Some(40), &answer(Some(0)), Duration::from_millis(1));
        assert!(restarted);
        let (_, restarted) = pacer.answered(Some(0), &answer(Some(1)), Duration::from_millis(1));
        assert!(!restarted);
    }

    /// A stand-in for Core on a port of its own: holds the request for `hold`, then answers with `body`.
    fn serve_once(hold: Duration, body: &'static str) -> (u16, std::thread::JoinHandle<String>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 2048];
            let n = stream.read(&mut buf).unwrap();
            let request = String::from_utf8_lossy(&buf[..n]).to_string();
            std::thread::sleep(hold);
            let reply = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = stream.write_all(reply.as_bytes());
            request
        });
        (port, handle)
    }

    #[test]
    fn a_held_poll_waits_for_the_answer_and_asks_for_the_hold_in_its_request() {
        let (port, server) = serve_once(
            Duration::from_millis(400),
            r#"{"seq":2,"epoch":4,"notifications":[],"commands":[],"close":"tray","approvals":1,"runs":0,"background":false}"#,
        );
        let started = std::time::Instant::now();
        let p = Core::new(port, "tkn").poll(1, Some(3)).unwrap();
        assert!(
            started.elapsed() >= Duration::from_millis(400),
            "it waited for Core"
        );
        assert_eq!(
            (p.seq, p.epoch, p.approvals, p.close.as_str()),
            (2, Some(4), 1, "tray")
        );
        let request = server.join().unwrap();
        assert!(
            request.starts_with("GET /internal/v1/desktop/poll?after=1&epoch=3&wait=55 "),
            "{request}"
        );
        assert!(request.to_lowercase().contains("authorization: bearer tkn"));
    }

    #[test]
    fn the_first_poll_does_not_ask_to_be_held() {
        let (port, server) = serve_once(Duration::from_millis(0), r#"{"seq":0,"epoch":0}"#);
        let p = Core::new(port, "tkn").poll(0, None).unwrap();
        assert_eq!(p.epoch, Some(0));
        let request = server.join().unwrap();
        assert!(
            request.starts_with("GET /internal/v1/desktop/poll?after=0 "),
            "{request}"
        );
    }

    #[test]
    fn a_poll_to_a_core_that_is_not_there_is_an_error_to_back_off_from() {
        // Port 9 (discard) is closed on this machine.
        assert!(Core::new(9, "tkn").poll(0, None).is_err());
    }
}
