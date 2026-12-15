//! Two generation runs of both specimens against the independent expected tables.
//! The generator never reads `fixtures/synthetic/expected/`; this file does.

mod common;

use common::*;
use montacut_ir::canon::{canonical_normalized, state_hash, to_value};
use montacut_ir::framemap::frame_map_hash;
use montacut_ir::model::Project;
use montacut_ir::synthetic::{
    GeneratedFile, SpecimenSpec, build_mv, build_mv_history, build_shorts, generate_to_dir,
    source_hash,
};
use montacut_ir::validate::validate_project;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::OnceLock;

struct Runs {
    mv: [(PathBuf, Vec<GeneratedFile>); 2],
    shorts: [(PathBuf, Vec<GeneratedFile>); 2],
}

/// Generate both specimens into two separate external run directories (once per process).
fn runs() -> &'static Runs {
    static R: OnceLock<Runs> = OnceLock::new();
    R.get_or_init(|| {
        let run = |spec: &SpecimenSpec, tag: &str, which: &str| {
            let dir = run_dir(&format!("{tag}/{which}"));
            let files = generate_to_dir(spec, &dir).expect("generation");
            (dir, files)
        };
        let (mv, shorts) = (mv_spec(), shorts_spec());
        Runs {
            mv: [run(&mv, "gen-a", "mv"), run(&mv, "gen-b", "mv")],
            shorts: [
                run(&shorts, "gen-a", "shorts"),
                run(&shorts, "gen-b", "shorts"),
            ],
        }
    })
}

fn aggregate(files: &[GeneratedFile]) -> String {
    let mut text = String::new();
    for f in files {
        text.push_str(&format!("{} {} {}\n", f.file, f.bytes, f.sha256));
    }
    format!("sha256:{}", montacut_ir::canon::sha256_hex(text.as_bytes()))
}

#[test]
fn two_generation_runs_are_identical() {
    let r = runs();
    for (name, pair) in [("mv", &r.mv), ("shorts", &r.shorts)] {
        assert_ne!(pair[0].0, pair[1].0, "runs use separate directories");
        assert!(!pair[0].1.is_empty());
        assert_eq!(
            pair[0].1, pair[1].1,
            "{name}: file lists, sizes and hashes differ between runs"
        );
        // Bytes on disk, not just reported hashes.
        for f in &pair[0].1 {
            let a = std::fs::read(pair[0].0.join(&f.file)).unwrap();
            let b = std::fs::read(pair[1].0.join(&f.file)).unwrap();
            assert_eq!(a, b, "{name}: {} differs on disk", f.file);
        }
        let (ha, hb) = (aggregate(&pair[0].1), aggregate(&pair[1].1));
        println!(
            "GENERATION_HASH specimen={name} files={} run_a={ha} run_b={hb}",
            pair[0].1.len()
        );
        assert_eq!(ha, hb);
    }
}

#[test]
fn generated_files_match_asset_hashes_of_the_ir() {
    let r = runs();
    for (spec, pair, p) in [
        (mv_spec(), &r.mv, build_mv(&mv_spec(), 0)),
        (shorts_spec(), &r.shorts, build_shorts(&shorts_spec())),
    ] {
        for (_, files) in pair {
            assert_eq!(files.len(), spec.sources.len());
            for a in &p.assets {
                let f = files
                    .iter()
                    .find(|f| f.asset_id == a.asset_id)
                    .expect("generated asset");
                assert_eq!(f.sha256, a.content_sha256, "{}", a.asset_id);
                assert!(a.rel_path.ends_with(&f.file));
            }
        }
    }
}

#[test]
fn normal_specimens_validate_clean() {
    let (mv, shorts) = (mv_spec(), shorts_spec());
    let mut n = 0;
    for rev in 0..=2 {
        let v = validate_project(&build_mv(&mv, rev));
        assert!(v.is_empty(), "mv rev {rev}: {v:?}");
        n += 1;
    }
    let v = validate_project(&build_shorts(&shorts));
    assert!(v.is_empty(), "shorts: {v:?}");
    println!("NORMAL_SPECIMENS_VALIDATED count={}", n + 1);
}

