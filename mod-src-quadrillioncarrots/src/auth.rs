use std::collections::HashSet;
use std::ptr;
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use windows_sys::Win32::Networking::WinHttp::{
    WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest, WinHttpQueryDataAvailable,
    WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest, WinHttpSetTimeouts,
    WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_FLAG_SECURE,
};

use crate::il2cpp;
use crate::logger;

// XOR 0x42 encrypted remote whitelist URL (identical to Agiva standard-features.md)
const ENCRYPTED_URL: [u8; 73] = [
    0x2A, 0x36, 0x36, 0x32, 0x31, 0x78, 0x6D, 0x6D, 0x30, 0x23, 0x35, 0x6C, 0x25, 0x2B, 0x36, 0x2A,
    0x37, 0x20, 0x37, 0x31, 0x27, 0x30, 0x21, 0x2D, 0x2C, 0x36, 0x27, 0x2C, 0x36, 0x6C, 0x21, 0x2D,
    0x2F, 0x6D, 0x27, 0x26, 0x23, 0x2F, 0x23, 0x2F, 0x27, 0x20, 0x2D, 0x3B, 0x6D, 0x23, 0x25, 0x2B,
    0x34, 0x23, 0x6F, 0x2F, 0x2D, 0x26, 0x6D, 0x2F, 0x23, 0x2B, 0x2C, 0x6D, 0x35, 0x2A, 0x2B, 0x36,
    0x27, 0x2E, 0x2B, 0x31, 0x36, 0x6C, 0x36, 0x3A, 0x36,
];

#[derive(Clone, Debug, Default)]
pub struct AuthSnapshot {
    pub is_authorized: bool,
    pub has_checked: bool,
    pub username: String,
    pub is_checking: bool,
    pub last_error: Option<String>,
}

static AUTH_STATE: OnceLock<Mutex<AuthSnapshot>> = OnceLock::new();
static WAS_LOCKED: Mutex<bool> = Mutex::new(false);

fn state() -> &'static Mutex<AuthSnapshot> {
    AUTH_STATE.get_or_init(|| Mutex::new(AuthSnapshot::default()))
}

pub fn snapshot() -> AuthSnapshot {
    state().lock().map(|g| g.clone()).unwrap_or_default()
}

pub fn is_authorized() -> bool {
    state().lock().map(|g| g.is_authorized).unwrap_or(false)
}

pub fn is_locked_unauthorized() -> bool {
    state()
        .lock()
        .map(|g| g.has_checked && !g.is_authorized && !g.username.is_empty())
        .unwrap_or(false)
}

