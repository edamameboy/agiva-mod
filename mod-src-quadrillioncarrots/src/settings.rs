use std::collections::HashMap;
use std::fs;
use std::ptr;
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use windows_sys::Win32::Foundation::{HWND, POINT, RECT};
use windows_sys::Win32::Graphics::Gdi::ScreenToClient;
use windows_sys::Win32::System::Threading::GetCurrentProcessId;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetClientRect, GetCursorPos, GetForegroundWindow, GetWindowThreadProcessId,
};

use crate::auth;
use crate::il2cpp;
use crate::logger;
use crate::overlay;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct ModSettings {
    pub robot_carrot_min: i32,
    pub robot_carrot_max: i32,
    pub replant_base_count: i32,
    pub replant_per_coin: i32,
    pub coin_tip_per_coin: i32,
    pub big_coins_base: i32,
    pub tax_percent: i32,
    pub explosive_max_count: i32,
    pub jail_duration_sec: i32,
    pub flashbang_duration_sec: i32,
    pub hud_compact_9x16: bool,
    pub hud_safe_width: i32,
    pub show_overlay: bool,
}

impl Default for ModSettings {
    fn default() -> Self {
        Self {
            robot_carrot_min: 15,
            robot_carrot_max: 20,
            replant_base_count: 10,
            replant_per_coin: 2,
            coin_tip_per_coin: 35,
            big_coins_base: 2500,
            tax_percent: 30,
            explosive_max_count: 3,
            jail_duration_sec: 10,
            flashbang_duration_sec: 4,
            hud_compact_9x16: true,
            hud_safe_width: 920,
            show_overlay: true,
        }
    }
}

pub const ROW_COUNT: usize = 11;

pub struct RowSpec {
    pub label: &'static str,
    pub unit: &'static str,
}

pub const ROW_SPECS: [RowSpec; ROW_COUNT] = [
    RowSpec { label: "Min Wortel per Bot", unit: " btr" },
    RowSpec { label: "Maks Wortel per Bot", unit: " btr" },
    RowSpec { label: "Tanam Ulang Dasar", unit: " wortel" },
    RowSpec { label: "Tanam Ulang / Koin", unit: " wortel" },
    RowSpec { label: "Sawer Koin / Koin", unit: " koin" },
    RowSpec { label: "Koin Sultan Dasar", unit: " koin" },
    RowSpec { label: "Pajak Koin (%)", unit: "%" },
    RowSpec { label: "Maks Wortel Bom", unit: " buah" },
    RowSpec { label: "Durasi Penjara", unit: "s" },
    RowSpec { label: "Durasi Flashbang", unit: "s" },
    RowSpec { label: "Lebar HUD 9:16", unit: "px" },
];

struct SettingsRuntime {
    data: ModSettings,
    loaded: bool,
    menu_open: bool,
    selected_row: usize,
    prev_keys: HashMap<i32, bool>,
    prev_lock_state: i32,
    prev_cursor_visible: bool,
}

impl Default for SettingsRuntime {
    fn default() -> Self {
        Self {
            data: ModSettings::default(),
            loaded: false,
            menu_open: false,
            selected_row: 0,
            prev_keys: HashMap::new(),
            prev_lock_state: 1,
            prev_cursor_visible: false,
        }
    }
}

static STATE: OnceLock<Mutex<SettingsRuntime>> = OnceLock::new();

fn rt() -> &'static Mutex<SettingsRuntime> {
    STATE.get_or_init(|| Mutex::new(SettingsRuntime::default()))
}

fn settings_path() -> std::path::PathBuf {
    logger::game_dir().join("agiva_mod_settings.json")
}

pub fn ensure_loaded() {
    let Ok(mut g) = rt().lock() else { return; };
    if g.loaded {
        return;
    }
    g.loaded = true;
    let p = settings_path();
    if let Ok(raw) = fs::read_to_string(&p) {
        if let Ok(parsed) = serde_json::from_str::<ModSettings>(&raw) {
            g.data = clamp_settings(parsed);
            logger::info("[Settings] Loaded agiva_mod_settings.json");
            return;
        }
    }
    save_internal(&g.data);
}

