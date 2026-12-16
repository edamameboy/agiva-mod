use std::ptr;
use std::sync::{Mutex, OnceLock};

use crate::il2cpp::{self, Il2CppClass, Il2CppObject, Vec2};
use crate::logger;
use crate::settings;

struct HudLayoutState {
    layout_accum: f32,
    scan_accum: f32,
    last_compact: bool,
    last_width: i32,
    logged_once: bool,
    logged_hud_diag: bool,
    logged_active_texts: bool,
    hud_gcs: Vec<usize>,
    counter_card_gc: usize,
    counter_txt_gc: usize,
}

impl Default for HudLayoutState {
    fn default() -> Self {
        Self {
            layout_accum: 0.5,
            scan_accum: 0.25,
            last_compact: false,
            last_width: -1,
            logged_once: false,
            logged_hud_diag: false,
            logged_active_texts: false,
            hud_gcs: Vec::new(),
            counter_card_gc: 0,
            counter_txt_gc: 0,
        }
    }
}

static STATE: OnceLock<Mutex<HudLayoutState>> = OnceLock::new();

fn st() -> &'static Mutex<HudLayoutState> {
    STATE.get_or_init(|| Mutex::new(HudLayoutState::default()))
}

unsafe fn object_type_name(obj: Il2CppObject) -> String {
    if obj.is_null() {
        return "null".to_string();
    }
    let Some(a) = il2cpp::api() else {
        return "unknown".to_string();
    };
    let Some(get_cls) = a.object_get_class else {
        return "unknown".to_string();
    };
    let cls = get_cls(obj);
    if cls.is_null() {
        return "unknown".to_string();
    }
    let ty = (a.class_get_type)(cls);
    if ty.is_null() {
        return "unknown".to_string();
    }
    let cptr = (a.type_get_name)(ty);
    if cptr.is_null() {
        return "unknown".to_string();
    }
    std::ffi::CStr::from_ptr(cptr).to_string_lossy().into_owned()
}

unsafe fn find_objects_of_type(klass: Il2CppClass, limit: usize) -> Vec<Il2CppObject> {
    let mut out = Vec::new();
    let Some(a) = il2cpp::api() else { return out; };
    if klass.is_null() {
        return out;
    }
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let res_cls = il2cpp::find_class(core, "UnityEngine", "Resources");
    let ty = il2cpp::get_type_object(klass);
    let m_all = il2cpp::find_method_sig(res_cls, "FindObjectsOfTypeAll", &["Type"]);
    if ty.is_null() || m_all.is_null() {
        return out;
    }
    let Some(arr) = il2cpp::invoke(m_all, ptr::null_mut(), &mut [ty], "Resources.FindObjectsOfTypeAll") else {
        return out;
    };
    if arr.is_null() {
        return out;
    }
    let len = (a.array_length)(arr) as usize;
    let max_len_at_24 = ptr::read_unaligned((arr as *const u8).add(24) as *const usize);
    if len == 0 || len != max_len_at_24 {
        return out;
    }
    let ptrs = (arr as *const u8).add(32) as *const Il2CppObject;
    for i in 0..len.min(limit) {
        let obj = ptr::read_unaligned(ptrs.add(i));
        if il2cpp::is_unity_alive(obj) {
            out.push(obj);
        }
    }
    out
}

unsafe fn get_game_object(obj: Il2CppObject) -> Il2CppObject {
    if !il2cpp::is_unity_alive(obj) {
        return ptr::null_mut();
    }
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let go_cls = il2cpp::find_class(core, "UnityEngine", "GameObject");
    let comp_cls = il2cpp::find_class(core, "UnityEngine", "Component");
    let runtime_cls = il2cpp::api().and_then(|a| a.object_get_class).map(|f| f(obj)).unwrap_or(ptr::null_mut());
    if !go_cls.is_null() && runtime_cls == go_cls {
        return obj;
    }
    il2cpp::invoke(il2cpp::find_method(comp_cls, "get_gameObject", 0), obj, &mut [], "Comp.get_gameObject")
        .filter(|o| il2cpp::is_unity_alive(*o))
        .unwrap_or(ptr::null_mut())
}

