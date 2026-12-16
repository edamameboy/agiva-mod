use std::collections::HashMap;
use std::process::Command;
use std::ptr;
use std::sync::atomic::{AtomicI32, Ordering};
use std::sync::{Mutex, OnceLock};

use crate::avatar;
use crate::il2cpp::{self, Color, Il2CppClass, Il2CppObject, Quat, Vec2, Vec2Int, Vec3};
use crate::logger;
use crate::overlay::{self, GachaOption};
use crate::settings;

struct JailState {
    remaining: f32,
    center: Vec3,
    root_gc: usize,
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum RobotRole {
    Plucker,
    Planter,
}

struct ViewerRobotEntry {
    robot_gc: usize,
    badge_root_gc: usize,
    avatar_img_gc: usize,
    label_txt_gc: usize,
    avatar_sprite_gc: usize,
    pill_sprite_gc: usize,
    avatar_url: String,
    avatar_applied: bool,
    user: String,
    role: RobotRole,
    carrots_done: i32,
    carrots_quota: i32,
    failed_attempts: i32,
    phase_timer: f32,
    target_pos: Vec3,
    is_working_pause: bool,
    last_badge_text: String,
    use_tmp: bool,
}

struct TimedEffectsState {
    timers: HashMap<String, f32>,
    jail: Option<JailState>,
    viewer_robots: Vec<ViewerRobotEntry>,
    airstrike_was_locked: bool,
    airstrike_prev_tool: i32,
    angry_robots_active: bool,
    carrot_vision_active: bool,
    vacuum_pulse_accum: f32,
    last_spawn_tick_time: f32,
    spawned_this_second: i32,
    elapsed_total: f32,
    logged_signatures: bool,
}

impl Default for TimedEffectsState {
    fn default() -> Self {
        Self {
            timers: HashMap::new(),
            jail: None,
            viewer_robots: Vec::new(),
            airstrike_was_locked: false,
            airstrike_prev_tool: 0,
            angry_robots_active: false,
            carrot_vision_active: false,
            vacuum_pulse_accum: 0.0,
            last_spawn_tick_time: 0.0,
            spawned_this_second: 0,
            elapsed_total: 0.0,
            logged_signatures: false,
        }
    }
}

static EFFECTS_STATE: OnceLock<Mutex<TimedEffectsState>> = OnceLock::new();

fn st() -> &'static Mutex<TimedEffectsState> {
    EFFECTS_STATE.get_or_init(|| Mutex::new(TimedEffectsState::default()))
}

fn timer_display_label(id: &str) -> &'static str {
    match id {
        "player_jail" => "PENJARA",
        "harvest_frenzy" => "PANEN TURBO",
        "turbo_speed" => "LARI KILAT",
        "double_money" => "UANG 2X",
        "carrot_vision" => "MATA WORTEL",
        "vacuum_carrots" => "SEDOT WORTEL",
        "airstrike_help" => "AIRSTRIKE",
        "force_hands_only" => "TANGAN KOSONG",
        "slow_curse" => "KAKI LUMPUR",
        "angry_robots" => "ROBOT NGAMBEK",
        "screen_blackout" => "FLASHBANG",
        _ => "AKTIF",
    }
}

pub fn active_timer_list() -> Vec<(String, f32)> {
    let Ok(g) = st().lock() else {
        return Vec::new();
    };
    let mut list: Vec<(String, f32)> = g
        .timers
        .iter()
        .filter(|(_, v)| **v > 0.0)
        .map(|(k, v)| (timer_display_label(k).to_string(), *v))
        .collect();
    if let Some(j) = &g.jail {
        if j.remaining > 0.0 {
            list.push(("PENJARA".to_string(), j.remaining));
        }
    }
    list.sort_by(|a, b| a.0.cmp(&b.0));
    list
}

fn extend_timer(key: &str, add_secs: f32, max_secs: f32) {
    if let Ok(mut g) = st().lock() {
        let cur = g.timers.get(key).copied().unwrap_or(0.0);
        g.timers.insert(key.to_string(), (cur + add_secs).min(max_secs));
    }
}

pub fn gacha_pool() -> Vec<GachaOption> {
    vec![
        GachaOption { effect_id: "clear_current_field".into(), label: "Panen 100% Ladang!".into(), weight: 5 },
        GachaOption { effect_id: "give_coins_big".into(), label: "Hujan Koin Sultan!".into(), weight: 12 },
        GachaOption { effect_id: "spawn_plucker_robot".into(), label: "Robot Pencabut Viewer!".into(), weight: 11 },
        GachaOption { effect_id: "spawn_planter_robot".into(), label: "Robot Penanam Viewer!".into(), weight: 11 },
        GachaOption { effect_id: "vacuum_carrots".into(), label: "Sedot Wortel Tercabut!".into(), weight: 11 },
        GachaOption { effect_id: "player_jail".into(), label: "PENJARA BESI!".into(), weight: 13 },
        GachaOption { effect_id: "spawn_explosive_carrot".into(), label: "Wortel Bom Mengejar!".into(), weight: 13 },
        GachaOption { effect_id: "mandragora_jumpscare".into(), label: "Jumpscare Mandragora!".into(), weight: 10 },
        GachaOption { effect_id: "screen_blackout".into(), label: "FLASHBANG!".into(), weight: 7 },
        GachaOption { effect_id: "force_hands_only".into(), label: "Sita Alat (10s)!".into(), weight: 7 },
    ]
}

// ============================================================================
// World / Object Accessors
// ============================================================================

struct WorldCtx {
    world: Il2CppObject,
    player: Il2CppObject,
    inventory: Il2CppObject,
    tools: Il2CppObject,
    bonus: Il2CppObject,
    carrots: Il2CppObject,
    screamer: Il2CppObject,
    screen_shake: Il2CppObject,
    active_field: Il2CppObject,
}

unsafe fn get_world_ctx() -> Option<WorldCtx> {
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let game_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Game");
    if game_cls.is_null() {
        return None;
    }
    let m_world = il2cpp::find_method(game_cls, "get_World", 0);
    let world = il2cpp::invoke(m_world, ptr::null_mut(), &mut [], "Game.get_World")?;
    if !il2cpp::is_unity_alive(world) {
        return None;
    }
    let world_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldService");
    let m_loaded = il2cpp::find_method(world_cls, "get_IsLoaded", 0);
    if let Some(res) = il2cpp::invoke(m_loaded, world, &mut [], "World.get_IsLoaded") {
        if il2cpp::unbox::<u8>(res).unwrap_or(0) == 0 {
            return None;
        }
    }

    let player = il2cpp::get_field_ptr(world, "Player");
    let inventory = il2cpp::get_field_ptr(world, "Inventory");
    let tools = il2cpp::get_field_ptr(world, "Tools");
    let screamer = il2cpp::get_field_ptr(world, "MandragoraScreamer");

    let bonus = il2cpp::invoke(il2cpp::find_method(world_cls, "get_Bonus", 0), world, &mut [], "get_Bonus")
        .unwrap_or(ptr::null_mut());
    let carrots = il2cpp::invoke(il2cpp::find_method(world_cls, "get_Carrots", 0), world, &mut [], "get_Carrots")
        .unwrap_or(ptr::null_mut());
    let active_field = il2cpp::invoke(il2cpp::find_method(world_cls, "get_ActiveField", 0), world, &mut [], "get_ActiveField")
        .unwrap_or(ptr::null_mut());
    let screen_shake = il2cpp::invoke(il2cpp::find_method(game_cls, "get_ScreenShake", 0), ptr::null_mut(), &mut [], "Game.get_ScreenShake")
        .unwrap_or(ptr::null_mut());

    Some(WorldCtx {
        world,
        player,
        inventory,
        tools,
        bonus,
        carrots,
        screamer,
        screen_shake,
        active_field,
    })
}

unsafe fn log_signatures_once() {
    let mut should_log = false;
    if let Ok(mut g) = st().lock() {
        if !g.logged_signatures {
            g.logged_signatures = true;
            should_log = true;
        }
    }
    if !should_log {
        return;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let targets = [
        ("Inventory", "EarnCoins"),
        ("Inventory", "RemoveMoney"),
        ("Inventory", "SellCarrots"),
        ("Inventory", "RemoveAllCarrots"),
        ("BonusService", "AddTimedBonus"),
        ("CarrotManagerCollection", "SpawnPhysicalCarrots"),
        ("CarrotManagerCollection", "DigUpInRadius"),
        ("CarrotManagerCollection", "DamageAllInRadius"),
        ("CarrotManagerCollection", "Interact"),
        ("CarrotManagerCollection", "FindManager"),
        ("CarrotManagerCollection", "HasCarrotInRadius"),
        ("CarrotManagerBurst", "DigUpCarrotsForCheat"),
        ("CarrotManagerBurst", "RegenerateWorld"),
        ("CarrotManagerBurst", "Regenerate"),
        ("CarrotManagerBurst", "WorldToChunk"),
        ("CarrotManagerBurst", "FindFieldId"),
        ("CarrotManagerBurst", "RebuildRenderCache"),
        ("WorldService", "ReplantCarrotsByField"),
        ("WorldService", "RepairEmptyFields"),
        ("StateService", "LoadGameplay"),
        ("WorldService", "SpawnExplosiveCarrot"),
        ("WorldService", "SpawnMandragora"),
        ("WorldService", "SpawnRobot"),
        ("ExplosiveCarrot", "ReceiveDamage"),
        ("MandragoraScreamer", "Play"),
    ];
    logger::info("[Effects] Logging key IL2CPP method signatures:");
    for (cls_name, m_name) in targets {
        let cls = il2cpp::find_class(ac, "QuadrillionCarrots", cls_name);
        logger::info(&format!("Class QuadrillionCarrots.{cls_name}:"));
        il2cpp::describe_methods(cls, m_name);
    }
    let m_cls = il2cpp::find_class(ac, "QuadrillionCarrots.AI", "Mandragora");
    logger::info("Class QuadrillionCarrots.AI.Mandragora:");
    il2cpp::describe_methods(m_cls, "TryDigUp");
    il2cpp::describe_methods(m_cls, "ReceiveDamage");
}

// ============================================================================
// Per-frame Tick
// ============================================================================

pub unsafe fn tick(dt: f32) {
    let Some(ctx) = get_world_ctx() else {
        // World unloaded: clean up jail & viewer robot handles
        let mut stale_robots = Vec::new();
        if let Ok(mut g) = st().lock() {
            if let Some(j) = g.jail.take() {
                destroy_gchandle_go(j.root_gc);
            }
            stale_robots.append(&mut g.viewer_robots);
            g.timers.clear();
            g.angry_robots_active = false;
            g.carrot_vision_active = false;
        }
        for r in stale_robots {
            free_viewer_robot_handles(r);
        }
        return;
    };

    log_signatures_once();

    let mut expired_keys = Vec::new();
    let mut jail_tick: Option<Vec3> = None;
    let mut destroy_jail_gc: usize = 0;
    let mut force_hands_on = false;
    let mut slow_curse_on = false;
    let mut airstrike_on = false;
    let mut vacuum_pulse_due = false;

    if let Ok(mut g) = st().lock() {
        g.elapsed_total += dt;
        if g.elapsed_total - g.last_spawn_tick_time >= 1.0 {
            g.last_spawn_tick_time = g.elapsed_total;
            g.spawned_this_second = 0;
        }

        for (k, v) in g.timers.iter_mut() {
            *v -= dt;
            if *v <= 0.0 {
                expired_keys.push(k.clone());
            }
        }
        for k in &expired_keys {
            g.timers.remove(k);
        }

        force_hands_on = g.timers.get("force_hands_only").copied().unwrap_or(0.0) > 0.0;
        slow_curse_on = g.timers.get("slow_curse").copied().unwrap_or(0.0) > 0.0;
        airstrike_on = g.timers.get("airstrike_help").copied().unwrap_or(0.0) > 0.0;
        if g.timers.get("vacuum_carrots").copied().unwrap_or(0.0) > 0.0 {
            g.vacuum_pulse_accum += dt;
            if g.vacuum_pulse_accum >= 0.15 {
                g.vacuum_pulse_accum = 0.0;
                vacuum_pulse_due = true;
            }
        } else {
            g.vacuum_pulse_accum = 0.0;
        }

        if let Some(ref mut j) = g.jail {
            j.remaining -= dt;
            if j.remaining <= 0.0 {
                destroy_jail_gc = j.root_gc;
            } else {
                jail_tick = Some(j.center);
            }
        }
        if destroy_jail_gc != 0 {
            g.jail = None;
        }
    }

    if destroy_jail_gc != 0 {
        destroy_gchandle_go(destroy_jail_gc);
        overlay::show_toast("", "Bebas dari Penjara Besi!", 2.5);
    }

    if let Some(center) = jail_tick {
        enforce_player_jail(&ctx, center);
    }

    if force_hands_on {
        select_existing_tool(&ctx, 0); // ToolType.Hands = 0 (overrides helper tool buffs)
    } else if airstrike_on {
        reset_airstrike_cooldown(&ctx);
    }

    if slow_curse_on {
        enforce_slow_velocity(&ctx);
    }

    if vacuum_pulse_due {
        run_vacuum_pulse(&ctx);
    }

    tick_viewer_robots(&ctx, dt);

    for k in expired_keys {
        match k.as_str() {
            "angry_robots" => {
                calm_all_robots(&ctx);
                if let Ok(mut g) = st().lock() {
                    g.angry_robots_active = false;
                }
            }
            "carrot_vision" => {
                set_carrot_vision(&ctx, false, 0.0);
                if let Ok(mut g) = st().lock() {
                    g.carrot_vision_active = false;
                }
            }
            "airstrike_help" => {
                let (was_locked, prev_tool) = if let Ok(mut g) = st().lock() {
                    let info = (g.airstrike_was_locked, g.airstrike_prev_tool);
                    g.airstrike_was_locked = false;
                    g.airstrike_prev_tool = 0;
                    info
                } else {
                    (false, 0)
                };
                if was_locked {
                    relock_borrowed_tool(&ctx, 4, prev_tool);
                    overlay::show_toast("", "Pinjaman AirStrike selesai!", 2.5);
                }
            }
            _ => {}
        }
    }
}

// ============================================================================
// Main Effect Dispatcher (ALL 26 effectIds)
// ============================================================================

pub unsafe fn dispatch(
    effect_id: &str,
    label: &str,
    user: &str,
    coins: i32,
    avatar_url: &str,
    show_toast_banner: bool,
) {
    if show_toast_banner {
        overlay::show_toast(user, label, 3.6);
    }

    if effect_id == "gacha" {
        overlay::start_gacha_spin(user, &gacha_pool());
        return;
    }

    let Some(ctx) = get_world_ctx() else {
        logger::warn(&format!("[Effects] World not loaded, skipping '{effect_id}'"));
        return;
    };

    match effect_id {
        // ---- A. 1-Coin Spam Effects ----
        "replant_nearby" => effect_replant_nearby(&ctx, coins),
        "carrot_pop_bonk" => effect_carrot_pop_bonk(&ctx),
        "coin_tip" => effect_coin_tip(&ctx, coins),

        // ---- B. Help / Buffs ----
        "harvest_frenzy" => effect_harvest_frenzy(&ctx),
        "turbo_speed" => effect_turbo_speed(&ctx),
        "double_money" => effect_double_money(&ctx),
        "mega_harvest_blast" => effect_mega_harvest_blast(&ctx),
        "carrot_vision" => effect_carrot_vision(&ctx),
        "instant_sell_bag" => effect_instant_sell_bag(&ctx),
        "vacuum_carrots" => effect_vacuum_carrots(&ctx),
        "airstrike_help" => effect_airstrike_help(&ctx),
        "give_coins_big" => effect_give_coins_big(&ctx, coins),
        "spawn_plucker_robot" => effect_spawn_viewer_robot(&ctx, user, avatar_url, RobotRole::Plucker),

        // ---- C. Troll / Chaos ----
        "spawn_planter_robot" => effect_spawn_viewer_robot(&ctx, user, avatar_url, RobotRole::Planter),
        "player_jail" => effect_player_jail(&ctx),
        "spawn_explosive_carrot" => effect_spawn_explosive_carrot(&ctx, coins),
        "mandragora_jumpscare" => effect_mandragora_jumpscare(&ctx),
        "spill_carrots" => effect_spill_carrots(&ctx),
        "force_hands_only" => effect_force_hands_only(&ctx),
        "slow_curse" => effect_slow_curse(&ctx),
        "explosion_yeet" => effect_explosion_yeet(&ctx),
        "random_teleport" => effect_random_teleport(&ctx),
        "tax_coins" => effect_tax_coins(&ctx),
        "angry_robots" => effect_angry_robots(&ctx),
        "screen_blackout" => effect_screen_blackout(&ctx),
        "force_close" => effect_force_close(&ctx),

        // ---- D. Progress Control ----
        "clear_current_field" => effect_clear_current_field(&ctx),
        "replant_current_field" => effect_replant_current_field(&ctx),
        "reset_progress" => effect_reset_progress(&ctx),
        "replant_all_carrots" => effect_replant_all_carrots(&ctx),

        _ => {
            logger::warn(&format!("[Effects] Unknown effectId: {effect_id}"));
        }
    }
}

// ============================================================================
// Individual Effect Implementations
// ============================================================================

unsafe fn get_player_transform(ctx: &WorldCtx) -> Il2CppObject {
    if !il2cpp::is_unity_alive(ctx.player) {
        return ptr::null_mut();
    }
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let comp_cls = il2cpp::find_class(core, "UnityEngine", "Component");
    let m_tr = il2cpp::find_method(comp_cls, "get_transform", 0);
    let tr = il2cpp::invoke(m_tr, ctx.player, &mut [], "Player.get_transform")
        .unwrap_or(ptr::null_mut());
    if il2cpp::is_unity_alive(tr) {
        tr
    } else {
        ptr::null_mut()
    }
}

unsafe fn get_player_transform_vec3(ctx: &WorldCtx, getter: &str, fallback: Vec3) -> Vec3 {
    let tr = get_player_transform(ctx);
    if tr.is_null() {
        return fallback;
    }
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let tr_cls = il2cpp::find_class(core, "UnityEngine", "Transform");
    let m = il2cpp::find_method(tr_cls, getter, 0);
    if let Some(boxed) = il2cpp::invoke(m, tr, &mut [], getter) {
        return il2cpp::unbox::<Vec3>(boxed).unwrap_or(fallback);
    }
    fallback
}

unsafe fn get_player_pos(ctx: &WorldCtx) -> Vec3 {
    get_player_transform_vec3(ctx, "get_position", Vec3::default())
}

unsafe fn get_player_forward(ctx: &WorldCtx) -> Vec3 {
    get_player_transform_vec3(ctx, "get_forward", Vec3 { x: 0.0, y: 0.0, z: 1.0 })
}

unsafe fn get_field_id(field: Il2CppObject) -> i32 {
    if !il2cpp::is_unity_alive(field) {
        return 0;
    }
    let Some(a) = il2cpp::api() else { return 0; };
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let field_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Field");
    if field_cls.is_null() {
        return 0;
    }
    let fld = (a.class_get_field_from_name)(field_cls, c"Id".as_ptr());
    if fld.is_null() {
        return 0;
    }
    let mut id: i32 = 0;
    (a.field_get_value)(field, fld, (&mut id as *mut i32).cast());
    id
}

unsafe fn get_active_field_id(ctx: &WorldCtx) -> i32 {
    get_field_id(ctx.active_field)
}

unsafe fn make_int32_array(len: usize, fill_val: i32) -> Il2CppObject {
    let Some(a) = il2cpp::api() else { return ptr::null_mut(); };
    let mscorlib = il2cpp::find_image("mscorlib.dll");
    let int32_cls = il2cpp::find_class(mscorlib, "System", "Int32");
    if int32_cls.is_null() {
        return ptr::null_mut();
    }
    let arr = (a.array_new)(int32_cls, len);
    if arr.is_null() || len == 0 {
        return arr;
    }
    let reported_len = (a.array_length)(arr) as usize;
    let max_len_at_24 = ptr::read_unaligned((arr as *const u8).add(24) as *const usize);
    if reported_len == len && max_len_at_24 == len {
        let data_ptr = (arr as *mut u8).add(32) as *mut i32;
        for i in 0..len {
            ptr::write_unaligned(data_ptr.add(i), fill_val);
        }
    }
    arr
}

unsafe fn get_active_tool(ctx: &WorldCtx) -> Il2CppObject {
    if !il2cpp::is_unity_alive(ctx.tools) {
        return ptr::null_mut();
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let ts_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "ToolSelector");
    let m_sel = il2cpp::find_method(ts_cls, "get_Selected", 0);
    if let Some(t) = il2cpp::invoke(m_sel, ctx.tools, &mut [], "ToolSelector.get_Selected") {
        if il2cpp::is_unity_alive(t) {
            return t;
        }
    }
    let m_get = il2cpp::find_method_sig(ts_cls, "GetTool", &["ToolType"]);
    let mut hands: i32 = 0;
    if let Some(t) = il2cpp::invoke(m_get, ctx.tools, &mut [(&mut hands as *mut i32).cast()], "GetTool(Hands)") {
        if il2cpp::is_unity_alive(t) {
            return t;
        }
    }
    ptr::null_mut()
}

unsafe fn get_stat_value(stat_obj: Il2CppObject) -> f64 {
    if stat_obj.is_null() {
        return 0.0;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let stat_float_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "StatFloat");
    let stat_int_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "StatInt");
    let stat_max_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "StatIntMax");

    let runtime_cls = il2cpp::api()
        .and_then(|a| a.object_get_class)
        .map(|f| f(stat_obj))
        .unwrap_or(ptr::null_mut());

    if !stat_float_cls.is_null() && runtime_cls == stat_float_cls {
        let m = il2cpp::find_method(stat_float_cls, "get_Value", 0);
        if let Some(res) = il2cpp::invoke(m, stat_obj, &mut [], "StatFloat.get_Value") {
            return il2cpp::unbox::<f32>(res).unwrap_or(0.0) as f64;
        }
    }
    if !stat_int_cls.is_null() && (runtime_cls.is_null() || runtime_cls == stat_int_cls) {
        let m = il2cpp::find_method(stat_int_cls, "get_Value", 0);
        if let Some(res) = il2cpp::invoke(m, stat_obj, &mut [], "StatInt.get_Value") {
            if let Some(v) = il2cpp::unbox::<i32>(res) {
                return v as f64;
            }
        }
    }
    if !stat_max_cls.is_null() && (runtime_cls.is_null() || runtime_cls == stat_max_cls) {
        let m = il2cpp::find_method(stat_max_cls, "get_Value", 0);
        if let Some(res) = il2cpp::invoke(m, stat_obj, &mut [], "StatIntMax.get_Value") {
            if let Some(v) = il2cpp::unbox::<i32>(res) {
                return v as f64;
            }
        }
    }
    // Final fallback if runtime_cls didn't match pointer equality
    if !stat_float_cls.is_null() {
        let m = il2cpp::find_method(stat_float_cls, "get_Value", 0);
        if let Some(res) = il2cpp::invoke(m, stat_obj, &mut [], "StatFloat.get_Value(fb)") {
            return il2cpp::unbox::<f32>(res).unwrap_or(0.0) as f64;
        }
    }
    0.0
}

