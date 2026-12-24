//! AI review host: review modes, per-clip score/reason storage, hash cache lookup
//! and mode-dependent token estimation.
//!
//! Self-contained module (no core/store coupling): it only depends on `serde`
//! and `sha2`, matching the host-file conventions of `review_host.rs`.
//! Registration in `lib.rs` is a follow-up unit and intentionally not done here.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const AI_REVIEW_SCHEMA: &str = "montacut-ai-review/0.1.0";

/// Review mode chosen by the user.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AiReviewMode {
    /// Send full frames/payloads to the model.
    #[serde(rename = "full-ai", alias = "full", alias = "full_ai", alias = "thorough")]
    Full,
    /// Send compact summaries/thumbnails only.
    #[serde(rename = "token-saver", alias = "token_saver", alias = "standard")]
    TokenSaver,
    /// Never call the network; local heuristics only.
    #[serde(rename = "local-only", alias = "local", alias = "local_only", alias = "off")]
    Local,
}

impl Default for AiReviewMode {
    fn default() -> Self {
        AiReviewMode::TokenSaver
    }
}

impl AiReviewMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            AiReviewMode::Full => "full-ai",
            AiReviewMode::TokenSaver => "token-saver",
            AiReviewMode::Local => "local-only",
        }
    }

    pub fn is_network_allowed(&self) -> bool {
        !matches!(self, AiReviewMode::Local)
    }
}

/// Per-clip review result: a 0..=100 score plus a short reason.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ClipReview {
    pub clip_id: String,
    pub score: u8,
    pub reason: String,
    /// Hash of the analyzed clip payload; drives cache lookup.
    pub payload_hash: String,
    pub mode: AiReviewMode,
}

impl ClipReview {
    pub fn new(
        clip_id: impl Into<String>,
        score: u8,
        reason: impl Into<String>,
        payload_hash: impl Into<String>,
        mode: AiReviewMode,
    ) -> Self {
        Self {
            clip_id: clip_id.into(),
            score: score.min(100),
            reason: reason.into(),
            payload_hash: payload_hash.into(),
            mode,
        }
    }

    pub fn is_passing(&self, threshold: u8) -> bool {
        self.score >= threshold.min(100)
    }
}

/// Sidecar-like store for per-clip reviews keyed by `clip_id`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct AiReviewStore {
    pub schema: String,
    pub reviews: BTreeMap<String, ClipReview>,
}

impl AiReviewStore {
    pub fn new() -> Self {
        Self {
            schema: AI_REVIEW_SCHEMA.to_string(),
            reviews: BTreeMap::new(),
        }
    }

    pub fn insert(&mut self, review: ClipReview) {
        self.reviews.insert(review.clip_id.clone(), review);
    }

    pub fn get(&self, clip_id: &str) -> Option<&ClipReview> {
        self.reviews.get(clip_id)
    }

    pub fn len(&self) -> usize {
        self.reviews.len()
    }

    pub fn is_empty(&self) -> bool {
        self.reviews.is_empty()
    }

    /// Average score over all stored clips, or `None` when empty.
    pub fn average_score(&self) -> Option<f32> {
        if self.reviews.is_empty() {
            return None;
        }
        let sum: u32 = self.reviews.values().map(|r| r.score as u32).sum();
        Some(sum as f32 / self.reviews.len() as f32)
    }

    /// Cache lookup: returns the stored review for `clip_id` only when both its
    /// payload hash and review mode match. A mismatch is a cache miss.
    pub fn lookup_by_hash(
        &self,
        clip_id: &str,
        payload_hash: &str,
        mode: AiReviewMode,
    ) -> Option<&ClipReview> {
        self.reviews
            .get(clip_id)
            .filter(|r| r.payload_hash == payload_hash && r.mode == mode)
    }

    pub fn contains_hash(&self, clip_id: &str, payload_hash: &str, mode: AiReviewMode) -> bool {
        self.lookup_by_hash(clip_id, payload_hash, mode).is_some()
    }

