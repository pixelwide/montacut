//! Filesystem-backed offline/tamper scanning and deterministic relink integration.

use crate::probe::{hash_file_streaming, probe_media_file};
use crate::{MediaError, resolve_safe_media_path};
use montacut_core::relink::{
    MediaScanEntry, RelinkCandidate, RelinkHashPolicy, RelinkReport, VirtualMediaCatalog,
    VirtualMediaFile, relink_asset_with_policy as core_relink_asset_with_policy,
    scan_virtual_media_status,
};
use montacut_core::session::Session;
use montacut_core::store::{ProjectStore, StoreError};
use montacut_ir::model::{MediaKind, Project};
use montacut_ir::time::RationalTime;
use std::path::Path;

/// Scans `media_root` for every asset in `project`, updating `asset.status`
/// (`Online` / `Offline` / `HashMismatch`) via `montacut-core`'s virtual media catalog.
///
/// Path traversal (`..`) and symlinks escaping `media_root` fail loudly (`MediaError::PathEscape`).
/// Corrupted/empty files still present at `rel_path` record their actual SHA-256 (or truncated marker)
/// so `scan_virtual_media_status` classifies them accurately as `HashMismatch`.
pub fn scan_project_media_on_disk(
    project: &mut Project,
    media_root: &Path,
) -> Result<Vec<MediaScanEntry>, MediaError> {
    if !media_root.exists() {
        return Err(MediaError::FileNotFound(media_root.to_path_buf()));
    }
    let mut catalog = VirtualMediaCatalog::new();

    for asset in &project.assets {
        let abs = match resolve_safe_media_path(media_root, &asset.rel_path) {
            Ok(p) => p,
            Err(MediaError::FileNotFound(_)) => {
                // Absent file on disk -> omit from catalog so core classifies it `Offline`.
                continue;
            }
            Err(e) => return Err(e),
        };

        let meta = std::fs::metadata(&abs)?;
        if meta.len() == 0 {
            // 0-byte replacement on disk differs from any valid asset SHA-256 -> HashMismatch.
            let actual_sha256 = hash_file_streaming(&abs)?;
            catalog.insert(VirtualMediaFile {
                rel_path: asset.rel_path.clone(),
                actual_sha256,
                media_kind: asset.media_kind,
                stream_timebase: asset.stream_timebase,
                duration: asset.duration,
            });
            continue;
        }

        match probe_media_file(&abs) {
            Ok(probe) => {
                let (media_kind, stream_timebase, duration) = match asset.media_kind {
                    MediaKind::Video => {
                        if let Some(v) = &probe.video {
                            let dur = if v.is_vfr {
                                let seq_fps = project.timeline.sequence.fps;
                                let dur_cfr = ((v.vfr_inspection.total_duration_pts as i128)
                                    * (seq_fps.num as i128)
                                    + (v.stream_timebase as i128 * seq_fps.den as i128)
                                    - 1)
                                    / (v.stream_timebase as i128 * seq_fps.den as i128);
                                RationalTime::new(dur_cfr.max(1) as i64, seq_fps.num, seq_fps.den)
                            } else {
                                RationalTime::new(
                                    v.nb_frames,
                                    v.r_frame_rate.num,
                                    v.r_frame_rate.den,
                                )
                            };
                            (MediaKind::Video, v.stream_timebase, dur)
                        } else if let Some(a) = &probe.audio {
                            (
                                MediaKind::Audio,
                                a.stream_timebase,
                                RationalTime::new(a.total_samples, a.sample_rate, 1),
                            )
                        } else {
                            continue;
                        }
                    }
                    MediaKind::Audio => {
                        if let Some(a) = &probe.audio {
                            (
                                MediaKind::Audio,
                                a.stream_timebase,
                                RationalTime::new(a.total_samples, a.sample_rate, 1),
                            )
                        } else if let Some(v) = &probe.video {
                            (
                                MediaKind::Video,
                                v.stream_timebase,
                                RationalTime::new(
                                    v.nb_frames,
                                    v.r_frame_rate.num,
                                    v.r_frame_rate.den,
                                ),
                            )
                        } else {
                            continue;
                        }
                    }
                    other => (other, asset.stream_timebase, asset.duration),
                };

                catalog.insert(VirtualMediaFile {
                    rel_path: asset.rel_path.clone(),
                    actual_sha256: probe.content_sha256,
                    media_kind,
                    stream_timebase,
                    duration,
                });
            }
            Err(MediaError::ProbeParse(_)) => {
                // Header-corrupted file on disk: still report its actual SHA-256 as HashMismatch.
                let actual_sha256 = hash_file_streaming(&abs)?;
                catalog.insert(VirtualMediaFile {
                    rel_path: asset.rel_path.clone(),
                    actual_sha256,
                    media_kind: asset.media_kind,
                    stream_timebase: asset.stream_timebase,
                    duration: asset.duration,
                });
            }
            Err(e) => return Err(e),
        }
    }

    Ok(scan_virtual_media_status(project, &catalog)?)
}

