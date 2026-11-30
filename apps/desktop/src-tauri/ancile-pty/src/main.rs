//! ancile-pty: reads JSON commands, one per line, from stdin; writes JSON events to stdout.
//! See lib.rs for the protocol. When stdin closes (Core went away) every terminal is killed.

use ancile_pty::{Event, Helper};
use std::io::{BufRead, Write};
use std::sync::{Arc, Mutex};

fn main() {
    let out = Arc::new(Mutex::new(std::io::stdout()));
    let sink: ancile_pty::Sink = {
        let out = out.clone();
        Arc::new(move |e: Event| {
            if let Ok(line) = serde_json::to_string(&e) {
                let mut o = out.lock().unwrap();
                let _ = writeln!(o, "{line}");
                let _ = o.flush();
            }
        })
    };
    let helper = Helper::new(sink.clone());
    sink(Event::Ready {
        version: env!("CARGO_PKG_VERSION").to_string(),
    });
    for line in std::io::stdin().lock().lines() {
        match line {
            Ok(l) => helper.handle_line(&l),
            Err(_) => break,
        }
    }
    helper.close_all();
    // Give the exit events a moment to be written.
    std::thread::sleep(std::time::Duration::from_millis(200));
}
