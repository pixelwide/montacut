//! Core editing, locking, history, and persistence engine for Montacut.
//!
//! M0 (`U01`) bootstrap skeleton; command pipeline and lock engine are
//! scheduled for `U03`–`U04`.

/// Verifies linkage with `montacut-ir` during M0 bootstrap.
pub fn ir_version() -> &'static str {
    montacut_ir::crate_version()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smoke_test() {
        assert_eq!(ir_version(), env!("CARGO_PKG_VERSION"));
    }
}
