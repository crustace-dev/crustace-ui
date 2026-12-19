import { dlopen, FFIType, suffix, type Pointer } from "bun:ffi"
import { resolve } from "node:path"

const defaultPath = resolve(import.meta.dir, "../../../native/target/release", `libcrustace_native.${suffix}`)

/** Opens the native library. Nothing graphical is loaded until this is called. */
export function openNative(path = process.env.CRUSTACE_NATIVE ?? defaultPath) {
  return dlopen(path, {
    crustace_host_new: { args: [FFIType.f32, FFIType.f32, FFIType.f32], returns: FFIType.ptr },
    crustace_host_free: { args: [FFIType.ptr], returns: FFIType.void },
    crustace_dispatch: { args: [FFIType.ptr, FFIType.ptr, FFIType.u64], returns: FFIType.i32 },
    crustace_frame: { args: [FFIType.ptr, FFIType.f64], returns: FFIType.i32 },
    crustace_click: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
    crustace_pointer: { args: [FFIType.ptr, FFIType.u32, FFIType.f32, FFIType.f32], returns: FFIType.i32 },
    crustace_node_rect: { args: [FFIType.ptr, FFIType.u32, FFIType.ptr], returns: FFIType.i32 },
    crustace_take_events: { args: [FFIType.ptr], returns: FFIType.cstring },
    crustace_accessibility_json: { args: [FFIType.ptr], returns: FFIType.cstring },
    crustace_node_count: { args: [FFIType.ptr], returns: FFIType.u32 },
    crustace_last_error: { args: [FFIType.ptr], returns: FFIType.cstring },
  }).symbols
}

export type Native = ReturnType<typeof openNative>
export type HostPointer = Pointer
