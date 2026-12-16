use std::collections::VecDeque;
use std::ptr;
use std::sync::{Mutex, OnceLock};

use crate::auth;
use crate::il2cpp::{self, Color, Il2CppClass, Il2CppObject, Rect, Vec2, Vec3, Vec4};
use crate::logger;
use crate::settings::{self, ROW_COUNT, ROW_SPECS};
use crate::ws_client::{self, WsStatus};

#[derive(Clone)]
struct ToastItem {
    user: String,
    label: String,
    remaining: f32,
}

#[derive(Clone)]
pub struct GachaOption {
    pub effect_id: String,
    pub label: String,
    pub weight: u32,
}

struct GachaSpinState {
    active: bool,
    winner: GachaOption,
    winner_user: String,
    candidates: Vec<String>,
    elapsed: f32,
    next_tick_at: f32,
    tick_interval: f32,
    display_idx: usize,
    revealed: bool,
    reveal_remaining: f32,
    dispatched: bool,
}

struct SettingsRowHandles {
    bg_gc: usize,
    label_gc: usize,
    last_text: String,
    last_selected: bool,
}

struct OverlayHandles {
    root_gc: usize,
    pill_sprite_gc: usize,
    solid_sprite_gc: usize,
    status_panel_gc: usize,
    status_text_gc: usize,
    timers_panel_gc: usize,
    timers_bg_gc: usize,
    timers_text_gc: usize,
    toast_panel_gc: usize,
    toast_text_gc: usize,
    gacha_panel_gc: usize,
    gacha_bg_gc: usize,
    gacha_text_gc: usize,
    flashbang_panel_gc: usize,
    flashbang_img_gc: usize,
    flash_img_gc: usize,
    settings_panel_gc: usize,
    settings_rows: Vec<SettingsRowHandles>,
    lock_panel_gc: usize,
    use_tmp: bool,
}

struct OverlayState {
    handles: Option<OverlayHandles>,
    toasts: VecDeque<ToastItem>,
    flash_color: Color,
    flash_remaining: f32,
    flash_duration: f32,
    flashbang_remaining: f32,
    flashbang_total: f32,
    gacha: Option<GachaSpinState>,
    gacha_queue: VecDeque<(String, Vec<GachaOption>)>,
    last_show_overlay: bool,
    last_status_compact: bool,
    last_status_width: i32,
    last_status_str: String,
    last_timers_str: String,
    last_timers_visible: bool,
    last_timers_jail: bool,
    last_toast_str: String,
    last_toast_visible: bool,
    last_toast_y: f32,
    last_toast_h: f32,
    last_gacha_str: String,
    last_gacha_visible: bool,
    last_gacha_y: f32,
    last_flashbang_visible: bool,
    last_settings_visible: bool,
    last_lock_visible: bool,
}

impl Default for OverlayState {
    fn default() -> Self {
        Self {
            handles: None,
            toasts: VecDeque::new(),
            flash_color: Color::default(),
            flash_remaining: 0.0,
            flash_duration: 0.3,
            flashbang_remaining: 0.0,
            flashbang_total: 4.0,
            gacha: None,
            gacha_queue: VecDeque::new(),
            last_show_overlay: true,
            last_status_compact: true,
            last_status_width: -1,
            last_status_str: String::new(),
            last_timers_str: String::new(),
            last_timers_visible: false,
            last_timers_jail: false,
            last_toast_str: String::new(),
            last_toast_visible: false,
            last_toast_y: 0.0,
            last_toast_h: 0.0,
            last_gacha_str: String::new(),
            last_gacha_visible: false,
            last_gacha_y: 0.0,
            last_flashbang_visible: false,
            last_settings_visible: false,
            last_lock_visible: false,
        }
    }
}

static STATE: OnceLock<Mutex<OverlayState>> = OnceLock::new();

fn state() -> &'static Mutex<OverlayState> {
    STATE.get_or_init(|| Mutex::new(OverlayState::default()))
}

// Cozy Quadrillion Carrots / BallPicker cream-sage palette
const COL_SAGE_PILL: Color = Color { r: 0.863, g: 0.898, b: 0.745, a: 0.97 };
const COL_TIMERS_PILL: Color = Color { r: 0.910, g: 0.933, b: 0.800, a: 0.96 };
const COL_JAIL_PILL: Color = Color { r: 0.960, g: 0.810, b: 0.790, a: 0.97 };
const COL_TOAST_PILL: Color = Color { r: 0.933, g: 0.953, b: 0.855, a: 0.96 };
const COL_GACHA_SPIN: Color = Color { r: 0.992, g: 0.949, b: 0.761, a: 0.98 };
const COL_GACHA_WIN: Color = Color { r: 1.000, g: 0.870, b: 0.450, a: 0.99 };
const COL_LOCK_CARD: Color = Color { r: 0.970, g: 0.870, b: 0.860, a: 0.98 };
const COL_SETTINGS_BG: Color = Color { r: 0.945, g: 0.957, b: 0.855, a: 0.98 };
const COL_SETTINGS_BORDER: Color = Color { r: 0.114, g: 0.275, b: 0.145, a: 1.0 };
const COL_ROW_NORMAL: Color = Color { r: 0.880, g: 0.906, b: 0.765, a: 0.95 };
const COL_ROW_ACTIVE: Color = Color { r: 1.000, g: 0.925, b: 0.580, a: 0.99 };
const COL_BTN_DARK: Color = Color { r: 0.140, g: 0.340, b: 0.220, a: 1.0 };
const COL_BTN_GOLD: Color = Color { r: 0.840, g: 0.560, b: 0.080, a: 1.0 };

const COL_TEXT_FOREST: Color = Color { r: 0.114, g: 0.275, b: 0.145, a: 1.0 };
const COL_TEXT_CRIMSON: Color = Color { r: 0.431, g: 0.090, b: 0.090, a: 1.0 };
const COL_TEXT_AMBER: Color = Color { r: 0.200, g: 0.140, b: 0.020, a: 1.0 };
const COL_TEXT_CREAM: Color = Color { r: 0.980, g: 0.980, b: 0.920, a: 1.0 };

pub fn show_toast(user: &str, label: &str, duration: f32) {
    if let Ok(mut st) = state().lock() {
        st.toasts.push_back(ToastItem {
            user: user.to_string(),
            label: label.to_string(),
            remaining: duration,
        });
        while st.toasts.len() > 4 {
            st.toasts.pop_front();
        }
    }
}

pub fn trigger_flash(r: f32, g: f32, b: f32, a: f32, duration: f32) {
    if let Ok(mut st) = state().lock() {
        st.flash_color = Color { r, g, b, a };
        st.flash_remaining = duration;
        st.flash_duration = duration.max(0.05);
    }
}

pub fn trigger_flashbang(duration: f32) {
    let dur = duration.clamp(1.0, 15.0);
    if let Ok(mut st) = state().lock() {
        st.flashbang_remaining = dur;
        st.flashbang_total = dur;
    }
}

fn build_spin_state(user: &str, pool: &[GachaOption]) -> Option<GachaSpinState> {
    if pool.is_empty() {
        return None;
    }
    let total_weight: u32 = pool.iter().map(|o| o.weight.max(1)).sum();
    let mut roll = fastrand::u32(0..total_weight);
    let mut winner = pool[0].clone();
    for item in pool {
        let w = item.weight.max(1);
        if roll < w {
            winner = item.clone();
            break;
        }
        roll -= w;
    }
    let candidates: Vec<String> = pool.iter().map(|o| o.label.clone()).collect();
    Some(GachaSpinState {
        active: true,
        winner,
        winner_user: user.to_string(),
        candidates,
        elapsed: 0.0,
        next_tick_at: 0.05,
        tick_interval: 0.05,
        display_idx: 0,
        revealed: false,
        reveal_remaining: 1.6,
        dispatched: false,
    })
}

pub fn start_gacha_spin(user: &str, pool: &[GachaOption]) {
    if pool.is_empty() {
        return;
    }
    if let Ok(mut st) = state().lock() {
        if st.gacha.is_none() {
            st.gacha = build_spin_state(user, pool);
        } else if st.gacha_queue.len() < 12 {
            st.gacha_queue.push_back((user.to_string(), pool.to_vec()));
        }
    }
}

