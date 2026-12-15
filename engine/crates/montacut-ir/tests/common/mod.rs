//! Shared helpers for the integration tests: spec/expected loading and the
//! comparator between independent expected tables and a built project.
#![allow(dead_code)]

use montacut_ir::canon::to_value;
use montacut_ir::framemap::video_source_frame;
use montacut_ir::model::Project;
use montacut_ir::synthetic::{SpecimenSpec, wav_pcm};
use serde_json::Value;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

pub fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../fixtures/synthetic")
}

pub fn load_spec(name: &str) -> SpecimenSpec {
    let text = std::fs::read_to_string(fixtures().join("spec").join(name)).expect("spec file");
    SpecimenSpec::parse(&text).expect("valid spec")
}

pub fn mv_spec() -> SpecimenSpec {
    load_spec("mv.spec.json")
}

pub fn shorts_spec() -> SpecimenSpec {
    load_spec("shorts.spec.json")
}

pub fn expected(name: &str) -> Value {
    let text = std::fs::read_to_string(fixtures().join("expected").join(name)).expect("expected");
    serde_json::from_str(&text).expect("expected json")
}

/// Base directory for generated media (external volume only).
pub fn run_dir(tag: &str) -> PathBuf {
    montacut_ir::synthetic::runtime_cache_dir()
        .join("u02")
        .join(tag)
}

pub fn num(v: &Value) -> i64 {
    v["num"]
        .as_i64()
        .unwrap_or_else(|| panic!("not a small i64 time: {v}"))
}

pub fn range(v: &Value) -> (i64, i64) {
    (num(&v["start"]), num(&v["end"]))
}

fn pair(v: &Value) -> (i64, i64) {
    (v[0].as_i64().unwrap(), v[1].as_i64().unwrap())
}

pub fn sorted_clips<'a>(p: &'a Value, track: &str) -> Vec<&'a Value> {
    let mut c: Vec<&Value> = p["timeline"]["clips"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["track_id"] == track)
        .collect();
    c.sort_by_key(|c| range(&c["tl_range"]).0);
    c
}

fn asset<'a>(p: &'a Value, id: &str) -> Option<&'a Value> {
    p["assets"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["asset_id"] == id)
}

fn strs(v: &Value) -> BTreeSet<String> {
    v.as_array()
        .map(|a| a.iter().map(|x| x.as_str().unwrap().to_string()).collect())
        .unwrap_or_default()
}

/// Frame count recorded in the header of a generated `.frames` file.
pub fn frames_in_file(dir: &Path, asset_id: &str) -> i64 {
    let b = std::fs::read(dir.join(format!("{asset_id}.frames"))).expect("generated frames file");
    assert_eq!(&b[..9], b"MCFRAMES1");
    u32::from_le_bytes([b[17], b[18], b[19], b[20]]) as i64
}

pub fn pcm_of(dir: &Path, asset_id: &str) -> Vec<i16> {
    wav_pcm(&std::fs::read(dir.join(format!("{asset_id}.wav"))).expect("generated wav"))
}

