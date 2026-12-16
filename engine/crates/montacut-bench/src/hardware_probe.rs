//! Hardware topology probe for Montacut (`U13-P5`).
//!
//! Collects only coarse OS / CPU / GPU / FFmpeg capability facts.
//! It never collects hostname, username, IP address, serial numbers, or home paths.
//! Any detection failure is reported honestly as `None` or an empty list.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::process::Command;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GpuAdapter {
    pub index: usize,
    pub vendor: Option<String>,
    pub name_sanitized: Option<String>,
    pub backend: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HardwareTopology {
    pub os: String,
    pub arch: String,
    pub logical_cpu_cores: Option<usize>,
    pub physical_cpu_cores: Option<usize>,
    pub cpu_sockets_detected: Option<usize>,
    pub memory_gb: Option<f64>,
    pub gpu_adapters: Vec<GpuAdapter>,
    pub ffmpeg_hw_encoders: Vec<String>,
    pub ffmpeg_hw_decoders: Vec<String>,
}

const MAX_GPU_NAME_CHARS: usize = 80;

/// Remove control characters and collapse whitespace, keeping only a short display name.
pub fn sanitize_gpu_name(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return None;
    }
    let truncated: String = collapsed.chars().take(MAX_GPU_NAME_CHARS).collect();
    Some(truncated)
}

fn normalize_vendor(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let without_prefix = trimmed.strip_prefix("sppci_vendor_").unwrap_or(trimmed);
    sanitize_gpu_name(without_prefix)
}

fn run_capture(program: &str, args: &[&str]) -> Option<String> {
    let output = Command::new(program).args(args).output().ok()?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8(output.stdout).ok()
}

pub fn bytes_to_gib(bytes: u64) -> f64 {
    let gib = bytes as f64 / 1_073_741_824.0;
    (gib * 100.0).round() / 100.0
}

/// Parse `sysctl -n hw.logicalcpu hw.physicalcpu hw.packages hw.memsize`.
pub fn parse_macos_sysctl_output(
    output: &str,
) -> (
    Option<usize>,
    Option<usize>,
    Option<usize>,
    Option<f64>,
) {
    let lines: Vec<&str> = output.lines().map(|line| line.trim()).collect();
    let parse_usize = |index: usize| {
        lines
            .get(index)
            .and_then(|value| value.parse::<usize>().ok())
    };
    let logical = parse_usize(0);
    let physical = parse_usize(1);
    let sockets = parse_usize(2);
    let memory_gb = lines
        .get(3)
        .and_then(|value| value.parse::<u64>().ok())
        .map(bytes_to_gib);
    (logical, physical, sockets, memory_gb)
}

/// Parse `system_profiler SPDisplaysDataType -json` into sanitized GPU adapters.
/// Only GPU identity/capability fields are read; display serial numbers are ignored.
pub fn parse_macos_gpus(json: &str) -> Vec<GpuAdapter> {
    let Ok(root) = serde_json::from_str::<serde_json::Value>(json) else {
        return Vec::new();
    };
    let Some(entries) = root.get("SPDisplaysDataType").and_then(|v| v.as_array()) else {
        return Vec::new();
    };

    let mut adapters = Vec::new();
    for entry in entries {
        let name = entry
            .get("sppci_model")
            .and_then(|v| v.as_str())
            .or_else(|| entry.get("_name").and_then(|v| v.as_str()));
        let vendor = entry
            .get("spdisplays_vendor")
            .and_then(|v| v.as_str())
            .and_then(normalize_vendor);
        let backend = if entry
            .get("spdisplays_mtlgpufamilysupport")
            .and_then(|v| v.as_str())
            .map(|value| !value.is_empty())
            .unwrap_or(false)
        {
            "metal".to_string()
        } else {
            "unknown".to_string()
        };
        let name_sanitized = name.and_then(sanitize_gpu_name);
        if name_sanitized.is_none() && vendor.is_none() {
            continue;
        }
        adapters.push(GpuAdapter {
            index: adapters.len(),
            vendor,
            name_sanitized,
            backend,
        });
    }
    adapters
}

fn parse_lscpu_sockets_and_cores(output: &str) -> (Option<usize>, Option<usize>) {
    let mut sockets = None;
    let mut cores_per_socket = None;
    for line in output.lines() {
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let key = key.trim();
        let value = value.trim();
        match key {
            "Socket(s)" => sockets = value.parse::<usize>().ok(),
            "Core(s) per socket" => cores_per_socket = value.parse::<usize>().ok(),
            _ => {}
        }
    }
    let physical = match (sockets, cores_per_socket) {
        (Some(s), Some(c)) if s > 0 && c > 0 => Some(s * c),
        _ => None,
    };
    (sockets, physical)
}