unsafe fn get_rect_transform(obj: Il2CppObject) -> Il2CppObject {
    if !il2cpp::is_unity_alive(obj) {
        return ptr::null_mut();
    }
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let go_cls = il2cpp::find_class(core, "UnityEngine", "GameObject");
    let comp_cls = il2cpp::find_class(core, "UnityEngine", "Component");
    let runtime_cls = il2cpp::api().and_then(|a| a.object_get_class).map(|f| f(obj)).unwrap_or(ptr::null_mut());
    let rt = if !go_cls.is_null() && runtime_cls == go_cls {
        il2cpp::invoke(il2cpp::find_method(go_cls, "get_transform", 0), obj, &mut [], "GO.get_transform")
            .unwrap_or(ptr::null_mut())
    } else {
        il2cpp::invoke(il2cpp::find_method(comp_cls, "get_transform", 0), obj, &mut [], "Comp.get_transform")
            .unwrap_or(ptr::null_mut())
    };
    if il2cpp::is_unity_alive(rt) { rt } else { ptr::null_mut() }
}

unsafe fn is_go_active_self(go: Il2CppObject) -> bool {
    if !il2cpp::is_unity_alive(go) {
        return false;
    }
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let go_cls = il2cpp::find_class(core, "UnityEngine", "GameObject");
    il2cpp::invoke(il2cpp::find_method(go_cls, "get_activeSelf", 0), go, &mut [], "GO.get_activeSelf")
        .and_then(|o| il2cpp::unbox::<u8>(o))
        .unwrap_or(0)
        != 0
}

unsafe fn is_object_active_in_hierarchy(obj: Il2CppObject) -> bool {
    let go = get_game_object(obj);
    if !il2cpp::is_unity_alive(go) {
        return false;
    }
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let go_cls = il2cpp::find_class(core, "UnityEngine", "GameObject");
    il2cpp::invoke(il2cpp::find_method(go_cls, "get_activeInHierarchy", 0), go, &mut [], "GO.get_activeInHierarchy")
        .and_then(|o| il2cpp::unbox::<u8>(o))
        .unwrap_or(0)
        != 0
}

unsafe fn set_go_active(obj: Il2CppObject, active: bool) {
    let go = get_game_object(obj);
    if !il2cpp::is_unity_alive(go) {
        return;
    }
    if is_go_active_self(go) == active {
        return;
    }
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let go_cls = il2cpp::find_class(core, "UnityEngine", "GameObject");
    let mut b: u8 = if active { 1 } else { 0 };
    il2cpp::invoke(il2cpp::find_method(go_cls, "SetActive", 1), go, &mut [(&mut b as *mut u8).cast()], "GO.SetActive");
}

unsafe fn set_top_center_rect(rt: Il2CppObject, y: f32) {
    if !il2cpp::is_unity_alive(rt) {
        return;
    }
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let rect_cls = il2cpp::find_class(core, "UnityEngine", "RectTransform");
    if rect_cls.is_null() {
        return;
    }
    let mut anchor = Vec2 { x: 0.5, y: 1.0 };
    let mut pos = Vec2 { x: 0.0, y };
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_anchorMin", 1), rt, &mut [(&mut anchor as *mut Vec2).cast()], "RT.set_anchorMin");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_anchorMax", 1), rt, &mut [(&mut anchor as *mut Vec2).cast()], "RT.set_anchorMax");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_pivot", 1), rt, &mut [(&mut anchor as *mut Vec2).cast()], "RT.set_pivot");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_anchoredPosition", 1), rt, &mut [(&mut pos as *mut Vec2).cast()], "RT.set_anchoredPosition");
}

