use montacut_bench::device_pool::{
    CompareMode, DeviceKind, DevicePool, DeviceSchedulerConfig, DeviceSlot, resolve_schedule,
};
use montacut_bench::hardware_probe::{
    HardwareTopology, parse_ffmpeg_decoders, parse_ffmpeg_encoders, parse_linux_lspci_gpus,
    parse_macos_gpus, parse_macos_sysctl_output, probe_hardware_topology, sanitize_gpu_name,
};
use std::collections::HashMap;

fn virtual_two_socket_two_gpu_config() -> DeviceSchedulerConfig {
    DeviceSchedulerConfig {
        cpu_worker_budget: 2,
        gpu_device_indices: vec![0, 1],
        deterministic_single_thread: false,
    }
}

#[test]
fn live_probe_reports_honest_fields_without_pii() {
    let topology = probe_hardware_topology();
    assert_eq!(topology.os, std::env::consts::OS);
    assert_eq!(topology.arch, std::env::consts::ARCH);
    assert!(topology.logical_cpu_cores.unwrap_or(0) >= 1);

    let json = serde_json::to_string(&topology).expect("serialize topology");
    for key in [
        "os",
        "arch",
        "logical_cpu_cores",
        "physical_cpu_cores",
        "cpu_sockets_detected",
        "memory_gb",
        "gpu_adapters",
        "ffmpeg_hw_encoders",
        "ffmpeg_hw_decoders",
    ] {
        assert!(json.contains(&format!("\"{key}\"")), "missing key {key}");
    }
    assert!(!json.contains(concat!("/", "Users/")), "home path leaked: {json}");
    assert!(!json.contains("\\Users\\"), "home path leaked: {json}");
    assert!(!json.contains("/home/"), "home path leaked: {json}");

    for (index, gpu) in topology.gpu_adapters.iter().enumerate() {
        assert_eq!(gpu.index, index);
        if let Some(name) = &gpu.name_sanitized {
            assert!(!name.chars().any(char::is_control));
            assert!(!name.is_empty());
            assert!(name.chars().count() <= 80);
        }
        assert!(!gpu.backend.is_empty());
    }

    let mut encoders = topology.ffmpeg_hw_encoders.clone();
    let original_len = encoders.len();
    encoders.sort();
    encoders.dedup();
    assert_eq!(encoders.len(), original_len, "encoders must be deduped");
    assert_eq!(encoders, topology.ffmpeg_hw_encoders);

    let mut decoders = topology.ffmpeg_hw_decoders.clone();
    let original_len = decoders.len();
    decoders.sort();
    decoders.dedup();
    assert_eq!(decoders.len(), original_len, "decoders must be deduped");
    assert_eq!(decoders, topology.ffmpeg_hw_decoders);

    // Round-trip JSON deserialization stays schema-compatible.
    let parsed: HardwareTopology =
        serde_json::from_str(&json).expect("deserialize topology");
    assert_eq!(parsed.os, topology.os);
    assert_eq!(parsed.arch, topology.arch);
}

#[test]
fn macos_sysctl_parser_maps_all_fields_and_nulls_failures() {
    let (logical, physical, sockets, memory_gb) =
        parse_macos_sysctl_output("16\n16\n1\n68719476736\n");
    assert_eq!(logical, Some(16));
    assert_eq!(physical, Some(16));
    assert_eq!(sockets, Some(1));
    assert_eq!(memory_gb, Some(64.0));

    let (logical, physical, sockets, memory_gb) = parse_macos_sysctl_output("");
    assert_eq!(logical, None);
    assert_eq!(physical, None);
    assert_eq!(sockets, None);
    assert_eq!(memory_gb, None);
}