/// Advances timers, renders HUD/Gacha/Flashbang/Settings/Lock, and returns a winning Gacha outcome if it just landed.
pub unsafe fn tick(dt: f32, active_timers: &[(String, f32)]) -> Option<(String, String, String)> {
    let mut ready_gacha_outcome: Option<(String, String, String)> = None;
    let cur_settings = settings::get();
    let show_ov = cur_settings.show_overlay;
    let menu_open = settings::is_menu_open();
    let sel_row = settings::selected_row();

    let mut guard = state().lock().ok()?;
    if guard.handles.is_none() || !is_root_alive(&guard.handles) {
        if let Some(old) = guard.handles.take() {
            free_handles(old);
        }
        guard.handles = create_overlay_ui();
        guard.last_show_overlay = true;
        guard.last_status_str.clear();
        guard.last_timers_str.clear();
        guard.last_timers_visible = false;
        guard.last_timers_jail = false;
        guard.last_toast_str.clear();
        guard.last_toast_visible = false;
        guard.last_toast_y = 0.0;
        guard.last_toast_h = 0.0;
        guard.last_gacha_str.clear();
        guard.last_gacha_visible = false;
        guard.last_gacha_y = 0.0;
        guard.last_flashbang_visible = false;
        guard.last_settings_visible = false;
        guard.last_lock_visible = false;
    }

    // Update toast TTLs
    for t in guard.toasts.iter_mut() {
        t.remaining -= dt;
    }
    while guard.toasts.front().map(|t| t.remaining <= 0.0).unwrap_or(false) {
        guard.toasts.pop_front();
    }

    if guard.flash_remaining > 0.0 {
        guard.flash_remaining = (guard.flash_remaining - dt).max(0.0);
    }
    if guard.flashbang_remaining > 0.0 {
        guard.flashbang_remaining = (guard.flashbang_remaining - dt).max(0.0);
    }

    // Dequeue next Gacha if idle
    if guard.gacha.is_none() {
        if let Some((u, pool)) = guard.gacha_queue.pop_front() {
            guard.gacha = build_spin_state(&u, &pool);
        }
    }

    // Update Gacha spin animation (~2.0s decelerating spin)
    let mut gacha_text = String::new();
    let mut gacha_visible = false;
    let mut gacha_is_revealed = false;
    let mut gacha_flash = false;

    if let Some(ref mut g) = guard.gacha {
        if g.active {
            gacha_visible = show_ov;
            if !g.revealed {
                g.elapsed += dt;
                if g.elapsed >= g.next_tick_at {
                    g.display_idx = (g.display_idx + 1) % g.candidates.len().max(1);
                    g.tick_interval = (g.tick_interval * 1.19).min(0.28);
                    g.next_tick_at = g.elapsed + g.tick_interval;
                }
                if g.elapsed >= 2.0 {
                    g.revealed = true;
                    gacha_flash = true;
                    if !g.dispatched {
                        g.dispatched = true;
                        ready_gacha_outcome = Some((
                            g.winner.effect_id.clone(),
                            g.winner.label.clone(),
                            g.winner_user.clone(),
                        ));
                    }
                }
                let shown = g
                    .candidates
                    .get(g.display_idx)
                    .map(|s| s.as_str())
                    .unwrap_or("...");
                gacha_text = format!("GACHA SPIN (@{})\n>> {} <<", g.winner_user, shown);
            } else {
                gacha_is_revealed = true;
                g.reveal_remaining -= dt;
                gacha_text = format!("HASIL GACHA (@{})!\n[ {} ]", g.winner_user, g.winner.label);
                if g.reveal_remaining <= 0.0 {
                    g.active = false;
                }
            }
        }
    }
    if guard.gacha.as_ref().map(|g| !g.active).unwrap_or(false) {
        guard.gacha = None;
        if let Some((u, pool)) = guard.gacha_queue.pop_front() {
            guard.gacha = build_spin_state(&u, &pool);
        }
    }

    if gacha_flash {
        guard.flash_color = Color { r: 1.0, g: 0.85, b: 0.2, a: 0.35 };
        guard.flash_remaining = 0.45;
        guard.flash_duration = 0.45;
    }

    let fb_rem = guard.flashbang_remaining;
    let fb_tot = guard.flashbang_total.max(1.0);
    let fl_rem = guard.flash_remaining;
    let fl_dur = guard.flash_duration.max(0.05);
    let fl_col = guard.flash_color;

    let (
        use_tmp,
        status_panel_gc,
        status_text_gc,
        timers_panel_gc,
        timers_bg_gc,
        timers_text_gc,
        toast_panel_gc,
        toast_text_gc,
        gacha_panel_gc,
        gacha_bg_gc,
        gacha_text_gc,
        flashbang_panel_gc,
        flashbang_img_gc,
        flash_img_gc,
        settings_panel_gc,
        lock_panel_gc,
    ) = {
        let Some(h) = guard.handles.as_ref() else {
            return ready_gacha_outcome;
        };
        (
            h.use_tmp,
            h.status_panel_gc,
            h.status_text_gc,
            h.timers_panel_gc,
            h.timers_bg_gc,
            h.timers_text_gc,
            h.toast_panel_gc,
            h.toast_text_gc,
            h.gacha_panel_gc,
            h.gacha_bg_gc,
            h.gacha_text_gc,
            h.flashbang_panel_gc,
            h.flashbang_img_gc,
            h.flash_img_gc,
            h.settings_panel_gc,
            h.lock_panel_gc,
        )
    };

    // 0. Update F7 Settings Menu visibility & row texts
    if menu_open != guard.last_settings_visible {
        guard.last_settings_visible = menu_open;
        if let Some(go) = gchandle_obj(settings_panel_gc) {
            set_gameobject_active(go, menu_open);
        }
    }
    if menu_open {
        if let Some(h) = guard.handles.as_mut() {
            for (idx, row) in h.settings_rows.iter_mut().enumerate() {
                let val = settings::row_value(&cur_settings, idx);
                let spec = &ROW_SPECS[idx];
                let is_sel = idx == sel_row;
                let txt = if is_sel {
                    format!("▶ {} :  {}{}", spec.label, val, spec.unit)
                } else {
                    format!("   {} :  {}{}", spec.label, val, spec.unit)
                };
                if txt != row.last_text {
                    row.last_text = txt.clone();
                    if let Some(lbl) = gchandle_obj(row.label_gc) {
                        set_label_text(lbl, &txt, use_tmp);
                    }
                }
                if is_sel != row.last_selected {
                    row.last_selected = is_sel;
                    if let Some(bg) = gchandle_obj(row.bg_gc) {
                        set_image_color(bg, if is_sel { COL_ROW_ACTIVE } else { COL_ROW_NORMAL });
                    }
                }
            }
        }
    }

    // Toggle Status Pill visibility with F8
    if show_ov != guard.last_show_overlay {
        guard.last_show_overlay = show_ov;
        if let Some(go) = gchandle_obj(status_panel_gc) {
            set_gameobject_active(go, show_ov);
        }
    }

    // 1. Status Pill (bottom-right inside 9:16 frame or screen corner)
    if cur_settings.hud_compact_9x16 != guard.last_status_compact
        || cur_settings.hud_safe_width != guard.last_status_width
    {
        guard.last_status_compact = cur_settings.hud_compact_9x16;
        guard.last_status_width = cur_settings.hud_safe_width;
        if let Some(status_go) = gchandle_obj(status_panel_gc) {
            let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
            let rect_cls = il2cpp::find_class(core, "UnityEngine", "RectTransform");
            if !rect_cls.is_null() {
                position_status_pill(status_go, rect_cls, cur_settings.hud_compact_9x16, cur_settings.hud_safe_width);
            }
        }
    }
    if show_ov {
        let ws = ws_client::get_status();
        let auth_snap = auth::snapshot();
        let dot = |hex: &str| if use_tmp { format!("<color={hex}>●</color>  ") } else { "●  ".to_string() };
        let status_str = match ws {
            WsStatus::Connected => {
                if auth_snap.is_authorized {
                    format!("{}AGIVA LIVE  •  @{}", dot("#1B8A3E"), auth_snap.username)
                } else if auth_snap.is_checking {
                    format!("{}CEK AKUN @{}...", dot("#C26D0A"), auth_snap.username)
                } else if !auth_snap.username.is_empty() && auth_snap.has_checked {
                    format!("{}DITOLAK (@{})", dot("#C92A2A"), auth_snap.username)
                } else {
                    format!("{}MENUNGGU TIKTOK...", dot("#C26D0A"))
                }
            }
            WsStatus::Connecting => format!("{}MENGHUBUNGKAN...", dot("#C26D0A")),
            WsStatus::Disconnected => format!("{}AGIVA-MOD OFFLINE", dot("#C92A2A")),
        };

        if status_str != guard.last_status_str {
            guard.last_status_str = status_str.clone();
            if let Some(txt_obj) = gchandle_obj(status_text_gc) {
                set_label_text(txt_obj, &status_str, use_tmp);
            }
        }
    }

    let mut next_y = -154.0f32;
    let compact_w = (cur_settings.hud_safe_width as f32 - 36.0).clamp(320.0, 390.0);

    // 2. Active Timers Pill
    let timers_visible = show_ov && !active_timers.is_empty();
    if timers_visible != guard.last_timers_visible {
        guard.last_timers_visible = timers_visible;
        if let Some(go) = gchandle_obj(timers_panel_gc) {
            set_gameobject_active(go, timers_visible);
        }
    }
    if timers_visible {
        if let Some(go) = gchandle_obj(timers_panel_gc) {
            let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
            let rect_cls = il2cpp::find_class(core, "UnityEngine", "RectTransform");
            set_top_center_rect(go, rect_cls, 0.0, next_y, compact_w, 34.0);
        }
        let has_jail = active_timers.iter().any(|(lbl, _)| lbl == "PENJARA");
        let timers_str = active_timers
            .iter()
            .take(4)
            .map(|(lbl, rem)| format!("{lbl} {:.1}s", rem.max(0.0)))
            .collect::<Vec<_>>()
            .join("  •  ");
        if timers_str != guard.last_timers_str {
            guard.last_timers_str = timers_str.clone();
            if let Some(txt_obj) = gchandle_obj(timers_text_gc) {
                set_label_text(txt_obj, &timers_str, use_tmp);
            }
        }
        if has_jail != guard.last_timers_jail {
            guard.last_timers_jail = has_jail;
            if let Some(bg) = gchandle_obj(timers_bg_gc) {
                set_image_color(bg, if has_jail { COL_JAIL_PILL } else { COL_TIMERS_PILL });
            }
            if let Some(txt_obj) = gchandle_obj(timers_text_gc) {
                set_label_color(txt_obj, if has_jail { COL_TEXT_CRIMSON } else { COL_TEXT_FOREST }, use_tmp);
            }
        }
        next_y -= 42.0;
    }

    // 3. Toast Pill (compact centered, auto-hiding)
    let toast_visible = show_ov && !guard.toasts.is_empty();
    if toast_visible != guard.last_toast_visible {
        guard.last_toast_visible = toast_visible;
        if let Some(go) = gchandle_obj(toast_panel_gc) {
            set_gameobject_active(go, toast_visible);
        }
    }
    if toast_visible {
        let count = guard.toasts.len() as f32;
        let toast_h = 24.0 * count + 18.0;
        if (next_y - guard.last_toast_y).abs() > 0.5 || (toast_h - guard.last_toast_h).abs() > 0.5 {
            guard.last_toast_y = next_y;
            guard.last_toast_h = toast_h;
            if let Some(go) = gchandle_obj(toast_panel_gc) {
                let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
                let rect_cls = il2cpp::find_class(core, "UnityEngine", "RectTransform");
                set_top_center_rect(go, rect_cls, 0.0, next_y, compact_w, toast_h);
            }
        }
        let toast_str = guard
            .toasts
            .iter()
            .map(|t| {
                if t.user.is_empty() {
                    t.label.clone()
                } else {
                    format!("@{}  →  {}", t.user, t.label)
                }
            })
            .collect::<Vec<_>>()
            .join("\n");
        if toast_str != guard.last_toast_str {
            guard.last_toast_str = toast_str.clone();
            if let Some(txt_obj) = gchandle_obj(toast_text_gc) {
                set_label_text(txt_obj, &toast_str, use_tmp);
            }
        }
        next_y -= toast_h + 8.0;
    }

    // 4. Gacha Rolling Spin Pill
    if gacha_visible != guard.last_gacha_visible {
        guard.last_gacha_visible = gacha_visible;
        if let Some(go) = gchandle_obj(gacha_panel_gc) {
            set_gameobject_active(go, gacha_visible);
        }
    }
    if gacha_visible {
        if (next_y - guard.last_gacha_y).abs() > 0.5 {
            guard.last_gacha_y = next_y;
            if let Some(go) = gchandle_obj(gacha_panel_gc) {
                let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
                let rect_cls = il2cpp::find_class(core, "UnityEngine", "RectTransform");
                set_top_center_rect(go, rect_cls, 0.0, next_y, compact_w, 80.0);
            }
        }
        if gacha_text != guard.last_gacha_str {
            guard.last_gacha_str = gacha_text.clone();
            if let Some(txt_obj) = gchandle_obj(gacha_text_gc) {
                set_label_text(txt_obj, &gacha_text, use_tmp);
            }
        }
        if let Some(bg_obj) = gchandle_obj(gacha_bg_gc) {
            set_image_color(bg_obj, if gacha_is_revealed { COL_GACHA_WIN } else { COL_GACHA_SPIN });
        }
    }

    // 5. Blinding White Flashbang + Screen Flash Layers
    let fb_visible = fb_rem > 0.0;
    if fb_visible != guard.last_flashbang_visible {
        guard.last_flashbang_visible = fb_visible;
        if let Some(go) = gchandle_obj(flashbang_panel_gc) {
            set_gameobject_active(go, fb_visible);
        }
    }
    if fb_visible {
        // Hold full blinding white (alpha=1.0) for 65% of duration, then fade out smoothly
        let fade_window = (fb_tot * 0.35).max(0.4);
        let alpha = (fb_rem / fade_window).clamp(0.0, 1.0);
        if let Some(img) = gchandle_obj(flashbang_img_gc) {
            set_image_color(img, Color { r: 1.0, g: 1.0, b: 1.0, a: alpha });
        }
    }

    if let Some(flash_obj) = gchandle_obj(flash_img_gc) {
        if fl_rem > 0.0 {
            let frac = (fl_rem / fl_dur).clamp(0.0, 1.0);
            let mut c = fl_col;
            c.a *= frac;
            set_image_color(flash_obj, c);
        } else {
            set_image_color(flash_obj, Color { r: 0.0, g: 0.0, b: 0.0, a: 0.0 });
        }
    }

    // 6. Unauthorized Account Lock Overlay
    let lock_visible = auth::is_locked_unauthorized();
    if lock_visible != guard.last_lock_visible {
        guard.last_lock_visible = lock_visible;
        if let Some(go) = gchandle_obj(lock_panel_gc) {
            set_gameobject_active(go, lock_visible);
        }
    }

    ready_gacha_outcome
}