/// Compare a project with an independent expected table. Returns every mismatch.
/// Keys that the table does not contain are not checked.
pub fn compare(p: &Project, exp: &Value, gen_dir: &Path) -> (usize, Vec<String>) {
    let v = to_value(p).unwrap();
    let mut bad: Vec<String> = Vec::new();
    let mut checked: usize = 0;
    let mut check = |ok: bool, what: String| {
        checked += 1;
        if !ok {
            bad.push(what);
        }
    };
    let seq = &v["timeline"]["sequence"];
    let tracks = v["timeline"]["tracks"].as_array().unwrap();
    let clips = v["timeline"]["clips"].as_array().unwrap();
    let track_kind = |id: &str| -> String {
        tracks
            .iter()
            .find(|t| t["track_id"] == id)
            .map(|t| t["kind"].as_str().unwrap().to_string())
            .unwrap_or_default()
    };

    if let Some(w) = exp.get("width") {
        check(
            seq["width"] == *w && seq["height"] == exp["height"],
            "frame size".into(),
        );
    }
    if let Some(n) = exp.get("total_frames") {
        check(
            num(&seq["target_duration"]) == n.as_i64().unwrap(),
            "total_frames".into(),
        );
    }
    let vt = exp["video_track"].as_str().unwrap_or("trk_v1");
    let vclips = sorted_clips(&v, vt);

    if let Some(b) = exp.get("boundaries") {
        let want: Vec<i64> = b
            .as_array()
            .unwrap()
            .iter()
            .map(|x| x.as_i64().unwrap())
            .collect();
        let mut got: BTreeSet<i64> = BTreeSet::new();
        for c in &vclips {
            let (s, e) = range(&c["tl_range"]);
            got.insert(s);
            got.insert(e);
        }
        check(
            got.into_iter().collect::<Vec<_>>() == want,
            "boundaries".into(),
        );
    }
    if let Some(segs) = exp.get("segments") {
        for s in segs.as_array().unwrap() {
            let (t0, t1) = pair(&s["tl"]);
            let name = s["name"].as_str().unwrap();
            let hit = vclips.iter().find(|c| range(&c["tl_range"]) == (t0, t1));
            match hit {
                None => check(false, format!("segment {name}: no clip at tl [{t0},{t1})")),
                Some(c) => {
                    check(
                        c["asset_id"] == s["asset"],
                        format!("segment {name}: active asset"),
                    );
                    check(
                        range(&c["src_range"]) == pair(&s["src"]),
                        format!("segment {name}: src range"),
                    );
                    let role =
                        asset(&v, c["asset_id"].as_str().unwrap()).map(|a| a["role"].clone());
                    check(
                        role.as_ref() == Some(&s["role"]),
                        format!("segment {name}: role"),
                    );
                }
            }
        }
    }
    if let Some(sf) = exp.get("source_frames") {
        for (id, n) in sf.as_object().unwrap() {
            let want = n.as_i64().unwrap();
            let got = asset(&v, id).map(|a| num(&a["duration"]));
            check(
                got == Some(want),
                format!("source length of {id} in the IR"),
            );
            check(
                frames_in_file(gen_dir, id) == want,
                format!("source length of {id} in the file"),
            );
        }
    }
    if let Some(n) = exp.get("master_samples") {
        let want = n.as_i64().unwrap();
        let got = asset(&v, "ast_master_audio").map(|a| num(&a["duration"]));
        check(got == Some(want), "master_samples in the IR".into());
        check(
            pcm_of(gen_dir, "ast_master_audio").len() as i64 == want,
            "master_samples in the file".into(),
        );
    }
    if let Some(n) = exp.get("total_samples") {
        let want = n.as_i64().unwrap();
        let tf = num(&seq["target_duration"]);
        check(tf * 1600 == want, "total_samples".into());
    }
    if let Some(ps) = exp.get("pool_status") {
        for (id, st) in ps.as_object().unwrap() {
            check(
                asset(&v, id).map(|a| a["pool_status"].clone()).as_ref() == Some(st),
                format!("pool_status of {id}"),
            );
        }
    }
    // Exported audio.
    let mut exported: BTreeSet<String> = BTreeSet::new();
    for c in clips {
        let k = track_kind(c["track_id"].as_str().unwrap());
        let t = tracks
            .iter()
            .find(|t| t["track_id"] == c["track_id"])
            .unwrap();
        if k != "video_primary"
            && k != "video_overlay"
            && k != "subtitle"
            && t["export_enabled"] == true
            && t["muted"] == false
        {
            exported.insert(c["asset_id"].as_str().unwrap().to_string());
        }
    }
    if let Some(e) = exp.get("exported_audio_assets") {
        check(exported == strs(e), "exported_audio_assets".into());
    }
    if let Some(r) = exp.get("allowed_audio_roles") {
        check(
            strs(&seq["output_policy"]["allowed_audio_roles"]) == strs(r),
            "allowed_audio_roles".into(),
        );
    }
    if let Some(g) = exp.get("forbidden_guide_assets") {
        for id in strs(g) {
            check(
                !exported.contains(&id),
                format!("guide asset {id} exported"),
            );
            check(
                asset(&v, &id).map(|a| a["role"] == "vocal_guide" || a["role"] == "mr_guide")
                    == Some(true),
                format!("guide asset {id} role"),
            );
        }
    }
    if let Some(n) = exp.get("guide_tracks_exported") {
        let got = tracks
            .iter()
            .filter(|t| {
                (t["kind"] == "audio_vocal_guide" || t["kind"] == "audio_mr_guide")
                    && t["export_enabled"] == true
            })
            .count() as i64;
        check(got == n.as_i64().unwrap(), "guide_tracks_exported".into());
    }
    if exp.get("embedded_audio_muted") == Some(&Value::Bool(true)) {
        check(
            vclips.iter().all(|c| c["audio_link"]["muted"] == true)
                && seq["output_policy"]["embedded_audio_allowed"] == false,
            "embedded audio muted".into(),
        );
    }
    if let Some(s) = exp.get("speed") {
        let one = s == "1/1";
        check(
            one == clips
                .iter()
                .all(|c| c["speed"]["num"] == 1 && c["speed"]["den"] == 1),
            "speed 1/1".into(),
        );
    }
    if let Some(n) = exp.get("transitions") {
        let got = clips
            .iter()
            .filter(|c| !c["transition_in"].is_null() || !c["transition_out"].is_null())
            .count() as i64;
        check(got == n.as_i64().unwrap(), "transitions".into());
    }
    if exp.get("gaps").is_some() || exp.get("overlaps").is_some() {
        let (mut gaps, mut overlaps) = (0, 0);
        for w in vclips.windows(2) {
            let (a, b) = (range(&w[0]["tl_range"]).1, range(&w[1]["tl_range"]).0);
            if b > a {
                gaps += 1;
            }
            if b < a {
                overlaps += 1;
            }
        }
        if let Some(n) = exp.get("gaps") {
            check(gaps == n.as_i64().unwrap(), "gaps".into());
        }
        if let Some(n) = exp.get("overlaps") {
            check(overlaps == n.as_i64().unwrap(), "overlaps".into());
        }
    }
    if let Some(n) = exp.get("freeze_pad_frames") {
        let got: i64 = clips
            .iter()
            .map(|c| c["freeze_pad_frames"].as_i64().unwrap())
            .sum();
        check(got == n.as_i64().unwrap(), "freeze_pad_frames".into());
    }
    if let Some(n) = exp.get("b_tail_margin_min_frames") {
        let b = asset(&v, "ast_conn_B").map(|a| num(&a["duration"]));
        let used = vclips
            .iter()
            .find(|c| c["asset_id"] == "ast_conn_B")
            .map(|c| range(&c["src_range"]).1);
        check(
            matches!((b, used), (Some(b), Some(u)) if b - u >= n.as_i64().unwrap()),
            "b_tail_margin".into(),
        );
    }
    // Locks.
    let locks = v["lock_table"].as_array().unwrap();
    if let Some(ls) = exp.get("locks") {
        for l in ls.as_array().unwrap() {
            let id = l["id"].as_str().unwrap();
            let Some(e) = locks.iter().find(|x| x["lock_id"] == id) else {
                check(false, format!("lock {id} missing"));
                continue;
            };
            check(e["lock_code"] == l["code"], format!("lock {id}: code"));
            if let Some(s) = l.get("strength") {
                check(e["strength"] == *s, format!("lock {id}: strength"));
            }
            if let Some(t) = l.get("tl") {
                check(
                    range(&e["scope"]["tl_range"]) == pair(t),
                    format!("lock {id}: range"),
                );
            }
            if let Some(a) = l.get("anchor") {
                let by_id = e["constraints"]["anchor_ids"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|x| x == a);
                let by_kind = e["constraints"]["relative_anchor"]["kind"] == *a;
                check(by_id || by_kind, format!("lock {id}: anchor"));
            }
            if let Some(ed) = l.get("edges") {
                let got: Vec<i64> = e["scope"]["edge_times"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(num)
                    .collect();
                let want: Vec<i64> = ed
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| x.as_i64().unwrap())
                    .collect();
                check(got == want, format!("lock {id}: edges"));
            }
            if let Some(m) = l.get("min_gap_frames") {
                check(
                    e["constraints"]["relative_anchor"]["min_gap_frames"] == *m,
                    format!("lock {id}: min gap"),
                );
            }
        }
        check(
            locks.len() == ls.as_array().unwrap().len(),
            "lock count".into(),
        );
    }
    if let Some(n) = exp.get("lock05_count") {
        let got = locks.iter().filter(|l| l["lock_code"] == "LOCK-05").count() as i64;
        check(got == n.as_i64().unwrap(), "lock05_count".into());
    }
    let markers = &v["timeline"]["markers"];
    if let Some(n) = exp.get("dialogue_pauses") {
        let got = markers["dialogue_pauses"].as_array().unwrap().len() as i64;
        check(got == n.as_i64().unwrap(), "dialogue_pauses count".into());
    }
    if let Some(d) = exp.get("dialogue") {
        let got = markers["dialogue_segments"].as_array().unwrap();
        check(
            got.len() == 1 && range(&got[0]["tl_range"]) == pair(d),
            "dialogue".into(),
        );
    }
    if let Some(d) = exp.get("pause") {
        let got = markers["dialogue_pauses"].as_array().unwrap();
        check(
            got.len() == 1 && range(&got[0]["tl_range"]) == pair(d),
            "pause".into(),
        );
    }
    if let Some(n) = exp.get("reversal_first_frame") {
        let got = markers["reversal_points"].as_array().unwrap();
        check(
            got.len() == 1 && num(&got[0]["first_frame_time"]) == n.as_i64().unwrap(),
            "reversal".into(),
        );
    }
    if let Some(r) = exp.get("replaceable_reaction") {
        check(
            vclips
                .iter()
                .any(|c| c["asset_id"] == "ast_reaction" && range(&c["tl_range"]) == pair(r)),
            "replaceable reaction".into(),
        );
    }
    if let Some(l) = exp.get("subtitle_language") {
        let subs = v["timeline"]["subtitles"].as_array().unwrap();
        check(
            subs.iter().all(|s| s["language"] == *l),
            "subtitle language".into(),
        );
        check(
            subs.len() as i64 == exp["subtitle_count"].as_i64().unwrap(),
            "subtitle count".into(),
        );
    }
    if let Some(a) = exp.get("anchor") {
        let got = markers["vocal_sync_anchors"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["anchor_id"] == a["id"]);
        check(
            got.map(|g| {
                num(&g["src_time"]) == a["src_frame"].as_i64().unwrap()
                    && num(&g["song_time"]) == a["song_frame"].as_i64().unwrap()
            }) == Some(true),
            "anchor".into(),
        );
    }
    if let Some(ab) = exp.get("active_branch") {
        check(v["active_branch_id"] == *ab, "active_branch".into());
    }
    if let Some(spot) = exp.get("spot") {
        for s in spot.as_array().unwrap() {
            let f = s["frame"].as_i64().unwrap();
            let got = video_source_frame(p, vt, f).unwrap();
            check(
                got == Some((
                    s["asset"].as_str().unwrap().to_string(),
                    s["src_frame"].as_i64().unwrap(),
                )),
                format!("spot frame {f}"),
            );
        }
    }
    (checked, bad)
}

