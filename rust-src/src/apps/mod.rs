//! Application inventory, window actions, and previews.

pub(crate) mod commands;
pub(crate) mod discord;
pub(crate) mod preview;
pub(crate) mod shell_hook;
mod snapshot;
mod windows;

pub(crate) use windows::*;
