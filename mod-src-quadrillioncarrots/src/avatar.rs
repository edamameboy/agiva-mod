use std::collections::HashMap;
use std::ptr;
use std::sync::{Mutex, OnceLock};

use windows_sys::Win32::Networking::WinHttp::{
    WinHttpAddRequestHeaders, WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest,
    WinHttpQueryDataAvailable, WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest,
    WinHttpSetTimeouts, WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_ADDREQ_FLAG_ADD,
    WINHTTP_FLAG_SECURE,
};

use crate::il2cpp::{self, Color, Il2CppObject, Rect, Vec2, Vec4};

#[derive(Clone)]
enum CacheEntry {
    Pending,
    Ready(Vec<u8>),
    Failed,
}

static CACHE: OnceLock<Mutex<HashMap<String, CacheEntry>>> = OnceLock::new();

fn cache() -> &'static Mutex<HashMap<String, CacheEntry>> {
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn request_avatar(url: &str) {
    let clean = url.trim();
    if clean.is_empty() || !clean.starts_with("https://") {
        return;
    }
    {
        let Ok(mut map) = cache().lock() else { return; };
        if map.contains_key(clean) {
            return;
        }
        map.insert(clean.to_string(), CacheEntry::Pending);
    }

    let url_owned = clean.to_string();
    std::thread::spawn(move || {
        let entry = match http_get_bytes(&url_owned) {
            Ok(bytes) if !bytes.is_empty() => CacheEntry::Ready(bytes),
            _ => CacheEntry::Failed,
        };
        if let Ok(mut map) = cache().lock() {
            map.insert(url_owned, entry);
        }
    });
}

