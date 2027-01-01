use crate::projection::Projection;
use montacut_protocol::*;
use serde_json::{Value, json};
use std::collections::VecDeque;
struct Unit {
    id: Uuid,
    before: Value,
    after: Value,
    affected: Object,
    size: usize,
}
pub struct History {
    undo: VecDeque<Unit>,
    redo: Vec<Unit>,
    count: usize,
    bytes: usize,
}
impl Default for History {
    fn default() -> Self {
        Self {
            undo: Default::default(),
            redo: vec![],
            count: 128,
            bytes: 64 * MIB,
        }
    }
}
impl History {
    pub(crate) fn depths(&self) -> (usize, usize) {
        (self.undo.len(), self.redo.len())
    }
    pub fn flags(&self) -> Value {
        json!({"canUndo":!self.undo.is_empty(),"canRedo":!self.redo.is_empty()})
    }
    pub fn ensure_undoable(&self, before: &Value, after: &Value) -> Check {
        if self.count == 0 || canonical(before)?.len() + canonical(after)?.len() > self.bytes {
            return Err(ErrorCode::CommandRejected);
        }
        Ok(())
    }
    pub fn record(&mut self, current: &mut Value, after: &Value, r: &mut CommandResult) -> Check {
        let size = canonical(current)?.len() + canonical(after)?.len();
        let before = std::mem::take(current);
        self.redo.clear();
        let mut used: usize = self.undo.iter().map(|x| x.size).sum();
        while !self.undo.is_empty() && (self.undo.len() >= self.count || used + size > self.bytes) {
            used -= self.undo.pop_front().unwrap().size;
        }
        let id = crate::bootstrap::uuid();
        r.undo_unit_id = Some(id.clone());
        if size <= self.bytes && self.count > 0 {
            self.undo.push_back(Unit {
                id,
                before,
                after: after.clone(),
                affected: r.affected.clone(),
                size,
            });
        }
        Ok(())
    }
    pub fn restore(&mut self, undo: bool, r: &mut CommandResult) -> Check<(Value, Projection)> {
        let latest = if undo {
            self.undo.back()
        } else {
            self.redo.last()
        }
        .ok_or(ErrorCode::CommandRejected)?;
        let next = if undo { &latest.before } else { &latest.after }.clone();
        let view = Projection::new(&next)?;
        let unit = if undo {
            self.undo.pop_back()
        } else {
            self.redo.pop()
        }
        .unwrap();
        r.affected = unit.affected.clone();
        r.undo_unit_id = Some(unit.id.clone());
        if undo {
            self.redo.push(unit)
        } else {
            self.undo.push_back(unit)
        }
        Ok((next, view))
    }
}
#[cfg(test)]
impl History {
    pub fn set_limits(&mut self, count: usize, bytes: usize) {
        self.count = count;
        self.bytes = bytes;
    }
}