unsafe fn center_rect_x(rt: Il2CppObject) {
    if !il2cpp::is_unity_alive(rt) {
        return;
    }
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let rect_cls = il2cpp::find_class(core, "UnityEngine", "RectTransform");
    if rect_cls.is_null() {
        return;
    }
    let mut min = il2cpp::invoke(il2cpp::find_method(rect_cls, "get_anchorMin", 0), rt, &mut [], "RT.get_anchorMin")
        .and_then(|o| il2cpp::unbox::<Vec2>(o))
        .unwrap_or(Vec2 { x: 0.5, y: 1.0 });
    let mut max = il2cpp::invoke(il2cpp::find_method(rect_cls, "get_anchorMax", 0), rt, &mut [], "RT.get_anchorMax")
        .and_then(|o| il2cpp::unbox::<Vec2>(o))
        .unwrap_or(Vec2 { x: 0.5, y: 1.0 });
    let mut piv = il2cpp::invoke(il2cpp::find_method(rect_cls, "get_pivot", 0), rt, &mut [], "RT.get_pivot")
        .and_then(|o| il2cpp::unbox::<Vec2>(o))
        .unwrap_or(Vec2 { x: 0.5, y: 1.0 });
    let mut ap = il2cpp::invoke(il2cpp::find_method(rect_cls, "get_anchoredPosition", 0), rt, &mut [], "RT.get_anchoredPosition")
        .and_then(|o| il2cpp::unbox::<Vec2>(o))
        .unwrap_or_default();

    min.x = 0.5;
    max.x = 0.5;
    piv.x = 0.5;
    ap.x = 0.0;
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_anchorMin", 1), rt, &mut [(&mut min as *mut Vec2).cast()], "RT.set_anchorMin(cx)");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_anchorMax", 1), rt, &mut [(&mut max as *mut Vec2).cast()], "RT.set_anchorMax(cx)");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_pivot", 1), rt, &mut [(&mut piv as *mut Vec2).cast()], "RT.set_pivot(cx)");
    il2cpp::invoke(il2cpp::find_method(rect_cls, "set_anchoredPosition", 1), rt, &mut [(&mut ap as *mut Vec2).cast()], "RT.set_anchoredPosition(cx)");
}

unsafe fn get_direct_children(tr: Il2CppObject) -> Vec<Il2CppObject> {
    let mut children = Vec::new();
    if !il2cpp::is_unity_alive(tr) {
        return children;
    }
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let tr_cls = il2cpp::find_class(core, "UnityEngine", "Transform");
    let m_cnt = il2cpp::find_method(tr_cls, "get_childCount", 0);
    let m_child = il2cpp::find_method(tr_cls, "GetChild", 1);
    if m_cnt.is_null() || m_child.is_null() {
        return children;
    }
    let cnt = il2cpp::invoke(m_cnt, tr, &mut [], "Transform.get_childCount")
        .and_then(|o| il2cpp::unbox::<i32>(o))
        .unwrap_or(0);
    for mut i in 0..cnt.min(32) {
        if let Some(child_tr) = il2cpp::invoke(m_child, tr, &mut [(&mut i as *mut i32).cast()], "Transform.GetChild") {
            if il2cpp::is_unity_alive(child_tr) {
                children.push(child_tr);
            }
        }
    }
    children
}

unsafe fn collect_components_recursive(
    tr: Il2CppObject,
    comp_cls: Il2CppClass,
    out: &mut Vec<Il2CppObject>,
    depth: usize,
) {
    if depth > 8 || out.len() >= 48 || !il2cpp::is_unity_alive(tr) || comp_cls.is_null() {
        return;
    }
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let comp_base = il2cpp::find_class(core, "UnityEngine", "Component");
    let ty = il2cpp::get_type_object(comp_cls);

    if !ty.is_null() && !comp_base.is_null() {
        let m_get = il2cpp::find_method_sig(comp_base, "GetComponent", &["Type"]);
        if let Some(comp) = il2cpp::invoke(m_get, tr, &mut [ty], "Transform.GetComponent") {
            if il2cpp::is_unity_alive(comp) {
                out.push(comp);
            }
        }
    }

    for child_tr in get_direct_children(tr) {
        collect_components_recursive(child_tr, comp_cls, out, depth + 1);
    }
}

unsafe fn get_active_field_fallback() -> Il2CppObject {
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let game_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Game");
    let world_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "WorldService");
    let Some(world) = il2cpp::invoke(il2cpp::find_method(game_cls, "get_World", 0), ptr::null_mut(), &mut [], "Game.get_World") else {
        return ptr::null_mut();
    };
    if !il2cpp::is_unity_alive(world) {
        return ptr::null_mut();
    }
    il2cpp::invoke(il2cpp::find_method(world_cls, "get_ActiveField", 0), world, &mut [], "World.get_ActiveField")
        .filter(|o| il2cpp::is_unity_alive(*o))
        .unwrap_or(ptr::null_mut())
}

