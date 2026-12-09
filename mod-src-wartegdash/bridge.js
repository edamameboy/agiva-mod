// mod-src-wartegdash/bridge.js — WS-to-ZimaOS Companion Bridge for WartegDash
// Forwards full ws-mod payloads (including data.comment for `join [username]` and data.count for 250-like progress) to ZimaOS Relay (:7036)
'use strict';

const WebSocket = require('../node_modules/ws');

const WS_URL = process.env.AGIVA_WS_URL || 'ws://127.0.0.1:7827';
const RELAY_URL = (process.env.RELAY_URL || 'http://192.168.18.50:7036/trigger_effect').replace(/\/+$/, '');
const BRIDGE_TOKEN = process.env.BRIDGE_TOKEN || 'agiva_warteg_prod_2026';

const ENCRYPTED_WHITELIST_URL = [
  0x2A, 0x36, 0x36, 0x32, 0x31, 0x78, 0x6D, 0x6D, 0x30, 0x23, 0x35, 0x6C, 0x25, 0x2B, 0x36, 0x2A,
  0x37, 0x20, 0x37, 0x31, 0x27, 0x30, 0x21, 0x2D, 0x2C, 0x36, 0x27, 0x2C, 0x36, 0x6C, 0x21, 0x2D,
  0x2F, 0x6D, 0x27, 0x26, 0x23, 0x2F, 0x23, 0x2F, 0x27, 0x20, 0x2D, 0x3B, 0x6D, 0x23, 0x25, 0x2B,
  0x34, 0x23, 0x6F, 0x2F, 0x2D, 0x26, 0x6D, 0x2F, 0x23, 0x2B, 0x2C, 0x6D, 0x35, 0x2A, 0x2B, 0x36,
  0x27, 0x2E, 0x2B, 0x31, 0x36, 0x6C, 0x36, 0x3A, 0x36
];

let streamerUsername = '';
let isAuthorized = false;
let hasChecked = false;
let ws = null;

function normalize(s) {
  return String(s || '').replace(/@/g, '').trim().toLowerCase();
}

function decodeWhitelistUrl() {
  const base = ENCRYPTED_WHITELIST_URL.map((b) => String.fromCharCode(b ^ 0x42)).join('');
  return `${base}?t=${Math.floor(Date.now() / 1000)}`;
}

async function postRelay(payload) {
  try {
    const res = await fetch(RELAY_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        supertoken: BRIDGE_TOKEN
      },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      console.warn(`[WartegBridge] Relay HTTP ${res.status}: ${txt}`);
    }
  } catch (err) {
    console.warn('[WartegBridge] Relay unreachable:', err.message);
  }
}

async function verifyAuth(rawUsername) {
  streamerUsername = normalize(rawUsername);
  if (!streamerUsername) {
    isAuthorized = false;
    hasChecked = false;
    await postRelay({ command: '__agiva_sync', effect: 'waiting', username: '' });
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(decodeWhitelistUrl(), { signal: controller.signal }).finally(() => clearTimeout(timer));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const txt = await res.text();
    const entries = new Set(txt.split(/\r?\n/).map(normalize).filter(Boolean));
    hasChecked = true;
    isAuthorized = entries.has(streamerUsername);
    if (isAuthorized) {
      console.log(`[WartegBridge] @${streamerUsername} VERIFIED.`);
    } else {
      console.warn(`[WartegBridge] @${streamerUsername} belum terdaftar! Hubungi @mameboii di TikTok.`);
    }
  } catch (err) {
    hasChecked = true;
    isAuthorized = false;
    console.warn(`[WartegBridge] Auth check gagal (${err.message}). Fail-secure LOCK.`);
  }

  await postRelay({
    command: '__agiva_sync',
    effect: isAuthorized ? 'authorized' : 'locked',
    username: streamerUsername
  });
}

setInterval(() => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    postRelay({
      command: '__agiva_sync',
      effect: isAuthorized ? 'authorized' : (hasChecked ? 'locked' : 'waiting'),
      username: streamerUsername
    });
  }
}, 2500).unref();

function connect() {
  ws = new WebSocket(WS_URL);

  ws.on('open', () => {
    console.log(`[WartegBridge] Connected to Agiva Mod WS (${WS_URL})`);
    ws.send(JSON.stringify({ type: 'hello', client: 'game-mod', gameId: 'WartegDash' }));
  });

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'auth') {
      await verifyAuth(msg.username || '');
      return;
    }

    if (msg.type === 'effect') {
      if (!isAuthorized) {
        console.warn(`[WartegBridge] Dropped '${msg.effectId}' (not authorized).`);
        return;
      }
      const data = msg.data || {};
      const coins = Math.max(1, Number(data.coins ?? msg.coins ?? 1) || 1);
      await postRelay({
        command: msg.effectId,
        effect: String(coins),
        username: msg.user || 'Viewer',
        coins,
        label: msg.label || msg.effectId,
        comment: data.comment || '',
        likeCount: Number(data.count || 0),
        streamerUsername
      });
    }
  });

  ws.on('close', () => {
    console.log('[WartegBridge] WS disconnected, reconnecting in 3s...');
    setTimeout(connect, 3000);
  });

  ws.on('error', (err) => {
    console.warn('[WartegBridge] WS error:', err.message);
  });
}

connect();