unsafe fn gchandle_obj(handle: usize) -> Option<Il2CppObject> {
    let a = il2cpp::api()?;
    if handle == 0 {
        return None;
    }
    let obj = (a.gchandle_get_target)(handle);
    if il2cpp::is_unity_alive(obj) {
        Some(obj)
    } else {
        None
    }
}

unsafe fn is_root_alive(h: &Option<OverlayHandles>) -> bool {
    let Some(h) = h else { return false; };
    gchandle_obj(h.root_gc).is_some()
}

unsafe fn free_handles(h: OverlayHandles) {
    let Some(a) = il2cpp::api() else { return; };
    for gc in [
        h.root_gc,
        h.pill_sprite_gc,
        h.solid_sprite_gc,
        h.status_panel_gc,
        h.status_text_gc,
        h.timers_panel_gc,
        h.timers_bg_gc,
        h.timers_text_gc,
        h.toast_panel_gc,
        h.toast_text_gc,
        h.gacha_panel_gc,
        h.gacha_bg_gc,
        h.gacha_text_gc,
        h.flashbang_panel_gc,
        h.flashbang_img_gc,
        h.flash_img_gc,
        h.settings_panel_gc,
        h.lock_panel_gc,
    ] {
        if gc != 0 {
            (a.gchandle_free)(gc);
        }
    }
    for row in h.settings_rows {
        if row.bg_gc != 0 {
            (a.gchandle_free)(row.bg_gc);
        }
        if row.label_gc != 0 {
            (a.gchandle_free)(row.label_gc);
        }
    }
}

