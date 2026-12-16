use std::os::raw::c_void;
use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use windows_sys::Win32::System::Memory::{VirtualProtect, PAGE_READWRITE};

use crate::auth;
use crate::effects;
use crate::hud_layout;
use crate::il2cpp::{self, Il2CppObject};
use crate::logger;
use crate::overlay;
use crate::settings;
use crate::ws_client;

type GameUpdateFn = unsafe extern "C" fn(this: Il2CppObject, method_info: *const c_void);

static mut ORIG_GAME_UPDATE: Option<GameUpdateFn> = None;
static HOOK_INSTALLED: AtomicBool = AtomicBool::new(false);

unsafe fn pe_image_size(base: usize) -> usize {
    if base == 0 {
        return 0;
    }
    let dos = base as *const u8;
    if *dos != b'M' || *dos.add(1) != b'Z' {
        return 0;
    }
    let e_lfanew = ptr::read_unaligned(dos.add(0x3C) as *const u32) as usize;
    let nt = dos.add(e_lfanew);
    // OptionalHeader.SizeOfImage is at offset 24 + 56 = 80 from NT signature on x64
    ptr::read_unaligned(nt.add(24 + 56) as *const u32) as usize
}

pub fn start_bootstrap() {
    let is_game_exe = std::env::current_exe()
        .ok()
        .and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase()))
        .map(|name| name == "quadrillion_carrots.exe")
        .unwrap_or(false);
    if !is_game_exe {
        return;
    }

    std::thread::spawn(|| {
        logger::init();
        ws_client::start_worker();

        for _ in 0..120 {
            unsafe {
                if il2cpp::init_api().is_ok() {
                    if let Some(a) = il2cpp::api() {
                        let dom = (a.domain_get)();
                        if !dom.is_null() {
                            (a.thread_attach)(dom);
                            let ac = il2cpp::find_image("Assembly-CSharp.dll");
                            if !ac.is_null() && install_game_update_hook(ac, a.game_assembly_base) {
                                HOOK_INSTALLED.store(true, Ordering::SeqCst);
                                return;
                            }
                        }
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        logger::error("[Hook] Timed out waiting to hook QuadrillionCarrots.Game::Update");
    });
}

unsafe fn install_game_update_hook(ac: *mut c_void, ga_base: usize) -> bool {
    let game_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Game");
    if game_cls.is_null() {
        return false;
    }
    let m_update = il2cpp::find_method(game_cls, "Update", 0);
    if m_update.is_null() {
        logger::warn("[Hook] QuadrillionCarrots.Game::Update not found");
        return false;
    }

    let img_size = pe_image_size(ga_base);
    let method_ptr = ptr::read_unaligned(m_update as *const usize);
    if img_size == 0 || method_ptr < ga_base || method_ptr >= ga_base + img_size {
        logger::error(&format!(
            "[Hook] MethodInfo.methodPointer (0x{method_ptr:x}) outside GameAssembly (0x{ga_base:x}..+0x{img_size:x})"
        ));
        return false;
    }

    ORIG_GAME_UPDATE = Some(std::mem::transmute(method_ptr));
    let mut old_prot: u32 = 0;
    if VirtualProtect(m_update, 16, PAGE_READWRITE, &mut old_prot) == 0 {
        logger::error("[Hook] VirtualProtect on MethodInfo failed");
        return false;
    }
    ptr::write_unaligned(m_update as *mut usize, hooked_game_update as *const () as usize);
    let mut unused: u32 = 0;
    VirtualProtect(m_update, 16, old_prot, &mut unused);

    logger::info(&format!(
        "[Hook] Swapped MethodInfo.methodPointer for QuadrillionCarrots.Game::Update (orig=0x{method_ptr:x})"
    ));
    true
}

unsafe fn get_unscaled_dt() -> f32 {
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let time_cls = il2cpp::find_class(core, "UnityEngine", "Time");
    let m = il2cpp::find_method(time_cls, "get_unscaledDeltaTime", 0);
    if let Some(res) = il2cpp::invoke(m, ptr::null_mut(), &mut [], "Time.get_unscaledDeltaTime") {
        if let Some(v) = il2cpp::unbox::<f32>(res) {
            if v.is_finite() && v > 0.0 && v < 0.5 {
                return v;
            }
        }
    }
    0.016
}

unsafe extern "C" fn hooked_game_update(this: Il2CppObject, method_info: *const c_void) {
    if let Some(orig) = ORIG_GAME_UPDATE {
        orig(this, method_info);
    }

    let _ = std::panic::catch_unwind(|| {
        il2cpp::attach_current_thread();
        let dt = get_unscaled_dt();

        auth::enforce_lock_on_main_thread();
        settings::poll_input();
        hud_layout::tick(dt);

        if auth::is_authorized() {
            for eff in ws_client::drain_effects() {
                effects::dispatch(&eff.effect_id, &eff.label, &eff.user, eff.coins, &eff.avatar_url, true);
            }
            effects::tick(dt);
        }

        let timers = effects::active_timer_list();
        if let Some((win_id, win_label, win_user)) = overlay::tick(dt, &timers) {
            if auth::is_authorized() {
                effects::dispatch(&win_id, &win_label, &win_user, 1, "", false);
            }
        }
    });
}