fn parse_linux_cpuinfo_physical_cores(text: &str) -> Option<usize> {
    let mut pairs: HashSet<(String, String)> = HashSet::new();
    let mut physical_id: Option<String> = None;
    let mut core_id: Option<String> = None;

    let flush = |physical_id: &mut Option<String>,
                 core_id: &mut Option<String>,
                 pairs: &mut HashSet<(String, String)>| {
        if let (Some(physical), Some(core)) = (physical_id.take(), core_id.take()) {
            pairs.insert((physical, core));
        }
    };

    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() {
            flush(&mut physical_id, &mut core_id, &mut pairs);
            continue;
        }
        if let Some((key, value)) = line.split_once(':') {
            match key.trim() {
                "physical id" => physical_id = Some(value.trim().to_string()),
                "core id" => core_id = Some(value.trim().to_string()),
                _ => {}
            }
        }
    }
    flush(&mut physical_id, &mut core_id, &mut pairs);

    if pairs.is_empty() {
        None
    } else {
        Some(pairs.len())
    }
}

fn parse_linux_memtotal_gb(meminfo: &str) -> Option<f64> {
    for line in meminfo.lines() {
        if let Some(rest) = line.strip_prefix("MemTotal:") {
            let kb = rest
                .split_whitespace()
                .next()
                .and_then(|value| value.parse::<u64>().ok())?;
            return Some(bytes_to_gib(kb.saturating_mul(1024)));
        }
    }
    None
}

fn count_linux_numa_nodes() -> Option<usize> {
    let entries = fs::read_dir("/sys/devices/system/node").ok()?;
    let count = entries
        .filter_map(|entry| entry.ok())
        .filter(|entry| {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            name
                .strip_prefix("node")
                .map(|suffix| !suffix.is_empty() && suffix.chars().all(|c| c.is_ascii_digit()))
                .unwrap_or(false)
        })
        .count();
    if count > 0 { Some(count) } else { None }
}

pub fn parse_linux_lspci_gpus(output: &str) -> Vec<GpuAdapter> {
    let mut adapters = Vec::new();
    for line in output.lines() {
        let lower = line.to_ascii_lowercase();
        let is_gpu_class = lower.contains("vga compatible controller")
            || lower.contains("3d controller")
            || lower.contains("display controller");
        if !is_gpu_class {
            continue;
        }
        let Some((_, description)) = line.split_once("controller:") else {
            continue;
        };
        let description = description.trim();
        let lower_description = description.to_ascii_lowercase();
        let vendor = if lower_description.contains("nvidia") {
            Some("NVIDIA".to_string())
        } else if lower_description.contains("amd") || lower_description.contains("ati") {
            Some("AMD".to_string())
        } else if lower_description.contains("intel") {
            Some("Intel".to_string())
        } else {
            None
        };
        let name_sanitized = sanitize_gpu_name(description);
        if name_sanitized.is_none() && vendor.is_none() {
            continue;
        }
        adapters.push(GpuAdapter {
            index: adapters.len(),
            vendor,
            name_sanitized,
            backend: "pci_unverified".to_string(),
        });
    }
    adapters
}

fn is_hw_encoder_name(name: &str) -> bool {
    const MARKERS: &[&str] = &[
        "videotoolbox",
        "nvenc",
        "qsv",
        "amf",
        "vaapi",
        "v4l2m2m",
        "mediacodec",
        "omx",
        "vulkan",
    ];
    MARKERS.iter().any(|marker| name.contains(marker)) || name.ends_with("_mf")
}

fn is_hw_decoder_name(name: &str) -> bool {
    const MARKERS: &[&str] = &[
        "videotoolbox",
        "cuvid",
        "qsv",
        "vaapi",
        "v4l2m2m",
        "mediacodec",
        "omx",
        "d3d11va",
        "dxva2",
        "vulkan",
    ];
    MARKERS.iter().any(|marker| name.contains(marker)) || name.ends_with("_mf")
}

