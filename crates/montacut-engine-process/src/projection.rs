use ErrorCode::*;
use montacut_protocol::*;
use serde_json::{Value, json};
use std::collections::HashSet;
#[derive(Clone)]
pub struct Projection(pub Vec<Value>);
fn string(v: &Value) -> Check<&str> {
    v.as_str().filter(|s| !s.is_empty()).ok_or(InvalidArgument)
}
impl Projection {
    pub fn new(v: &Value) -> Check<Self> {
        crate::media::validate_document(v)?;
        match string(&v["schemaVersion"])? {
            "0.2.1" => (),
            "0.2.0" => return Err(SchemaConversionRequired),
            _ => return Err(SchemaUnsupported),
        }
        if string(&v["projectId"])?.contains('/') || string(&v["name"])?.starts_with('/') {
            return Err(InvalidArgument);
        }
        if string(&v["name"])?.starts_with("file:") {
            return Err(InvalidArgument);
        }
        let mut rows = vec![
            json!({"kind":"project","id":string(&v["projectId"])?,"name":string(&v["name"])?,"schemaVersion":"0.2.1","dirty":false}),
        ];
        let mut timeline = json!({"kind":"timeline"});
        for k in [
            "frameRateNum",
            "frameRateDen",
            "durationFrames",
            "width",
            "height",
            "audioSampleRate",
        ] {
            let n = v["timeline"][k].as_u64().ok_or(InvalidArgument)?;
            if n == 0 && k != "durationFrames" {
                return Err(InvalidArgument);
            }
            timeline[k] = json!(n);
        }
        let duration = timeline["durationFrames"].as_u64().unwrap();
        rows.push(timeline);
        let mut ids = HashSet::new();
        for (kind, links, fields) in [
            (
                "tracks",
                &[][..],
                &["name", "order", "type", "locked", "mute", "solo", "output"][..],
            ),
            (
                "media",
                &[][..],
                &["name", "type", "durationFrames", "available", "generation"][..],
            ),
            (
                "clips",
                &[("trackId", "tracks"), ("mediaId", "media")][..],
                &[
                    "name",
                    "startFrame",
                    "startOffsetSamples",
                    "durationFrames",
                    "sourceStart",
                    "sourceEnd",
                    "locked",
                    "audioMuted",
                    "audioGain",
                ][..],
            ),
            (
                "effects",
                &[("clipId", "clips")][..],
                &["type", "enabled", "value"][..],
            ),
            (
                "subtitles",
                &[][..],
                &["text", "startFrame", "endFrame", "style"][..],
            ),
            ("markers", &[][..], &["frame", "label"][..]),
        ] {
            for item in v[kind].as_array().ok_or(InvalidArgument)? {
                let id = string(&item["id"])?;
                if id.contains('/') || id.starts_with("file:") || !ids.insert((kind, id)) {
                    return Err(InvalidArgument);
                }
                let mut refs = vec![];
                for &(key, target) in links {
                    let target_id = string(&item[key])?;
                    if !ids.contains(&(target, target_id)) {
                        return Err(InvalidArgument);
                    }
                    refs.push(json!({"kind":target,"id":target_id}));
                }
                let mut row = json!({"kind":kind,"id":id,"refs":refs});
                for &key in fields {
                    if let Some(x) = item.get(key) {
                        let valid = match key {
                            "audioMuted" | "locked" | "mute" | "solo" | "output" | "available"
                            | "enabled" => x.is_boolean(),
                            "order" | "durationFrames" | "generation" | "startFrame"
                            | "sourceStart" | "sourceEnd" | "endFrame" | "frame" => x.is_u64(),
                            "startOffsetSamples" => x.as_i64().is_some_and(|n| (-48000..=48000).contains(&n)),
                            "audioGain" => x.as_f64().is_some_and(|g| (-60.0..=12.0).contains(&g)),
                            "value" => x.is_number() || x.is_boolean() || x.is_string(),
                            _ => x.is_string(),
                        };
                        if !valid {
                            return Err(InvalidArgument);
                        }
                        if let Some(text) = x.as_str()
                            && (text.starts_with('/') || text.starts_with("file:"))
                        {
                            return Err(InvalidArgument);
                        }
                        row[key] = x.clone();
                    }
                }
                for (lo, hi) in [("sourceStart", "sourceEnd"), ("startFrame", "endFrame")] {
                    if let (Some(start), Some(end)) = (row[lo].as_u64(), row[hi].as_u64())
                        && start > end
                    {
                        return Err(InvalidArgument);
                    }
                }
                if let (Some(start), Some(length)) =
                    (row["startFrame"].as_u64(), row["durationFrames"].as_u64())
                    && clip_end_frame(start, row["startOffsetSamples"].as_i64().unwrap_or(0), length)
                        .map_or(true, |end| end > duration)
                {
                    return Err(InvalidArgument);
                }
                rows.push(row);
            }
        }
        let h = &v["history"];
        let p = &v["playback"];
        if !p.is_object()
            || p.get("position").is_some_and(|x| !x.is_u64())
            || p.get("playing").is_some_and(|x| !x.is_boolean())
        {
            return Err(InvalidArgument);
        }
        if !h["canUndo"].is_boolean() || !h["canRedo"].is_boolean() {
            return Err(InvalidArgument);
        }
        rows.push(json!({"kind":"history","canUndo":false,"canRedo":false}));
        rows.push(json!({"kind":"playback","position":v["playback"]["position"].as_u64(),"playing":v["playback"]["playing"].as_bool()}));
        let disabled: Vec<_> = KNOWN_CAPABILITIES
            .iter()
            .filter(|name| !crate::dispatcher::ENABLED.contains(name))
            .map(|name| json!({"name":name,"reason":CapabilityUnavailable}))
            .collect();
        rows.extend([
            json!({"kind":"jobs","items":[]}),
            json!({"kind":"recovery","items":[]}),
            json!({"kind":"capabilities","enabled":crate::dispatcher::ENABLED,"disabled":disabled}),
            json!({"kind":"limitations","reason":"CAPABILITY_UNAVAILABLE"}),
        ]);
        Ok(Self(rows))
    }
}
pub fn serialize(
    view: &Projection,
    session: Value,
    request: UuidV7,
) -> Check<std::collections::VecDeque<Value>> {
    let id = crate::bootstrap::uuid();
    let mut bytes = vec![b'['];
    let mut chunks = vec![];
    let mut data = vec![];
    let mut size = 0;
    let meta = [
        json!({"kind":"protocol","version":"1.0","projectionVersion":1}),
        session.clone(),
        json!({"kind":"snapshot","snapshotId":id,"revision":session["revision"],"sequence":session["sequence"]}),
    ];
    for row in meta.iter().chain(view.0.iter()) {
        let entry = canonical(row)?;
        let len = entry.len() + 1;
        // Reserve envelope, index, push counter and MAC.
        let limit = MessageKind::Chunk.max() - 256;
        if len > limit {
            return Err(BootstrapTooLarge);
        }
        if size + len > limit {
            chunks.push(std::mem::take(&mut data));
            size = 0
        }
        size += len;
        if bytes.len() > 1 {
            bytes.push(b',')
        }
        MessageKind::Snapshot.check(bytes.len() + len)?;
        bytes.extend(entry);
        data.push(row.clone());
    }
    chunks.push(data);
    bytes.push(b']');
    let mut out = std::collections::VecDeque::new();
    out.push_back(json!({"type":"bootstrap.begin","requestId":request,"sessionId":session["sessionId"],"sessionGeneration":session["sessionGeneration"],"snapshotId":id,"revision":session["revision"],"sequence":session["sequence"],"totalBytes":Unsigned(bytes.len() as u64),"chunkCount":chunks.len()}));
    for (index, data) in chunks.into_iter().enumerate() {
        let mut chunk = json!({"type":"bootstrap.chunk","snapshotId":id,"index":index});
        chunk["data"] = Value::Array(data);
        MessageKind::Chunk.check(
            serde_json::to_vec(&chunk)
                .map_err(|_| InvalidArgument)?
                .len()
                + 128,
        )?;
        out.push_back(chunk)
    }
    out.push_back(json!({"type":"bootstrap.end","snapshotId":id,"totalBytes":Unsigned(bytes.len() as u64),"digest":sha256(&bytes)}));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn oversized_record() {
        let view = Projection(vec![
            json!({"kind":"subtitles","id":"x","text":"y".repeat(MIB)}),
        ]);
        let id = UuidV7::from_parts(1790000000000, [0; 10]).unwrap();
        assert_eq!(
            serialize(&view, json!({"sequence":"0"}), id).err(),
            Some(BootstrapTooLarge)
        )
    }
}
