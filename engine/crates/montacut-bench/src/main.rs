//! Headless benchmark harness for Montacut (`montacut-bench`).

mod generator;
mod runner;

use std::env;
use std::path::PathBuf;
use std::process;

use runner::run_all_benchmarks;

fn summary() -> String {
    format!(
        "montacut-bench {} (ir {})",
        env!("CARGO_PKG_VERSION"),
        montacut_core::ir_version()
    )
}

fn run_cli(args: &[String]) -> Result<(), String> {
    let mut scales: Vec<usize> = vec![100, 400, 500, 1000];
    let mut seed: u64 = 2026_1215;
    let mut warmup: usize = 3;
    let mut iterations: usize = 25;
    let mut out_dir: Option<PathBuf> = None;
    let mut pretty = true;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--scales" => {
                i += 1;
                let s = args.get(i).ok_or("--scales needs comma-separated counts")?;
                scales = s
                    .split(',')
                    .filter(|p| !p.trim().is_empty())
                    .map(|p| {
                        p.trim()
                            .parse::<usize>()
                            .map_err(|_| format!("invalid scale '{p}'"))
                    })
                    .collect::<Result<Vec<_>, _>>()?;
                if scales.is_empty() {
                    return Err("--scales cannot be empty".into());
                }
            }
            "--seed" => {
                i += 1;
                seed = args
                    .get(i)
                    .ok_or("--seed needs u64")?
                    .parse()
                    .map_err(|_| "invalid --seed")?;
            }
            "--warmup" => {
                i += 1;
                warmup = args
                    .get(i)
                    .ok_or("--warmup needs usize")?
                    .parse()
                    .map_err(|_| "invalid --warmup")?;
            }
            "--iterations" => {
                i += 1;
                iterations = args
                    .get(i)
                    .ok_or("--iterations needs usize")?
                    .parse()
                    .map_err(|_| "invalid --iterations")?;
                if iterations == 0 {
                    return Err("--iterations must be >= 1".into());
                }
            }
            "--out-dir" => {
                i += 1;
                out_dir = Some(PathBuf::from(args.get(i).ok_or("--out-dir needs path")?));
            }
            "--compact" => pretty = false,
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for bench run: {other}")),
        }
        i += 1;
    }

    let out_dir = out_dir.unwrap_or_else(|| std::env::temp_dir().join("montacut-bench-out"));
    let report = run_all_benchmarks(&scales, seed, warmup, iterations, &out_dir, pretty)?;

    println!(
        "MONTACUT BENCH COMPLETE (profile={}, os={}, arch={}, cores={}, seed={}, warmup={}, iterations={})",
        report.environment.profile,
        report.environment.os,
        report.environment.arch,
        report.environment.cpu_cores,
        report.environment.seed,
        report.environment.warmup,
        report.environment.iterations,
    );
    for sc in &report.scales {
        println!(
            "=== Scale: {} cuts ({} frames / {:.1}s, tracks={}, clips={}, locks={}, snap={}B, oplog_1op={}B) ===",
            sc.cuts,
            sc.total_frames,
            sc.duration_sec,
            sc.track_count,
            sc.clip_count,
            sc.lock_count,
            sc.snapshot_bytes,
            sc.oplog_entry_bytes,
        );
        for op in &sc.operations {
            println!(
                "  {:<28} p50={:>7.3}ms  p95={:>7.3}ms  p99={:>7.3}ms  max={:>7.3}ms  mean={:>7.3}ms",
                op.operation, op.p50_ms, op.p95_ms, op.p99_ms, op.max_ms, op.mean_ms
            );
        }
    }
    println!("Outputs written to {}", out_dir.display());
    Ok(())
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty() {
        println!("{}", summary());
        return;
    }
    match args[0].as_str() {
        "run" => {
            if let Err(e) = run_cli(&args[1..]) {
                eprintln!("bench error: {e}");
                process::exit(1);
            }
        }
        "--help" | "-h" | "help" => {
            eprintln!(
                "Usage: montacut-bench run [--scales 100,400,500,1000] [--seed 20261215] [--warmup 3] [--iterations 25] [--out-dir <dir>] [--compact]"
            );
        }
        other => {
            eprintln!("unknown subcommand: {other}");
            process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smoke_test() {
        assert_eq!(summary(), "montacut-bench 0.1.0 (ir 0.1.0)");
        assert_eq!(montacut_ir::crate_version(), "0.1.0");
    }
}
