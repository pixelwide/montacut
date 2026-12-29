use ErrorCode::*;
use montacut_protocol::*;
use serde_json::Value;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const TTL: Duration = Duration::from_secs(600);
struct Plan {
    info: ReviewInfo,
    created: Instant,
    command: CommandEnvelope,
    media: Generation,
    size: usize,
}
#[derive(Default)]
pub struct Reviews(Vec<Plan>);
fn expires() -> String {
    let secs = (SystemTime::now() + TTL)
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs();
    let t = secs as libc::time_t;
    // SAFETY: gmtime_r initializes the provided tm on success.
    let mut out = std::mem::MaybeUninit::uninit();
    let d = unsafe {
        assert!(!libc::gmtime_r(&t, out.as_mut_ptr()).is_null());
        out.assume_init()
    };
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        1900 + d.tm_year,
        1 + d.tm_mon,
        d.tm_mday,
        d.tm_hour,
        d.tm_min,
        d.tm_sec
    )
}
impl Reviews {
    fn sweep(&mut self, now: Instant) {
        self.0
            .retain(|p| now.saturating_duration_since(p.created) < TTL);
    }
    pub fn hold(
        &mut self,
        c: &CommandEnvelope,
        r: &mut CommandResult,
        media: Generation,
        now: Instant,
    ) -> Check {
        self.sweep(now);
        let info = ReviewInfo {
            review_id: crate::bootstrap::uuid(),
            base_revision: r.current_revision.unwrap(),
            plan_hash: c.semantic_hash()?,
            summary: "Confirm short clip trim".into(),
            affected: r.affected.clone(),
            expires_at: expires(),
            required_scope: Scope::ProjectEdit,
        };
        let size = canonical(&(c, &info, media))?.len();
        if self.0.len() >= 128 || self.0.iter().map(|p| p.size).sum::<usize>() + size > 16 * MIB {
            return Err(Busy);
        }
        self.0.push(Plan {
            info: info.clone(),
            command: c.clone(),
            created: now,
            media,
            size,
        });
        r.review = Some(info);
        r.outcome = Outcome::ReviewPending;
        Ok(())
    }
    pub fn resolve(
        &mut self,
        c: &CommandEnvelope,
        media: Generation,
        now: Instant,
    ) -> Check<(usize, CommandEnvelope)> {
        self.sweep(now);
        let id: Uuid =
            serde_json::from_value(c.args.get("reviewId").cloned().unwrap_or(Value::Null))
                .map_err(|_| InvalidArgument)?;
        let hash = c
            .args
            .get("planHash")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .ok_or(InvalidArgument)?;
        if c.args.len() != 2 {
            return Err(InvalidArgument);
        }
        let i = self
            .0
            .iter()
            .position(|p| p.info.review_id == id)
            .ok_or(EntityNotFound)?;
        let p = &self.0[i];
        if p.command.client_id != c.client_id {
            return Err(PermissionDenied);
        }
        if p.info.plan_hash != hash {
            return Err(CommandRejected);
        }
        if c.base_revision != Some(p.info.base_revision) || media != p.media {
            return Err(RevisionConflict);
        }
        Ok((i, p.command.clone()))
    }
    pub fn consume(&mut self, i: usize) {
        self.0.swap_remove(i);
    }
}
#[cfg(test)]
impl Reviews {
    pub fn fill_bytes_for_test(&mut self) {
        self.0[0].size = 16 * MIB;
    }
    pub fn expire_for_test(&mut self) {
        self.sweep(Instant::now() + TTL);
    }
}
