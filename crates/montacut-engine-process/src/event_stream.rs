use crate::{Identity, project_session::Document, projection};
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, VecDeque},
    sync::mpsc::{self, Receiver},
    time::Instant,
};
type Messages = VecDeque<Value>;
#[derive(Default)]
pub struct Stream {
    pub history: crate::history::History,
    pub reviews: crate::review::Reviews,
    pub document: Option<Document>,
    pub sequence: u64,
    pub revision: u64,
    subs: HashMap<Uuid, Subscription>,
}
#[derive(Default)]
struct Subscription {
    pending: Option<Receiver<Check<Messages>>>,
    parts: Messages,
    events: Messages,
    bytes: usize,
    barrier: bool,
    invalid: bool,
}
pub fn event(i: &Identity, seq: u64, kind: &str, force: bool) -> Value {
    static START: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
    json!(StateEvent {
        session_id: i.session_id.clone(),
        session_generation: i.session_generation,
        sequence: Sequence(seq),
        event_kind: kind.into(),
        from_revision: Revision(0),
        to_revision: Revision(0),
        command_id: None,
        origin_client_id: None,
        delta: None,
        invalidations: vec![],
        requires_bootstrap: force,
        emitted_at_ns: Unsigned(START.get_or_init(Instant::now).elapsed().as_nanos() as u64)
    })
}
impl Stream {
    pub fn retire_except(&mut self, owner: &Uuid) {
        for (id, s) in &mut self.subs {
            if id != owner {
                s.pending = None;
                s.parts.clear();
                s.events.retain(|e| {
                    matches!(
                        e["eventKind"].as_str(),
                        Some("session.reset" | "session.closing")
                    )
                });
            }
        }
    }
    pub fn terminal(&mut self, id: &Uuid) -> Option<Value> {
        let s = self.subs.get_mut(id)?;
        s.events.pop_back().filter(|e| {
            matches!(
                e["eventKind"].as_str(),
                Some("session.reset" | "session.closing")
            )
        })
    }
    pub fn remove(&mut self, id: &Uuid) {
        self.subs.remove(id);
    }
    pub fn subscribe(
        &mut self,
        i: &Identity,
        id: Uuid,
        request: UuidV7,
        scopes: &[Scope],
        jobs: Vec<Value>,
    ) -> Check {
        let view = self
            .document
            .as_ref()
            .ok_or(ErrorCode::SessionNotOpen)?
            .view
            .clone();
        let mut view = view;
        if !jobs.is_empty() {
            let rows = &mut std::sync::Arc::make_mut(&mut view).0;
            if let Some(row) = rows.iter_mut().find(|v| v["kind"] == "jobs") {
                row["items"] = Value::Array(jobs);
            }
        }
        let s = self.subs.entry(id).or_default();
        if s.barrier {
            return Err(ErrorCode::Busy);
        }
        let session = json!({"kind":"session","sessionId":i.session_id,"sessionGeneration":i.session_generation,"sequence":Sequence(self.sequence),"revision":Revision(self.revision),"scopes":scopes});
        let (tx, rx) = mpsc::sync_channel(1);
        // Dropping a peer drops its receiver. Limit outstanding serializers even
        // when an authorized peer repeatedly disconnects during a large snapshot.
        static WORKERS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        use std::sync::atomic::Ordering;
        struct Slot;
        impl Drop for Slot {
            fn drop(&mut self) {
                WORKERS.fetch_sub(1, Ordering::Relaxed);
            }
        }
        WORKERS
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |n| {
                (n < 8).then_some(n + 1)
            })
            .map_err(|_| ErrorCode::Busy)?;
        let slot = Slot;