fn clamp_settings(mut s: ModSettings) -> ModSettings {
    s.robot_carrot_min = s.robot_carrot_min.clamp(1, 100);
    s.robot_carrot_max = s.robot_carrot_max.clamp(s.robot_carrot_min, 100);
    s.replant_base_count = s.replant_base_count.clamp(1, 100);
    s.replant_per_coin = s.replant_per_coin.clamp(0, 20);
    s.coin_tip_per_coin = s.coin_tip_per_coin.clamp(5, 500);
    s.big_coins_base = s.big_coins_base.clamp(200, 25000);
    s.tax_percent = s.tax_percent.clamp(5, 90);
    s.explosive_max_count = s.explosive_max_count.clamp(1, 10);
    s.jail_duration_sec = s.jail_duration_sec.clamp(3, 30);
    s.flashbang_duration_sec = s.flashbang_duration_sec.clamp(1, 12);
    s.hud_safe_width = s.hud_safe_width.clamp(600, 1920);
    s
}

fn save_internal(s: &ModSettings) {
    if let Ok(json) = serde_json::to_string_pretty(s) {
        let _ = fs::write(settings_path(), json);
    }
}

pub fn get() -> ModSettings {
    ensure_loaded();
    rt().lock().map(|g| g.data.clone()).unwrap_or_default()
}

pub fn is_menu_open() -> bool {
    rt().lock().map(|g| g.menu_open).unwrap_or(false)
}

pub fn selected_row() -> usize {
    rt().lock().map(|g| g.selected_row).unwrap_or(0)
}

pub fn row_value(s: &ModSettings, idx: usize) -> i32 {
    match idx {
        0 => s.robot_carrot_min,
        1 => s.robot_carrot_max,
        2 => s.replant_base_count,
        3 => s.replant_per_coin,
        4 => s.coin_tip_per_coin,
        5 => s.big_coins_base,
        6 => s.tax_percent,
        7 => s.explosive_max_count,
        8 => s.jail_duration_sec,
        9 => s.flashbang_duration_sec,
        10 => s.hud_safe_width,
        _ => 0,
    }
}

fn adjust_row(s: &mut ModSettings, idx: usize, dir: i32, big: bool) {
    let mul = if big { 2 } else { 1 } * dir;
    let bot_step = if big { 5 } else { 1 } * dir;
    match idx {
        0 => {
            s.robot_carrot_min = (s.robot_carrot_min + bot_step).clamp(1, 100);
            if s.robot_carrot_max < s.robot_carrot_min {
                s.robot_carrot_max = s.robot_carrot_min;
            }
        }
        1 => {
            s.robot_carrot_max = (s.robot_carrot_max + bot_step).clamp(1, 100);
            if s.robot_carrot_min > s.robot_carrot_max {
                s.robot_carrot_min = s.robot_carrot_max;
            }
        }
        2 => s.replant_base_count = (s.replant_base_count + 5 * mul).clamp(1, 100),
        3 => s.replant_per_coin = (s.replant_per_coin + 1 * mul).clamp(0, 20),
        4 => s.coin_tip_per_coin = (s.coin_tip_per_coin + 10 * mul).clamp(5, 500),
        5 => s.big_coins_base = (s.big_coins_base + 500 * mul).clamp(200, 25000),
        6 => s.tax_percent = (s.tax_percent + 5 * mul).clamp(5, 90),
        7 => s.explosive_max_count = (s.explosive_max_count + 1 * mul).clamp(1, 10),
        8 => s.jail_duration_sec = (s.jail_duration_sec + 2 * mul).clamp(3, 30),
        9 => s.flashbang_duration_sec = (s.flashbang_duration_sec + 1 * mul).clamp(1, 12),
        10 => s.hud_safe_width = (s.hud_safe_width + 40 * mul).clamp(600, 1920),
        _ => {}
    }
}

unsafe fn is_our_window_foreground() -> Option<HWND> {
    let hwnd = GetForegroundWindow();
    if hwnd.is_null() {
        return None;
    }
    let mut pid: u32 = 0;
    GetWindowThreadProcessId(hwnd, &mut pid);
    if pid == GetCurrentProcessId() {
        Some(hwnd)
    } else {
        None
    }
}

unsafe fn key_just_pressed(g: &mut SettingsRuntime, vk: i32) -> bool {
    let down = (GetAsyncKeyState(vk) as u16 & 0x8000) != 0;
    let was = g.prev_keys.insert(vk, down).unwrap_or(false);
    down && !was
}

unsafe fn key_down(vk: i32) -> bool {
    (GetAsyncKeyState(vk) as u16 & 0x8000) != 0
}

unsafe fn get_cursor_state() -> (i32, bool) {
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let cursor_cls = il2cpp::find_class(core, "UnityEngine", "Cursor");
    let m_lock = il2cpp::find_method(cursor_cls, "get_lockState", 0);
    let m_vis = il2cpp::find_method(cursor_cls, "get_visible", 0);
    let lock_val = il2cpp::invoke(m_lock, ptr::null_mut(), &mut [], "Cursor.get_lockState")
        .and_then(|o| il2cpp::unbox::<i32>(o))
        .unwrap_or(1);
    let vis_val = il2cpp::invoke(m_vis, ptr::null_mut(), &mut [], "Cursor.get_visible")
        .and_then(|o| il2cpp::unbox::<u8>(o))
        .unwrap_or(0)
        != 0;
    (lock_val, vis_val)
}