unsafe fn invoke_number_method(obj: Il2CppObject, cls: Il2CppClass, method_name: &str, amount: i64) {
    let Some(a) = il2cpp::api() else { return; };
    if obj.is_null() || cls.is_null() {
        return;
    }
    let m = il2cpp::find_method(cls, method_name, 1);
    if m.is_null() {
        return;
    }
    let pt = (a.method_get_param)(m, 0);
    let tname = if !pt.is_null() {
        std::ffi::CStr::from_ptr((a.type_get_name)(pt)).to_string_lossy().into_owned()
    } else {
        "System.Int32".to_string()
    };

    if tname.contains("Int64") {
        let mut v = amount;
        il2cpp::invoke(m, obj, &mut [(&mut v as *mut i64).cast()], method_name);
    } else if tname.contains("Double") {
        let mut v = amount as f64;
        il2cpp::invoke(m, obj, &mut [(&mut v as *mut f64).cast()], method_name);
    } else if tname.contains("Single") {
        let mut v = amount as f32;
        il2cpp::invoke(m, obj, &mut [(&mut v as *mut f32).cast()], method_name);
    } else {
        let mut v = amount.clamp(i32::MIN as i64, i32::MAX as i64) as i32;
        il2cpp::invoke(m, obj, &mut [(&mut v as *mut i32).cast()], method_name);
    }
}

unsafe fn play_screen_shake(ctx: &WorldCtx, mut shake_type: i32) {
    if !il2cpp::is_unity_alive(ctx.screen_shake) {
        return;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let cls = il2cpp::find_class(ac, "QuadrillionCarrots", "ScreenShakeManager");
    let m = il2cpp::find_method(cls, "Play", 1);
    il2cpp::invoke(m, ctx.screen_shake, &mut [(&mut shake_type as *mut i32).cast()], "ScreenShake.Play");
}

unsafe fn play_explosion_vfx(ctx: &WorldCtx, mut pos: Vec3, mut radius: f32) {
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let world_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldService");
    let m = il2cpp::find_method(world_cls, "PlayExplosionVfx", 2);
    il2cpp::invoke(
        m,
        ctx.world,
        &mut [(&mut pos as *mut Vec3).cast(), (&mut radius as *mut f32).cast()],
        "World.PlayExplosionVfx",
    );
}

unsafe fn add_timed_bonus(ctx: &WorldCtx, mut bonus_type: i32, mut value: f32, mut duration: f32) {
    if ctx.bonus.is_null() {
        return;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let bonus_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "BonusService");
    let m = il2cpp::find_method(bonus_cls, "AddTimedBonus", 3);
    il2cpp::invoke(
        m,
        ctx.bonus,
        &mut [
            (&mut bonus_type as *mut i32).cast(),
            (&mut value as *mut f32).cast(),
            (&mut duration as *mut f32).cast(),
        ],
        "BonusService.AddTimedBonus",
    );
}

unsafe fn spawn_physical_carrots_from_transform(
    ctx: &WorldCtx,
    origin_tr: Il2CppObject,
    mut amount: i32,
    mut radius: f32,
    field_ids_override: Il2CppObject,
) {
    if ctx.carrots.is_null() || amount <= 0 || !il2cpp::is_unity_alive(origin_tr) {
        return;
    }

    // Rate-limit physical carrot spawns to prevent Burst lag during 1-coin spam
    let allowed = {
        let Ok(mut g) = st().lock() else { return; };
        let room = (60 - g.spawned_this_second).max(0);
        let take = amount.min(room);
        g.spawned_this_second += take;
        take
    };
    if allowed <= 0 {
        return;
    }
    amount = allowed;

    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let col_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "CarrotManagerCollection");
    let m = il2cpp::find_method(col_cls, "SpawnPhysicalCarrots", 9);
    let mut offset = Vec3 { x: 0.0, y: 1.4, z: 0.0 };
    let mut impulse: f32 = 4.5;
    let mut upward: f32 = 5.5;
    let mut torque: f32 = 3.0;
    let mut duration: f32 = 0.0;
    let field_ids = if !field_ids_override.is_null() {
        field_ids_override
    } else {
        make_int32_array(amount as usize, get_active_field_id(ctx))
    };

    il2cpp::invoke(
        m,
        ctx.carrots,
        &mut [
            origin_tr,
            (&mut offset as *mut Vec3).cast(),
            (&mut amount as *mut i32).cast(),
            (&mut radius as *mut f32).cast(),
            (&mut impulse as *mut f32).cast(),
            (&mut upward as *mut f32).cast(),
            (&mut torque as *mut f32).cast(),
            (&mut duration as *mut f32).cast(),
            field_ids,
        ],
        "SpawnPhysicalCarrots",
    );
}

unsafe fn spawn_physical_carrots_at(
    ctx: &WorldCtx,
    amount: i32,
    radius: f32,
    field_ids_override: Il2CppObject,
) {
    let player_tr = get_player_transform(ctx);
    spawn_physical_carrots_from_transform(ctx, player_tr, amount, radius, field_ids_override);
}

unsafe fn effect_replant_nearby(ctx: &WorldCtx, coins: i32) {
    let s = settings::get();
    let count = (s.replant_base_count + coins.clamp(1, 50) * s.replant_per_coin).clamp(1, 50);
    spawn_physical_carrots_at(ctx, count, 4.0, ptr::null_mut());
    if !ctx.carrots.is_null() {
        let ac = il2cpp::find_image("Assembly-CSharp.dll");
        let col_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "CarrotManagerCollection");
        let m = il2cpp::find_method(col_cls, "ReplantLooseCarrots", 0);
        il2cpp::invoke(m, ctx.carrots, &mut [], "ReplantLooseCarrots");
    }
}

unsafe fn effect_carrot_pop_bonk(ctx: &WorldCtx) {
    if il2cpp::is_unity_alive(ctx.player) {
        let ac = il2cpp::find_image("Assembly-CSharp.dll");
        let p_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "PlayerCharacter");
        let m = il2cpp::find_method(p_cls, "LaunchFromExplosion", 2);
        let mut vel = Vec3 {
            x: fastrand::f32() * 5.0 - 2.5,
            y: 6.5,
            z: fastrand::f32() * 5.0 - 2.5,
        };
        let mut ov: u8 = 1;
        il2cpp::invoke(
            m,
            ctx.player,
            &mut [(&mut vel as *mut Vec3).cast(), (&mut ov as *mut u8).cast()],
            "LaunchFromExplosion(bonk)",
        );
    }
    play_screen_shake(ctx, 2); // Bonk = 2
}

unsafe fn effect_coin_tip(ctx: &WorldCtx, coins: i32) {
    if ctx.inventory.is_null() {
        return;
    }
    let s = settings::get();
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let inv_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Inventory");
    let amt = (coins as i64).clamp(1, 500) * (s.coin_tip_per_coin.max(1) as i64);
    invoke_number_method(ctx.inventory, inv_cls, "EarnCoins", amt);
}

unsafe fn effect_harvest_frenzy(ctx: &WorldCtx) {
    add_timed_bonus(ctx, 3, 1.5, 12.0); // HarvestRate
    add_timed_bonus(ctx, 2, 1.5, 12.0); // Damage
    extend_timer("harvest_frenzy", 12.0, 45.0);
    overlay::trigger_flash(0.2, 0.95, 0.4, 0.22, 0.35);
}

unsafe fn effect_turbo_speed(ctx: &WorldCtx) {
    add_timed_bonus(ctx, 1, 1.0, 12.0); // MoveSpeed
    extend_timer("turbo_speed", 12.0, 45.0);
    overlay::trigger_flash(0.2, 0.7, 1.0, 0.20, 0.35);
}

unsafe fn effect_double_money(ctx: &WorldCtx) {
    add_timed_bonus(ctx, 0, 1.0, 15.0); // Money
    extend_timer("double_money", 15.0, 60.0);
    overlay::trigger_flash(1.0, 0.85, 0.15, 0.22, 0.35);
}

unsafe fn effect_mega_harvest_blast(ctx: &WorldCtx) {
    if ctx.carrots.is_null() {
        return;
    }
    let mut pos = get_player_pos(ctx);
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let col_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "CarrotManagerCollection");
    let tool = get_active_tool(ctx);

    let m_dig = il2cpp::find_method(col_cls, "DigUpInRadius", 7);
    let mut radius: f32 = 16.0;
    let mut impulse: f32 = 7.0;
    let mut upward: f32 = 10.0;
    let mut torque: f32 = 4.0;
    let mut damage: f32 = 99999.0;
    il2cpp::invoke(
        m_dig,
        ctx.carrots,
        &mut [
            (&mut pos as *mut Vec3).cast(),
            (&mut radius as *mut f32).cast(),
            (&mut impulse as *mut f32).cast(),
            (&mut upward as *mut f32).cast(),
            (&mut torque as *mut f32).cast(),
            tool,
            (&mut damage as *mut f32).cast(),
        ],
        "DigUpInRadius(mega)",
    );

    let m_dmg = il2cpp::find_method(col_cls, "DamageAllInRadius", 5);
    let mut collect: u8 = 1;
    il2cpp::invoke(
        m_dmg,
        ctx.carrots,
        &mut [
            (&mut pos as *mut Vec3).cast(),
            (&mut radius as *mut f32).cast(),
            (&mut damage as *mut f32).cast(),
            tool,
            (&mut collect as *mut u8).cast(),
        ],
        "DamageAllInRadius(mega)",
    );
    play_explosion_vfx(ctx, pos, 12.0);
    play_screen_shake(ctx, 0);
    overlay::trigger_flash(1.0, 0.65, 0.15, 0.25, 0.35);
}

unsafe fn set_carrot_vision(ctx: &WorldCtx, enabled: bool, mut dur: f32) {
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    if il2cpp::is_unity_alive(ctx.player) {
        let p_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "PlayerCharacter");
        if enabled {
            let m_unl = il2cpp::find_method(p_cls, "UnlockCarrotVision", 0);
            il2cpp::invoke(m_unl, ctx.player, &mut [], "UnlockCarrotVision");
        }
        let m_fx = il2cpp::find_method(p_cls, "SetCarrotVisionEffects", 1);
        let mut b: u8 = if enabled { 1 } else { 0 };
        il2cpp::invoke(m_fx, ctx.player, &mut [(&mut b as *mut u8).cast()], "SetCarrotVisionEffects");
    }
    if !ctx.carrots.is_null() {
        let col_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "CarrotManagerCollection");
        let m1 = il2cpp::find_method(col_cls, "set_CarrotVisionDuration", 1);
        let m2 = il2cpp::find_method(col_cls, "set_ActiveCarrotVisionDuration", 1);
        il2cpp::invoke(m1, ctx.carrots, &mut [(&mut dur as *mut f32).cast()], "set_CarrotVisionDuration");
        il2cpp::invoke(m2, ctx.carrots, &mut [(&mut dur as *mut f32).cast()], "set_ActiveCarrotVisionDuration");
    }
}

unsafe fn effect_carrot_vision(ctx: &WorldCtx) {
    extend_timer("carrot_vision", 15.0, 45.0);
    let dur = st()
        .lock()
        .ok()
        .and_then(|g| g.timers.get("carrot_vision").copied())
        .unwrap_or(15.0);
    if let Ok(mut g) = st().lock() {
        g.carrot_vision_active = true;
    }
    set_carrot_vision(ctx, true, dur);
}

unsafe fn effect_instant_sell_bag(ctx: &WorldCtx) {
    if ctx.inventory.is_null() {
        return;
    }
    let carrots_stat = il2cpp::get_field_ptr(ctx.inventory, "Carrots");
    let mut count = get_stat_value(carrots_stat) as i32;
    if count <= 0 {
        return;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let inv_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Inventory");
    let m_cbf = il2cpp::find_method(inv_cls, "get_CarrotsByField", 0);
    let cbf = il2cpp::invoke(m_cbf, ctx.inventory, &mut [], "get_CarrotsByField")
        .unwrap_or(ptr::null_mut());
    let m_sell = il2cpp::find_method(inv_cls, "SellCarrots", 2);
    il2cpp::invoke(
        m_sell,
        ctx.inventory,
        &mut [(&mut count as *mut i32).cast(), cbf],
        "Inventory.SellCarrots",
    );
    overlay::trigger_flash(0.3, 1.0, 0.4, 0.22, 0.35);
}

unsafe fn run_vacuum_pulse(ctx: &WorldCtx) {
    if ctx.carrots.is_null() {
        return;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let ts_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "ToolSelector");
    let col_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "CarrotManagerCollection");

    let mut vacuum_tool: Il2CppObject = ptr::null_mut();
    if il2cpp::is_unity_alive(ctx.tools) {
        let m_get = il2cpp::find_method_sig(ts_cls, "GetTool", &["ToolType"]);
        let mut tt: i32 = 2; // ToolType.Vacuum = 2
        if let Some(t) = il2cpp::invoke(m_get, ctx.tools, &mut [(&mut tt as *mut i32).cast()], "GetTool(Vacuum)") {
            if il2cpp::is_unity_alive(t) {
                vacuum_tool = t;
            }
        }
    }
    if vacuum_tool.is_null() {
        vacuum_tool = get_active_tool(ctx);
    }

    let mut pos = get_player_pos(ctx);
    let mut radius: f32 = 18.0;
    let mut damage: f32 = 0.0; // 0 damage so planted carrots stay in the ground; only pull loose/uprooted carrots!
    let mut exp: f32 = 0.0;
    let mut collect_dyn: u8 = 1;

    let m_interact = il2cpp::find_method(col_cls, "Interact", 6);
    il2cpp::invoke(
        m_interact,
        ctx.carrots,
        &mut [
            (&mut pos as *mut Vec3).cast(),
            (&mut radius as *mut f32).cast(),
            (&mut damage as *mut f32).cast(),
            (&mut exp as *mut f32).cast(),
            vacuum_tool,
            (&mut collect_dyn as *mut u8).cast(),
        ],
        "CarrotManagerCollection.Interact(vacuum_loose)",
    );
}

unsafe fn effect_vacuum_carrots(ctx: &WorldCtx) {
    extend_timer("vacuum_carrots", 5.0, 25.0);
    run_vacuum_pulse(ctx);
    overlay::trigger_flash(0.2, 0.9, 0.85, 0.22, 0.30);
}

unsafe fn is_tool_unlocked(ctx: &WorldCtx, mut tool_type: i32) -> bool {
    if !il2cpp::is_unity_alive(ctx.tools) {
        return false;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let ts_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "ToolSelector");
    let m_check = il2cpp::find_method(ts_cls, "IsUnlocked", 1);
    if let Some(res) = il2cpp::invoke(m_check, ctx.tools, &mut [(&mut tool_type as *mut i32).cast()], "ToolSelector.IsUnlocked") {
        return il2cpp::unbox::<u8>(res).unwrap_or(0) != 0;
    }
    false
}

unsafe fn get_selected_tool_type(ctx: &WorldCtx) -> i32 {
    let tool = get_active_tool(ctx);
    if !il2cpp::is_unity_alive(tool) {
        return 0;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let tool_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Tool");
    let m_type = il2cpp::find_method(tool_cls, "get_Type", 0);
    if let Some(res) = il2cpp::invoke(m_type, tool, &mut [], "Tool.get_Type") {
        return il2cpp::unbox::<i32>(res).unwrap_or(0);
    }
    0
}

unsafe fn select_existing_tool(ctx: &WorldCtx, mut tool_type: i32) {
    if !il2cpp::is_unity_alive(ctx.tools) {
        return;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let ts_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "ToolSelector");
    let m_get = il2cpp::find_method_sig(ts_cls, "GetTool", &["ToolType"]);
    if let Some(tool) = il2cpp::invoke(m_get, ctx.tools, &mut [(&mut tool_type as *mut i32).cast()], "ToolSelector.GetTool") {
        if il2cpp::is_unity_alive(tool) {
            let tool_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Tool");
            let m_sel = il2cpp::find_method(tool_cls, "SetIsSelected", 2);
            let mut val: u8 = 1;
            let mut force: u8 = 1;
            il2cpp::invoke(
                m_sel,
                tool,
                &mut [(&mut val as *mut u8).cast(), (&mut force as *mut u8).cast()],
                "Tool.SetIsSelected",
            );
        }
    }
    let m_try = il2cpp::find_method(ts_cls, "TrySelectFromInput", 1);
    il2cpp::invoke(m_try, ctx.tools, &mut [(&mut tool_type as *mut i32).cast()], "TrySelectFromInput");
}

unsafe fn select_tool_by_type(ctx: &WorldCtx, mut tool_type: i32) {
    if !il2cpp::is_unity_alive(ctx.tools) {
        return;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let ts_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "ToolSelector");
    let m_unlock = il2cpp::find_method(ts_cls, "Unlock", 1);
    il2cpp::invoke(m_unlock, ctx.tools, &mut [(&mut tool_type as *mut i32).cast()], "ToolSelector.Unlock");
    select_existing_tool(ctx, tool_type);
}

unsafe fn relock_borrowed_tool(ctx: &WorldCtx, mut tool_type: i32, restore_tool_type: i32) {
    if !il2cpp::is_unity_alive(ctx.tools) {
        return;
    }
    let Some(a) = il2cpp::api() else { return; };
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let ts_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "ToolSelector");
    let tool_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Tool");

    let m_get = il2cpp::find_method_sig(ts_cls, "GetTool", &["ToolType"]);
    if let Some(tool) = il2cpp::invoke(m_get, ctx.tools, &mut [(&mut tool_type as *mut i32).cast()], "GetTool(relock)") {
        if il2cpp::is_unity_alive(tool) {
            let m_sel = il2cpp::find_method(tool_cls, "SetIsSelected", 2);
            let mut val: u8 = 0;
            let mut force: u8 = 1;
            il2cpp::invoke(
                m_sel,
                tool,
                &mut [(&mut val as *mut u8).cast(), (&mut force as *mut u8).cast()],
                "Tool.SetIsSelected(false)",
            );

            let fld = (a.class_get_field_from_name)(tool_cls, c"_isUnlocked".as_ptr());
            if !fld.is_null() {
                let mut unlocked: u8 = 0;
                (a.field_set_value)(tool, fld, (&mut unlocked as *mut u8).cast());
            }
        }
    }

    let mut target = if restore_tool_type == tool_type { 0 } else { restore_tool_type };
    let m_restore = il2cpp::find_method(ts_cls, "RestoreSelection", 1);
    il2cpp::invoke(m_restore, ctx.tools, &mut [(&mut target as *mut i32).cast()], "ToolSelector.RestoreSelection");
    select_existing_tool(ctx, target);

    // Refresh HUD hotbar slots so the borrowed weapon icon disappears immediately
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let res_cls = il2cpp::find_class(core, "UnityEngine", "Resources");
    let hud_tools_cls = il2cpp::find_class(ac, "QuadrillionCarrots.UI", "HUDTools");
    let m_all = il2cpp::find_method_sig(res_cls, "FindObjectsOfTypeAll", &["Type"]);
    let hud_ty = il2cpp::get_type_object(hud_tools_cls);
    let m_refresh = il2cpp::find_method(hud_tools_cls, "RefreshSlots", 0);
    if !m_all.is_null() && !hud_ty.is_null() && !m_refresh.is_null() {
        if let Some(arr) = il2cpp::invoke(m_all, ptr::null_mut(), &mut [hud_ty], "Resources.FindObjectsOfTypeAll(HUDTools)") {
            if !arr.is_null() {
                let len = (a.array_length)(arr) as usize;
                let max_len_at_24 = ptr::read_unaligned((arr as *const u8).add(24) as *const usize);
                if len > 0 && len == max_len_at_24 {
                    let ptrs = (arr as *const u8).add(32) as *const Il2CppObject;
                    for i in 0..len.min(16) {
                        let hud = ptr::read_unaligned(ptrs.add(i));
                        if il2cpp::is_unity_alive(hud) {
                            il2cpp::invoke(m_refresh, hud, &mut [], "HUDTools.RefreshSlots");
                        }
                    }
                }
            }
        }
    }
}