fn must_match(name: &str, p: &Project, table: &str, dir: &std::path::Path) -> usize {
    let exp = expected(table);
    let (n, bad) = compare(p, &exp, dir);
    assert!(n > 20, "{name}: only {n} comparisons ran");
    assert!(bad.is_empty(), "{name}: mismatches {bad:?}");
    println!("EXPECTED_TABLE specimen={name} comparisons={n} mismatches=0");
    n
}

#[test]
fn mv_v0_matches_the_independent_table_on_both_runs() {
    for (dir, _) in &runs().mv {
        must_match("mv_v0", &build_mv(&mv_spec(), 0), "mv_v0.json", dir);
    }
}

#[test]
fn shorts_matches_the_independent_table_on_both_runs() {
    for (dir, _) in &runs().shorts {
        must_match("shorts", &build_shorts(&shorts_spec()), "shorts.json", dir);
    }
}

fn locks_json(p: &Project) -> Vec<Value> {
    to_value(p).unwrap()["lock_table"]
        .as_array()
        .unwrap()
        .clone()
}

#[test]
fn mv_v1_and_v2_static_states_match_their_tables() {
    let spec = mv_spec();
    let dir = &runs().mv[0].0;
    let (v0, v1, v2) = (build_mv(&spec, 0), build_mv(&spec, 1), build_mv(&spec, 2));
    let (e1, e2) = (expected("mv_v1.json"), expected("mv_v2.json"));

    // Shared keys (total_frames, boundaries, spot, gaps, ...) through the comparator.
    let (n1, bad1) = compare(&v1, &e1, dir);
    let (n2, bad2) = compare(&v2, &e2, dir);
    assert!(bad1.is_empty(), "v1: {bad1:?}");
    assert!(bad2.is_empty(), "v2: {bad2:?}");
    assert!(n1 >= 4 && n2 >= 7, "comparisons v1={n1} v2={n2}");

    let j1 = to_value(&v1).unwrap();
    let j2 = to_value(&v2).unwrap();
    let mut extra = 0;
    // V1: changed range content.
    let c1 = sorted_clips(&j1, "trk_v1");
    let (lo, hi) = (
        e1["changed_range"][0].as_i64().unwrap(),
        e1["changed_range"][1].as_i64().unwrap(),
    );
    let inside: Vec<_> = c1
        .iter()
        .filter(|c| range(&c["tl_range"]).0 >= lo && range(&c["tl_range"]).1 <= hi)
        .collect();
    let want = e1["segments_in_range"].as_array().unwrap();
    assert_eq!(inside.len(), want.len());
    for (c, w) in inside.iter().zip(want) {
        assert_eq!(c["asset_id"], w["asset"]);
        assert_eq!(
            range(&c["tl_range"]),
            (w["tl"][0].as_i64().unwrap(), w["tl"][1].as_i64().unwrap())
        );
        assert_eq!(
            range(&c["src_range"]),
            (w["src"][0].as_i64().unwrap(), w["src"][1].as_i64().unwrap())
        );
        extra += 3;
    }
    // Pointer: V0 has none, V1 points at the accepted branch (the undo/redo walk is U03 input).
    assert_eq!(j1["active_branch_id"], e1["pointer_sequence"][1]);
    assert_eq!(j1["active_branch_id"], e1["pointer_sequence"][3]);
    assert_eq!(
        to_value(&v0).unwrap()["active_branch_id"],
        e1["pointer_sequence"][0]
    );
    assert_eq!(
        to_value(&v0).unwrap()["active_branch_id"],
        e1["pointer_sequence"][2]
    );
    // Undo target: V0 has no boundary at 360 and D[100,220) over [300,420).
    let b360 = e1["undo_removes_boundary"].as_i64().unwrap();
    let j0 = to_value(&v0).unwrap();
    for c in sorted_clips(&j0, "trk_v1") {
        let (s, e) = range(&c["tl_range"]);
        assert!(s != b360 && e != b360);
    }
    let u = &e1["undo_restores"];
    assert!(
        sorted_clips(&j0, "trk_v1")
            .iter()
            .any(|c| c["asset_id"] == u["asset"]
                && range(&c["tl_range"])
                    == (u["tl"][0].as_i64().unwrap(), u["tl"][1].as_i64().unwrap())
                && range(&c["src_range"])
                    == (u["src"][0].as_i64().unwrap(), u["src"][1].as_i64().unwrap()))
    );
    // New locks of V1 and V2 (by id, code, strength, range) and the unlocked D tail.
    for (jp, table) in [(&v1, &e1), (&v2, &e2)] {
        for nl in table["new_locks"].as_array().unwrap() {
            let ls = locks_json(jp);
            let l = ls
                .iter()
                .find(|l| l["lock_id"] == nl["id"])
                .expect("new lock");
            assert_eq!(l["lock_code"], nl["code"]);
            assert_eq!(l["strength"], nl["strength"]);
            assert_eq!(
                range(&l["scope"]["tl_range"]),
                (nl["tl"][0].as_i64().unwrap(), nl["tl"][1].as_i64().unwrap())
            );
            extra += 3;
        }
    }
    assert_eq!(e1["d_tail_unlocked"], true);
    for l in locks_json(&v1) {
        let on_video = l["scope"]["track_ids"]
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t == "trk_v1");
        let (s, e) = range(&l["scope"]["tl_range"]);
        assert!(
            !(on_video && s < 420 && e > 360),
            "lock {} touches the D tail [360,420)",
            l["lock_id"]
        );
    }
    // V2: boundary 870 is gone and [0,840) is unchanged on every track.
    let removed = e2["removed_boundary"].as_i64().unwrap();
    for c in sorted_clips(&j2, "trk_v1") {
        let (s, e) = range(&c["tl_range"]);
        assert!(s != removed && e != removed);
    }
    let cut = e2["unchanged_range_vs_v1"][1].as_i64().unwrap();
    let inside_cut = |j: &Value| {
        let mut v: Vec<Value> = j["timeline"]["clips"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|c| range(&c["tl_range"]).1 <= cut)
            .cloned()
            .collect();
        v.sort_by_key(|c| c["clip_id"].as_str().unwrap().to_string());
        v
    };
    assert_eq!(
        inside_cut(&j1),
        inside_cut(&j2),
        "clips inside [0,840) changed between V1 and V2"
    );
    let (m1, m2) = (render_mix(&v1, dir), render_mix(&v2, dir));
    assert_eq!(&m1[..(cut * 1600) as usize], &m2[..(cut * 1600) as usize]);
    for f in 0..cut {
        let a = montacut_ir::framemap::video_source_frame(&v1, "trk_v1", f).unwrap();
        let b = montacut_ir::framemap::video_source_frame(&v2, "trk_v1", f).unwrap();
        assert_eq!(a, b, "video frame {f} differs");
    }
    println!("EXPECTED_TABLE specimen=mv_v1 comparisons={n1} mismatches=0");
    println!("EXPECTED_TABLE specimen=mv_v2 comparisons={n2} mismatches=0");
    println!("EXPECTED_TABLE specimen=mv_v1_v2_extra comparisons={extra} mismatches=0");
    // History and the fixed intermediate states agree.
    let h = build_mv_history(&spec);
    assert_eq!(h.candidate_branch.branch_id, "br_r1_A");
}