#[test]
fn macos_gpu_parser_sanitizes_names_and_ignores_display_serials() {
    let sample = r#"{
      "SPDisplaysDataType": [
        {
          "_name": "Apple\tM4\nMax",
          "spdisplays_mtlgpufamilysupport": "spdisplays_metal4",
          "spdisplays_vendor": "sppci_vendor_Apple",
          "sppci_model": "Apple M4 Max",
          "spdisplays_ndrvs": [
            { "_name": "Display", "_spdisplays_display-serial-number": "SERIAL-123456" }
          ]
        },
        {
          "_name": "Secondary GPU",
          "spdisplays_vendor": "sppci_vendor_AMD"
        }
      ]
    }"#;
    let adapters = parse_macos_gpus(sample);
    assert_eq!(adapters.len(), 2);
    assert_eq!(adapters[0].index, 0);
    assert_eq!(adapters[0].vendor.as_deref(), Some("Apple"));
    assert_eq!(adapters[0].name_sanitized.as_deref(), Some("Apple M4 Max"));
    assert_eq!(adapters[0].backend, "metal");
    assert_eq!(adapters[1].index, 1);
    assert_eq!(adapters[1].vendor.as_deref(), Some("AMD"));
    assert_eq!(adapters[1].name_sanitized.as_deref(), Some("Secondary GPU"));
    assert_eq!(adapters[1].backend, "unknown");

    let json = serde_json::to_string(&adapters).unwrap();
    assert!(!json.contains("SERIAL-123456"));
    assert!(!json.contains("Display"));

    assert!(parse_macos_gpus("not json").is_empty());
    assert!(parse_macos_gpus("{}").is_empty());
}

#[test]
fn linux_lspci_parser_keeps_only_gpu_entries() {
    let sample = "\
0000:00:00.0 Host bridge: Intel Corporation Device 1234
0000:01:00.0 VGA compatible controller: NVIDIA Corporation GA104 [GeForce RTX 3070]
0000:02:00.0 3D controller: Advanced Micro Devices, Inc. [AMD/ATI] Navi 21
0000:03:00.0 Ethernet controller: Intel Corporation Ethernet Connection
";
    let adapters = parse_linux_lspci_gpus(sample);
    assert_eq!(adapters.len(), 2);
    assert_eq!(adapters[0].vendor.as_deref(), Some("NVIDIA"));
    assert!(adapters[0]
        .name_sanitized
        .as_deref()
        .unwrap()
        .contains("GeForce RTX 3070"));
    assert_eq!(adapters[0].backend, "pci_unverified");
    assert_eq!(adapters[1].vendor.as_deref(), Some("AMD"));
    assert!(parse_linux_lspci_gpus("").is_empty());
}

#[test]
fn ffmpeg_parsers_extract_hw_codecs_only() {
    let encoders = "\
Encoders:
 V..... = Video
 ------
 V....D libx264              libx264 H.264 encoder
 V....D h264_videotoolbox    VideoToolbox H.264 Encoder
 V....D h264_nvenc           NVIDIA NVENC H.264 encoder
 V....D hevc_qsv             HEVC (Intel Quick Sync Video)
 V....D h264_amf             AMD AMF H.264 Encoder
 V....D h264_vaapi           H.264/AVC (VAAPI)
 V....D h264_mf              MediaFoundation H.264 encoder
 A....D aac                  AAC encoder
";
    assert_eq!(
        parse_ffmpeg_encoders(encoders),
        vec![
            "h264_amf",
            "h264_mf",
            "h264_nvenc",
            "h264_vaapi",
            "h264_videotoolbox",
            "hevc_qsv",
        ]
    );

    let decoders = "\
Decoders:
 V..... = Video
 ------
 V....D h264                 H.264 decoder
 V....D h264_cuvid           Nvidia CUVID H264 decoder
 V....D hevc_qsv             HEVC (Intel Quick Sync Video)
 V....D h264_videotoolbox    VideoToolbox H.264 Decoder
 V....D mjpeg                MJPEG decoder
";
    assert_eq!(
        parse_ffmpeg_decoders(decoders),
        vec!["h264_cuvid", "h264_videotoolbox", "hevc_qsv"]
    );
    assert!(parse_ffmpeg_encoders("").is_empty());
    assert!(parse_ffmpeg_decoders("no table").is_empty());
}

#[test]
fn gpu_name_sanitizer_strips_controls_collapses_space_and_truncates() {
    assert_eq!(
        sanitize_gpu_name("  Apple\tM4\nMax  ").as_deref(),
        Some("Apple M4 Max")
    );
    assert_eq!(sanitize_gpu_name(" \n\t "), None);
    let long = "A".repeat(120);
    assert_eq!(sanitize_gpu_name(&long).unwrap().chars().count(), 80);
}

