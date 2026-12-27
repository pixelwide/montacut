use crate::workflow_host::WorkflowState;
use crate::wedding_host::WeddingState;
use crate::title_plate_host::TitlePlateState;
use crate::review_host::{
    PreviewProjectCache, ResolvedPreviewProject, ReviewSidecarFile, resolve_preview_project,
    sorted_real_branches,
};
use crate::u07_harness::register_default_readonly_ab;
use montacut_core::command::{
    CommandOutcome, KeyboardIntent, ManualCommand, PointerIntent, SessionViewIntent,
    SessionViewState, UndoRedoOutcome, normalize_keyboard, normalize_pointer,
};
use montacut_core::impact::ImpactPlan;
use montacut_core::relink::{MediaScanEntry, RelinkHashPolicy, RelinkReport, relink_asset_with_policy};
use montacut_core::session::Session;
use montacut_core::store::{GenerationMeta, ProjectStore, StoreOpenReport};
use montacut_ir::model::{
    AssetRole, DiagnosticEnvelope, MediaAsset, MediaKind, PoolStatus, Project,
};
use montacut_media::MediaError;
use montacut_media::probe::{IngestManifest, IngestManifestEntry, ingest_manifest};
use montacut_media::proxy::generate_waveform;
use montacut_media::recipe::{build_render_recipe, check_pre_render_gate};
use montacut_media::relink_fs::{probe_relink_candidate, relink_asset_from_disk_with_policy, scan_project_media_on_disk};
use serde::Serialize;
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

#[derive(Debug, Clone, Serialize)]
pub struct PreviewBranchSlot {
    pub slot: u8, // 1 = Base (None), 2 = Option A, 3 = Option B
    pub branch_id: Option<String>,
    pub label: String,
    pub read_only: bool,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct PreRenderStatusDto {
    pub ok: bool,
    pub diagnostics: Vec<DiagnosticEnvelope>,
    pub note: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReopenReportDto {
    pub ok: bool,
    pub store_dir: String,
    pub current_rev: i64,
    pub state_hash: String,
    pub frame_map_hash: String,
    pub can_undo: bool,
    pub can_redo: bool,
    pub open_report: StoreOpenReport,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportedMediaReject {
    pub path: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportedMediaResult {
    pub assets: Vec<MediaAsset>,
    pub rejected: Vec<ImportedMediaReject>,
}

struct PendingImport {
    raw_path: String,
    manifest: IngestManifest,
    copied_target: Option<PathBuf>,
    copy_src: Option<PathBuf>,
}

enum ImportItem {
    Existing(MediaAsset),
    Pending(usize),
}

/// Copies to a same-directory temp file and renames into place so concurrent
/// readers (probe, proxy, waveform, media scan) never observe a half-written
/// import target.
fn copy_file_atomic(src: &Path, target: &Path) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| format!("복사 대상 폴더가 없습니다: {}", target.display()))?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("가져오기 폴더 생성 실패 ({}): {e}", parent.display()))?;
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("imported");
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = parent.join(format!(
        ".{file_name}.{}.{nonce}.tmp",
        std::process::id()
    ));
    let res = (|| -> Result<(), String> {
        fs::copy(src, &tmp)
            .map_err(|e| format!("파일 복사 실패 ({}): {e}", src.display()))?;
        fs::rename(&tmp, target)
            .map_err(|e| format!("파일 배치 실패 ({}): {e}", target.display()))?;
        Ok(())
    })();
    if res.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    res
}

fn probe_pending_import(p: &PendingImport) -> Result<MediaAsset, String> {
    let res = (|| -> Result<MediaAsset, String> {
        if let Some(src) = &p.copy_src {
            let target = p
                .copied_target
                .as_ref()
                .ok_or_else(|| "복사 대상 경로가 없습니다".to_string())?;
            copy_file_atomic(src, target)?;
        }
        let report = ingest_manifest(&p.manifest)
            .map_err(|e| format!("미디어 분석 실패: {e}"))?;
        report
            .assets
            .into_iter()
            .next()
            .ok_or_else(|| "미디어 분석 결과가 비어 있습니다".to_string())
    })();
    if res.is_err()
        && let Some(target) = &p.copied_target
    {
        let _ = fs::remove_file(target);
    }
    res
}

/// True when the asset carries decodable audio that can back a waveform.
pub fn asset_has_audio_for_waveform(asset: &MediaAsset) -> bool {
    asset.media_kind == MediaKind::Audio || asset.embedded_audio_present
}

/// Resolves an asset's on-disk source using the same roots as preview/decoder.
pub fn resolve_asset_abs_path(
    asset: &MediaAsset,
    media_root: Option<&Path>,
    project_root: Option<&Path>,
) -> Option<PathBuf> {
    let direct = PathBuf::from(&asset.rel_path);
    if direct.is_absolute() && direct.is_file() {
        return Some(direct);
    }
    for root in [media_root, project_root].into_iter().flatten() {
        let candidate = root.join(&asset.rel_path);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    if direct.is_file() {
        Some(direct)
    } else {
        None
    }
}

/// Generates (or verifies cached) `.wfpeaks` + `.wfidx.json` under `cache_dir/waveforms/`.
pub fn ensure_asset_waveform(
    asset: &MediaAsset,
    source_path: &Path,
    cache_dir: &Path,
) -> Result<(), String> {
    if !asset_has_audio_for_waveform(asset) {
        return Ok(());
    }
    generate_waveform(source_path, asset, cache_dir)
        .map(|_| ())
        .map_err(|e| format!("파형 생성 실패 ({}): {e}", asset.asset_id))
}

fn media_kind_for_import_path(path: &Path) -> Option<MediaKind> {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())?;
    match ext.as_str() {
        "mp4" | "mov" | "mkv" | "webm" | "avi" | "m4v" | "mpg" | "mpeg" | "ts" => {
            Some(MediaKind::Video)
        }
        "mp3" | "wav" | "m4a" | "aac" | "flac" | "ogg" | "opus" | "wma" | "aiff" => {
            Some(MediaKind::Audio)
        }
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "tiff" | "tif" | "heic" | "svg"
        | "avif" => Some(MediaKind::Image),
        _ => None,
    }
}

fn sanitize_asset_stem(raw: &str) -> String {
    let mut out = String::new();
    let mut last_underscore = false;
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' {
            out.push(ch.to_ascii_lowercase());
            last_underscore = false;
        } else if !last_underscore {
            out.push('_');
            last_underscore = true;
        }
        if out.len() >= 40 {
            break;
        }
    }
    let trimmed = out.trim_matches('_').to_string();
    if trimmed.is_empty() {
        "media".to_string()
    } else {
        trimmed
    }
}