fn decode_remote_url() -> String {
    let base: String = ENCRYPTED_URL.iter().map(|b| (b ^ 0x42) as char).collect();
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("{base}?t={ts}")
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn http_get_text(url: &str) -> Result<String, String> {
    let rest = url
        .strip_prefix("https://")
        .ok_or_else(|| "Unsupported scheme".to_string())?;
    let (host, path) = rest
        .split_once('/')
        .map(|(h, p)| (h, format!("/{p}")))
        .unwrap_or((rest, "/".to_string()));

    unsafe {
        let ua = to_wide("AgivaMod/1.0");
        let h_session = WinHttpOpen(ua.as_ptr(), WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, ptr::null(), ptr::null(), 0);
        if h_session.is_null() {
            return Err("WinHttpOpen failed".to_string());
        }
        WinHttpSetTimeouts(h_session, 10000, 10000, 10000, 10000);

        let w_host = to_wide(host);
        let h_conn = WinHttpConnect(h_session, w_host.as_ptr(), 443, 0);
        if h_conn.is_null() {
            WinHttpCloseHandle(h_session);
            return Err("WinHttpConnect failed".to_string());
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
            return Err("WinHttpOpenRequest failed".to_string());
        }

        let ok = WinHttpSendRequest(h_req, ptr::null(), 0, ptr::null_mut(), 0, 0, 0) != 0
            && WinHttpReceiveResponse(h_req, ptr::null_mut()) != 0;
        if !ok {
            WinHttpCloseHandle(h_req);
            WinHttpCloseHandle(h_conn);
            WinHttpCloseHandle(h_session);
            return Err("HTTPS request failed".to_string());
        }

        let mut body = Vec::new();
        loop {
            let mut avail: u32 = 0;
            if WinHttpQueryDataAvailable(h_req, &mut avail) == 0 || avail == 0 {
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
        Ok(String::from_utf8_lossy(&body).into_owned())
    }
}

pub fn check_username_async(raw_username: String) {
    let clean = raw_username.replace('@', "").trim().to_lowercase();
    if clean.is_empty() {
        if let Ok(mut g) = state().lock() {
            g.username.clear();
            g.is_authorized = false;
            g.has_checked = false;
            g.is_checking = false;
            g.last_error = None;
        }
        return;
    }

    if let Ok(mut g) = state().lock() {
        g.username = clean.clone();
        g.is_checking = true;
        g.is_authorized = false;
        g.last_error = None;
    }

    std::thread::spawn(move || {
        let url = decode_remote_url();
        match http_get_text(&url) {
            Ok(content) => {
                let mut set = HashSet::new();
                for line in content.lines() {
                    let entry = line.replace('@', "").trim().to_lowercase();
                    if !entry.is_empty() {
                        set.insert(entry);
                    }
                }
                let authorized = set.contains(&clean);
                if authorized {
                    logger::info(&format!("[Auth] Account '@{clean}' verified via server whitelist."));
                } else {
                    logger::warn(&format!("[Auth] UNREGISTERED ACCOUNT '@{clean}'! Gameplay & Mod locked."));
                }
                if let Ok(mut g) = state().lock() {
                    if g.username == clean {
                        g.is_authorized = authorized;
                        g.has_checked = true;
                        g.is_checking = false;
                        g.last_error = None;
                    }
                }
            }
            Err(err) => {
                logger::error(&format!("[Auth] Failed to verify whitelist from server: {err}"));
                if let Ok(mut g) = state().lock() {
                    if g.username == clean {
                        g.is_authorized = false;
                        g.has_checked = true;
                        g.is_checking = false;
                        g.last_error = Some(err);
                    }
                }
            }
        }
    });
}

pub unsafe fn enforce_lock_on_main_thread() {
    let locked = is_locked_unauthorized();
    let mut prev = WAS_LOCKED.lock().unwrap();
    if locked {
        set_time_scale(0.0);
        set_cursor(0, true);
        *prev = true;
    } else if *prev {
        set_time_scale(1.0);
        *prev = false;
    }
}

unsafe fn set_time_scale(mut scale: f32) {
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let time_cls = il2cpp::find_class(core, "UnityEngine", "Time");
    let m = il2cpp::find_method(time_cls, "set_timeScale", 1);
    let mut args = [(&mut scale as *mut f32).cast()];
    il2cpp::invoke(m, ptr::null_mut(), &mut args, "Time.set_timeScale");
}

unsafe fn set_cursor(mut lock_mode: i32, visible: bool) {
    let core = il2cpp::find_image("UnityEngine.CoreModule.dll");
    let cursor_cls = il2cpp::find_class(core, "UnityEngine", "Cursor");
    let m_lock = il2cpp::find_method(cursor_cls, "set_lockState", 1);
    let m_vis = il2cpp::find_method(cursor_cls, "set_visible", 1);
    let mut args1 = [(&mut lock_mode as *mut i32).cast()];
    il2cpp::invoke(m_lock, ptr::null_mut(), &mut args1, "Cursor.set_lockState");
    let mut vis_byte: u8 = if visible { 1 } else { 0 };
    let mut args2 = [(&mut vis_byte as *mut u8).cast()];
    il2cpp::invoke(m_vis, ptr::null_mut(), &mut args2, "Cursor.set_visible");
}
