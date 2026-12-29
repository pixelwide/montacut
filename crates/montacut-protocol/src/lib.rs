#![forbid(unsafe_code)]
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
pub type Object = Map<String, Value>;
pub type Check<T = ()> = Result<T, ErrorCode>;
pub(crate) fn require(ok: bool) -> Check {
    ok.then_some(()).ok_or(ErrorCode::InvalidArgument)
}

macro_rules! wire {
    ($name:ident { $($fields:tt)* }) => {
        #[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
        #[serde(rename_all = "camelCase")]
        pub struct $name { $($fields)* }
    };
}

// Serde's struct tag controls output only. Require the exact tag on input too.
macro_rules! message {
    ($name:ident, $tag:literal, { $($(#[$attr:meta])* pub $field:ident: $ty:ty),* $(,)? }) => {
        #[derive(Debug, Clone, Serialize, PartialEq)]
        #[serde(tag = "type", rename = $tag, rename_all = "camelCase")]
        pub struct $name {
            $($(#[$attr])* pub $field: $ty),*
        }
        impl<'de> Deserialize<'de> for $name {
            fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct Fields {
                    #[serde(rename = "type")]
                    tag: String,
                    $($(#[$attr])* $field: $ty),*
                }
                let fields = Fields::deserialize(d)?;
                if fields.tag != $tag {
                    return Err(serde::de::Error::custom("unexpected message type"));
                }
                Ok(Self { $($field: fields.$field),* })
            }
        }
    };
}

macro_rules! choices {
    ($name:ident { $($id:ident = $s:literal),+ $(,)? }) => {
        #[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
        pub enum $name {
            $(#[serde(rename = $s)] $id),+
        }
    };
}
macro_rules! string_type {
    ($name:ident,$check:expr) => {
        #[derive(Clone, Eq, PartialEq, Hash, Serialize, Deserialize)]
        #[serde(try_from = "String")]
        pub struct $name(String);
        impl TryFrom<String> for $name {
            type Error = &'static str;
            fn try_from(s: String) -> Result<Self, Self::Error> {
                if ($check)(&s) {
                    Ok(Self(s))
                } else {
                    Err("invalid string")
                }
            }
        }
        impl std::str::FromStr for $name {
            type Err = &'static str;
            fn from_str(s: &str) -> Result<Self, Self::Err> {
                s.to_owned().try_into()
            }
        }
    };
}
// Fields that may be explicitly null but must occur on the wire.
fn nullable<'de, T: Deserialize<'de>, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<T>, D::Error> {
    Option::deserialize(d)
}
mod canonical;
mod errors;
mod frame;
mod ids;
mod limits;
mod time;
mod version;
mod wire;
pub use {canonical::*, errors::*, frame::*, ids::*, limits::*, time::*, version::*, wire::*};