fn unique_import_target(
    dir: &Path,
    file_name: &str,
    reserved: &BTreeSet<PathBuf>,
) -> PathBuf {
    let candidate = dir.join(file_name);
    if !candidate.exists() && !reserved.contains(&candidate) {
        return candidate;
    }
    let path = Path::new(file_name);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("dropped");
    let ext = path.extension().and_then(|s| s.to_str());
    let mut n = 2u32;
    loop {
        let name = match ext {
            Some(e) if !e.is_empty() => format!("{stem}_{n}.{e}"),
            _ => format!("{stem}_{n}"),
        };
        let candidate = dir.join(name);
        if !candidate.exists() && !reserved.contains(&candidate) {
            return candidate;
        }
        n += 1;
    }
}

fn guide_role_from_filename(path: &Path) -> Option<AssetRole> {
    let name = path.file_name()?.to_str()?.to_lowercase();
    let normalized = name.replace(['-', ' '], "_");
    let compact: String = normalized
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '_')
        .collect();
    if compact.contains("vocal_guide")
        || compact.contains("vocalguide")
        || compact.contains("보컬_가이드")
        || compact.contains("보컬가이드")
    {
        return Some(AssetRole::VocalGuide);
    }
    if compact.contains("mr_guide")
        || compact.contains("mrguide")
        || compact.contains("mr_가이드")
        || compact.contains("mr가이드")
        || compact.contains("엠알_가이드")
        || compact.contains("엠알가이드")
    {
        return Some(AssetRole::MrGuide);
    }
    None
}

fn default_import_role(kind: MediaKind, allowed_roles: &[AssetRole], path: &Path) -> AssetRole {
    if kind == MediaKind::Audio {
        if let Some(guide_role) = guide_role_from_filename(path) {
            return guide_role;
        }
        for preferred in [
            AssetRole::Bgm,
            AssetRole::Dialogue,
            AssetRole::Sfx,
            AssetRole::MasterAudio,
        ] {
            if allowed_roles.contains(&preferred) {
                return preferred;
            }
        }
        return allowed_roles.first().copied().unwrap_or(AssetRole::Other);
    }
    AssetRole::Other
}

pub struct ProjectHost {
    pub session: Session,
    pub store: Option<ProjectStore>,
    pub store_dir: Option<PathBuf>,
    pub media_root: Option<PathBuf>,
    pub project_root: Option<PathBuf>,
    pub open_report: Option<StoreOpenReport>,
    pub last_saved_rev: i64,
    /// View/navigation state persisted in the last saved snapshot. View-only
    /// changes do not advance `current_rev`, so dirty tracking must compare this
    /// baseline as well to keep autosave and shutdown flush working.
    pub last_saved_view: SessionViewState,
    pub review_sidecar: ReviewSidecarFile,
    pub workflow_sidecar: WorkflowState,
    pub wedding_sidecar: WeddingState,
    pub title_plate: TitlePlateState,
    pub preview_cache: PreviewProjectCache,
}

pub fn compute_pre_render_status(
    project: &Project,
    media_root: Option<&Path>,
) -> PreRenderStatusDto {
    let recipe = match build_render_recipe(project) {
        Ok(r) => r,
        Err(e) => {
            return PreRenderStatusDto {
                ok: false,
                diagnostics: Vec::new(),
                note: format!("build_render_recipe: {e}"),
            };
        }
    };
    let fallback_root = Path::new(".");
    let root = media_root.unwrap_or(fallback_root);
    match check_pre_render_gate(project, &recipe, root) {
        Ok(()) => PreRenderStatusDto {
            ok: true,
            diagnostics: Vec::new(),
            note: "PRE-RENDER GATE PASS".into(),
        },
        Err(MediaError::PreRenderBlocked(diags)) => PreRenderStatusDto {
            ok: false,
            diagnostics: diags,
            note: "PRE-RENDER BLOCKED".into(),
        },
        Err(e) => PreRenderStatusDto {
            ok: false,
            diagnostics: Vec::new(),
            note: format!("pre_render_gate check: {e}"),
        },
    }
}