unsafe fn set_cursor_state(mut lock_mode: i32, visible: bool) {
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let cursor_cls = il2cpp::find_class(core, "UnityEngine", "Cursor");
    let m_lock = il2cpp::find_method(cursor_cls, "set_lockState", 1);
    let m_vis = il2cpp::find_method(cursor_cls, "set_visible", 1);
    il2cpp::invoke(m_lock, ptr::null_mut(), &mut [(&mut lock_mode as *mut i32).cast()], "Cursor.set_lockState");
    let mut vis_b: u8 = if visible { 1 } else { 0 };
    il2cpp::invoke(m_vis, ptr::null_mut(), &mut [(&mut vis_b as *mut u8).cast()], "Cursor.set_visible");
}

pub unsafe fn poll_input() {
    ensure_loaded();

    let Some(hwnd) = is_our_window_foreground() else {
        return;
    };

    if auth::is_locked_unauthorized() {
        if let Ok(mut g) = rt().lock() {
            g.menu_open = false;
        }
        return;
    }

    const VK_LBUTTON: i32 = 0x01;
    const VK_SHIFT: i32 = 0x10;
    const VK_ESCAPE: i32 = 0x1B;
    const VK_LEFT: i32 = 0x25;
    const VK_UP: i32 = 0x26;
    const VK_RIGHT: i32 = 0x27;
    const VK_DOWN: i32 = 0x28;
    const VK_R: i32 = 0x52;
    const VK_F7: i32 = 0x76;
    const VK_F8: i32 = 0x77;
    const VK_F9: i32 = 0x78;
    const VK_OEM_4: i32 = 0xDB; // '['
    const VK_OEM_6: i32 = 0xDD; // ']'

    let mut action_toast: Option<String> = None;
    let mut cursor_action: Option<(i32, bool)> = None;

    {
        let Ok(mut g) = rt().lock() else { return; };
        let f7 = key_just_pressed(&mut g, VK_F7);
        let f8 = key_just_pressed(&mut g, VK_F8);
        let f9 = key_just_pressed(&mut g, VK_F9);
        let lbr = key_just_pressed(&mut g, VK_OEM_4);
        let rbr = key_just_pressed(&mut g, VK_OEM_6);
        let esc = key_just_pressed(&mut g, VK_ESCAPE);
        let up = key_just_pressed(&mut g, VK_UP);
        let down = key_just_pressed(&mut g, VK_DOWN);
        let left = key_just_pressed(&mut g, VK_LEFT);
        let right = key_just_pressed(&mut g, VK_RIGHT);
        let reset_k = key_just_pressed(&mut g, VK_R);
        let lclick = key_just_pressed(&mut g, VK_LBUTTON);
        let shift = key_down(VK_SHIFT);

        if f7 {
            if !g.menu_open {
                let (ls, vis) = get_cursor_state();
                g.prev_lock_state = ls;
                g.prev_cursor_visible = vis;
                g.menu_open = true;
                cursor_action = Some((0, true));
            } else {
                g.menu_open = false;
                save_internal(&g.data);
                cursor_action = Some((g.prev_lock_state, g.prev_cursor_visible));
                action_toast = Some("Pengaturan Agiva Tersimpan!".to_string());
            }
        } else if g.menu_open && esc {
            g.menu_open = false;
            save_internal(&g.data);
            cursor_action = Some((g.prev_lock_state, g.prev_cursor_visible));
            action_toast = Some("Pengaturan Agiva Tersimpan!".to_string());
        }

        if f8 {
            g.data.show_overlay = !g.data.show_overlay;
            save_internal(&g.data);
            action_toast = Some(if g.data.show_overlay {
                "Notifikasi UI Aktif (F8)".to_string()
            } else {
                "Notifikasi UI Disembunyikan (F8)".to_string()
            });
        }

        if f9 {
            g.data.hud_compact_9x16 = !g.data.hud_compact_9x16;
            save_internal(&g.data);
            action_toast = Some(if g.data.hud_compact_9x16 {
                format!("HUD Tengah 9:16 ({}px)", g.data.hud_safe_width)
            } else {
                "HUD Full Width (16:9)".to_string()
            });
        }

        if lbr {
            g.data.hud_compact_9x16 = true;
            g.data.hud_safe_width = (g.data.hud_safe_width - 40).clamp(600, 1920);
            save_internal(&g.data);
            action_toast = Some(format!("Lebar HUD Tengah: {}px", g.data.hud_safe_width));
        }
        if rbr {
            g.data.hud_compact_9x16 = true;
            g.data.hud_safe_width = (g.data.hud_safe_width + 40).clamp(600, 1920);
            save_internal(&g.data);
            action_toast = Some(format!("Lebar HUD Tengah: {}px", g.data.hud_safe_width));
        }

        if g.menu_open {
            if up {
                g.selected_row = (g.selected_row + ROW_COUNT - 1) % ROW_COUNT;
            }
            if down {
                g.selected_row = (g.selected_row + 1) % ROW_COUNT;
            }
            if left {
                let row = g.selected_row;
                adjust_row(&mut g.data, row, -1, shift);
                save_internal(&g.data);
            }
            if right {
                let row = g.selected_row;
                adjust_row(&mut g.data, row, 1, shift);
                save_internal(&g.data);
            }
            if reset_k {
                let keep_hud = g.data.hud_compact_9x16;
                let keep_ov = g.data.show_overlay;
                g.data = ModSettings::default();
                g.data.hud_compact_9x16 = keep_hud;
                g.data.show_overlay = keep_ov;
                save_internal(&g.data);
                action_toast = Some("Pengaturan di-reset ke Default!".to_string());
            }
            if lclick {
                if let Some((cx, cy)) = cursor_in_canvas(hwnd) {
                    // Panel is 580x600 centered at (0, 0).
                    // Rows start at row_cy = +205 down by step 38 (height 32 -> top +221).
                    // '-' button x in [118..192], '+' button x in [200..274]
                    // Footer y in [-260..-220]: Default [-265..-10], Simpan [10..265]
                    if cx >= -290.0 && cx <= 290.0 && cy >= -300.0 && cy <= 300.0 {
                        for r in 0..ROW_COUNT {
                            let row_top = 221.0 - (r as f32) * 38.0;
                            let row_bot = row_top - 32.0;
                            if cy <= row_top && cy >= row_bot {
                                g.selected_row = r;
                                if cx >= 118.0 && cx <= 192.0 {
                                    adjust_row(&mut g.data, r, -1, shift);
                                    save_internal(&g.data);
                                } else if cx >= 200.0 && cx <= 274.0 {
                                    adjust_row(&mut g.data, r, 1, shift);
                                    save_internal(&g.data);
                                }
                                break;
                            }
                        }
                        if cy <= -220.0 && cy >= -260.0 {
                            if cx >= -265.0 && cx <= -10.0 {
                                let keep_hud = g.data.hud_compact_9x16;
                                let keep_ov = g.data.show_overlay;
                                g.data = ModSettings::default();
                                g.data.hud_compact_9x16 = keep_hud;
                                g.data.show_overlay = keep_ov;
                                save_internal(&g.data);
                                action_toast = Some("Pengaturan di-reset ke Default!".to_string());
                            } else if cx >= 10.0 && cx <= 265.0 {
                                g.menu_open = false;
                                save_internal(&g.data);
                                cursor_action = Some((g.prev_lock_state, g.prev_cursor_visible));
                                action_toast = Some("Pengaturan Agiva Tersimpan!".to_string());
                            }
                        }
                    }
                }
            }
            if g.menu_open && cursor_action.is_none() {
                cursor_action = Some((0, true));
            }
        }
    }

    if let Some((ls, vis)) = cursor_action {
        set_cursor_state(ls, vis);
    }
    if let Some(msg) = action_toast {
        overlay::show_toast("Agiva", &msg, 2.4);
    }
}

unsafe fn cursor_in_canvas(hwnd: HWND) -> Option<(f32, f32)> {
    let mut pt = POINT { x: 0, y: 0 };
    if GetCursorPos(&mut pt) == 0 {
        return None;
    }
    if ScreenToClient(hwnd, &mut pt) == 0 {
        return None;
    }
    let mut rc = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    if GetClientRect(hwnd, &mut rc) == 0 {
        return None;
    }
    let w = (rc.right - rc.left) as f32;
    let h = (rc.bottom - rc.top) as f32;
    if w <= 1.0 || h <= 1.0 {
        return None;
    }
    let scale = (w / 1920.0).sqrt() * (h / 1080.0).sqrt();
    if scale <= 0.001 {
        return None;
    }
    let canvas_x = (pt.x as f32 - w * 0.5) / scale;
    let canvas_y = (h * 0.5 - pt.y as f32) / scale;
    Some((canvas_x, canvas_y))
}
