use std::env;
use std::path::PathBuf;
use std::process;

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let mut u05_cache =
        PathBuf::from("/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u05");
    let mut out_dir = PathBuf::from(
        "/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u06/inputs",
    );
    let mut seed: u64 = 20261215;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--u05-cache" => {
                i += 1;
                u05_cache = PathBuf::from(args.get(i).expect("--u05-cache value"));
            }
            "--out-dir" => {
                i += 1;
                out_dir = PathBuf::from(args.get(i).expect("--out-dir value"));
            }
            "--seed" => {
                i += 1;
                seed = args
                    .get(i)
                    .expect("--seed value")
                    .parse()
                    .expect("valid u64 seed");
            }
            other => {
                eprintln!("unknown argument: {other}");
                process::exit(2);
            }
        }
        i += 1;
    }

    match u06_host_lib::prepare::run_prepare(&u05_cache, &out_dir, seed) {
        Ok(m) => {
            println!(
                "U06_PREPARE_OK pool500={} tl400={}f tl500={}f window_cuts={} parity={} sha={}",
                m.pool500_count,
                m.tl400_total_frames,
                m.tl500_total_frames,
                m.playback_window.cut_boundary_count,
                m.parity_targets.len(),
                m.canonical_sha256
            );
        }
        Err(e) => {
            eprintln!("U06_PREPARE_ERROR: {e}");
            process::exit(1);
        }
    }
}