/// Probes a candidate file under `media_root` and builds a `RelinkCandidate`.
/// Rejects path traversal, symlinks escaping `media_root`, missing files, and 0-byte files.
pub fn probe_relink_candidate(
    media_root: &Path,
    candidate_rel_path: &str,
) -> Result<RelinkCandidate, MediaError> {
    let abs = resolve_safe_media_path(media_root, candidate_rel_path)?;
    let probe = probe_media_file(&abs)?;

    if let Some(v) = &probe.video {
        let duration = if v.is_vfr {
            RationalTime::new(
                v.vfr_inspection.total_duration_pts.max(1),
                v.stream_timebase,
                1,
            )
        } else {
            RationalTime::new(v.nb_frames, v.r_frame_rate.num, v.r_frame_rate.den)
        };
        Ok(RelinkCandidate {
            new_rel_path: candidate_rel_path.to_string(),
            actual_sha256: probe.content_sha256,
            media_kind: MediaKind::Video,
            stream_timebase: v.stream_timebase,
            duration,
        })
    } else if let Some(a) = &probe.audio {
        Ok(RelinkCandidate {
            new_rel_path: candidate_rel_path.to_string(),
            actual_sha256: probe.content_sha256,
            media_kind: MediaKind::Audio,
            stream_timebase: a.stream_timebase,
            duration: RationalTime::new(a.total_samples, a.sample_rate, 1),
        })
    } else {
        Err(MediaError::ProbeParse(format!(
            "candidate '{}' contains neither video nor audio",
            candidate_rel_path
        )))
    }
}

/// Validates and commits (or dry-runs) a relink from a real file under `media_root`
/// into `ProjectStore` + `Session`.
pub fn relink_asset_from_disk(
    store: &mut ProjectStore,
    session: &mut Session,
    asset_id: &str,
    media_root: &Path,
    candidate_rel_path: &str,
    dry_run: bool,
) -> Result<RelinkReport, MediaError> {
    relink_asset_from_disk_with_policy(
        store,
        session,
        asset_id,
        media_root,
        candidate_rel_path,
        dry_run,
        RelinkHashPolicy::Verify,
    )
}

/// Same as [`relink_asset_from_disk`] with an explicit hash policy.
pub fn relink_asset_from_disk_with_policy(
    store: &mut ProjectStore,
    session: &mut Session,
    asset_id: &str,
    media_root: &Path,
    candidate_rel_path: &str,
    dry_run: bool,
    policy: RelinkHashPolicy,
) -> Result<RelinkReport, MediaError> {
    let candidate = probe_relink_candidate(media_root, candidate_rel_path)?;
    if dry_run {
        let mut cloned = session.project().clone();
        let report = core_relink_asset_with_policy(&mut cloned, asset_id, &candidate, policy)?;
        return Ok(report);
    }
    match store.commit_relink_asset_with_policy(session, asset_id, &candidate, policy, true) {
        Ok(report) => Ok(report),
        Err(StoreError::Relink(re)) => Err(MediaError::Relink(re)),
        Err(e) => Err(MediaError::Store(e)),
    }
}