unsafe fn reset_airstrike_cooldown(ctx: &WorldCtx) {
    if !il2cpp::is_unity_alive(ctx.tools) {
        return;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let ts_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "ToolSelector");
    let m_get = il2cpp::find_method_sig(ts_cls, "GetTool", &["ToolType"]);
    let mut tt: i32 = 4; // AirStrike
    if let Some(tool) = il2cpp::invoke(m_get, ctx.tools, &mut [(&mut tt as *mut i32).cast()], "GetTool(AirStrike)") {
        if il2cpp::is_unity_alive(tool) {
            let as_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "AirStrike");
            let m_rst = il2cpp::find_method(as_cls, "ResetStrikeCooldown", 0);
            il2cpp::invoke(m_rst, tool, &mut [], "AirStrike.ResetStrikeCooldown");
        }
    }
}

unsafe fn effect_airstrike_help(ctx: &WorldCtx) {
    // Respect force_hands_only override!
    let locked_hands = st()
        .lock()
        .ok()
        .and_then(|g| g.timers.get("force_hands_only").copied())
        .unwrap_or(0.0)
        > 0.0;

    let already_active = st()
        .lock()
        .ok()
        .and_then(|g| g.timers.get("airstrike_help").copied())
        .unwrap_or(0.0)
        > 0.0;

    if !already_active {
        let was_unlocked = is_tool_unlocked(ctx, 4);
        let prev_tool = get_selected_tool_type(ctx);
        if let Ok(mut g) = st().lock() {
            g.airstrike_was_locked = !was_unlocked;
            g.airstrike_prev_tool = if prev_tool == 4 { 0 } else { prev_tool };
        }
    }

    extend_timer("airstrike_help", 5.0, 15.0);
    if !locked_hands {
        select_tool_by_type(ctx, 4); // ToolType.AirStrike = 4
        reset_airstrike_cooldown(ctx);
    }
}

unsafe fn effect_give_coins_big(ctx: &WorldCtx, coins: i32) {
    if ctx.inventory.is_null() {
        return;
    }
    let s = settings::get();
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let inv_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Inventory");
    let amt = (s.big_coins_base.max(0) as i64) + (coins as i64).clamp(1, 5000) * 150;
    invoke_number_method(ctx.inventory, inv_cls, "EarnCoins", amt);
    let m_ult = il2cpp::find_method(inv_cls, "RewardUltimatePoint", 0);
    il2cpp::invoke(m_ult, ctx.inventory, &mut [], "RewardUltimatePoint");
    overlay::trigger_flash(1.0, 0.85, 0.15, 0.25, 0.35);
}

// ---- Viewer Robots (Plucker / Planter + Circular TikTok Profile Badge) ----

const MAX_VIEWER_ROBOTS: usize = 6;

unsafe fn sample_terrain_height(mut pos: Vec3) -> Vec3 {
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let world_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldService");
    let m_height = il2cpp::find_method(world_cls, "TryGetTerrainHeight", 2);
    let mut sampled_h: f32 = pos.y;
    if let Some(ok) = il2cpp::invoke(
        m_height,
        ptr::null_mut(),
        &mut [(&mut pos as *mut Vec3).cast(), (&mut sampled_h as *mut f32).cast()],
        "TryGetTerrainHeight",
    ) {
        if il2cpp::unbox::<u8>(ok).unwrap_or(0) != 0 {
            pos.y = sampled_h + 0.15;
        }
    }
    pos
}

unsafe fn gchandle_target(gc: usize) -> Option<Il2CppObject> {
    if gc == 0 {
        return None;
    }
    let a = il2cpp::api()?;
    let obj = (a.gchandle_get_target)(gc);
    if il2cpp::is_unity_alive(obj) {
        Some(obj)
    } else {
        None
    }
}

unsafe fn free_gchandle_safe(gc: usize) {
    if gc != 0 {
        if let Some(a) = il2cpp::api() {
            (a.gchandle_free)(gc);
        }
    }
}

unsafe fn free_viewer_robot_handles(entry: ViewerRobotEntry) {
    free_gchandle_safe(entry.avatar_sprite_gc);
    free_gchandle_safe(entry.pill_sprite_gc);
    free_gchandle_safe(entry.label_txt_gc);
    free_gchandle_safe(entry.avatar_img_gc);
    free_gchandle_safe(entry.badge_root_gc);
    free_gchandle_safe(entry.robot_gc);
}

unsafe fn destroy_and_unregister_robot(world: Il2CppObject, robot_gc: usize, badge_root_gc: usize) {
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let obj_cls = il2cpp::find_class(core, "UnityEngine", "Object");
    let comp_cls = il2cpp::find_class(core, "UnityEngine", "Component");
    let m_dest = il2cpp::find_method(obj_cls, "Destroy", 1);
    let m_get_go = il2cpp::find_method(comp_cls, "get_gameObject", 0);

    if let Some(badge_go) = gchandle_target(badge_root_gc) {
        il2cpp::invoke(m_dest, ptr::null_mut(), &mut [badge_go], "Object.Destroy(badge)");
    }

    if let Some(robot) = gchandle_target(robot_gc) {
        if il2cpp::is_unity_alive(world) {
            let ac = il2cpp::find_image("Assembly-CSharp.dll");
            let world_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldService");
            let m_unreg = il2cpp::find_method(world_cls, "UnregisterRobot", 1);
            il2cpp::invoke(m_unreg, world, &mut [robot], "WorldService.UnregisterRobot");
        }
        let target = il2cpp::invoke(m_get_go, robot, &mut [], "Robot.get_gameObject")
            .filter(|o| il2cpp::is_unity_alive(*o))
            .unwrap_or(robot);
        il2cpp::invoke(m_dest, ptr::null_mut(), &mut [target], "Object.Destroy(robot)");
    }
}

fn robot_accent_color(role: RobotRole) -> Color {
    match role {
        RobotRole::Plucker => Color { r: 0.22, g: 0.85, b: 0.38, a: 1.0 },
        RobotRole::Planter => Color { r: 1.00, g: 0.62, b: 0.16, a: 1.0 },
    }
}

fn format_robot_badge_text(user: &str, role: RobotRole, done: i32, quota: i32) -> String {
    let clean = user.trim().trim_start_matches('@');
    let short: String = if clean.is_empty() {
        match role {
            RobotRole::Plucker => "Pencabut".to_string(),
            RobotRole::Planter => "Penanam".to_string(),
        }
    } else {
        clean.chars().take(12).collect()
    };
    let tag = match role {
        RobotRole::Plucker => "Cabut",
        RobotRole::Planter => "Tanam",
    };
    format!("@{short} • {tag} {done}/{quota}")
}

#[repr(C)]
#[derive(Copy, Clone, Default)]
struct NavMeshHit {
    position: Vec3,
    normal: Vec3,
    distance: f32,
    mask: i32,
    hit: i32,
}

unsafe fn sample_navmesh_pos(mut pos: Vec3, mut max_dist: f32) -> Option<Vec3> {
    let nav_img = il2cpp::find_image("UnityEngine.AIModule.dll");
    let nm_cls = il2cpp::find_class(nav_img, "UnityEngine.AI", "NavMesh");
    if nm_cls.is_null() {
        return None;
    }
    let m_sample = il2cpp::find_method(nm_cls, "SamplePosition", 4);
    if m_sample.is_null() {
        return None;
    }
    let mut hit = NavMeshHit::default();
    let mut area_mask: i32 = -1; // NavMesh.AllAreas
    let ok = il2cpp::invoke(
        m_sample,
        ptr::null_mut(),
        &mut [
            (&mut pos as *mut Vec3).cast(),
            (&mut hit as *mut NavMeshHit).cast(),
            (&mut max_dist as *mut f32).cast(),
            (&mut area_mask as *mut i32).cast(),
        ],
        "NavMesh.SamplePosition",
    )
    .and_then(|o| il2cpp::unbox::<u8>(o))
    .unwrap_or(0)
        != 0;
    if ok && hit.hit != 0 {
        Some(hit.position)
    } else {
        None
    }
}

unsafe fn collect_alive_items(col: Il2CppObject) -> Vec<Il2CppObject> {
    let mut out = Vec::new();
    if col.is_null() {
        return out;
    }
    let Some(a) = il2cpp::api() else {
        return out;
    };
    if let Some(get_cls) = a.object_get_class {
        let cls = get_cls(col);
        let m_cnt = il2cpp::find_method(cls, "get_Count", 0);
        let m_itm = il2cpp::find_method(cls, "get_Item", 1);
        if !m_cnt.is_null() && !m_itm.is_null() {
            let cnt = il2cpp::invoke(m_cnt, col, &mut [], "List.get_Count")
                .and_then(|o| il2cpp::unbox::<i32>(o))
                .unwrap_or(0);
            for mut idx in 0..cnt.min(4096) {
                if let Some(itm) = il2cpp::invoke(m_itm, col, &mut [(&mut idx as *mut i32).cast()], "List.get_Item") {
                    if il2cpp::is_unity_alive(itm) {
                        out.push(itm);
                    }
                }
            }
            return out;
        }
    }
    let reported_len = (a.array_length)(col) as usize;
    let max_len_at_24 = ptr::read_unaligned((col as *const u8).add(24) as *const usize);
    if reported_len > 0 && reported_len == max_len_at_24 && reported_len < 4096 {
        let ptrs = (col as *const u8).add(32) as *const Il2CppObject;
        for i in 0..reported_len {
            let itm = ptr::read_unaligned(ptrs.add(i));
            if il2cpp::is_unity_alive(itm) {
                out.push(itm);
            }
        }
    }
    out
}

unsafe fn extract_first_alive_item(col: Il2CppObject) -> Il2CppObject {
    collect_alive_items(col).into_iter().next().unwrap_or(ptr::null_mut())
}

unsafe fn get_active_field_area(ctx: &WorldCtx) -> Il2CppObject {
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let field_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Field");
    if il2cpp::is_unity_alive(ctx.active_field) && !field_cls.is_null() {
        for getter in ["get_SpawnAreas", "get_DetectionAreas"] {
            let m = il2cpp::find_method(field_cls, getter, 0);
            if let Some(col) = il2cpp::invoke(m, ctx.active_field, &mut [], getter) {
                let area = extract_first_alive_item(col);
                if il2cpp::is_unity_alive(area) {
                    return area;
                }
            }
        }
    }
    let world_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldService");
    let zone_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Zone");
    let m_az = il2cpp::find_method(world_cls, "get_ActiveZone", 0);
    if let Some(zone) = il2cpp::invoke(m_az, ctx.world, &mut [], "WorldService.get_ActiveZone") {
        if il2cpp::is_unity_alive(zone) && !zone_cls.is_null() {
            let m_areas = il2cpp::find_method(zone_cls, "get_Areas", 0);
            if let Some(col) = il2cpp::invoke(m_areas, zone, &mut [], "Zone.get_Areas") {
                let area = extract_first_alive_item(col);
                if il2cpp::is_unity_alive(area) {
                    return area;
                }
            }
        }
    }
    ptr::null_mut()
}

unsafe fn pick_field_walkable_pos(ctx: &WorldCtx, near_player: bool) -> (Vec3, Il2CppObject) {
    let p = get_player_pos(ctx);
    let area = get_active_field_area(ctx);

    if near_player {
        let ang = fastrand::f32() * std::f32::consts::TAU;
        let dist = 1.8 + fastrand::f32() * 2.7;
        let raw = Vec3 {
            x: p.x + ang.cos() * dist,
            y: p.y + 0.5,
            z: p.z + ang.sin() * dist,
        };
        let pos = sample_navmesh_pos(raw, 4.5).unwrap_or_else(|| sample_terrain_height(raw));
        return (pos, area);
    }

    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let pa_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "PolygonArea");
    let field_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Field");

    if il2cpp::is_unity_alive(area) && !pa_cls.is_null() {
        let m_rand = il2cpp::find_method(pa_cls, "TryGetRandomPoint", 1);
        let m_contains = il2cpp::find_method(pa_cls, "ContainsXZ", 1);
        if !m_rand.is_null() {
            let mut best_nav: Option<Vec3> = None;
            for _ in 0..8 {
                let mut pt = Vec3::default();
                let ok = il2cpp::invoke(m_rand, area, &mut [(&mut pt as *mut Vec3).cast()], "PolygonArea.TryGetRandomPoint")
                    .and_then(|o| il2cpp::unbox::<u8>(o))
                    .unwrap_or(0)
                    != 0;
                if !ok {
                    continue;
                }
                let dx = pt.x - p.x;
                let dz = pt.z - p.z;
                let d_sq = dx * dx + dz * dz;
                if let Some(mut nav_p) = sample_navmesh_pos(pt, 5.0) {
                    let inside = if !m_contains.is_null() {
                        il2cpp::invoke(m_contains, area, &mut [(&mut nav_p as *mut Vec3).cast()], "PolygonArea.ContainsXZ")
                            .and_then(|o| il2cpp::unbox::<u8>(o))
                            .unwrap_or(1)
                            != 0
                    } else {
                        true
                    };
                    if inside && d_sq >= 9.0 && d_sq <= 196.0 {
                        return (nav_p, area);
                    }
                    if best_nav.is_none() || (inside && d_sq >= 9.0) {
                        best_nav = Some(nav_p);
                    }
                }
            }
            if let Some(nav_p) = best_nav {
                return (nav_p, area);
            }
        }
    }

    if il2cpp::is_unity_alive(ctx.active_field) && !field_cls.is_null() {
        let m_ctr = il2cpp::find_method(field_cls, "GetWorldCenter", 0);
        if let Some(c) = il2cpp::invoke(m_ctr, ctx.active_field, &mut [], "Field.GetWorldCenter").and_then(|o| il2cpp::unbox::<Vec3>(o)) {
            let ang = fastrand::f32() * std::f32::consts::TAU;
            let raw = Vec3 { x: c.x + ang.cos() * 4.0, y: c.y + 0.5, z: c.z + ang.sin() * 4.0 };
            let pos = sample_navmesh_pos(raw, 8.0).unwrap_or_else(|| sample_terrain_height(raw));
            return (pos, area);
        }
    }

    let pf = get_player_forward(ctx);
    let raw = Vec3 { x: p.x + pf.x * 5.0, y: p.y + 0.5, z: p.z + pf.z * 5.0 };
    let pos = sample_navmesh_pos(raw, 6.0).unwrap_or_else(|| sample_terrain_height(raw));
    (pos, area)
}

unsafe fn find_carrot_manager_and_field(ctx: &WorldCtx, mut pos: Vec3) -> Option<(Il2CppObject, i32)> {
    if ctx.carrots.is_null() {
        return None;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let col_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "CarrotManagerCollection");
    let burst_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "CarrotManagerBurst");
    if col_cls.is_null() || burst_cls.is_null() {
        return None;
    }
    let m_find_id = il2cpp::find_method(burst_cls, "FindFieldId", 1);
    if m_find_id.is_null() {
        return None;
    }

    let m_find_mgr = il2cpp::find_method(col_cls, "FindManager", 1);
    if !m_find_mgr.is_null() {
        if let Some(mgr) = il2cpp::invoke(m_find_mgr, ctx.carrots, &mut [(&mut pos as *mut Vec3).cast()], "CarrotManagerCollection.FindManager") {
            if il2cpp::is_unity_alive(mgr) {
                let fid = il2cpp::invoke(m_find_id, mgr, &mut [(&mut pos as *mut Vec3).cast()], "CarrotManagerBurst.FindFieldId")
                    .and_then(|o| il2cpp::unbox::<i32>(o))
                    .unwrap_or(-1);
                if fid >= 0 {
                    return Some((mgr, fid));
                }
            }
        }
    }

    let m_items = il2cpp::find_method(col_cls, "get_Items", 0);
    if let Some(items_col) = il2cpp::invoke(m_items, ctx.carrots, &mut [], "CarrotManagerCollection.get_Items(plant)") {
        for mgr in collect_alive_items(items_col) {
            let fid = il2cpp::invoke(m_find_id, mgr, &mut [(&mut pos as *mut Vec3).cast()], "CarrotManagerBurst.FindFieldId(scan)")
                .and_then(|o| il2cpp::unbox::<i32>(o))
                .unwrap_or(-1);
            if fid >= 0 {
                return Some((mgr, fid));
            }
        }
    }
    None
}

unsafe fn manager_has_loaded_chunk(mgr: Il2CppObject, mut pos: Vec3) -> Option<(Il2CppObject, Vec2Int)> {
    if !il2cpp::is_unity_alive(mgr) {
        return None;
    }
    let Some(a) = il2cpp::api() else { return None; };
    let get_cls = a.object_get_class?;
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let burst_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "CarrotManagerBurst");
    let m_w2c = il2cpp::find_method(burst_cls, "WorldToChunk", 1);
    if m_w2c.is_null() {
        return None;
    }
    let mut coord = il2cpp::invoke(m_w2c, mgr, &mut [(&mut pos as *mut Vec3).cast()], "CarrotManagerBurst.WorldToChunk")
        .and_then(|o| il2cpp::unbox::<Vec2Int>(o))?;

    let chunks_dict = il2cpp::get_field_ptr(mgr, "_chunks");
    if chunks_dict.is_null() {
        return None;
    }
    let dict_cls = get_cls(chunks_dict);
    if dict_cls.is_null() {
        return None;
    }
    let m_has = il2cpp::find_method(dict_cls, "ContainsKey", 1);
    let m_get = il2cpp::find_method(dict_cls, "get_Item", 1);
    if m_has.is_null() || m_get.is_null() {
        return None;
    }
    let has = il2cpp::invoke(m_has, chunks_dict, &mut [(&mut coord as *mut Vec2Int).cast()], "Chunks.ContainsKey")
        .and_then(|o| il2cpp::unbox::<u8>(o))
        .unwrap_or(0)
        != 0;
    if !has {
        return None;
    }
    let chunk = il2cpp::invoke(m_get, chunks_dict, &mut [(&mut coord as *mut Vec2Int).cast()], "Chunks.get_Item")?;
    if chunk.is_null() {
        return None;
    }
    Some((chunk, coord))
}

