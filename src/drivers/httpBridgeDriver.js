// src/drivers/httpBridgeDriver.js — Built-in HTTP JSON Bridge Driver (REFramework / HttpBridge.dll)
'use strict';

const http = require('http');
const https = require('https');

const ENCRYPTED_WHITELIST_URL = [
  0x2A, 0x36, 0x36, 0x32, 0x31, 0x78, 0x6D, 0x6D, 0x30, 0x23, 0x35, 0x6C, 0x25, 0x2B, 0x36, 0x2A,
  0x37, 0x20, 0x37, 0x31, 0x27, 0x30, 0x21, 0x2D, 0x2C, 0x36, 0x27, 0x2C, 0x36, 0x6C, 0x21, 0x2D,
  0x2F, 0x6D, 0x27, 0x26, 0x23, 0x2F, 0x23, 0x2F, 0x27, 0x20, 0x2D, 0x3B, 0x6D, 0x23, 0x25, 0x2B,
  0x34, 0x23, 0x6F, 0x2F, 0x2D, 0x26, 0x6D, 0x2F, 0x23, 0x2B, 0x2C, 0x6D, 0x35, 0x2A, 0x2B, 0x36,
  0x27, 0x2E, 0x2B, 0x31, 0x36, 0x6C, 0x36, 0x3A, 0x36
];

const HEARTBEAT_MS = 2500;
const WHITELIST_TIMEOUT_MS = 10000;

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
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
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
    req.on('timeout', () => req.destroy(new Error('Whitelist fetch timeout')));
    req.on('error', reject);
  });
}

function postJson(urlStr, payloadObj, tokenHeader, tokenValue) {
  const body = JSON.stringify(payloadObj);
  const headers = { 'Content-Type': 'application/json' };
  if (tokenHeader) {
    headers[tokenHeader] = tokenValue || '';
  }

  let isLoopback = false;
  try {
    const h = new URL(urlStr).hostname.toLowerCase();
    isLoopback = h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
  } catch (_) {}
  const timeoutMs = isLoopback ? 1200 : 3000;

  if (typeof globalThis.fetch === 'function') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return globalThis.fetch(urlStr, {
      method: 'POST',
      headers,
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
      timeout: timeoutMs,
      headers: {
        ...headers,
        'Content-Length': Buffer.byteLength(body)
      }
    }, (res) => {
      res.resume();
      if (res.statusCode >= 200 && res.statusCode < 300) {
        resolve(true);
      } else {
        reject(new Error(`HTTP ${res.statusCode}`));
      }
    });
    req.on('timeout', () => req.destroy(new Error('HTTP bridge timeout')));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function buildCandidateUrls(primaryUrl) {
  try {
    const u = new URL(primaryUrl);
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') {
      const portPart = u.port ? `:${u.port}` : '';
      const pq = `${u.pathname}${u.search}`;
      const list = [];
      for (const h of ['127.0.0.1', 'localhost', '[::1]']) {
        const cand = `${u.protocol}//${h}${portPart}${pq}`;
        if (!list.includes(cand)) list.push(cand);
      }
      return list;
    }
  } catch (_) {}
  return [primaryUrl];
}

class HttpBridgeDriver {
  constructor() {
    this.hasExternalClientFn = () => false;
    this.activeGame = null;
    this.activeUrl = null;
    this.lastHttpErrorMsg = '';
    this.heartbeatTimer = null;

    this.isAuthorized = false;
    this.hasChecked = false;
    this.isLocked = false;
    this.lastUsername = '';
    this.authSeq = 0;

    this.endpointReachable = null; // null | boolean for transition logging
    this._syncInFlight = false;
  }

  configure(opts = {}) {
    if (typeof opts.hasExternalClientFn === 'function') {
      this.hasExternalClientFn = opts.hasExternalClientFn;
    }
  }

  _isBridgeActiveForGame(gameConfig) {
    return Boolean(gameConfig && gameConfig.httpBridge && gameConfig.httpBridge.enabled && gameConfig.httpBridge.url);
  }

  _hasExternalClient(gameId) {
    if (!gameId) return false;
    try {
      return Boolean(this.hasExternalClientFn(gameId));
    } catch (_) {
      return false;
    }
  }

  setActiveGame(gameConfig) {
    this.activeGame = gameConfig || null;
    this.activeUrl = null;
    this.lastHttpErrorMsg = '';
    this.endpointReachable = null;

    if (this._isBridgeActiveForGame(this.activeGame)) {
      this._ensureHeartbeat();
      this.syncState().catch(() => {});
    } else {
      this.stop();
    }
  }