/// Mix of every exported, unmuted audio track at 48 kHz (i16, saturating sum).
pub fn render_mix(p: &Project, gen_dir: &Path) -> Vec<i16> {
    let v = to_value(p).unwrap();
    let total = num(&v["timeline"]["sequence"]["target_duration"]) * 1600;
    let mut acc = vec![0i32; total as usize];
    let tracks = v["timeline"]["tracks"].as_array().unwrap();
    for c in v["timeline"]["clips"].as_array().unwrap() {
        let t = tracks
            .iter()
            .find(|t| t["track_id"] == c["track_id"])
            .unwrap();
        let kind = t["kind"].as_str().unwrap();
        if kind.starts_with("video")
            || kind == "subtitle"
            || t["export_enabled"] != true
            || t["muted"] != false
        {
            continue;
        }
        let pcm = pcm_of(gen_dir, c["asset_id"].as_str().unwrap());
        let (t0, t1) = range(&c["tl_range"]);
        let (s0, s1) = range(&c["src_range"]);
        assert_eq!((t1 - t0) * 1600, s1 - s0, "audio clips are 1:1");
        for i in 0..(s1 - s0) {
            acc[(t0 * 1600 + i) as usize] += pcm[(s0 + i) as usize] as i32;
        }
    }
    acc.into_iter()
        .map(|x| x.clamp(i16::MIN as i32, i16::MAX as i32) as i16)
        .collect()
}