unsafe fn has_carrot_in_radius(ctx: &WorldCtx, mut pos: Vec3, mut radius: f32, active_tool: Il2CppObject) -> bool {
    if ctx.carrots.is_null() {
        return false;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let col_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "CarrotManagerCollection");
    let m_has = il2cpp::find_method(col_cls, "HasCarrotInRadius", 3);
    if m_has.is_null() {
        return false;
    }
    il2cpp::invoke(
        m_has,
        ctx.carrots,
        &mut [
            (&mut pos as *mut Vec3).cast(),
            (&mut radius as *mut f32).cast(),
            active_tool,
        ],
        "CarrotManagerCollection.HasCarrotInRadius",
    )
    .and_then(|o| il2cpp::unbox::<u8>(o))
    .unwrap_or(0)
        != 0
}

unsafe fn pick_field_spot(
    ctx: &WorldCtx,
    anchor: Vec3,
    active_tool: Il2CppObject,
    avoid_pos: Option<Vec3>,
    want_carrot: bool,
) -> Option<Vec3> {
    let active_alive = il2cpp::is_unity_alive(ctx.active_field);
    let active_fid = if active_alive { get_field_id(ctx.active_field) } else { -1 };
    let area = get_active_field_area(ctx);
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let pa_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "PolygonArea");
    let m_rand = if !pa_cls.is_null() { il2cpp::find_method(pa_cls, "TryGetRandomPoint", 1) } else { ptr::null_mut() };
    let m_contains = if !pa_cls.is_null() { il2cpp::find_method(pa_cls, "ContainsXZ", 1) } else { ptr::null_mut() };

    let accept_candidate = |cand: Vec3, spacing: f32| -> bool {
        if let Some(av) = avoid_pos {
            let adx = cand.x - av.x;
            let adz = cand.z - av.z;
            if adx * adx + adz * adz < 0.65 * 0.65 {
                return false;
            }
        }
        let Some((mgr, fid)) = find_carrot_manager_and_field(ctx, cand) else {
            return false;
        };
        if fid < 0 || (active_alive && active_fid >= 0 && fid != active_fid) {
            return false;
        }
        if manager_has_loaded_chunk(mgr, cand).is_none() {
            return false;
        }
        has_carrot_in_radius(ctx, cand, spacing, active_tool) == want_carrot
    };

    let radii: &[f32] = if want_carrot { &[0.75f32] } else { &[0.55f32, 0.30f32] };
    for &spacing in radii {
        let mut best: Option<(Vec3, f32)> = None;

        // Pass 1: ring sampling around anchor (1.2m .. 9.5m)
        for _ in 0..24 {
            let ang = fastrand::f32() * std::f32::consts::TAU;
            let dist = 1.2 + fastrand::f32() * 8.3;
            let raw = Vec3 {
                x: anchor.x + ang.cos() * dist,
                y: anchor.y + 0.5,
                z: anchor.z + ang.sin() * dist,
            };
            let cand = sample_navmesh_pos(raw, 3.5).unwrap_or_else(|| sample_terrain_height(raw));
            if accept_candidate(cand, spacing) {
                let dx = cand.x - anchor.x;
                let dz = cand.z - anchor.z;
                let d_sq = dx * dx + dz * dz;
                if best.map_or(true, |(_, b_sq)| d_sq < b_sq) {
                    best = Some((cand, d_sq));
                }
            }
        }
        if let Some((pos, _)) = best {
            return Some(pos);
        }

        // Pass 2: sample random points inside active field's PolygonArea
        if il2cpp::is_unity_alive(area) && !m_rand.is_null() {
            for _ in 0..20 {
                let mut pt = Vec3::default();
                let ok = il2cpp::invoke(m_rand, area, &mut [(&mut pt as *mut Vec3).cast()], "PolygonArea.TryGetRandomPoint(spot)")
                    .and_then(|o| il2cpp::unbox::<u8>(o))
                    .unwrap_or(0)
                    != 0;
                if !ok {
                    continue;
                }
                let Some(mut cand) = sample_navmesh_pos(pt, 4.0) else {
                    continue;
                };
                if !m_contains.is_null() {
                    let inside = il2cpp::invoke(m_contains, area, &mut [(&mut cand as *mut Vec3).cast()], "PolygonArea.ContainsXZ(spot)")
                        .and_then(|o| il2cpp::unbox::<u8>(o))
                        .unwrap_or(1)
                        != 0;
                    if !inside {
                        continue;
                    }
                }
                if accept_candidate(cand, spacing) {
                    let dx = cand.x - anchor.x;
                    let dz = cand.z - anchor.z;
                    let d_sq = dx * dx + dz * dz;
                    if best.map_or(true, |(_, b_sq)| d_sq < b_sq) {
                        best = Some((cand, d_sq));
                    }
                }
            }
            if let Some((pos, _)) = best {
                return Some(pos);
            }
        }
    }

    None
}

unsafe fn pick_bald_field_spot(
    ctx: &WorldCtx,
    anchor: Vec3,
    active_tool: Il2CppObject,
    avoid_pos: Option<Vec3>,
) -> Option<Vec3> {
    pick_field_spot(ctx, anchor, active_tool, avoid_pos, false)
}

unsafe fn pick_carrot_field_spot(
    ctx: &WorldCtx,
    anchor: Vec3,
    active_tool: Il2CppObject,
    avoid_pos: Option<Vec3>,
) -> Option<Vec3> {
    pick_field_spot(ctx, anchor, active_tool, avoid_pos, true)
}

unsafe fn find_field_by_id(ctx: &WorldCtx, fid: i32) -> Il2CppObject {
    if il2cpp::is_unity_alive(ctx.active_field) && get_field_id(ctx.active_field) == fid {
        return ctx.active_field;
    }
    if !il2cpp::is_unity_alive(ctx.world) {
        return ptr::null_mut();
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let world_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldService");
    let m_fields = il2cpp::find_method(world_cls, "get_Fields", 0);
    if let Some(fields_col) = il2cpp::invoke(m_fields, ctx.world, &mut [], "WorldService.get_Fields(plant)") {
        for f in collect_alive_items(fields_col) {
            if get_field_id(f) == fid {
                return f;
            }
        }
    }
    ptr::null_mut()
}

unsafe fn plant_single_carrot_at(ctx: &WorldCtx, mut spot: Vec3) -> bool {
    static NEXT_PLANTED_ID: AtomicI32 = AtomicI32::new(0x4000_0000);

    let Some((mgr, mut fid)) = find_carrot_manager_and_field(ctx, spot) else {
        logger::warn("[PlanterRobot] Could not resolve CarrotManagerBurst/FieldId for spot");
        return false;
    };
    let Some((chunk, _coord)) = manager_has_loaded_chunk(mgr, spot) else {
        logger::warn("[PlanterRobot] Chunk not loaded for planting spot");
        return false;
    };

    let cfg = {
        let active_cfg = il2cpp::get_field_ptr(mgr, "_activeConfig");
        if !active_cfg.is_null() {
            active_cfg
        } else {
            il2cpp::get_field_ptr(mgr, "_config")
        }
    };
    let mut max_health = if !cfg.is_null() {
        il2cpp::get_field_val::<f32>(cfg, "Health").unwrap_or(1.0)
    } else {
        1.0
    };
    if !max_health.is_finite() || max_health <= 0.0 {
        max_health = 1.0;
    } else {
        max_health = max_health.clamp(0.1, 1000.0);
    }

    let placement = if !cfg.is_null() {
        il2cpp::get_field_ptr(cfg, "Placement")
    } else {
        ptr::null_mut()
    };
    let mut y_offset = if !placement.is_null() {
        il2cpp::get_field_val::<f32>(placement, "YOffset").unwrap_or(0.0)
    } else {
        0.0
    };
    if !y_offset.is_finite() {
        y_offset = 0.0;
    } else {
        y_offset = y_offset.clamp(-1.0, 1.0);
    }
    let scale_range = if !placement.is_null() {
        il2cpp::get_field_val::<Vec2>(placement, "Scale").unwrap_or(Vec2 { x: 0.9, y: 1.15 })
    } else {
        Vec2 { x: 0.9, y: 1.15 }
    };
    let mut scale = if scale_range.x.is_finite()
        && scale_range.y.is_finite()
        && scale_range.x > 0.1
        && scale_range.y >= scale_range.x
        && scale_range.y < 5.0
    {
        scale_range.x + fastrand::f32() * (scale_range.y - scale_range.x)
    } else {
        0.95 + fastrand::f32() * 0.25
    };

    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let burst_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "CarrotManagerBurst");
    let m_find_ter = il2cpp::find_method(burst_cls, "FindTerrain", 1);
    let m_samp_h = il2cpp::find_method(burst_cls, "SampleTerrainHeight", 2);
    let mut ground_y = sample_terrain_height(spot).y - 0.15;
    if !m_find_ter.is_null() && !m_samp_h.is_null() {
        if let Some(terrain) = il2cpp::invoke(m_find_ter, mgr, &mut [(&mut spot as *mut Vec3).cast()], "CarrotManagerBurst.FindTerrain") {
            if il2cpp::is_unity_alive(terrain) {
                if let Some(h_val) = il2cpp::invoke(
                    m_samp_h,
                    mgr,
                    &mut [terrain, (&mut spot as *mut Vec3).cast()],
                    "CarrotManagerBurst.SampleTerrainHeight",
                )
                .and_then(|o| il2cpp::unbox::<f32>(o))
                {
                    if h_val.is_finite() {
                        ground_y = h_val;
                    }
                }
            }
        }
    }

    let mut plant_pos = Vec3 {
        x: spot.x,
        y: ground_y + y_offset,
        z: spot.z,
    };

    let hx = ((fastrand::f32() - 0.5) * 0.17) * 0.5;
    let hy = (fastrand::f32() * std::f32::consts::TAU) * 0.5;
    let hz = ((fastrand::f32() - 0.5) * 0.17) * 0.5;
    let (sx, cx) = hx.sin_cos();
    let (sy, cy) = hy.sin_cos();
    let (sz, cz) = hz.sin_cos();
    let mut rot = Quat {
        x: cy * sx * cz + sy * cx * sz,
        y: sy * cx * cz - cy * sx * sz,
        z: cy * cx * sz - sy * sx * cz,
        w: cy * cx * cz + sy * sx * sz,
    };
    let q_len = (rot.x * rot.x + rot.y * rot.y + rot.z * rot.z + rot.w * rot.w).sqrt();
    if q_len > 1e-5 {
        rot.x /= q_len;
        rot.y /= q_len;
        rot.z /= q_len;
        rot.w /= q_len;
    } else {
        rot = Quat { x: 0.0, y: 0.0, z: 0.0, w: 1.0 };
    }

    let mut persistent_id = NEXT_PLANTED_ID.fetch_add(1, Ordering::Relaxed);
    let Some(a) = il2cpp::api() else { return false; };
    let Some(get_cls) = a.object_get_class else { return false; };
    let chunk_cls = get_cls(chunk);
    if chunk_cls.is_null() {
        return false;
    }
    let m_add = il2cpp::find_method(chunk_cls, "AddCarrot", 6);
    if m_add.is_null() {
        logger::warn("[PlanterRobot] Chunk.AddCarrot(6) not found");
        return false;
    }

    if il2cpp::invoke(
        m_add,
        chunk,
        &mut [
            (&mut plant_pos as *mut Vec3).cast(),
            (&mut rot as *mut Quat).cast(),
            (&mut scale as *mut f32).cast(),
            (&mut fid as *mut i32).cast(),
            (&mut persistent_id as *mut i32).cast(),
            (&mut max_health as *mut f32).cast(),
        ],
        "Chunk.AddCarrot",
    )
    .is_none()
    {
        return false;
    }

    il2cpp::set_field_val::<u8>(chunk, "RenderCacheDirty", 1);
    il2cpp::set_field_val::<u8>(chunk, "SaveDirty", 1);
    il2cpp::set_field_val::<u8>(mgr, "_renderChunksDirty", 1);

    let m_rebuild = il2cpp::find_method(burst_cls, "RebuildRenderCache", 1);
    il2cpp::invoke(m_rebuild, mgr, &mut [chunk], "CarrotManagerBurst.RebuildRenderCache");
    let m_bounds = il2cpp::find_method(burst_cls, "RefreshRenderChunkBounds", 0);
    il2cpp::invoke(m_bounds, mgr, &mut [], "CarrotManagerBurst.RefreshRenderChunkBounds");

    let field = find_field_by_id(ctx, fid);
    if il2cpp::is_unity_alive(field) {
        let field_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Field");
        let collected = il2cpp::invoke(il2cpp::find_method(field_cls, "get_Collected", 0), field, &mut [], "Field.get_Collected")
            .and_then(|o| il2cpp::unbox::<i32>(o))
            .unwrap_or(0);
        let pulled = il2cpp::invoke(il2cpp::find_method(field_cls, "get_Pulled", 0), field, &mut [], "Field.get_Pulled")
            .and_then(|o| il2cpp::unbox::<i32>(o))
            .unwrap_or(0);
        let total = il2cpp::invoke(il2cpp::find_method(field_cls, "get_Total", 0), field, &mut [], "Field.get_Total")
            .and_then(|o| il2cpp::unbox::<i32>(o))
            .unwrap_or(0);

        if collected > 0 {
            let mut next_col = collected - 1;
            il2cpp::invoke(
                il2cpp::find_method(field_cls, "set_Collected", 1),
                field,
                &mut [(&mut next_col as *mut i32).cast()],
                "Field.set_Collected(plant)",
            );
            il2cpp::set_field_val::<u8>(field, "_isCompleted", 0);
            if pulled > 0 {
                il2cpp::invoke(il2cpp::find_method(field_cls, "RemovePulled", 0), field, &mut [], "Field.RemovePulled");
            }
        } else if pulled > 0 {
            il2cpp::invoke(il2cpp::find_method(field_cls, "RemovePulled", 0), field, &mut [], "Field.RemovePulled");
        } else {
            let mut next_tot = total + 1;
            let m_set_tot = il2cpp::find_method(field_cls, "SetTotal", 1);
            if !m_set_tot.is_null() {
                il2cpp::invoke(m_set_tot, field, &mut [(&mut next_tot as *mut i32).cast()], "Field.SetTotal(plant)");
            } else {
                il2cpp::invoke(
                    il2cpp::find_method(field_cls, "set_Total", 1),
                    field,
                    &mut [(&mut next_tot as *mut i32).cast()],
                    "Field.set_Total(plant)",
                );
            }
        }
    }

    logger::info(&format!(
        "[PlanterRobot] Planted carrot at ({:.2}, {:.2}, {:.2}) field={} id={}",
        plant_pos.x, plant_pos.y, plant_pos.z, fid, persistent_id
    ));
    true
}

unsafe fn get_main_camera_and_rot() -> (Il2CppObject, Option<Quat>, Option<(Vec3, Vec3)>) {
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let cam_cls = il2cpp::find_class(core, "UnityEngine", "Camera");
    let comp_cls = il2cpp::find_class(core, "UnityEngine", "Component");
    let tr_cls = il2cpp::find_class(core, "UnityEngine", "Transform");
    let Some(cam) = il2cpp::invoke(il2cpp::find_method(cam_cls, "get_main", 0), ptr::null_mut(), &mut [], "Camera.get_main") else {
        return (ptr::null_mut(), None, None);
    };
    if !il2cpp::is_unity_alive(cam) {
        return (ptr::null_mut(), None, None);
    }
    let Some(tr) = il2cpp::invoke(il2cpp::find_method(comp_cls, "get_transform", 0), cam, &mut [], "cam.get_transform") else {
        return (cam, None, None);
    };
    if !il2cpp::is_unity_alive(tr) {
        return (cam, None, None);
    }
    let rot = il2cpp::invoke(il2cpp::find_method(tr_cls, "get_rotation", 0), tr, &mut [], "cam.get_rotation")
        .and_then(|o| il2cpp::unbox::<Quat>(o));
    let pos = il2cpp::invoke(il2cpp::find_method(tr_cls, "get_position", 0), tr, &mut [], "cam.get_position")
        .and_then(|o| il2cpp::unbox::<Vec3>(o));
    let fwd = il2cpp::invoke(il2cpp::find_method(tr_cls, "get_forward", 0), tr, &mut [], "cam.get_forward")
        .and_then(|o| il2cpp::unbox::<Vec3>(o));
    let pos_fwd = match (pos, fwd) {
        (Some(p), Some(f)) => Some((p, f)),
        _ => None,
    };
    (cam, rot, pos_fwd)
}

unsafe fn attach_robot_avatar_badge(
    robot: Il2CppObject,
    user: &str,
    role: RobotRole,
    initial_bytes: Option<&[u8]>,
    quota: i32,
) -> Option<(usize, usize, usize, usize, usize, String, bool)> {
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let ui_mod = il2cpp::find_image("UnityEngine.UIModule.dll");
    let ui_img = il2cpp::find_image("UnityEngine.UI.dll");

    let go_cls = il2cpp::find_class(core, "UnityEngine", "GameObject");
    let rect_cls = il2cpp::find_class(core, "UnityEngine", "RectTransform");
    let tr_cls = il2cpp::find_class(core, "UnityEngine", "Transform");
    let comp_cls = il2cpp::find_class(core, "UnityEngine", "Component");
    let canvas_cls = il2cpp::find_class(ui_mod, "UnityEngine", "Canvas");
    let image_cls = il2cpp::find_class(ui_img, "UnityEngine.UI", "Image");

    if go_cls.is_null() || rect_cls.is_null() || canvas_cls.is_null() || image_cls.is_null() {
        return None;
    }
    let Some(robot_tr) = il2cpp::invoke(il2cpp::find_method(comp_cls, "get_transform", 0), robot, &mut [], "robot.get_transform") else {
        return None;
    };
    if !il2cpp::is_unity_alive(robot_tr) {
        return None;
    }

    let badge_go = overlay::create_game_object(go_cls, "AgivaRobotBadge");
    if badge_go.is_null() {
        return None;
    }
    let canvas = overlay::add_component(badge_go, canvas_cls);
    let badge_tr = overlay::get_transform(badge_go);
    if canvas.is_null() || badge_tr.is_null() {
        return None;
    }

    let m_set_parent = il2cpp::find_method_sig(tr_cls, "SetParent", &["Transform", "Boolean"]);
    let mut world_stay: u8 = 0;
    il2cpp::invoke(
        m_set_parent,
        badge_tr,
        &mut [robot_tr, (&mut world_stay as *mut u8).cast()],
        "badge.SetParent",
    );

    let mut local_pos = Vec3 { x: 0.0, y: 2.35, z: 0.0 };
    let mut local_scale = Vec3 { x: 0.011, y: 0.011, z: 0.011 };
    let mut size_delta = Vec2 { x: 240.0, y: 160.0 };
    il2cpp::invoke(il2cpp::find_method(tr_cls, "set_localPosition", 1), badge_tr, &mut [(&mut local_pos as *mut Vec3).cast()], "badge.set_localPosition");
    il2cpp::invoke(il2cpp::find_method(tr_cls, "set_localScale", 1), badge_tr, &mut [(&mut local_scale as *mut Vec3).cast()], "badge.set_localScale");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_sizeDelta", 1), badge_tr, &mut [(&mut size_delta as *mut Vec2).cast()], "badge.set_sizeDelta");

    let mut rm: i32 = 2; // RenderMode.WorldSpace
    il2cpp::invoke(il2cpp::find_method(canvas_cls, "set_renderMode", 1), canvas, &mut [(&mut rm as *mut i32).cast()], "Canvas.set_renderMode");
    let (cam, cam_rot, _) = get_main_camera_and_rot();
    if il2cpp::is_unity_alive(cam) {
        il2cpp::invoke(il2cpp::find_method(canvas_cls, "set_worldCamera", 1), canvas, &mut [cam], "Canvas.set_worldCamera");
    }
    if let Some(mut r) = cam_rot {
        il2cpp::invoke(il2cpp::find_method(tr_cls, "set_rotation", 1), badge_tr, &mut [(&mut r as *mut Quat).cast()], "badge.set_rotation");
    }

    // Circular Avatar image
    let avatar_go = overlay::create_child_rect(go_cls, badge_go, "AvatarCircle", rect_cls);
    overlay::set_center_rect(avatar_go, rect_cls, 0.0, 32.0, 88.0, 88.0);
    let avatar_img = overlay::add_component(avatar_go, image_cls);
    let avatar_sprite = avatar::build_circular_avatar_sprite(initial_bytes, robot_accent_color(role));
    if !avatar_img.is_null() && !avatar_sprite.is_null() {
        il2cpp::invoke(il2cpp::find_method(image_cls, "set_sprite", 1), avatar_img, &mut [avatar_sprite], "Avatar.set_sprite");
        overlay::set_image_raycast(avatar_img, false);
    }

    // Rounded pill label below avatar
    let pill_go = overlay::create_child_rect(go_cls, badge_go, "LabelPill", rect_cls);
    overlay::set_center_rect(pill_go, rect_cls, 0.0, -34.0, 230.0, 40.0);
    let pill_img = overlay::add_component(pill_go, image_cls);
    let pill_sprite = overlay::create_pill_sprite();
    overlay::apply_pill_style(pill_img, pill_sprite, Color { r: 0.11, g: 0.22, b: 0.14, a: 0.90 });

    let (use_tmp, tmp_text_cls, ui_text_cls, tmp_font, fallback_font) = overlay::resolve_label_fonts();
    let txt_go = overlay::create_child_rect(go_cls, pill_go, "LabelText", rect_cls);
    overlay::set_stretch_full(txt_go, rect_cls);
    let label_comp = overlay::create_label(
        txt_go,
        use_tmp,
        tmp_text_cls,
        ui_text_cls,
        tmp_font,
        fallback_font,
        20.0,
        Color { r: 0.97, g: 0.98, b: 0.90, a: 1.0 },
        true,
    );
    let init_text = format_robot_badge_text(user, role, 0, quota);
    overlay::set_label_text(label_comp, &init_text, use_tmp);

    Some((
        il2cpp::make_gchandle(badge_go),
        il2cpp::make_gchandle(avatar_img),
        il2cpp::make_gchandle(label_comp),
        il2cpp::make_gchandle(avatar_sprite),
        il2cpp::make_gchandle(pill_sprite),
        init_text,
        use_tmp,
    ))
}