impl ProjectHost {
    pub fn open_initial(
        store_dir: Option<&Path>,
        project_path: Option<&Path>,
        media_root: Option<&Path>,
        cache_dir: &Path,
    ) -> Result<Self, String> {
        let project_root = project_path
            .and_then(|p| p.parent())
            .filter(|p| !p.as_os_str().is_empty())
            .map(Path::to_path_buf);
        let resolved_media_root = media_root
            .map(Path::to_path_buf)
            .or_else(|| project_root.clone());

        // Resolve the active store directory. An explicit --store-dir wins; otherwise a
        // --project launch uses the managed workspace store so save/restart can resume it.
        let resolved_store_dir = store_dir
            .map(Path::to_path_buf)
            .or_else(|| project_path.map(|_| cache_dir.join("stores").join("active")));

        // 1. Existing store directory recovery path (explicit or managed default)
        if let Some(ref sdir) = resolved_store_dir {
            if sdir.join("CURRENT").exists() || sdir.join("generations").exists() {
                match ProjectStore::open_store_with_session_init(sdir, register_default_readonly_ab) {
                    Ok((store, mut session, report)) => {
                        if let Some(ref mr) = resolved_media_root
                            && mr.exists()
                        {
                            let mut p = session.project().clone();
                            let _ = scan_project_media_on_disk(&mut p, mr);
                        }
                        let saved_rev = session.project().current_rev;
                        let _ = session.apply_view_intent(SessionViewIntent::ToggleSnap(true));
                        register_default_readonly_ab(&mut session);
                        let saved_view = session.view_state().clone();
                        let review_sidecar = ReviewSidecarFile::load_from_store_dir(Some(sdir));
                        return Ok(Self {
                            wedding_sidecar: WeddingState::load_from_store_dir(Some(sdir), session.project(), resolved_media_root.as_deref()),
                            title_plate: TitlePlateState::load_for_project(Some(sdir), project_root.as_deref(), &session.project().project_id),
                            session,
                            store: Some(store),
                            store_dir: Some(sdir.clone()),
                            media_root: resolved_media_root,
                            project_root: project_root.clone(),
                            open_report: Some(report),
                            last_saved_rev: saved_rev,
                            last_saved_view: saved_view,
                            review_sidecar,
                            workflow_sidecar: WorkflowState::load_from_store_dir(Some(sdir)),
                            preview_cache: PreviewProjectCache::default(),
                        });
                    }
                    Err(e) => {
                        // Preserve the unrecoverable store directory untouched and fall
                        // back to the project JSON (or fixture) in a fresh store dir so
                        // a damaged snapshot never prevents the app from opening.
                        if let Some(p_path) = project_path {
                            let recovered_dir = Self::fresh_store_dir(cache_dir, "recovered");
                            if let Ok((store, mut session, mut report)) =
                                ProjectStore::init_from_project_file(&recovered_dir, p_path)
                            {
                                report.warnings.push(format!(
                                    "existing store {} unrecoverable ({e}); preserved and opened fresh copy",
                                    sdir.display()
                                ));
                                report.fallback_used = true;
                                let saved_rev = session.project().current_rev;
                                register_default_readonly_ab(&mut session);
                                let saved_view = session.view_state().clone();
                                let review_sidecar =
                                    ReviewSidecarFile::load_from_store_dir(Some(&recovered_dir));
                                return Ok(Self {
                                    wedding_sidecar: WeddingState::load_from_store_dir(Some(&recovered_dir), session.project(), resolved_media_root.as_deref()),
                                    title_plate: TitlePlateState::load_for_project(Some(&recovered_dir), project_root.as_deref(), &session.project().project_id),
                                    session,
                                    store: Some(store),
                                    store_dir: Some(recovered_dir.clone()),
                                    media_root: resolved_media_root,
                                    project_root: project_root.clone(),
                                    open_report: Some(report),
                                    last_saved_rev: saved_rev,
                                    last_saved_view: saved_view,
                                    review_sidecar,
                                    workflow_sidecar: WorkflowState::load_from_store_dir(Some(&recovered_dir)),
                                    preview_cache: PreviewProjectCache::default(),
                                });
                            }
                        }
                    }
                }
            }
            if let Some(p_path) = project_path {
                let (store, mut session, report) =
                    ProjectStore::init_from_project_file(sdir, p_path)
                        .map_err(|e| format!("init_from_project_file: {e}"))?;
                let saved_rev = session.project().current_rev;
                register_default_readonly_ab(&mut session);
                let saved_view = session.view_state().clone();
                let review_sidecar = ReviewSidecarFile::load_from_store_dir(Some(sdir));
                return Ok(Self {
                    wedding_sidecar: WeddingState::load_from_store_dir(Some(sdir), session.project(), resolved_media_root.as_deref()),
                            title_plate: TitlePlateState::load_for_project(Some(sdir), project_root.as_deref(), &session.project().project_id),
                    session,
                    store: Some(store),
                    store_dir: Some(sdir.clone()),
                    media_root: resolved_media_root,
                    project_root: project_root.clone(),
                    open_report: Some(report),
                    last_saved_rev: saved_rev,
                    last_saved_view: saved_view,
                    review_sidecar,
                    workflow_sidecar: WorkflowState::load_from_store_dir(Some(sdir)),
                    preview_cache: PreviewProjectCache::default(),
                });
            }
        }

        // 3. Fallback: try repository fixture mv_v0 or empty valid project placeholder
        let fallback_fixture = Path::new("fixtures/synthetic/exchange/mv_v0.project.json");
        if fallback_fixture.exists() {
            let raw = std::fs::read(fallback_fixture).map_err(|e| e.to_string())?;
            let project: Project = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
            let store_target = cache_dir.join("stores").join(&project.project_id);
            if store_target.join("CURRENT").exists() || store_target.join("generations").exists() {
                if let Ok((store, mut session, report)) =
                    ProjectStore::open_store_with_session_init(&store_target, register_default_readonly_ab)
                {
                    if let Some(ref mr) = resolved_media_root
                        && mr.exists()
                    {
                        let mut p = session.project().clone();
                        let _ = scan_project_media_on_disk(&mut p, mr);
                    }
                    let saved_rev = session.project().current_rev;
                    let _ = session.apply_view_intent(SessionViewIntent::ToggleSnap(true));
                    register_default_readonly_ab(&mut session);
                    let saved_view = session.view_state().clone();
                    let review_sidecar = ReviewSidecarFile::load_from_store_dir(Some(&store_target));
                    return Ok(Self {
                        wedding_sidecar: WeddingState::load_from_store_dir(Some(&store_target), session.project(), resolved_media_root.as_deref()),
                        title_plate: TitlePlateState::load_for_project(Some(&store_target), project_root.as_deref(), &session.project().project_id),
                        session,
                        store: Some(store),
                        store_dir: Some(store_target.clone()),
                        media_root: resolved_media_root,
                        project_root: project_root.clone(),
                        open_report: Some(report),
                        last_saved_rev: saved_rev,
                        last_saved_view: saved_view,
                        review_sidecar,
                        workflow_sidecar: WorkflowState::load_from_store_dir(Some(&store_target)),
                        preview_cache: PreviewProjectCache::default(),
                    });
                }
            }
            // If an existing fixture store could not be opened, preserve it untouched
            // and initialize a fresh sibling store instead of deleting evidence.
            let init_target = if store_target.exists() {
                Self::fresh_store_dir(cache_dir, &project.project_id)
            } else {
                store_target.clone()
            };
            let mut session = Session::new(project);
            register_default_readonly_ab(&mut session);
            let (store, _meta) = ProjectStore::init_handle(&init_target, &session)
                .map_err(|e| format!("init_handle: {e}"))?;
            let saved_rev = session.project().current_rev;
            let saved_view = session.view_state().clone();
            return Ok(Self {
                wedding_sidecar: WeddingState::load_from_store_dir(Some(&init_target), session.project(), resolved_media_root.as_deref()),
                title_plate: TitlePlateState::load_for_project(Some(&init_target), project_root.as_deref(), &session.project().project_id),
                session,
                store: Some(store),
                store_dir: Some(init_target.clone()),
                media_root: resolved_media_root,
                project_root: project_root.clone(),
                open_report: None,
                last_saved_rev: saved_rev,
                last_saved_view: saved_view,
                review_sidecar: ReviewSidecarFile::default(),
                workflow_sidecar: WorkflowState::load_from_store_dir(Some(&init_target)),
                preview_cache: PreviewProjectCache::default(),
            });
        }

        Err("no --project or --store-dir provided and fallback fixture not found".into())
    }

    /// Astra 02: 새 저장소 디렉터리는 항상 새 이름으로 만든다. 이전 작업의
    /// 저장소를 지우지 않으므로 열기 실패·취소 시 이전 작업이 디스크에도 남는다.
    fn fresh_store_dir(cache_dir: &Path, base: &str) -> PathBuf {
        use std::sync::atomic::{AtomicU64, Ordering};
        static SEQ: AtomicU64 = AtomicU64::new(0);
        let seq = SEQ.fetch_add(1, Ordering::Relaxed);
        cache_dir
            .join("stores")
            .join(format!("{base}-{}-{seq}", std::process::id()))
    }

