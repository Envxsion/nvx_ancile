//! The helper's protocol, and open, echo, resize and exit in a real PTY (ConPTY on Windows).

use ancile_pty::{Event, Helper};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

fn helper() -> (Helper, Receiver<Event>) {
    let (tx, rx) = channel();
    let tx = Mutex::new(tx);
    let h = Helper::new(Arc::new(move |e| {
        let _ = tx.lock().unwrap().send(e);
    }));
    (h, rx)
}

#[cfg(windows)]
fn shell() -> (&'static str, Vec<&'static str>) {
    ("cmd.exe", vec!["/Q"])
}
#[cfg(not(windows))]
fn shell() -> (&'static str, Vec<&'static str>) {
    ("/bin/sh", vec![])
}

fn open_line(id: &str) -> String {
    let (s, a) = shell();
    serde_json::json!({"type":"open","id":id,"shell":s,"args":a,"cols":100,"rows":30,"env":{"ANCILE_T":"1"}}).to_string()
}

fn input_line(id: &str, text: &str) -> String {
    serde_json::json!({"type":"input","id":id,"data":B64.encode(text.as_bytes())}).to_string()
}

/// Collect output until `needle` shows or the time is up.
fn wait_for(
    rx: &Receiver<Event>,
    id: &str,
    needle: &str,
    secs: u64,
) -> (bool, String, Option<i32>) {
    let end = Instant::now() + Duration::from_secs(secs);
    let mut seen = String::new();
    let mut exit = None;
    while Instant::now() < end {
        match rx.recv_timeout(Duration::from_millis(200)) {
            Ok(Event::Output { id: i, data }) if i == id => {
                seen.push_str(&String::from_utf8_lossy(&B64.decode(data).unwrap()));
                if !needle.is_empty() && seen.contains(needle) {
                    return (true, seen, exit);
                }
            }
            Ok(Event::Exit { id: i, code }) if i == id => {
                exit = Some(code);
                if needle.is_empty() {
                    return (true, seen, exit);
                }
            }
            _ => {}
        }
    }
    (false, seen, exit)
}

#[test]
fn a_line_that_is_not_a_command_is_an_error_not_a_crash() {
    let (h, rx) = helper();
    h.handle_line("not json");
    h.handle_line(r#"{"type":"nonsense"}"#);
    h.handle_line("");
    for _ in 0..2 {
        match rx.recv_timeout(Duration::from_secs(1)).unwrap() {
            Event::Error { code, .. } => assert_eq!(code, "pty.bad_command"),
            e => panic!("unexpected {e:?}"),
        }
    }
    assert!(rx.try_recv().is_err());
}

#[test]
fn ping_is_answered_and_events_serialise_with_a_type_tag() {
    let (h, rx) = helper();
    h.handle_line(r#"{"type":"ping"}"#);
    assert_eq!(
        rx.recv_timeout(Duration::from_secs(1)).unwrap(),
        Event::Pong
    );
    let j = serde_json::to_string(&Event::Exit {
        id: "a".into(),
        code: 3,
    })
    .unwrap();
    assert_eq!(j, r#"{"type":"exit","id":"a","code":3}"#);
}

#[test]
fn input_to_a_terminal_that_is_not_open_is_refused() {
    let (h, rx) = helper();
    h.handle_line(&input_line("nope", "hi"));
    match rx.recv_timeout(Duration::from_secs(1)).unwrap() {
        Event::Error { id, code, .. } => {
            assert_eq!(id.as_deref(), Some("nope"));
            assert_eq!(code, "pty.unknown");
        }
        e => panic!("unexpected {e:?}"),
    }
}

#[test]
fn a_missing_folder_is_named_and_nothing_starts() {
    let (h, rx) = helper();
    let (s, _) = shell();
    h.handle_line(
        &serde_json::json!({"type":"open","id":"m","shell":s,"cwd":"/no/such/folder/ancile"})
            .to_string(),
    );
    match rx.recv_timeout(Duration::from_secs(2)).unwrap() {
        Event::Error { code, .. } => assert_eq!(code, "pty.cwd_missing"),
        e => panic!("unexpected {e:?}"),
    }
    assert_eq!(h.open_count(), 0);
}

#[test]
fn open_echo_resize_and_exit_in_a_real_pty() {
    let (h, rx) = helper();
    h.handle_line(&open_line("t1"));
    assert!(matches!(
        rx.recv_timeout(Duration::from_secs(5)).unwrap(),
        Event::Opened { .. }
    ));
    h.handle_line(&serde_json::json!({"type":"resize","id":"t1","cols":120,"rows":40}).to_string());
    let eol = if cfg!(windows) { "\r\n" } else { "\n" };
    h.handle_line(&input_line(
        "t1",
        &format!("echo ancile-$$-ok{eol}").replace("$$", "pty"),
    ));
    let (found, seen, _) = wait_for(&rx, "t1", "ancile-pty-ok", 20);
    assert!(found, "echo never came back: {seen:?}");
    h.handle_line(&input_line("t1", &format!("exit 3{eol}")));
    let (done, _, code) = wait_for(&rx, "t1", "", 20);
    assert!(done, "no exit event");
    assert_eq!(code, Some(3));
    assert_eq!(h.open_count(), 0);
}

#[test]
fn close_ends_a_terminal_and_reports_its_exit() {
    let (h, rx) = helper();
    h.handle_line(&open_line("t2"));
    assert!(matches!(
        rx.recv_timeout(Duration::from_secs(5)).unwrap(),
        Event::Opened { .. }
    ));
    h.handle_line(r#"{"type":"close","id":"t2"}"#);
    let (done, _, code) = wait_for(&rx, "t2", "", 20);
    assert!(done && code.is_some(), "close did not end the terminal");
}