unsafe fn control_robot_agent(robot: Il2CppObject, target: Option<Vec3>, warp: bool, stopped: Option<bool>) {
    let agent = il2cpp::get_field_ptr(robot, "Agent");
    if !il2cpp::is_unity_alive(agent) {
        return;
    }
    let nav_img = il2cpp::find_image("UnityEngine.AIModule.dll");
    let nav_cls = il2cpp::find_class(nav_img, "UnityEngine.AI", "NavMeshAgent");
    if nav_cls.is_null() {
        return;
    }
    let m_en = il2cpp::find_method(nav_cls, "set_enabled", 1);
    if !m_en.is_null() {
        let mut en: u8 = 1;
        il2cpp::invoke(m_en, agent, &mut [(&mut en as *mut u8).cast()], "NavMeshAgent.set_enabled");
    }
    if let Some(stop) = stopped {
        let m_stop = il2cpp::find_method(nav_cls, "set_isStopped", 1);
        if !m_stop.is_null() {
            let mut b: u8 = if stop { 1 } else { 0 };
            il2cpp::invoke(m_stop, agent, &mut [(&mut b as *mut u8).cast()], "NavMeshAgent.set_isStopped");
        }
    }
    if let Some(mut tgt) = target {
        if warp {
            let m_warp = il2cpp::find_method(nav_cls, "Warp", 1);
            il2cpp::invoke(m_warp, agent, &mut [(&mut tgt as *mut Vec3).cast()], "NavMeshAgent.Warp");
        }
        if stopped != Some(true) {
            let m_dest = il2cpp::find_method(nav_cls, "SetDestination", 1);
            il2cpp::invoke(m_dest, agent, &mut [(&mut tgt as *mut Vec3).cast()], "NavMeshAgent.SetDestination");
        }
    }
}

unsafe fn disable_robot_builtin_ai(robot: Il2CppObject) {
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let bot_cls = il2cpp::find_class(ac, "QuadrillionCarrots.AI", "Robot");
    let sm_cls = il2cpp::find_class(ac, "QuadrillionCarrots.AI", "StateMachine");
    if bot_cls.is_null() || sm_cls.is_null() {
        return;
    }

    let mut false_b: u8 = 0;
    let m_pur = il2cpp::find_method(bot_cls, "set_IsPurchased", 1);
    il2cpp::invoke(m_pur, robot, &mut [(&mut false_b as *mut u8).cast()], "Robot.set_IsPurchased(false)");
    let m_slp = il2cpp::find_method(bot_cls, "set_IsSleeping", 1);
    il2cpp::invoke(m_slp, robot, &mut [(&mut false_b as *mut u8).cast()], "Robot.set_IsSleeping(false)");
    let m_wf = il2cpp::find_method(bot_cls, "set_WorkField", 1);
    il2cpp::invoke(m_wf, robot, &mut [ptr::null_mut()], "Robot.set_WorkField(null)");
    let m_ccs = il2cpp::find_method(bot_cls, "CancelCollectorSearch", 0);
    il2cpp::invoke(m_ccs, robot, &mut [], "Robot.CancelCollectorSearch");
    let m_rbw = il2cpp::find_method(bot_cls, "ResetBoxWork", 0);
    il2cpp::invoke(m_rbw, robot, &mut [], "Robot.ResetBoxWork");

    let m_get_mach = il2cpp::find_method(bot_cls, "get_Machine", 0);
    let mach = if !m_get_mach.is_null() {
        il2cpp::invoke(m_get_mach, robot, &mut [], "Robot.get_Machine").unwrap_or(ptr::null_mut())
    } else {
        il2cpp::get_field_ptr(robot, "Machine")
    };
    if !mach.is_null() {
        let m_set_cur = il2cpp::find_method(sm_cls, "set_Current", 1);
        if !m_set_cur.is_null() {
            il2cpp::invoke(m_set_cur, mach, &mut [ptr::null_mut()], "StateMachine.set_Current(null)");
        }
        let state_map = il2cpp::get_field_ptr(mach, "_stateMap");
        if !state_map.is_null() {
            if let Some(get_cls) = il2cpp::api().and_then(|a| a.object_get_class) {
                let map_cls = get_cls(state_map);
                if !map_cls.is_null() {
                    let m_clr = il2cpp::find_method(map_cls, "Clear", 0);
                    il2cpp::invoke(m_clr, state_map, &mut [], "StateMachine._stateMap.Clear");
                }
            }
        }
    }
}

unsafe fn effect_spawn_viewer_robot(ctx: &WorldCtx, user: &str, avatar_url: &str, role: RobotRole) {
    let s = settings::get();
    let lo = s.robot_carrot_min.clamp(1, 100);
    let hi = s.robot_carrot_max.clamp(lo, 100);
    let quota = if hi > lo { fastrand::i32(lo..=hi) } else { lo };

    if !avatar_url.is_empty() {
        avatar::request_avatar(avatar_url);
    }
    let initial_bytes = if !avatar_url.is_empty() {
        avatar::poll_avatar_bytes(avatar_url)
    } else {
        None
    };

    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let world_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldService");
    let bot_cls = il2cpp::find_class(ac, "QuadrillionCarrots.AI", "Robot");
    let m_spawn = il2cpp::find_method(world_cls, "SpawnRobot", 4);
    if m_spawn.is_null() {
        logger::warn("[ViewerRobot] WorldService.SpawnRobot(4) not found");
        return;
    }

    let (mut pos, _) = pick_field_walkable_pos(ctx, true);
    let mut rot = Quat { x: 0.0, y: 0.0, z: 0.0, w: 1.0 };
    let save_id = il2cpp::new_string(&format!("agiva_bot_{}_{}", if role == RobotRole::Plucker { "pluck" } else { "plant" }, fastrand::u32(..)));
    // RobotType enum: Carrier = 0, Plucker = 1, Collector = 2
    // Use Carrier (0) for Planter so it has no plucker diggers and no collector vacuum intake.
    let mut robot_type: i32 = match role {
        RobotRole::Plucker => 1,
        RobotRole::Planter => 0,
    };

    let Some(robot) = il2cpp::invoke(
        m_spawn,
        ctx.world,
        &mut [
            (&mut pos as *mut Vec3).cast(),
            (&mut rot as *mut Quat).cast(),
            save_id,
            (&mut robot_type as *mut i32).cast(),
        ],
        "WorldService.SpawnRobot",
    ) else {
        return;
    };
    if !il2cpp::is_unity_alive(robot) {
        return;
    }

    // Immediately unregister from WorldService/RobotManager so native jobs never touch viewer bots
    let m_unreg = il2cpp::find_method(world_cls, "UnregisterRobot", 1);
    il2cpp::invoke(m_unreg, ctx.world, &mut [robot], "WorldService.UnregisterRobot(spawn)");

    // Do NOT call Robot.Purchase() — keep native auto-AI disabled and drive step-by-step from mod!
    disable_robot_builtin_ai(robot);
    if !bot_cls.is_null() {
        let m_expr = il2cpp::find_method_sig(bot_cls, "SetExpression", &["RobotFaceExpression", "Single"]);
        let mut happy: i32 = 2; // Happy
        let mut expr_dur: f32 = 999.0;
        il2cpp::invoke(m_expr, robot, &mut [(&mut happy as *mut i32).cast(), (&mut expr_dur as *mut f32).cast()], "Robot.SetExpression");
    }
    let active_tool = get_active_tool(ctx);
    let first_target = match role {
        RobotRole::Planter => pick_bald_field_spot(ctx, pos, active_tool, None)
            .unwrap_or_else(|| pick_field_walkable_pos(ctx, true).0),
        RobotRole::Plucker => pick_carrot_field_spot(ctx, pos, active_tool, None)
            .unwrap_or_else(|| pick_field_walkable_pos(ctx, true).0),
    };
    control_robot_agent(robot, Some(pos), true, Some(false));
    control_robot_agent(robot, Some(first_target), false, Some(false));

    let (badge_root_gc, avatar_img_gc, label_txt_gc, avatar_sprite_gc, pill_sprite_gc, init_text, use_tmp) =
        attach_robot_avatar_badge(robot, user, role, initial_bytes.as_deref(), quota)
            .unwrap_or((0, 0, 0, 0, 0, String::new(), false));

    let entry = ViewerRobotEntry {
        robot_gc: il2cpp::make_gchandle(robot),
        badge_root_gc,
        avatar_img_gc,
        label_txt_gc,
        avatar_sprite_gc,
        pill_sprite_gc,
        avatar_url: avatar_url.to_string(),
        avatar_applied: initial_bytes.is_some(),
        user: user.to_string(),
        role,
        carrots_done: 0,
        carrots_quota: quota,
        failed_attempts: 0,
        phase_timer: 0.0,
        target_pos: first_target,
        is_working_pause: false,
        last_badge_text: init_text,
        use_tmp,
    };

    let evicted = if let Ok(mut g) = st().lock() {
        let old = if g.viewer_robots.len() >= MAX_VIEWER_ROBOTS {
            Some(g.viewer_robots.remove(0))
        } else {
            None
        };
        g.viewer_robots.push(entry);
        old
    } else {
        Some(entry)
    };

    if let Some(old_entry) = evicted {
        destroy_and_unregister_robot(ctx.world, old_entry.robot_gc, old_entry.badge_root_gc);
        free_viewer_robot_handles(old_entry);
    }

    match role {
        RobotRole::Plucker => overlay::trigger_flash(0.25, 0.90, 0.45, 0.16, 0.28),
        RobotRole::Planter => overlay::trigger_flash(1.00, 0.65, 0.18, 0.16, 0.28),
    }
}

struct RobotTickWork {
    robot_gc: usize,
    badge_root_gc: usize,
    avatar_img_gc: usize,
    label_txt_gc: usize,
    old_avatar_sprite_gc: usize,
    avatar_url: String,
    need_avatar: bool,
    role: RobotRole,
    target_pos: Vec3,
    is_working_pause: bool,
    phase_timer: f32,
    use_tmp: bool,
}

unsafe fn field_pulled_count(field: Il2CppObject) -> i32 {
    if !il2cpp::is_unity_alive(field) {
        return 0;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let field_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Field");
    let m = il2cpp::find_method(field_cls, "get_Pulled", 0);
    il2cpp::invoke(m, field, &mut [], "Field.get_Pulled")
        .and_then(|o| il2cpp::unbox::<i32>(o))
        .unwrap_or(0)
}

unsafe fn tick_viewer_robots(ctx: &WorldCtx, dt: f32) {
    let mut expired: Vec<ViewerRobotEntry> = Vec::new();
    let mut work: Vec<RobotTickWork> = Vec::new();

    if let Ok(mut g) = st().lock() {
        let mut i = 0;
        while i < g.viewer_robots.len() {
            let entry = &mut g.viewer_robots[i];
            if entry.carrots_done >= entry.carrots_quota || entry.failed_attempts >= 10 {
                expired.push(g.viewer_robots.remove(i));
                continue;
            }
            entry.phase_timer += dt;
            work.push(RobotTickWork {
                robot_gc: entry.robot_gc,
                badge_root_gc: entry.badge_root_gc,
                avatar_img_gc: entry.avatar_img_gc,
                label_txt_gc: entry.label_txt_gc,
                old_avatar_sprite_gc: entry.avatar_sprite_gc,
                avatar_url: entry.avatar_url.clone(),
                need_avatar: !entry.avatar_applied && !entry.avatar_url.is_empty(),
                role: entry.role,
                target_pos: entry.target_pos,
                is_working_pause: entry.is_working_pause,
                phase_timer: entry.phase_timer,
                use_tmp: entry.use_tmp,
            });
            i += 1;
        }
    }

    for dead in expired {
        destroy_and_unregister_robot(ctx.world, dead.robot_gc, dead.badge_root_gc);
        free_viewer_robot_handles(dead);
    }

    if work.is_empty() {
        return;
    }

    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let tr_cls = il2cpp::find_class(core, "UnityEngine", "Transform");
    let comp_cls = il2cpp::find_class(core, "UnityEngine", "Component");
    let ui_img = il2cpp::find_image("UnityEngine.UI.dll");
    let image_cls = il2cpp::find_class(ui_img, "UnityEngine.UI", "Image");
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let col_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "CarrotManagerCollection");
    let bot_cls = il2cpp::find_class(ac, "QuadrillionCarrots.AI", "Robot");

    let (_, cam_rot, _) = get_main_camera_and_rot();
    let active_tool = get_active_tool(ctx);
    let mut dead_gcs: Vec<usize> = Vec::new();

    for w in work {
        let Some(robot) = gchandle_target(w.robot_gc) else {
            dead_gcs.push(w.robot_gc);
            continue;
        };

        // Keep native auto-AI suppressed
        disable_robot_builtin_ai(robot);

        // Billboard avatar & pill towards camera
        if let Some(mut rot) = cam_rot {
            if let Some(badge_go) = gchandle_target(w.badge_root_gc) {
                let badge_tr = overlay::get_transform(badge_go);
                if il2cpp::is_unity_alive(badge_tr) {
                    il2cpp::invoke(
                        il2cpp::find_method(tr_cls, "set_rotation", 1),
                        badge_tr,
                        &mut [(&mut rot as *mut Quat).cast()],
                        "badge.billboard",
                    );
                }
            }
        }

        // Apply async downloaded viewer avatar once ready
        if w.need_avatar {
            if let Some(bytes) = avatar::poll_avatar_bytes(&w.avatar_url) {
                let new_sprite = avatar::build_circular_avatar_sprite(Some(&bytes), robot_accent_color(w.role));
                if !new_sprite.is_null() {
                    if let Some(img) = gchandle_target(w.avatar_img_gc) {
                        il2cpp::invoke(
                            il2cpp::find_method(image_cls, "set_sprite", 1),
                            img,
                            &mut [new_sprite],
                            "Avatar.set_sprite(async)",
                        );
                    }
                    let new_gc = il2cpp::make_gchandle(new_sprite);
                    if let Ok(mut g) = st().lock() {
                        if let Some(entry) = g.viewer_robots.iter_mut().find(|r| r.robot_gc == w.robot_gc) {
                            entry.avatar_sprite_gc = new_gc;
                            entry.avatar_applied = true;
                        }
                    }
                    free_gchandle_safe(w.old_avatar_sprite_gc);
                }
            }
        }

        let Some(robot_tr) = il2cpp::invoke(
            il2cpp::find_method(comp_cls, "get_transform", 0),
            robot,
            &mut [],
            "robot.get_transform(tick)",
        ) else {
            continue;
        };
        if !il2cpp::is_unity_alive(robot_tr) {
            continue;
        }
        let mut rpos = il2cpp::invoke(il2cpp::find_method(tr_cls, "get_position", 0), robot_tr, &mut [], "robot.get_position")
            .and_then(|o| il2cpp::unbox::<Vec3>(o))
            .unwrap_or(w.target_pos);

        if !w.is_working_pause {
            let dx = rpos.x - w.target_pos.x;
            let dz = rpos.z - w.target_pos.z;
            let dist_sq = dx * dx + dz * dz;
            if dist_sq < 1.15 * 1.15 || w.phase_timer >= 1.8 {
                control_robot_agent(robot, None, false, Some(true));
                if !bot_cls.is_null() {
                    let m_happy = il2cpp::find_method(bot_cls, "PlayHappyAnimation", 0);
                    il2cpp::invoke(m_happy, robot, &mut [], "Robot.PlayHappyAnimation");
                    let m_expr = il2cpp::find_method_sig(bot_cls, "SetExpression", &["RobotFaceExpression", "Single"]);
                    let mut happy: i32 = 2;
                    let mut dur_e: f32 = 1.2;
                    il2cpp::invoke(m_expr, robot, &mut [(&mut happy as *mut i32).cast(), (&mut dur_e as *mut f32).cast()], "Robot.SetExpression");
                }
                if let Ok(mut g) = st().lock() {
                    if let Some(entry) = g.viewer_robots.iter_mut().find(|r| r.robot_gc == w.robot_gc) {
                        entry.is_working_pause = true;
                        entry.phase_timer = 0.0;
                    }
                }
            } else if w.phase_timer < 0.35 {
                control_robot_agent(robot, Some(w.target_pos), false, Some(false));
            }
        } else if w.phase_timer >= 0.55 {
            let mut work_delta: i32 = 0;
            let mut next_target_opt: Option<Vec3> = None;

            if !ctx.carrots.is_null() {
                match w.role {
                    RobotRole::Plucker => {
                        let m_dig = il2cpp::find_method(col_cls, "DigUpInRadius", 7);
                        let active_alive = il2cpp::is_unity_alive(ctx.active_field);
                        let before = field_pulled_count(ctx.active_field);
                        let mut impulse: f32 = 2.5;
                        let mut upward: f32 = 3.5;
                        let mut torque: f32 = 1.8;
                        let mut damage: f32 = 99999.0;
                        let radii = if active_alive {
                            [0.38f32, 0.75f32, 1.15f32]
                        } else {
                            [0.75f32, 0.0f32, 0.0f32]
                        };
                        for mut rad in radii {
                            if rad <= 0.0 {
                                break;
                            }
                            il2cpp::invoke(
                                m_dig,
                                ctx.carrots,
                                &mut [
                                    (&mut rpos as *mut Vec3).cast(),
                                    (&mut rad as *mut f32).cast(),
                                    (&mut impulse as *mut f32).cast(),
                                    (&mut upward as *mut f32).cast(),
                                    (&mut torque as *mut f32).cast(),
                                    active_tool,
                                    (&mut damage as *mut f32).cast(),
                                ],
                                "DigUpInRadius(robot_one)",
                            );
                            if active_alive && field_pulled_count(ctx.active_field) > before {
                                break;
                            }
                        }
                        work_delta = if active_alive {
                            (field_pulled_count(ctx.active_field) - before).max(0)
                        } else {
                            1
                        };
                        next_target_opt = pick_carrot_field_spot(ctx, rpos, active_tool, Some(rpos))
                            .or_else(|| pick_carrot_field_spot(ctx, get_player_pos(ctx), active_tool, Some(rpos)));
                    }
                    RobotRole::Planter => {
                        let plant_spot = if !has_carrot_in_radius(ctx, rpos, 0.30, active_tool) {
                            rpos
                        } else if !has_carrot_in_radius(ctx, w.target_pos, 0.30, active_tool) {
                            w.target_pos
                        } else if let Some(spot) = pick_bald_field_spot(ctx, rpos, active_tool, None) {
                            spot
                        } else {
                            rpos
                        };
                        work_delta = if plant_single_carrot_at(ctx, plant_spot) { 1 } else { 0 };
                        next_target_opt = pick_bald_field_spot(ctx, rpos, active_tool, Some(plant_spot))
                            .or_else(|| pick_bald_field_spot(ctx, get_player_pos(ctx), active_tool, Some(plant_spot)));
                    }
                }
            }

            let next_target = next_target_opt.unwrap_or_else(|| pick_field_walkable_pos(ctx, true).0);
            control_robot_agent(robot, Some(next_target), false, Some(false));

            let new_label: Option<String> = if let Ok(mut g) = st().lock() {
                if let Some(entry) = g.viewer_robots.iter_mut().find(|r| r.robot_gc == w.robot_gc) {
                    if work_delta > 0 {
                        entry.carrots_done = (entry.carrots_done + work_delta).min(entry.carrots_quota);
                        entry.failed_attempts = 0;
                    } else {
                        entry.failed_attempts += 1;
                    }
                    entry.is_working_pause = false;
                    entry.phase_timer = 0.0;
                    entry.target_pos = next_target;
                    let txt = format_robot_badge_text(&entry.user, entry.role, entry.carrots_done, entry.carrots_quota);
                    if txt != entry.last_badge_text {
                        entry.last_badge_text = txt.clone();
                        Some(txt)
                    } else {
                        None
                    }
                } else {
                    None
                }
            } else {
                None
            };

            if let Some(lbl_str) = new_label {
                if let Some(lbl_comp) = gchandle_target(w.label_txt_gc) {
                    overlay::set_label_text(lbl_comp, &lbl_str, w.use_tmp);
                }
            }
        }
    }

    if !dead_gcs.is_empty() {
        let mut removed = Vec::new();
        if let Ok(mut g) = st().lock() {
            let mut i = 0;
            while i < g.viewer_robots.len() {
                if dead_gcs.contains(&g.viewer_robots[i].robot_gc) {
                    removed.push(g.viewer_robots.remove(i));
                } else {
                    i += 1;
                }
            }
        }
        for entry in removed {
            destroy_and_unregister_robot(ctx.world, entry.robot_gc, entry.badge_root_gc);
            free_viewer_robot_handles(entry);
        }
    }
}