    pub fn open_project_json_in_session(&mut self, path: &Path, cache_dir: &Path) -> Result<(), String> {
        // 잘못된 경로·디렉터리는 현재 세션을 건드리기 전에 거절한다.
        if !path.exists() {
            return Err(format!("PROJECT_NOT_FOUND: {}", path.display()));
        }
        if !path.is_file() {
            return Err(format!(
                "PROJECT_NOT_FOUND: not a file: {}",
                path.display()
            ));
        }
        let project_id = format!(
            "loaded_{}",
            path.file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("project")
        );
        let project_root = path
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .map(Path::to_path_buf);
        let store_target = Self::fresh_store_dir(cache_dir, &project_id);
        // init_from_project_file은 스키마 게이트·검증을 통과한 뒤에만 디렉터리를
        // 만든다. 실패하면 현재 session/store는 그대로다(이전 작업 보존).
        let (store, mut session, report) =
            match ProjectStore::init_from_project_file(&store_target, path) {
                Ok(v) => v,
                Err(e) => {
                    let _ = std::fs::remove_dir_all(&store_target);
                    return Err(format!("open project {}: {e}", path.display()));
                }
            };
        register_default_readonly_ab(&mut session);
        session.normalize_sequence_canvas_even();
        self.last_saved_rev = session.project().current_rev;
        self.last_saved_view = session.view_state().clone();
        self.session = session;
        self.store = Some(store);
        self.store_dir = Some(store_target);
        if self.media_root.is_none() {
            self.media_root = project_root.clone();
        }
        let title_pid = self.session.project().project_id.clone();
        self.title_plate = TitlePlateState::load_for_project(
            self.store_dir.as_deref(),
            project_root.as_deref(),
            &title_pid,
        );
        self.project_root = project_root;
        self.open_report = Some(report);
        self.review_sidecar = ReviewSidecarFile::default();
        self.workflow_sidecar = WorkflowState::default();
        self.wedding_sidecar = WeddingState::default();
        self.preview_cache.invalidate();
        Ok(())
    }

    pub fn load_project_value(&mut self, project: Project, cache_dir: &Path) -> Result<(), String> {
        let store_target = Self::fresh_store_dir(cache_dir, &project.project_id);
        let mut session = Session::new(project);
        session.normalize_sequence_canvas_even();
        register_default_readonly_ab(&mut session);
        let (store, _meta) = ProjectStore::init_handle(&store_target, &session)
            .map_err(|e| format!("init_handle: {e}"))?;
        self.last_saved_rev = session.project().current_rev;
        self.last_saved_view = session.view_state().clone();
        self.session = session;
        self.store = Some(store);
        self.store_dir = Some(store_target);
        self.project_root = None;
        self.open_report = None;
        self.review_sidecar = ReviewSidecarFile::default();
        self.workflow_sidecar = WorkflowState::default();
        self.wedding_sidecar = WeddingState::default();
        self.title_plate = TitlePlateState::default();
        self.preview_cache.invalidate();
        Ok(())
    }

    /// Drops active ProjectStore handle and reopens cleanly from disk (`MV-X4-PROD`).
    pub fn reopen_store_from_disk(&mut self) -> Result<ReopenReportDto, String> {
        let sdir = self
            .store_dir
            .clone()
            .ok_or_else(|| "no active store_dir to reopen".to_string())?;
        drop(self.store.take());
        let (store, mut session, report) = match ProjectStore::open_store_with_session_init(&sdir, register_default_readonly_ab) {
            Ok(v) => v,
            Err(e) => {
                // 재개 실패 시에도 현재 세션은 유지하고, 저장 핸들 복원을 한 번 시도한다.
                if let Ok((restored, _session, _report)) =
                    ProjectStore::open_store_with_session_init(&sdir, register_default_readonly_ab)
                {
                    self.store = Some(restored);
                }
                return Err(format!(
                    "reopen open_store: {e} (current session preserved)"
                ));
            }
        };
        if let Some(ref mr) = self.media_root
            && mr.exists()
        {
            let mut p = session.project().clone();
            let _ = scan_project_media_on_disk(&mut p, mr);
        }
        let _ = session.apply_view_intent(SessionViewIntent::ToggleSnap(true));
        register_default_readonly_ab(&mut session);
        session.normalize_sequence_canvas_even();
        let current_rev = session.project().current_rev;
        let current_view = session.view_state().clone();
        let state_hash = session.state_hash().map_err(|e| e.to_string())?;
        let frame_map_hash = session.frame_map_hash().map_err(|e| e.to_string())?;
        let can_undo = !session.undo_stack().is_empty();
        let can_redo = !session.redo_stack().is_empty();
        self.last_saved_rev = current_rev;
        self.last_saved_view = current_view;
        self.session = session;
        self.store = Some(store);
        self.open_report = Some(report.clone());
        self.review_sidecar = ReviewSidecarFile::load_from_store_dir(Some(&sdir));
        self.workflow_sidecar = WorkflowState::load_from_store_dir(Some(&sdir));
        self.wedding_sidecar = WeddingState::load_from_store_dir(Some(&sdir), self.session.project(), self.media_root.as_deref());
        self.title_plate = TitlePlateState::load_from_store_dir(Some(&sdir));
        self.preview_cache.invalidate();
        Ok(ReopenReportDto {
            ok: true,
            store_dir: sdir.display().to_string(),
            current_rev,
            state_hash,
            frame_map_hash,
            can_undo,
            can_redo,
            open_report: report,
        })
    }

    pub fn is_dirty(&self) -> bool {
        self.session.project().current_rev != self.last_saved_rev
            || self.session.view_state() != &self.last_saved_view
    }

    pub fn save_generation(&mut self) -> Result<GenerationMeta, String> {
        let Some(ref mut store) = self.store else {
            return Err("no active ProjectStore handle".into());
        };
        let meta = store
            .save_generation(&self.session)
            .map_err(|e| format!("save_generation: {e}"))?;
        self.last_saved_rev = self.session.project().current_rev;
        self.last_saved_view = self.session.view_state().clone();
        Ok(meta)
    }

    pub fn commit_manual(&mut self, cmd: ManualCommand) -> Result<CommandOutcome, String> {
        let out = if let Some(ref mut store) = self.store {
            store
                .commit_manual(&mut self.session, cmd, false)
                .map_err(|e| format!("commit_manual: {e}"))?
        } else {
            self.session
                .execute_manual(cmd)
                .map_err(|e| format!("execute_manual: {e}"))?
        };
        if matches!(out, CommandOutcome::Committed { .. }) {
            self.preview_cache.invalidate();
        }
        Ok(out)
    }

    pub fn commit_manual_batch(
        &mut self,
        cmds: Vec<ManualCommand>,
    ) -> Result<CommandOutcome, String> {
        let out = if let Some(ref mut store) = self.store {
            store
                .commit_manual_batch(&mut self.session, cmds, false)
                .map_err(|e| format!("commit_manual_batch: {e}"))?
        } else {
            self.session
                .execute_manual_batch(cmds)
                .map_err(|e| format!("execute_manual_batch: {e}"))?
        };
        if matches!(out, CommandOutcome::Committed { .. }) {
            self.preview_cache.invalidate();
        }
        Ok(out)
    }

    pub fn commit_keyboard(&mut self, intent: KeyboardIntent) -> Result<CommandOutcome, String> {
        match normalize_keyboard(self.session.project(), self.session.view_state(), intent) {
            Ok(cmd) => self.commit_manual(cmd),
            Err(diag) => Ok(CommandOutcome::Rejected {
                impact_plan: ImpactPlan::empty(self.session.project())
                    .map_err(|e| format!("impact empty: {e}"))?,
                diagnostics: vec![diag],
            }),
        }
    }

