//! Multi-CPU / multi-GPU device pool scheduler (`U13-P5`).
//!
//! The scheduler only distributes proxy generation, waveform extraction, batch
//! decode and multi-range hardware encode work. Bit-exact comparisons
//! (`CompareMode::SwBitExact`) are always pinned to `threads=1`, `gpu=none`.
//! Throughput multipliers stay `UNVERIFIED` until physical multi-device runs (`U13-H2`).

use crate::hardware_probe::HardwareTopology;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceSchedulerConfig {
    pub cpu_worker_budget: usize,
    pub gpu_device_indices: Vec<usize>,
    pub deterministic_single_thread: bool,
}

impl DeviceSchedulerConfig {
    pub fn from_topology(topology: &HardwareTopology) -> Self {
        let cpu_worker_budget = topology.logical_cpu_cores.unwrap_or(1).max(1);
        let gpu_device_indices = (0..topology.gpu_adapters.len()).collect();
        Self {
            cpu_worker_budget,
            gpu_device_indices,
            deterministic_single_thread: false,
        }
    }

    pub fn sanitized(&self) -> Self {
        let mut gpu_device_indices = self.gpu_device_indices.clone();
        gpu_device_indices.sort_unstable();
        gpu_device_indices.dedup();
        Self {
            cpu_worker_budget: self.cpu_worker_budget.max(1),
            gpu_device_indices,
            deterministic_single_thread: self.deterministic_single_thread,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CompareMode {
    SwBitExact,
    Standard,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EffectiveSchedule {
    pub threads: usize,
    pub gpu_device_indices: Vec<usize>,
    pub gpu_enabled: bool,
    pub deterministic_single_thread: bool,
}

pub fn resolve_schedule(
    config: &DeviceSchedulerConfig,
    mode: CompareMode,
) -> EffectiveSchedule {
    let force_single =
        matches!(mode, CompareMode::SwBitExact) || config.deterministic_single_thread;
    if force_single {
        return EffectiveSchedule {
            threads: 1,
            gpu_device_indices: Vec::new(),
            gpu_enabled: false,
            deterministic_single_thread: true,
        };
    }

    let sanitized = config.sanitized();
    EffectiveSchedule {
        threads: sanitized.cpu_worker_budget,
        gpu_enabled: !sanitized.gpu_device_indices.is_empty(),
        gpu_device_indices: sanitized.gpu_device_indices,
        deterministic_single_thread: false,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DeviceKind {
    Cpu,
    Gpu,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceSlot {
    pub kind: DeviceKind,
    pub index: usize,
}

#[derive(Debug, Clone)]
pub struct BatchFailure<E> {
    pub task_index: usize,
    pub device: Option<DeviceSlot>,
    pub error: Option<E>,
}

#[derive(Debug, Clone)]
pub struct IsolatedBatchOutcome<O, E> {
    pub completed: Vec<(usize, DeviceSlot, O)>,
    pub failed: Vec<BatchFailure<E>>,
    pub isolated_devices: Vec<DeviceSlot>,
}

#[derive(Debug, Clone)]
pub struct DevicePool {
    schedule: EffectiveSchedule,
    cpu_slots: Vec<DeviceSlot>,
    gpu_slots: Vec<DeviceSlot>,
    next_cpu: usize,
    next_gpu: usize,
    isolated: Vec<DeviceSlot>,
}

impl DevicePool {
    pub fn new(config: &DeviceSchedulerConfig, mode: CompareMode) -> Self {
        let schedule = resolve_schedule(config, mode);
        let cpu_slots = (0..schedule.threads)
            .map(|index| DeviceSlot {
                kind: DeviceKind::Cpu,
                index,
            })
            .collect();
        let gpu_slots = schedule
            .gpu_device_indices
            .iter()
            .map(|&index| DeviceSlot {
                kind: DeviceKind::Gpu,
                index,
            })
            .collect();
        Self {
            schedule,
            cpu_slots,
            gpu_slots,
            next_cpu: 0,
            next_gpu: 0,
            isolated: Vec::new(),
        }
    }

    pub fn schedule(&self) -> &EffectiveSchedule {
        &self.schedule
    }

    pub fn cpu_slots(&self) -> &[DeviceSlot] {
        &self.cpu_slots
    }

    pub fn gpu_slots(&self) -> &[DeviceSlot] {
        &self.gpu_slots
    }

    pub fn isolated_devices(&self) -> &[DeviceSlot] {
        &self.isolated
    }

    pub fn is_isolated(&self, slot: DeviceSlot) -> bool {
        self.isolated.contains(&slot)
    }

    pub fn isolate(&mut self, slot: DeviceSlot) {
        if !self.isolated.contains(&slot) {
            self.isolated.push(slot);
        }
    }

    pub fn restore(&mut self, slot: DeviceSlot) {
        self.isolated.retain(|existing| *existing != slot);
    }

    pub fn healthy_devices(&self, kind: DeviceKind) -> Vec<DeviceSlot> {
        let slots = match kind {
            DeviceKind::Cpu => &self.cpu_slots,
            DeviceKind::Gpu => &self.gpu_slots,
        };
        slots
            .iter()
            .copied()
            .filter(|slot| !self.isolated.contains(slot))
            .collect()
    }

    /// Round-robin over healthy devices of `kind`; returns `None` when none remain.
    pub fn next_device(&mut self, kind: DeviceKind) -> Option<DeviceSlot> {
        let healthy = self.healthy_devices(kind);
        if healthy.is_empty() {
            return None;
        }
        let cursor = match kind {
            DeviceKind::Cpu => &mut self.next_cpu,
            DeviceKind::Gpu => &mut self.next_gpu,
        };
        let slot = healthy[*cursor % healthy.len()];
        *cursor = cursor.wrapping_add(1);
        Some(slot)
    }

    /// Assign `task_count` tasks round-robin to healthy devices of `kind`.
    pub fn dispatch_batch(
        &mut self,
        kind: DeviceKind,
        task_count: usize,
    ) -> Vec<Option<DeviceSlot>> {
        (0..task_count)
            .map(|_| self.next_device(kind))
            .collect()
    }

    /// Execute tasks with per-device error isolation.
    ///
    /// A failing device is isolated and the current task is retried on the next
    /// healthy device. If all devices of `kind` fail (or none exist), the task
    /// is recorded in `failed` without panicking.
    pub fn execute_isolated<T, O, E>(
        &mut self,
        kind: DeviceKind,
        tasks: &[T],
        mut operation: impl FnMut(&DeviceSlot, &T) -> Result<O, E>,
    ) -> IsolatedBatchOutcome<O, E> {
        let mut completed = Vec::new();
        let mut failed = Vec::new();
        let total_slots = self.cpu_slots.len() + self.gpu_slots.len();
        let max_attempts = total_slots.max(1) + 1;

        for (task_index, task) in tasks.iter().enumerate() {
            let mut success = false;
            let mut last_failure: Option<(DeviceSlot, E)> = None;
            let mut attempts = 0usize;

            loop {
                let Some(slot) = self.next_device(kind) else {
                    break;
                };
                attempts += 1;
                match operation(&slot, task) {
                    Ok(value) => {
                        completed.push((task_index, slot, value));
                        success = true;
                        break;
                    }
                    Err(error) => {
                        self.isolate(slot);
                        last_failure = Some((slot, error));
                    }
                }
                if attempts >= max_attempts {
                    break;
                }
            }

            if !success {
                let (device, error) = match last_failure {
                    Some((slot, error)) => (Some(slot), Some(error)),
                    None => (None, None),
                };
                failed.push(BatchFailure {
                    task_index,
                    device,
                    error,
                });
            }
        }

        IsolatedBatchOutcome {
            completed,
            failed,
            isolated_devices: self.isolated.clone(),
        }
    }
}
