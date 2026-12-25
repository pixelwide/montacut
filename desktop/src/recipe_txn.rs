//! All-or-nothing transaction for multi-operation edit recipes.
//!
//! Recipe endpoints (`/api/range/edit`, `/api/selection/edit`,
//! `/api/audio/detach`, `/api/tracks/control`) can contain several
//! operations. Each operation is simulated on a cloned `Project` and staged as
//! a canonical `ManualCommand`; the whole batch is committed once through
//! `commit_manual_batch` so a failure in the middle leaves the live session,
//! undo/redo stacks, revision and project state hash completely untouched.

use crate::project_host::ProjectHost;
use montacut_core::command::{CommandOutcome, ManualCommand};
use montacut_core::manual::{ManualSimOutcome, execute_manual_on_clone};
use montacut_ir::model::Project;

pub fn outcome_error(out: CommandOutcome) -> String {
    match out {
        CommandOutcome::Committed { .. } => String::new(),
        CommandOutcome::ReviewPending { reason, .. } => format!("review pending: {reason:?}"),
        CommandOutcome::Rejected { diagnostics, .. } => diagnostics
            .first()
            .map(|d| {
                format!(
                    "{}:{}",
                    d.diagnostic.primary_code.as_str(),
                    d.detail.suggested_resolutions.join(",")
                )
            })
            .unwrap_or_else(|| "REJECTED".into()),
    }
}

pub struct RecipeTxn {
    pub working: Project,
    pub commands: Vec<ManualCommand>,
    next_rev: i64,
}

impl RecipeTxn {
    pub fn new(host: &ProjectHost) -> Self {
        Self {
            working: host.session.project().clone(),
            commands: Vec::new(),
            next_rev: host.session.max_issued_rev() + 1,
        }
    }

    pub fn stage(&mut self, cmd: ManualCommand) -> Result<(), String> {
        let out = execute_manual_on_clone(&self.working, &cmd, self.next_rev)
            .map_err(|e| format!("recipe simulate: {e}"))?;
        match out {
            ManualSimOutcome::Ready { after, .. } => {
                self.working = after;
                self.commands.push(cmd);
                Ok(())
            }
            ManualSimOutcome::Rejected {
                impact_plan,
                diagnostics,
            } => Err(outcome_error(CommandOutcome::Rejected {
                impact_plan,
                diagnostics,
            })),
            ManualSimOutcome::Pending {
                reason,
                impact_plan,
                diagnostics,
                pending_anchors,
                pending_flash_ranges,
            } => Err(outcome_error(CommandOutcome::ReviewPending {
                reason,
                impact_plan,
                diagnostics,
                pending_anchors,
                pending_flash_ranges,
            })),
        }
    }

    pub fn commit(self, host: &mut ProjectHost) -> Result<(), String> {
        if self.commands.is_empty() {
            return Ok(());
        }
        let before_session = host.session.clone();
        let out = match host.commit_manual_batch(self.commands) {
            Ok(out) => out,
            Err(e) => {
                host.session = before_session;
                host.preview_cache.invalidate();
                return Err(e);
            }
        };
        if matches!(out, CommandOutcome::Committed { .. }) {
            Ok(())
        } else {
            host.session = before_session;
            host.preview_cache.invalidate();
            Err(outcome_error(out))
        }
    }
}
