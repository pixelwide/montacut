//! Exchange tool for the Rust <-> TS round trip.
//!
//!   ir_tool export <dir>             write canonical documents + manifest.json
//!   ir_tool verify <rust_dir> <ts_dir>   verify what the TS side re-serialized
//!   ir_tool generate <dir> mv|shorts write synthetic media for one specimen
//!
//! All directories must be on an external volume (/Volumes/...).

use montacut_ir::exchange::{documents, verify_dirs, write_dir};
use montacut_ir::synthetic::{SpecimenSpec, generate_to_dir};
use std::path::{Path, PathBuf};

fn spec_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../fixtures/synthetic/spec")
}

fn load(name: &str) -> SpecimenSpec {
    let text = std::fs::read_to_string(spec_dir().join(name)).expect("spec file");
    SpecimenSpec::parse(&text).expect("valid spec")
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let code = match args
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["export", dir] => {
            let docs = documents(&load("mv.spec.json"), &load("shorts.spec.json"));
            match write_dir(&docs, Path::new(dir)) {
                Ok(m) => {
                    println!(
                        "exported {} documents to {dir}",
                        m["documents"].as_array().map_or(0, Vec::len)
                    );
                    0
                }
                Err(e) => {
                    eprintln!("export failed: {e}");
                    1
                }
            }
        }
        ["verify", rust_dir, ts_dir] => match verify_dirs(Path::new(rust_dir), Path::new(ts_dir)) {
            Ok(n) => {
                println!("verified {n} documents (bytes, semantics and hashes equal)");
                0
            }
            Err(e) => {
                eprintln!("verify failed: {e}");
                1
            }
        },
        ["generate", dir, which] => {
            let spec = match *which {
                "mv" => load("mv.spec.json"),
                _ => load("shorts.spec.json"),
            };
            match generate_to_dir(&spec, Path::new(dir)) {
                Ok(files) => {
                    println!("generated {} files to {dir}", files.len());
                    0
                }
                Err(e) => {
                    eprintln!("generate failed: {e}");
                    1
                }
            }
        }
        _ => {
            eprintln!(
                "usage: ir_tool export <dir> | verify <rust_dir> <ts_dir> | generate <dir> mv|shorts"
            );
            2
        }
    };
    std::process::exit(code);
}
