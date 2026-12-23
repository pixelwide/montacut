//! Montacut intermediate representation (IR 0.2.1, U02).
//!
//! * [`time`] exact rational time, ranges and origin binding
//! * [`model`] the schema (Rust side of `src/lib/ir/types.ts`)
//! * [`canon`] canonical JSON and the four SHA-256 hashes
//! * [`framemap`] output correspondence table
//! * [`validate`] declarative validator, [`lint`] portability linter
//! * [`synthetic`] deterministic specimens, generator and exchange documents

// Style lints relaxed deliberately: nested `if let` keeps validator rules one-per-block
// readable; Ratio methods are fallible so they do not implement std::ops traits.
#![allow(
    clippy::collapsible_if,
    clippy::should_implement_trait,
    clippy::too_many_arguments
)]

pub mod canon;
pub mod exchange;
pub mod framemap;
pub mod lint;
pub mod model;
pub mod synthetic;
pub mod time;
pub mod validate;
pub mod wire;

/// Returns the crate package version for bootstrap smoke verification.
pub fn crate_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// Canonical form for comparing content SHA-256 values: strips an optional
/// `sha256:` prefix while keeping the digest bytes and comparison strictness
/// unchanged.
pub fn normalize_content_hash(hash: &str) -> &str {
    hash.strip_prefix("sha256:").unwrap_or(hash)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smoke_test() {
        assert_eq!(crate_version(), "0.1.0");
    }
}
