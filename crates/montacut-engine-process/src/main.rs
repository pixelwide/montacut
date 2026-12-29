use montacut_engine_process::{Error, run};
fn main() {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some("--inherited".as_ref()) || args.next().is_some() {
        std::process::exit(1)
    }
    // SAFETY: this executable owns FD 3 at entry and starts no other threads.
    if let Err(error) = unsafe { run() } {
        std::process::exit(match error {
            Error::BindDenied => 77,
            Error::Collision => 73,
            _ => 1,
        });
    }
}
