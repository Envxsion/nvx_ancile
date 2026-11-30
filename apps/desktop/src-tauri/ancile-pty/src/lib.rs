//! ------------------------------------------------------------------
//!  Title    |  ancile-pty: the PTY helper
//!  Ref      |  DESIGN.md (the terminal) · packages/contracts/src/terminal.ts
//!  ID       |  desktop
//! ------------------------------------------------------------------
//!  Purpose  |  Hold pseudo terminals for Core. Core writes one JSON
//!           |  command per line on stdin; the helper writes one JSON
//!           |  event per line on stdout.
//!  How      |  In:  open {id, cwd, shell, args, cols, rows, env},
//!           |       input {id, data} (base64), resize {id, cols, rows},
//!           |       close {id}, ping.
//!           |  Out: ready, opened {id}, output {id, data} (base64),
//!           |       exit {id, code}, error {id, code, message}, pong.
//!           |  Windows uses ConPTY through portable-pty; the rest use a
//!           |  Unix pty. The helper never logs what a terminal prints,
//!           |  never opens a socket and never touches a file of its own.
//!  Note     |  A terminal's output only ever goes to stdout, as base64.
//! ------------------------------------------------------------------

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::thread;

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Command {
    Open {
        id: String,
        #[serde(default)]
        cwd: Option<String>,
        shell: String,
        #[serde(default)]
        args: Vec<String>,
        #[serde(default = "default_cols")]
        cols: u16,
        #[serde(default = "default_rows")]
        rows: u16,
        #[serde(default)]
        env: HashMap<String, String>,
    },
    Input {
        id: String,
        data: String,
    },
    Resize {
        id: String,
        cols: u16,
        rows: u16,
    },
    Close {
        id: String,
    },
    Ping,
}

fn default_cols() -> u16 {
    80
}
fn default_rows() -> u16 {
    24
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    Ready {
        version: String,
    },
    Opened {
        id: String,
    },
    Output {
        id: String,
        data: String,
    },
    Exit {
        id: String,
        code: i32,
    },
    Error {
        id: Option<String>,
        code: String,
        message: String,
    },
    Pong,
}

pub type Sink = Arc<dyn Fn(Event) + Send + Sync>;

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Box<dyn portable_pty::ChildKiller + Send + Sync>,
}

/// The open terminals, and where their events go.
pub struct Helper {
    sessions: Arc<Mutex<HashMap<String, Session>>>,
    sink: Sink,
}

fn err(sink: &Sink, id: Option<&str>, code: &str, message: String) {
    sink(Event::Error {
        id: id.map(str::to_string),
        code: code.to_string(),
        message,
    });
}

impl Helper {
    pub fn new(sink: Sink) -> Self {
        Helper {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            sink,
        }
    }

    /// One line of input. A line that is not a command is answered with an error, never a crash.
    pub fn handle_line(&self, line: &str) {
        let line = line.trim();
        if line.is_empty() {
            return;
        }
        match serde_json::from_str::<Command>(line) {
            Ok(c) => self.handle(c),
            Err(e) => err(
                &self.sink,
                None,
                "pty.bad_command",
                format!("not a command: {e}"),
            ),
        }
    }