#[test]
fn mv_mix_equals_master_pcm() {
    let spec = mv_spec();
    for (dir, _) in &runs().mv {
        let master = pcm_of(dir, "ast_master_audio");
        assert_eq!(master.len(), 1_440_000);
        for rev in 0..=2 {
            let mix = render_mix(&build_mv(&spec, rev), dir);
            assert_eq!(mix.len(), master.len());
            let max_diff = mix
                .iter()
                .zip(&master)
                .map(|(a, b)| (*a as i32 - *b as i32).abs())
                .max()
                .unwrap();
            println!(
                "PCM_CHECK specimen=mv_v{rev} samples={} max_abs_diff={max_diff}",
                mix.len()
            );
            assert_eq!(max_diff, 0);
        }
    }
}

#[test]
fn shorts_mix_equals_the_independent_sum() {
    let exp = expected("shorts.json");
    for (dir, _) in &runs().shorts {
        let mix = render_mix(&build_shorts(&shorts_spec()), dir);
        let total = exp["total_samples"].as_i64().unwrap() as usize;
        assert_eq!(mix.len(), total);
        let mut want = vec![0i32; total];
        for c in exp["audio_clips"].as_array().unwrap() {
            let pcm = pcm_of(dir, c["asset"].as_str().unwrap());
            let t0 = c["tl"][0].as_i64().unwrap() * 1600;
            let (s0, s1) = (
                c["src_samples"][0].as_i64().unwrap(),
                c["src_samples"][1].as_i64().unwrap(),
            );
            for i in 0..(s1 - s0) {
                want[(t0 + i) as usize] += pcm[(s0 + i) as usize] as i32;
            }
        }
        let max_diff = mix
            .iter()
            .zip(&want)
            .map(|(a, b)| (*a as i32 - (*b).clamp(-32768, 32767)).abs())
            .max()
            .unwrap();
        println!("PCM_CHECK specimen=shorts samples={total} max_abs_diff={max_diff}");
        assert_eq!(max_diff, 0);
        // The guide must not be audible: adding it would change the mix.
        let guide = pcm_of(dir, "ast_vocal_guide");
        assert!(guide.iter().any(|s| *s != 0));
    }
}