unsafe fn free_gc_vec(gcs: Vec<usize>) {
    if let Some(a) = il2cpp::api() {
        for gc in gcs {
            if gc != 0 {
                (a.gchandle_free)(gc);
            }
        }
    }
}

unsafe fn free_gc(gc: usize) {
    if gc != 0 {
        if let Some(a) = il2cpp::api() {
            (a.gchandle_free)(gc);
        }
    }
}

unsafe fn refresh_cached_hud_handles() -> Vec<Il2CppObject> {
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let hud_cls = il2cpp::find_class(ac, "QuadrillionCarrots.UI", "HUDScreen");
    let huds = find_objects_of_type(hud_cls, 8);
    let new_hud_gcs: Vec<usize> = huds.iter().map(|&o| il2cpp::make_gchandle(o)).collect();

    let old_h = if let Ok(mut g) = st().lock() {
        std::mem::replace(&mut g.hud_gcs, new_hud_gcs)
    } else {
        Vec::new()
    };
    free_gc_vec(old_h);
    huds
}

unsafe fn read_cached_hud_handles() -> Vec<Il2CppObject> {
    let Some(a) = il2cpp::api() else {
        return Vec::new();
    };
    let Ok(g) = st().lock() else {
        return Vec::new();
    };
    g.hud_gcs
        .iter()
        .filter_map(|&gc| {
            let obj = (a.gchandle_get_target)(gc);
            if il2cpp::is_unity_alive(obj) { Some(obj) } else { None }
        })
        .collect()
}

unsafe fn center_layout_group(tr: Il2CppObject) {
    if !il2cpp::is_unity_alive(tr) {
        return;
    }
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let ui_img = il2cpp::find_image("UnityEngine.UI.dll");
    let comp_base = il2cpp::find_class(core, "UnityEngine", "Component");
    let lg_cls = il2cpp::find_class(ui_img, "UnityEngine.UI", "HorizontalOrVerticalLayoutGroup");
    let lg_base = il2cpp::find_class(ui_img, "UnityEngine.UI", "LayoutGroup");
    if comp_base.is_null() || lg_cls.is_null() {
        return;
    }
    let ty = il2cpp::get_type_object(lg_cls);
    let m_get = il2cpp::find_method_sig(comp_base, "GetComponent", &["Type"]);
    if let Some(lg) = il2cpp::invoke(m_get, tr, &mut [ty], "Transform.GetComponent(LayoutGroup)") {
        if il2cpp::is_unity_alive(lg) && !lg_base.is_null() {
            let m_align = il2cpp::find_method(lg_base, "set_childAlignment", 1);
            let mut upper_center: i32 = 1; // TextAnchor.UpperCenter
            il2cpp::invoke(m_align, lg, &mut [(&mut upper_center as *mut i32).cast()], "LayoutGroup.set_childAlignment");
        }
    }
}