    pub fn handle(&self, c: Command) {
        match c {
            Command::Ping => (self.sink)(Event::Pong),
            Command::Open {
                id,
                cwd,
                shell,
                args,
                cols,
                rows,
                env,
            } => self.open(id, cwd, shell, args, cols, rows, env),
            Command::Input { id, data } => {
                let Ok(bytes) = B64.decode(data.as_bytes()) else {
                    return err(
                        &self.sink,
                        Some(&id),
                        "pty.bad_input",
                        "input is not base64".into(),
                    );
                };
                let mut map = self.sessions.lock().unwrap();
                match map.get_mut(&id) {
                    Some(s) => {
                        let mut w = s.writer.lock().unwrap();
                        if w.write_all(&bytes).and_then(|_| w.flush()).is_err() {
                            err(
                                &self.sink,
                                Some(&id),
                                "pty.write_failed",
                                "the terminal did not take the input".into(),
                            );
                        }
                    }
                    None => err(
                        &self.sink,
                        Some(&id),
                        "pty.unknown",
                        "no such terminal".into(),
                    ),
                }
            }
            Command::Resize { id, cols, rows } => {
                let map = self.sessions.lock().unwrap();
                match map.get(&id) {
                    Some(s) => {
                        let _ = s.master.resize(size(cols, rows));
                    }
                    None => err(
                        &self.sink,
                        Some(&id),
                        "pty.unknown",
                        "no such terminal".into(),
                    ),
                }
            }
            Command::Close { id } => {
                let killer = self
                    .sessions
                    .lock()
                    .unwrap()
                    .get_mut(&id)
                    .map(|s| s.killer.clone_killer());
                match killer {
                    Some(mut k) => {
                        let _ = k.kill();
                    }
                    None => err(
                        &self.sink,
                        Some(&id),
                        "pty.unknown",
                        "no such terminal".into(),
                    ),
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn open(
        &self,
        id: String,
        cwd: Option<String>,
        shell: String,
        args: Vec<String>,
        cols: u16,
        rows: u16,
        env: HashMap<String, String>,
    ) {
        if self.sessions.lock().unwrap().contains_key(&id) {
            return err(
                &self.sink,
                Some(&id),
                "pty.duplicate",
                "that terminal id is already open".into(),
            );
        }
        let pair = match native_pty_system().openpty(size(cols, rows)) {
            Ok(p) => p,
            Err(e) => return err(&self.sink, Some(&id), "pty.open_failed", e.to_string()),
        };
        let mut cmd = CommandBuilder::new(&shell);
        cmd.args(&args);
        if let Some(dir) = cwd.as_deref() {
            if !std::path::Path::new(dir).is_dir() {
                return err(
                    &self.sink,
                    Some(&id),
                    "pty.cwd_missing",
                    "the folder does not exist".into(),
                );
            }
            cmd.cwd(dir);
        }
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        for (k, v) in &env {
            cmd.env(k, v);
        }
        let mut child = match pair.slave.spawn_command(cmd) {
            Ok(c) => c,
            Err(e) => return err(&self.sink, Some(&id), "pty.spawn_failed", e.to_string()),
        };
        drop(pair.slave);
        let (mut reader, writer) = match (pair.master.try_clone_reader(), pair.master.take_writer())
        {
            (Ok(r), Ok(w)) => (r, w),
            _ => {
                let _ = child.kill();
                return err(
                    &self.sink,
                    Some(&id),
                    "pty.open_failed",
                    "no handle on the terminal".into(),
                );
            }
        };
        let killer = child.clone_killer();
        let writer = Arc::new(Mutex::new(writer));
        let reply = writer.clone();
        self.sessions.lock().unwrap().insert(
            id.clone(),
            Session {
                master: pair.master,
                writer,
                killer,
            },
        );
        (self.sink)(Event::Opened { id: id.clone() });

        let sink = self.sink.clone();
        let rid = id.clone();
        let read = thread::spawn(move || {
            let mut buf = [0u8; 8192];
            // ConPTY asks "where is the cursor" (ESC [ 6 n) when it starts and prints nothing more until it
            // is told. A browser that attaches later, or one that replays old output, must not be the one
            // to answer, or its answer would be typed into the shell. So the helper answers the first
            // query itself, once, and keeps it out of the output.
            let mut asked = false;
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let mut chunk = buf[..n].to_vec();
                        if !asked {
                            if let Some(at) =
                                chunk.windows(4).position(|w| w == &[27, b'[', b'6', b'n'])
                            {
                                asked = true;
                                chunk.drain(at..at + 4);
                                let mut w = reply.lock().unwrap();
                                let _ = w
                                    .write_all(&[27, b'[', b'1', b';', b'1', b'R'])
                                    .and_then(|_| w.flush());
                            }
                        }
                        if !chunk.is_empty() {
                            sink(Event::Output {
                                id: rid.clone(),
                                data: B64.encode(&chunk),
                            });
                        }
                    }
                }
            }
        });
        let sink = self.sink.clone();
        let sessions = self.sessions.clone();
        thread::spawn(move || {
            let code = match child.wait() {
                Ok(s) => s.exit_code() as i32,
                Err(_) => -1,
            };
            // Dropping the master closes the pseudo console, which ends the reader (ConPTY needs this).
            let gone = sessions.lock().unwrap().remove(&id);
            drop(gone);
            let _ = read.join();
            sink(Event::Exit { id, code });
        });
    }

    /// Kill every terminal (the helper is going away).
    pub fn close_all(&self) {
        let ids: Vec<String> = self.sessions.lock().unwrap().keys().cloned().collect();
        for id in ids {
            self.handle(Command::Close { id });
        }
    }
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.clamp(1, 500),
        cols: cols.clamp(1, 1000),
        pixel_width: 0,
        pixel_height: 0,
    }
}

/// Where the open terminals are counted, for tests.
impl Helper {
    pub fn open_count(&self) -> usize {
        self.sessions.lock().unwrap().len()
    }
}
