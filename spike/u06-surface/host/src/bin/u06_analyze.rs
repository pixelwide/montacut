use std::env;
use std::path::PathBuf;
use std::process;

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let mut u06_cache =
        PathBuf::from("/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u06");
    let mut out_json = u06_cache.join("summary/matrix_comparison.json");
    let mut explicit_out = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--u06-cache" => {
                i += 1;
                u06_cache = PathBuf::from(args.get(i).expect("--u06-cache value"));
                if !explicit_out {
                    out_json = u06_cache.join("summary/matrix_comparison.json");
                }
            }
            "--out-json" => {
                i += 1;
                out_json = PathBuf::from(args.get(i).expect("--out-json value"));
                explicit_out = true;
            }
            other => {
                eprintln!("unknown argument: {other}");
                process::exit(2);
            }
        }
        i += 1;
    }

    match u06_host_lib::analyze::run_analyze(&u06_cache, &out_json) {
        Ok(cmp) => {
            println!(
                "U06_ANALYZE_OK combos={} recommended={:?} rationale={}",
                cmp.combos.len(),
                cmp.recommended_combo,
                cmp.selection_rationale
            );
            for c in &cmp.combos {
                println!(
                    "  combo={} hard={} soft={} verdict={} events={} drops400={} drops500={}",
                    c.combo_id,
                    c.hard_gate_status,
                    c.soft_line_status,
                    c.overall_verdict,
                    c.raw_event_count,
                    c.normal_drops_tl400,
                    c.normal_drops_tl500
                );
            }
        }
        Err(e) => {
            eprintln!("U06_ANALYZE_ERROR: {e}");
            process::exit(1);
        }
    }
}