unsafe fn rewrite_card_counter(card_tr: Il2CppObject, fallback_field: Il2CppObject) {
    if !il2cpp::is_unity_alive(card_tr) {
        return;
    }
    let ac = il2cpp::find_image("Assembly-CSharp.dll");
    let elem_cls = il2cpp::find_class(ac, "QuadrillionCarrots.UI", "FieldProgressElement");
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let comp_base = il2cpp::find_class(core, "UnityEngine", "Component");

    let mut bound_field = ptr::null_mut();
    if !elem_cls.is_null() && !comp_base.is_null() {
        let elem_ty = il2cpp::get_type_object(elem_cls);
        let m_get = il2cpp::find_method_sig(comp_base, "GetComponent", &["Type"]);
        if let Some(elem) = il2cpp::invoke(m_get, card_tr, &mut [elem_ty], "Card.GetComponent(FieldProgressElement)") {
            if il2cpp::is_unity_alive(elem) {
                bound_field = il2cpp::get_field_ptr(elem, "_field");
            }
        }
    }

    let field = if il2cpp::is_unity_alive(bound_field) {
        bound_field
    } else {
        fallback_field
    };
    if !il2cpp::is_unity_alive(field) {
        return;
    }

    let field_cls = il2cpp::find_class(ac, "QuadrillionCarrots", "Field");
    let total = il2cpp::invoke(il2cpp::find_method(field_cls, "get_Total", 0), field, &mut [], "Field.get_Total")
        .and_then(|o| il2cpp::unbox::<i32>(o))
        .unwrap_or(0);
    let collected = il2cpp::invoke(il2cpp::find_method(field_cls, "get_Collected", 0), field, &mut [], "Field.get_Collected")
        .and_then(|o| il2cpp::unbox::<i32>(o))
        .unwrap_or(0);
    if total <= 0 {
        return;
    }

    let remaining = (total - collected).max(0);
    let mut ratio = (remaining as f32 / total as f32).clamp(0.0, 1.0);
    let desired_counter = format!("{remaining}");

    let tmp_img = il2cpp::find_image("Unity.TextMeshPro.dll");
    let tmp_base_cls = il2cpp::find_class(tmp_img, "TMPro", "TMP_Text");
    if !tmp_base_cls.is_null() {
        let m_get_txt = il2cpp::find_method(tmp_base_cls, "get_text", 0);
        let m_set_txt = il2cpp::find_method(tmp_base_cls, "set_text", 1);

        let cached_txt = {
            let (card_gc, txt_gc) = st()
                .lock()
                .map(|g| (g.counter_card_gc, g.counter_txt_gc))
                .unwrap_or((0, 0));
            let same_card = card_gc != 0
                && il2cpp::api()
                    .map(|a| (a.gchandle_get_target)(card_gc) == card_tr)
                    .unwrap_or(false);
            if same_card && txt_gc != 0 {
                il2cpp::api()
                    .map(|a| (a.gchandle_get_target)(txt_gc))
                    .filter(|o| il2cpp::is_unity_alive(*o) && is_object_active_in_hierarchy(*o))
            } else {
                None
            }
        };

        let target_txt = if let Some(t) = cached_txt {
            Some(t)
        } else {
            let mut texts = Vec::new();
            collect_components_recursive(card_tr, tmp_base_cls, &mut texts, 0);
            let mut found: Option<Il2CppObject> = None;
            let mut logged_vals = Vec::new();

            for txt in texts {
                if !is_object_active_in_hierarchy(txt) {
                    continue;
                }
                let Some(cur_obj) = il2cpp::invoke(m_get_txt, txt, &mut [], "TMP.get_text") else {
                    continue;
                };
                let cur = il2cpp::read_string(cur_obj);
                let trimmed = cur.trim();
                logged_vals.push(trimmed.to_string());

                if found.is_none()
                    && trimmed.contains('/')
                    && trimmed.chars().any(|c| c.is_ascii_digit())
                    && !trimmed.contains('%')
                    && !trimmed.contains('+')
                {
                    found = Some(txt);
                }
            }

            if !logged_vals.is_empty() {
                let should_log = st()
                    .lock()
                    .map(|mut g| {
                        let first = !g.logged_active_texts;
                        g.logged_active_texts = true;
                        first
                    })
                    .unwrap_or(false);
                if should_log {
                    logger::info(&format!(
                        "[HUD] Active card TMP_Text labels: {:?} (matched_counter={})",
                        logged_vals,
                        found.is_some()
                    ));
                }
            }

            if let Some(t) = found {
                let new_card_gc = il2cpp::make_gchandle(card_tr);
                let new_txt_gc = il2cpp::make_gchandle(t);
                let (old_card_gc, old_txt_gc) = st()
                    .lock()
                    .map(|mut g| {
                        (
                            std::mem::replace(&mut g.counter_card_gc, new_card_gc),
                            std::mem::replace(&mut g.counter_txt_gc, new_txt_gc),
                        )
                    })
                    .unwrap_or((0, 0));
                free_gc(old_card_gc);
                free_gc(old_txt_gc);
            }
            found
        };

        if let Some(txt) = target_txt {
            let cur = il2cpp::invoke(m_get_txt, txt, &mut [], "TMP.get_text(cached)")
                .map(|o| il2cpp::read_string(o))
                .unwrap_or_default();
            if cur.trim() != desired_counter {
                let s = il2cpp::new_string(&desired_counter);
                il2cpp::invoke(m_set_txt, txt, &mut [s], "TMP.set_text(sisa)");
            }
        }
    }

    let ui_img = il2cpp::find_image("UnityEngine.UI.dll");
    let slider_cls = il2cpp::find_class(ui_img, "UnityEngine.UI", "Slider");
    let mut sliders = Vec::new();
    collect_components_recursive(card_tr, slider_cls, &mut sliders, 0);
    if !sliders.is_empty() {
        let m_norm = il2cpp::find_method(slider_cls, "set_normalizedValue", 1);
        let m_val = il2cpp::find_method(slider_cls, "set_value", 1);
        for sld in sliders {
            let mut r = ratio;
            if !m_norm.is_null() {
                il2cpp::invoke(m_norm, sld, &mut [(&mut r as *mut f32).cast()], "Slider.set_normalizedValue");
            } else if !m_val.is_null() {
                il2cpp::invoke(m_val, sld, &mut [(&mut r as *mut f32).cast()], "Slider.set_value");
            }
        }
    } else {
        let image_cls = il2cpp::find_class(ui_img, "UnityEngine.UI", "Image");
        let mut imgs = Vec::new();
        collect_components_recursive(card_tr, image_cls, &mut imgs, 0);
        let m_get_ty = il2cpp::find_method(image_cls, "get_type", 0);
        let m_set_fill = il2cpp::find_method(image_cls, "set_fillAmount", 1);
        if !m_get_ty.is_null() && !m_set_fill.is_null() {
            for img in imgs {
                let ty = il2cpp::invoke(m_get_ty, img, &mut [], "Image.get_type")
                    .and_then(|o| il2cpp::unbox::<i32>(o))
                    .unwrap_or(0);
                if ty == 3 {
                    il2cpp::invoke(m_set_fill, img, &mut [(&mut ratio as *mut f32).cast()], "Image.set_fillAmount");
                }
            }
        }
    }
}

