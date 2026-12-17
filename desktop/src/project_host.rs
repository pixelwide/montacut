use crate::review_host::{
    PreviewProjectCache, ResolvedPreviewProject, ReviewSidecarFile, resolve_preview_project,
    sorted_real_branches,
};
use crate::u07_harness::register_default_readonly_ab;
use montacut_core::command::{
    CommandOutcome, KeyboardIntent, ManualCommand, PointerIntent, SessionViewIntent,
    UndoRedoOutcome, normalize_keyboard, normalize_pointer,
};
use montacut_core::impact::ImpactPlan;
use montacut_core::relink::{MediaScanEntry, RelinkReport, relink_asset};
use montacut_core::session::Session;
use montacut_core::store::{GenerationMeta, ProjectStore, StoreOpenReport};
use montacut_ir::model::{DiagnosticEnvelope, Project};
use montacut_media::MediaError;
use montacut_media::recipe::{build_render_recipe, check_pre_render_gate};
use montacut_media::relink_fs::{probe_relink_candidate, relink_asset_from_disk, scan_project_media_on_disk};
use serde::Serialize;
use std::path::{Path, PathBuf};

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

pub struct ProjectHost {
    pub session: Session,
    pub store: Option<ProjectStore>,
    pub store_dir: Option<PathBuf>,
    pub media_root: Option<PathBuf>,
    pub open_report: Option<StoreOpenReport>,
    pub last_saved_rev: i64,
    pub review_sidecar: ReviewSidecarFile,
    pub preview_cache: PreviewProjectCache,
}