// ---- Player Jail (3D Iron Cage + Position Lock) ----

unsafe fn destroy_gchandle_go(gc: usize) {
    let Some(a) = il2cpp::api() else { return; };
    if gc == 0 {
        return;
    }
    let go = (a.gchandle_get_target)(gc);
    if il2cpp::is_unity_alive(go) {
        let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
        let obj_cls = il2cpp::find_class(core, "UnityEngine", "Object");
        let m_dest = il2cpp::find_method(obj_cls, "Destroy", 1);
        il2cpp::invoke(m_dest, ptr::null_mut(), &mut [go], "Object.Destroy(jail)");
    }
    (a.gchandle_free)(gc);
}

unsafe fn find_urp_shader() -> Il2CppObject {
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let shader_cls = il2cpp::find_class(core, "UnityEngine", "Shader");
    let res_cls = il2cpp::find_class(core, "UnityEngine", "Resources");
    let obj_cls = il2cpp::find_class(core, "UnityEngine", "Object");

    let m_find = il2cpp::find_method(shader_cls, "Find", 1);
    let candidates = [
        "Universal Render Pipeline/Lit",
        "Universal Render Pipeline/Simple Lit",
        "Universal Render Pipeline/Unlit",
        "Sprites/Default",
    ];
    for name in candidates {
        let s_name = il2cpp::new_string(name);
        if let Some(sh) = il2cpp::invoke(m_find, ptr::null_mut(), &mut [s_name], "Shader.Find") {
            if il2cpp::is_unity_alive(sh) {
                logger::info(&format!("[Jail] Shader resolved via Shader.Find: {name}"));
                return sh;
            }
        }
    }

    // Fallback: scan loaded Shaders via Resources.FindObjectsOfTypeAll(typeof(Shader))
    let m_all = il2cpp::find_method_sig(res_cls, "FindObjectsOfTypeAll", &["Type"]);
    let shader_ty = il2cpp::get_type_object(shader_cls);
    let m_get_name = il2cpp::find_method(obj_cls, "get_name", 0);
    if !m_all.is_null() && !shader_ty.is_null() {
        if let Some(arr) = il2cpp::invoke(m_all, ptr::null_mut(), &mut [shader_ty], "Resources.FindObjectsOfTypeAll(Shader)") {
            if !arr.is_null() {
                let len = il2cpp::api().map(|a| (a.array_length)(arr) as usize).unwrap_or(0);
                let max_len_at_24 = ptr::read_unaligned((arr as *const u8).add(24) as *const usize);
                if len > 0 && len == max_len_at_24 {
                    let ptrs = (arr as *const u8).add(32) as *const Il2CppObject;
                    let mut fallback_sh: Il2CppObject = ptr::null_mut();
                    let mut fallback_name = String::new();
                    for i in 0..len.min(256) {
                        let sh = ptr::read_unaligned(ptrs.add(i));
                        if !il2cpp::is_unity_alive(sh) {
                            continue;
                        }
                        let sname = il2cpp::invoke(m_get_name, sh, &mut [], "Shader.get_name")
                            .map(|o| il2cpp::read_string(o))
                            .unwrap_or_default();
                        if sname.contains("Hidden")
                            || sname.contains("Error")
                            || sname.contains("Particle")
                            || sname.contains("Terrain")
                            || sname.contains("Sky")
                        {
                            continue;
                        }
                        if sname.contains("Universal Render Pipeline/Lit")
                            || sname.contains("Universal Render Pipeline/Simple Lit")
                            || sname.contains("Universal Render Pipeline/Unlit")
                        {
                            logger::info(&format!("[Jail] Shader resolved via Resources: {sname}"));
                            return sh;
                        }
                        if fallback_sh.is_null() && sname.contains("Universal Render Pipeline") {
                            fallback_sh = sh;
                            fallback_name = sname;
                        }
                    }
                    if !fallback_sh.is_null() {
                        logger::info(&format!("[Jail] Fallback URP shader: {fallback_name}"));
                        return fallback_sh;
                    }
                }
            }
        }
    }

    logger::warn("[Jail] Could not resolve URP shader; using primitive default");
    ptr::null_mut()
}

unsafe fn create_dark_iron_urp_material() -> Il2CppObject {
    let Some(a) = il2cpp::api() else { return ptr::null_mut(); };
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let mat_cls = il2cpp::find_class(core, "UnityEngine", "Material");
    let tex_cls = il2cpp::find_class(core, "UnityEngine", "Texture2D");

    let shader = find_urp_shader();
    if shader.is_null() {
        return ptr::null_mut();
    }

    let mat = (a.object_new)(mat_cls);
    if mat.is_null() {
        return ptr::null_mut();
    }
    let m_ctor = il2cpp::find_method_sig(mat_cls, ".ctor", &["Shader"]);
    il2cpp::invoke(m_ctor, mat, &mut [shader], "Material..ctor(Shader)");

    let iron_color = Color { r: 0.10, g: 0.105, b: 0.115, a: 1.0 };

    // Solid 4x4 dark charcoal texture so _BaseMap / _MainTex stays charcoal even without color tint support
    if !tex_cls.is_null() {
        let tex = (a.object_new)(tex_cls);
        if !tex.is_null() {
            let mut cw: i32 = 4;
            let mut ch: i32 = 4;
            il2cpp::invoke(
                il2cpp::find_method(tex_cls, ".ctor", 2),
                tex,
                &mut [(&mut cw as *mut i32).cast(), (&mut ch as *mut i32).cast()],
                "Texture2D..ctor(jail)",
            );
            let m_set_px = il2cpp::find_method(tex_cls, "SetPixel", 3);
            for y in 0..4 {
                for x in 0..4 {
                    let mut px = x;
                    let mut py = y;
                    let mut c = iron_color;
                    il2cpp::invoke(
                        m_set_px,
                        tex,
                        &mut [(&mut px as *mut i32).cast(), (&mut py as *mut i32).cast(), (&mut c as *mut Color).cast()],
                        "Texture2D.SetPixel(jail)",
                    );
                }
            }
            let mut um: u8 = 0;
            let mut nlr: u8 = 1;
            il2cpp::invoke(
                il2cpp::find_method(tex_cls, "Apply", 2),
                tex,
                &mut [(&mut um as *mut u8).cast(), (&mut nlr as *mut u8).cast()],
                "Texture2D.Apply(jail)",
            );
            il2cpp::invoke(il2cpp::find_method(mat_cls, "set_mainTexture", 1), mat, &mut [tex], "Mat.set_mainTexture");
            let m_set_tex = il2cpp::find_method_sig(mat_cls, "SetTexture", &["String", "Texture"]);
            if !m_set_tex.is_null() {
                let bm = il2cpp::new_string("_BaseMap");
                il2cpp::invoke(m_set_tex, mat, &mut [bm, tex], "Mat.SetTexture(_BaseMap)");
            }
        }
    }

    let m_set_col = il2cpp::find_method(mat_cls, "set_color", 1);
    let m_set_col_prop = il2cpp::find_method_sig(mat_cls, "SetColor", &["String", "Color"]);
    let m_set_flt_prop = il2cpp::find_method_sig(mat_cls, "SetFloat", &["String", "Single"]);

    let mut c = iron_color;
    let base_s = il2cpp::new_string("_BaseColor");
    let col_s = il2cpp::new_string("_Color");
    let sm_s = il2cpp::new_string("_Smoothness");
    let met_s = il2cpp::new_string("_Metallic");
    let mut smooth: f32 = 0.15;
    let mut metallic: f32 = 0.25;
    il2cpp::invoke(m_set_col_prop, mat, &mut [base_s, (&mut c as *mut Color).cast()], "Mat.SetColor(_BaseColor)");
    il2cpp::invoke(m_set_col_prop, mat, &mut [col_s, (&mut c as *mut Color).cast()], "Mat.SetColor(_Color)");
    il2cpp::invoke(m_set_col, mat, &mut [(&mut c as *mut Color).cast()], "Mat.set_color");
    il2cpp::invoke(m_set_flt_prop, mat, &mut [sm_s, (&mut smooth as *mut f32).cast()], "Mat.SetFloat(_Smoothness)");
    il2cpp::invoke(m_set_flt_prop, mat, &mut [met_s, (&mut metallic as *mut f32).cast()], "Mat.SetFloat(_Metallic)");

    mat
}

unsafe fn spawn_jail_cage(center: Vec3) -> usize {
    let Some(a) = il2cpp::api() else { return 0; };
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let go_cls = il2cpp::find_class(core, "UnityEngine", "GameObject");
    let tr_cls = il2cpp::find_class(core, "UnityEngine", "Transform");
    let rend_cls = il2cpp::find_class(core, "UnityEngine", "Renderer");
    let mat_cls = il2cpp::find_class(core, "UnityEngine", "Material");

    let root = (a.object_new)(go_cls);
    let m_ctor = il2cpp::find_method_sig(go_cls, ".ctor", &["String"]);
    let name_s = il2cpp::new_string("AgivaPlayerJail");
    il2cpp::invoke(m_ctor, root, &mut [name_s], "GameObject..ctor(jail)");

    let m_tr = il2cpp::find_method(go_cls, "get_transform", 0);
    let root_tr = il2cpp::invoke(m_tr, root, &mut [], "root.get_transform").unwrap_or(ptr::null_mut());
    let m_set_pos = il2cpp::find_method(tr_cls, "set_position", 1);
    let m_set_scale = il2cpp::find_method(tr_cls, "set_localScale", 1);
    let m_set_parent = il2cpp::find_method_sig(tr_cls, "SetParent", &["Transform", "Boolean"]);
    let mut c_pos = center;
    il2cpp::invoke(m_set_pos, root_tr, &mut [(&mut c_pos as *mut Vec3).cast()], "root.set_position");

    let m_prim = il2cpp::find_method(go_cls, "CreatePrimitive", 1);
    let m_get_comp = il2cpp::find_method_sig(go_cls, "GetComponent", &["Type"]);
    let rend_ty = il2cpp::get_type_object(rend_cls);
    let m_set_shared_mat = il2cpp::find_method(rend_cls, "set_sharedMaterial", 1);
    let m_get_mat = il2cpp::find_method(rend_cls, "get_material", 0);
    let m_set_col = il2cpp::find_method(mat_cls, "set_color", 1);
    let urp_mat = create_dark_iron_urp_material();

    let apply_mat = |go: Il2CppObject| {
        if rend_ty.is_null() {
            return;
        }
        if let Some(rend) = il2cpp::invoke(m_get_comp, go, &mut [rend_ty], "GetComponent<Renderer>") {
            if il2cpp::is_unity_alive(urp_mat) && !m_set_shared_mat.is_null() {
                il2cpp::invoke(m_set_shared_mat, rend, &mut [urp_mat], "Renderer.set_sharedMaterial");
            } else if let Some(mat) = il2cpp::invoke(m_get_mat, rend, &mut [], "Renderer.get_material") {
                let mut c = Color { r: 0.10, g: 0.105, b: 0.115, a: 1.0 };
                il2cpp::invoke(m_set_col, mat, &mut [(&mut c as *mut Color).cast()], "Mat.set_color");
            }
        }
    };

    // 12 cylindrical iron bars around player
    let bar_count = 12;
    let radius = 1.15f32;
    for i in 0..bar_count {
        let ang = (i as f32) * std::f32::consts::TAU / (bar_count as f32);
        let mut cyl_type: i32 = 2; // PrimitiveType.Cylinder
        let Some(bar) = il2cpp::invoke(m_prim, ptr::null_mut(), &mut [(&mut cyl_type as *mut i32).cast()], "CreatePrimitive(Cylinder)") else {
            continue;
        };
        if let Some(btr) = il2cpp::invoke(m_tr, bar, &mut [], "bar.get_transform") {
            let mut keep_world: u8 = 0;
            il2cpp::invoke(m_set_parent, btr, &mut [root_tr, (&mut keep_world as *mut u8).cast()], "bar.SetParent");
            let mut bpos = Vec3 {
                x: center.x + ang.cos() * radius,
                y: center.y + 1.45,
                z: center.z + ang.sin() * radius,
            };
            let mut bscale = Vec3 { x: 0.08, y: 1.5, z: 0.08 };
            il2cpp::invoke(m_set_pos, btr, &mut [(&mut bpos as *mut Vec3).cast()], "bar.set_position");
            il2cpp::invoke(m_set_scale, btr, &mut [(&mut bscale as *mut Vec3).cast()], "bar.set_localScale");
        }
        apply_mat(bar);
    }

    // Top roof & bottom base slab (PrimitiveType.Cube = 3)
    for (y_off, h) in [(2.98f32, 0.12f32), (-0.05f32, 0.08f32)] {
        let mut cube_type: i32 = 3;
        if let Some(cap) = il2cpp::invoke(m_prim, ptr::null_mut(), &mut [(&mut cube_type as *mut i32).cast()], "CreatePrimitive(Cube)") {
            if let Some(ctr) = il2cpp::invoke(m_tr, cap, &mut [], "cap.get_transform") {
                let mut keep_world: u8 = 0;
                il2cpp::invoke(m_set_parent, ctr, &mut [root_tr, (&mut keep_world as *mut u8).cast()], "cap.SetParent");
                let mut cpos = Vec3 { x: center.x, y: center.y + y_off, z: center.z };
                let mut cscale = Vec3 { x: 2.55, y: h, z: 2.55 };
                il2cpp::invoke(m_set_pos, ctr, &mut [(&mut cpos as *mut Vec3).cast()], "cap.set_position");
                il2cpp::invoke(m_set_scale, ctr, &mut [(&mut cscale as *mut Vec3).cast()], "cap.set_localScale");
            }
            apply_mat(cap);
        }
    }

    il2cpp::make_gchandle(root)
}

unsafe fn enforce_player_jail(ctx: &WorldCtx, mut center: Vec3) {
    if !il2cpp::is_unity_alive(ctx.player) {
        return;
    }
    let pos = get_player_pos(ctx);
    let dx = pos.x - center.x;
    let dz = pos.z - center.z;
    let dy = pos.y - center.y;
    let dist_sq = dx * dx + dy * dy + dz * dz;

    let ecm = il2cpp::find_image("ECM2.dll");
    let char_cls = il2cpp::find_class(ecm, "ECM2", "Character");
    let cm_cls = il2cpp::find_class(ecm, "ECM2", "CharacterMovement");

    if dist_sq > 0.04 {
        let m_set_pos = il2cpp::find_method(char_cls, "SetPosition", 2);
        let mut upd_ground: u8 = 1;
        il2cpp::invoke(
            m_set_pos,
            ctx.player,
            &mut [(&mut center as *mut Vec3).cast(), (&mut upd_ground as *mut u8).cast()],
            "Character.SetPosition(jail)",
        );
    }

    let m_stop = il2cpp::find_method(char_cls, "StopMovementImmediately", 0);
    il2cpp::invoke(m_stop, ctx.player, &mut [], "StopMovementImmediately");

    let m_cm = il2cpp::find_method(char_cls, "get_characterMovement", 0);
    if let Some(cm) = il2cpp::invoke(m_cm, ctx.player, &mut [], "get_characterMovement") {
        if il2cpp::is_unity_alive(cm) {
            let m_clr = il2cpp::find_method(cm_cls, "ClearAccumulatedForces", 0);
            il2cpp::invoke(m_clr, cm, &mut [], "ClearAccumulatedForces");
        }
    }
}

unsafe fn effect_player_jail(ctx: &WorldCtx) {
    let dur = (settings::get().jail_duration_sec.clamp(3, 60)) as f32;
    let pos = get_player_pos(ctx);
    let need_spawn = st().lock().map(|g| g.jail.is_none()).unwrap_or(true);
    if need_spawn {
        let gc = spawn_jail_cage(pos);
        if let Ok(mut g) = st().lock() {
            g.jail = Some(JailState {
                remaining: dur,
                center: pos,
                root_gc: gc,
            });
        }
    } else if let Ok(mut g) = st().lock() {
        if let Some(ref mut j) = g.jail {
            j.remaining = (j.remaining + dur).min(60.0);
        }
    }
    enforce_player_jail(ctx, pos);
    play_screen_shake(ctx, 2);
    overlay::trigger_flash(0.95, 0.15, 0.15, 0.30, 0.40);
}

unsafe fn effect_spawn_explosive_carrot(ctx: &WorldCtx, coins: i32) {
    let max_cnt = settings::get().explosive_max_count.clamp(1, 15);
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let world_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldService");
    let exp_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "ExplosiveCarrot");
    let m_spawn = il2cpp::find_method(world_cls, "SpawnExplosiveCarrot", 2);
    let m_dmg2 = if !exp_cls.is_null() { il2cpp::find_method(exp_cls, "ReceiveDamage", 2) } else { ptr::null_mut() };
    let m_dmg1 = if !exp_cls.is_null() { il2cpp::find_method(exp_cls, "ReceiveDamage", 1) } else { ptr::null_mut() };
    let m_chase = if !exp_cls.is_null() { il2cpp::find_method(exp_cls, "ChasePlayer", 0) } else { ptr::null_mut() };
    let armed_fld = if !exp_cls.is_null() {
        il2cpp::api().map(|a| (a.class_get_field_from_name)(exp_cls, c"_isArmed".as_ptr())).unwrap_or(ptr::null_mut())
    } else {
        ptr::null_mut()
    };

    let p = get_player_pos(ctx);
    let count = coins.clamp(1, max_cnt);
    for i in 0..count {
        let ang = fastrand::f32() * std::f32::consts::TAU;
        let dist = 3.5 + fastrand::f32() * 2.5;
        let mut pos = sample_terrain_height(Vec3 {
            x: p.x + ang.cos() * dist,
            y: p.y + 0.5,
            z: p.z + ang.sin() * dist,
        });
        let save_id = il2cpp::new_string(&format!("agiva_bomb_{i}_{}", fastrand::u32(..)));
        if let Some(bomb) = il2cpp::invoke(
            m_spawn,
            ctx.world,
            &mut [(&mut pos as *mut Vec3).cast(), save_id],
            "SpawnExplosiveCarrot",
        ) {
            if il2cpp::is_unity_alive(bomb) {
                let mut dmg: f32 = 0.1;
                if !m_dmg2.is_null() {
                    let mut force_crit: u8 = 0;
                    il2cpp::invoke(
                        m_dmg2,
                        bomb,
                        &mut [(&mut dmg as *mut f32).cast(), (&mut force_crit as *mut u8).cast()],
                        "ExplosiveCarrot.ReceiveDamage(2)",
                    );
                } else if !m_dmg1.is_null() {
                    il2cpp::invoke(
                        m_dmg1,
                        bomb,
                        &mut [(&mut dmg as *mut f32).cast()],
                        "ExplosiveCarrot.ReceiveDamage(1)",
                    );
                }
                if !armed_fld.is_null() {
                    if let Some(a) = il2cpp::api() {
                        let mut armed: u8 = 1;
                        (a.field_set_value)(bomb, armed_fld, (&mut armed as *mut u8).cast());
                    }
                }
                if !m_chase.is_null() {
                    il2cpp::invoke(m_chase, bomb, &mut [], "ExplosiveCarrot.ChasePlayer");
                }
            }
        }
    }
    overlay::trigger_flash(1.0, 0.35, 0.1, 0.22, 0.30);
}