/// Returns Some(bytes) if ready, Some(empty) if failed/not applicable, or None if still downloading.
pub fn poll_avatar_bytes(url: &str) -> Option<Vec<u8>> {
    let clean = url.trim();
    if clean.is_empty() || !clean.starts_with("https://") {
        return Some(Vec::new());
    }
    let Ok(map) = cache().lock() else { return Some(Vec::new()); };
    match map.get(clean) {
        Some(CacheEntry::Ready(b)) => Some(b.clone()),
        Some(CacheEntry::Failed) => Some(Vec::new()),
        Some(CacheEntry::Pending) => None,
        None => Some(Vec::new()),
    }
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn http_get_bytes(url: &str) -> Result<Vec<u8>, ()> {
    let rest = url.strip_prefix("https://").ok_or(())?;
    let (host_port, path) = rest
        .split_once('/')
        .map(|(h, p)| (h, format!("/{p}")))
        .unwrap_or((rest, "/".to_string()));
    let host = host_port.split(':').next().unwrap_or(host_port);

    unsafe {
        let ua = to_wide("Mozilla/5.0 AgivaMod/1.0");
        let h_session = WinHttpOpen(
            ua.as_ptr(),
            WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
            ptr::null(),
            ptr::null(),
            0,
        );
        if h_session.is_null() {
            return Err(());
        }
        WinHttpSetTimeouts(h_session, 8000, 8000, 8000, 8000);

        let w_host = to_wide(host);
        let h_conn = WinHttpConnect(h_session, w_host.as_ptr(), 443, 0);
        if h_conn.is_null() {
            WinHttpCloseHandle(h_session);
            return Err(());
        }

        let w_verb = to_wide("GET");
        let w_path = to_wide(&path);
        let h_req = WinHttpOpenRequest(
            h_conn,
            w_verb.as_ptr(),
            w_path.as_ptr(),
            ptr::null(),
            ptr::null(),
            ptr::null(),
            WINHTTP_FLAG_SECURE,
        );
        if h_req.is_null() {
            WinHttpCloseHandle(h_conn);
            WinHttpCloseHandle(h_session);
            return Err(());
        }

        let accept_hdr = to_wide("Accept: image/jpeg, image/png;q=0.9\r\n");
        WinHttpAddRequestHeaders(
            h_req,
            accept_hdr.as_ptr(),
            (accept_hdr.len() - 1) as u32,
            WINHTTP_ADDREQ_FLAG_ADD,
        );

        let ok = WinHttpSendRequest(h_req, ptr::null(), 0, ptr::null_mut(), 0, 0, 0) != 0
            && WinHttpReceiveResponse(h_req, ptr::null_mut()) != 0;
        if !ok {
            WinHttpCloseHandle(h_req);
            WinHttpCloseHandle(h_conn);
            WinHttpCloseHandle(h_session);
            return Err(());
        }

        let mut body = Vec::new();
        loop {
            let mut avail: u32 = 0;
            if WinHttpQueryDataAvailable(h_req, &mut avail) == 0 || avail == 0 {
                break;
            }
            if body.len() + (avail as usize) > 512 * 1024 {
                break;
            }
            let mut buf = vec![0u8; avail as usize];
            let mut read: u32 = 0;
            if WinHttpReadData(h_req, buf.as_mut_ptr().cast(), avail, &mut read) == 0 || read == 0 {
                break;
            }
            body.extend_from_slice(&buf[..read as usize]);
        }

        WinHttpCloseHandle(h_req);
        WinHttpCloseHandle(h_conn);
        WinHttpCloseHandle(h_session);
        Ok(body)
    }
}

/// Builds a 64x64 circular Sprite with crisp cream-white ring border.
/// If `raw_bytes` decodes via Unity ImageConversion.LoadImage, masks the viewer photo into the circle.
/// Otherwise builds a clean circular badge with `fallback_accent`.
pub unsafe fn build_circular_avatar_sprite(raw_bytes: Option<&[u8]>, fallback_accent: Color) -> Il2CppObject {
    let Some(a) = il2cpp::api() else { return ptr::null_mut(); };
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let img_conv = il2cpp::find_image("UnityEngine.ImageConversionModule.dll");
    let mscorlib = il2cpp::find_image("mscorlib.dll");

    let tex_cls = il2cpp::find_class(core, "UnityEngine", "Texture2D");
    let tex_base = il2cpp::find_class(core, "UnityEngine", "Texture");
    let sprite_cls = il2cpp::find_class(core, "UnityEngine", "Sprite");
    let conv_cls = il2cpp::find_class(img_conv, "UnityEngine", "ImageConversion");
    let byte_cls = il2cpp::find_class(mscorlib, "System", "Byte");

    if tex_cls.is_null() || sprite_cls.is_null() {
        return ptr::null_mut();
    }

    // Attempt to decode downloaded bytes into a temporary Texture2D
    let mut src_tex: Il2CppObject = ptr::null_mut();
    if let Some(bytes) = raw_bytes {
        if !bytes.is_empty() && !conv_cls.is_null() && !byte_cls.is_null() {
            let tmp = (a.object_new)(tex_cls);
            if !tmp.is_null() {
                let mut tw: i32 = 2;
                let mut th: i32 = 2;
                il2cpp::invoke(
                    il2cpp::find_method(tex_cls, ".ctor", 2),
                    tmp,
                    &mut [(&mut tw as *mut i32).cast(), (&mut th as *mut i32).cast()],
                    "Texture2D..ctor(tmp)",
                );
                let byte_arr = (a.array_new)(byte_cls, bytes.len());
                if !byte_arr.is_null() {
                    let reported = (a.array_length)(byte_arr) as usize;
                    let max_len = ptr::read_unaligned((byte_arr as *const u8).add(24) as *const usize);
                    if reported == bytes.len() && max_len == bytes.len() {
                        let dst = (byte_arr as *mut u8).add(32);
                        ptr::copy_nonoverlapping(bytes.as_ptr(), dst, bytes.len());
                        let m_load = il2cpp::find_method(conv_cls, "LoadImage", 3);
                        let mut non_read: u8 = 0;
                        if let Some(res) = il2cpp::invoke(
                            m_load,
                            ptr::null_mut(),
                            &mut [tmp, byte_arr, (&mut non_read as *mut u8).cast()],
                            "ImageConversion.LoadImage",
                        ) {
                            if il2cpp::unbox::<u8>(res).unwrap_or(0) != 0 {
                                src_tex = tmp;
                            }
                        }
                    }
                }
            }
        }
    }

    let size: i32 = 64;
    let out_tex = (a.object_new)(tex_cls);
    if out_tex.is_null() {
        return ptr::null_mut();
    }
    let mut ow = size;
    let mut oh = size;
    il2cpp::invoke(
        il2cpp::find_method(tex_cls, ".ctor", 2),
        out_tex,
        &mut [(&mut ow as *mut i32).cast(), (&mut oh as *mut i32).cast()],
        "Texture2D..ctor(avatar)",
    );
    if !tex_base.is_null() {
        let mut wrap: i32 = 1; // Clamp
        let mut filter: i32 = 1; // Bilinear
        il2cpp::invoke(il2cpp::find_method(tex_base, "set_wrapMode", 1), out_tex, &mut [(&mut wrap as *mut i32).cast()], "set_wrapMode");
        il2cpp::invoke(il2cpp::find_method(tex_base, "set_filterMode", 1), out_tex, &mut [(&mut filter as *mut i32).cast()], "set_filterMode");
    }

    let m_set_px = il2cpp::find_method(tex_cls, "SetPixel", 3);
    let m_get_bilin = il2cpp::find_method(tex_cls, "GetPixelBilinear", 2);
    let has_src = il2cpp::is_unity_alive(src_tex) && !m_get_bilin.is_null();

    let center = (size as f32) * 0.5;
    let outer_r = 30.0f32;
    let ring_r = 26.5f32;
    let border_col = Color { r: 0.96, g: 0.97, b: 0.88, a: 1.0 };

    for y in 0..size {
        let dy = (y as f32 + 0.5) - center;
        let mut v = (y as f32 + 0.5) / (size as f32);
        for x in 0..size {
            let dx = (x as f32 + 0.5) - center;
            let dist = (dx * dx + dy * dy).sqrt();
            let alpha = (outer_r + 0.7 - dist).clamp(0.0, 1.0);

            let mut col = if alpha <= 0.001 {
                Color { r: 0.0, g: 0.0, b: 0.0, a: 0.0 }
            } else if dist >= ring_r {
                Color {
                    r: border_col.r,
                    g: border_col.g,
                    b: border_col.b,
                    a: alpha,
                }
            } else if has_src {
                let mut u = (x as f32 + 0.5) / (size as f32);
                let mut sampled = il2cpp::invoke(
                    m_get_bilin,
                    src_tex,
                    &mut [(&mut u as *mut f32).cast(), (&mut v as *mut f32).cast()],
                    "GetPixelBilinear",
                )
                .and_then(|o| il2cpp::unbox::<Color>(o))
                .unwrap_or(fallback_accent);
                sampled.a = alpha;
                sampled
            } else {
                // Soft subtle highlight gradient on fallback badge
                let lift = (1.0 - (dist / ring_r) * 0.18).clamp(0.75, 1.05);
                Color {
                    r: (fallback_accent.r * lift).min(1.0),
                    g: (fallback_accent.g * lift).min(1.0),
                    b: (fallback_accent.b * lift).min(1.0),
                    a: alpha,
                }
            };

            let mut px = x;
            let mut py = y;
            il2cpp::invoke(
                m_set_px,
                out_tex,
                &mut [
                    (&mut px as *mut i32).cast(),
                    (&mut py as *mut i32).cast(),
                    (&mut col as *mut Color).cast(),
                ],
                "Texture2D.SetPixel(avatar)",
            );
        }
    }

    let mut um: u8 = 0;
    let mut nlr: u8 = 1;
    il2cpp::invoke(
        il2cpp::find_method(tex_cls, "Apply", 2),
        out_tex,
        &mut [(&mut um as *mut u8).cast(), (&mut nlr as *mut u8).cast()],
        "Texture2D.Apply(avatar)",
    );

    // Destroy temporary decoded texture to avoid leaking texture memory
    if !src_tex.is_null() {
        let obj_cls = il2cpp::find_class(core, "UnityEngine", "Object");
        let m_dest = il2cpp::find_method(obj_cls, "Destroy", 1);
        il2cpp::invoke(m_dest, ptr::null_mut(), &mut [src_tex], "Object.Destroy(tmp_avatar)");
    }

    let mut rect = Rect { x: 0.0, y: 0.0, width: size as f32, height: size as f32 };
    let mut pivot = Vec2 { x: 0.5, y: 0.5 };
    let mut ppu: f32 = 100.0;
    let mut extrude: u32 = 0;
    let mut mesh_type: i32 = 0;
    let mut border = Vec4::default();
    il2cpp::invoke(
        il2cpp::find_method(sprite_cls, "Create", 7),
        ptr::null_mut(),
        &mut [
            out_tex,
            (&mut rect as *mut Rect).cast(),
            (&mut pivot as *mut Vec2).cast(),
            (&mut ppu as *mut f32).cast(),
            (&mut extrude as *mut u32).cast(),
            (&mut mesh_type as *mut i32).cast(),
            (&mut border as *mut Vec4).cast(),
        ],
        "Sprite.Create(avatar)",
    )
    .unwrap_or(ptr::null_mut())
}