    pub fn commit_pointer(&mut self, intent: PointerIntent) -> Result<CommandOutcome, String> {
        match normalize_pointer(self.session.project(), self.session.view_state(), intent) {
            Ok(cmd) => {
                let _ = self.session.apply_view_intent(SessionViewIntent::CancelDraft);
                self.commit_manual(cmd)
            }
            Err(diag) => {
                let _ = self.session.apply_view_intent(SessionViewIntent::CancelDraft);
                Ok(CommandOutcome::Rejected {
                    impact_plan: ImpactPlan::empty(self.session.project())
                        .map_err(|e| format!("impact empty: {e}"))?,
                    diagnostics: vec![diag],
                })
            }
        }
    }

    pub fn commit_undo(&mut self) -> Result<Option<UndoRedoOutcome>, String> {
        self.preview_cache.invalidate();
        let out = if let Some(ref mut store) = self.store {
            store
                .commit_undo(&mut self.session, false)
                .map_err(|e| format!("commit_undo: {e}"))?
        } else {
            self.session
                .undo()
                .map_err(|e| format!("undo: {e}"))?
        };
        self.prune_selection_to_existing_clips()?;
        Ok(out)
    }

    pub fn commit_redo(&mut self) -> Result<Option<UndoRedoOutcome>, String> {
        self.preview_cache.invalidate();
        let out = if let Some(ref mut store) = self.store {
            store
                .commit_redo(&mut self.session, false)
                .map_err(|e| format!("commit_redo: {e}"))?
        } else {
            self.session
                .redo()
                .map_err(|e| format!("redo: {e}"))?
        };
        self.prune_selection_to_existing_clips()?;
        Ok(out)
    }

    fn prune_selection_to_existing_clips(&mut self) -> Result<(), String> {
        let existing: BTreeSet<String> = self
            .session
            .project()
            .timeline
            .clips
            .iter()
            .map(|clip| clip.clip_id.clone())
            .collect();
        let current = self.session.view_state().selected_clip_ids.clone();
        let cleaned: Vec<String> = current
            .into_iter()
            .filter(|id| existing.contains(id))
            .collect();
        if cleaned != self.session.view_state().selected_clip_ids {
            self.session
                .apply_view_intent(SessionViewIntent::SelectClips(cleaned))
                .map_err(|e| format!("prune selection: {e}"))?;
        }
        Ok(())
    }

    pub fn preview_impact(&self, cmd: &ManualCommand) -> Result<ImpactPlan, String> {
        self.session
            .preview_manual_impact(cmd)
            .map_err(|e| format!("preview_manual_impact: {e}"))
    }

    pub fn apply_view_intent(&mut self, intent: SessionViewIntent) -> Result<(), String> {
        self.session
            .apply_view_intent(intent)
            .map_err(|e| format!("apply_view_intent: {e}"))
    }

    /// Returns fixed read-only A/B branch slots (`Ctrl+1`: Base, `Ctrl+2`: Option A, `Ctrl+3`: Option B).
    pub fn resolved_preview(
        &mut self,
        branch_override: Option<Option<&str>>,
        sel_override: Option<&[String]>,
    ) -> ResolvedPreviewProject {
        resolve_preview_project(
            &self.session,
            &self.review_sidecar,
            &mut self.preview_cache,
            branch_override,
            sel_override,
        )
    }

    pub fn preview_branch_slots(&self) -> Vec<PreviewBranchSlot> {
        let mut slots = vec![PreviewBranchSlot {
            slot: 1,
            branch_id: None,
            label: "Base Timeline (Read-Only)".into(),
            read_only: true,
            status: "active_source".into(),
        }];
        let real_candidates = sorted_real_branches(
            &self.session,
            self.review_sidecar.active_intent_id.as_deref(),
        );
        if !real_candidates.is_empty() {
            if let Some(br_a) = real_candidates.first() {
                slots.push(PreviewBranchSlot {
                    slot: 2,
                    branch_id: Some(br_a.branch_id.clone()),
                    label: format!("A: {}", br_a.hypothesis_label),
                    read_only: true,
                    status: br_a.status.as_str().to_string(),
                });
            }
            if let Some(br_b) = real_candidates.get(1) {
                slots.push(PreviewBranchSlot {
                    slot: 3,
                    branch_id: Some(br_b.branch_id.clone()),
                    label: format!("B: {}", br_b.hypothesis_label),
                    read_only: true,
                    status: br_b.status.as_str().to_string(),
                });
            } else {
                slots.push(PreviewBranchSlot {
                    slot: 3,
                    branch_id: None,
                    label: "B: 대체 후보 없음 (SingleSolution)".into(),
                    read_only: true,
                    status: "disabled_single_solution".into(),
                });
            }
            return slots;
        }

        let mut u07_candidates: Vec<_> = self.session.candidate_store().values().collect();
        u07_candidates.sort_by(|a, b| a.branch_id.cmp(&b.branch_id));
        if let Some(br_a) = u07_candidates.first() {
            slots.push(PreviewBranchSlot {
                slot: 2,
                branch_id: Some(br_a.branch_id.clone()),
                label: format!("A: {}", br_a.hypothesis_label),
                read_only: true,
                status: br_a.status.as_str().to_string(),
            });
        } else {
            slots.push(PreviewBranchSlot {
                slot: 2,
                branch_id: Some("ab_readonly_opt_a".into()),
                label: "Option A (Read-Only Preview)".into(),
                read_only: true,
                status: "read_only_fixture".into(),
            });
        }
        if let Some(br_b) = u07_candidates.get(1) {
            slots.push(PreviewBranchSlot {
                slot: 3,
                branch_id: Some(br_b.branch_id.clone()),
                label: format!("B: {}", br_b.hypothesis_label),
                read_only: true,
                status: br_b.status.as_str().to_string(),
            });
        } else {
            slots.push(PreviewBranchSlot {
                slot: 3,
                branch_id: Some("ab_readonly_opt_b".into()),
                label: "Option B (Read-Only Preview)".into(),
                read_only: true,
                status: "read_only_fixture".into(),
            });
        }
        slots
    }

    pub fn scan_media(&mut self) -> Vec<MediaScanEntry> {
        let Some(ref root) = self.media_root else {
            return Vec::new();
        };
        if !root.exists() {
            return Vec::new();
        }
        let mut proj = self.session.project().clone();
        scan_project_media_on_disk(&mut proj, root).unwrap_or_default()
    }

    /// Imports dropped/external files through the existing `ingest_manifest` +
    /// `probe_to_media_asset` path and registers each asset with the canonical
    /// `ManualCommand::AddAsset` pipeline. Files outside `media_root` are copied
    /// into `<media_root>/imported/` so existing relative-path rules keep working.
    pub fn import_media_files(
        &mut self,
        paths: &[String],
        cache_dir: &Path,
    ) -> Result<ImportedMediaResult, String> {
        self.import_media_files_with_role_hints(paths, &HashMap::new(), cache_dir)
    }