unsafe fn force_mandragora_run_state(mandragora: Il2CppObject, mut spawn_pos: Vec3, player_pos: Vec3) -> &'static str {
    let Some(a) = il2cpp::api() else {
        return "no_il2cpp";
    };
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let m_cls = il2cpp::find_class(ac, "QuadrillionCarrots.AI", "Mandragora");
    let sm_cls = il2cpp::find_class(ac, "QuadrillionCarrots.AI", "StateMachine");
    let run_cls = il2cpp::find_class(ac, "QuadrillionCarrots.AI.MandragoraStates", "RunState");
    let esc_cls = il2cpp::find_class(ac, "QuadrillionCarrots.AI.MandragoraStates", "EscapeState");
    let istate_cls = il2cpp::find_class(ac, "QuadrillionCarrots.AI", "IState");

    // Enable NavMeshAgent, warp to walkable spawn_pos, and unstop
    let agent = il2cpp::get_field_ptr(mandragora, "Agent");
    if il2cpp::is_unity_alive(agent) {
        let nav_img = il2cpp::find_image("UnityEngine.AIModule.dll");
        let nav_cls = il2cpp::find_class(nav_img, "UnityEngine.AI", "NavMeshAgent");
        if !nav_cls.is_null() {
            let m_en = il2cpp::find_method(nav_cls, "set_enabled", 1);
            if !m_en.is_null() {
                let mut en: u8 = 1;
                il2cpp::invoke(m_en, agent, &mut [(&mut en as *mut u8).cast()], "MandragoraAgent.set_enabled");
            }
            let m_warp = il2cpp::find_method(nav_cls, "Warp", 1);
            il2cpp::invoke(m_warp, agent, &mut [(&mut spawn_pos as *mut Vec3).cast()], "MandragoraAgent.Warp");
            let m_stop = il2cpp::find_method(nav_cls, "set_isStopped", 1);
            if !m_stop.is_null() {
                let mut stop: u8 = 0;
                il2cpp::invoke(m_stop, agent, &mut [(&mut stop as *mut u8).cast()], "MandragoraAgent.set_isStopped(false)");
            }
        }
    }

    // Lookup RunState (fallback EscapeState) in Machine._stateMap and enter immediately
    let mut entered = "FallbackAgentRun";
    let mut mach = il2cpp::get_field_ptr(mandragora, "Machine");
    if mach.is_null() && !m_cls.is_null() {
        let m_get_mach = il2cpp::find_method(m_cls, "get_Machine", 0);
        if !m_get_mach.is_null() {
            mach = il2cpp::invoke(m_get_mach, mandragora, &mut [], "Mandragora.get_Machine").unwrap_or(ptr::null_mut());
        }
    }

    if !mach.is_null() && !sm_cls.is_null() {
        let state_map = il2cpp::get_field_ptr(mach, "_stateMap");
        if !state_map.is_null() {
            if let Some(get_cls) = a.object_get_class {
                let map_cls = get_cls(state_map);
                let m_try = il2cpp::find_method(map_cls, "TryGetValue", 2);
                let m_has = il2cpp::find_method(map_cls, "ContainsKey", 1);
                let m_get = il2cpp::find_method(map_cls, "get_Item", 1);

                let lookup_state = |st_cls: Il2CppClass| -> Il2CppObject {
                    if st_cls.is_null() {
                        return ptr::null_mut();
                    }
                    let ty = il2cpp::get_type_object(st_cls);
                    if ty.is_null() {
                        return ptr::null_mut();
                    }
                    if !m_try.is_null() {
                        let mut out_val: Il2CppObject = ptr::null_mut();
                        let found = il2cpp::invoke(
                            m_try,
                            state_map,
                            &mut [ty, (&mut out_val as *mut Il2CppObject).cast()],
                            "StateMap.TryGetValue",
                        )
                        .and_then(|o| il2cpp::unbox::<u8>(o))
                        .unwrap_or(0)
                            != 0;
                        if found && !out_val.is_null() {
                            return out_val;
                        }
                    }
                    if !m_has.is_null() && !m_get.is_null() {
                        let has = il2cpp::invoke(m_has, state_map, &mut [ty], "StateMap.ContainsKey")
                            .and_then(|o| il2cpp::unbox::<u8>(o))
                            .unwrap_or(0)
                            != 0;
                        if has {
                            return il2cpp::invoke(m_get, state_map, &mut [ty], "StateMap.get_Item")
                                .unwrap_or(ptr::null_mut());
                        }
                    }
                    ptr::null_mut()
                };

                let mut target_state = lookup_state(run_cls);
                let is_run = !target_state.is_null();
                if !is_run {
                    target_state = lookup_state(esc_cls);
                }

                if !target_state.is_null() {
                    let m_cur = il2cpp::find_method(sm_cls, "get_Current", 0);
                    if let Some(prev) = il2cpp::invoke(m_cur, mach, &mut [], "StateMachine.get_Current") {
                        if !prev.is_null() {
                            let prev_cls = get_cls(prev);
                            let m_exit = il2cpp::find_method(prev_cls, "Exit", 0);
                            let m_exit = if m_exit.is_null() && !istate_cls.is_null() {
                                il2cpp::find_method(istate_cls, "Exit", 0)
                            } else {
                                m_exit
                            };
                            il2cpp::invoke(m_exit, prev, &mut [], "State.Exit");
                        }
                    }

                    let m_set_cur = il2cpp::find_method(sm_cls, "set_Current", 1);
                    il2cpp::invoke(m_set_cur, mach, &mut [target_state], "StateMachine.set_Current");

                    let st_cls = get_cls(target_state);
                    let m_enter = il2cpp::find_method(st_cls, "Enter", 0);
                    let m_enter = if m_enter.is_null() && !istate_cls.is_null() {
                        il2cpp::find_method(istate_cls, "Enter", 0)
                    } else {
                        m_enter
                    };
                    il2cpp::invoke(m_enter, target_state, &mut [], "State.Enter");

                    if is_run {
                        let m_upd = il2cpp::find_method(run_cls, "UpdateDestination", 0);
                        il2cpp::invoke(m_upd, target_state, &mut [], "RunState.UpdateDestination");
                        entered = "RunState";
                    } else {
                        let m_esc = il2cpp::find_method(esc_cls, "TrySetEscapeDestination", 0);
                        il2cpp::invoke(m_esc, target_state, &mut [], "EscapeState.TrySetEscapeDestination");
                        entered = "EscapeState";
                    }
                }
            }
        }
    }

    // Also kick NavMeshAgent directly away from player as immediate fallback
    if il2cpp::is_unity_alive(agent) {
        let nav_img = il2cpp::find_image("UnityEngine.AIModule.dll");
        let nav_cls = il2cpp::find_class(nav_img, "UnityEngine.AI", "NavMeshAgent");
        let mut dx = spawn_pos.x - player_pos.x;
        let mut dz = spawn_pos.z - player_pos.z;
        let len = (dx * dx + dz * dz).sqrt();
        if len < 0.05 {
            let ang = fastrand::f32() * std::f32::consts::TAU;
            dx = ang.cos();
            dz = ang.sin();
        } else {
            dx /= len;
            dz /= len;
        }
        let raw_away = Vec3 {
            x: spawn_pos.x + dx * 10.0,
            y: spawn_pos.y,
            z: spawn_pos.z + dz * 10.0,
        };
        let mut dest = sample_navmesh_pos(raw_away, 6.0).unwrap_or(raw_away);
        let m_dest = il2cpp::find_method(nav_cls, "SetDestination", 1);
        il2cpp::invoke(m_dest, agent, &mut [(&mut dest as *mut Vec3).cast()], "MandragoraAgent.SetDestination");
    }

    entered
}

unsafe fn effect_mandragora_jumpscare(ctx: &WorldCtx) {
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let world_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldService");
    let m_cls = il2cpp::find_class(ac, "QuadrillionCarrots.AI", "Mandragora");

    let p = get_player_pos(ctx);
    let (mut spawn_pos, area_arg) = pick_field_walkable_pos(ctx, false);
    let area_alive = il2cpp::is_unity_alive(area_arg);

    let mut mandragora_arg: Il2CppObject = ptr::null_mut();
    let m_spawn_m = il2cpp::find_method(world_cls, "SpawnMandragora", 3);
    if !m_spawn_m.is_null() {
        let save_id = il2cpp::new_string(&format!("agiva_mand_{}", fastrand::u32(..)));
        if let Some(spawned) = il2cpp::invoke(
            m_spawn_m,
            ctx.world,
            &mut [(&mut spawn_pos as *mut Vec3).cast(), area_arg, save_id],
            "WorldService.SpawnMandragora",
        ) {
            if il2cpp::is_unity_alive(spawned) {
                mandragora_arg = spawned;
            }
        }
    }

    // Fallback to existing world _mandragoras if SpawnMandragora returned null
    if !il2cpp::is_unity_alive(mandragora_arg) {
        let m_list = il2cpp::get_field_ptr(ctx.world, "_mandragoras");
        if !m_list.is_null() {
            if let Some(get_cls) = il2cpp::api().and_then(|a| a.object_get_class) {
                let l_cls = get_cls(m_list);
                let m_cnt = il2cpp::find_method(l_cls, "get_Count", 0);
                let m_itm = il2cpp::find_method(l_cls, "get_Item", 1);
                if !m_cnt.is_null() && !m_itm.is_null() {
                    let cnt = il2cpp::invoke(m_cnt, m_list, &mut [], "_mandragoras.get_Count")
                        .and_then(|o| il2cpp::unbox::<i32>(o))
                        .unwrap_or(0);
                    for mut idx in 0..cnt {
                        if let Some(m) = il2cpp::invoke(m_itm, m_list, &mut [(&mut idx as *mut i32).cast()], "_mandragoras.get_Item") {
                            if il2cpp::is_unity_alive(m) {
                                mandragora_arg = m;
                                break;
                            }
                        }
                    }
                }
            }
        }
    }

    if il2cpp::is_unity_alive(mandragora_arg) {
        if !m_cls.is_null() {
            if area_alive {
                let m_assign = il2cpp::find_method(m_cls, "AssignArea", 1);
                il2cpp::invoke(m_assign, mandragora_arg, &mut [area_arg], "Mandragora.AssignArea");
            }
            if il2cpp::is_unity_alive(ctx.active_field) {
                let m_sf = il2cpp::find_method(m_cls, "set_SpawnField", 1);
                il2cpp::invoke(m_sf, mandragora_arg, &mut [ctx.active_field], "Mandragora.set_SpawnField");
            }
            let m_disc = il2cpp::find_method(m_cls, "DiscoverOnMap", 0);
            il2cpp::invoke(m_disc, mandragora_arg, &mut [], "Mandragora.DiscoverOnMap");
        }

        let state_entered = force_mandragora_run_state(mandragora_arg, spawn_pos, p);
        logger::info(&format!(
            "[Mandragora] Spawned at ({:.2}, {:.2}, {:.2}) area_alive={} state={}",
            spawn_pos.x, spawn_pos.y, spawn_pos.z, area_alive, state_entered
        ));
    } else {
        logger::warn("[Mandragora] SpawnMandragora & _mandragoras fallback returned null");
    }

    play_screen_shake(ctx, 1);
    overlay::trigger_flash(1.0, 0.28, 0.08, 0.30, 0.42);
}

unsafe fn effect_spill_carrots(ctx: &WorldCtx) {
    if ctx.inventory.is_null() {
        return;
    }
    let carrots_stat = il2cpp::get_field_ptr(ctx.inventory, "Carrots");
    let count = get_stat_value(carrots_stat) as i32;
    if count <= 0 {
        return;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let inv_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Inventory");
    let m_rem = il2cpp::find_method(inv_cls, "RemoveAllCarrots", 1);
    let mut out_field_ids: Il2CppObject = ptr::null_mut();
    il2cpp::invoke(
        m_rem,
        ctx.inventory,
        &mut [(&mut out_field_ids as *mut Il2CppObject).cast()],
        "RemoveAllCarrots",
    );

    spawn_physical_carrots_at(ctx, count.min(45), 5.0, out_field_ids);
    play_screen_shake(ctx, 1);
}

unsafe fn effect_force_hands_only(ctx: &WorldCtx) {
    extend_timer("force_hands_only", 10.0, 30.0);
    select_tool_by_type(ctx, 0);
    overlay::trigger_flash(0.9, 0.3, 0.3, 0.22, 0.30);
}

unsafe fn enforce_slow_velocity(ctx: &WorldCtx) {
    if !il2cpp::is_unity_alive(ctx.player) {
        return;
    }
    let ecm = il2cpp::find_image("ECM2.dll");
    let char_cls = il2cpp::find_class(ecm, "ECM2", "Character");
    let m_gv = il2cpp::find_method(char_cls, "GetVelocity", 0);
    let m_sv = il2cpp::find_method(char_cls, "SetVelocity", 1);
    if m_gv.is_null() || m_sv.is_null() {
        return;
    }
    if let Some(boxed) = il2cpp::invoke(m_gv, ctx.player, &mut [], "Character.GetVelocity") {
        if let Some(mut v) = il2cpp::unbox::<Vec3>(boxed) {
            let horiz_sq = v.x * v.x + v.z * v.z;
            let max_horiz = 2.6f32;
            if horiz_sq > max_horiz * max_horiz {
                let scale = max_horiz / horiz_sq.sqrt();
                v.x *= scale;
                v.z *= scale;
                il2cpp::invoke(m_sv, ctx.player, &mut [(&mut v as *mut Vec3).cast()], "Character.SetVelocity");
            }
        }
    }
}

unsafe fn effect_slow_curse(ctx: &WorldCtx) {
    add_timed_bonus(ctx, 1, -0.60, 10.0);
    extend_timer("slow_curse", 10.0, 30.0);
    overlay::trigger_flash(0.4, 0.25, 0.1, 0.25, 0.35);
}

unsafe fn effect_explosion_yeet(ctx: &WorldCtx) {
    let pos = get_player_pos(ctx);
    if il2cpp::is_unity_alive(ctx.player) {
        let ac = il2cpp::find_image("Assembly-CSharp.dll");
        let p_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "PlayerCharacter");
        let m = il2cpp::find_method(p_cls, "LaunchFromExplosion", 2);
        let mut vel = Vec3 {
            x: fastrand::f32() * 20.0 - 10.0,
            y: 16.5,
            z: fastrand::f32() * 20.0 - 10.0,
        };
        let mut ov: u8 = 1;
        il2cpp::invoke(
            m,
            ctx.player,
            &mut [(&mut vel as *mut Vec3).cast(), (&mut ov as *mut u8).cast()],
            "LaunchFromExplosion(yeet)",
        );
    }
    play_explosion_vfx(ctx, pos, 5.0);
    play_screen_shake(ctx, 0);
    overlay::trigger_flash(1.0, 0.4, 0.1, 0.28, 0.40);
}

unsafe fn effect_random_teleport(ctx: &WorldCtx) {
    if !il2cpp::is_unity_alive(ctx.player) {
        return;
    }
    // If jailed, move jail center or skip teleporting out of jail!
    if st().lock().map(|g| g.jail.is_some()).unwrap_or(false) {
        overlay::show_toast("", "Teleport diblokir (Masih di Penjara!)", 2.0);
        return;
    }

    let Some(a) = il2cpp::api() else { return; };
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let world_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldService");
    let field_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Field");
    let p_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "PlayerCharacter");

    let m_fields = il2cpp::find_method(world_cls, "get_Fields", 0);
    let Some(fields_obj) = il2cpp::invoke(m_fields, ctx.world, &mut [], "World.get_Fields") else {
        return;
    };

    let mut unlocked_centers: Vec<Vec3> = Vec::new();
    if let Some(get_cls) = a.object_get_class {
        let f_cls = get_cls(fields_obj);
        let m_cnt = il2cpp::find_method(f_cls, "get_Count", 0);
        let m_itm = il2cpp::find_method(f_cls, "get_Item", 1);
        let m_unl = il2cpp::find_method(field_cls, "get_IsUnlocked", 0);
        let m_ctr = il2cpp::find_method(field_cls, "GetWorldCenter", 0);

        if !m_cnt.is_null() && !m_itm.is_null() {
            let cnt = il2cpp::invoke(m_cnt, fields_obj, &mut [], "Fields.get_Count")
                .and_then(|o| il2cpp::unbox::<i32>(o))
                .unwrap_or(0);
            for mut idx in 0..cnt {
                if let Some(fld) = il2cpp::invoke(m_itm, fields_obj, &mut [(&mut idx as *mut i32).cast()], "Fields.get_Item") {
                    if !il2cpp::is_unity_alive(fld) {
                        continue;
                    }
                    let is_unl = il2cpp::invoke(m_unl, fld, &mut [], "Field.get_IsUnlocked")
                        .and_then(|o| il2cpp::unbox::<u8>(o))
                        .unwrap_or(0)
                        != 0;
                    if is_unl {
                        if let Some(c_box) = il2cpp::invoke(m_ctr, fld, &mut [], "Field.GetWorldCenter") {
                            if let Some(c) = il2cpp::unbox::<Vec3>(c_box) {
                                unlocked_centers.push(c);
                            }
                        }
                    }
                }
            }
        }
    }

    if unlocked_centers.is_empty() {
        return;
    }
    let mut target = unlocked_centers[fastrand::usize(0..unlocked_centers.len())];
    target.x += fastrand::f32() * 8.0 - 4.0;
    target.z += fastrand::f32() * 8.0 - 4.0;
    target.y += 1.5;

    let m_height = il2cpp::find_method(world_cls, "TryGetTerrainHeight", 2);
    let mut h: f32 = target.y;
    if let Some(ok) = il2cpp::invoke(
        m_height,
        ptr::null_mut(),
        &mut [(&mut target as *mut Vec3).cast(), (&mut h as *mut f32).cast()],
        "TryGetTerrainHeight(tp)",
    ) {
        if il2cpp::unbox::<u8>(ok).unwrap_or(0) != 0 {
            target.y = h + 0.8;
        }
    }

    let m_tp = il2cpp::find_method_sig(p_cls, "Teleport", &["Vector3"]);
    il2cpp::invoke(m_tp, ctx.player, &mut [(&mut target as *mut Vec3).cast()], "PlayerCharacter.Teleport");
    overlay::trigger_flash(0.55, 0.25, 1.0, 0.28, 0.35);
}

unsafe fn effect_tax_coins(ctx: &WorldCtx) {
    if ctx.inventory.is_null() {
        return;
    }
    let coins_stat = il2cpp::get_field_ptr(ctx.inventory, "Coins");
    let current = get_stat_value(coins_stat);
    if current <= 0.0 {
        return;
    }
    let pct = (settings::get().tax_percent.clamp(1, 95) as f64) / 100.0;
    let tax = (current * pct).round() as i64;
    let amt = tax.max(50).min(current.floor() as i64);
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let inv_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Inventory");
    invoke_number_method(ctx.inventory, inv_cls, "RemoveMoney", amt);
    overlay::trigger_flash(0.95, 0.2, 0.2, 0.20, 0.30);
}