unsafe fn arrange_location_hud(hud: Il2CppObject, fallback_field: Il2CppObject) {
    if !is_object_active_in_hierarchy(hud) {
        return;
    }
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let tr_cls = il2cpp::find_class(core, "UnityEngine", "Transform");

    let active_obj = il2cpp::get_field_ptr(hud, "_activeField");
    let content_obj = il2cpp::get_field_ptr(hud, "_fieldProgressContent");

    let active_type = object_type_name(active_obj);
    let content_type = object_type_name(content_obj);

    let active_is_ui = !active_obj.is_null()
        && il2cpp::is_unity_alive(active_obj)
        && active_type != "QuadrillionCarrots.Field";
    let active_tr = if active_is_ui {
        get_rect_transform(active_obj)
    } else {
        ptr::null_mut()
    };
    let content_tr = get_rect_transform(content_obj);

    let active_parent = if il2cpp::is_unity_alive(active_tr) {
        il2cpp::invoke(il2cpp::find_method(tr_cls, "get_parent", 0), active_tr, &mut [], "Transform.get_parent")
            .unwrap_or(ptr::null_mut())
    } else {
        ptr::null_mut()
    };
    let active_inside_content =
        il2cpp::is_unity_alive(active_tr) && il2cpp::is_unity_alive(content_tr) && active_parent == content_tr;

    let children = get_direct_children(content_tr);
    let case_label = if il2cpp::is_unity_alive(active_tr) && !active_inside_content {
        "A"
    } else {
        "B"
    };

    let should_diag = st()
        .lock()
        .map(|mut g| {
            let f = !g.logged_hud_diag;
            g.logged_hud_diag = true;
            f
        })
        .unwrap_or(false);
    if should_diag {
        logger::info(&format!(
            "[HUD:Diag] case={case_label} _activeField={active_type} _fieldProgressContent={content_type} content_children={}",
            children.len()
        ));
    }

    if case_label == "A" {
        set_go_active(active_tr, true);
        set_top_center_rect(active_tr, -14.0);
        for child_tr in children {
            set_go_active(child_tr, false);
        }
        rewrite_card_counter(active_tr, fallback_field);
    } else if il2cpp::is_unity_alive(content_tr) {
        set_go_active(content_tr, true);
        set_top_center_rect(content_tr, -14.0);
        center_layout_group(content_tr);

        let keep_tr = if active_inside_content {
            Some(active_tr)
        } else {
            children.first().copied()
        };

        for child_tr in children {
            if Some(child_tr) == keep_tr {
                set_go_active(child_tr, true);
                center_rect_x(child_tr);
                rewrite_card_counter(child_tr, fallback_field);
            } else {
                set_go_active(child_tr, false);
            }
        }
    }
}