    pub fn import_media_files_with_role_hints(
        &mut self,
        paths: &[String],
        role_hints: &HashMap<String, AssetRole>,
        cache_dir: &Path,
    ) -> Result<ImportedMediaResult, String> {
        let trace = std::env::var_os("MONTACUT_TRACE_IMPORT").is_some();
        let t_start = Instant::now();
        let root = match self.media_root.clone() {
            Some(r) => r,
            None => {
                let r = cache_dir.join("media");
                self.media_root = Some(r.clone());
                r
            }
        };
        fs::create_dir_all(&root)
            .map_err(|e| format!("create media_root {}: {e}", root.display()))?;
        let root_canon = fs::canonicalize(&root)
            .map_err(|e| format!("canonicalize media_root {}: {e}", root.display()))?;

        let project_snapshot = self.session.project().clone();
        let existing_by_rel: HashMap<String, MediaAsset> = project_snapshot
            .assets
            .iter()
            .map(|a| (a.rel_path.clone(), a.clone()))
            .collect();
        let existing_ids: BTreeSet<String> = project_snapshot
            .assets
            .iter()
            .map(|a| a.asset_id.clone())
            .collect();
        let mut planned_ids = existing_ids.clone();
        let mut reserved_targets: BTreeSet<PathBuf> = project_snapshot
            .assets
            .iter()
            .map(|a| root.join(&a.rel_path))
            .collect();
        let mut items: Vec<ImportItem> = Vec::with_capacity(paths.len());
        let mut pending: Vec<PendingImport> = Vec::new();
        let mut rejected: Vec<ImportedMediaReject> = Vec::new();

        for raw in paths {
            let raw_path = raw.trim().to_string();
            let reject = |rejected: &mut Vec<ImportedMediaReject>, reason: String| {
                rejected.push(ImportedMediaReject {
                    path: raw_path.clone(),
                    reason,
                });
            };
            if raw_path.is_empty() {
                reject(&mut rejected, "빈 파일 경로입니다".into());
                continue;
            }
            let src = PathBuf::from(&raw_path);
            if !src.is_file() {
                reject(
                    &mut rejected,
                    format!("파일을 찾을 수 없습니다: {}", src.display()),
                );
                continue;
            }
            let Some(kind) = media_kind_for_import_path(&src) else {
                let ext = src
                    .extension()
                    .and_then(|s| s.to_str())
                    .map(|s| format!(".{s}"))
                    .unwrap_or_else(|| " 확장자 없음".into());
                reject(
                    &mut rejected,
                    format!(
                        "지원하지 않는 파일 형식({ext}) — 영상·오디오·이미지 파일만 가져올 수 있습니다"
                    ),
                );
                continue;
            };
            let src_canon = fs::canonicalize(&src).unwrap_or_else(|_| src.clone());
            let mut copied_target: Option<PathBuf> = None;
            let rel_path = if let Ok(rel) = src_canon.strip_prefix(&root_canon) {
                rel.to_string_lossy().replace('\\', "/")
            } else {
                let imported_dir = root.join("imported");
                if let Err(e) = fs::create_dir_all(&imported_dir) {
                    reject(
                        &mut rejected,
                        format!("가져오기 폴더 생성 실패: {e}"),
                    );
                    continue;
                }
                let file_name = src
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("dropped");
                let target = unique_import_target(&imported_dir, file_name, &reserved_targets);
                reserved_targets.insert(target.clone());
                copied_target = Some(target.clone());
                target
                    .strip_prefix(&root)
                    .map(|p| p.to_string_lossy().replace('\\', "/"))
                    .unwrap_or_else(|_| {
                        format!(
                            "imported/{}",
                            target
                                .file_name()
                                .and_then(|s| s.to_str())
                                .unwrap_or("dropped")
                        )
                    })
            };
            if rel_path.is_empty() {
                reject(&mut rejected, "가져오기 경로가 비어 있습니다".into());
                continue;
            }

            if let Some(existing) = existing_by_rel.get(&rel_path) {
                items.push(ImportItem::Existing(existing.clone()));
                continue;
            }

            let stem = sanitize_asset_stem(
                Path::new(&rel_path)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("media"),
            );
            let mut asset_id = format!("ast_drop_{stem}");
            let mut n = 2u32;
            while planned_ids.contains(&asset_id) {
                asset_id = format!("ast_drop_{stem}_{n}");
                n += 1;
            }
            planned_ids.insert(asset_id.clone());

            let hinted_role = role_hints
                .get(&raw_path)
                .or_else(|| role_hints.get(&rel_path))
                .or_else(|| {
                    src.file_name()
                        .and_then(|n| n.to_str())
                        .and_then(|n| role_hints.get(n))
                })
                .copied();
            let role = hinted_role.unwrap_or_else(|| {
                default_import_role(
                    kind,
                    &project_snapshot
                        .timeline
                        .sequence
                        .output_policy
                        .allowed_audio_roles,
                    &src,
                )
            });
            let manifest = IngestManifest {
                project_id: project_snapshot.project_id.clone(),
                media_root: root.clone(),
                sequence: project_snapshot.timeline.sequence.clone(),
                entries: vec![IngestManifestEntry {
                    asset_id: asset_id.clone(),
                    rel_path: rel_path.clone(),
                    media_kind: kind,
                    role,
                    sub_role: None,
                    source_part_id: None,
                    pool_status: PoolStatus::ActiveValid,
                    quarantine_reason: None,
                    rights_note: "dropped_external_file".into(),
                }],
            };
            let copy_src = copied_target.as_ref().map(|_| src.clone());
            let idx = pending.len();
            pending.push(PendingImport {
                raw_path,
                manifest,
                copied_target,
                copy_src,
            });
            items.push(ImportItem::Pending(idx));
        }

        let t_prepare = t_start.elapsed();
        let mut probe_results: Vec<Option<Result<MediaAsset, String>>> =
            (0..pending.len()).map(|_| None).collect();
        if !pending.is_empty() {
            let workers = std::thread::available_parallelism()
                .map(|n| n.get())
                .unwrap_or(4)
                .clamp(1, 8)
                .min(pending.len());
            if workers <= 1 {
                for (idx, p) in pending.iter().enumerate() {
                    probe_results[idx] = Some(probe_pending_import(p));
                }
            } else {
                let next = AtomicUsize::new(0);
                let results = Mutex::new(&mut probe_results);
                std::thread::scope(|scope| {
                    for _ in 0..workers {
                        scope.spawn(|| loop {
                            let idx = next.fetch_add(1, Ordering::Relaxed);
                            if idx >= pending.len() {
                                break;
                            }
                            let res = probe_pending_import(&pending[idx]);
                            if let Ok(mut guard) = results.lock() {
                                guard[idx] = Some(res);
                            }
                        });
                    }
                });
            }
        }
        let t_probe = t_start.elapsed();

        let item_count = items.len();
        let mut ordered: Vec<Option<MediaAsset>> = Vec::with_capacity(items.len());
        let mut new_assets: Vec<MediaAsset> = Vec::new();
        let mut new_positions: Vec<(usize, usize)> = Vec::new();
        for item in items {
            match item {
                ImportItem::Existing(asset) => ordered.push(Some(asset)),
                ImportItem::Pending(idx) => {
                    let res = probe_results[idx]
                        .take()
                        .unwrap_or_else(|| Err("미디어 분석 결과가 비어 있습니다".into()));
                    match res {
                        Ok(asset) => {
                            new_positions.push((ordered.len(), idx));
                            new_assets.push(asset);
                            ordered.push(None);
                        }
                        Err(reason) => {
                            rejected.push(ImportedMediaReject {
                                path: pending[idx].raw_path.clone(),
                                reason,
                            });
                            ordered.push(None);
                        }
                    }
                }
            }
        }
        if !new_assets.is_empty() {
            let batch_outcome = self.commit_manual(ManualCommand::AddAssets {
                assets: new_assets.clone(),
            });
            let batch_committed = matches!(batch_outcome, Ok(CommandOutcome::Committed { .. }));
            if batch_committed {
                for ((pos, _), asset) in new_positions.iter().zip(new_assets.into_iter()) {
                    ordered[*pos] = Some(asset);
                }
            } else {
                for ((pos, pending_idx), asset) in
                    new_positions.iter().zip(new_assets.into_iter())
                {
                    match self.commit_manual(ManualCommand::AddAsset {
                        asset: asset.clone(),
                    }) {
                        Ok(CommandOutcome::Committed { .. }) => ordered[*pos] = Some(asset),
                        Ok(CommandOutcome::Rejected { diagnostics, .. }) => {
                            let code = diagnostics
                                .first()
                                .map(|d| d.diagnostic.primary_code.as_str())
                                .unwrap_or("CONFLICT");
                            rejected.push(ImportedMediaReject {
                                path: pending[*pending_idx].raw_path.clone(),
                                reason: format!("자산 등록 거부: {code}"),
                            });
                        }
                        Ok(other) => {
                            rejected.push(ImportedMediaReject {
                                path: pending[*pending_idx].raw_path.clone(),
                                reason: format!(
                                    "자산 등록이 커밋되지 않았습니다: {other:?}"
                                ),
                            });
                        }
                        Err(e) => {
                            rejected.push(ImportedMediaReject {
                                path: pending[*pending_idx].raw_path.clone(),
                                reason: format!("자산 등록 실패: {e}"),
                            });
                        }
                    }
                }
            }
        }
        let assets: Vec<MediaAsset> = ordered.into_iter().flatten().collect();
        if trace {
            let total = t_start.elapsed();
            eprintln!(
                "[import-trace] prepare={:.1} probe={:.1} commit={:.1} total={:.1} items={} new={} rejected={}",
                t_prepare.as_secs_f64() * 1000.0,
                (t_probe - t_prepare).as_secs_f64() * 1000.0,
                (total - t_probe).as_secs_f64() * 1000.0,
                total.as_secs_f64() * 1000.0,
                item_count,
                assets.len(),
                rejected.len()
            );
        }

        Ok(ImportedMediaResult { assets, rejected })
    }