pub unsafe fn create_pill_sprite() -> Il2CppObject {
    let Some(a) = il2cpp::api() else { return ptr::null_mut(); };
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let tex_cls = il2cpp::find_class(core, "UnityEngine", "Texture2D");
    let tex_base = il2cpp::find_class(core, "UnityEngine", "Texture");
    let sprite_cls = il2cpp::find_class(core, "UnityEngine", "Sprite");
    if tex_cls.is_null() || sprite_cls.is_null() {
        return ptr::null_mut();
    }

    let w: i32 = 128;
    let h: i32 = 44;
    let tex = (a.object_new)(tex_cls);
    if tex.is_null() {
        return ptr::null_mut();
    }
    let m_ctor = il2cpp::find_method(tex_cls, ".ctor", 2);
    let mut cw = w;
    let mut ch = h;
    il2cpp::invoke(
        m_ctor,
        tex,
        &mut [(&mut cw as *mut i32).cast(), (&mut ch as *mut i32).cast()],
        "Texture2D..ctor(128,44)",
    );

    if !tex_base.is_null() {
        let mut wrap: i32 = 1;
        let mut filter: i32 = 1;
        il2cpp::invoke(il2cpp::find_method(tex_base, "set_wrapMode", 1), tex, &mut [(&mut wrap as *mut i32).cast()], "set_wrapMode");
        il2cpp::invoke(il2cpp::find_method(tex_base, "set_filterMode", 1), tex, &mut [(&mut filter as *mut i32).cast()], "set_filterMode");
    }

    let m_set_px = il2cpp::find_method(tex_cls, "SetPixel", 3);
    let radius = 19.5f32;
    let ax = 22.0f32;
    let bx = 106.0f32;
    let cy = 22.0f32;

    for y in 0..h {
        let py = y as f32 + 0.5;
        let dy = py - cy;
        for x in 0..w {
            let px = x as f32 + 0.5;
            let cx = px.clamp(ax, bx);
            let dx = px - cx;
            let dist = (dx * dx + dy * dy).sqrt();
            let alpha = (radius + 0.5 - dist).clamp(0.0, 1.0);

            let mut col = if alpha <= 0.01 {
                Color { r: 1.0, g: 1.0, b: 1.0, a: 0.0 }
            } else {
                let mut shade = 1.0f32;
                if dy < 0.0 && dist > (radius - 4.5) {
                    let t = ((dist - (radius - 4.5)) / 4.5).clamp(0.0, 1.0);
                    shade = 1.0 - 0.12 * t;
                }
                Color {
                    r: shade,
                    g: shade,
                    b: shade * 0.99,
                    a: alpha,
                }
            };
            let mut px_x = x;
            let mut px_y = y;
            il2cpp::invoke(
                m_set_px,
                tex,
                &mut [
                    (&mut px_x as *mut i32).cast(),
                    (&mut px_y as *mut i32).cast(),
                    (&mut col as *mut Color).cast(),
                ],
                "Texture2D.SetPixel",
            );
        }
    }

    let m_apply = il2cpp::find_method(tex_cls, "Apply", 2);
    let mut upd_mips: u8 = 1; // Regenerate all mip levels cleanly so transparent corners stay alpha=0
    let mut no_longer_read: u8 = 1;
    il2cpp::invoke(
        m_apply,
        tex,
        &mut [(&mut upd_mips as *mut u8).cast(), (&mut no_longer_read as *mut u8).cast()],
        "Texture2D.Apply",
    );

    let m_create = il2cpp::find_method(sprite_cls, "Create", 7);
    let mut rect = Rect { x: 0.0, y: 0.0, width: w as f32, height: h as f32 };
    let mut pivot = Vec2 { x: 0.5, y: 0.5 };
    let mut ppu: f32 = 100.0;
    let mut extrude: u32 = 0;
    let mut mesh_type: i32 = 0;
    // Horizontal-only 3-slice so vertical pill caps stay smooth without corner Box artifacts
    let mut border = Vec4 { x: 24.0, y: 0.0, z: 24.0, w: 0.0 };

    il2cpp::invoke(
        m_create,
        ptr::null_mut(),
        &mut [
            tex,
            (&mut rect as *mut Rect).cast(),
            (&mut pivot as *mut Vec2).cast(),
            (&mut ppu as *mut f32).cast(),
            (&mut extrude as *mut u32).cast(),
            (&mut mesh_type as *mut i32).cast(),
            (&mut border as *mut Vec4).cast(),
        ],
        "Sprite.Create(7)",
    )
    .unwrap_or(ptr::null_mut())
}

unsafe fn create_solid_white_sprite() -> Il2CppObject {
    let Some(a) = il2cpp::api() else { return ptr::null_mut(); };
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let tex_cls = il2cpp::find_class(core, "UnityEngine", "Texture2D");
    let sprite_cls = il2cpp::find_class(core, "UnityEngine", "Sprite");
    if tex_cls.is_null() || sprite_cls.is_null() {
        return ptr::null_mut();
    }

    let w: i32 = 4;
    let h: i32 = 4;
    let tex = (a.object_new)(tex_cls);
    if tex.is_null() {
        return ptr::null_mut();
    }
    let m_ctor = il2cpp::find_method(tex_cls, ".ctor", 2);
    let mut cw = w;
    let mut ch = h;
    il2cpp::invoke(
        m_ctor,
        tex,
        &mut [(&mut cw as *mut i32).cast(), (&mut ch as *mut i32).cast()],
        "Texture2D..ctor(4,4)",
    );

    let m_set_px = il2cpp::find_method(tex_cls, "SetPixel", 3);
    for y in 0..h {
        for x in 0..w {
            let mut px_x = x;
            let mut px_y = y;
            let mut col = Color { r: 1.0, g: 1.0, b: 1.0, a: 1.0 };
            il2cpp::invoke(
                m_set_px,
                tex,
                &mut [
                    (&mut px_x as *mut i32).cast(),
                    (&mut px_y as *mut i32).cast(),
                    (&mut col as *mut Color).cast(),
                ],
                "Texture2D.SetPixel(solid)",
            );
        }
    }
    let m_apply = il2cpp::find_method(tex_cls, "Apply", 2);
    let mut upd_mips: u8 = 0;
    let mut no_longer_read: u8 = 1;
    il2cpp::invoke(
        m_apply,
        tex,
        &mut [(&mut upd_mips as *mut u8).cast(), (&mut no_longer_read as *mut u8).cast()],
        "Texture2D.Apply(solid)",
    );

    let m_create = il2cpp::find_method(sprite_cls, "Create", 7);
    let mut rect = Rect { x: 0.0, y: 0.0, width: w as f32, height: h as f32 };
    let mut pivot = Vec2 { x: 0.5, y: 0.5 };
    let mut ppu: f32 = 100.0;
    let mut extrude: u32 = 0;
    let mut mesh_type: i32 = 0;
    let mut border = Vec4::default();

    il2cpp::invoke(
        m_create,
        ptr::null_mut(),
        &mut [
            tex,
            (&mut rect as *mut Rect).cast(),
            (&mut pivot as *mut Vec2).cast(),
            (&mut ppu as *mut f32).cast(),
            (&mut extrude as *mut u32).cast(),
            (&mut mesh_type as *mut i32).cast(),
            (&mut border as *mut Vec4).cast(),
        ],
        "Sprite.Create(solid)",
    )
    .unwrap_or(ptr::null_mut())
}

unsafe fn apply_solid_style(img: Il2CppObject, sprite: Il2CppObject, color: Color, raycast: bool) {
    if img.is_null() {
        return;
    }
    if il2cpp::is_unity_alive(sprite) {
        let ui_img = il2cpp::find_image("UnityEngine.UI.dll");
        let image_cls = il2cpp::find_class(ui_img, "UnityEngine.UI", "Image");
        il2cpp::invoke(il2cpp::find_method(image_cls, "set_sprite", 1), img, &mut [sprite], "Image.set_sprite(solid)");
        let mut img_type: i32 = 0; // Simple
        il2cpp::invoke(il2cpp::find_method(image_cls, "set_type", 1), img, &mut [(&mut img_type as *mut i32).cast()], "Image.set_type(Simple)");
    }
    set_image_raycast(img, raycast);
    set_image_color(img, color);
}

pub unsafe fn apply_pill_style(img: Il2CppObject, sprite: Il2CppObject, color: Color) {
    if img.is_null() {
        return;
    }
    if il2cpp::is_unity_alive(sprite) {
        let ui_img = il2cpp::find_image("UnityEngine.UI.dll");
        let image_cls = il2cpp::find_class(ui_img, "UnityEngine.UI", "Image");
        il2cpp::invoke(il2cpp::find_method(image_cls, "set_sprite", 1), img, &mut [sprite], "Image.set_sprite");
        let mut img_type: i32 = 1; // Sliced
        il2cpp::invoke(il2cpp::find_method(image_cls, "set_type", 1), img, &mut [(&mut img_type as *mut i32).cast()], "Image.set_type");
        let mut ppu_mul: f32 = 1.0;
        il2cpp::invoke(il2cpp::find_method(image_cls, "set_pixelsPerUnitMultiplier", 1), img, &mut [(&mut ppu_mul as *mut f32).cast()], "Image.set_pixelsPerUnitMultiplier");
    }
    set_image_raycast(img, false);
    set_image_color(img, color);
}