        std::thread::Builder::new()
            .spawn(move || {
                let _slot = slot;
                let _ = tx.send(projection::serialize(&view, session, request));
            })
            .map_err(|_| ErrorCode::Busy)?;
        *s = Subscription {
            pending: Some(rx),
            barrier: true,
            ..Default::default()
        };
        Ok(())
    }
    pub fn publish(&mut self, i: &Identity, kind: &str) {
        if kind == "session.reset" {
            self.sequence = 0
        } else {
            self.sequence += 1
        }
        let mut v = event(i, self.sequence, kind, kind.starts_with("session."));
        v["fromRevision"] = json!(Revision(self.revision));
        v["toRevision"] = json!(Revision(self.revision));
        self.enqueue(i, kind, v);
    }
    pub fn changed(
        &mut self,
        i: &Identity,
        c: &CommandEnvelope,
        affected: &Object,
        old: &projection::Projection,
    ) {
        self.sequence += 1;
        let mut v = event(i, self.sequence, "project.changed", false);
        v["fromRevision"] = json!(Revision(self.revision));
        self.revision += 1;
        v["toRevision"] = json!(Revision(self.revision));
        v["commandId"] = json!(c.command_id);
        v["originClientId"] = json!(c.client_id);
        v["delta"] = crate::delta::diff(
            old,
            &self.document.as_ref().unwrap().view,
            affected,
            self.history.flags(),
        );
        if v["delta"].is_null()
            || canonical(&v).map_or(true, |b| b.len() + 128 > MessageKind::Event.max())
        {
            v["delta"] = Value::Null;
            v["eventKind"] = json!("projection.invalidated");
            v["requiresBootstrap"] = json!(true);
        }
        self.enqueue(i, "project.changed", v);
    }
    fn enqueue(&mut self, i: &Identity, kind: &str, v: Value) {
        let len = canonical(&v).unwrap().len() + 128;
        for s in self.subs.values_mut() {
            if kind.starts_with("session.") {
                // A generation transition cancels queued parts and the old barrier.
                *s = Subscription::default();
            } else if s.invalid {
                continue;
            }
            if s.events.len() >= RECOVERY_QUEUE.0
                || s.bytes + len > RECOVERY_QUEUE.1
                || len > MessageKind::Event.max()
            {
                s.events.clear();
                s.bytes = 0;
                s.invalid = true;
                let mut marker = event(i, self.sequence, "projection.invalidated", true);
                marker["fromRevision"] = json!(Revision(self.revision));
                marker["toRevision"] = json!(Revision(self.revision));
                s.events.push_back(marker);
            } else {
                s.events.push_back(v.clone());
                s.bytes += len
            }
        }
    }
    pub fn next(&mut self, id: &Uuid, i: &Identity) -> Option<Value> {
        let s = self.subs.get_mut(id)?;
        if let Some(rx) = &s.pending {
            let result = match rx.try_recv() {
                Ok(r) => r,
                Err(mpsc::TryRecvError::Empty) => return None,
                Err(_) => Err(ErrorCode::InternalError),
            };
            s.pending = None;
            match result {
                Ok(parts) => s.parts = parts,
                Err(code) => {
                    self.remove(id);
                    return Some(json!({"type":"bootstrap.failed","error":code}));
                }
            }
        }
        if let Some(v) = s.parts.pop_front() {
            return Some(v);
        }
        if let Some(v) = s.events.pop_front() {
            s.bytes = s.bytes.saturating_sub(canonical(&v).unwrap().len() + 128);
            if s.invalid {
                s.barrier = false
            }
            return Some(v);
        }
        if s.barrier {
            s.barrier = false;
            return Some(
                json!({"type":"bootstrap.barrier","sessionId":i.session_id,"sessionGeneration":i.session_generation,"sequence":Sequence(self.sequence)}),
            );
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::{Mode, Replica};
    #[test]
    fn concurrent_snapshot_and_recovery() {
        use crate::{
            connection::cases::{Fixture, document},
            project_session::Document,
        };
        let dir = Fixture::new();
        let p = dir.0.join("fixture.json");
        std::fs::write(&p, canonical(&document()).unwrap()).unwrap();
        let mut s = Stream {
            document: Document::open(p.to_str().unwrap(), None).unwrap(),
            ..Default::default()
        };
        let i = Identity::fresh();
        let id = crate::bootstrap::uuid();
        s.publish(&i, "project.saved");
        let req = UuidV7::from_parts(1790000000000, [2; 10]).unwrap();
        s.subscribe(&i, id.clone(), req.clone(), &[Scope::ProjectRead], vec![])
            .unwrap();
        assert_eq!(
            s.subscribe(&i, id.clone(), req.clone(), &[Scope::ProjectRead], vec![]),
            Err(ErrorCode::Busy)
        );
        for _ in 0..100 {
            s.publish(&i, "project.saved")
        }
        let mut b = Value::Null;
        let mut chunks = vec![];
        let mut end = None;
        let mut events = vec![];
        let deadline = Instant::now() + std::time::Duration::from_secs(3);
        let barrier = loop {
            assert!(Instant::now() < deadline);
            let Some(v) = s.next(&id, &i) else {
                std::thread::yield_now();
                continue;
            };
            match v["type"].as_str().unwrap() {
                "bootstrap.begin" => {
                    assert_eq!(v["sequence"], "1");
                    b = v
                }
                "bootstrap.chunk" => chunks.push(serde_json::from_value(v).unwrap()),
                "bootstrap.end" => end = Some(serde_json::from_value(v).unwrap()),
                "state.event" => {
                    assert!(end.is_some());
                    events.push(serde_json::from_value(v).unwrap())
                }
                "bootstrap.barrier" => break v,
                _ => panic!("unexpected stream message"),
            }
        };
        let mut r = Replica::new(i.session_id.clone(), i.session_generation);
        assert_eq!(events.len(), 100);
        assert_eq!(barrier["sequence"], "101");
        r.install(&b, &chunks, &end.unwrap(), &events, &barrier)
            .unwrap();
        assert!(r.can_submit());
        let mut beat = crate::project_session::heartbeat(&i, 101, 0, false);
        r.heartbeat(&beat);
        assert!(r.can_submit());
        s.publish(&i, "project.saved");
        beat["latestSequence"] = json!(Sequence(s.sequence));
        r.heartbeat(&beat);
        assert!(!r.can_submit());
        s.subs.get_mut(&id).unwrap().bytes = RECOVERY_QUEUE.1;
        s.publish(&i, "project.saved");
        assert_eq!(
            s.next(&id, &i).unwrap()["eventKind"],
            "projection.invalidated"
        );
    }
    #[test]
    fn recovery_order_limits_and_watchdog() {
        let i = Identity::fresh();
        let id = crate::bootstrap::uuid();
        let mut s = Stream::default();
        s.publish(&i, "project.saved");
        s.subs.insert(
            id.clone(),
            Subscription {
                barrier: true,
                ..Default::default()
            },
        );
        let mut r = Replica::new(i.session_id.clone(), i.session_generation);
        r.mode = Mode::Ready;
        let first: StateEvent =
            serde_json::from_value(event(&i, 1, "project.saved", false)).unwrap();
        assert!(r.apply(first.clone()).unwrap());
        assert!(!r.apply(first.clone()).unwrap());
        for _ in 0..100 {
            s.publish(&i, "project.saved")
        }
        for n in 2..=101 {
            let v = s.next(&id, &i).unwrap();
            assert_eq!(v["sequence"], json!(Sequence(n)));
            assert!(r.apply(serde_json::from_value(v).unwrap()).unwrap())
        }
        assert_eq!(s.next(&id, &i).unwrap()["sequence"], "101");
        let mut conflict = first.clone();
        conflict.event_kind = "history.changed".into();
        assert!(r.apply(conflict).is_err());
        assert!(!r.can_submit());
        assert!(r.timeout(Instant::now() + std::time::Duration::from_secs(15)));
        for _ in 0..1025 {
            s.publish(&i, "project.saved")
        }
        let v = s.next(&id, &i).unwrap();
        assert_eq!(v["eventKind"], "projection.invalidated");
        assert_eq!(v["requiresBootstrap"], true);
        assert!(s.next(&id, &i).is_none());
    }
    #[test]
    fn gap_reverse_and_revision() {
        let i = Identity::fresh();
        for (n, rev) in [(2, 0), (0, 0), (1, 1)] {
            let mut r = Replica::new(i.session_id.clone(), i.session_generation);
            r.mode = Mode::Ready;
            let mut v = event(&i, n, "project.saved", false);
            v["fromRevision"] = json!(Revision(rev));
            assert!(r.apply(serde_json::from_value(v).unwrap()).is_err());
            assert!(!r.can_submit());
        }
    }
}