#[test]
fn canonical_state_and_frame_map_are_stable_across_runs() {
    for rev in 0..=2 {
        let a = build_mv(&mv_spec(), rev);
        let b = build_mv(&mv_spec(), rev);
        let (ta, tb) = (
            canonical_normalized(&to_value(&a).unwrap()).unwrap(),
            canonical_normalized(&to_value(&b).unwrap()).unwrap(),
        );
        assert_eq!(ta, tb);
        assert_eq!(state_hash(&a).unwrap(), state_hash(&b).unwrap());
        assert_eq!(frame_map_hash(&a).unwrap(), frame_map_hash(&b).unwrap());
        println!(
            "STATE mv_v{rev} state_hash={} frame_map_hash={}",
            state_hash(&a).unwrap(),
            frame_map_hash(&a).unwrap()
        );
    }
    let (a, b) = (build_shorts(&shorts_spec()), build_shorts(&shorts_spec()));
    assert_eq!(state_hash(&a).unwrap(), state_hash(&b).unwrap());
    assert_eq!(frame_map_hash(&a).unwrap(), frame_map_hash(&b).unwrap());
    println!(
        "STATE shorts state_hash={} frame_map_hash={}",
        state_hash(&a).unwrap(),
        frame_map_hash(&a).unwrap()
    );
    // Different specimens and revisions give different hashes.
    let h: std::collections::BTreeSet<_> = (0..=2)
        .map(|r| state_hash(&build_mv(&mv_spec(), r)).unwrap())
        .chain([state_hash(&a).unwrap()])
        .collect();
    assert_eq!(h.len(), 4);
}