    pub fn relink_asset(
        &mut self,
        asset_id: &str,
        candidate_rel_path: &str,
        dry_run: bool,
    ) -> Result<RelinkReport, String> {
        self.relink_asset_with_policy(
            asset_id,
            candidate_rel_path,
            dry_run,
            RelinkHashPolicy::Verify,
        )
    }

    pub fn relink_asset_with_policy(
        &mut self,
        asset_id: &str,
        candidate_rel_path: &str,
        dry_run: bool,
        policy: RelinkHashPolicy,
    ) -> Result<RelinkReport, String> {
        let Some(ref root) = self.media_root else {
            return Err("media_root is not configured".into());
        };
        if let Some(ref mut store) = self.store {
            relink_asset_from_disk_with_policy(
                store,
                &mut self.session,
                asset_id,
                root,
                candidate_rel_path,
                dry_run,
                policy,
            )
            .map_err(|e| format!("relink_asset_from_disk: {e}"))
        } else {
            let cand = probe_relink_candidate(root, candidate_rel_path)
                .map_err(|e| format!("probe_relink_candidate: {e}"))?;
            if dry_run {
                let mut cloned = self.session.project().clone();
                relink_asset_with_policy(&mut cloned, asset_id, &cand, policy)
                    .map_err(|e| format!("relink dry_run: {e}"))
            } else {
                self.session
                    .relink_asset_with_policy(asset_id, &cand, policy)
                    .map_err(|e| format!("relink commit: {e}"))
            }
        }
    }

