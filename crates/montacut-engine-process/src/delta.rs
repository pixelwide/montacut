//! Complete DTO replacements in bootstrap record order.
use crate::projection::Projection;
use ErrorCode::InvalidArgument;
use montacut_protocol::*;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

const KINDS: [&str; 6] = [
    "tracks",
    "media",
    "clips",
    "effects",
    "subtitles",
    "markers",
];
const LIMIT: usize = 1024;
fn key(row: &Value) -> Check<(&str, &str)> {
    let kind = row["kind"]
        .as_str()
        .filter(|k| KINDS.contains(k))
        .ok_or(InvalidArgument)?;
    let id = row["id"]
        .as_str()
        .filter(|id| !id.is_empty())
        .ok_or(InvalidArgument)?;
    Ok((kind, id))
}
fn entities(rows: &[Value]) -> impl Iterator<Item = &Value> {
    rows.iter().filter(|r| key(r).is_ok())
}

pub fn diff(old: &Projection, new: &Projection, affected: &Object, history: Value) -> Value {
    let mut before: HashMap<_, _> = entities(&old.0).map(|r| (key(r).unwrap(), r)).collect();
    let mut upserts = vec![];
    let mut removes = vec![];
    let mut indexes = vec![];
    for row in entities(&new.0) {
        let (kind, id) = key(row).unwrap();
        if before.remove(&(kind, id)) != Some(row) {
            upserts.push(json!({"kind":kind,"id":id,"record":row}));
        }
    }
    if before.len() + upserts.len() > LIMIT {
        return Value::Null;
    }
    for r in entities(&old.0) {
        let (kind, id) = key(r).unwrap();
        if before.contains_key(&(kind, id)) {
            removes.push(json!({"kind":kind,"id":id}));
        }
    }
    for k in KINDS {
        let ids = |p: &Projection| {
            entities(&p.0)
                .filter(|r| r["kind"] == k)
                .map(|r| r["id"].clone())
                .collect::<Vec<_>>()
        };
        let prev = ids(old);
        let next = ids(new);
        let existing: HashSet<_> = prev.iter().collect();
        let retained: HashSet<_> = next.iter().collect();
        let natural = prev
            .iter()
            .filter(|i| retained.contains(i))
            .chain(next.iter().filter(|i| !existing.contains(i)));
        if !natural.eq(next.iter()) {
            indexes.push(json!({"kind":k,"ids":next}));
        }
    }
    let timeline = new.0.iter().find(|row| row["kind"] == "timeline");
    json!({"upserts":upserts,"removes":removes,"replaceIndex":indexes,"affected":affected,"history":history,"dirty":new.0.first().and_then(|row|row["dirty"].as_bool()).unwrap_or(true),"timeline":timeline})
}

// Reuse the engine allowlist and reference checks by reconstructing the input
// DTOs from their wire links, then requiring an exact projection round trip.
pub fn validate(rows: &[Value]) -> Check {
    if rows.len() < 11
        || rows[0] != json!({"kind":"protocol","version":"1.0","projectionVersion":1})
    {
        return Err(InvalidArgument);
    }
    if !rows[1]["scopes"].is_array()
        || rows[1].as_object().is_none_or(|r| r.len() != 6)
        || rows[2].as_object().is_none_or(|r| r.len() != 4)
    {
        return Err(InvalidArgument);
    }
    let project = &rows[3];
    let mut ids = HashSet::new();
    for r in entities(rows) {
        if !ids.insert(key(r)?) {
            return Err(InvalidArgument);
        }
    }
    let mut doc = json!({"schemaVersion":project["schemaVersion"],"projectId":project["id"],"name":project["name"],"timeline":rows[4],"playback":{},"history":{}});
    for k in KINDS {
        doc[k] = json!([]);
    }
    for r in &rows[5..] {
        match r["kind"].as_str().ok_or(InvalidArgument)? {
            "history" => doc["history"] = r.clone(),
            "playback" => {
                for f in ["playing", "position"] {
                    if !r[f].is_null() {
                        doc["playback"][f] = r[f].clone();
                    }
                }
            }
            k if KINDS.contains(&k) => {
                let mut item = r.clone();
                for link in r["refs"].as_array().ok_or(InvalidArgument)? {
                    let field = match link["kind"].as_str() {
                        Some("tracks") => "trackId",
                        Some("media") => "mediaId",
                        Some("clips") => "clipId",
                        _ => return Err(InvalidArgument),
                    };
                    item[field] = link["id"].clone();
                }
                doc[k].as_array_mut().unwrap().push(item);
            }
            _ => {}
        }
    }
    if !doc["history"]["canUndo"].is_boolean() || !doc["history"]["canRedo"].is_boolean() {
        return Err(InvalidArgument);
    }
    let mut expected = Projection::new(&doc)?.0;
    expected[0]["dirty"] = json!(project["dirty"].as_bool().ok_or(InvalidArgument)?);
    let h = expected
        .iter_mut()
        .find(|r| r["kind"] == "history")
        .unwrap();
    for f in ["canUndo", "canRedo"] {
        h[f] = doc["history"][f].clone();
    }
    if expected != rows[3..] {
        return Err(InvalidArgument);
    }
    Ok(())
}

