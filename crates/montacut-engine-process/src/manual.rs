//! Pure simulation on an isolated fixture document. No I/O or publication.
use ErrorCode::*;
use montacut_protocol::*;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

pub struct Failure(pub ErrorCode, pub String, pub Option<u32>);
impl From<ErrorCode> for Failure {
    fn from(code: ErrorCode) -> Self {
        Self(code, "args".into(), None)
    }
}
type ResultOf<T = ()> = Result<T, Failure>;
fn invalid(key: &str) -> Failure {
    Failure(InvalidArgument, format!("args.{key}"), None)
}
fn require(ok: bool) -> Check {
    if ok { Ok(()) } else { Err(CommandRejected) }
}
fn exact(a: &Object, keys: &[&str]) -> ResultOf {
    if a.keys().any(|k| !keys.contains(&k.as_str())) {
        return Err(InvalidArgument.into());
    }
    Ok(())
}
fn id<'a>(a: &'a Object, k: &str) -> ResultOf<&'a str> {
    a.get(k)
        .and_then(Value::as_str)
        .filter(|s| {
            !s.trim().is_empty()
                && s.len() <= 256
                && !s.contains('/')
                && !s.starts_with("file:")
                && !s.chars().any(char::is_control)
        })
        .ok_or_else(|| invalid(k))
}
fn number(a: &Object, k: &str) -> ResultOf<u64> {
    a.get(k).and_then(Value::as_u64).ok_or_else(|| invalid(k))
}
fn flag(a: &Object, k: &str) -> ResultOf<bool> {
    a.get(k).and_then(Value::as_bool).ok_or_else(|| invalid(k))
}
fn rows<'a>(d: &'a Value, k: &str) -> &'a Vec<Value> {
    d[k].as_array().unwrap()
}
fn list<'a>(d: &'a mut Value, k: &str) -> &'a mut Vec<Value> {
    d[k].as_array_mut().unwrap()
}
fn find(d: &Value, k: &str, key: &str) -> Check<usize> {
    rows(d, k)
        .iter()
        .position(|x| x["id"] == key)
        .ok_or(EntityNotFound)
}
fn link<'a>(v: &'a Value, key: &str) -> Check<&'a str> {
    v[key].as_str().ok_or(InvalidArgument)
}
fn frame(v: &Value, key: &str, default: u64) -> u64 {
    v[key].as_u64().unwrap_or(default)
}
fn end(start: u64, len: u64) -> Check<u64> {
    start.checked_add(len).ok_or(CommandRejected)
}
fn bounds(start: u64, len: u64, max: u64) -> Check {
    require(len > 0 && end(start, len)? <= max)
}
fn safe_text(x: &Value) -> bool {
    x.as_str()
        .is_some_and(|s| !s.trim().is_empty() && !s.starts_with('/') && !s.starts_with("file:"))
}
#[derive(Default)]
pub struct Edit {
    growth: usize,
    pub affected: Object,
    pub created: Object,
    pub flash: bool,
    ids: BTreeMap<&'static str, BTreeSet<String>>,
    new: BTreeMap<&'static str, BTreeSet<String>>,
}
impl Edit {
    fn touch(&mut self, k: &'static str, s: &str) {
        self.ids.entry(k).or_default().insert(s.into());
    }
    fn add(&mut self, d: &mut Value, k: &str, key: &'static str, row: Value) -> Check {
        let s = link(&row, "id")?;
        // Duplication may copy large fixture-only metadata many times.
        self.growth += canonical(&row)?.len();
        if self.growth > BOOTSTRAP_BYTES {
            return Err(BootstrapTooLarge);
        }
        require(find(d, k, s).is_err())?;
        self.touch(key, s);
        self.new.entry(key).or_default().insert(s.into());
        list(d, k).push(row);
        Ok(())
    }
    fn track(&mut self, d: &Value, t: &str) -> Check<usize> {
        let i = find(d, "tracks", t)?;
        require(d["tracks"][i]["locked"] != true)?;
        self.touch("trackIds", t);
        Ok(i)
    }
    fn clip(&mut self, d: &Value, c: &str) -> Check<usize> {
        let i = find(d, "clips", c)?;
        self.track(d, link(&d["clips"][i], "trackId")?)?;
        self.touch("clipIds", c);
        Ok(i)
    }
    fn relocate(&mut self, d: &mut Value, a: &Object) -> ResultOf {
        exact(a, &["clipId", "startFrame", "trackId", "offsetSamples"])?;
        let i = self.clip(d, id(a, "clipId")?)?;
        let start = number(a, "startFrame")?;
        if let Some(value) = a.get("offsetSamples") {
            let offset = value.as_i64().filter(|n| (-48000..=48000).contains(n))
                .ok_or_else(|| invalid("offsetSamples"))?;
            clip_start_samples(start, offset)?;
            d["clips"][i]["startOffsetSamples"] = json!(offset);
        }
        let row = &d["clips"][i];
        bounds(start, frame(row, "durationFrames", 1), u64::MAX)?;
        if a.contains_key("trackId") {
            let t = id(a, "trackId")?;
            self.track(d, t)?;
            d["clips"][i]["trackId"] = json!(t);
        }
        if start != frame(&d["clips"][i], "startFrame", 0) {
            d["clips"][i]["startFrame"] = json!(start);
        }
        Ok(())
    }
    fn one(&mut self, d: &mut Value, k: &str, a: &Object) -> ResultOf {
        let max = d["timeline"]["durationFrames"]
            .as_u64()
            .ok_or(InvalidArgument)?;
        match k {
            "media.add" => {
                exact(
                    a,
                    &["mediaId", "name", "type", "durationFrames", "sourcePath"],
                )?;
                let m = id(a, "mediaId")?;
                let name = a
                    .get("name")
                    .filter(|v| safe_text(v))
                    .ok_or_else(|| invalid("name"))?;
                let ty = a
                    .get("type")
                    .and_then(Value::as_str)
                    .filter(|s| matches!(*s, "video" | "audio"))
                    .ok_or_else(|| invalid("type"))?;
                let duration = number(a, "durationFrames")?;
                require(duration > 0)?;
                let path = a
                    .get("sourcePath")
                    .and_then(Value::as_str)
                    .filter(|s| s.starts_with('/') && !s.chars().any(char::is_control))
                    .ok_or_else(|| invalid("sourcePath"))?;
                self.add(
                    d,
                    "media",
                    "mediaIds",
                    json!({"id":m,"name":name,"type":ty,
                    "durationFrames":duration,"available":true,"generation":0,"sourcePath":path,
                    "frameRateNum":30,"frameRateDen":1}),
                )?;
            }
            "track.mute" | "track.solo" | "track.export_enabled" => {
                let (arg, key) = match k {
                    "track.mute" => ("muted", "mute"),
                    "track.solo" => ("solo", "solo"),
                    _ => ("enabled", "output"),
                };
                exact(a, &["trackId", arg])?;
                let t = id(a, "trackId")?;
                let b = flag(a, arg)?;
                let i = self.track(d, t)?;
                if d["tracks"][i][key].as_bool().unwrap_or(key == "output") != b {
                    d["tracks"][i][key] = json!(b);
                }
            }
            "track.add" => {
                exact(a, &["trackId", "name", "type"])?;
                let t = id(a, "trackId")?;
                let order = rows(d, "tracks")
                    .iter()
                    .filter_map(|x| x["order"].as_u64())
                    .max()
                    .map_or(Ok(rows(d, "tracks").len() as u64), |n| end(n, 1))?;
                let mut row = json!({"id":t,"order":order,"locked":false,"mute":false,"solo":false,"output":true});
                for key in ["name", "type"] {
                    if let Some(x) = a.get(key) {
                        if !safe_text(x) {
                            return Err(invalid(key));
                        }
                        row[key] = x.clone();
                    }
                }
                self.add(d, "tracks", "trackIds", row)?;
            }
            "clip.insert" => {
                exact(
                    a,
                    &[
                        "clipId",
                        "trackId",
                        "mediaId",
                        "startFrame",
                        "durationFrames",
                        "sourceStart",
                        "sourceEnd",
                    ],
                )?;
                let c = id(a, "clipId")?;
                let t = id(a, "trackId")?;
                let m = id(a, "mediaId")?;
                self.track(d, t)?;
                find(d, "media", m)?;
                let start = number(a, "startFrame")?;
                let len = number(a, "durationFrames")?;
                bounds(start, len, u64::MAX)?;
                let lo = if a.contains_key("sourceStart") {
                    number(a, "sourceStart")?
                } else {
                    0
                };
                let hi = if a.contains_key("sourceEnd") {
                    number(a, "sourceEnd")?
                } else {
                    end(lo, len)?
                };
                require(hi >= lo)?;
                self.add(d,"clips","clipIds",json!({"id":c,"trackId":t,"mediaId":m,"startFrame":start,"durationFrames":len,"sourceStart":lo,"sourceEnd":hi}))?;
            }
            "clip.move" => self.relocate(d, a)?,
            "clip.move_many" => {
                exact(a, &["moves"])?;
                let moves = a
                    .get("moves")
                    .and_then(Value::as_array)
                    .filter(|v| !v.is_empty())
                    .ok_or_else(|| invalid("moves"))?;
                let mut seen = BTreeSet::new();
                for (i, m) in moves.iter().enumerate() {
                    let m = m.as_object().ok_or_else(|| invalid("moves"))?;
                    if !seen.insert(id(m, "clipId")?) {
                        return Err(invalid("moves"));
                    }
                    self.relocate(d, m).map_err(|mut e| {
                        e.1 = e.1.replacen("args", &format!("args.moves[{i}]"), 1);
                        e
                    })?;
                }
            }
            "clip.duplicate" | "clip.split" | "clip.trim_edge" | "clip.delete"
            | "clip.audio_mix" => {
                let c = id(a, "clipId")?;
                let i = self.clip(d, c)?;
                let mut row = d["clips"][i].clone();
                let start = frame(&row, "startFrame", 0);
                let len = frame(&row, "durationFrames", 1);
                let lo = frame(&row, "sourceStart", 0);
                match k {
                    "clip.delete" => {
                        exact(a, &["clipId"])?;
                        list(d, "effects").retain(|x| {
                            if x["clipId"] == c {
                                self.touch("effectIds", x["id"].as_str().unwrap());
                                false
                            } else {
                                true
                            }
                        });
                        list(d, "clips").remove(i);
                    }
                    "clip.audio_mix" => {
                        exact(a, &["clipId", "muted", "gain"])?;
                        if a.len() < 2 {
                            return Err(invalid("muted"));
                        }
                        if a.contains_key("muted") {
                            row["audioMuted"] = json!(flag(a, "muted")?);
                        }
                        if let Some(x) = a.get("gain") {
                            let g = x
                                .as_f64()
                                .filter(|g| (-60.0..=12.0).contains(g))
                                .ok_or_else(|| invalid("gain"))?;
                            if row["audioGain"].as_f64() != Some(g) {
                                row["audioGain"] = x.clone();
                            }
                        }
                        d["clips"][i] = row;
                    }
                    "clip.duplicate" => {
                        exact(a, &["clipId", "newClipId", "startFrame"])?;
                        row["id"] = json!(id(a, "newClipId")?);
                        if a.contains_key("startFrame") {
                            row["startFrame"] = json!(number(a, "startFrame")?);
                        }
                        bounds(frame(&row, "startFrame", 0), len, u64::MAX)?;
                        self.add(d, "clips", "clipIds", row)?;
                    }
                    "clip.split" => {
                        exact(a, &["clipId", "newClipId", "atFrame"])?;
                        let at = number(a, "atFrame")?;
                        let origin = clip_start_samples(start, row["startOffsetSamples"].as_i64().unwrap_or(0))?;
                        let relative = i128::from(at) * 1600 - i128::from(origin);
                        // Source trims are frame based. A subframe source cut is not representable.
                        require(relative > 0 && relative < i128::from(len) * 1600)?;
                        if relative % 1600 != 0 {
                            return Err(Failure(InvalidTime, "args.atFrame".into(), None));
                        }
                        let offset = u64::try_from(relative / 1600).map_err(|_| InvalidTime)?;
                        let cut = end(lo, offset)?;
                        require(
                            cut <= row["sourceEnd"].as_u64().map_or_else(|| end(lo, len), Ok)?,
                        )?;
                        d["clips"][i]["durationFrames"] = json!(offset);
                        d["clips"][i]["sourceEnd"] = json!(cut);
                        row["id"] = json!(id(a, "newClipId")?);
                        row["startFrame"] = json!(end(start, offset)?);
                        row["sourceStart"] = json!(cut);
                        row["durationFrames"] = json!(len - offset);
                        self.add(d, "clips", "clipIds", row)?;
                    }
                    _ => {
                        exact(a, &["clipId", "edge", "deltaFrames"])?;
                        let delta = a
                            .get("deltaFrames")
                            .and_then(Value::as_str)
                            .filter(|s| !s.starts_with('+'))
                            .and_then(|s| s.parse::<i64>().ok())
                            .ok_or_else(|| invalid("deltaFrames"))?;
                        let hi = row["sourceEnd"].as_u64().map_or_else(|| end(lo, len), Ok)?;
                        let shift = |n: u64| n.checked_add_signed(delta).ok_or(CommandRejected);
                        let (s, n, l, h) = match a.get("edge").and_then(Value::as_str) {
                            Some("start") => (
                                shift(start)?,
                                len.checked_add_signed(delta.checked_neg().ok_or(CommandRejected)?)
                                    .ok_or(CommandRejected)?,
                                shift(lo)?,
                                hi,
                            ),
                            Some("end") => (start, shift(len)?, lo, shift(hi)?),
                            _ => return Err(invalid("edge")),
                        };
                        bounds(s, n, u64::MAX)?;
                        require(l <= h)?;
                        if delta != 0 {
                            self.flash |= n < len && n <= 2;
                            row["startFrame"] = json!(s);
                            row["durationFrames"] = json!(n);
                            row["sourceStart"] = json!(l);
                            row["sourceEnd"] = json!(h);
                            d["clips"][i] = row;
                        }
                    }
                }
            }
            "marker.add" => {
                exact(a, &["markerId", "frame", "label"])?;
                let marker = id(a, "markerId")?;
                let at = number(a, "frame")?;
                let label = a.get("label").and_then(Value::as_str)
                    .filter(|s| !s.trim().is_empty() && s.chars().count() <= 120
                        && !s.chars().any(char::is_control) && !s.starts_with('/') && !s.starts_with("file:"))
                    .ok_or_else(|| invalid("label"))?;
                require(at < max && !rows(d, "markers").iter().any(|m| m["frame"] == at))?;
                self.add(d, "markers", "markerIds", json!({"id":marker,"frame":at,"label":label}))?;
            }
            "marker.remove" => {
                exact(a, &["markerId"])?;
                let marker = id(a, "markerId")?;
                let i = find(d, "markers", marker)?;
                self.touch("markerIds", marker);
                list(d, "markers").remove(i);
            }
            "subtitle.update" => {
                exact(a, &["subtitleId", "text", "startFrame", "endFrame"])?;
                if a.len() < 2 {
                    return Err(invalid("text"));
                }
                let s = id(a, "subtitleId")?;
                let i = find(d, "subtitles", s)?;
                let row = &mut d["subtitles"][i];
                if let Some(x) = a.get("text") {
                    if !safe_text(x) || x.as_str().unwrap().chars().count() > 4096 {
                        return Err(invalid("text"));
                    }
                    row["text"] = x.clone();
                }
                for k in ["startFrame", "endFrame"] {
                    if a.contains_key(k) {
                        row[k] = json!(number(a, k)?);
                    }
                }
                let start = frame(row, "startFrame", 0);
                let finish = frame(row, "endFrame", max);
                require(start <= finish && finish <= max)?;
                self.touch("subtitleIds", s);
            }
            "effect.add" | "effect.update" | "effect.remove" => {
                let e = id(a, "effectId")?;
                let mut row = if k == "effect.add" {
                    exact(a, &["effectId", "clipId", "type", "enabled", "value"])?;
                    let ty = a
                        .get("type")
                        .filter(|v| safe_text(v))
                        .ok_or_else(|| invalid("type"))?;
                    json!({"id":e,"clipId":id(a,"clipId")?,"type":ty,"enabled":true})
                } else {
                    exact(
                        a,
                        if k == "effect.remove" {
                            &["effectId"]
                        } else {
                            &["effectId", "enabled", "value"]
                        },
                    )?;
                    if k == "effect.update" && a.len() < 2 {
                        return Err(invalid("enabled"));
                    }
                    d["effects"][find(d, "effects", e)?].clone()
                };
                self.clip(d, link(&row, "clipId")?)?;
                self.touch("effectIds", e);
                if a.contains_key("enabled") {
                    row["enabled"] = json!(flag(a, "enabled")?);
                }
                if let Some(x) = a.get("value") {
                    if !(x.is_boolean() || x.is_number() || safe_text(x)) {
                        return Err(invalid("value"));
                    }
                    row["value"] = x.clone();
                }
                if k == "effect.add" {
                    self.add(d, "effects", "effectIds", row)?;
                } else {
                    let i = find(d, "effects", e)?;
                    if k == "effect.remove" {
                        list(d, "effects").remove(i);
                    } else {
                        d["effects"][i] = row;
                    }
                }
            }
            _ => return Err(Failure(CapabilityUnavailable, "kind".into(), None)),
        }
        // Editing may extend the timeline, but never shortens its existing extent.
        let mut duration = max;
        for clip in rows(d, "clips") {
            duration = duration.max(clip_end_frame(
                frame(clip, "startFrame", 0),
                clip["startOffsetSamples"].as_i64().unwrap_or(0),
                frame(clip, "durationFrames", 1),
            )?);
        }
        d["timeline"]["durationFrames"] = json!(duration);
        Ok(())
    }
}
pub fn simulate(d: &mut Value, c: &CommandEnvelope) -> ResultOf<Edit> {
    let mut edit = Edit::default();
    if c.kind == "command.batch" {
        exact(&c.args, &["commands"])?;
        let cmds = c
            .args
            .get("commands")
            .and_then(Value::as_array)
            .filter(|v| (1..=MAX_BATCH).contains(&v.len()))
            .ok_or_else(|| invalid("commands"))?;
        for (i, sub) in cmds.iter().enumerate() {
            let mut run = || {
                let k = sub["kind"]
                    .as_str()
                    .ok_or_else(|| Failure(InvalidArgument, "kind".into(), None))?;
                match category(k) {
                    Ok(Category::Mutation) if k != "review.apply" => (),
                    Ok(Category::Batch) if k != "command.batch" => {
                        return Err(Failure(CapabilityUnavailable, "kind".into(), None));
                    }
                    Ok(
                        Category::Mutation
                        | Category::History
                        | Category::Batch
                        | Category::Query
                        | Category::Preview
                        | Category::SessionControl,
                    )
                    | Err(_) => return Err(Failure(InvalidArgument, "kind".into(), None)),
                    _ => return Err(Failure(CapabilityUnavailable, "kind".into(), None)),
                }
                if sub.as_object().is_none_or(|v| v.len() != 2) {
                    return Err(InvalidArgument.into());
                }
                edit.one(d, k, sub["args"].as_object().ok_or(InvalidArgument)?)
            };
            run().map_err(|mut e: Failure| {
                e.1 = format!("args.commands[{i}].{}", e.1);
                e.2 = Some(i as u32);
                e
            })?;
        }
    } else {
        edit.one(d, &c.kind, &c.args)?;
    }
    for (src, dst) in [
        (std::mem::take(&mut edit.ids), &mut edit.affected),
        (std::mem::take(&mut edit.new), &mut edit.created),
    ] {
        for (key, set) in src {
            dst.insert(key.into(), json!(set));
        }
    }
    Ok(edit)
}
/// A batch can toggle a previously implicit default and then restore it.
pub fn restore_defaults(before: &Value, after: &mut Value) {
    for (k, fields) in [
        (
            "tracks",
            &[
                ("mute", json!(false)),
                ("solo", json!(false)),
                ("output", json!(true)),
            ][..],
        ),
        (
            "clips",
            &[
                ("audioMuted", json!(false)),
                ("audioGain", json!(0)),
                ("startFrame", json!(0)),
                ("startOffsetSamples", json!(0)),
            ][..],
        ),
    ] {
        for (a, b) in rows(before, k).iter().zip(list(after, k)) {
            if a["id"] != b["id"] {
                continue;
            }
            for (field, default) in fields {
                if a.get(*field).is_none() && b[*field] == *default {
                    b.as_object_mut().unwrap().remove(*field);
                }
            }
        }
    }
}