#[test]
fn expected_table_mutations_are_detected() {
    let dir = &runs().mv[0].0;
    let p = build_mv(&mv_spec(), 0);
    let base = expected("mv_v0.json");
    let (_, bad) = compare(&p, &base, dir);
    assert!(bad.is_empty(), "unmodified copy must match: {bad:?}");

    type Mutate = Box<dyn Fn(&mut Value)>;
    let cases: Vec<(&str, Mutate)> = vec![
        (
            "source length",
            Box::new(|e| e["source_frames"]["ast_expr_F"] = 101.into()),
        ),
        (
            "role",
            Box::new(|e| e["segments"][1]["role"] = "dance".into()),
        ),
        (
            "allowed audio",
            Box::new(|e| {
                e["exported_audio_assets"] =
                    serde_json::json!(["ast_master_audio", "ast_vocal_guide"])
            }),
        ),
        (
            "active asset",
            Box::new(|e| e["segments"][2]["asset"] = "ast_dance_A".into()),
        ),
        (
            "lock strength",
            Box::new(|e| e["locks"][2]["strength"] = "AI_GUARD".into()),
        ),
        (
            "lock range",
            Box::new(|e| e["locks"][0]["tl"][1] = 899.into()),
        ),
        ("boundary", Box::new(|e| e["boundaries"][2] = 301.into())),
        (
            "spot frame",
            Box::new(|e| e["spot"][0]["src_frame"] = 98.into()),
        ),
        (
            "pool status",
            Box::new(|e| e["pool_status"]["ast_bad_take"] = "active_valid".into()),
        ),
        (
            "master length",
            Box::new(|e| e["master_samples"] = 1_440_001.into()),
        ),
    ];
    let mut detected = 0;
    for (name, m) in &cases {
        let mut e = base.clone();
        m(&mut e);
        let (_, bad) = compare(&p, &e, dir);
        assert!(!bad.is_empty(), "mutation '{name}' was not detected");
        detected += 1;
    }
    println!("MUTATIONS_DETECTED {detected}/{}", cases.len());
    assert_eq!(detected, cases.len());

    // Shorts: allowed audio role and guide separation.
    let sp = build_shorts(&shorts_spec());
    let sdir = &runs().shorts[0].0;
    let sbase = expected("shorts.json");
    assert!(compare(&sp, &sbase, sdir).1.is_empty());
    for (name, m) in [
        (
            "allowed roles",
            Box::new(|e: &mut Value| {
                e["allowed_audio_roles"] =
                    serde_json::json!(["bgm", "dialogue", "sfx", "vocal_guide"])
            }) as Mutate,
        ),
        (
            "pause",
            Box::new(|e: &mut Value| e["pause"][0] = 149.into()),
        ),
        (
            "reversal",
            Box::new(|e: &mut Value| e["reversal_first_frame"] = 181.into()),
        ),
    ] {
        let mut e = sbase.clone();
        m(&mut e);
        assert!(
            !compare(&sp, &e, sdir).1.is_empty(),
            "shorts mutation '{name}' was not detected"
        );
    }
}

#[test]
fn tampered_generated_file_is_detected() {
    let spec = mv_spec();
    let src = &runs().mv[0].0;
    let dir = run_dir("tamper/mv");
    generate_to_dir(&spec, &dir).unwrap();
    let path = dir.join("ast_master_audio.wav");
    let mut bytes = std::fs::read(&path).unwrap();
    bytes[1000] ^= 0x01;
    std::fs::write(&path, &bytes).unwrap();
    let want = source_hash(&spec, spec.source("ast_master_audio"));
    let got = format!("sha256:{}", montacut_ir::canon::sha256_hex(&bytes));
    assert_ne!(want, got, "one flipped bit must change the hash");
    // The PCM comparison also notices.
    let master = pcm_of(src, "ast_master_audio");
    assert_ne!(pcm_of(&dir, "ast_master_audio"), master);
    // Truncated source length is detected by the table comparison.
    let short = std::fs::read(src.join("ast_expr_F.frames")).unwrap();
    std::fs::write(dir.join("ast_expr_F.frames"), &short[..short.len() - 8]).unwrap();
    let mut b = short[..short.len() - 8].to_vec();
    b[17..21].copy_from_slice(&99u32.to_le_bytes());
    std::fs::write(dir.join("ast_expr_F.frames"), &b).unwrap();
    let (_, bad) = compare(&build_mv(&spec, 0), &expected("mv_v0.json"), &dir);
    assert!(
        bad.iter()
            .any(|m| m.contains("source length of ast_expr_F in the file")),
        "{bad:?}"
    );
}