#[test]
fn sw_bit_exact_forces_single_thread_and_gpu_none() {
    let config = DeviceSchedulerConfig {
        cpu_worker_budget: 8,
        gpu_device_indices: vec![0, 1],
        deterministic_single_thread: false,
    };
    let schedule = resolve_schedule(&config, CompareMode::SwBitExact);
    assert_eq!(schedule.threads, 1);
    assert_eq!(schedule.gpu_device_indices, Vec::<usize>::new());
    assert!(!schedule.gpu_enabled);
    assert!(schedule.deterministic_single_thread);

    let mut pool = DevicePool::new(&config, CompareMode::SwBitExact);
    assert_eq!(pool.cpu_slots().len(), 1);
    assert!(pool.gpu_slots().is_empty());
    assert_eq!(
        pool.dispatch_batch(DeviceKind::Gpu, 4),
        vec![None, None, None, None]
    );
    assert_eq!(
        pool.dispatch_batch(DeviceKind::Cpu, 3),
        vec![
            Some(DeviceSlot {
                kind: DeviceKind::Cpu,
                index: 0
            });
            3
        ]
    );
}

#[test]
fn standard_mode_keeps_budget_and_dedups_gpu_indices() {
    let config = DeviceSchedulerConfig {
        cpu_worker_budget: 4,
        gpu_device_indices: vec![2, 0, 2, 1],
        deterministic_single_thread: false,
    };
    let schedule = resolve_schedule(&config, CompareMode::Standard);
    assert_eq!(schedule.threads, 4);
    assert_eq!(schedule.gpu_device_indices, vec![0, 1, 2]);
    assert!(schedule.gpu_enabled);
    assert!(!schedule.deterministic_single_thread);

    let zero_budget = DeviceSchedulerConfig {
        cpu_worker_budget: 0,
        gpu_device_indices: vec![],
        deterministic_single_thread: false,
    };
    let schedule = resolve_schedule(&zero_budget, CompareMode::Standard);
    assert_eq!(schedule.threads, 1);
    assert!(!schedule.gpu_enabled);
}

#[test]
fn virtual_two_socket_two_gpu_topology_round_robins_without_skew() {
    let config = virtual_two_socket_two_gpu_config();
    let mut pool = DevicePool::new(&config, CompareMode::Standard);
    assert_eq!(pool.cpu_slots().len(), 2);
    assert_eq!(pool.gpu_slots().len(), 2);

    let cpu_assignments: Vec<DeviceSlot> = pool
        .dispatch_batch(DeviceKind::Cpu, 7)
        .into_iter()
        .map(|slot| slot.expect("cpu slot"))
        .collect();
    assert_eq!(
        cpu_assignments,
        vec![
            DeviceSlot { kind: DeviceKind::Cpu, index: 0 },
            DeviceSlot { kind: DeviceKind::Cpu, index: 1 },
            DeviceSlot { kind: DeviceKind::Cpu, index: 0 },
            DeviceSlot { kind: DeviceKind::Cpu, index: 1 },
            DeviceSlot { kind: DeviceKind::Cpu, index: 0 },
            DeviceSlot { kind: DeviceKind::Cpu, index: 1 },
            DeviceSlot { kind: DeviceKind::Cpu, index: 0 },
        ]
    );
    let mut cpu_counts: HashMap<usize, usize> = HashMap::new();
    for slot in &cpu_assignments {
        *cpu_counts.entry(slot.index).or_insert(0) += 1;
    }
    let min_cpu = *cpu_counts.values().min().unwrap();
    let max_cpu = *cpu_counts.values().max().unwrap();
    assert!(max_cpu - min_cpu <= 1, "cpu skew too large: {cpu_counts:?}");
    assert_eq!(max_cpu, 4);
    assert_eq!(min_cpu, 3);

    let gpu_assignments: Vec<DeviceSlot> = pool
        .dispatch_batch(DeviceKind::Gpu, 6)
        .into_iter()
        .map(|slot| slot.expect("gpu slot"))
        .collect();
    assert_eq!(
        gpu_assignments,
        vec![
            DeviceSlot { kind: DeviceKind::Gpu, index: 0 },
            DeviceSlot { kind: DeviceKind::Gpu, index: 1 },
            DeviceSlot { kind: DeviceKind::Gpu, index: 0 },
            DeviceSlot { kind: DeviceKind::Gpu, index: 1 },
            DeviceSlot { kind: DeviceKind::Gpu, index: 0 },
            DeviceSlot { kind: DeviceKind::Gpu, index: 1 },
        ]
    );
    let mut gpu_counts: HashMap<usize, usize> = HashMap::new();
    for slot in &gpu_assignments {
        *gpu_counts.entry(slot.index).or_insert(0) += 1;
    }
    let min_gpu = *gpu_counts.values().min().unwrap();
    let max_gpu = *gpu_counts.values().max().unwrap();
    assert!(max_gpu - min_gpu <= 1, "gpu skew too large: {gpu_counts:?}");
    assert_eq!(min_gpu, 3);
    assert_eq!(max_gpu, 3);
}