/// Constrains HUDScreen horizontally into 9:16 safe-zone, keeps only 1 centered Location Info card at top, and rewrites Carrots counter to remaining carrots.
pub unsafe fn tick(dt: f32) {
    let s = settings::get();
    let (should_apply_layout, should_rescan) = {
        let Ok(mut g) = st().lock() else { return; };
        g.layout_accum += dt;
        g.scan_accum += dt;
        let changed = g.last_compact != s.hud_compact_9x16 || g.last_width != s.hud_safe_width;
        let apply = if changed || g.layout_accum >= 0.5 {
            g.layout_accum = 0.0;
            g.last_compact = s.hud_compact_9x16;
            g.last_width = s.hud_safe_width;
            true
        } else {
            false
        };
        let rescan = if g.scan_accum >= 0.25 {
            g.scan_accum = 0.0;
            true
        } else {
            false
        };
        (apply, rescan)
    };

    let huds = if should_rescan || should_apply_layout {
        refresh_cached_hud_handles()
    } else {
        read_cached_hud_handles()
    };

    if should_apply_layout && !huds.is_empty() {
        let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
        let rect_cls = il2cpp::find_class(core, "UnityEngine", "RectTransform");
        if !rect_cls.is_null() {
            let m_min = il2cpp::find_method(rect_cls, "set_anchorMin", 1);
            let m_max = il2cpp::find_method(rect_cls, "set_anchorMax", 1);
            let m_omin = il2cpp::find_method(rect_cls, "set_offsetMin", 1);
            let m_omax = il2cpp::find_method(rect_cls, "set_offsetMax", 1);

            let (inset_x, max_x) = if s.hud_compact_9x16 {
                let frac = (s.hud_safe_width as f32 / 1920.0).clamp(0.3125, 1.0);
                let inset = (1.0 - frac) * 0.5;
                (inset, 1.0 - inset)
            } else {
                (0.0, 1.0)
            };

            let mut patched_any = false;
            for &hud in &huds {
                if let Some(rt) = Some(get_rect_transform(hud)).filter(|o| il2cpp::is_unity_alive(*o)) {
                    let mut amin = Vec2 { x: inset_x, y: 0.0 };
                    let mut amax = Vec2 { x: max_x, y: 1.0 };
                    let mut zero = Vec2 { x: 0.0, y: 0.0 };
                    il2cpp::invoke(m_min, rt, &mut [(&mut amin as *mut Vec2).cast()], "HUDScreen.set_anchorMin");
                    il2cpp::invoke(m_max, rt, &mut [(&mut amax as *mut Vec2).cast()], "HUDScreen.set_anchorMax");
                    il2cpp::invoke(m_omin, rt, &mut [(&mut zero as *mut Vec2).cast()], "HUDScreen.set_offsetMin");
                    il2cpp::invoke(m_omax, rt, &mut [(&mut zero as *mut Vec2).cast()], "HUDScreen.set_offsetMax");
                    patched_any = true;
                }
            }

            if patched_any {
                if let Ok(mut g) = st().lock() {
                    if !g.logged_once {
                        g.logged_once = true;
                        logger::info(&format!(
                            "[HUD] Applied compact centered 9:16 layout (enabled={}, width={}px)",
                            s.hud_compact_9x16, s.hud_safe_width
                        ));
                    }
                }
            }
        }
    }

    if !huds.is_empty() {
        let fallback_field = get_active_field_fallback();
        for &hud in &huds {
            arrange_location_hud(hud, fallback_field);
        }
    }
}