    pub fn pre_render_status(&self) -> PreRenderStatusDto {
        compute_pre_render_status(self.session.project(), self.media_root.as_deref())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guide_filenames_classify_as_guide_roles_without_matching_generic_names() {
        let allowed = [AssetRole::Bgm, AssetRole::Dialogue, AssetRole::Sfx];
        for name in [
            "vocal_guide.wav",
            "Vocal Guide.mp3",
            "my-vocalguide.flac",
            "보컬_가이드.wav",
        ] {
            assert_eq!(
                default_import_role(MediaKind::Audio, &allowed, Path::new(name)),
                AssetRole::VocalGuide,
                "{name}"
            );
        }
        for name in ["mr_guide.wav", "MR-Guide.m4a", "mrguide.wav", "엠알가이드.wav"] {
            assert_eq!(
                default_import_role(MediaKind::Audio, &allowed, Path::new(name)),
                AssetRole::MrGuide,
                "{name}"
            );
        }
        assert_eq!(
            default_import_role(MediaKind::Audio, &allowed, Path::new("song_guide.wav")),
            AssetRole::Bgm
        );
        assert_eq!(
            default_import_role(MediaKind::Audio, &allowed, Path::new("guideline.wav")),
            AssetRole::Bgm
        );
        assert_eq!(
            default_import_role(MediaKind::Video, &allowed, Path::new("vocal_guide.mp4")),
            AssetRole::Other
        );
    }

    #[test]
    fn corrupt_store_falls_back_to_project_json_and_preserves_damaged_store() {
        let base = std::env::temp_dir().join(format!(
            "montacut_corrupt_store_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let store = base.join("store");
        let cache = base.join("cache");
        fs::create_dir_all(store.join("generations/gen-000001")).unwrap();
        fs::write(
            store.join("generations/gen-000001/snapshot.json"),
            b"CORRUPT_SNAPSHOT",
        )
        .unwrap();
        fs::write(store.join("CURRENT"), b"{not-json").unwrap();
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../fixtures/synthetic/exchange/mv_v0.project.json");
        let host = ProjectHost::open_initial(Some(&store), Some(&fixture), None, &cache)
            .expect("corrupt store must not block opening the project");
        assert_ne!(host.store_dir.as_deref(), Some(store.as_path()));
        assert!(store.join("CURRENT").exists(), "damaged store preserved on disk");
        let report = host.open_report.as_ref().expect("open report");
        assert!(report.fallback_used);
        assert!(!report.warnings.is_empty());
        assert!(!host.session.project().timeline.clips.is_empty());
        let _ = fs::remove_dir_all(&base);
    }

    fn write_test_wav(path: &Path, freq: u32, ms: u32) {
        let sample_rate = 8000u32;
        let samples = sample_rate * ms / 1000;
        let mut data = Vec::with_capacity(samples as usize * 2);
        for i in 0..samples {
            let t = i as f32 / sample_rate as f32;
            let sample = ((t * freq as f32 * std::f32::consts::TAU).sin() * 12000.0) as i16;
            data.extend_from_slice(&sample.to_le_bytes());
        }
        let data_len = data.len() as u32;
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&sample_rate.to_le_bytes());
        bytes.extend_from_slice(&(sample_rate * 2).to_le_bytes());
        bytes.extend_from_slice(&2u16.to_le_bytes());
        bytes.extend_from_slice(&16u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data_len.to_le_bytes());
        bytes.extend_from_slice(&data);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }

    #[test]
    fn h88_undo_redo_prunes_dangling_selected_clip_ids() {
        use crate::selection_host::{
            SelectionEditReq, SelectionOperation, execute_selection_edit,
        };

        let base = std::env::temp_dir().join(format!(
            "montacut-h88-undo-selection-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let cache = base.join("cache");
        fs::create_dir_all(&cache).unwrap();
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../fixtures/synthetic/exchange/mv_v0.project.json");
        let mut host = ProjectHost::open_initial(None, Some(&fixture), None, &cache).unwrap();
        let clip_id = host
            .session
            .project()
            .timeline
            .clips
            .first()
            .expect("fixture clip")
            .clip_id
            .clone();
        host.apply_view_intent(SessionViewIntent::SelectClips(vec![clip_id.clone()]))
            .unwrap();

        let dup = execute_selection_edit(
            &mut host,
            &SelectionEditReq {
                operations: vec![SelectionOperation::Duplicate {
                    clip_ids: vec![clip_id.clone()],
                    offset_frames: Some(10),
                }],
                selected_clip_ids: vec![clip_id.clone()],
            },
        )
        .expect("duplicate recipe");
        assert!(!dup.new_clip_ids.is_empty());
        let dup_id = dup.new_clip_ids[0].clone();
        assert_eq!(
            host.session.view_state().selected_clip_ids,
            vec![dup_id.clone()]
        );

        host.commit_undo().expect("undo duplicate");
        let clips_after_undo: BTreeSet<String> = host
            .session
            .project()
            .timeline
            .clips
            .iter()
            .map(|c| c.clip_id.clone())
            .collect();
        assert!(!clips_after_undo.contains(&dup_id));
        assert!(
            host.session
                .view_state()
                .selected_clip_ids
                .iter()
                .all(|id| clips_after_undo.contains(id)),
            "undo left dangling selection: {:?}",
            host.session.view_state().selected_clip_ids
        );

        // Delete + undo/redo cycle must also never leave dangling IDs.
        host.apply_view_intent(SessionViewIntent::SelectClips(vec![clip_id.clone()]))
            .unwrap();
        execute_selection_edit(
            &mut host,
            &SelectionEditReq {
                operations: vec![SelectionOperation::Delete {
                    clip_ids: vec![clip_id.clone()],
                    ripple: false,
                }],
                selected_clip_ids: vec![clip_id.clone()],
            },
        )
        .expect("delete recipe");
        host.commit_undo().expect("undo delete");
        let restored: BTreeSet<String> = host
            .session
            .project()
            .timeline
            .clips
            .iter()
            .map(|c| c.clip_id.clone())
            .collect();
        assert!(restored.contains(&clip_id));
        assert!(
            host.session
                .view_state()
                .selected_clip_ids
                .iter()
                .all(|id| restored.contains(id)),
            "undo delete left dangling selection: {:?}",
            host.session.view_state().selected_clip_ids
        );
        host.commit_redo().expect("redo delete");
        let redone: BTreeSet<String> = host
            .session
            .project()
            .timeline
            .clips
            .iter()
            .map(|c| c.clip_id.clone())
            .collect();
        assert!(!redone.contains(&clip_id));
        assert!(
            host.session
                .view_state()
                .selected_clip_ids
                .iter()
                .all(|id| redone.contains(id)),
            "redo delete left dangling selection: {:?}",
            host.session.view_state().selected_clip_ids
        );
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn import_same_name_as_missing_registered_asset_copies_new_file() {
        let base = std::env::temp_dir().join(format!(
            "montacut-import-missing-name-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let media_root = base.join("media");
        let cache = base.join("cache");
        let first_src = base.join("in1/A.wav");
        let second_src = base.join("in2/A.wav");
        write_test_wav(&first_src, 440, 200);
        write_test_wav(&second_src, 880, 300);
        fs::create_dir_all(&media_root).unwrap();
        fs::create_dir_all(&cache).unwrap();
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../fixtures/synthetic/exchange/mv_v0.project.json");
        let mut host =
            ProjectHost::open_initial(None, Some(&fixture), Some(&media_root), &cache).unwrap();

        let first = host
            .import_media_files(&[first_src.to_string_lossy().into_owned()], &cache)
            .unwrap();
        assert!(first.rejected.is_empty(), "first rejected={:?}", first.rejected);
        assert_eq!(first.assets.len(), 1);
        let old_asset = first.assets[0].clone();
        assert_eq!(old_asset.rel_path, "imported/A.wav");
        assert!(media_root.join("imported/A.wav").is_file());

        // Simulate a detached/moved media file: registered path remains, file is absent.
        fs::remove_file(media_root.join("imported/A.wav")).unwrap();

        let second = host
            .import_media_files(&[second_src.to_string_lossy().into_owned()], &cache)
            .unwrap();
        assert!(second.rejected.is_empty(), "second rejected={:?}", second.rejected);
        assert_eq!(second.assets.len(), 1);
        let new_asset = &second.assets[0];
        assert_ne!(
            new_asset.asset_id, old_asset.asset_id,
            "same-name import must not return the existing asset when its registered path is missing"
        );
        assert_ne!(new_asset.rel_path, "imported/A.wav");
        assert_eq!(new_asset.rel_path, "imported/A_2.wav");
        assert_eq!(
            fs::read(media_root.join("imported/A_2.wav")).unwrap(),
            fs::read(&second_src).unwrap()
        );
        let project = host.session.project();
        let old = project
            .assets
            .iter()
            .find(|a| a.asset_id == old_asset.asset_id)
            .expect("old asset retained");
        assert_eq!(old.rel_path, "imported/A.wav");

        // Existing asset recovery remains a hash-verified relink once the original returns.
        fs::copy(&first_src, media_root.join("imported/A.wav")).unwrap();
        let report = host
            .relink_asset(&old_asset.asset_id, "imported/A.wav", false)
            .expect("hash-verified relink of original asset");
        assert_eq!(report.new_rel_path, "imported/A.wav");
        let _ = fs::remove_dir_all(&base);
    }
}