#[test]
fn error_isolation_removes_failed_gpu_and_retries_on_healthy_device() {
    let config = virtual_two_socket_two_gpu_config();
    let mut pool = DevicePool::new(&config, CompareMode::Standard);
    let tasks = vec![10usize, 20, 30, 40];

    let outcome = pool.execute_isolated(DeviceKind::Gpu, &tasks, |slot, task| {
        if slot.kind == DeviceKind::Gpu && slot.index == 0 {
            Err("gpu0 failed")
        } else {
            Ok(*task + slot.index)
        }
    });

    assert!(outcome.failed.is_empty(), "all tasks should recover");
    assert_eq!(outcome.completed.len(), 4);
    assert_eq!(
        outcome.isolated_devices,
        vec![DeviceSlot { kind: DeviceKind::Gpu, index: 0 }]
    );
    assert!(pool.is_isolated(DeviceSlot { kind: DeviceKind::Gpu, index: 0 }));
    assert_eq!(
        pool.healthy_devices(DeviceKind::Gpu),
        vec![DeviceSlot { kind: DeviceKind::Gpu, index: 1 }]
    );

    let values: Vec<(usize, usize)> = outcome
        .completed
        .iter()
        .map(|(task_index, slot, value)| {
            assert_eq!(slot.index, 1, "failed gpu must not receive later work");
            (*task_index, *value)
        })
        .collect();
    assert_eq!(values, vec![(0, 11), (1, 21), (2, 31), (3, 41)]);

    for _ in 0..4 {
        let next = pool.next_device(DeviceKind::Gpu).expect("healthy gpu");
        assert_eq!(next.index, 1);
    }

    pool.restore(DeviceSlot { kind: DeviceKind::Gpu, index: 0 });
    assert_eq!(pool.healthy_devices(DeviceKind::Gpu).len(), 2);
}

#[test]
fn error_isolation_reports_failures_when_all_devices_are_exhausted() {
    let config = DeviceSchedulerConfig {
        cpu_worker_budget: 1,
        gpu_device_indices: vec![0],
        deterministic_single_thread: false,
    };
    let mut pool = DevicePool::new(&config, CompareMode::Standard);
    let tasks = vec![1usize, 2];

    let outcome = pool.execute_isolated(DeviceKind::Gpu, &tasks, |_slot, _task| {
        Err::<usize, &str>("boom")
    });

    assert!(outcome.completed.is_empty());
    assert_eq!(outcome.failed.len(), 2);
    assert_eq!(outcome.failed[0].task_index, 0);
    assert_eq!(
        outcome.failed[0].device,
        Some(DeviceSlot { kind: DeviceKind::Gpu, index: 0 })
    );
    assert_eq!(outcome.failed[0].error, Some("boom"));
    assert_eq!(outcome.failed[1].task_index, 1);
    assert_eq!(outcome.failed[1].device, None);
    assert_eq!(outcome.failed[1].error, None);
    assert_eq!(
        outcome.isolated_devices,
        vec![DeviceSlot { kind: DeviceKind::Gpu, index: 0 }]
    );
}