unsafe fn for_each_robot(ctx: &WorldCtx, mut cb: impl FnMut(Il2CppObject)) {
    let Some(a) = il2cpp::api() else { return; };
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let world_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldService");
    let m_robots = il2cpp::find_method(world_cls, "get_Robots", 0);
    let Some(robots_obj) = il2cpp::invoke(m_robots, ctx.world, &mut [], "World.get_Robots") else {
        return;
    };
    let Some(get_cls) = a.object_get_class else { return; };
    let r_cls = get_cls(robots_obj);
    let m_cnt = il2cpp::find_method(r_cls, "get_Count", 0);
    let m_itm = il2cpp::find_method(r_cls, "get_Item", 1);
    if m_cnt.is_null() || m_itm.is_null() {
        return;
    }
    let cnt = il2cpp::invoke(m_cnt, robots_obj, &mut [], "Robots.get_Count")
        .and_then(|o| il2cpp::unbox::<i32>(o))
        .unwrap_or(0);
    for mut i in 0..cnt {
        if let Some(bot) = il2cpp::invoke(m_itm, robots_obj, &mut [(&mut i as *mut i32).cast()], "Robots.get_Item") {
            if il2cpp::is_unity_alive(bot) {
                cb(bot);
            }
        }
    }
}

unsafe fn effect_angry_robots(ctx: &WorldCtx) {
    extend_timer("angry_robots", 12.0, 30.0);
    if let Ok(mut g) = st().lock() {
        g.angry_robots_active = true;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let bot_cls = il2cpp::find_class(ac, "QuadrillionCarrots.AI", "Robot");
    let m_angry = il2cpp::find_method(bot_cls, "set_IsAngry", 1);
    let m_sad = il2cpp::find_method(bot_cls, "PlaySadAnimation", 0);
    let m_expr = il2cpp::find_method_sig(bot_cls, "SetExpression", &["RobotFaceExpression", "Single"]);

    for_each_robot(ctx, |bot| {
        let mut angry_b: u8 = 1;
        il2cpp::invoke(m_angry, bot, &mut [(&mut angry_b as *mut u8).cast()], "Robot.set_IsAngry");
        let mut expr: i32 = 4; // Angry
        let mut dur: f32 = 12.0;
        il2cpp::invoke(
            m_expr,
            bot,
            &mut [(&mut expr as *mut i32).cast(), (&mut dur as *mut f32).cast()],
            "Robot.SetExpression",
        );
        il2cpp::invoke(m_sad, bot, &mut [], "Robot.PlaySadAnimation");
    });
}

unsafe fn calm_all_robots(ctx: &WorldCtx) {
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let bot_cls = il2cpp::find_class(ac, "QuadrillionCarrots.AI", "Robot");
    let m_angry = il2cpp::find_method(bot_cls, "set_IsAngry", 1);
    let m_calm = il2cpp::find_method(bot_cls, "CalmDown", 0);
    for_each_robot(ctx, |bot| {
        let mut angry_b: u8 = 0;
        il2cpp::invoke(m_angry, bot, &mut [(&mut angry_b as *mut u8).cast()], "Robot.set_IsAngry(false)");
        il2cpp::invoke(m_calm, bot, &mut [], "Robot.CalmDown");
    });
}

unsafe fn effect_screen_blackout(ctx: &WorldCtx) {
    let dur = (settings::get().flashbang_duration_sec.clamp(1, 15)) as f32;
    extend_timer("screen_blackout", dur, 20.0);
    overlay::trigger_flashbang(dur);
    play_screen_shake(ctx, 0);
}

unsafe fn effect_force_close(ctx: &WorldCtx) {
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let world_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldService");
    let game_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Game");

    // Try SaveAsync(default) cleanly
    let m_save = il2cpp::find_method(world_cls, "SaveAsync", 1);
    if !m_save.is_null() {
        let mut cancel_token: usize = 0;
        il2cpp::invoke(
            m_save,
            ctx.world,
            &mut [(&mut cancel_token as *mut usize).cast()],
            "World.SaveAsync",
        );
    }

    // Spawn auto-relaunch helper so streamer doesn't have to manually reopen
    if let Ok(exe) = std::env::current_exe() {
        let exe_str = exe.to_string_lossy().replace('\'', "''");
        let dir_str = exe
            .parent()
            .map(|p| p.to_string_lossy().replace('\'', "''"))
            .unwrap_or_default();
        let ps_cmd = format!(
            "Start-Sleep -Seconds 3; Start-Process -FilePath '{exe_str}' -WorkingDirectory '{dir_str}'"
        );
        let _ = Command::new("powershell")
            .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &ps_cmd])
            .spawn();
    }

    let m_quit = il2cpp::find_method(game_cls, "Quit", 0);
    il2cpp::invoke(m_quit, ptr::null_mut(), &mut [], "Game.Quit");
}

// ---- Progress Control ----

unsafe fn effect_clear_current_field(ctx: &WorldCtx) {
    if ctx.carrots.is_null() {
        return;
    }
    effect_instant_sell_bag(ctx);

    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let field_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Field");
    let col_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "CarrotManagerCollection");
    let tool = get_active_tool(ctx);

    let player_pos = get_player_pos(ctx);
    let mut center = player_pos;
    if il2cpp::is_unity_alive(ctx.active_field) {
        let m_ctr = il2cpp::find_method(field_cls, "GetWorldCenter", 0);
        if let Some(c_box) = il2cpp::invoke(m_ctr, ctx.active_field, &mut [], "Field.GetWorldCenter") {
            if let Some(c) = il2cpp::unbox::<Vec3>(c_box) {
                center = c;
            }
        }
    }

    let m_dig = il2cpp::find_method(col_cls, "DigUpInRadius", 7);
    let m_dmg = il2cpp::find_method(col_cls, "DamageAllInRadius", 5);

    let mut points = Vec::with_capacity(10);
    for ox in [-35.0f32, 0.0, 35.0] {
        for oz in [-35.0f32, 0.0, 35.0] {
            points.push(Vec3 {
                x: center.x + ox,
                y: center.y,
                z: center.z + oz,
            });
        }
    }
    points.push(player_pos);

    for mut p in points {
        let mut radius: f32 = 40.0;
        let mut impulse: f32 = 5.0;
        let mut upward: f32 = 8.0;
        let mut torque: f32 = 3.0;
        let mut damage: f32 = 999999.0;
        il2cpp::invoke(
            m_dig,
            ctx.carrots,
            &mut [
                (&mut p as *mut Vec3).cast(),
                (&mut radius as *mut f32).cast(),
                (&mut impulse as *mut f32).cast(),
                (&mut upward as *mut f32).cast(),
                (&mut torque as *mut f32).cast(),
                tool,
                (&mut damage as *mut f32).cast(),
            ],
            "DigUpInRadius(clear_field)",
        );
        let mut collect: u8 = 1;
        il2cpp::invoke(
            m_dmg,
            ctx.carrots,
            &mut [
                (&mut p as *mut Vec3).cast(),
                (&mut radius as *mut f32).cast(),
                (&mut damage as *mut f32).cast(),
                tool,
                (&mut collect as *mut u8).cast(),
            ],
            "DamageAllInRadius(clear_field)",
        );
    }

    effect_instant_sell_bag(ctx);
    play_explosion_vfx(ctx, center, 14.0);
    overlay::trigger_flash(0.3, 1.0, 0.5, 0.30, 0.45);
}

unsafe fn effect_replant_current_field(ctx: &WorldCtx) {
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let world_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldService");
    let m_lost = il2cpp::find_method(world_cls, "ReplantLostCarrots", 0);
    il2cpp::invoke(m_lost, ctx.world, &mut [], "World.ReplantLostCarrots");

    if !ctx.carrots.is_null() {
        let col_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "CarrotManagerCollection");
        let m_loose = il2cpp::find_method(col_cls, "ReplantLooseCarrots", 0);
        il2cpp::invoke(m_loose, ctx.carrots, &mut [], "ReplantLooseCarrots");
    }
    spawn_physical_carrots_at(ctx, 30, 8.0, ptr::null_mut());
    overlay::trigger_flash(0.95, 0.55, 0.15, 0.25, 0.35);
}

unsafe fn param_type_name(method: il2cpp::Il2CppMethodInfo, param_idx: u32) -> String {
    let Some(a) = il2cpp::api() else { return String::new(); };
    if method.is_null() {
        return String::new();
    }
    let pty = (a.method_get_param)(method, param_idx);
    if pty.is_null() {
        return String::new();
    }
    let cptr = (a.type_get_name)(pty);
    if cptr.is_null() {
        return String::new();
    }
    std::ffi::CStr::from_ptr(cptr).to_string_lossy().into_owned()
}

unsafe fn effect_reset_progress(ctx: &WorldCtx) {
    // Clean active mod objects before resetting the world
    let mut stale_jail = 0usize;
    let mut stale_robots = Vec::new();
    if let Ok(mut g) = st().lock() {
        if let Some(j) = g.jail.take() {
            stale_jail = j.root_gc;
        }
        stale_robots.append(&mut g.viewer_robots);
        g.timers.clear();
        g.angry_robots_active = false;
        g.carrot_vision_active = false;
    }
    if stale_jail != 0 {
        destroy_gchandle_go(stale_jail);
    }
    for r in stale_robots {
        destroy_and_unregister_robot(ctx.world, r.robot_gc, r.badge_root_gc);
        free_viewer_robot_handles(r);
    }

    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let mscorlib = il2cpp::find_image("mscorlib.dll");
    let game_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Game");
    let state_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "StateService");
    let wlm_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldLoadMode");
    let enum_cls = il2cpp::find_class(mscorlib, "System", "Enum");

    let Some(state_svc) = il2cpp::invoke(il2cpp::find_method(game_cls, "get_State", 0), ptr::null_mut(), &mut [], "Game.get_State") else {
        logger::warn("[ResetProgress] Game.get_State returned null");
        return;
    };
    if state_svc.is_null() || state_cls.is_null() {
        return;
    }

    let mut load_mode: i32 = 1;
    if !enum_cls.is_null() && !wlm_cls.is_null() {
        let m_parse = il2cpp::find_method_sig(enum_cls, "Parse", &["Type", "String"]);
        let ty = il2cpp::get_type_object(wlm_cls);
        let name_s = il2cpp::new_string("NewGame");
        if let Some(parsed) = il2cpp::invoke(m_parse, ptr::null_mut(), &mut [ty, name_s], "Enum.Parse(WorldLoadMode.NewGame)") {
            if let Some(v) = il2cpp::unbox::<i32>(parsed) {
                load_mode = v;
            }
        }
    }

    let m_load = il2cpp::find_method(state_cls, "LoadGameplay", 2);
    if !m_load.is_null() {
        let p0_name = param_type_name(m_load, 0);
        let p1_name = param_type_name(m_load, 1);
        logger::info(&format!("[ResetProgress] Triggering StateService.LoadGameplay(p0={p0_name}, p1={p1_name}, mode={load_mode})"));
        if p0_name.contains("Boolean") {
            let mut show_intro: u8 = 0;
            il2cpp::invoke(
                m_load,
                state_svc,
                &mut [(&mut show_intro as *mut u8).cast(), (&mut load_mode as *mut i32).cast()],
                "StateService.LoadGameplay(bool, WorldLoadMode)",
            );
        } else if p1_name.contains("Boolean") {
            let mut b: u8 = 0;
            il2cpp::invoke(m_load, state_svc, &mut [(&mut load_mode as *mut i32).cast(), (&mut b as *mut u8).cast()], "StateService.LoadGameplay(WorldLoadMode, bool)");
        } else {
            let mut zero: usize = 0;
            il2cpp::invoke(m_load, state_svc, &mut [(&mut load_mode as *mut i32).cast(), (&mut zero as *mut usize).cast()], "StateService.LoadGameplay(default)");
        }
        overlay::show_toast("", "Reset Progress 100% -> New Game!", 3.0);
        overlay::trigger_flash(1.0, 0.9, 0.4, 0.30, 0.45);
    } else {
        let m_menu = il2cpp::find_method(state_cls, "LoadMenu", 1);
        let mut b: u8 = 0;
        il2cpp::invoke(m_menu, state_svc, &mut [(&mut b as *mut u8).cast()], "StateService.LoadMenu");
        logger::warn("[ResetProgress] LoadGameplay(2) not found; fell back to LoadMenu");
    }
}

unsafe fn clear_managed_collection(obj: Il2CppObject) {
    if obj.is_null() {
        return;
    }
    let Some(get_cls) = il2cpp::api().and_then(|a| a.object_get_class) else {
        return;
    };
    let cls = get_cls(obj);
    if cls.is_null() {
        return;
    }
    let m_clr = il2cpp::find_method(cls, "Clear", 0);
    if !m_clr.is_null() {
        il2cpp::invoke(m_clr, obj, &mut [], "Collection.Clear");
    }
}

unsafe fn reset_all_fields_progress(fields_col: Il2CppObject, field_cls: Il2CppClass) -> usize {
    if fields_col.is_null() || field_cls.is_null() {
        return 0;
    }
    let m_scol = il2cpp::find_method(field_cls, "set_Collected", 1);
    let m_spul = il2cpp::find_method(field_cls, "set_Pulled", 1);
    let m_sstart = il2cpp::find_method(field_cls, "set_HasCollectionStarted", 1);
    let fld_comp = il2cpp::api()
        .map(|a| (a.class_get_field_from_name)(field_cls, c"_isCompleted".as_ptr()))
        .unwrap_or(ptr::null_mut());
    let fld_smooth = il2cpp::api()
        .map(|a| (a.class_get_field_from_name)(field_cls, c"_collectedSmooth".as_ptr()))
        .unwrap_or(ptr::null_mut());

    let mut count = 0usize;
    for field in collect_alive_items(fields_col) {
        let mut zero_i: i32 = 0;
        let mut zero_b: u8 = 0;
        let mut zero_f: f32 = 0.0;
        il2cpp::invoke(m_scol, field, &mut [(&mut zero_i as *mut i32).cast()], "Field.set_Collected(0)");
        il2cpp::invoke(m_spul, field, &mut [(&mut zero_i as *mut i32).cast()], "Field.set_Pulled(0)");
        il2cpp::invoke(m_sstart, field, &mut [(&mut zero_b as *mut u8).cast()], "Field.set_HasCollectionStarted(false)");
        if !fld_comp.is_null() {
            if let Some(a) = il2cpp::api() {
                (a.field_set_value)(field, fld_comp, (&mut zero_b as *mut u8).cast());
            }
        }
        if !fld_smooth.is_null() {
            if let Some(a) = il2cpp::api() {
                (a.field_set_value)(field, fld_smooth, (&mut zero_f as *mut f32).cast());
            }
        }
        count += 1;
    }
    count
}

unsafe fn effect_replant_all_carrots(ctx: &WorldCtx) {
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let world_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldService");
    let field_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Field");
    let col_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "CarrotManagerCollection");
    let burst_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "CarrotManagerBurst");

    // Step A: Cancel in-flight carrot pull/flight animations
    if !ctx.carrots.is_null() && !col_cls.is_null() {
        let m_cancel = il2cpp::find_method(col_cls, "CancelAnimations", 0);
        il2cpp::invoke(m_cancel, ctx.carrots, &mut [], "CarrotManagerCollection.CancelAnimations");
    }

    // Step B: Clear all collected/sold/dug-up carrot records from every CarrotManagerBurst
    let mut items_col: Il2CppObject = ptr::null_mut();
    let mut managers = Vec::new();
    if !ctx.carrots.is_null() && !col_cls.is_null() {
        let m_items = il2cpp::find_method(col_cls, "get_Items", 0);
        if let Some(items) = il2cpp::invoke(m_items, ctx.carrots, &mut [], "CarrotManagerCollection.get_Items") {
            items_col = items;
            managers = collect_alive_items(items);
            for &mgr in &managers {
                for fld_name in [
                    "_collectedCarrots",
                    "_savedDugUpCarrots",
                    "_savedDugUpCarrotsByChunk",
                    "_savedCarrotHealth",
                    "_savedDroppedCarrotsByChunk",
                    "_restoredDugUpCarrots",
                    "_trimmedCandidatesByChunk",
                ] {
                    let c = il2cpp::get_field_ptr(mgr, fld_name);
                    clear_managed_collection(c);
                }
            }
        }
    }

    // Step C: Reset harvest progress across all unlocked/existing fields
    let m_fields = il2cpp::find_method(world_cls, "get_Fields", 0);
    let fields_col = il2cpp::invoke(m_fields, ctx.world, &mut [], "World.get_Fields").unwrap_or(ptr::null_mut());
    let mut field_count = reset_all_fields_progress(fields_col, field_cls);

    // Step D: Regenerate 100% of world carrot chunks cleanly (including previously sold carrots)
    // Verified signature: RegenerateWorld(IReadOnlyList<CarrotManagerBurst>, List<Field>, WorldSave)
    let mut regen_mode = "none";
    let mgr_count = managers.len();
    if !items_col.is_null() && !fields_col.is_null() && !burst_cls.is_null() {
        let m_regen_world = il2cpp::find_method(burst_cls, "RegenerateWorld", 3);
        if !m_regen_world.is_null() {
            if il2cpp::invoke(
                m_regen_world,
                ptr::null_mut(),
                &mut [items_col, fields_col, ptr::null_mut()],
                "CarrotManagerBurst.RegenerateWorld(nullSave)",
            )
            .is_some()
            {
                regen_mode = "RegenerateWorld(nullSave)";
            } else {
                let world_save_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldSave");
                let empty_save = if !world_save_cls.is_null() {
                    if let Some(a) = il2cpp::api() {
                        let s = (a.object_new)(world_save_cls);
                        if !s.is_null() {
                            let m_ctor = il2cpp::find_method(world_save_cls, ".ctor", 0);
                            if !m_ctor.is_null() {
                                il2cpp::invoke(m_ctor, s, &mut [], "WorldSave..ctor");
                            }
                        }
                        s
                    } else {
                        ptr::null_mut()
                    }
                } else {
                    ptr::null_mut()
                };
                if !empty_save.is_null()
                    && il2cpp::invoke(
                        m_regen_world,
                        ptr::null_mut(),
                        &mut [items_col, fields_col, empty_save],
                        "CarrotManagerBurst.RegenerateWorld(emptySave)",
                    )
                    .is_some()
                {
                    regen_mode = "RegenerateWorld(emptySave)";
                }
            }
        }
    }

    if regen_mode == "none" && !burst_cls.is_null() && !managers.is_empty() {
        let m_regen = il2cpp::find_method(burst_cls, "Regenerate", 0);
        let m_ref_p = il2cpp::find_method(burst_cls, "RefreshRenderParams", 0);
        let m_queue = il2cpp::find_method(burst_cls, "QueueStreamChunksAroundTarget", 0);
        for &mgr in &managers {
            il2cpp::invoke(m_regen, mgr, &mut [], "CarrotManagerBurst.Regenerate");
            il2cpp::invoke(m_ref_p, mgr, &mut [], "CarrotManagerBurst.RefreshRenderParams");
            il2cpp::invoke(m_queue, mgr, &mut [], "CarrotManagerBurst.QueueStreamChunksAroundTarget");
        }
        regen_mode = "Regenerate_per_mgr";
    }

    if !ctx.carrots.is_null() && !col_cls.is_null() {
        let m_loose = il2cpp::find_method(col_cls, "ReplantLooseCarrots", 0);
        il2cpp::invoke(m_loose, ctx.carrots, &mut [], "ReplantLooseCarrots(all)");
    }
    let m_lost = il2cpp::find_method(world_cls, "ReplantLostCarrots", 0);
    il2cpp::invoke(m_lost, ctx.world, &mut [], "World.ReplantLostCarrots(all)");

    // Re-zero field progress counters after regeneration so HUD reflects 100% remaining
    let post_fields = reset_all_fields_progress(fields_col, field_cls);
    if post_fields > 0 {
        field_count = post_fields;
    }

    logger::info(&format!(
        "[ReplantAll] Regenerated 100% carrots (method={regen_mode}, managers={mgr_count}, fields={field_count})"
    ));
    play_screen_shake(ctx, 1);
    overlay::show_toast("", "100% Semua Wortel Ditanam Ulang!", 3.2);
    overlay::trigger_flash(0.30, 0.95, 0.45, 0.25, 0.40);
}