unsafe fn create_overlay_ui() -> Option<OverlayHandles> {
    let _ = il2cpp::api()?;
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let ui_mod = il2cpp::find_image("UnityEngine.UIModule.dll");
    let ui_img = il2cpp::find_image("UnityEngine.UI.dll");

    let go_cls = il2cpp::find_class(core, "UnityEngine", "GameObject");
    let obj_cls = il2cpp::find_class(core, "UnityEngine", "Object");
    let rect_cls = il2cpp::find_class(core, "UnityEngine", "RectTransform");
    let canvas_cls = il2cpp::find_class(ui_mod, "UnityEngine", "Canvas");
    let scaler_cls = il2cpp::find_class(ui_img, "UnityEngine.UI", "CanvasScaler");
    let image_cls = il2cpp::find_class(ui_img, "UnityEngine.UI", "Image");

    if go_cls.is_null() || canvas_cls.is_null() || image_cls.is_null() {
        return None;
    }

    let (use_tmp, tmp_text_cls, ui_text_cls, tmp_font, fallback_font) = resolve_label_fonts();

    let pill_sprite = create_pill_sprite();
    let solid_sprite = create_solid_white_sprite();

    let root = create_game_object(go_cls, "AgivaModOverlay");
    if root.is_null() {
        return None;
    }
    let m_dont_destroy = il2cpp::find_method(obj_cls, "DontDestroyOnLoad", 1);
    il2cpp::invoke(m_dont_destroy, ptr::null_mut(), &mut [root], "DontDestroyOnLoad");

    let canvas = add_component(root, canvas_cls);
    if !canvas.is_null() {
        let mut rm: i32 = 0; // ScreenSpaceOverlay
        il2cpp::invoke(il2cpp::find_method(canvas_cls, "set_renderMode", 1), canvas, &mut [(&mut rm as *mut i32).cast()], "Canvas.set_renderMode");
        let mut so: i32 = 32000;
        il2cpp::invoke(il2cpp::find_method(canvas_cls, "set_sortingOrder", 1), canvas, &mut [(&mut so as *mut i32).cast()], "Canvas.set_sortingOrder");
    }

    if !scaler_cls.is_null() {
        let scaler = add_component(root, scaler_cls);
        if !scaler.is_null() {
            let mut mode: i32 = 1; // ScaleWithScreenSize
            il2cpp::invoke(il2cpp::find_method(scaler_cls, "set_uiScaleMode", 1), scaler, &mut [(&mut mode as *mut i32).cast()], "CanvasScaler.set_uiScaleMode");
            let mut res = Vec2 { x: 1920.0, y: 1080.0 };
            il2cpp::invoke(il2cpp::find_method(scaler_cls, "set_referenceResolution", 1), scaler, &mut [(&mut res as *mut Vec2).cast()], "CanvasScaler.set_referenceResolution");
            let mut match_w: f32 = 0.5;
            il2cpp::invoke(il2cpp::find_method(scaler_cls, "set_matchWidthOrHeight", 1), scaler, &mut [(&mut match_w as *mut f32).cast()], "CanvasScaler.set_matchWidthOrHeight");
        }
    }

    // 1. Blinding White Flashbang & Screen Flash Layers (behind HUD pills)
    let flashbang_go = create_child_rect(go_cls, root, "AgivaFlashbangLayer", rect_cls);
    set_stretch_full(flashbang_go, rect_cls);
    let flashbang_img = add_component(flashbang_go, image_cls);
    apply_solid_style(flashbang_img, solid_sprite, Color { r: 1.0, g: 1.0, b: 1.0, a: 1.0 }, false);
    set_gameobject_active(flashbang_go, false);

    let flash_go = create_child_rect(go_cls, root, "AgivaFlashLayer", rect_cls);
    set_stretch_full(flash_go, rect_cls);
    let flash_img = add_component(flash_go, image_cls);
    apply_solid_style(flash_img, solid_sprite, Color { r: 0.0, g: 0.0, b: 0.0, a: 0.0 }, false);

    // 2. Status Pill (bottom-right inside compact 9:16 frame or screen corner)
    let status_go = create_child_rect(go_cls, root, "AgivaStatusPill", rect_cls);
    let init_s = settings::get();
    position_status_pill(status_go, rect_cls, init_s.hud_compact_9x16, init_s.hud_safe_width);
    let status_bg = add_component(status_go, image_cls);
    apply_pill_style(status_bg, pill_sprite, COL_SAGE_PILL);

    let status_txt_go = create_child_rect(go_cls, status_go, "AgivaStatusText", rect_cls);
    set_stretch_padded(status_txt_go, rect_cls, 14.0, 4.0);
    let status_text = create_label(
        status_txt_go,
        use_tmp,
        tmp_text_cls,
        ui_text_cls,
        tmp_font,
        fallback_font,
        14.5,
        COL_TEXT_FOREST,
        true,
    );

    // 3. Active Timers Pill (auto-hidden when empty)
    let timers_go = create_child_rect(go_cls, root, "AgivaTimersPill", rect_cls);
    set_top_center_rect(timers_go, rect_cls, 0.0, -154.0, 380.0, 34.0);
    let timers_bg = add_component(timers_go, image_cls);
    apply_pill_style(timers_bg, pill_sprite, COL_TIMERS_PILL);

    let timers_txt_go = create_child_rect(go_cls, timers_go, "AgivaTimersText", rect_cls);
    set_stretch_padded(timers_txt_go, rect_cls, 16.0, 4.0);
    let timers_text = create_label(
        timers_txt_go,
        use_tmp,
        tmp_text_cls,
        ui_text_cls,
        tmp_font,
        fallback_font,
        15.0,
        COL_TEXT_FOREST,
        true,
    );
    set_gameobject_active(timers_go, false);

    // 4. Toast Pill (auto-hidden when empty, dynamically sized)
    let toast_go = create_child_rect(go_cls, root, "AgivaToastPill", rect_cls);
    set_top_center_rect(toast_go, rect_cls, 0.0, -154.0, 380.0, 40.0);
    let toast_bg = add_component(toast_go, image_cls);
    apply_pill_style(toast_bg, pill_sprite, COL_TOAST_PILL);

    let toast_txt_go = create_child_rect(go_cls, toast_go, "AgivaToastText", rect_cls);
    set_stretch_padded(toast_txt_go, rect_cls, 16.0, 6.0);
    let toast_text = create_label(
        toast_txt_go,
        use_tmp,
        tmp_text_cls,
        ui_text_cls,
        tmp_font,
        fallback_font,
        15.0,
        COL_TEXT_FOREST,
        true,
    );
    set_gameobject_active(toast_go, false);

    // 5. Gacha Rolling Spin Pill (auto-hidden when idle)
    let gacha_go = create_child_rect(go_cls, root, "AgivaGachaPanel", rect_cls);
    set_top_center_rect(gacha_go, rect_cls, 0.0, -110.0, 400.0, 80.0);
    let gacha_bg = add_component(gacha_go, image_cls);
    apply_pill_style(gacha_bg, pill_sprite, COL_GACHA_SPIN);

    let gacha_txt_go = create_child_rect(go_cls, gacha_go, "AgivaGachaText", rect_cls);
    set_stretch_padded(gacha_txt_go, rect_cls, 18.0, 8.0);
    let gacha_text = create_label(
        gacha_txt_go,
        use_tmp,
        tmp_text_cls,
        ui_text_cls,
        tmp_font,
        fallback_font,
        18.5,
        COL_TEXT_AMBER,
        true,
    );
    set_gameobject_active(gacha_go, false);

    // 6. F7 In-Game Settings Menu (Centered 580x600 card)
    let settings_go = create_child_rect(go_cls, root, "AgivaSettingsOverlay", rect_cls);
    set_stretch_full(settings_go, rect_cls);
    let settings_scrim = add_component(settings_go, image_cls);
    apply_solid_style(settings_scrim, solid_sprite, Color { r: 0.02, g: 0.05, b: 0.03, a: 0.62 }, false);

    let settings_border_go = create_child_rect(go_cls, settings_go, "AgivaSettingsBorder", rect_cls);
    set_center_rect(settings_border_go, rect_cls, 0.0, 0.0, 592.0, 612.0);
    let settings_border_img = add_component(settings_border_go, image_cls);
    apply_solid_style(settings_border_img, solid_sprite, COL_SETTINGS_BORDER, false);

    let settings_card_go = create_child_rect(go_cls, settings_go, "AgivaSettingsCard", rect_cls);
    set_center_rect(settings_card_go, rect_cls, 0.0, 0.0, 580.0, 600.0);
    let settings_card_img = add_component(settings_card_go, image_cls);
    apply_solid_style(settings_card_img, solid_sprite, COL_SETTINGS_BG, false);

    // Header pill
    let s_hdr_go = create_child_rect(go_cls, settings_card_go, "AgivaSettingsHeader", rect_cls);
    set_center_rect(s_hdr_go, rect_cls, 0.0, 260.0, 540.0, 44.0);
    let s_hdr_bg = add_component(s_hdr_go, image_cls);
    apply_pill_style(s_hdr_bg, pill_sprite, COL_SETTINGS_BORDER);
    let s_hdr_txt_go = create_child_rect(go_cls, s_hdr_go, "AgivaSettingsHeaderText", rect_cls);
    set_stretch_padded(s_hdr_txt_go, rect_cls, 12.0, 4.0);
    let s_hdr_lbl = create_label(
        s_hdr_txt_go,
        use_tmp,
        tmp_text_cls,
        ui_text_cls,
        tmp_font,
        fallback_font,
        18.0,
        COL_TEXT_CREAM,
        true,
    );
    set_label_text(s_hdr_lbl, "PENGATURAN MOD AGIVA (F7)", use_tmp);

    // 11 Tunable Rows
    let mut settings_rows = Vec::with_capacity(ROW_COUNT);
    for r in 0..ROW_COUNT {
        let row_cy = 205.0 - (r as f32) * 38.0;
        let row_go = create_child_rect(go_cls, settings_card_go, &format!("RowBg{r}"), rect_cls);
        set_center_rect(row_go, rect_cls, -75.0, row_cy, 385.0, 32.0);
        let row_bg = add_component(row_go, image_cls);
        apply_solid_style(row_bg, solid_sprite, if r == 0 { COL_ROW_ACTIVE } else { COL_ROW_NORMAL }, false);

        let row_txt_go = create_child_rect(go_cls, row_go, &format!("RowTxt{r}"), rect_cls);
        set_stretch_padded(row_txt_go, rect_cls, 12.0, 2.0);
        let row_lbl = create_label(
            row_txt_go,
            use_tmp,
            tmp_text_cls,
            ui_text_cls,
            tmp_font,
            fallback_font,
            15.0,
            COL_TEXT_FOREST,
            false,
        );

        // '-' Button
        let minus_go = create_child_rect(go_cls, settings_card_go, &format!("Minus{r}"), rect_cls);
        set_center_rect(minus_go, rect_cls, 155.0, row_cy, 68.0, 32.0);
        let minus_bg = add_component(minus_go, image_cls);
        apply_solid_style(minus_bg, solid_sprite, COL_BTN_DARK, false);
        let minus_txt_go = create_child_rect(go_cls, minus_go, &format!("MinusT{r}"), rect_cls);
        set_stretch_padded(minus_txt_go, rect_cls, 4.0, 2.0);
        let minus_lbl = create_label(minus_txt_go, use_tmp, tmp_text_cls, ui_text_cls, tmp_font, fallback_font, 18.0, COL_TEXT_CREAM, true);
        set_label_text(minus_lbl, "-", use_tmp);

        // '+' Button
        let plus_go = create_child_rect(go_cls, settings_card_go, &format!("Plus{r}"), rect_cls);
        set_center_rect(plus_go, rect_cls, 235.0, row_cy, 68.0, 32.0);
        let plus_bg = add_component(plus_go, image_cls);
        apply_solid_style(plus_bg, solid_sprite, COL_BTN_DARK, false);
        let plus_txt_go = create_child_rect(go_cls, plus_go, &format!("PlusT{r}"), rect_cls);
        set_stretch_padded(plus_txt_go, rect_cls, 4.0, 2.0);
        let plus_lbl = create_label(plus_txt_go, use_tmp, tmp_text_cls, ui_text_cls, tmp_font, fallback_font, 18.0, COL_TEXT_CREAM, true);
        set_label_text(plus_lbl, "+", use_tmp);

        settings_rows.push(SettingsRowHandles {
            bg_gc: il2cpp::make_gchandle(row_bg),
            label_gc: il2cpp::make_gchandle(row_lbl),
            last_text: String::new(),
            last_selected: r == 0,
        });
    }

    // Footer Buttons: Default [R] & Simpan & Tutup [F7]
    let def_btn_go = create_child_rect(go_cls, settings_card_go, "AgivaBtnDefault", rect_cls);
    set_center_rect(def_btn_go, rect_cls, -135.0, -240.0, 250.0, 40.0);
    let def_bg = add_component(def_btn_go, image_cls);
    apply_solid_style(def_bg, solid_sprite, COL_BTN_DARK, false);
    let def_txt_go = create_child_rect(go_cls, def_btn_go, "AgivaBtnDefaultT", rect_cls);
    set_stretch_padded(def_txt_go, rect_cls, 6.0, 2.0);
    let def_lbl = create_label(def_txt_go, use_tmp, tmp_text_cls, ui_text_cls, tmp_font, fallback_font, 15.5, COL_TEXT_CREAM, true);
    set_label_text(def_lbl, "Reset Default [R]", use_tmp);

    let save_btn_go = create_child_rect(go_cls, settings_card_go, "AgivaBtnSave", rect_cls);
    set_center_rect(save_btn_go, rect_cls, 135.0, -240.0, 250.0, 40.0);
    let save_bg = add_component(save_btn_go, image_cls);
    apply_solid_style(save_bg, solid_sprite, COL_BTN_GOLD, false);
    let save_txt_go = create_child_rect(go_cls, save_btn_go, "AgivaBtnSaveT", rect_cls);
    set_stretch_padded(save_txt_go, rect_cls, 6.0, 2.0);
    let save_lbl = create_label(save_txt_go, use_tmp, tmp_text_cls, ui_text_cls, tmp_font, fallback_font, 15.5, COL_TEXT_CREAM, true);
    set_label_text(save_lbl, "Simpan & Tutup [F7]", use_tmp);

    let hint_go = create_child_rect(go_cls, settings_card_go, "AgivaSettingsHint", rect_cls);
    set_center_rect(hint_go, rect_cls, 0.0, -278.0, 540.0, 22.0);
    let hint_lbl = create_label(hint_go, use_tmp, tmp_text_cls, ui_text_cls, tmp_font, fallback_font, 12.5, COL_TEXT_FOREST, true);
    set_label_text(hint_lbl, "Panah / Klik (-/+) Ubah Nilai  |  F8 UI  |  F9 / [ / ] Frame 9:16", use_tmp);

    set_gameobject_active(settings_go, false);

    // 7. Unauthorized Account Lock Overlay
    let lock_go = create_child_rect(go_cls, root, "AgivaAuthLock", rect_cls);
    set_stretch_full(lock_go, rect_cls);
    let lock_scrim = add_component(lock_go, image_cls);
    apply_solid_style(lock_scrim, solid_sprite, Color { r: 0.04, g: 0.01, b: 0.01, a: 0.88 }, true);

    let lock_card_go = create_child_rect(go_cls, lock_go, "AgivaAuthLockCard", rect_cls);
    set_center_rect(lock_card_go, rect_cls, 0.0, 0.0, 740.0, 260.0);
    let lock_card_bg = add_component(lock_card_go, image_cls);
    apply_pill_style(lock_card_bg, pill_sprite, COL_LOCK_CARD);

    let lock_txt_go = create_child_rect(go_cls, lock_card_go, "AgivaAuthLockText", rect_cls);
    set_stretch_padded(lock_txt_go, rect_cls, 32.0, 20.0);
    let lock_text = create_label(
        lock_txt_go,
        use_tmp,
        tmp_text_cls,
        ui_text_cls,
        tmp_font,
        fallback_font,
        24.0,
        COL_TEXT_CRIMSON,
        true,
    );
    set_label_text(
        lock_text,
        "AKUN TIKTOK TIDAK TERDAFTAR DI WHITELIST AGIVA MOD!\n\nGameplay & Mod dikunci demi keamanan.\nHubungi @mameboii di TikTok untuk aktivasi akun.",
        use_tmp,
    );
    set_gameobject_active(lock_go, false);

    logger::info(&format!("[Overlay] Created compact pill overlay + F7 settings + Flashbang (use_tmp={use_tmp})"));

    Some(OverlayHandles {
        root_gc: il2cpp::make_gchandle(root),
        pill_sprite_gc: il2cpp::make_gchandle(pill_sprite),
        solid_sprite_gc: il2cpp::make_gchandle(solid_sprite),
        status_panel_gc: il2cpp::make_gchandle(status_go),
        status_text_gc: il2cpp::make_gchandle(status_text),
        timers_panel_gc: il2cpp::make_gchandle(timers_go),
        timers_bg_gc: il2cpp::make_gchandle(timers_bg),
        timers_text_gc: il2cpp::make_gchandle(timers_text),
        toast_panel_gc: il2cpp::make_gchandle(toast_go),
        toast_text_gc: il2cpp::make_gchandle(toast_text),
        gacha_panel_gc: il2cpp::make_gchandle(gacha_go),
        gacha_bg_gc: il2cpp::make_gchandle(gacha_bg),
        gacha_text_gc: il2cpp::make_gchandle(gacha_text),
        flashbang_panel_gc: il2cpp::make_gchandle(flashbang_go),
        flashbang_img_gc: il2cpp::make_gchandle(flashbang_img),
        flash_img_gc: il2cpp::make_gchandle(flash_img),
        settings_panel_gc: il2cpp::make_gchandle(settings_go),
        settings_rows,
        lock_panel_gc: il2cpp::make_gchandle(lock_go),
        use_tmp,
    })
}

