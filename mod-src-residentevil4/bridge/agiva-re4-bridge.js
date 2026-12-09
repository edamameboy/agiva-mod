'use strict';

/**
 * Agiva RE4 Companion Bridge (WebSocket ws-mod -> REFramework HttpBridge.dll)
 * Connects to agiva-mod at ws://127.0.0.1:7827, verifies TikTok streamer against
 * the remote XOR 0x42 whitelist, and forwards authorized effects & auth/status sync
 * to http://127.0.0.1:8082/trigger_effect.
 */

const http = require('http');
const https = require('https');
const path = require('path');

const AGIVA_WS_URL = process.env.AGIVA_WS_URL || 'ws://127.0.0.1:7827';
const RE4_HTTP_URL = process.env.RE4_HTTP_URL || 'http://localhost:8082/trigger_effect';
const RE4_TOKEN = process.env.RE4_TOKEN || 'agiva_re4_prod_2026';
const GAME_ID = 'ResidentEvil4';
const RECONNECT_MS = 3000;
const HEARTBEAT_MS = 2500;
const WHITELIST_TIMEOUT_MS = 10000;

// XOR 0x42 encrypted remote whitelist URL (same sequence as AgivaBallPickerMod / PaintTheTown)
const ENCRYPTED_WHITELIST_URL = [
  0x2A, 0x36, 0x36, 0x32, 0x31, 0x78, 0x6D, 0x6D, 0x30, 0x23, 0x35, 0x6C, 0x25, 0x2B, 0x36, 0x2A,
  0x37, 0x20, 0x37, 0x31, 0x27, 0x30, 0x21, 0x2D, 0x2C, 0x36, 0x27, 0x2C, 0x36, 0x6C, 0x21, 0x2D,
  0x2F, 0x6D, 0x27, 0x26, 0x23, 0x2F, 0x23, 0x2F, 0x27, 0x20, 0x2D, 0x3B, 0x6D, 0x23, 0x25, 0x2B,
  0x34, 0x23, 0x6F, 0x2F, 0x2D, 0x26, 0x6D, 0x2F, 0x23, 0x2B, 0x2C, 0x6D, 0x35, 0x2A, 0x2B, 0x36,
  0x27, 0x2E, 0x2B, 0x31, 0x36, 0x6C, 0x36, 0x3A, 0x36
];

function getWebSocketImpl() {
  if (typeof globalThis.WebSocket === 'function') {
    return { Ctor: globalThis.WebSocket, isNative: true };
  }
  const fallbackPaths = [
    'ws',
    path.resolve(__dirname, '..', '..', 'node_modules', 'ws')
  ];
  for (const p of fallbackPaths) {
    try {
      return { Ctor: require(p), isNative: false };
    } catch (_) {
      // try next
    }
  }
  throw new Error('No WebSocket implementation found (Node >= 22 global WebSocket or ws package required).');
}

function decodeWhitelistUrl() {
  const base = ENCRYPTED_WHITELIST_URL.map((b) => String.fromCharCode(b ^ 0x42)).join('');
  return `${base}?t=${Math.floor(Date.now() / 1000)}`;
}

function normalizeUsername(raw) {
  return String(raw || '').replace(/@/g, '').trim().toLowerCase();
}

function httpGetText(urlStr, timeoutMs) {
  if (typeof globalThis.fetch === 'function') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return globalThis.fetch(urlStr, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        return res.text();
      })
      .finally(() => clearTimeout(timer));
  }

  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const client = u.protocol === 'https:' ? https : http;
    const req = client.get(u, { timeout: timeoutMs }, (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve(data));
    });
    req.on('timeout', () => {
      req.destroy(new Error('Whitelist fetch timeout'));
    });
    req.on('error', reject);
  });
}

function postJsonToRe4(urlStr, payloadObj, token) {
  const body = JSON.stringify(payloadObj);
  if (typeof globalThis.fetch === 'function') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    return globalThis.fetch(urlStr, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'supertoken': token
      },
      body,
      signal: controller.signal
    })
      .then(async (res) => {
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          throw new Error(`HTTP ${res.status}${text ? `: ${text}` : ''}`);
        }
        return true;
      })
      .finally(() => clearTimeout(timer));
  }

  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const client = u.protocol === 'https:' ? https : http;
    const req = client.request({
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      method: 'POST',
      timeout: 3000,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'supertoken': token
      }
    }, (res) => {
      res.resume();
      if (res.statusCode >= 200 && res.statusCode < 300) {
        resolve(true);
      } else {
        reject(new Error(`HTTP ${res.statusCode}`));
      }
    });
    req.on('timeout', () => req.destroy(new Error('RE4 HTTP timeout')));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function buildCandidateUrls(primaryUrl) {
  const list = [primaryUrl];
  try {
    const u = new URL(primaryUrl);
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') {
      const portPart = u.port ? `:${u.port}` : '';
      const pq = `${u.pathname}${u.search}`;
      for (const h of ['localhost', '[::1]', '127.0.0.1']) {
        const cand = `${u.protocol}//${h}${portPart}${pq}`;
        if (!list.includes(cand)) list.push(cand);
      }
    }
  } catch (_) {}
  return list;
}