impl ProjectHost {
    pub fn open_initial(
        store_dir: Option<&Path>,
        project_path: Option<&Path>,
        media_root: Option<&Path>,
        cache_dir: &Path,
    ) -> Result<Self, String> {
        let resolved_media_root = media_root.map(Path::to_path_buf);

        // 1. Existing store directory recovery path
        if let Some(sdir) = store_dir {
            if sdir.join("CURRENT").exists() || sdir.join("generations").exists() {
                let (store, mut session, report) =
                    ProjectStore::open_store(sdir).map_err(|e| format!("open_store: {e}"))?;
                if let Some(ref mr) = resolved_media_root
                    && mr.exists()
                {
                    let mut p = session.project().clone();
                    let _ = scan_project_media_on_disk(&mut p, mr);
                }
                let saved_rev = session.project().current_rev;
                let _ = session.apply_view_intent(SessionViewIntent::ToggleSnap(true));
                register_default_readonly_ab(&mut session);
                let review_sidecar = ReviewSidecarFile::load_from_store_dir(Some(sdir));
                return Ok(Self {
                    session,
                    store: Some(store),
                    store_dir: Some(sdir.to_path_buf()),
                    media_root: resolved_media_root,
                    open_report: Some(report),
                    last_saved_rev: saved_rev,
                    review_sidecar,
                    preview_cache: PreviewProjectCache::default(),
                });
            }
            if let Some(p_path) = project_path {
                let (store, mut session, report) =
                    ProjectStore::init_from_project_file(sdir, p_path)
                        .map_err(|e| format!("init_from_project_file: {e}"))?;
                let saved_rev = session.project().current_rev;
                register_default_readonly_ab(&mut session);
                let review_sidecar = ReviewSidecarFile::load_from_store_dir(Some(sdir));
                return Ok(Self {
                    session,
                    store: Some(store),
                    store_dir: Some(sdir.to_path_buf()),
                    media_root: resolved_media_root,
                    open_report: Some(report),
                    last_saved_rev: saved_rev,
                    review_sidecar,
                    preview_cache: PreviewProjectCache::default(),
                });
            }
        }

        // 2. Project file specified (auto-create managed workspace store under cache_dir)
        if let Some(p_path) = project_path {
            let store_target = store_dir
                .map(Path::to_path_buf)
                .unwrap_or_else(|| cache_dir.join("stores").join("active"));
            if store_target.exists() {
                std::fs::remove_dir_all(&store_target).map_err(|e| e.to_string())?;
            }
            let (store, mut session, report) =
                ProjectStore::init_from_project_file(&store_target, p_path)
                    .map_err(|e| format!("init_from_project_file: {e}"))?;
            let saved_rev = session.project().current_rev;
            register_default_readonly_ab(&mut session);
            return Ok(Self {
                session,
                store: Some(store),
                store_dir: Some(store_target),
                media_root: resolved_media_root,
                open_report: Some(report),
                last_saved_rev: saved_rev,
                review_sidecar: ReviewSidecarFile::default(),
                preview_cache: PreviewProjectCache::default(),
            });
        }

        // 3. Fallback: try repository fixture mv_v0 or empty valid project placeholder
        let fallback_fixture = Path::new("fixtures/synthetic/exchange/mv_v0.project.json");
        if fallback_fixture.exists() {
            let raw = std::fs::read(fallback_fixture).map_err(|e| e.to_string())?;
            let project: Project = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
            let store_target = cache_dir.join("stores").join(&project.project_id);
            if store_target.exists() {
                std::fs::remove_dir_all(&store_target).map_err(|e| e.to_string())?;
            }
            let mut session = Session::new(project);
            register_default_readonly_ab(&mut session);
            let (store, _meta) = ProjectStore::init_handle(&store_target, &session)
                .map_err(|e| format!("init_handle: {e}"))?;
            let saved_rev = session.project().current_rev;
            return Ok(Self {
                session,
                store: Some(store),
                store_dir: Some(store_target),
                media_root: resolved_media_root,
                open_report: None,
                last_saved_rev: saved_rev,
                review_sidecar: ReviewSidecarFile::default(),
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
        self.last_saved_rev = session.project().current_rev;
        self.session = session;
        self.store = Some(store);
        self.store_dir = Some(store_target);
        self.open_report = Some(report);
        self.review_sidecar = ReviewSidecarFile::default();
        self.preview_cache.invalidate();
        Ok(())
    }

    pub fn load_project_value(&mut self, project: Project, cache_dir: &Path) -> Result<(), String> {
        let store_target = Self::fresh_store_dir(cache_dir, &project.project_id);
        let mut session = Session::new(project);
        register_default_readonly_ab(&mut session);
        let (store, _meta) = ProjectStore::init_handle(&store_target, &session)
            .map_err(|e| format!("init_handle: {e}"))?;
        self.last_saved_rev = session.project().current_rev;
        self.session = session;
        self.store = Some(store);
        self.store_dir = Some(store_target);
        self.open_report = None;
        self.review_sidecar = ReviewSidecarFile::default();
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
        let (store, mut session, report) = match ProjectStore::open_store(&sdir) {
            Ok(v) => v,
            Err(e) => {
                // 재개 실패 시에도 현재 세션은 유지하고, 저장 핸들 복원을 한 번 시도한다.
                if let Ok((restored, _session, _report)) = ProjectStore::open_store(&sdir) {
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
        let current_rev = session.project().current_rev;
        let state_hash = session.state_hash().map_err(|e| e.to_string())?;
        let frame_map_hash = session.frame_map_hash().map_err(|e| e.to_string())?;
        let can_undo = !session.undo_stack().is_empty();
        let can_redo = !session.redo_stack().is_empty();
        self.last_saved_rev = current_rev;
        self.session = session;
        self.store = Some(store);
        self.open_report = Some(report.clone());
        self.review_sidecar = ReviewSidecarFile::load_from_store_dir(Some(&sdir));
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
    }

    pub fn save_generation(&mut self) -> Result<GenerationMeta, String> {
        let Some(ref mut store) = self.store else {
            return Err("no active ProjectStore handle".into());
        };
        let meta = store
            .save_generation(&self.session)
            .map_err(|e| format!("save_generation: {e}"))?;
        self.last_saved_rev = self.session.project().current_rev;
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
        if let Some(ref mut store) = self.store {
            store
                .commit_undo(&mut self.session, false)
                .map_err(|e| format!("commit_undo: {e}"))
        } else {
            self.session
                .undo()
                .map_err(|e| format!("undo: {e}"))
        }
    }

    pub fn commit_redo(&mut self) -> Result<Option<UndoRedoOutcome>, String> {
        self.preview_cache.invalidate();
        if let Some(ref mut store) = self.store {
            store
                .commit_redo(&mut self.session, false)
                .map_err(|e| format!("commit_redo: {e}"))
        } else {
            self.session
                .redo()
                .map_err(|e| format!("redo: {e}"))
        }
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

    pub fn relink_asset(
        &mut self,
        asset_id: &str,
        candidate_rel_path: &str,
        dry_run: bool,
    ) -> Result<RelinkReport, String> {
        let Some(ref root) = self.media_root else {
            return Err("media_root is not configured".into());
        };
        if let Some(ref mut store) = self.store {
            relink_asset_from_disk(
                store,
                &mut self.session,
                asset_id,
                root,
                candidate_rel_path,
                dry_run,
            )
            .map_err(|e| format!("relink_asset_from_disk: {e}"))
        } else {
            let cand = probe_relink_candidate(root, candidate_rel_path)
                .map_err(|e| format!("probe_relink_candidate: {e}"))?;
            if dry_run {
                let mut cloned = self.session.project().clone();
                relink_asset(&mut cloned, asset_id, &cand)
                    .map_err(|e| format!("relink dry_run: {e}"))
            } else {
                self.session
                    .relink_asset(asset_id, &cand)
                    .map_err(|e| format!("relink commit: {e}"))
            }
        }
    }

    pub fn pre_render_status(&self) -> PreRenderStatusDto {
        let proj = self.session.project();
        let recipe = match build_render_recipe(proj) {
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
        let root = self.media_root.as_deref().unwrap_or(fallback_root);
        match check_pre_render_gate(proj, &recipe, root) {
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
}
