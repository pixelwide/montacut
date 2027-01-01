//! All entry points run on the authenticated control loop. No yield between
//! reservation, final checks, document replacement, publication and completion.
use crate::{
    auth::{Active, State, field},
    bootstrap::uuid,
};
use ErrorCode::*;
use montacut_protocol::*;
use serde_json::{Value, json};

pub(crate) const ENABLED: [&str; 14] = [
    "session.bootstrap.v1",
    "project.save.v1",
    "session.events.v1",
    "command.execute.v1",
    "command.dedup.v1",
    "command.batch.v1",
    "history.undo_redo.v1",
    "preview.png.v1",
    "preview.shm_rgba8.v1",
    "schema.convert_copy.v1",
    "job.progress.v1",
    "job.cancel.v1",
    "analysis.sound_alignment.v1",
    "command.sound_alignment.v1",
];

fn problem(
    code: ErrorCode,
    rev: Option<Revision>,
    scope: Scope,
    path: Option<&str>,
) -> StructuredError {
    let mut e = StructuredError::for_code(code, uuid());
    e.current_revision = rev;
    e.field_path = path.map(str::to_owned);
    if code == PermissionDenied {
        e.details = Some(ErrorDetails {
            required_scope: Some(scope),
            actual: None,
            limit: None,
        });
    }
    if matches!(code, Busy | RateLimited) {
        e.retry_after_ms = Some(250)
    }
    e
}
pub(crate) fn failure(v: &Value, code: ErrorCode, scope: Scope) -> Value {
    json!({"type":"error","requestId":field::<UuidV7>(v,"requestId").ok(),
    "commandId":field::<UuidV7>(v,"commandId").ok(),"error":problem(code,None,scope,None)})
}
fn scope(kind: &str) -> Scope {
    match category(kind) {
        Ok(Category::Persistence) => Scope::ProjectSave,
        Ok(Category::Lifecycle) => Scope::ProjectLifecycle,
        Ok(Category::JobStart) if kind == "analysis.sound_alignment" => Scope::AnalysisRun,
        Ok(Category::JobStart) => Scope::RenderStart,
        Ok(Category::JobCancel) => Scope::JobCancelOwn,
        _ => Scope::ProjectEdit,
    }
}
// Check the whole batch before simulation so no non-owner can stage private paths.
fn has_media_add(kind: &str, args: &Object) -> bool {
    kind == "media.add"
        || (kind == "command.batch"
            && args
                .get("commands")
                .and_then(Value::as_array)
                .is_some_and(|commands| {
                    commands.iter().any(|c| {
                        c["kind"]
                            .as_str()
                            .zip(c["args"].as_object())
                            .is_some_and(|(kind, args)| has_media_add(kind, args))
                    })
                }))
}
fn replay(mut result: Value, request: &UuidV7, revision: u64) -> Value {
    result["requestId"] = json!(request);
    result["replayed"] = json!(true);
    result["currentRevision"] = json!(Revision(revision));
    if result["error"].is_object() {
        result["error"]["traceId"] = json!(uuid())
    }
    result
}
impl State {
    fn session_check(&self, id: Option<&Uuid>, generation: Option<Generation>) -> Check {
        if id.is_some() && id != Some(&self.identity.session_id) {
            return Err(SessionGone);
        }
        if self.stream.document.is_none() {
            return Err(SessionNotOpen);
        }
        if id.is_none() {
            return Err(InvalidArgument);
        }
        if generation != Some(self.identity.session_generation) {
            return Err(SessionGenerationMismatch);
        }
        Ok(())
    }
    pub(crate) fn authorize(&self, a: &Active, c: &CommandEnvelope) -> Check {
        use Category::*;
        if !self.valid(a) {
            return Err(AuthFailed);
        }
        let (role, scopes, owner) = self.authority(a);
        let source = match role {
            Role::OwnerUi => Source::Ui,
            Role::ToolEditor => Source::Tool,
            Role::AgentAi => Source::Ai,
            Role::McpBridge => Source::Mcp,
            Role::Observer => return Err(PermissionDenied),
        };
        if c.client_id != a.id || c.source != source {
            return Err(PermissionDenied);
        }
        if c.protocol_version != PROTOCOL_VERSION {
            return Err(ProtocolIncompatible);
        }
        let cat = category(&c.kind);
        let permitted = scopes.contains(&scope(&c.kind))
            || (cat == Ok(JobCancel) && scopes.contains(&Scope::JobCancelAny));
        if ((has_media_add(&c.kind, &c.args) || c.kind == "project.save_as")
            && role != Role::OwnerUi)
            || (cat == Ok(JobStart)
                && role == Role::McpBridge
                && !matches!(c.kind.as_str(), "render.start" | "analysis.sound_alignment"))
            || !permitted
            || (cat == Ok(History) && !scopes.contains(&Scope::HistoryWrite))
            || (!owner && self.stats.changes_blocked)
        {
            return Err(PermissionDenied);
        }
        self.session_check(c.session_id.as_ref(), c.session_generation)?;
        let cat = cat?;
        if matches!(cat, Query | Preview | SessionControl)
            || (cat != JobCancel && c.base_revision.is_none())
        {
            return Err(InvalidArgument);
        }
        Ok(())
    }
    pub(crate) fn dispatch(&mut self, a: &Active, v: &Value) -> Value {
        let Ok(c) = serde_json::from_value::<CommandEnvelope>(v.clone()) else {
            return failure(v, InvalidArgument, Scope::ProjectEdit);
        };
        let current = self
            .stream
            .document
            .as_ref()
            .map(|_| Revision(self.stream.revision));
        let mut result = CommandResult {
            request_id: c.request_id.clone(),
            command_id: c.command_id.clone(),
            session_id: current.map(|_| self.identity.session_id.clone()),
            session_generation: current.map(|_| self.identity.session_generation),
            base_revision: c.base_revision,
            current_revision: current,
            previous_revision: None,
            new_revision: None,
            sequence: None,
            changed: false,
            replayed: false,
            outcome: Outcome::Rejected,
            affected: Object::new(),
            created_ids: Object::new(),
            undo_unit_id: None,
            review: None,
            job_id: None,
            warnings: vec![],
            error: None,
        };
        match self.submit(a, &c, &mut result) {
            Ok(Some(old)) => return replay(old, &c.request_id, self.stream.revision),
            Ok(None) => (),
            Err(code) => {
                let path = (code == InvalidArgument).then(|| match category(&c.kind) {
                    _ if c.session_id.is_none() => "sessionId",
                    Err(_) | Ok(Category::Query | Category::Preview | Category::SessionControl) => {
                        "kind"
                    }
                    Ok(_) if c.base_revision.is_none() => "baseRevision",
                    _ => "commandId",
                });
                result.error = Some(problem(code, current, self.required(a, &c), path));
            }
        }
        debug_assert!(result.validate().is_ok());
        json!(result)
    }
    fn required(&self, a: &Active, c: &CommandEnvelope) -> Scope {
        if c.kind == "job.cancel" && self.jobs.foreign(&c.args, &a.id) {
            return Scope::JobCancelAny;
        }
        if category(&c.kind) == Ok(Category::History)
            && self.authority(a).1.contains(&Scope::ProjectEdit)
        {
            Scope::HistoryWrite
        } else {
            scope(&c.kind)
        }
    }
    fn reserve_command(&mut self, a: &Active, c: &CommandEnvelope) -> Check<Option<Value>> {
        self.authorize(a, c)?;
        // Batch validation runs on the private candidate. Invalid args also
        // need a stable fingerprint so their definitive refusal can be replayed.
        let hash = c.semantic_hash().or_else(|_| {
            digest(&json!({
                "sessionId":c.session_id,
                "sessionGeneration":c.session_generation,
                "clientId":c.client_id,
                "baseRevision":c.base_revision,
                "kind":c.kind,
                "args":c.args,
                "expectedMediaGeneration":c.expected_media_generation
            }))
        })?;
        self.commands.reserve(&c.command_id, &a.id, &hash)
    }
    fn submit(
        &mut self,
        a: &Active,
        c: &CommandEnvelope,
        r: &mut CommandResult,
    ) -> Check<Option<Value>> {
        if let Some(old) = self.reserve_command(a, c)? {
            return Ok(Some(old));
        }
        if let Err(code) = self.authorize(a, c) {
            self.commands.cancel(&c.command_id);
            return Err(code);
        }
        let result = match category(&c.kind) {
            Ok(Category::JobStart | Category::JobCancel) => self.submit_job(a, c, r),
            // Reserved batch kinds must pass the same availability check as
            // the adapters before we evaluate document preconditions.
            Ok(Category::Batch) if !crate::public_boundary::KINDS.contains(&c.kind.as_str()) => {
                Err(CapabilityUnavailable)
            }
            _ => self.commit(c, r),
        };
        if let Err(code) = result {
            r.affected.clear();
            let path = match code {
                InvalidArgument => Some("args"),
                RevisionConflict if c.base_revision == r.current_revision => {
                    Some("expectedMediaGeneration")
                }
                RevisionConflict => Some("baseRevision"),
                _ => None,
            };
            let required = self.required(a, c);
            r.error = Some(problem(code, r.current_revision, required, path));
        }
        self.commands.complete(&c.command_id, &json!(r));
        Ok(None)
    }
    fn submit_job(&mut self, a: &Active, c: &CommandEnvelope, r: &mut CommandResult) -> Check {
        if !matches!(
            c.kind.as_str(),
            "render.start" | "analysis.sound_alignment" | "job.cancel"
        ) {
            return Err(CapabilityUnavailable);
        }
        if !a.jobs_enabled {
            return Err(CapabilityUnavailable);
        }
        let doc = self.stream.document.as_ref().ok_or(SessionNotOpen)?;
        if c.kind != "job.cancel" && c.base_revision != r.current_revision
            || c.expected_media_generation
                .is_some_and(|g| g != doc.media_generation())
        {
            return Err(RevisionConflict);
        }
        let any = self.authority(a).1.contains(&Scope::JobCancelAny);
        self.jobs.submit(c, r, doc, any)
    }
    fn commit(&mut self, c: &CommandEnvelope, r: &mut CommandResult) -> Check {
        if matches!(c.kind.as_str(), "project.save" | "project.save_as") {
            if c.base_revision.is_some_and(|b| b.0 != self.stream.revision) {
                return Err(RevisionConflict);
            }
            let destination = if c.kind == "project.save_as" {
                if c.args.len() != 1 {
                    return Err(InvalidArgument);
                }
                Some(
                    c.args
                        .get("path")
                        .and_then(Value::as_str)
                        .filter(|s| s.starts_with('/') && !s.chars().any(char::is_control))
                        .ok_or(InvalidArgument)?,
                )
            } else {
                if !c.args.is_empty() {
                    return Err(InvalidArgument);
                }
                None
            };
            {
                let doc = self.stream.document.as_mut().ok_or(SessionNotOpen)?;
                if c.expected_media_generation
                    .is_some_and(|g| g != doc.media_generation())
                {
                    return Err(RevisionConflict);
                }
                if let Some(path) = destination {
                    doc.save_as(std::path::Path::new(path))?;
                } else {
                    doc.save()?;
                }
                std::sync::Arc::make_mut(&mut doc.view).0[0]["dirty"] = json!(false);
            }
            self.stream.publish(&self.identity, "project.saved");
            r.outcome = Outcome::Committed;
            r.changed = false;
            r.current_revision = Some(Revision(self.stream.revision));
            return Ok(());
        }
        let doc = self.stream.document.as_mut().ok_or(SessionNotOpen)?;
        if c.base_revision.is_some_and(|b| b.0 != self.stream.revision)
            || c.expected_media_generation
                .is_some_and(|g| g != doc.media_generation())
        {
            return Err(RevisionConflict);
        }

        use crate::{manual, projection::Projection};
        let now = std::time::Instant::now();
        let media = doc.media_generation();
        let history = &mut self.stream.history;
        let next;
        let mut approved = None;
        let mut view;
        if matches!(c.kind.as_str(), "history.undo" | "history.redo") {
            if !c.args.is_empty() {
                r.error = Some(problem(
                    InvalidArgument,
                    r.current_revision,
                    Scope::HistoryWrite,
                    Some("args"),
                ));
                return Ok(());
            }
            // Validate the replacement before moving either stack.
            (next, view) = history.restore(c.kind == "history.undo", r)?;
        } else {
            let original;
            let plan = if c.kind == "review.apply" {
                let (index, cmd) = match self.stream.reviews.resolve(c, media, now) {
                    Ok(plan) => plan,
                    Err(code) => {
                        let path = match code {
                            RevisionConflict => Some("baseRevision"),
                            CommandRejected => Some("args.planHash"),
                            EntityNotFound => Some("args.reviewId"),
                            InvalidArgument => Some("args"),
                            _ => None,
                        };
                        r.error = Some(problem(code, r.current_revision, Scope::ProjectEdit, path));
                        return Ok(());
                    }
                };
                approved = Some(index);
                original = cmd;
                &original
            } else {
                c
            };
            let mut candidate = doc.raw.clone();
            let edit = match self.jobs.simulate(&mut candidate, plan) {
                Ok(edit) => edit,
                Err(manual::Failure(code, path, index)) => {
                    let mut e = problem(code, r.current_revision, scope(&c.kind), Some(&path));
                    e.failed_index = index;
                    r.error = Some(e);
                    return Ok(());
                }
            };
            manual::restore_defaults(&doc.raw, &mut candidate);
            view = Projection::new(&candidate)?;
            // Pending replies carry the impact both at top level and in review.
            let impact = canonical(&edit.affected)?.len();
            if impact + canonical(&edit.created)?.len() > 240 * 1024
                || (edit.flash && approved.is_none() && impact > 120 * 1024)
            {
                return Err(MessageTooLarge);
            }
            if canonical(&candidate)?.len() > BOOTSTRAP_BYTES {
                return Err(BootstrapTooLarge);
            }
            r.affected = edit.affected;
            if candidate == doc.raw {
                r.outcome = Outcome::Committed;
                return Ok(());
            }
            if edit.flash && approved.is_none() {
                let pending = self.stream.reviews.hold(c, r, media, now);
                if pending.is_err() {
                    r.affected.clear();
                }
                return pending;
            }
            next = candidate;
            if c.kind == "alignment.apply" {
                history.ensure_undoable(&doc.raw, &next)?;
            }
            history.record(&mut doc.raw, &next, r)?;
            r.created_ids = edit.created;
            if let Some(i) = approved {
                self.stream.reviews.consume(i);
            }
        }
        view.0[0]["dirty"] = json!(doc.is_dirty(&next)?);
        let flags = history.flags();
        let row = view
            .0
            .iter_mut()
            .find(|row| row["kind"] == "history")
            .unwrap();
        row["canUndo"] = flags["canUndo"].clone();
        row["canRedo"] = flags["canRedo"].clone();
        doc.raw = next;
        let previous_view = std::mem::replace(&mut doc.view, std::sync::Arc::new(view));
        r.outcome = Outcome::Committed;
        r.changed = true;
        r.previous_revision = r.current_revision;
        self.stream
            .changed(&self.identity, c, &r.affected, &previous_view);
        r.new_revision = Some(Revision(self.stream.revision));
        r.current_revision = r.new_revision;
        r.sequence = Some(Sequence(self.stream.sequence));
        Ok(())
    }
    pub(crate) fn status(&mut self, a: &Active, v: &Value) -> Value {
        let mut read = || -> Check<Value> {
            if !self.authority(a).1.contains(&Scope::ProjectRead) {
                return Err(PermissionDenied);
            }
            if v.as_object().unwrap().len() != 5 {
                return Err(InvalidArgument);
            }
            let request: UuidV7 = field(v, "requestId")?;
            let id: UuidV7 = field(v, "commandId")?;
            self.session_check(
                Some(&field(v, "sessionId")?),
                Some(field(v, "sessionGeneration")?),
            )?;
            let old = self
                .commands
                .lookup(&id, &a.id, None)?
                .ok_or(CommandResultUnknown)?;
            Ok(replay(old, &request, self.stream.revision))
        };
        read().unwrap_or_else(|code| failure(v, code, Scope::ProjectRead))
    }
    pub(crate) fn open_once(&mut self, a: &mut Active, v: &Value) -> Value {
        let mut run = || -> Check<Value> {
            let (_, scopes, owner) = self.authority(a);
            if !owner || !scopes.contains(&Scope::ProjectLifecycle) {
                return Err(PermissionDenied);
            }
            let request: UuidV7 = field(v, "requestId")?;
            let id: UuidV7 = field(v, "commandId")?;
            if v.as_object().unwrap().len() != 4 {
                return Err(InvalidArgument);
            }
            let hash = sha256(v["path"].as_str().ok_or(InvalidArgument)?.as_bytes());
            if let Some(mut old) = self.opens.reserve(&id, &a.id, &hash)? {
                if old["type"] == "project.opened"
                    && old["sessionGeneration"] != json!(self.identity.session_generation)
                {
                    return Err(CommandResultExpired);
                }
                old["requestId"] = json!(request);
                old["replayed"] = json!(true);
                if old["error"].is_object() {
                    old["error"]["traceId"] = json!(uuid())
                }
                return Ok(old);
            }
            let mut plain = v.clone();
            plain.as_object_mut().unwrap().remove("commandId");
            let mut reply = self
                .command(a, plain)
                .unwrap_or_else(|code| failure(v, code, Scope::ProjectLifecycle));
            reply["commandId"] = json!(id);
            reply["replayed"] = json!(false);
            // Oversized project metadata is available through the snapshot.
            // Keep the summary bounded even with a very large schema-valid ID.
            if reply["projectId"]
                .as_str()
                .is_some_and(|id| id.len() > 4096)
            {
                reply["projectId"] = Value::Null;
            }
            self.opens.complete(&id, &reply);
            Ok(reply)
        };
        run().unwrap_or_else(|code| failure(v, code, Scope::ProjectLifecycle))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::connection::{cases::*, tests::setup};
    use std::os::unix::fs::MetadataExt;

    #[test]
    fn save_dirty_history_and_replay() {
        let (owner, state) = setup();
        let mut s = state.lock().unwrap();
        let (mut a, _) = s.login(owner.hello()).unwrap();
        let fixture = Fixture::new();
        let path = fixture.0.join("save.json");
        std::fs::write(&path, canonical(&document()).unwrap()).unwrap();
        s.command(&mut a, open(&path)).unwrap();
        let request = owner.hello().request_id;
        let session_id = s.identity.session_id.clone();
        let session_generation = s.identity.session_generation;
        let client_id = owner.client_id.clone();
        let command = |n: u64, kind: &str, args: Value, revision: u64| {
            json!({"type":"command.execute","protocolVersion":PROTOCOL_VERSION,
                "requestId":request,"commandId":UuidV7::from_parts(1790000000000+n,[n as u8;10]).unwrap(),
                "sessionId":session_id,"sessionGeneration":session_generation,
                "clientId":client_id,"source":"ui","baseRevision":Revision(revision),
                "kind":kind,"args":args})
        };
        let edit = command(1, "track.mute", json!({"trackId":"t","muted":true}), 0);
        assert_eq!(s.dispatch(&a, &edit)["changed"], true);
        assert_eq!(s.stream.document.as_ref().unwrap().view.0[0]["dirty"], true);
        let save = command(2, "project.save", json!({}), 1);
        let saved = s.dispatch(&a, &save);
        assert_eq!(saved["outcome"], "Committed");
        assert_eq!(saved["changed"], false);
        assert_eq!(saved["newRevision"], Value::Null);
        assert_eq!(s.stream.revision, 1);
        let disk: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(disk["tracks"][0]["mute"], true);
        let doc = s.stream.document.as_ref().unwrap();
        assert_eq!(doc.view.0[0]["dirty"], false);
        assert_eq!(
            s.stream.history.flags(),
            json!({"canUndo":true,"canRedo":false})
        );
        let inode_before = std::fs::metadata(&path).unwrap().ino();
        assert_eq!(s.dispatch(&a, &save)["replayed"], true);
        assert_eq!(std::fs::metadata(&path).unwrap().ino(), inode_before);
        let undo = command(3, "history.undo", json!({}), 1);
        assert_eq!(s.dispatch(&a, &undo)["changed"], true);
        assert_eq!(s.stream.document.as_ref().unwrap().view.0[0]["dirty"], true);
        assert_eq!(
            s.stream.history.flags(),
            json!({"canUndo":false,"canRedo":true})
        );
        let redo = command(4, "history.redo", json!({}), 2);
        assert_eq!(s.dispatch(&a, &redo)["changed"], true);
        assert_eq!(
            s.stream.document.as_ref().unwrap().view.0[0]["dirty"],
            false
        );
        assert_eq!(
            s.stream.history.flags(),
            json!({"canUndo":true,"canRedo":false})
        );
        let inode_saved = std::fs::metadata(&path).unwrap().ino();
        let save_again = command(5, "project.save", json!({}), 3);
        assert_eq!(s.dispatch(&a, &save_again)["outcome"], "Committed");
        assert_ne!(std::fs::metadata(&path).unwrap().ino(), inode_saved);
        let bad = command(6, "project.save", json!({"destinationRef":"relative"}), 3);
        assert_eq!(
            s.dispatch(&a, &bad)["error"]["code"],
            json!(InvalidArgument)
        );
        assert_eq!(
            s.stream.document.as_ref().unwrap().view.0[0]["dirty"],
            false
        );
        assert_eq!(
            s.stream.history.flags(),
            json!({"canUndo":true,"canRedo":false})
        );
    }

    #[test]
    fn history_eviction_and_review_clock() {
        let (owner, state) = setup();
        let mut s = state.lock().unwrap();
        let (mut a, _) = s.login(owner.hello()).unwrap();
        let fixture = Fixture::new();
        let path = fixture.0.join("sample");
        let mut data = document();
        data["clips"][0]["durationFrames"] = json!(4);
        std::fs::write(&path, canonical(&data).unwrap()).unwrap();
        s.command(&mut a, open(&path)).unwrap();
        let command = |n: u64, k: &str, args: Value| {
            json!({"type":"command.execute","protocolVersion":PROTOCOL_VERSION,
        "requestId":owner.hello().request_id,"commandId":owner.hello().request_id,"sessionId":owner.identity.session_id,
        "sessionGeneration":"2","clientId":owner.client_id,"source":"ui","baseRevision":Revision(n),"kind":k,"args":args})
        };
        s.stream.history.set_limits(2, 64 * MIB);
        for n in 0..3 {
            assert_eq!(
                s.dispatch(
                    &a,
                    &command(n, "track.mute", json!({"trackId":"t","muted":n%2==0}))
                )["changed"],
                true
            );
        }
        for n in 3..5 {
            assert_eq!(
                s.dispatch(&a, &command(n, "history.undo", json!({})))["changed"],
                true
            );
        }
        assert_eq!(
            s.dispatch(&a, &command(5, "history.undo", json!({})))["error"]["code"],
            json!(CommandRejected)
        );
        s.stream.history.set_limits(128, 1);
        assert_eq!(
            s.dispatch(
                &a,
                &command(5, "track.mute", json!({"trackId":"t","muted":false}))
            )["changed"],
            true
        );
        assert_eq!(
            s.stream.history.flags(),
            json!({"canUndo":false,"canRedo":false})
        );
        // A refusal written by a previous executor version must win over
        // the now-enabled registry, even when the new command would succeed.
        let old: CommandEnvelope =
            serde_json::from_value(command(6, "track.add", json!({"trackId":"past"}))).unwrap();
        s.reserve_command(&a, &old).unwrap();
        let mut refused = s.dispatch(&a, &command(6, "clip.roll", json!({})));
        refused["commandId"] = json!(old.command_id);
        s.commands.complete(&old.command_id, &refused);
        let replay = s.dispatch(&a, &json!(old));
        assert_eq!(replay["replayed"], true);
        assert_eq!(replay["error"]["code"], json!(CapabilityUnavailable));
        let trim = || {
            command(
                6,
                "clip.trim_edge",
                json!({"clipId":"c","edge":"end","deltaFrames":"-2"}),
            )
        };
        let first = trim();
        let p = s.dispatch(&a, &first);
        for _ in 1..128 {
            assert_eq!(s.dispatch(&a, &trim())["outcome"], "ReviewPending");
        }
        let overflow = trim();
        let busy = s.dispatch(&a, &overflow);
        assert_eq!(busy["error"]["code"], json!(Busy));
        assert!(busy["error"]["retryAfterMs"].is_number());
        assert_eq!(s.dispatch(&a, &overflow)["replayed"], true);
        s.stream.reviews.expire_for_test();
        assert_eq!(s.dispatch(&a, &first)["review"], p["review"]);
        let apply = command(
            6,
            "review.apply",
            json!({"reviewId":p["review"]["reviewId"],"planHash":p["review"]["planHash"]}),
        );
        assert_eq!(
            s.dispatch(&a, &apply)["error"]["code"],
            json!(EntityNotFound)
        );
        assert_eq!(s.dispatch(&a, &trim())["outcome"], "ReviewPending");
        s.stream.reviews.fill_bytes_for_test();
        assert_eq!(s.dispatch(&a, &trim())["error"]["code"], json!(Busy));
        assert_eq!(s.stream.revision, 6);
    }
    #[test]
    fn reservation_visible_to_execute_and_status() {
        let (access, state) = setup();
        let mut s = state.lock().unwrap();
        let (mut a, _) = s.login(access.hello()).unwrap();
        let dir = Fixture::new();
        let path = dir.0.join("fixture");
        std::fs::write(&path, canonical(&document()).unwrap()).unwrap();
        s.command(&mut a, open(&path)).unwrap();
        let request = access.hello().request_id;
        let id = access.hello().request_id;
        let cmd = json!({"type":"command.execute","protocolVersion":PROTOCOL_VERSION,
    "requestId":request,"commandId":id,"sessionId":s.identity.session_id,
    "sessionGeneration":s.identity.session_generation,"clientId":access.client_id,
    "source":"ui","baseRevision":"0","kind":"track.mute","args":{"trackId":"t","muted":true}});
        let parsed: CommandEnvelope = serde_json::from_value(cmd.clone()).unwrap();
        assert!(s.reserve_command(&a, &parsed).unwrap().is_none());
        let q = json!({"type":"command.status","requestId":request,"commandId":id,
    "sessionId":s.identity.session_id,"sessionGeneration":s.identity.session_generation});
        for reply in [s.dispatch(&a, &cmd), s.status(&a, &q)] {
            let error: StructuredError = serde_json::from_value(reply["error"].clone()).unwrap();
            assert_eq!(error.code, CommandInProgress);
            assert_eq!(
                (error.retryable, error.recovery),
                CommandInProgress.defaults()
            );
        }
        assert_eq!(s.stream.revision, 0);
        s.commands.cancel(&id);
        assert_eq!(s.dispatch(&a, &cmd)["changed"], true);
        assert_eq!(s.dispatch(&a, &cmd)["replayed"], true);
        assert_eq!(s.stream.revision, 1);
        s.commands = crate::command_ledger::Ledger::limited_to(1);
        let mut old = cmd.clone();
        old["baseRevision"] = json!("1");
        old["commandId"] = json!(UuidV7::from_parts(10, [1; 10]).unwrap());
        old["args"]["muted"] = json!(false);
        assert_eq!(s.dispatch(&a, &old)["newRevision"], "2");
        let mut more = old.clone();
        more["commandId"] = json!(UuidV7::from_parts(11, [2; 10]).unwrap());
        more["baseRevision"] = json!("2");
        assert_eq!(s.dispatch(&a, &more)["changed"], false);
        let mut expired = q;
        expired["commandId"] = old["commandId"].clone();
        assert_eq!(
            s.status(&a, &expired)["error"]["code"],
            json!(CommandResultExpired)
        );
        assert_eq!(
            s.dispatch(&a, &old)["error"]["code"],
            json!(CommandResultExpired)
        );
        old["commandId"] = json!(UuidV7::from_parts(10, [9; 10]).unwrap());
        assert_eq!(
            s.dispatch(&a, &old)["error"]["code"],
            json!(CommandResultExpired)
        );
        assert_eq!(s.stream.revision, 2);
    }
}
