//! A ledger instance belongs to exactly one generation (or one engine owner for open).
use ErrorCode::*;
use montacut_protocol::*;
use std::{
    collections::{HashMap, VecDeque},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const RESERVE: usize = 256 * 1024;
struct Entry {
    issuer: Uuid,
    hash: String,
    result: Option<Vec<u8>>,
}
pub(crate) struct Ledger {
    entries: HashMap<UuidV7, Entry>,
    completed: VecDeque<(Instant, UuidV7)>,
    floor: u64,
    used: usize,
    limit: usize,
    bytes: usize,
    ttl: Duration,
}
impl Default for Ledger {
    fn default() -> Self {
        Self {
            entries: Default::default(),
            completed: Default::default(),
            floor: 0,
            used: 0,
            limit: LEDGER_ENTRIES,
            bytes: LEDGER_BYTES,
            ttl: Duration::from_secs(LEDGER_SECONDS.into()),
        }
    }
}
impl Ledger {
    #[cfg(test)]
    pub fn limited_to(count: usize) -> Self {
        Self {
            limit: count,
            ..Default::default()
        }
    }
    fn evict(&mut self) -> Check {
        let (_, id) = self.completed.pop_front().ok_or(Busy)?;
        let entry = self.entries.remove(&id).unwrap();
        self.used -= entry.result.unwrap().len();
        self.floor = self.floor.max(id.unix_ms() + 1);
        Ok(())
    }
    fn expire(&mut self, now: Instant) {
        while self
            .completed
            .front()
            .is_some_and(|(at, _)| now.duration_since(*at) >= self.ttl)
        {
            self.evict().unwrap();
        }
    }
    pub fn lookup(
        &mut self,
        id: &UuidV7,
        issuer: &Uuid,
        hash: Option<&str>,
    ) -> Check<Option<serde_json::Value>> {
        self.expire(Instant::now());
        if let Some(e) = self.entries.get(id) {
            if &e.issuer != issuer {
                return Err(PermissionDenied);
            }
            if hash.is_some_and(|h| h != e.hash) {
                return Err(CommandIdReused);
            }
            let bytes = e.result.as_ref().ok_or(CommandInProgress)?;
            return serde_json::from_slice(bytes)
                .map(Some)
                .map_err(|_| InternalError);
        }
        if id.unix_ms() < self.floor {
            return Err(CommandResultExpired);
        }
        Ok(None)
    }
    pub fn reserve(
        &mut self,
        id: &UuidV7,
        issuer: &Uuid,
        hash: &str,
    ) -> Check<Option<serde_json::Value>> {
        if let Some(result) = self.lookup(id, issuer, Some(hash))? {
            return Ok(Some(result));
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| InternalError)?
            .as_millis() as u64;
        if id.unix_ms() > now + 300_000 {
            return Err(InvalidArgument);
        }
        if self.limit == 0 || RESERVE > self.bytes {
            return Err(Busy);
        }
        // In-flight slots cannot be reclaimed, even after the completion TTL.
        let outstanding = self.entries.len() - self.completed.len();
        if outstanding >= self.limit || (outstanding + 1) * RESERVE > self.bytes {
            return Err(Busy);
        }
        while self.entries.len() >= self.limit || self.used + RESERVE > self.bytes {
            self.evict()?;
            if id.unix_ms() < self.floor {
                return Err(CommandResultExpired);
            }
        }
        self.used += RESERVE;
        self.entries.insert(
            id.clone(),
            Entry {
                issuer: issuer.clone(),
                hash: hash.into(),
                result: None,
            },
        );
        Ok(None)
    }
    pub fn finish_job(&mut self, id: &UuidV7, state: &str) {
        let Some(entry) = self.entries.get_mut(id) else {
            return;
        };
        let Some(bytes) = entry.result.as_mut() else {
            return;
        };
        let mut result: serde_json::Value = serde_json::from_slice(bytes).unwrap();
        result["affected"]["jobState"] = state.into();
        self.used -= bytes.len();
        *bytes = serde_json::to_vec(&result).unwrap();
        self.used += bytes.len();
    }
    pub fn cancel(&mut self, id: &UuidV7) {
        let e = self.entries.remove(id).unwrap();
        assert!(e.result.is_none());
        self.used -= RESERVE;
    }
    pub fn complete(&mut self, id: &UuidV7, result: &serde_json::Value) {
        // Only fixed summaries and bounded identifiers are emitted by the executor.
        let bytes = serde_json::to_vec(result).unwrap();
        assert!(bytes.len() <= RESERVE);
        self.used = self.used - RESERVE + bytes.len();
        self.entries.get_mut(id).unwrap().result = Some(bytes);
        self.completed.push_back((Instant::now(), id.clone()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn id(ms: u64, n: u8) -> UuidV7 {
        UuidV7::from_parts(ms, [n; 10]).unwrap()
    }
    #[test]
    fn reservation_and_reentrant_submission() {
        let mut l = Ledger {
            bytes: RESERVE,
            ..Default::default()
        };
        let who = crate::bootstrap::uuid();
        let cmd = id(1, 1);
        let mut runs = 0;
        let mut submit = |l: &mut Ledger| {
            if l.reserve(&cmd, &who, "hash")?.is_none() {
                runs += 1;
                assert_eq!(l.reserve(&cmd, &who, "hash"), Err(CommandInProgress));
                assert_eq!(l.lookup(&cmd, &who, None), Err(CommandInProgress));
                assert_eq!(l.reserve(&id(2, 1), &who, "hash"), Err(Busy));
                assert_eq!(l.used, RESERVE);
                l.complete(&cmd, &json!({"changed":true}));
            }
            Ok::<_, ErrorCode>(())
        };
        submit(&mut l).unwrap();
        submit(&mut l).unwrap();
        assert_eq!(runs, 1);
        assert!(l.used < RESERVE);
    }
    #[test]
    fn eviction_floor_and_retained_priority() {
        for (limit, bytes) in [(2, LEDGER_BYTES), (LEDGER_ENTRIES, RESERVE + 5)] {
            let mut l = Ledger {
                limit,
                bytes,
                ..Default::default()
            };
            let who = crate::bootstrap::uuid();
            let mut runs = 0;
            for key in [id(10, 1), id(10, 2), id(11, 3), id(10, 1), id(10, 4)] {
                match l.reserve(&key, &who, "h") {
                    Ok(None) => {
                        runs += 1;
                        l.complete(&key, &json!(true))
                    }
                    Err(CommandResultExpired) => (),
                    _ => panic!(),
                }
            }
            assert_eq!(runs, 3);
            assert_eq!(l.floor, 11);
            assert_eq!(l.lookup(&id(10, 1), &who, None), Err(CommandResultExpired));
            assert_eq!(l.lookup(&id(10, 2), &who, None), Ok(Some(json!(true))));
        }
    }
    #[test]
    fn ttl_and_capacity() {
        let mut l = Ledger::default();
        let who = crate::bootstrap::uuid();
        let key = id(1, 1);
        assert_eq!(l.ttl, Duration::from_secs(86400));
        l.reserve(&key, &who, "h").unwrap();
        l.complete(&key, &json!(false));
        let at = l.completed[0].0;
        l.expire(at + l.ttl - Duration::from_nanos(1));
        assert_eq!(l.entries.len(), 1);
        l.expire(at + l.ttl);
        assert_eq!(l.reserve(&key, &who, "h"), Err(CommandResultExpired));
        l.bytes = RESERVE - 1;
        assert_eq!(l.reserve(&id(2, 2), &who, "h"), Err(Busy));
        assert!(l.entries.is_empty());
    }
}