    pub fn to_json(&self) -> Result<String, serde_json::Error> {
        serde_json::to_string_pretty(self)
    }

    pub fn from_json(text: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(text)
    }
}

/// Deterministic content hash used as the cache key for a clip payload.
pub fn payload_hash(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest {
        out.push_str(&format!("{:02x}", b));
    }
    out
}

/// Token pricing per mode. `Local` never bills tokens.
const TOKENS_PER_SECOND_BASE: f32 = 24.0;
const FULL_IMAGE_TOKENS_PER_SECOND: f32 = 96.0;
const TOKEN_SAVER_FACTOR: f32 = 0.15;
const PROMPT_OVERHEAD_TOKENS: u32 = 64;

/// Estimated token budget for reviewing `clip_count` clips of total
/// `duration_ms` milliseconds under `mode`.
pub fn estimate_tokens(mode: AiReviewMode, clip_count: u32, duration_ms: u64) -> u32 {
    match mode {
        AiReviewMode::Local => 0,
        AiReviewMode::Full => {
            if clip_count == 0 {
                return 0;
            }
            let seconds = duration_ms as f32 / 1000.0;
            let media_tokens = seconds * (TOKENS_PER_SECOND_BASE + FULL_IMAGE_TOKENS_PER_SECOND);
            let prompt_tokens = PROMPT_OVERHEAD_TOKENS as f32 * clip_count as f32;
            (media_tokens + prompt_tokens).ceil() as u32
        }
        AiReviewMode::TokenSaver => {
            if clip_count == 0 {
                return 0;
            }
            let seconds = duration_ms as f32 / 1000.0;
            let media_tokens = seconds * TOKENS_PER_SECOND_BASE * TOKEN_SAVER_FACTOR;
            let prompt_tokens = (PROMPT_OVERHEAD_TOKENS / 2) as f32 * clip_count as f32;
            (media_tokens + prompt_tokens).ceil() as u32
        }
    }
}

/// True when the estimated cost keeps the total under `budget_tokens`.
pub fn fits_budget(
    mode: AiReviewMode,
    clip_count: u32,
    duration_ms: u64,
    budget_tokens: u32,
) -> bool {
    estimate_tokens(mode, clip_count, duration_ms) <= budget_tokens
}

