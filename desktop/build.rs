use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=src/av_frame.m");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    let obj = out_dir.join("av_frame.o");
    let lib = out_dir.join("libmontacut_av_frame.a");
    let cc = env::var("CC").unwrap_or_else(|_| "cc".to_string());
    let status = Command::new(&cc)
        .args([
            "-fobjc-arc",
            "-O2",
            "-fPIC",
            "-c",
            "src/av_frame.m",
            "-o",
        ])
        .arg(&obj)
        .status()
        .expect("spawn cc for av_frame.m");
    assert!(status.success(), "compile av_frame.m failed");
    let status = Command::new("ar")
        .arg("crs")
        .arg(&lib)
        .arg(&obj)
        .status()
        .expect("spawn ar for libmontacut_av_frame.a");
    assert!(status.success(), "archive libmontacut_av_frame.a failed");
    println!("cargo:rustc-link-search=native={}", out_dir.display());
    println!("cargo:rustc-link-lib=static=montacut_av_frame");
    for fw in ["AVFoundation", "CoreMedia", "CoreGraphics", "Foundation"] {
        println!("cargo:rustc-link-lib=framework={fw}");
    }
}