fn parse_ffmpeg_codec_table(output: &str, predicate: fn(&str) -> bool) -> Vec<String> {
    let mut in_table = false;
    let mut names = Vec::new();
    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed == "------" {
            in_table = true;
            continue;
        }
        if !in_table || trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let _flags = parts.next();
        let Some(name) = parts.next() else {
            continue;
        };
        if predicate(name) {
            names.push(name.to_string());
        }
    }
    names.sort();
    names.dedup();
    names
}

pub fn parse_ffmpeg_encoders(output: &str) -> Vec<String> {
    parse_ffmpeg_codec_table(output, is_hw_encoder_name)
}

pub fn parse_ffmpeg_decoders(output: &str) -> Vec<String> {
    parse_ffmpeg_codec_table(output, is_hw_decoder_name)
}

fn probe_ffmpeg_hw() -> (Vec<String>, Vec<String>) {
    let encoders = run_capture("ffmpeg", &["-hide_banner", "-encoders"])
        .map(|output| parse_ffmpeg_encoders(&output))
        .unwrap_or_default();
    let decoders = run_capture("ffmpeg", &["-hide_banner", "-decoders"])
        .map(|output| parse_ffmpeg_decoders(&output))
        .unwrap_or_default();
    (encoders, decoders)
}

fn probe_cpu_and_memory(
    os: &str,
) -> (Option<usize>, Option<usize>, Option<usize>, Option<f64>) {
    match os {
        "macos" => {
            if let Some(output) = run_capture(
                "sysctl",
                &[
                    "-n",
                    "hw.logicalcpu",
                    "hw.physicalcpu",
                    "hw.packages",
                    "hw.memsize",
                ],
            ) {
                let (logical, physical, sockets, memory_gb) =
                    parse_macos_sysctl_output(&output);
                if logical.is_some() || physical.is_some() || memory_gb.is_some() {
                    return (logical, physical, sockets, memory_gb);
                }
            }
            let logical = std::thread::available_parallelism()
                .ok()
                .map(|n| n.get());
            (logical, None, None, None)
        }
        "linux" => {
            let logical = std::thread::available_parallelism()
                .ok()
                .map(|n| n.get());
            let meminfo = fs::read_to_string("/proc/meminfo").unwrap_or_default();
            let memory_gb = parse_linux_memtotal_gb(&meminfo);
            let cpuinfo = fs::read_to_string("/proc/cpuinfo").unwrap_or_default();
            let mut physical = parse_linux_cpuinfo_physical_cores(&cpuinfo);
            let mut sockets = count_linux_numa_nodes();
            if let Some(output) = run_capture("lscpu", &[]) {
                let (lscpu_sockets, lscpu_physical) =
                    parse_lscpu_sockets_and_cores(&output);
                if lscpu_sockets.is_some() {
                    sockets = lscpu_sockets;
                }
                if lscpu_physical.is_some() {
                    physical = lscpu_physical;
                }
            }
            (logical, physical, sockets, memory_gb)
        }
        "windows" => {
            let logical = std::env::var("NUMBER_OF_PROCESSORS")
                .ok()
                .and_then(|value| value.trim().parse::<usize>().ok())
                .or_else(|| {
                    std::thread::available_parallelism()
                        .ok()
                        .map(|n| n.get())
                });
            (logical, None, None, None)
        }
        _ => {
            let logical = std::thread::available_parallelism()
                .ok()
                .map(|n| n.get());
            (logical, None, None, None)
        }
    }
}

fn probe_gpus(os: &str) -> Vec<GpuAdapter> {
    match os {
        "macos" => run_capture("system_profiler", &["SPDisplaysDataType", "-json"])
            .map(|output| parse_macos_gpus(&output))
            .unwrap_or_default(),
        "linux" => run_capture("lspci", &[])
            .map(|output| parse_linux_lspci_gpus(&output))
            .unwrap_or_default(),
        _ => Vec::new(),
    }
}

pub fn probe_hardware_topology() -> HardwareTopology {
    let os = std::env::consts::OS.to_string();
    let arch = std::env::consts::ARCH.to_string();
    let (logical_cpu_cores, physical_cpu_cores, cpu_sockets_detected, memory_gb) =
        probe_cpu_and_memory(&os);
    let gpu_adapters = probe_gpus(&os);
    let (ffmpeg_hw_encoders, ffmpeg_hw_decoders) = probe_ffmpeg_hw();
    HardwareTopology {
        os,
        arch,
        logical_cpu_cores,
        physical_cpu_cores,
        cpu_sockets_detected,
        memory_gb,
        gpu_adapters,
        ffmpeg_hw_encoders,
        ffmpeg_hw_decoders,
    }
}