/// Chooses the most informative mode that fits the budget (Full > TokenSaver > Local).
pub fn pick_mode_for_budget(clip_count: u32, duration_ms: u64, budget_tokens: u32) -> AiReviewMode {
    if fits_budget(
        AiReviewMode::Full,
        clip_count,
        duration_ms,
        budget_tokens,
    ) {
        AiReviewMode::Full
    } else if fits_budget(
        AiReviewMode::TokenSaver,
        clip_count,
        duration_ms,
        budget_tokens,
    ) {
        AiReviewMode::TokenSaver
    } else {
        AiReviewMode::Local
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mode_strings_and_network_flag() {
        assert_eq!(AiReviewMode::Full.as_str(), "full-ai");
        assert_eq!(AiReviewMode::TokenSaver.as_str(), "token-saver");
        assert_eq!(AiReviewMode::Local.as_str(), "local-only");
        assert!(AiReviewMode::Full.is_network_allowed());
        assert!(!AiReviewMode::Local.is_network_allowed());
        assert_eq!(AiReviewMode::default(), AiReviewMode::TokenSaver);
        for (json, mode) in [
            ("\"full-ai\"", AiReviewMode::Full),
            ("\"token-saver\"", AiReviewMode::TokenSaver),
            ("\"local-only\"", AiReviewMode::Local),
            ("\"thorough\"", AiReviewMode::Full),
            ("\"standard\"", AiReviewMode::TokenSaver),
            ("\"off\"", AiReviewMode::Local),
        ] {
            assert_eq!(serde_json::from_str::<AiReviewMode>(json).unwrap(), mode);
        }
    }

    #[test]
    fn clip_review_score_is_clamped() {
        let r = ClipReview::new("c1", 250, "ok", "h", AiReviewMode::Full);
        assert_eq!(r.score, 100);
        assert!(r.is_passing(80));
        assert!(!ClipReview::new("c2", 40, "bad", "h", AiReviewMode::Full).is_passing(80));
    }

    #[test]
    fn store_insert_get_average() {
        let mut store = AiReviewStore::new();
        assert!(store.is_empty());
        assert!(store.average_score().is_none());
        store.insert(ClipReview::new("a", 80, "good", "h1", AiReviewMode::Full));
        store.insert(ClipReview::new("b", 60, "meh", "h2", AiReviewMode::TokenSaver));
        assert_eq!(store.len(), 2);
        assert_eq!(store.get("a").unwrap().score, 80);
        assert_eq!(store.get("missing"), None);
        assert_eq!(store.average_score(), Some(70.0));
    }

    #[test]
    fn hash_cache_hit_and_miss() {
        let h = payload_hash(b"clip-bytes");
        let mut store = AiReviewStore::new();
        store.insert(ClipReview::new(
            "c1",
            90,
            "sharp",
            h.clone(),
            AiReviewMode::Full,
        ));
        assert!(store.contains_hash("c1", &h, AiReviewMode::Full));
        assert_eq!(
            store.lookup_by_hash("c1", &h, AiReviewMode::Full).unwrap().reason,
            "sharp"
        );
        assert!(store.lookup_by_hash("c1", "other-hash", AiReviewMode::Full).is_none());
        assert!(store.lookup_by_hash("c1", &h, AiReviewMode::TokenSaver).is_none());
        assert!(store.lookup_by_hash("c2", &h, AiReviewMode::Full).is_none());
    }

    #[test]
    fn payload_hash_is_stable_and_distinct() {
        assert_eq!(payload_hash(b"abc"), payload_hash(b"abc"));
        assert_ne!(payload_hash(b"abc"), payload_hash(b"abd"));
        assert_eq!(payload_hash(b"abc").len(), 64);
    }

    #[test]
    fn store_json_roundtrip() {
        let mut store = AiReviewStore::new();
        store.insert(ClipReview::new(
            "c1",
            75,
            "ok",
            "h",
            AiReviewMode::TokenSaver,
        ));
        let json = store.to_json().unwrap();
        let back = AiReviewStore::from_json(&json).unwrap();
        assert_eq!(store, back);
        assert_eq!(back.schema, AI_REVIEW_SCHEMA);
    }

    #[test]
    fn token_estimate_per_mode() {
        assert_eq!(estimate_tokens(AiReviewMode::Local, 3, 10_000), 0);
        assert_eq!(estimate_tokens(AiReviewMode::Full, 0, 10_000), 0);
        let full = estimate_tokens(AiReviewMode::Full, 1, 1000);
        // 1s * (24 + 96) + 64 = 184
        assert_eq!(full, 184);
        let saver = estimate_tokens(AiReviewMode::TokenSaver, 1, 1000);
        // ceil(1s * 24 * 0.15 + 32) = ceil(35.6) = 36
        assert_eq!(saver, 36);
        assert!(saver < full);
        assert!(estimate_tokens(AiReviewMode::Full, 2, 2000) > full);
        // duration_ms is total duration: 2 clips x 2s total = 4s media + 2 prompts.
        assert_eq!(estimate_tokens(AiReviewMode::Full, 2, 2000), 2 * 120 + 2 * 64);
        assert_eq!(
            estimate_tokens(AiReviewMode::TokenSaver, 2, 2000),
            (2.0f32 * 24.0 * 0.15 + 2.0 * 32.0).ceil() as u32
        );
    }

    #[test]
    fn budget_selection_prefers_richer_mode() {
        let full_cost = estimate_tokens(AiReviewMode::Full, 2, 4000);
        assert_eq!(pick_mode_for_budget(2, 4000, full_cost), AiReviewMode::Full);
        assert_eq!(
            pick_mode_for_budget(2, 4000, full_cost - 1),
            AiReviewMode::TokenSaver
        );
        assert_eq!(pick_mode_for_budget(2, 4000, 0), AiReviewMode::Local);
    }
}