class AgivaRe4Bridge {
  constructor() {
    this.ws = null;
    this.wsConnected = false;
    this.re4Connected = null; // null = unknown, true/false for transition logging
    this.activeHttpUrl = null;
    this.candidateHttpUrls = buildCandidateUrls(RE4_HTTP_URL);
    this.lastHttpErrorMsg = '';
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    this.stopped = false;

    this.isAuthorized = false;
    this.hasChecked = false;
    this.isLocked = false;
    this.lastUsername = '';
    this.authRequestSeq = 0;

    this.wsImpl = getWebSocketImpl();
  }

  start() {
    console.log('====================================================');
    console.log(' Agiva RE4 Remake Companion Bridge');
    console.log(` WS Bridge : ${AGIVA_WS_URL}`);
    console.log(` RE4 HTTP  : ${RE4_HTTP_URL}`);
    console.log('====================================================');

    this.connectWs();
    this.heartbeatTimer = setInterval(() => {
      this.syncStateToRe4().catch(() => {});
    }, HEARTBEAT_MS);
  }

  stop() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.ws) {
      try { this.ws.close(); } catch (_) {}
      this.ws = null;
    }
  }

  getSyncEffectState() {
    if (this.isLocked) return 'locked';
    if (this.isAuthorized) return 'authorized';
    return 'waiting';
  }

  async sendToRe4(payload, logErrors = false) {
    // HttpBridge.dll requires both "command" and "effect" as non-null strings
    const safePayload = {
      ...payload,
      command: String(payload.command || ''),
      effect: String(payload.effect !== undefined && payload.effect !== null ? payload.effect : '')
    };

    const tryUrls = [];
    if (this.activeHttpUrl) tryUrls.push(this.activeHttpUrl);
    for (const u of this.candidateHttpUrls) {
      if (!tryUrls.includes(u)) tryUrls.push(u);
    }

    let hadConnRefused = false;
    for (const targetUrl of tryUrls) {
      try {
        await postJsonToRe4(targetUrl, safePayload, RE4_TOKEN);
        this.activeHttpUrl = targetUrl;
        this.lastHttpErrorMsg = '';
        if (this.re4Connected !== true) {
          this.re4Connected = true;
          console.log(`[RE4] Connected to REFramework HttpBridge (${targetUrl}).`);
        }
        return true;
      } catch (err) {
        const code = err?.cause?.code || err?.code || '';
        const isConnRefused = code === 'ECONNREFUSED' || String(err.message).includes('fetch failed') || String(err.message).includes('ECONNREFUSED');
        if (isConnRefused) {
          hadConnRefused = true;
          if (this.activeHttpUrl === targetUrl) this.activeHttpUrl = null;
          continue;
        }
        if (logErrors || this.lastHttpErrorMsg !== err.message) {
          this.lastHttpErrorMsg = err.message;
          console.error(`[RE4] HTTP forward error (${targetUrl}):`, err.message);
        }
        return false;
      }
    }

    if (hadConnRefused && this.re4Connected !== false) {
      this.re4Connected = false;
      console.log('[RE4] Waiting for Resident Evil 4 Remake (HttpBridge :8082 not reachable yet)...');
    }
    return false;
  }

  async syncStateToRe4() {
    await this.sendToRe4({
      command: '__agiva_sync',
      effect: this.getSyncEffectState(),
      username: this.lastUsername,
      ws_connected: this.wsConnected
    }, false);
  }

  scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectWs();
    }, RECONNECT_MS);
  }

  connectWs() {
    if (this.stopped) return;
    if (this.ws) {
      try { this.ws.close(); } catch (_) {}
      this.ws = null;
    }

    let ws;
    try {
      ws = new this.wsImpl.Ctor(AGIVA_WS_URL);
    } catch (err) {
      console.error('[WS] Failed to create WebSocket:', err.message);
      this.scheduleReconnect();
      return;
    }

    this.ws = ws;

    const onOpen = () => {
      if (this.ws !== ws) return;
      this.wsConnected = true;
      console.log(`[WS] Connected to Agiva-Mod (${AGIVA_WS_URL}). Sending handshake...`);
      try {
        ws.send(JSON.stringify({
          type: 'hello',
          client: 'game-mod',
          gameId: GAME_ID
        }));
      } catch (err) {
        console.error('[WS] Handshake send failed:', err.message);
      }
      this.syncStateToRe4().catch(() => {});
    };

    const onMessage = async (rawData) => {
      if (this.ws !== ws) return;
      let text;
      if (typeof rawData === 'string') {
        text = rawData;
      } else if (rawData && typeof rawData.data !== 'undefined') {
        text = typeof rawData.data === 'string' ? rawData.data : String(rawData.data);
      } else if (Buffer.isBuffer(rawData)) {
        text = rawData.toString('utf8');
      } else {
        text = String(rawData || '');
      }

      let msg;
      try {
        msg = JSON.parse(text);
      } catch (_) {
        return;
      }

      if (msg.type === 'welcome') {
        console.log(`[WS] Welcome: ${msg.message || 'connected'} (activeGameId=${msg.activeGameId || 'none'})`);
      } else if (msg.type === 'auth') {
        await this.handleAuth(msg.username || '');
      } else if (msg.type === 'effect') {
        await this.handleEffect(msg);
      }
    };

    const onClose = () => {
      if (this.ws !== ws) return;
      const wasConnected = this.wsConnected;
      this.wsConnected = false;
      this.ws = null;
      if (wasConnected) {
        console.log('[WS] Disconnected from Agiva-Mod. Reconnecting in 3s...');
      }
      this.syncStateToRe4().catch(() => {});
      this.scheduleReconnect();
    };

    const onError = (err) => {
      if (this.ws !== ws) return;
      const msg = err?.message || err?.error?.message || 'connection error';
      if (this.wsConnected) {
        console.error('[WS] Error:', msg);
      }
    };

    if (this.wsImpl.isNative) {
      ws.addEventListener('open', onOpen);
      ws.addEventListener('message', onMessage);
      ws.addEventListener('close', onClose);
      ws.addEventListener('error', onError);
    } else {
      ws.on('open', onOpen);
      ws.on('message', onMessage);
      ws.on('close', onClose);
      ws.on('error', onError);
    }
  }

  async handleAuth(rawUsername) {
    const clean = normalizeUsername(rawUsername);
    const seq = ++this.authRequestSeq;
    this.lastUsername = clean;

    if (!clean) {
      this.isAuthorized = false;
      this.hasChecked = false;
      this.isLocked = false;
      console.log('[Auth] Username cleared -> waiting for TikTok login.');
      await this.syncStateToRe4();
      return;
    }

    console.log(`[Auth] Verifying @${clean} against remote whitelist...`);
    try {
      const url = decodeWhitelistUrl();
      const content = await httpGetText(url, WHITELIST_TIMEOUT_MS);
      if (seq !== this.authRequestSeq) return;

      const entries = new Set();
      for (const line of content.split(/\r?\n/)) {
        const entry = normalizeUsername(line);
        if (entry) entries.add(entry);
      }

      this.hasChecked = true;
      this.isAuthorized = entries.has(clean);
      this.isLocked = !this.isAuthorized;

      if (this.isAuthorized) {
        console.log(`[Auth] Account @${clean} VERIFIED via remote whitelist.`);
      } else {
        console.warn(`[Auth] UNREGISTERED ACCOUNT @${clean}! Mod & gameplay LOCKED. Hubungi @mameboii di TikTok.`);
      }
    } catch (err) {
      if (seq !== this.authRequestSeq) return;
      this.hasChecked = true;
      this.isAuthorized = false;
      this.isLocked = true;
      console.warn(`[Auth] Whitelist check failed (${err.message}). Fail-secure LOCK active. Hubungi @mameboii di TikTok.`);
    }

    await this.syncStateToRe4();
  }

  async handleEffect(msg) {
    if (!this.isAuthorized || this.isLocked) {
      console.warn(`[Effect] Dropped '${msg.effectId}' (not authorized; user='${this.lastUsername || 'none'}').`);
      return;
    }

    const effectId = String(msg.effectId || '').trim();
    if (!effectId) return;

    const rawCoins = msg.data?.coins ?? msg.coins ?? 1;
    const parsedCoins = Number(rawCoins);
    const coins = Number.isFinite(parsedCoins) && parsedCoins >= 1 ? Math.floor(parsedCoins) : 1;
    const user = String(msg.user || 'Viewer');
    const label = String(msg.label || effectId);

    const ok = await this.sendToRe4({
      command: effectId,
      effect: String(coins),
      username: user,
      coins,
      label
    }, true);

    if (ok) {
      console.log(`[Effect] -> RE4: ${effectId} (user=@${user}, coins=${coins})`);
    }
  }
}

if (require.main === module) {
  const bridge = new AgivaRe4Bridge();
  bridge.start();

  const shutdown = () => {
    bridge.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { AgivaRe4Bridge, decodeWhitelistUrl, normalizeUsername, ENCRYPTED_WHITELIST_URL };