pub unsafe fn resolve_label_fonts() -> (bool, Il2CppClass, Il2CppClass, Il2CppObject, Il2CppObject) {
    let ui_img = il2cpp::find_image("UnityEngine.UI.dll");
    let tmp_img = il2cpp::find_image("Unity.TextMeshPro.dll");
    let text_rendering = il2cpp::find_image("UnityEngine.TextRenderingModule.dll");

    let ui_text_cls = il2cpp::find_class(ui_img, "UnityEngine.UI", "Text");
    let tmp_text_cls = il2cpp::find_class(tmp_img, "TMPro", "TextMeshProUGUI");
    let tmp_settings_cls = il2cpp::find_class(tmp_img, "TMPro", "TMP_Settings");
    let font_cls = il2cpp::find_class(text_rendering, "UnityEngine", "Font");

    let mut use_tmp = false;
    let mut tmp_font: Il2CppObject = ptr::null_mut();
    if !tmp_text_cls.is_null() && !tmp_settings_cls.is_null() {
        let m_get_font = il2cpp::find_method(tmp_settings_cls, "get_defaultFontAsset", 0);
        if let Some(f) = il2cpp::invoke(m_get_font, ptr::null_mut(), &mut [], "TMP_Settings.get_defaultFontAsset") {
            if il2cpp::is_unity_alive(f) {
                tmp_font = f;
                use_tmp = true;
            }
        }
    }

    let mut fallback_font: Il2CppObject = ptr::null_mut();
    if !use_tmp && !font_cls.is_null() {
        let m_def = il2cpp::find_method(font_cls, "GetDefault", 0);
        if let Some(f) = il2cpp::invoke(m_def, ptr::null_mut(), &mut [], "Font.GetDefault") {
            fallback_font = f;
        }
    }

    (use_tmp, tmp_text_cls, ui_text_cls, tmp_font, fallback_font)
}

