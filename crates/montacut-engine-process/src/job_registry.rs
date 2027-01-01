//! All transitions and ledger writes belong to the same control-loop turn.
use crate::{
    bootstrap::uuid,
    command_ledger::Ledger,
    project_session::Document,
    render_job::{self, Output},
};
use ErrorCode::*;
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, VecDeque},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Phase {
    Queued,
    Running,
    Cancelling,
    Succeeded,
    Failed,
    Cancelled,
    Interrupted,
}
use Phase::*;
impl Phase {
    fn wire(self) -> &'static str {
        match self {
            Queued => "QUEUED",
            Running => "RUNNING",
            Cancelling => "CANCEL_REQUESTED",
            Succeeded => "SUCCEEDED",
            Failed => "FAILED",
            Cancelled => "CANCELLED",
            Interrupted => "INTERRUPTED",
        }
    }
    fn active(self) -> bool {
        matches!(self, Queued | Running | Cancelling)
    }
}
struct Job {
    id: Uuid,
    owner: Option<Uuid>,
    command: Option<UuidV7>,
    revision: u64,
    total: u64,
    done: u64,
    seq: u64,
    phase: Phase,
    output: Option<Output>,
    analysis: Option<crate::sound_alignment::Worker>,
    result: Value,
    error: Value,
    last: Instant,
    ended: Option<Instant>,
}
impl Job {
    fn summary(&self) -> Value {
        json!({"type":"job.progress","jobId":self.id,"jobSequence":Unsigned(self.seq),"jobKind":if self.analysis.is_some() {"analysis.sound_alignment"} else {"render.start"},
            "state":self.phase.wire(),"stage":self.phase.wire(),"completedUnits":Unsigned(self.done),
            "totalUnits":Unsigned(self.total),"progress":if self.total==0{None}else{Some(self.done as f64/self.total as f64)},
            "sourceRevision":Revision(self.revision),"cancellable":matches!(self.phase,Queued|Running),
            "estimatedRemainingMs":null,"resultRef":self.result,"error":self.error})
    }
    fn event(&mut self, now: Instant, phase: Phase) -> Option<Value> {
        if !self.phase.active() {
            return None;
        }
        if phase == self.phase
            && now.saturating_duration_since(self.last) < Duration::from_millis(100)
        {
            return None;
        }
        if phase == Cancelling
            && let Some(output) = &self.output
        {
            output.cancel();
        }
        if phase == Cancelling
            && let Some(worker) = &mut self.analysis
        {
            worker.cancel();
        }
        self.phase = phase;
        self.last = now;
        self.seq += 1;
        if !phase.active() {
            if let Some(mut output) = self.output.take()
                && output.clean().is_err()
            {
                if phase == Succeeded {
                    self.result["cleanupPending"] = json!(true)
                } else {
                    self.error = json!(StructuredError::for_code(SaveFailed, uuid()));
                    self.phase = Failed
                }
            }
            self.ended = Some(now)
        }
        Some(self.summary())
    }
    fn advance(&mut self, now: Instant) -> Option<Value> {
        if !self.phase.active() {
            return None;
        }
        if self.phase == Cancelling {
            if self
                .analysis
                .as_ref()
                .is_some_and(|worker| worker.running())
            {
                return None;
            }
            if self.output.as_ref().is_some_and(|o| o.preparing()) {
                return None;
            }
            return self.event(now, Cancelled);
        }
        if self.phase == Queued {
            return self.event(now, Running);
        }
        if let Some(worker) = &mut self.analysis {
            return match worker.poll() {
                Ok(None) => None,
                Ok(Some(result)) => {
                    self.result = result;
                    self.done = self.total;
                    self.event(now, Succeeded)
                }
                Err(code) => {
                    self.error = json!(StructuredError::for_code(code, uuid()));
                    self.event(now, Failed)
                }
            };
        }
        let out = self.output.as_mut()?;
        let step = out.prepare();
        self.done = out.completed();
        match step.and_then(|ready| {
            if ready {
                out.publish().map(Some)
            } else {
                Ok(None)
            }
        }) {
            Ok(None) => self.event(now, Running),
            Ok(Some(r)) => {
                self.result = r;
                self.event(now, Succeeded)
            }
            Err(e) => {
                self.error = json!(StructuredError::for_code(e, uuid()));
                self.event(now, Failed)
            }
        }
    }
}
struct Listener {
    client: Uuid,
    all: bool,
    queue: VecDeque<Value>,
}
pub(crate) struct Registry {
    root: PathBuf,
    entries: VecDeque<Job>,
    listeners: HashMap<Uuid, Listener>,
    next: Instant,
    limit: usize,
    ttl: Duration,
}
impl Default for Registry {
    fn default() -> Self {
        Self {
            // The journal root is the engine-owned runtime base, never a
            // path baked in at build time: the build machine's checkout
            // location must not decide where a shipped app writes.
            root: crate::runtime_dir::default_base().unwrap_or_default(),
            entries: Default::default(),
            listeners: Default::default(),
            next: Instant::now(),
            limit: 256,
            ttl: Duration::from_secs(86400),
        }
    }
}
impl Registry {
    pub fn recover(root: &Path) -> Self {
        let mut reg = Self::default();
        // Validate the path as supplied, before canonicalizing: a symlink
        // must not redirect journal recovery and writes elsewhere.
        if !crate::runtime_dir::is_private_dir(root) {
            reg.root.clear();
            return reg;
        }
        let Ok(root) = root.canonicalize() else {
            reg.root.clear();
            return reg;
        };
        reg.root = root;
        let now = Instant::now();
        for (id, clean, revision, total) in render_job::recover(&reg.root) {
            reg.entries.push_back(Job {
                id,
                owner: None,
                command: None,
                revision,
                total,
                done: 0,
                seq: 1,
                phase: Interrupted,
                analysis: None,
                output: None,
                result: Value::Null,
                error: json!({"code":"INTERRUPTED","temporaryCleaned":clean}),
                last: now,
                ended: Some(now),
            });
        }
        reg.trim(now);
        reg
    }
    pub fn reset(&mut self) {
        self.entries.retain(|j| j.phase == Interrupted);
        for l in self.listeners.values_mut() {
            l.queue.clear()
        }
    }
    pub fn listen(&mut self, connection: Uuid, client: Uuid, all: bool) {
        self.listeners.retain(|_, l| l.client != client);
        self.listeners.insert(
            connection,
            Listener {
                client,
                all,
                queue: Default::default(),
            },
        );
    }
    pub fn retain_live(&mut self, live: impl Fn(&Uuid) -> bool) {
        self.listeners.retain(|id, _| live(id))
    }
    pub fn forget(&mut self, id: &Uuid) {
        self.listeners.remove(id);
    }
    pub fn pop(&mut self, id: &Uuid) -> Option<Value> {
        self.listeners.get_mut(id)?.queue.pop_front()
    }
    fn emit(&mut self, index: usize, v: Value) {
        let j = &self.entries[index];
        for l in self.listeners.values_mut() {
            if !l.all && Some(&l.client) != j.owner.as_ref() {
                continue;
            }
            if j.phase == Running
                && j.done > 0
                && let Some(p) = l.queue.back_mut()
                && p["jobId"] == v["jobId"]
                && p["state"] == "RUNNING"
                && p["completedUnits"] != "0"
            {
                *p = v.clone();
                continue;
            }
            l.queue.push_back(v.clone())
        }
    }
    pub fn list(&self, user: &Uuid, all: bool, active: bool) -> Vec<Value> {
        self.entries
            .iter()
            .filter(|j| (!active || j.phase.active()) && (all || j.owner.as_ref() == Some(user)))
            .map(Job::summary)
            .collect()
    }
    pub fn query(&self, user: &Uuid, all: bool, v: &Value) -> Check<Value> {
        let req: UuidV7 = crate::auth::field(v, "requestId")?;
        let n = v.as_object().ok_or(InvalidArgument)?.len();
        match v["type"].as_str() {
            Some("job.list") if n == 2 => Ok(
                json!({"type":"job.list.result","requestId":req,"jobs":self.list(user,all,false)}),
            ),
            Some("job.get") if n == 3 => {
                let id: Uuid = crate::auth::field(v, "jobId")?;
                let job = self
                    .entries
                    .iter()
                    .find(|j| j.id == id && (all || j.owner.as_ref() == Some(user)))
                    .ok_or(JobNotFound)?;
                Ok(json!({"type":"job.get.result","requestId":req,"job":job.summary()}))
            }
            _ => Err(InvalidArgument),
        }
    }
    pub fn foreign(&self, args: &Object, user: &Uuid) -> bool {
        self.entries
            .iter()
            .any(|j| args.get("jobId") == Some(&json!(j.id)) && j.owner.as_ref() != Some(user))
    }
    fn render_args<'a>(c: &'a CommandEnvelope, doc: &Document) -> Check<(&'a str, u64)> {
        if c.args.len() != 1 {
            return Err(InvalidArgument);
        }
        let dest = c
            .args
            .get("destinationRef")
            .and_then(Value::as_str)
            .ok_or(InvalidArgument)?;
        let total = doc.raw["timeline"]["durationFrames"]
            .as_u64()
            .ok_or(InvalidArgument)?;
        Ok((dest, total))
    }
    pub fn plan_render(&self, c: &CommandEnvelope, doc: &Document) -> Check<Object> {
        let (dest, total) = Self::render_args(c, doc)?;
        Output::destination(&self.root, dest, total, None)?;
        crate::media::supported(&doc.raw)?;
        crate::media::validate_document(&doc.raw)?;
        Ok(Object::from_iter([(
            "totalUnits".into(),
            json!(Unsigned(total)),
        )]))
    }
    pub fn simulate(
        &self,
        doc: &mut Value,
        c: &CommandEnvelope,
    ) -> Result<crate::manual::Edit, crate::manual::Failure> {
        if c.kind != "alignment.apply" {
            return crate::manual::simulate(doc, c);
        }
        if c.args.len() != 1 {
            return Err(InvalidArgument.into());
        }
        let id: Uuid = serde_json::from_value(c.args.get("jobId").ok_or(InvalidArgument)?.clone())
            .map_err(|_| InvalidArgument)?;
        let job = self
            .entries
            .iter()
            .find(|j| j.id == id && j.owner.as_ref() == Some(&c.client_id) && j.analysis.is_some())
            .ok_or(JobNotFound)?;
        if Some(Revision(job.revision)) != c.base_revision {
            return Err(RevisionConflict.into());
        }
        if job.phase != Succeeded {
            return Err(CommandRejected.into());
        }
        let mut batch = c.clone();
        batch.kind = "command.batch".into();
        let key = json!(id);
        batch.args = crate::sound_alignment::commands(
            doc,
            &job.result,
            key.as_str().ok_or(InvalidArgument)?,
        )?;
        crate::manual::simulate(doc, &batch)
    }
    pub fn submit(
        &mut self,
        c: &CommandEnvelope,
        r: &mut CommandResult,
        doc: &Document,
        any: bool,
    ) -> Check {
        let now = Instant::now();
        if c.kind == "job.cancel" && c.args.len() != 1 {
            return Err(InvalidArgument);
        }
        let (id, state) = match c.kind.as_str() {
            "render.start" | "analysis.sound_alignment" => {
                if self.entries.iter().filter(|j| j.phase.active()).count() >= 5 {
                    return Err(Busy);
                }
                let rev = r.current_revision.ok_or(SessionNotOpen)?.0;
                if self.listeners.values().any(|l| l.queue.len() >= 512) {
                    return Err(Busy);
                }
                let id = uuid();
                let (output, analysis, total) = if c.kind == "analysis.sound_alignment" {
                    let plan = crate::sound_alignment::Plan::new(&doc.raw, &c.args)?;
                    (None, Some(crate::sound_alignment::Worker::new(plan)), 1)
                } else {
                    let (dest, total) = Self::render_args(c, doc)?;
                    let mut output = Output::bind(&self.root, &id, dest, total, rev, None)?;
                    output.freeze(Revision(rev), &doc.raw)?;
                    (Some(output), None, total)
                };
                self.entries.push_back(Job {
                    id: id.clone(),
                    owner: Some(c.client_id.clone()),
                    command: Some(c.command_id.clone()),
                    revision: rev,
                    total,
                    done: 0,
                    seq: 1,
                    phase: Queued,
                    analysis,
                    output,
                    result: Value::Null,
                    error: Value::Null,
                    last: now,
                    ended: None,
                });
                let i = self.entries.len() - 1;
                self.emit(i, self.entries[i].summary());
                (id, Queued)
            }
            "job.cancel" => {
                let id: Uuid =
                    serde_json::from_value(c.args.get("jobId").ok_or(InvalidArgument)?.clone())
                        .map_err(|_| InvalidArgument)?;
                self.cancel(&id, &c.client_id, any, now)?;
                (id, Cancelling)
            }
            _ => return Err(CapabilityUnavailable),
        };
        r.job_id = Some(id);
        r.outcome = Outcome::Committed;
        r.affected.insert("jobState".into(), json!(state.wire()));
        Ok(())
    }
    fn cancel(&mut self, id: &Uuid, who: &Uuid, any: bool, now: Instant) -> Check {
        let i = self
            .entries
            .iter()
            .position(|j| &j.id == id)
            .ok_or(JobNotFound)?;
        let j = &mut self.entries[i];
        if !any && j.owner.as_ref() != Some(who) {
            return Err(PermissionDenied);
        }
        if !j.phase.active() {
            return Err(JobNotCancellable);
        }
        if j.phase != Cancelling {
            let v = j.event(now, Cancelling).unwrap();
            self.emit(i, v)
        }
        Ok(())
    }
    pub fn abort_all(&mut self, now: Instant, ledger: &mut Ledger) {
        for i in 0..self.entries.len() {
            let j = &mut self.entries[i];
            if !j.phase.active() {
                continue;
            }
            if j.phase != Cancelling {
                let v = j.event(now, Cancelling).unwrap();
                self.emit(i, v);
            }
            let j = &mut self.entries[i];
            let v = j.event(now, Cancelled).unwrap();
            if let Some(cmd) = &j.command {
                ledger.finish_job(cmd, j.phase.wire())
            }
            self.emit(i, v)
        }
    }
    pub fn tick(&mut self, now: Instant, ledger: &mut Ledger) {
        if now < self.next {
            return;
        }
        self.next = now + Duration::from_millis(25);
        // Retire queued cancellations even while another job owns the writer.
        let mut taken = false;
        for i in 0..self.entries.len() {
            let j = &mut self.entries[i];
            if !j.phase.active() || (taken && j.phase != Cancelling) {
                continue;
            }
            taken |= j.phase != Cancelling
                || j.analysis.as_ref().is_some_and(|worker| worker.running())
                || j.output
                    .as_ref()
                    .is_some_and(|o| o.started() || o.preparing());
            if let Some(event) = j.advance(now) {
                if !j.phase.active()
                    && let Some(cmd) = &j.command
                {
                    ledger.finish_job(cmd, j.phase.wire())
                }
                self.emit(i, event)
            }
        }
        self.trim(now);
    }
    fn trim(&mut self, now: Instant) {
        self.entries.retain(|j| {
            j.ended
                .is_none_or(|t| now.saturating_duration_since(t) < self.ttl)
        });
        while self.entries.iter().filter(|j| j.ended.is_some()).count() > self.limit {
            let i = self
                .entries
                .iter()
                .enumerate()
                .filter_map(|(i, j)| Some((i, j.ended?)))
                .min_by_key(|x| x.1)
                .unwrap()
                .0;
            self.entries.remove(i);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::connection::{cases::*, tests::setup};
    use std::{
        fs,
        os::unix::fs::{PermissionsExt, symlink},
    };

    fn job(dir: &Fixture, frames: u64) -> Job {
        let id = uuid();
        let output = Output::bind(
            &dir.0,
            &id,
            dir.0.join("result").to_str().unwrap(),
            frames,
            104,
            None,
        )
        .unwrap();
        let mut output = output;
        let doc = json!({"mediaPipeline":"cpu-mp4-v1","timeline":{"frameRateNum":30,"frameRateDen":1,"durationFrames":frames,"width":1920,"height":1080},"media":[],"tracks":[],"clips":[],"effects":[],"subtitles":[]});
        output.freeze(Revision(104), &doc).unwrap();
        Job {
            id,
            owner: Some(uuid()),
            command: None,
            revision: 104,
            total: frames,
            done: 0,
            seq: 1,
            phase: Queued,
            analysis: None,
            output: Some(output),
            result: Value::Null,
            error: Value::Null,
            last: Instant::now(),
            ended: None,
        }
    }
    fn ready(j: &mut Job) {
        let output = j.output.as_mut().unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        while !output.prepare().unwrap() {
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(5));
        }
        j.done = output.completed();
    }
    #[test]
    fn progress_clock_and_terminal_retention() {
        let dir = Fixture::new();
        let mut j = job(&dir, 1024);
        let t = j.last;
        assert_eq!(j.advance(t).unwrap()["state"], "RUNNING");
        for i in 1..4 {
            assert!(
                j.event(t + Duration::from_millis(25 * i), Running)
                    .is_none()
            )
        }
        assert_eq!(
            j.event(t + Duration::from_millis(100), Running).unwrap()["jobSequence"],
            "3"
        );
        assert!(
            j.event(t + Duration::from_millis(101), Cancelling)
                .is_some()
        );
        assert_eq!(
            j.advance(t + Duration::from_millis(102)).unwrap()["state"],
            "CANCELLED"
        );
        assert!(j.event(t + Duration::from_secs(2), Succeeded).is_none());
        let mut reg = Registry {
            limit: 1,
            ttl: Duration::from_secs(1),
            ..Default::default()
        };
        reg.entries.push_back(j);
        let mut later = job(&dir, 1);
        later.event(t + Duration::from_millis(200), Cancelling);
        later.advance(t + Duration::from_millis(201));
        let id = later.id.clone();
        reg.entries.push_back(later);
        reg.entries.push_back(job(&dir, 1));
        reg.trim(t + Duration::from_millis(300));
        assert_eq!(reg.entries.len(), 2);
        assert_eq!(reg.entries[0].id, id);
        reg.trim(t + Duration::from_secs(2));
        assert_eq!(reg.entries.len(), 1);
        assert_eq!(reg.entries[0].phase, Queued);
    }
    #[test]
    fn publication_and_cancel_at_same_boundary() {
        let dir = Fixture::new();
        let mut ledger = Ledger::default();
        let mut reg = Registry::default();
        for i in 0..64 {
            let mut j = job(&dir, 1);
            let id = j.id.clone();
            let user = j.owner.clone().unwrap();
            let t = Instant::now();
            j.advance(t);
            ready(&mut j);
            assert_eq!(j.done, 1);
            let dest = dir.0.join("result");
            assert!(!dest.exists());
            reg.entries.push_back(j);
            reg.next = t;
            if i % 2 == 0 {
                reg.cancel(&id, &user, false, t).unwrap()
            }
            reg.tick(t, &mut ledger);
            assert_eq!(reg.cancel(&id, &user, false, t), Err(JobNotCancellable));
            let j = reg.entries.back_mut().unwrap();
            assert_eq!(j.phase, if i % 2 == 0 { Cancelled } else { Succeeded });
            assert_eq!(dest.exists(), j.phase == Succeeded);
            assert!(j.advance(t).is_none());
            if dest.exists() {
                assert_eq!(&fs::read(&dest).unwrap()[4..8], b"ftyp");
                fs::remove_file(dest).unwrap()
            }
        }
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 0)
    }
    #[test]
    fn concurrent_cancel_and_publish_keep_one_terminal_event() {
        use std::sync::{Barrier, Mutex};
        for _ in 0..32 {
            let dir = Fixture::new();
            let mut item = job(&dir, 1);
            let t = Instant::now();
            item.advance(t);
            ready(&mut item);
            let id = item.id.clone();
            let owner = item.owner.clone().unwrap();
            let connection = uuid();
            let mut reg = Registry {
                next: t,
                ..Default::default()
            };
            reg.listen(connection.clone(), owner.clone(), true);
            reg.entries.push_back(item);
            let lock = Mutex::new(reg);
            let go = Barrier::new(2);
            let decision = std::thread::scope(|scope| {
                let cancel = scope.spawn(|| {
                    go.wait();
                    lock.lock().unwrap().cancel(&id, &owner, false, t)
                });
                go.wait();
                lock.lock().unwrap().tick(t, &mut Ledger::default());
                cancel.join().unwrap()
            });
            let reg = lock.into_inner().unwrap();
            let phase = reg.entries[0].phase;
            assert_eq!(
                phase,
                if decision.is_ok() {
                    Cancelled
                } else {
                    assert_eq!(decision, Err(JobNotCancellable));
                    Succeeded
                }
            );
            assert_eq!(dir.0.join("result").is_file(), phase == Succeeded);
            assert_eq!(
                reg.listeners[&connection]
                    .queue
                    .iter()
                    .filter(|m| m["state"] == "SUCCEEDED" || m["state"] == "CANCELLED")
                    .count(),
                1
            );
        }
    }
    #[test]
    fn file_preemption_directory_swap_and_capacity() {
        let dir = Fixture::new();
        let p = dir.0.join("out");
        let bind = |n, space| Output::bind(&dir.0, &uuid(), p.to_str().unwrap(), n, 0, space);
        assert_eq!(bind(1, Some(0)).err(), Some(SaveFailed));
        assert_eq!(bind(65537, None).err(), Some(InvalidArgument));
        for bad in [
            "relative",
            "/",
            "/../bad",
            "bad\0leaf",
            "leaf/",
            "a//b",
            "a/../b",
            "missing/file",
            "a..b",
        ] {
            let path = if bad == "relative" {
                bad.into()
            } else {
                dir.0.join(bad)
            };
            assert!(Output::bind(&dir.0, &uuid(), path.to_str().unwrap(), 1, 0, None).is_err());
        }
        symlink("missing", &p).unwrap();
        assert!(bind(1, None).is_err());
        fs::remove_file(&p).unwrap();
        fs::create_dir(&p).unwrap();
        assert!(bind(1, None).is_err());
        let mut o = Output::bind(
            &dir.0,
            &uuid(),
            p.join("file").to_str().unwrap(),
            1,
            0,
            None,
        )
        .unwrap();
        let doc = json!({"mediaPipeline":"cpu-mp4-v1","timeline":{"frameRateNum":30,"frameRateDen":1,"durationFrames":1},"media":[],"tracks":[],"clips":[],"effects":[],"subtitles":[]});
        o.freeze(Revision(0), &doc).unwrap();
        while !o.prepare().unwrap() {
            std::thread::sleep(Duration::from_millis(5));
        }
        fs::rename(&p, dir.0.join("old")).unwrap();
        fs::create_dir(&p).unwrap();
        assert!(o.publish().is_err());
        drop(o);
        for d in [p.clone(), dir.0.join("old")] {
            assert_eq!(fs::read_dir(d).unwrap().count(), 0)
        }
        let mut j = job(&dir, 1);
        let t = j.last;
        j.advance(t);
        ready(&mut j);
        let dest = dir.0.join("result");
        fs::write(&dest, b"other").unwrap();
        assert_eq!(j.advance(t).unwrap()["state"], "FAILED");
        assert_eq!(fs::read(&dest).unwrap(), b"other");
        assert!(!j.error.to_string().contains(dir.0.to_str().unwrap()));
    }
    #[test]
    fn journal_lock_does_not_leak_into_child_encoder() {
        let dir = Fixture::new();
        let mut j = job(&dir, 512);
        let t = j.last;
        j.advance(t);
        j.advance(t);
        let mut child = std::process::Command::new("/bin/sleep")
            .arg("1")
            .spawn()
            .unwrap();
        j.output.take().unwrap().simulate_crash();
        let recovered = Registry::recover(&dir.0);
        let _ = child.kill();
        let _ = child.wait();
        assert_eq!(
            recovered.entries.len(),
            1,
            "encoder must not retain the parent's journal lock"
        );
        assert_eq!(recovered.entries[0].phase, Interrupted);
    }

    #[test]
    fn recovery_rejects_symlinked_state_dir() {
        let dir = Fixture::new();
        let link = dir.0.with_extension("link");
        symlink(&dir.0, &link).unwrap();
        assert!(Registry::recover(&link).root.as_os_str().is_empty());
        fs::remove_file(&link).unwrap();
        assert_eq!(Registry::recover(&dir.0).root, dir.0);
    }

    #[test]
    fn recovery_skips_live_locks_and_preserves_foreign_files() {
        let dir = Fixture::new();
        let mut j = job(&dir, 512);
        let t = j.last;
        j.advance(t);
        j.advance(t);
        assert!(Registry::recover(&dir.0).entries.is_empty());
        let mut saved = vec![];
        for e in fs::read_dir(&dir.0).unwrap().flatten() {
            assert_eq!(e.metadata().unwrap().permissions().mode() & 0o777, 0o600);
            if e.path().extension().unwrap() == "journal" {
                let data = fs::read_to_string(e.path()).unwrap();
                assert!(!data.contains('/') && !data.contains("result"));
            }
            saved.push(e.path());
        }
        assert_eq!(saved.len(), 2);
        let part = saved
            .iter()
            .find(|p| p.extension().unwrap() == "part")
            .unwrap();
        fs::rename(part, dir.0.join("held")).unwrap();
        fs::write(part, b"foreign").unwrap();
        let output = j.output.take().unwrap();
        output.simulate_crash();
        let recovered = Registry::recover(&dir.0);
        assert_eq!(recovered.entries[0].phase, Interrupted);
        assert_eq!(recovered.entries[0].revision, 104);
        assert_eq!(recovered.entries[0].error["temporaryCleaned"], false);
        assert_eq!(fs::read(part).unwrap(), b"foreign");
        fs::remove_file(part).unwrap();
        fs::rename(dir.0.join("held"), part).unwrap();
        let recovered = Registry::recover(&dir.0);
        assert_eq!(recovered.entries[0].error["temporaryCleaned"], true);
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 0);
    }
    #[test]
    fn ledger_after_eviction_and_adapter_parity() {
        let dir = Fixture::new();
        let (owner, state) = setup();
        let mut s = state.lock().unwrap();
        let mut h = owner.hello();
        h.optional_capabilities = vec![
            "job.progress.v1".parse().unwrap(),
            "job.cancel.v1".parse().unwrap(),
        ];
        owner.sign(&mut h);
        let (mut a, _) = s.login(h).unwrap();
        s.jobs = Registry::recover(&dir.0);
        let path = dir.0.join("input");
        let data = crate::connection::job_cases::render_document(&dir, 5);
        fs::write(&path, canonical(&data).unwrap()).unwrap();
        s.command(&mut a, open(&path)).unwrap();
        let command = |k: &str, args: Value| {
            json!({"type":"command.execute","protocolVersion":PROTOCOL_VERSION,
            "requestId":owner.hello().request_id,"commandId":owner.hello().request_id,"sessionId":owner.identity.session_id,
            "sessionGeneration":"2","clientId":owner.client_id,"source":"ui","baseRevision":Revision(0),"kind":k,"args":args})
        };
        let dest = dir.0.join("target");
        let cmd = command("render.start", json!({"destinationRef":dest}));
        for k in ["proxy.start", "job.get", "job.list"] {
            let mut bad = cmd.clone();
            bad["commandId"] = json!(owner.hello().request_id);
            bad["kind"] = json!(k);
            assert!(crate::recipe_adapter::execute(&mut s, &a, &bad).is_err());
            assert!(crate::recipe_adapter::plan(&s, &a, &bad).is_err());
            assert!(
                crate::http_adapter::route(&mut s, &a, "/api/command/execute", bad.clone())
                    .is_err()
            );
            let rpc = crate::mcp_adapter::call(
                &mut s,
                &a,
                &json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"command.execute","arguments":bad}}),
            );
            assert!(
                rpc["error"].is_object() || rpc["result"]["isError"] == true,
                "{rpc}"
            );
            let batch = command(
                "command.batch",
                json!({"commands":[{"kind":"track.mute","args":{"trackId":"t","muted":true}},{"kind":k,"args":{}}]}),
            );
            assert_eq!(s.dispatch(&a, &batch)["outcome"], "Rejected");
            if k == "proxy.start" {
                assert_eq!(
                    s.dispatch(&a, &bad)["error"]["code"],
                    json!(CapabilityUnavailable)
                )
            }
        }
        assert_eq!(s.stream.revision, 0);
        assert!(s.jobs.entries.is_empty());
        for kind in ["render.start", "job.cancel"] {
            let batch = command(
                "command.batch",
                json!({"commands":[{"kind":kind,"args":cmd["args"]}]}),
            );
            assert_eq!(s.dispatch(&a, &batch)["outcome"], "Rejected");
        }
        for field in ["effects", "subtitles"] {
            s.stream.document.as_mut().unwrap().raw[field] = json!([{"id":"unsupported"}]);
            let bad = command("render.start", cmd["args"].clone());
            assert_eq!(
                crate::recipe_adapter::plan(&s, &a, &bad),
                Err(CapabilityUnavailable)
            );
            assert_eq!(
                s.dispatch(&a, &bad)["error"]["code"],
                json!(CapabilityUnavailable)
            );
            s.stream.document.as_mut().unwrap().raw[field] = json!([]);
            assert!(s.jobs.entries.is_empty() && !dest.exists());
        }
        let plan = crate::recipe_adapter::plan(&s, &a, &cmd).unwrap();
        assert!(s.jobs.entries.is_empty() && !dest.exists());
        let r = crate::recipe_adapter::apply(&mut s, &a, plan).unwrap();
        let replay =
            crate::http_adapter::route(&mut s, &a, "/api/command/execute", cmd.clone()).unwrap();
        assert_eq!(replay["jobId"], r["jobId"]);
        assert_eq!(replay["replayed"], true);
        let rpc = crate::mcp_adapter::call(
            &mut s,
            &a,
            &json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"command.execute","arguments":cmd}}),
        );
        assert_eq!(rpc["result"]["structuredContent"]["jobId"], r["jobId"]);
        assert_eq!(s.jobs.entries.len(), 1);
        assert!(r["jobId"].is_string(), "{r}");
        let start = Instant::now();
        s.tick(start);
        s.tick(start + Duration::from_millis(30));
        let until = Instant::now() + Duration::from_secs(15);
        // No further tick can publish until the competing file is present.
        assert!(s.jobs.entries[0].output.as_ref().unwrap().started());
        fs::write(&dest, b"occupied").unwrap();
        s.jobs.limit = 0;
        while !s.jobs.entries.is_empty() {
            assert!(Instant::now() < until);
            s.jobs.next = start;
            s.tick(start);
            std::thread::sleep(Duration::from_millis(3));
        }
        assert!(s.jobs.entries.is_empty());
        let old = s.dispatch(&a, &cmd);
        assert_eq!(old["jobId"], r["jobId"]);
        assert_eq!(old["affected"]["jobState"], "FAILED");
        assert_eq!(fs::read(&dest).unwrap(), b"occupied");
        fs::remove_file(&dest).unwrap();
        let retry = command("render.start", cmd["args"].clone());
        assert_ne!(
            crate::http_adapter::route(&mut s, &a, "/api/command/execute", retry.clone()).unwrap()
                ["jobId"],
            r["jobId"]
        );
        while !s.jobs.entries.is_empty() {
            assert!(Instant::now() < until);
            s.jobs.next = start;
            s.tick(start);
            std::thread::sleep(Duration::from_millis(3));
        }
        assert_eq!(s.dispatch(&a, &retry)["affected"]["jobState"], "SUCCEEDED");
        assert!(dest.exists());
        let stored = s.dispatch(&a, &retry);
        assert!(stored["jobId"].is_string());
        let old_id: Uuid = serde_json::from_value(stored["jobId"].clone()).unwrap();
        assert_eq!(
            s.jobs.query(
                &a.id,
                true,
                &json!({"type":"job.get","requestId":owner.hello().request_id,"jobId":old_id})
            ),
            Err(JobNotFound)
        );
        assert_eq!(stored["replayed"], true);
    }

    #[test]
    fn cancel_after_real_encoder_writes_stops_before_publication() {
        let dir = Fixture::new();
        let mut j = job(&dir, 120);
        let deadline = Instant::now() + Duration::from_secs(10);
        while j.done == 0 {
            assert!(Instant::now() < deadline && j.phase.active());
            j.advance(Instant::now());
            std::thread::sleep(Duration::from_millis(3));
        }
        assert!(j.done < j.total);
        j.event(Instant::now(), Cancelling).unwrap();
        while j.phase.active() {
            assert!(Instant::now() < deadline);
            j.advance(Instant::now());
            std::thread::sleep(Duration::from_millis(3));
        }
        assert_eq!(j.phase, Cancelled);
        assert!(j.result.is_null());
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 0);
    }

    #[test]
    fn unavailable_source_never_publishes_a_placeholder() {
        let dir = Fixture::new();
        let mut job = job(&dir, 4);
        let mut doc = crate::connection::job_cases::render_document(&dir, 4);
        let output = job.output.as_mut().unwrap();
        doc["mediaPipeline"] = Value::Null;
        assert_eq!(
            output.freeze(Revision(104), &doc),
            Err(CapabilityUnavailable)
        );
        doc["mediaPipeline"] = json!("cpu-mp4-v1");
        output.freeze(Revision(104), &doc).unwrap();
        fs::remove_file(dir.0.join("source.mp4")).unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        while job.phase.active() {
            assert!(Instant::now() < deadline);
            job.advance(Instant::now());
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(job.phase, Failed);
        assert!(job.result.is_null());
        assert!(!job.summary().to_string().contains(dir.0.to_str().unwrap()));
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 0);
    }

    #[test]
    fn grace_and_shutdown_cancel_all_without_publication() {
        let fixture = Fixture::new();
        for queued in 0..5 {
            let mut reg = Registry::default();
            let mut first = job(&fixture, 4096);
            let now = Instant::now();
            first.advance(now);
            first.advance(now);
            let owner = first.owner.clone().unwrap();
            let connection = uuid();
            reg.listen(connection.clone(), owner, true);
            reg.entries.push_back(first);
            for _ in 0..queued {
                reg.entries.push_back(job(&fixture, 1))
            }
            reg.abort_all(now, &mut Ledger::default());
            assert_eq!(reg.entries.len(), queued + 1);
            assert!(reg.entries.iter().all(|j| j.phase == Cancelled));
            assert_eq!(reg.listeners[&connection].queue.len(), 2 * (queued + 1));
            assert_eq!(fs::read_dir(&fixture.0).unwrap().count(), 0);
        }
    }
    #[test]
    fn zero_frames_and_missing_negotiation() {
        let dir = Fixture::new();
        let (owner, state) = setup();
        let mut s = state.lock().unwrap();
        let (mut a, _) = s.login(owner.hello()).unwrap();
        s.jobs = Registry::recover(&dir.0);
        let path = dir.0.join("empty");
        let mut raw = document();
        raw["timeline"]["durationFrames"] = json!(0);
        raw["clips"] = json!([]);
        raw["effects"] = json!([]);
        raw["markers"] = json!([]);
        raw["subtitles"] = json!([]);
        fs::write(&path, canonical(&raw).unwrap()).unwrap();
        s.command(&mut a, open(&path)).unwrap();
        let body = json!({"type":"command.execute","protocolVersion":PROTOCOL_VERSION,
            "requestId":owner.hello().request_id,"commandId":owner.hello().request_id,"sessionId":owner.identity.session_id,
            "sessionGeneration":"2","clientId":owner.client_id,"source":"ui","baseRevision":Revision(0),"kind":"render.start","args":{"destinationRef":dir.0.join("zero")}});
        assert_eq!(
            s.dispatch(&a, &body)["error"]["code"],
            json!(CapabilityUnavailable)
        );
        assert!(s.jobs.entries.is_empty());
        a.jobs_enabled = true;
        let mut fresh = body;
        fresh["commandId"] = json!(owner.hello().request_id);
        assert_eq!(
            s.dispatch(&a, &fresh)["error"]["code"],
            json!(InvalidArgument)
        );
        assert!(s.jobs.entries.is_empty());
    }
    #[test]
    fn no_space_and_foreign_scope() {
        let dir = Fixture::new();
        let file = dir.0.join("result");
        assert_eq!(
            Output::bind(&dir.0, &uuid(), file.to_str().unwrap(), 4, 0, Some(0)).err(),
            Some(SaveFailed)
        );
        assert_eq!(
            Output::bind(&dir.0, &uuid(), file.to_str().unwrap(), 0, 0, None).err(),
            Some(InvalidArgument)
        );
        let mut reg = Registry::default();
        reg.entries.push_back(job(&dir, 1));
        let id = reg.entries[0].id.clone();
        let other = uuid();
        assert_eq!(
            reg.cancel(&id, &other, false, Instant::now()),
            Err(PermissionDenied)
        );
        assert_eq!(reg.entries[0].phase, Queued);
        assert!(reg.list(&other, false, false).is_empty());
        reg.cancel(&id, &other, true, Instant::now()).unwrap();
        reg.cancel(&id, &other, true, Instant::now()).unwrap();
        assert_eq!(reg.entries[0].seq, 2);
        reg.tick(Instant::now(), &mut Ledger::default());
        assert_eq!(reg.entries[0].seq, 3);
        assert_eq!(reg.entries[0].phase, Cancelled);
        assert!(!file.exists())
    }
}