pub fn apply(bytes: &[u8], e: &StateEvent) -> Check<Vec<u8>> {
    MessageKind::Event.check(canonical(e)?.len() + 128)?;
    let d = e.delta.as_ref().ok_or(InvalidArgument)?;
    let array = |k: &str| d.get(k).and_then(Value::as_array).ok_or(InvalidArgument);
    let up = array("upserts")?;
    let del = array("removes")?;
    let index = array("replaceIndex")?;
    if d.len() != 7
        || up.len() + del.len() > LIMIT
        || index.len() > KINDS.len()
        || !d.get("dirty").is_some_and(Value::is_boolean)
        || !d.get("affected").is_some_and(Value::is_object)
        || !d.get("timeline").is_some_and(Value::is_object)
    {
        return Err(InvalidArgument);
    }
    let mut rows: Vec<Value> = serde_json::from_slice(bytes).map_err(|_| InvalidArgument)?;
    if rows.len() < 11 {
        return Err(InvalidArgument);
    }
    let mut seen = HashSet::new();
    let mut groups: HashMap<&str, Vec<Value>> = HashMap::new();
    for r in entities(&rows) {
        groups.entry(key(r)?.0).or_default().push(r.clone());
    }
    let mut ordered = vec![];
    for k in KINDS {
        let mut group = groups.remove(k).unwrap_or_default();
        let mut ids: Vec<_> = group.iter().map(|r| r["id"].clone()).collect();
        let mut by_id: HashMap<_, _> = group.drain(..).map(|r| (r["id"].clone(), r)).collect();
        for op in del.iter().chain(up).filter(|op| op["kind"] == k) {
            let pair = key(op)?;
            if !seen.insert(pair) {
                return Err(InvalidArgument);
            }
            let id = &op["id"];
            if let Some(r) = op.get("record") {
                if op.as_object().unwrap().len() != 3 || key(r)? != pair {
                    return Err(InvalidArgument);
                }
                if by_id.insert(id.clone(), r.clone()).is_none() {
                    ids.push(id.clone());
                }
            } else if op.as_object().unwrap().len() != 2 || by_id.remove(id).is_none() {
                return Err(InvalidArgument);
            }
        }
        ids.retain(|id| by_id.contains_key(id));
        if let Some(order) = index.iter().find(|op| op["kind"] == k) {
            ids = order["ids"].as_array().ok_or(InvalidArgument)?.clone();
        }
        for id in ids {
            ordered.push(by_id.remove(&id).ok_or(InvalidArgument)?);
        }
        if !by_id.is_empty() {
            return Err(InvalidArgument);
        }
    }
    if seen.len() != up.len() + del.len()
        || up.iter().any(|op| op.get("record").is_none())
        || del.iter().any(|op| op.get("record").is_some())
    {
        return Err(InvalidArgument);
    }
    let mut indexed = HashSet::new();
    for op in index {
        let k = op["kind"].as_str().ok_or(InvalidArgument)?;
        if !KINDS.contains(&k) || !indexed.insert(k) || op.as_object().unwrap().len() != 2 {
            return Err(InvalidArgument);
        }
    }
    let tail = rows
        .iter()
        .position(|r| r["kind"] == "history")
        .ok_or(InvalidArgument)?;
    rows.splice(5..tail, ordered);
    rows[3]["dirty"] = d["dirty"].clone();
    // Replace the complete timeline before validating clip bounds. Inserts,
    // moves and trims may grow it; undo may restore a shorter duration.
    rows[4] = d["timeline"].clone();
    let history = rows.iter_mut().find(|r| r["kind"] == "history").unwrap();
    *history = Value::Object(d["history"].as_object().ok_or(InvalidArgument)?.clone());
    if history.as_object().unwrap().len() != 2 {
        return Err(InvalidArgument);
    }
    history["kind"] = json!("history");
    for row in &mut rows[1..3] {
        row["sequence"] = json!(e.sequence);
        row["revision"] = json!(e.to_revision);
    }
    validate(&rows)?;
    let result = canonical(&rows)?;
    MessageKind::Snapshot.check(result.len())?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn entity_count_and_permutation() {
        let make = |count: usize| {
            Projection(
                (0..count)
                    .map(|i| json!({"kind":"tracks","id":i.to_string(),"refs":[]}))
                    .collect(),
            )
        };
        let empty = make(0);
        let flags = json!({"canUndo":true,"canRedo":false});
        let changes = |a: &Projection, b: &Projection| diff(a, b, &Object::new(), flags.clone());
        let mut full = make(1024);
        assert_eq!(
            changes(&empty, &full)["upserts"].as_array().unwrap().len(),
            1024
        );
        assert!(changes(&make(1025), &empty).is_null());
        assert!(changes(&empty, &make(1025)).is_null());
        let old = make(1024);
        full.0.reverse();
        let order = changes(&old, &full);
        assert_eq!(order["replaceIndex"][0]["ids"][0], "1023");
        assert!(order["upserts"].as_array().unwrap().is_empty());
    }
}
