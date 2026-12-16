use std::collections::VecDeque;
use std::io::{self, Read, Write};
use std::net::TcpStream;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Value};

use crate::auth;
use crate::logger;

#[derive(Clone, Debug)]
pub struct PendingEffect {
    pub effect_id: String,
    pub label: String,
    pub user: String,
    pub coins: i32,
    pub avatar_url: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WsStatus {
    Connecting,
    Connected,
    Disconnected,
}

static QUEUE: OnceLock<Mutex<VecDeque<PendingEffect>>> = OnceLock::new();
static STATUS: OnceLock<Mutex<WsStatus>> = OnceLock::new();

fn queue() -> &'static Mutex<VecDeque<PendingEffect>> {
    QUEUE.get_or_init(|| Mutex::new(VecDeque::new()))
}

fn status_lock() -> &'static Mutex<WsStatus> {
    STATUS.get_or_init(|| Mutex::new(WsStatus::Disconnected))
}

pub fn get_status() -> WsStatus {
    status_lock().lock().map(|g| g.clone()).unwrap_or(WsStatus::Disconnected)
}

pub fn drain_effects() -> Vec<PendingEffect> {
    if let Ok(mut q) = queue().lock() {
        q.drain(..).collect()
    } else {
        Vec::new()
    }
}

pub fn start_worker() {
    std::thread::spawn(|| loop {
        if let Ok(mut s) = status_lock().lock() {
            *s = WsStatus::Connecting;
        }

        match connect_ws("127.0.0.1:7827") {
            Ok(mut stream) => {
                logger::info("[WS] Connected to agiva-mod bridge at ws://127.0.0.1:7827");
                if let Ok(mut s) = status_lock().lock() {
                    *s = WsStatus::Connected;
                }
                let hello = json!({
                    "type": "hello",
                    "client": "game-mod",
                    "gameId": "QuadrillionCarrots"
                });
                let _ = ws_send_frame(&mut stream, 0x1, hello.to_string().as_bytes());

                let mut frag_buf: Vec<u8> = Vec::new();
                loop {
                    match ws_read_frame(&mut stream) {
                        Ok((fin, opcode, payload)) => match opcode {
                            0x1 => {
                                if fin {
                                    if let Ok(txt) = std::str::from_utf8(&payload) {
                                        handle_message(txt);
                                    }
                                } else {
                                    frag_buf.clear();
                                    frag_buf.extend_from_slice(&payload);
                                }
                            }
                            0x0 => {
                                frag_buf.extend_from_slice(&payload);
                                if fin {
                                    if let Ok(txt) = std::str::from_utf8(&frag_buf) {
                                        handle_message(txt);
                                    }
                                    frag_buf.clear();
                                }
                            }
                            0x8 => {
                                logger::warn("[WS] Connection closed by bridge");
                                let _ = ws_send_frame(&mut stream, 0x8, &[]);
                                break;
                            }
                            0x9 => {
                                let _ = ws_send_frame(&mut stream, 0xA, &payload);
                            }
                            _ => {}
                        },
                        Err(e) => {
                            logger::warn(&format!("[WS] Read error: {e}"));
                            break;
                        }
                    }
                }
            }
            Err(e) => {
                logger::warn(&format!("[WS] Connect failed: {e}"));
            }
        }

        if let Ok(mut s) = status_lock().lock() {
            *s = WsStatus::Disconnected;
        }
        std::thread::sleep(Duration::from_secs(3));
    });
}

fn connect_ws(addr: &str) -> io::Result<TcpStream> {
    let mut stream = TcpStream::connect(addr)?;
    stream.set_read_timeout(None)?;
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;

    let mut key_bytes = [0u8; 16];
    for b in key_bytes.iter_mut() {
        *b = fastrand::u8(..);
    }
    let key_b64 = STANDARD.encode(key_bytes);
    let req = format!(
        "GET / HTTP/1.1\r\n\
         Host: {addr}\r\n\
         Upgrade: websocket\r\n\
         Connection: Upgrade\r\n\
         Sec-WebSocket-Key: {key_b64}\r\n\
         Sec-WebSocket-Version: 13\r\n\r\n"
    );
    stream.write_all(req.as_bytes())?;
    stream.flush()?;

    let mut hdr = Vec::with_capacity(512);
    let mut byte = [0u8; 1];
    while hdr.len() < 8192 {
        stream.read_exact(&mut byte)?;
        hdr.push(byte[0]);
        if hdr.ends_with(b"\r\n\r\n") {
            break;
        }
    }
    let hdr_str = String::from_utf8_lossy(&hdr);
    let first_line = hdr_str.lines().next().unwrap_or("");
    if !first_line.contains("101") {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("Bad WebSocket handshake: {first_line}"),
        ));
    }
    Ok(stream)
}

