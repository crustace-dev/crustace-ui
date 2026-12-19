//! C ABI over Rune's embedding API.
//!
//! A host owns one retained element tree. The caller (Bun, through `bun:ffi`) sends commands as
//! JSON in Rune's embed wire format, steps frames, and reads back events as JSON. Strings returned
//! by this library are owned by the host and stay valid until the next call on the same host.
//!
//! Every function must be called from the thread that created the host.

use std::ffi::{CString, c_char};

use rune::Env;
use rune_embed::{HeadlessEmbed, NodeId, encode_events_json, parse_command_json};

pub struct Host {
    embed: HeadlessEmbed,
    out: CString,
    error: CString,
}

/// Keys an element may carry in the runtime for a node id.
///
/// The engine re-keys a memoised subtree root with its memo key, so lookups by the documented
/// element key miss it at the pinned revision. Try the memo key first, then the element key.
fn runtime_keys(id: u32) -> [String; 2] {
    [format!("embed:m:{id}"), NodeId(id).element_key()]
}

impl Host {
    fn set_error(&mut self, message: impl ToString) {
        self.error = to_cstring(message.to_string());
    }
}

fn to_cstring(text: String) -> CString {
    CString::new(text.replace('\0', "")).unwrap_or_default()
}

/// Creates a host with no window and no GPU. Returns null if the size or scale is invalid.
#[unsafe(no_mangle)]
pub extern "C" fn crustace_host_new(width: f32, height: f32, scale: f32) -> *mut Host {
    let valid = |v: f32| v.is_finite() && v > 0.0;
    if !valid(width) || !valid(height) || !valid(scale) {
        return std::ptr::null_mut();
    }
    let host = Host {
        embed: HeadlessEmbed::new((width, height), Env::new(true, scale)),
        out: CString::default(),
        error: CString::default(),
    };
    Box::into_raw(Box::new(host))
}

/// Destroys a host created by [`crustace_host_new`].
///
/// # Safety
/// `host` must come from [`crustace_host_new`] and must not be used afterwards.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn crustace_host_free(host: *mut Host) {
    if !host.is_null() {
        drop(unsafe { Box::from_raw(host) });
    }
}

/// Applies one command (`{"cmd":"patch","ops":[...]}` and the rest of Rune's embed commands).
/// Returns 1 if the tree changed, 0 if it did not, -1 on error (see [`crustace_last_error`]).
///
/// # Safety
/// `host` must be live and `json` must point to `len` readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn crustace_dispatch(host: *mut Host, json: *const u8, len: usize) -> i32 {
    let Some(host) = (unsafe { host.as_mut() }) else { return -1 };
    if json.is_null() {
        host.set_error("null command");
        return -1;
    }
    let bytes = unsafe { std::slice::from_raw_parts(json, len) };
    let text = match std::str::from_utf8(bytes) {
        Ok(text) => text,
        Err(err) => {
            host.set_error(err);
            return -1;
        }
    };
    let result = parse_command_json(text).and_then(|cmd| host.embed.dispatch(cmd));
    match result {
        Ok(changed) => i32::from(changed),
        Err(err) => {
            host.set_error(err);
            -1
        }
    }
}

/// Advances the runtime by `dt` seconds. Returns 1 if another frame is wanted (animation in
/// flight), 0 if the tree is at rest, -1 on a null host.
///
/// # Safety
/// `host` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn crustace_frame(host: *mut Host, dt: f64) -> i32 {
    let Some(host) = (unsafe { host.as_mut() }) else { return -1 };
    i32::from(host.embed.frame(dt))
}

/// Clicks the visible centre of a node. Returns 0 on success, -1 if it cannot be clicked.
///
/// # Safety
/// `host` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn crustace_click(host: *mut Host, id: u32) -> i32 {
    let Some(host) = (unsafe { host.as_mut() }) else { return -1 };
    let mut last = String::new();
    for key in runtime_keys(id) {
        match host.embed.runtime_mut().try_click(&key) {
            Ok(()) => return 0,
            Err(err) => last = format!("{err:?}"),
        }
    }
    host.set_error(last);
    -1
}

/// Sends a pointer event in logical points. `kind`: 0 move, 1 down, 2 up.
///
/// # Safety
/// `host` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn crustace_pointer(host: *mut Host, kind: u32, x: f32, y: f32) -> i32 {
    let Some(host) = (unsafe { host.as_mut() }) else { return -1 };
    match kind {
        0 => host.embed.pointer_move(x, y),
        1 => host.embed.pointer_down(x, y),
        2 => host.embed.pointer_up(x, y),
        _ => {
            host.set_error("unknown pointer event kind");
            return -1;
        }
    }
    0
}

/// Writes the last presented rectangle `[x, y, w, h]` of a node into `out`.
/// Returns 1 if the node is laid out, 0 if it is not.
///
/// # Safety
/// `host` must be live and `out` must point to four writable `f32`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn crustace_node_rect(host: *mut Host, id: u32, out: *mut f32) -> i32 {
    let Some(host) = (unsafe { host.as_mut() }) else { return -1 };
    if out.is_null() {
        return -1;
    }
    let runtime = host.embed.runtime();
    let rect = runtime_keys(id).iter().find_map(|key| runtime.presented(key).map(|(rect, _)| rect));
    match rect {
        Some(rect) => {
            unsafe { std::ptr::copy_nonoverlapping(rect.as_ptr(), out, 4) };
            1
        }
        None => 0,
    }
}

/// Drains pending events as a JSON array. Returns null on error.
///
/// # Safety
/// `host` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn crustace_take_events(host: *mut Host) -> *const c_char {
    let Some(host) = (unsafe { host.as_mut() }) else { return std::ptr::null() };
    let events = host.embed.drain_events();
    match encode_events_json(&events) {
        Ok(json) => {
            host.out = to_cstring(json);
            host.out.as_ptr()
        }
        Err(err) => {
            host.set_error(err);
            std::ptr::null()
        }
    }
}

/// Returns the accessibility tree as JSON.
///
/// # Safety
/// `host` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn crustace_accessibility_json(host: *mut Host) -> *const c_char {
    let Some(host) = (unsafe { host.as_mut() }) else { return std::ptr::null() };
    host.out = to_cstring(host.embed.runtime().accessibility_json().to_string());
    host.out.as_ptr()
}

/// Number of nodes in the retained tree.
///
/// # Safety
/// `host` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn crustace_node_count(host: *mut Host) -> u32 {
    let Some(host) = (unsafe { host.as_mut() }) else { return 0 };
    u32::try_from(host.embed.store().len()).unwrap_or(u32::MAX)
}

/// Message of the last failed call on this host.
///
/// # Safety
/// `host` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn crustace_last_error(host: *mut Host) -> *const c_char {
    let Some(host) = (unsafe { host.as_mut() }) else { return std::ptr::null() };
    host.error.as_ptr()
}