pub unsafe fn create_game_object(go_cls: Il2CppClass, name: &str) -> Il2CppObject {
    let Some(a) = il2cpp::api() else { return ptr::null_mut(); };
    let obj = (a.object_new)(go_cls);
    if obj.is_null() {
        return ptr::null_mut();
    }
    let m_ctor = il2cpp::find_method_sig(go_cls, ".ctor", &["String"]);
    let s = il2cpp::new_string(name);
    il2cpp::invoke(m_ctor, obj, &mut [s], "GameObject..ctor(string)");
    obj
}

pub unsafe fn add_component(go: Il2CppObject, comp_cls: Il2CppClass) -> Il2CppObject {
    if go.is_null() || comp_cls.is_null() {
        return ptr::null_mut();
    }
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let go_cls = il2cpp::find_class(core, "UnityEngine", "GameObject");
    let m_add = il2cpp::find_method_sig(go_cls, "AddComponent", &["Type"]);
    let ty = il2cpp::get_type_object(comp_cls);
    if ty.is_null() {
        return ptr::null_mut();
    }
    il2cpp::invoke(m_add, go, &mut [ty], "GameObject.AddComponent").unwrap_or(ptr::null_mut())
}

pub unsafe fn get_transform(go: Il2CppObject) -> Il2CppObject {
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let go_cls = il2cpp::find_class(core, "UnityEngine", "GameObject");
    let m = il2cpp::find_method(go_cls, "get_transform", 0);
    il2cpp::invoke(m, go, &mut [], "GameObject.get_transform").unwrap_or(ptr::null_mut())
}

pub unsafe fn create_child_rect(
    go_cls: Il2CppClass,
    parent: Il2CppObject,
    name: &str,
    rect_cls: Il2CppClass,
) -> Il2CppObject {
    let go = create_game_object(go_cls, name);
    let rt = add_component(go, rect_cls);
    let pt = get_transform(parent);
    if !rt.is_null() && !pt.is_null() {
        let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
        let tr_cls = il2cpp::find_class(core, "UnityEngine", "Transform");
        let m_set_parent = il2cpp::find_method_sig(tr_cls, "SetParent", &["Transform", "Boolean"]);
        let mut world_stay: u8 = 0;
        il2cpp::invoke(m_set_parent, rt, &mut [pt, (&mut world_stay as *mut u8).cast()], "Transform.SetParent");
    }
    go
}

unsafe fn set_anchored_rect(
    go: Il2CppObject,
    rect_cls: Il2CppClass,
    ax: f32,
    ay: f32,
    px: f32,
    py: f32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
) {
    let rt = get_transform(go);
    if rt.is_null() {
        return;
    }
    let mut anchor = Vec2 { x: ax, y: ay };
    let mut pivot = Vec2 { x: px, y: py };
    let mut pos = Vec2 { x, y };
    let mut size = Vec2 { x: w, y: h };
    let mut scale = Vec3 { x: 1.0, y: 1.0, z: 1.0 };

    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_anchorMin", 1), rt, &mut [(&mut anchor as *mut Vec2).cast()], "set_anchorMin");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_anchorMax", 1), rt, &mut [(&mut anchor as *mut Vec2).cast()], "set_anchorMax");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_pivot", 1), rt, &mut [(&mut pivot as *mut Vec2).cast()], "set_pivot");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_anchoredPosition", 1), rt, &mut [(&mut pos as *mut Vec2).cast()], "set_anchoredPosition");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_sizeDelta", 1), rt, &mut [(&mut size as *mut Vec2).cast()], "set_sizeDelta");

    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let tr_cls = il2cpp::find_class(core, "UnityEngine", "Transform");
    il2cpp::invoke(il2cpp::find_method(tr_cls, "set_localScale", 1), rt, &mut [(&mut scale as *mut Vec3).cast()], "set_localScale");
}

unsafe fn set_top_center_rect(go: Il2CppObject, rect_cls: Il2CppClass, x: f32, y: f32, w: f32, h: f32) {
    set_anchored_rect(go, rect_cls, 0.5, 1.0, 0.5, 1.0, x, y, w, h);
}

unsafe fn position_status_pill(status_go: Il2CppObject, rect_cls: Il2CppClass, compact_9x16: bool, safe_width: i32) {
    if compact_9x16 {
        let rx = (safe_width as f32 * 0.5) - 14.0;
        set_anchored_rect(status_go, rect_cls, 0.5, 0.0, 1.0, 0.0, rx, 14.0, 250.0, 36.0);
    } else {
        set_anchored_rect(status_go, rect_cls, 1.0, 0.0, 1.0, 0.0, -16.0, 14.0, 250.0, 36.0);
    }
}

pub unsafe fn set_center_rect(go: Il2CppObject, rect_cls: Il2CppClass, x: f32, y: f32, w: f32, h: f32) {
    set_anchored_rect(go, rect_cls, 0.5, 0.5, 0.5, 0.5, x, y, w, h);
}

