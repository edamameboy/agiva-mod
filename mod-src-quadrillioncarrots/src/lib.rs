mod auth;
mod avatar;
mod effects;
mod hooks;
mod hud_layout;
mod il2cpp;
mod logger;
mod overlay;
mod settings;
mod ws_client;

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Once;

use windows_sys::Win32::Foundation::{HMODULE, TRUE};
use windows_sys::Win32::System::LibraryLoader::{
    DisableThreadLibraryCalls, GetProcAddress, LoadLibraryW,
};
use windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW;

const DLL_PROCESS_ATTACH: u32 = 1;

#[no_mangle]
pub unsafe extern "system" fn DllMain(
    hinst: HMODULE,
    reason: u32,
    _reserved: *mut c_void,
) -> i32 {
    if reason == DLL_PROCESS_ATTACH {
        DisableThreadLibraryCalls(hinst);
        hooks::start_bootstrap();
    }
    TRUE
}

// ============================================================================
// System32\version.dll Proxy Forwarding (17 exports)
// Loaded lazily outside DllMain so we never violate Windows loader lock rules.
// ============================================================================

static LOAD_ONCE: Once = Once::new();
#[no_mangle]
static VERSION_LOADED: AtomicBool = AtomicBool::new(false);

#[no_mangle]
static mut ORIG_GetFileVersionInfoA: usize = 0;
#[no_mangle]
static mut ORIG_GetFileVersionInfoByHandle: usize = 0;
#[no_mangle]
static mut ORIG_GetFileVersionInfoExA: usize = 0;
#[no_mangle]
static mut ORIG_GetFileVersionInfoExW: usize = 0;
#[no_mangle]
static mut ORIG_GetFileVersionInfoSizeA: usize = 0;
#[no_mangle]
static mut ORIG_GetFileVersionInfoSizeExA: usize = 0;
#[no_mangle]
static mut ORIG_GetFileVersionInfoSizeExW: usize = 0;
#[no_mangle]
static mut ORIG_GetFileVersionInfoSizeW: usize = 0;
#[no_mangle]
static mut ORIG_GetFileVersionInfoW: usize = 0;
#[no_mangle]
static mut ORIG_VerFindFileA: usize = 0;
#[no_mangle]
static mut ORIG_VerFindFileW: usize = 0;
#[no_mangle]
static mut ORIG_VerInstallFileA: usize = 0;
#[no_mangle]
static mut ORIG_VerInstallFileW: usize = 0;
#[no_mangle]
static mut ORIG_VerLanguageNameA: usize = 0;
#[no_mangle]
static mut ORIG_VerLanguageNameW: usize = 0;
#[no_mangle]
static mut ORIG_VerQueryValueA: usize = 0;
#[no_mangle]
static mut ORIG_VerQueryValueW: usize = 0;

unsafe fn resolve_sym(h: HMODULE, name: &[u8]) -> usize {
    GetProcAddress(h, name.as_ptr()).map(|f| f as usize).unwrap_or(0)
}

#[no_mangle]
pub unsafe extern "C" fn agiva_load_real_version() {
    LOAD_ONCE.call_once(|| {
        let mut sys_dir = [0u16; 260];
        let len = GetSystemDirectoryW(sys_dir.as_mut_ptr(), sys_dir.len() as u32) as usize;
        let suffix: Vec<u16> = "\\version.dll\0".encode_utf16().collect();
        let mut full = Vec::with_capacity(len + suffix.len());
        full.extend_from_slice(&sys_dir[..len]);
        full.extend_from_slice(&suffix);

        let h = LoadLibraryW(full.as_ptr());
        if !h.is_null() {
            ORIG_GetFileVersionInfoA = resolve_sym(h, b"GetFileVersionInfoA\0");
            ORIG_GetFileVersionInfoByHandle = resolve_sym(h, b"GetFileVersionInfoByHandle\0");
            ORIG_GetFileVersionInfoExA = resolve_sym(h, b"GetFileVersionInfoExA\0");
            ORIG_GetFileVersionInfoExW = resolve_sym(h, b"GetFileVersionInfoExW\0");
            ORIG_GetFileVersionInfoSizeA = resolve_sym(h, b"GetFileVersionInfoSizeA\0");
            ORIG_GetFileVersionInfoSizeExA = resolve_sym(h, b"GetFileVersionInfoSizeExA\0");
            ORIG_GetFileVersionInfoSizeExW = resolve_sym(h, b"GetFileVersionInfoSizeExW\0");
            ORIG_GetFileVersionInfoSizeW = resolve_sym(h, b"GetFileVersionInfoSizeW\0");
            ORIG_GetFileVersionInfoW = resolve_sym(h, b"GetFileVersionInfoW\0");
            ORIG_VerFindFileA = resolve_sym(h, b"VerFindFileA\0");
            ORIG_VerFindFileW = resolve_sym(h, b"VerFindFileW\0");
            ORIG_VerInstallFileA = resolve_sym(h, b"VerInstallFileA\0");
            ORIG_VerInstallFileW = resolve_sym(h, b"VerInstallFileW\0");
            ORIG_VerLanguageNameA = resolve_sym(h, b"VerLanguageNameA\0");
            ORIG_VerLanguageNameW = resolve_sym(h, b"VerLanguageNameW\0");
            ORIG_VerQueryValueA = resolve_sym(h, b"VerQueryValueA\0");
            ORIG_VerQueryValueW = resolve_sym(h, b"VerQueryValueW\0");
        }
        VERSION_LOADED.store(true, Ordering::Release);
    });
}

#[cfg(target_arch = "x86_64")]
core::arch::global_asm!(
    r#"
    .section .text
    agiva_ensure_loaded_stub:
        cmp byte ptr [rip + VERSION_LOADED], 0
        jne 1f
        push rax
        push rcx
        push rdx
        push r8
        push r9
        push r10
        push r11
        sub rsp, 40
        call agiva_load_real_version
        add rsp, 40
        pop r11
        pop r10
        pop r9
        pop r8
        pop rdx
        pop rcx
        pop rax
    1:
        ret

    .macro PROXY_EXPORT name
        .globl \name
    \name:
        cmp byte ptr [rip + VERSION_LOADED], 0
        jne 2f
        call agiva_ensure_loaded_stub
    2:
        jmp qword ptr [rip + ORIG_\name]
    .endm

    PROXY_EXPORT GetFileVersionInfoA
    PROXY_EXPORT GetFileVersionInfoByHandle
    PROXY_EXPORT GetFileVersionInfoExA
    PROXY_EXPORT GetFileVersionInfoExW
    PROXY_EXPORT GetFileVersionInfoSizeA
    PROXY_EXPORT GetFileVersionInfoSizeExA
    PROXY_EXPORT GetFileVersionInfoSizeExW
    PROXY_EXPORT GetFileVersionInfoSizeW
    PROXY_EXPORT GetFileVersionInfoW
    PROXY_EXPORT VerFindFileA
    PROXY_EXPORT VerFindFileW
    PROXY_EXPORT VerInstallFileA
    PROXY_EXPORT VerInstallFileW
    PROXY_EXPORT VerLanguageNameA
    PROXY_EXPORT VerLanguageNameW
    PROXY_EXPORT VerQueryValueA
    PROXY_EXPORT VerQueryValueW
    "#
);