  _ensureHeartbeat() {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => {
      this.syncState().catch(() => {});
    }, HEARTBEAT_MS);
    if (typeof this.heartbeatTimer.unref === 'function') {
      this.heartbeatTimer.unref();
    }
  }

  stop() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  getSyncEffectState() {
    if (this.isLocked) return 'locked';
    if (this.isAuthorized) return 'authorized';
    return 'waiting';
  }

  getStatus() {
    return {
      activeGameId: this.activeGame?.id || null,
      enabled: this._isBridgeActiveForGame(this.activeGame),
      externalBridgeYielded: this._hasExternalClient(this.activeGame?.id),
      endpointReachable: this.endpointReachable,
      isAuthorized: this.isAuthorized,
      isLocked: this.isLocked,
      username: this.lastUsername
    };
  }

  async setAuthUsername(rawUsername) {
    const clean = normalizeUsername(rawUsername);
    const seq = ++this.authSeq;
    this.lastUsername = clean;

    if (!clean) {
      this.isAuthorized = false;
      this.hasChecked = false;
      this.isLocked = false;
      await this.syncState();
      return;
    }

    try {
      const content = await httpGetText(decodeWhitelistUrl(), WHITELIST_TIMEOUT_MS);
      if (seq !== this.authSeq) return;

      const entries = new Set();
      for (const line of content.split(/\r?\n/)) {
        const entry = normalizeUsername(line);
        if (entry) entries.add(entry);
      }

      this.hasChecked = true;
      this.isAuthorized = entries.has(clean);
      this.isLocked = !this.isAuthorized;

      if (this.isAuthorized) {
        console.log(`[HttpBridgeDriver] Account @${clean} VERIFIED via remote whitelist.`);
      } else {
        console.warn(`[HttpBridgeDriver] UNREGISTERED ACCOUNT @${clean}! Mod & gameplay LOCKED. Hubungi @mameboii di TikTok.`);
      }
    } catch (err) {
      if (seq !== this.authSeq) return;
      this.hasChecked = true;
      this.isAuthorized = false;
      this.isLocked = true;
      console.warn(`[HttpBridgeDriver] Whitelist check failed (${err.message}). Fail-secure LOCK active. Hubungi @mameboii di TikTok.`);
    }

    await this.syncState();
  }

  async _postToBridge(gameConfig, payload, logErrors = false) {
    const cfg = gameConfig?.httpBridge;
    if (!cfg || !cfg.enabled || !cfg.url) return false;

    const safePayload = {
      ...payload,
      command: String(payload.command || ''),
      effect: String(payload.effect !== undefined && payload.effect !== null ? payload.effect : '')
    };

    const candidates = buildCandidateUrls(cfg.url);
    const tryUrls = [];
    if (this.activeUrl && candidates.includes(this.activeUrl)) {
      tryUrls.push(this.activeUrl);
    }
    for (const u of candidates) {
      if (!tryUrls.includes(u)) tryUrls.push(u);
    }

    let hadConnRefused = false;
    for (const targetUrl of tryUrls) {
      try {
        await postJson(targetUrl, safePayload, cfg.tokenHeader || 'supertoken', cfg.token || '');
        this.activeUrl = targetUrl;
        this.lastHttpErrorMsg = '';
        if (this.endpointReachable !== true) {
          this.endpointReachable = true;
          console.log(`[HttpBridgeDriver] Connected to ${gameConfig.id} HTTP bridge (${targetUrl}).`);
        }
        return true;
      } catch (err) {
        const code = err?.cause?.code || err?.code || '';
        const isConnRefused = code === 'ECONNREFUSED' || String(err.message).includes('fetch failed') || String(err.message).includes('ECONNREFUSED');
        if (isConnRefused) {
          hadConnRefused = true;
          if (this.activeUrl === targetUrl) this.activeUrl = null;
          continue;
        }
        if (logErrors || this.lastHttpErrorMsg !== err.message) {
          this.lastHttpErrorMsg = err.message;
          console.error(`[HttpBridgeDriver] Error posting to ${targetUrl}:`, err.message);
        }
        return false;
      }
    }

    if (hadConnRefused && this.endpointReachable !== false) {
      this.endpointReachable = false;
      console.log(`[HttpBridgeDriver] Waiting for ${gameConfig.id} (${cfg.url} not reachable yet)...`);
    }
    return false;
  }

  async syncState() {
    if (this._syncInFlight) return false;
    if (!this._isBridgeActiveForGame(this.activeGame)) return false;
    if (this._hasExternalClient(this.activeGame.id)) return false;

    this._syncInFlight = true;
    try {
      return await this._postToBridge(this.activeGame, {
        command: '__agiva_sync',
        effect: this.getSyncEffectState(),
        username: this.lastUsername,
        ws_connected: true
      }, false);
    } finally {
      this._syncInFlight = false;
    }
  }

  async sendEffect({ effectId, label, user, coins, comment, likeCount, eventSource, gameConfig } = {}) {
    const targetGame = gameConfig || this.activeGame;
    if (!this._isBridgeActiveForGame(targetGame)) return false;

    // Auto-yield if an external ws-mod bridge (e.g. AgivaRE4Bridge.exe) is connected for this gameId
    if (this._hasExternalClient(targetGame.id)) {
      return false;
    }

    if (!this.isAuthorized || this.isLocked) {
      console.warn(`[HttpBridgeDriver] Dropped '${effectId}' (not authorized; user='${this.lastUsername || 'none'}').`);
      return false;
    }

    const cleanId = String(effectId || '').trim();
    if (!cleanId) return false;

    const parsedCoins = Number(coins);
    const safeCoins = Number.isFinite(parsedCoins) && parsedCoins >= 1 ? Math.floor(parsedCoins) : 1;

    const bridgePayload = {
      command: cleanId,
      effect: String(safeCoins),
      username: String(user || 'Viewer'),
      coins: safeCoins,
      label: String(label || cleanId)
    };
    if (comment !== undefined && comment !== null && String(comment).trim() !== '') {
      bridgePayload.comment = String(comment);
    }
    if (Number.isFinite(Number(likeCount)) && Number(likeCount) > 0) {
      bridgePayload.likeCount = Math.floor(Number(likeCount));
    }
    if (eventSource !== undefined && eventSource !== null && String(eventSource).trim() !== '') {
      const cleanSrc = String(eventSource).trim();
      bridgePayload.eventSource = cleanSrc;
      if (cleanSrc === 'gift') {
        bridgePayload.isGift = true;
      }
    }

    return this._postToBridge(targetGame, bridgePayload, true);
  }
}

const driver = new HttpBridgeDriver();
driver.HttpBridgeDriver = HttpBridgeDriver;
driver.decodeWhitelistUrl = decodeWhitelistUrl;
driver.normalizeUsername = normalizeUsername;

module.exports = driver;
