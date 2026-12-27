//! Virtual media status scanning (`Offline` / `HashMismatch` / `Online`) and
//! deterministic relink validation & recovery (`P1-R5`, `U05` promotion hook).

use crate::command::CoreError;
use montacut_ir::canon::state_hash;
use montacut_ir::framemap::frame_map_hash;
use montacut_ir::model::{AssetStatus, Id, MediaKind, PoolStatus, Project};
use montacut_ir::normalize_content_hash;
use montacut_ir::time::{RationalTime, TimeRange};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::BTreeMap;
use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VirtualMediaFile {
    pub rel_path: String,
    pub actual_sha256: String,
    pub media_kind: MediaKind,
    pub stream_timebase: u32,
    pub duration: RationalTime,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct VirtualMediaCatalog {
    pub files_by_rel_path: BTreeMap<String, VirtualMediaFile>,
}

impl VirtualMediaCatalog {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn from_files(files: impl IntoIterator<Item = VirtualMediaFile>) -> Self {
        let mut cat = Self::new();
        for f in files {
            cat.insert(f);
        }
        cat
    }

    /// Builds a matching online catalog for all assets currently declared in `project`.
    pub fn from_project_online(project: &Project) -> Self {
        let mut cat = Self::new();
        for a in &project.assets {
            cat.insert(VirtualMediaFile {
                rel_path: a.rel_path.clone(),
                actual_sha256: a.content_sha256.clone(),
                media_kind: a.media_kind,
                stream_timebase: a.stream_timebase,
                duration: a.duration,
            });
        }
        cat
    }

    pub fn insert(&mut self, file: VirtualMediaFile) {
        self.files_by_rel_path.insert(file.rel_path.clone(), file);
    }

    pub fn remove(&mut self, rel_path: &str) -> Option<VirtualMediaFile> {
        self.files_by_rel_path.remove(rel_path)
    }

    pub fn get(&self, rel_path: &str) -> Option<&VirtualMediaFile> {
        self.files_by_rel_path.get(rel_path)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RelinkCandidate {
    pub new_rel_path: String,
    pub actual_sha256: String,
    pub media_kind: MediaKind,
    pub stream_timebase: u32,
    pub duration: RationalTime,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum RelinkRejectReason {
    AssetNotFound(Id),
    HashMismatch {
        expected: String,
        actual: String,
    },
    MediaKindMismatch {
        expected: MediaKind,
        actual: MediaKind,
    },
    DurationInsufficient {
        required: RationalTime,
        actual: RationalTime,
    },
    TimebaseMismatch {
        expected: u32,
        actual: u32,
    },
}

impl fmt::Display for RelinkRejectReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            RelinkRejectReason::AssetNotFound(id) => write!(f, "asset not found: {id}"),
            RelinkRejectReason::HashMismatch { expected, actual } => {
                write!(
                    f,
                    "content_sha256 mismatch: expected {expected}, got {actual}"
                )
            }
            RelinkRejectReason::MediaKindMismatch { expected, actual } => write!(
                f,
                "media_kind mismatch: expected {}, got {}",
                expected.as_str(),
                actual.as_str()
            ),
            RelinkRejectReason::DurationInsufficient { required, actual } => write!(
                f,
                "duration insufficient: required >= {:?}, got {:?}",
                required, actual
            ),
            RelinkRejectReason::TimebaseMismatch { expected, actual } => {
                write!(
                    f,
                    "stream_timebase mismatch: expected {expected}, got {actual}"
                )
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum RelinkError {
    Rejected(RelinkRejectReason),
    Core(String),
}

impl fmt::Display for RelinkError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            RelinkError::Rejected(r) => write!(f, "relink rejected: {r}"),
            RelinkError::Core(m) => write!(f, "relink core error: {m}"),
        }
    }
}

impl std::error::Error for RelinkError {}

impl From<CoreError> for RelinkError {
    fn from(e: CoreError) -> Self {
        RelinkError::Core(e.to_string())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RelinkReport {
    pub asset_id: Id,
    pub old_rel_path: String,
    pub new_rel_path: String,
    pub previous_status: AssetStatus,
    pub new_status: AssetStatus,
    pub previous_content_sha256: String,
    pub new_content_sha256: String,
    pub hash_updated: bool,
    pub previous_stream_timebase: u32,
    pub new_stream_timebase: u32,
    pub timebase_updated: bool,
    pub state_hash: String,
    pub frame_map_hash: String,
}

/// Explicit relink policy. Default `Verify` preserves the original strict
/// content-hash and stream-timebase checks; `AcceptMismatchAndUpdate` is an
/// explicit user action that refreshes stale `content_sha256` and/or
/// `stream_timebase` metadata to the actual file values after the media kind
/// and duration checks still pass.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RelinkHashPolicy {
    Verify,
    AcceptMismatchAndUpdate,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MediaScanEntry {
    pub asset_id: Id,
    pub rel_path: String,
    pub previous_status: AssetStatus,
    pub new_status: AssetStatus,
    pub referenced_ranges: Vec<TimeRange>,
    /// Root-level or per-file scan warning/error for this asset, when any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
}

/// Scans `ActiveValid` assets against `catalog`, updating `AssetStatus`
/// (`Offline` / `HashMismatch` / `Online`) without altering hashes, locks, or `pool_status`.
pub fn scan_virtual_media_status(
    project: &mut Project,
    catalog: &VirtualMediaCatalog,
) -> Result<Vec<MediaScanEntry>, CoreError> {
    let mut ranges_by_asset: BTreeMap<&str, Vec<TimeRange>> = BTreeMap::new();
    for c in &project.timeline.clips {
        ranges_by_asset
            .entry(c.asset_id.as_str())
            .or_default()
            .push(c.tl_range);
    }

    let mut report = Vec::new();
    for asset in &mut project.assets {
        if asset.pool_status != PoolStatus::ActiveValid {
            continue;
        }
        let prev = asset.status;
        let next = match catalog.get(&asset.rel_path) {
            None => AssetStatus::Offline,
            Some(file)
                if normalize_content_hash(&file.actual_sha256)
                    != normalize_content_hash(&asset.content_sha256) =>
            {
                AssetStatus::HashMismatch
            }
            Some(_) => AssetStatus::Online,
        };
        asset.status = next;
        report.push(MediaScanEntry {
            asset_id: asset.asset_id.clone(),
            rel_path: asset.rel_path.clone(),
            previous_status: prev,
            new_status: next,
            referenced_ranges: ranges_by_asset
                .get(asset.asset_id.as_str())
                .cloned()
                .unwrap_or_default(),
            warning: None,
        });
    }
    Ok(report)
}

/// Validates and applies a candidate relink to `asset_id` inside `project`.
/// On rejection, leaves `project` 100% unchanged.
/// On acceptance, updates only `rel_path` and `status = Online` (default `Verify`
/// keeps `content_sha256` and `stream_timebase` invariant; `LockTable`, `CPS`,
/// `asset_id`, `state_hash`, and `frame_map_hash` remain invariant).
pub fn relink_asset(
    project: &mut Project,
    asset_id: &str,
    candidate: &RelinkCandidate,
) -> Result<RelinkReport, RelinkError> {
    relink_asset_with_policy(project, asset_id, candidate, RelinkHashPolicy::Verify)
}

/// Same as [`relink_asset`], but with an explicit metadata refresh policy.
/// `AcceptMismatchAndUpdate` allows an explicit reconnect when the project JSON
/// hash and/or container stream timebase is stale, updating `content_sha256`
/// and `stream_timebase` to the candidate's actual values while still enforcing
/// media kind and duration checks. Default `Verify` rejects either mismatch.
pub fn relink_asset_with_policy(
    project: &mut Project,
    asset_id: &str,
    candidate: &RelinkCandidate,
    policy: RelinkHashPolicy,
) -> Result<RelinkReport, RelinkError> {
    let Some(idx) = project.assets.iter().position(|a| a.asset_id == asset_id) else {
        return Err(RelinkError::Rejected(RelinkRejectReason::AssetNotFound(
            asset_id.to_string(),
        )));
    };
    let asset = &project.assets[idx];
    let previous_content_sha256 = asset.content_sha256.clone();
    let previous_stream_timebase = asset.stream_timebase;
    let allow_metadata_update = matches!(policy, RelinkHashPolicy::AcceptMismatchAndUpdate);

    if !allow_metadata_update
        && normalize_content_hash(&candidate.actual_sha256)
            != normalize_content_hash(&asset.content_sha256)
    {
        return Err(RelinkError::Rejected(RelinkRejectReason::HashMismatch {
            expected: asset.content_sha256.clone(),
            actual: candidate.actual_sha256.clone(),
        }));
    }
    if candidate.media_kind != asset.media_kind {
        return Err(RelinkError::Rejected(
            RelinkRejectReason::MediaKindMismatch {
                expected: asset.media_kind,
                actual: candidate.media_kind,
            },
        ));
    }
    if !allow_metadata_update && candidate.stream_timebase != asset.stream_timebase {
        return Err(RelinkError::Rejected(
            RelinkRejectReason::TimebaseMismatch {
                expected: asset.stream_timebase,
                actual: candidate.stream_timebase,
            },
        ));
    }

    let mut required_dur = asset.duration;
    for clip in &project.timeline.clips {
        if clip.asset_id == asset_id {
            let needed = clip
                .src_range
                .end
                .sub(&asset.source_start)
                .map_err(CoreError::from)?;
            if needed.cmp_time(&required_dur).map_err(CoreError::from)? == Ordering::Greater {
                required_dur = needed;
            }
        }
    }
    if candidate
        .duration
        .cmp_time(&required_dur)
        .map_err(CoreError::from)?
        == Ordering::Less
    {
        return Err(RelinkError::Rejected(
            RelinkRejectReason::DurationInsufficient {
                required: required_dur,
                actual: candidate.duration,
            },
        ));
    }

    let before_fm = frame_map_hash(project).map_err(CoreError::from)?;
    let before_st = state_hash(project).map_err(CoreError::from)?;

    let old_rel_path = project.assets[idx].rel_path.clone();
    let previous_status = project.assets[idx].status;
    project.assets[idx].rel_path = candidate.new_rel_path.clone();
    project.assets[idx].status = AssetStatus::Online;
    if allow_metadata_update {
        project.assets[idx].content_sha256 = candidate.actual_sha256.clone();
        project.assets[idx].stream_timebase = candidate.stream_timebase;
    }
    let new_content_sha256 = project.assets[idx].content_sha256.clone();
    let new_stream_timebase = project.assets[idx].stream_timebase;
    let hash_updated = new_content_sha256 != previous_content_sha256;
    let timebase_updated = new_stream_timebase != previous_stream_timebase;

    let after_fm = frame_map_hash(project).map_err(CoreError::from)?;
    let after_st = state_hash(project).map_err(CoreError::from)?;
    if before_fm != after_fm || before_st != after_st {
        return Err(RelinkError::Core(
            "relink unexpectedly altered state_hash or frame_map_hash".into(),
        ));
    }

    Ok(RelinkReport {
        asset_id: asset_id.to_string(),
        old_rel_path,
        new_rel_path: candidate.new_rel_path.clone(),
        previous_status,
        new_status: AssetStatus::Online,
        previous_content_sha256,
        new_content_sha256,
        hash_updated,
        previous_stream_timebase,
        new_stream_timebase,
        timebase_updated,
        state_hash: after_st,
        frame_map_hash: after_fm,
    })
}