pub unsafe fn set_stretch_full(go: Il2CppObject, rect_cls: Il2CppClass) {
    let rt = get_transform(go);
    if rt.is_null() {
        return;
    }
    let mut min = Vec2 { x: 0.0, y: 0.0 };
    let mut max = Vec2 { x: 1.0, y: 1.0 };
    let mut zero = Vec2 { x: 0.0, y: 0.0 };
    let mut scale = Vec3 { x: 1.0, y: 1.0, z: 1.0 };
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_anchorMin", 1), rt, &mut [(&mut min as *mut Vec2).cast()], "set_anchorMin");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_anchorMax", 1), rt, &mut [(&mut max as *mut Vec2).cast()], "set_anchorMax");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_anchoredPosition", 1), rt, &mut [(&mut zero as *mut Vec2).cast()], "set_anchoredPosition");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_sizeDelta", 1), rt, &mut [(&mut zero as *mut Vec2).cast()], "set_sizeDelta");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_offsetMin", 1), rt, &mut [(&mut zero as *mut Vec2).cast()], "set_offsetMin");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_offsetMax", 1), rt, &mut [(&mut zero as *mut Vec2).cast()], "set_offsetMax");
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let tr_cls = il2cpp::find_class(core, "UnityEngine", "Transform");
    il2cpp::invoke(il2cpp::find_method(tr_cls, "set_localScale", 1), rt, &mut [(&mut scale as *mut Vec3).cast()], "set_localScale(full)");
}

unsafe fn set_stretch_padded(go: Il2CppObject, rect_cls: Il2CppClass, px: f32, py: f32) {
    let rt = get_transform(go);
    if rt.is_null() {
        return;
    }
    let mut min = Vec2 { x: 0.0, y: 0.0 };
    let mut max = Vec2 { x: 1.0, y: 1.0 };
    let mut omin = Vec2 { x: px, y: py };
    let mut omax = Vec2 { x: -px, y: -py };
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_anchorMin", 1), rt, &mut [(&mut min as *mut Vec2).cast()], "set_anchorMin");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_anchorMax", 1), rt, &mut [(&mut max as *mut Vec2).cast()], "set_anchorMax");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_offsetMin", 1), rt, &mut [(&mut omin as *mut Vec2).cast()], "set_offsetMin");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_offsetMax", 1), rt, &mut [(&mut omax as *mut Vec2).cast()], "set_offsetMax");
}

unsafe fn set_image_color(img: Il2CppObject, mut c: Color) {
    if img.is_null() {
        return;
    }
    let ui_img = il2cpp::find_image("UnityEngine.UI.dll");
    let graphic_cls = il2cpp::find_class(ui_img, "UnityEngine.UI", "Graphic");
    let m = il2cpp::find_method(graphic_cls, "set_color", 1);
    il2cpp::invoke(m, img, &mut [(&mut c as *mut Color).cast()], "Graphic.set_color");
}

pub unsafe fn set_image_raycast(img: Il2CppObject, val: bool) {
    if img.is_null() {
        return;
    }
    let ui_img = il2cpp::find_image("UnityEngine.UI.dll");
    let graphic_cls = il2cpp::find_class(ui_img, "UnityEngine.UI", "Graphic");
    let m = il2cpp::find_method(graphic_cls, "set_raycastTarget", 1);
    let mut b: u8 = if val { 1 } else { 0 };
    il2cpp::invoke(m, img, &mut [(&mut b as *mut u8).cast()], "Graphic.set_raycastTarget");
}

pub unsafe fn create_label(
    go: Il2CppObject,
    use_tmp: bool,
    tmp_text_cls: Il2CppClass,
    ui_text_cls: Il2CppClass,
    tmp_font: Il2CppObject,
    fallback_font: Il2CppObject,
    mut font_size: f32,
    mut color: Color,
    centered: bool,
) -> Il2CppObject {
    if use_tmp {
        let comp = add_component(go, tmp_text_cls);
        let tmp_img = il2cpp::find_image("Unity.TextMeshPro.dll");
        let base_cls = il2cpp::find_class(tmp_img, "TMPro", "TMP_Text");
        let ui_img = il2cpp::find_image("UnityEngine.UI.dll");
        let graphic_cls = il2cpp::find_class(ui_img, "UnityEngine.UI", "Graphic");

        if !tmp_font.is_null() {
            il2cpp::invoke(il2cpp::find_method(base_cls, "set_font", 1), comp, &mut [tmp_font], "TMP_Text.set_font");
        }
        il2cpp::invoke(il2cpp::find_method(base_cls, "set_fontSize", 1), comp, &mut [(&mut font_size as *mut f32).cast()], "TMP_Text.set_fontSize");
        il2cpp::invoke(il2cpp::find_method(base_cls, "set_color", 1), comp, &mut [(&mut color as *mut Color).cast()], "TMP_Text.set_color");
        let mut align: i32 = if centered { 514 } else { 513 }; // Center (514) or MidlineLeft (513)
        il2cpp::invoke(il2cpp::find_method(base_cls, "set_alignment", 1), comp, &mut [(&mut align as *mut i32).cast()], "TMP_Text.set_alignment");

        let mut b: u8 = 0;
        il2cpp::invoke(il2cpp::find_method(graphic_cls, "set_raycastTarget", 1), comp, &mut [(&mut b as *mut u8).cast()], "TMP.set_raycastTarget");
        comp
    } else {
        let comp = add_component(go, ui_text_cls);
        let ui_img = il2cpp::find_image("UnityEngine.UI.dll");
        let graphic_cls = il2cpp::find_class(ui_img, "UnityEngine.UI", "Graphic");

        if !fallback_font.is_null() {
            il2cpp::invoke(il2cpp::find_method(ui_text_cls, "set_font", 1), comp, &mut [fallback_font], "Text.set_font");
        }
        let mut fs_i: i32 = font_size as i32;
        il2cpp::invoke(il2cpp::find_method(ui_text_cls, "set_fontSize", 1), comp, &mut [(&mut fs_i as *mut i32).cast()], "Text.set_fontSize");
        il2cpp::invoke(il2cpp::find_method(graphic_cls, "set_color", 1), comp, &mut [(&mut color as *mut Color).cast()], "Text.set_color");
        let mut align: i32 = if centered { 4 } else { 3 }; // MiddleCenter (4) or MiddleLeft (3)
        il2cpp::invoke(il2cpp::find_method(ui_text_cls, "set_alignment", 1), comp, &mut [(&mut align as *mut i32).cast()], "Text.set_alignment");

        let mut b: u8 = 0;
        il2cpp::invoke(il2cpp::find_method(graphic_cls, "set_raycastTarget", 1), comp, &mut [(&mut b as *mut u8).cast()], "Text.set_raycastTarget");
        comp
    }
}

pub unsafe fn set_label_text(comp: Il2CppObject, text: &str, use_tmp: bool) {
    if comp.is_null() {
        return;
    }
    let s = il2cpp::new_string(text);
    if use_tmp {
        let tmp_img = il2cpp::find_image("Unity.TextMeshPro.dll");
        let base_cls = il2cpp::find_class(tmp_img, "TMPro", "TMP_Text");
        il2cpp::invoke(il2cpp::find_method(base_cls, "set_text", 1), comp, &mut [s], "TMP_Text.set_text");
    } else {
        let ui_img = il2cpp::find_image("UnityEngine.UI.dll");
        let ui_text_cls = il2cpp::find_class(ui_img, "UnityEngine.UI", "Text");
        il2cpp::invoke(il2cpp::find_method(ui_text_cls, "set_text", 1), comp, &mut [s], "Text.set_text");
    }
}

unsafe fn set_label_color(comp: Il2CppObject, mut color: Color, use_tmp: bool) {
    if comp.is_null() {
        return;
    }
    if use_tmp {
        let tmp_img = il2cpp::find_image("Unity.TextMeshPro.dll");
        let base_cls = il2cpp::find_class(tmp_img, "TMPro", "TMP_Text");
        il2cpp::invoke(il2cpp::find_method(base_cls, "set_color", 1), comp, &mut [(&mut color as *mut Color).cast()], "TMP_Text.set_color");
    } else {
        let ui_img = il2cpp::find_image("UnityEngine.UI.dll");
        let graphic_cls = il2cpp::find_class(ui_img, "UnityEngine.UI", "Graphic");
        il2cpp::invoke(il2cpp::find_method(graphic_cls, "set_color", 1), comp, &mut [(&mut color as *mut Color).cast()], "Text.set_color");
    }
}

unsafe fn set_gameobject_active(go: Il2CppObject, active: bool) {
    if go.is_null() {
        return;
    }
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let go_cls = il2cpp::find_class(core, "UnityEngine", "GameObject");
    let mut b: u8 = if active { 1 } else { 0 };
    il2cpp::invoke(il2cpp::find_method(go_cls, "SetActive", 1), go, &mut [(&mut b as *mut u8).cast()], "GameObject.SetActive");
}