fn ws_send_frame(stream: &mut TcpStream, opcode: u8, payload: &[u8]) -> io::Result<()> {
    let mut frame = Vec::with_capacity(14 + payload.len());
    frame.push(0x80 | (opcode & 0x0F));

    let len = payload.len();
    if len < 126 {
        frame.push(0x80 | (len as u8));
    } else if len <= 65535 {
        frame.push(0x80 | 126);
        frame.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        frame.push(0x80 | 127);
        frame.extend_from_slice(&(len as u64).to_be_bytes());
    }

    let mask = [
        fastrand::u8(..),
        fastrand::u8(..),
        fastrand::u8(..),
        fastrand::u8(..),
    ];
    frame.extend_from_slice(&mask);
    for (i, &b) in payload.iter().enumerate() {
        frame.push(b ^ mask[i & 3]);
    }

    stream.write_all(&frame)?;
    stream.flush()
}

fn ws_read_frame(stream: &mut TcpStream) -> io::Result<(bool, u8, Vec<u8>)> {
    let mut h = [0u8; 2];
    stream.read_exact(&mut h)?;
    let fin = (h[0] & 0x80) != 0;
    let opcode = h[0] & 0x0F;
    let masked = (h[1] & 0x80) != 0;
    let mut len = (h[1] & 0x7F) as u64;

    if len == 126 {
        let mut ext = [0u8; 2];
        stream.read_exact(&mut ext)?;
        len = u16::from_be_bytes(ext) as u64;
    } else if len == 127 {
        let mut ext = [0u8; 8];
        stream.read_exact(&mut ext)?;
        len = u64::from_be_bytes(ext);
    }

    if len > 4 * 1024 * 1024 {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "Frame too large"));
    }

    let mut mask = [0u8; 4];
    if masked {
        stream.read_exact(&mut mask)?;
    }

    let mut payload = vec![0u8; len as usize];
    if len > 0 {
        stream.read_exact(&mut payload)?;
        if masked {
            for (i, b) in payload.iter_mut().enumerate() {
                *b ^= mask[i & 3];
            }
        }
    }
    Ok((fin, opcode, payload))
}

fn handle_message(raw: &str) {
    let Ok(val) = serde_json::from_str::<Value>(raw) else {
        return;
    };
    let msg_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
    match msg_type {
        "welcome" => {
            logger::info("[WS] Received welcome from agiva-mod bridge");
        }
        "auth" => {
            let username = val
                .get("username")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            logger::info(&format!("[WS] Received auth event for '{username}'"));
            auth::check_username_async(username);
        }
        "effect" => {
            if !auth::is_authorized() {
                logger::warn("[WS] Dropped effect because account is not authorized");
                return;
            }
            let effect_id = val
                .get("effectId")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if effect_id.is_empty() {
                return;
            }
            let label = val
                .get("label")
                .and_then(|v| v.as_str())
                .unwrap_or(&effect_id)
                .to_string();
            let user = val
                .get("user")
                .and_then(|v| v.as_str())
                .unwrap_or("Penonton")
                .to_string();
            let coins = val
                .pointer("/data/coins")
                .and_then(|v| v.as_i64())
                .or_else(|| val.get("coins").and_then(|v| v.as_i64()))
                .unwrap_or(1)
                .max(1) as i32;
            let avatar_url = val
                .pointer("/data/avatar")
                .and_then(|v| v.as_str())
                .or_else(|| val.get("avatar").and_then(|v| v.as_str()))
                .or_else(|| val.pointer("/data/profilePictureUrl").and_then(|v| v.as_str()))
                .or_else(|| val.get("profilePictureUrl").and_then(|v| v.as_str()))
                .unwrap_or("")
                .trim()
                .to_string();

            if let Ok(mut q) = queue().lock() {
                if q.len() < 128 {
                    q.push_back(PendingEffect {
                        effect_id,
                        label,
                        user,
                        coins,
                        avatar_url,
                    });
                }
            }
        }
        _ => {}
    }
}
