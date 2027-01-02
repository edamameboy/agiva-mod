const fs = require('fs');
const path = require('path');
const https = require('https');
const paths = require('../paths');
const edgeTtsProvider = require('./edgeTtsProvider');

const SOUNDS_DIR = paths.SOUNDS_DIR;
const TTS_CONFIG_PATH = paths.TTS_CONFIG_PATH;

const MEME_PRESET_SOUNDS = [
  { id: 'hihuu', name: '😄 HiHuu', file: '/sounds/hihuu.mp3', icon: '😄', color: '#f59e0b', hotkey: '' },
  { id: 'jokowi_lawan', name: '✊ Saya Akan Lawan', file: '/sounds/jokowi_lawan.mp3', icon: '✊', color: '#ef4444', hotkey: '' },
  { id: 'fart', name: '💨 Fart', file: '/sounds/fart.mp3', icon: '💨', color: '#84cc16', hotkey: '' },
  { id: 'akh', name: '😫 AKH', file: '/sounds/akh.mp3', icon: '😫', color: '#f97316', hotkey: '' },
  { id: 'spongebob_fail', name: '🧽 SpongeBob Fail', file: '/sounds/spongebob_fail.mp3', icon: '🧽', color: '#eab308', hotkey: '' },
  { id: 'antek_asing', name: '📢 Hey Antek-Antek Asing', file: '/sounds/antek_asing.mp3', icon: '📢', color: '#dc2626', hotkey: '' },
  { id: 'prikitiw', name: '😜 Prikitiw', file: '/sounds/prikitiw.mp3', icon: '😜', color: '#ec4899', hotkey: '' },
  { id: 'ngakak_annoying', name: '🤣 Ngakak Annoying', file: '/sounds/ngakak_annoying.mp3', icon: '🤣', color: '#fb923c', hotkey: '' },
  { id: 'ketawa_bocil_alok', name: '😆 Ketawa Bocil Alok', file: '/sounds/ketawa_bocil_alok.mp3', icon: '😆', color: '#38bdf8', hotkey: '' },
  { id: 'anime_wow', name: '✨ Anime Wow', file: '/sounds/anime_wow.mp3', icon: '✨', color: '#a855f7', hotkey: '' },
  { id: 'huss_phonk', name: '🔥 HUSS HUSS Phonk', file: '/sounds/huss_phonk.mp3', icon: '🔥', color: '#6366f1', hotkey: '' }
];

const REMOVED_LEGACY_SOUND_IDS = new Set([
  'horn_basuri',
  'siren_police',
  'coin_jackpot',
  'explosion_boom',
  'jump_boing',
  'alert_danger',
  'victory_fanfare',
  'laser_zap'
]);

const BUILT_IN_SOUND_IDS = new Set(MEME_PRESET_SOUNDS.map(s => s.id));

const TTS_LANG_MAP = {
  'id-id': { google: 'id', speech: 'id-ID' },
  'id': { google: 'id', speech: 'id-ID' },
  'jv-id': { google: 'jw', speech: 'jv-ID' },
  'jv': { google: 'jw', speech: 'jv-ID' },
  'jw': { google: 'jw', speech: 'jv-ID' },
  'su-id': { google: 'su', speech: 'su-ID' },
  'su': { google: 'su', speech: 'su-ID' },
  'ms-my': { google: 'ms', speech: 'ms-MY' },
  'ms': { google: 'ms', speech: 'ms-MY' },
  'en-us': { google: 'en', speech: 'en-US' },
  'en': { google: 'en', speech: 'en-US' },
  'ja-jp': { google: 'ja', speech: 'ja-JP' },
  'ja': { google: 'ja', speech: 'ja-JP' }
};

const DEFAULT_CONFIG = {
  tts: {
    enabled: true,
    readChat: true,
    chatMode: 'command', // 'off' | 'command' | 'all'
    chatCommand: '!tts',
    allowedRole: 'everyone', // 'everyone' | 'follower' | 'subscriber' | 'moderator' | 'min_gifter' | 'specific_users'
    allowedUsers: '', // comma-separated usernames for 'specific_users'
    specificUsers: [],
    minGifterLevel: 1,
    lang: 'id-ID',
    engine: 'auto', // 'auto' | 'edge' | 'google'
    edgeVoice: 'id-ID-GadisNeural',
    randomVoice: false,
    voicePreset: 'id-ID-Standard', // 'id-ID-Standard' | 'id-ID-Fast' | 'id-ID-Deep' | 'id-ID-Chipmunk' | 'en-US' | 'ja-JP'
    volume: 0.9,
    rate: 1.0,
    speed: 1.0,
    pitch: 1.0,
    maxLength: 140,
    maxQueueLength: 10,
    cooldownSec: 3,
    userCooldownSec: 3,
    readGifts: true,
    includeUsername: false,
    minGiftCoinsForTts: 5,
    giftTemplate: 'Terima kasih atas {repeatcount} {giftname}!',
    readDonations: true,
    donationTemplate: 'Donasi {amount} rupiah. {comment}',
    readFollows: false,
    followTemplate: 'Terima kasih sudah follow!',
    badwords: ['anjing', 'babi', 'bangsat', 'kontol', 'memek', 'tolol', 'goblok', 'jancok', 'asu']
  },
  soundboard: {
    volume: 0.85,
    overlap: false, // false = queue sounds, true = overlap
    dismissedPresetIds: [],
    items: MEME_PRESET_SOUNDS.map(s => ({ ...s }))
  }
};

function ensureBuiltInSounds() {
  if (!fs.existsSync(SOUNDS_DIR)) {
    fs.mkdirSync(SOUNDS_DIR, { recursive: true });
  }
}

class AudioTtsDriver {
  constructor(broadcastFn) {
    this.broadcast = broadcastFn || (() => {});
    this.config = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
    this.userLastTtsAt = new Map();
    this.audioCache = new Map(); // cacheKey -> { buffer, engine }
    this.cacheBytes = 0;
    this.maxCacheEntries = 100;
    this.maxCacheBytes = 15 * 1024 * 1024;
    this.inFlightSynth = new Map();
    this._httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 8, keepAliveMsecs: 30000 });
    this.ttsLogs = [];
    ensureBuiltInSounds();
    this.loadConfig();
  }

  destroy() {
    this.inFlightSynth.clear();
    if (this._httpsAgent) {
      try { this._httpsAgent.destroy(); } catch {}
      this._httpsAgent = null;
    }
  }

  getAvailableVoices() {
    return edgeTtsProvider.EDGE_VOICES;
  }

  getLogs() {
    return this.ttsLogs;
  }

  clearLogs() {
    this.ttsLogs = [];
    return this.ttsLogs;
  }

  _addLog(entry) {
    this.ttsLogs.unshift({
      time: new Date().toISOString(),
      ...entry
    });
    if (this.ttsLogs.length > 100) {
      this.ttsLogs.length = 100;
    }
  }

  _cacheGet(key) {
    if (!this.audioCache.has(key)) return null;
    const entry = this.audioCache.get(key);
    this.audioCache.delete(key);
    this.audioCache.set(key, entry);
    return entry;
  }

  _cacheSet(key, buffer, engine) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) return;
    if (buffer.length > this.maxCacheBytes) return;
    if (this.audioCache.has(key)) {
      const prev = this.audioCache.get(key);
      this.cacheBytes -= prev.buffer.length;
      this.audioCache.delete(key);
    }
    while (this.audioCache.size >= this.maxCacheEntries || (this.cacheBytes + buffer.length) > this.maxCacheBytes) {
      const oldestKey = this.audioCache.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.audioCache.get(oldestKey);
      this.cacheBytes -= oldest.buffer.length;
      this.audioCache.delete(oldestKey);
    }
    this.audioCache.set(key, { buffer, engine });
    this.cacheBytes += buffer.length;
  }

  resolveEdgeVoice(explicitVoice, speechLang = 'id-ID', randomVoice = false) {
    const voices = edgeTtsProvider.EDGE_VOICES;
    if (randomVoice) {
      const matching = voices.filter(v => v.lang.toLowerCase() === String(speechLang).toLowerCase());
      const pool = matching.length > 0 ? matching : voices;
      return pool[Math.floor(Math.random() * pool.length)].id;
    }
    if (explicitVoice && voices.some(v => v.id === explicitVoice)) {
      return explicitVoice;
    }
    const cfgVoice = this.config.tts.edgeVoice;
    if (cfgVoice && voices.some(v => v.id === cfgVoice)) {
      const cfgLang = cfgVoice.split('-').slice(0, 2).join('-').toLowerCase();
      if (cfgLang === String(speechLang).toLowerCase()) {
        return cfgVoice;
      }
    }
    return edgeTtsProvider.LANG_TO_DEFAULT_EDGE_VOICE[speechLang] || 'id-ID-GadisNeural';
  }

  _parseUserList(val) {
    if (Array.isArray(val)) {
      return val.map(s => String(s || '').trim()).filter(Boolean);
    }
    if (typeof val === 'string') {
      return val.split(',').map(s => s.trim()).filter(Boolean);
    }
    return [];
  }

  _normalizeTtsConfig(tts = {}, rawUpdates = null) {
    const next = { ...DEFAULT_CONFIG.tts, ...tts };
    next.includeUsername = Boolean(next.includeUsername);

    // Volume: accept 0..1 or 0..100
    const rawVol = Number(next.volume);
    if (Number.isFinite(rawVol)) {
      next.volume = rawVol > 1 ? Math.min(1, Math.max(0, rawVol / 100)) : Math.min(1, Math.max(0, rawVol));
    } else {
      next.volume = 0.9;
    }

    // Rate / Speed aliases
    const rawRate = (rawUpdates && rawUpdates.speed !== undefined && rawUpdates.rate === undefined)
      ? Number(rawUpdates.speed)
      : Number(next.rate ?? next.speed ?? 1.0);
    const clampedRate = Math.min(2.0, Math.max(0.5, Number.isFinite(rawRate) ? rawRate : 1.0));
    next.rate = clampedRate;
    next.speed = clampedRate;

    // Cooldown aliases
    const rawCd = (rawUpdates && rawUpdates.userCooldownSec !== undefined && rawUpdates.cooldownSec === undefined)
      ? Number(rawUpdates.userCooldownSec)
      : Number(next.cooldownSec ?? next.userCooldownSec ?? 3);
    const clampedCd = Math.max(0, Number.isFinite(rawCd) ? rawCd : 3);
    next.cooldownSec = clampedCd;
    next.userCooldownSec = clampedCd;

    // Min gifter level aliases
    const rawMinGifter = (rawUpdates && rawUpdates.minGifterCoins !== undefined && rawUpdates.minGifterLevel === undefined)
      ? Number(rawUpdates.minGifterCoins)
      : Number(next.minGifterLevel ?? next.minGifterCoins ?? 1);
    next.minGifterLevel = Math.max(0, Number.isFinite(rawMinGifter) ? rawMinGifter : 1);

    // Allowed users / specificUsers sync (string <-> array)
    let userList = [];
    if (rawUpdates) {
      if ('allowedUsers' in rawUpdates && !('specificUsers' in rawUpdates)) {
        userList = this._parseUserList(rawUpdates.allowedUsers);
      } else if ('specificUsers' in rawUpdates && !('allowedUsers' in rawUpdates)) {
        userList = this._parseUserList(rawUpdates.specificUsers);
      } else if ('allowedUsers' in rawUpdates && 'specificUsers' in rawUpdates) {
        const aList = this._parseUserList(rawUpdates.allowedUsers);
        const sList = this._parseUserList(rawUpdates.specificUsers);
        userList = aList.length > 0 ? aList : sList;
      } else {
        const aList = this._parseUserList(next.allowedUsers);
        const sList = this._parseUserList(next.specificUsers);
        userList = aList.length > 0 ? aList : sList;
      }
    } else {
      const aList = this._parseUserList(next.allowedUsers);
      const sList = this._parseUserList(next.specificUsers);
      userList = aList.length > 0 ? aList : sList;
    }
    next.specificUsers = userList;
    next.allowedUsers = userList.join(', ');

    // Chat command / trigger mode / readChat sync
    if (rawUpdates && 'commentPrefix' in rawUpdates && !('chatCommand' in rawUpdates)) {
      next.chatCommand = String(rawUpdates.commentPrefix || '!tts').trim() || '!tts';
    } else {
      next.chatCommand = String(next.chatCommand || next.commentPrefix || '!tts').trim() || '!tts';
    }
    next.commentPrefix = next.chatCommand;

    if (rawUpdates) {
      if ('readChat' in rawUpdates && rawUpdates.readChat === false) {
        next.readChat = false;
        next.chatMode = 'off';
      } else if ('chatMode' in rawUpdates) {
        next.chatMode = ['off', 'command', 'all'].includes(rawUpdates.chatMode) ? rawUpdates.chatMode : 'command';
        next.readChat = next.chatMode !== 'off';
      } else if ('commentTriggerMode' in rawUpdates) {
        if (rawUpdates.commentTriggerMode === 'prefix') {
          next.chatMode = 'command';
          next.readChat = true;
        } else if (rawUpdates.commentTriggerMode === 'all') {
          next.chatMode = 'all';
          next.readChat = true;
        } else if (rawUpdates.commentTriggerMode === 'off') {
          next.chatMode = 'off';
          next.readChat = false;
        }
      } else if ('readChat' in rawUpdates && rawUpdates.readChat === true && next.chatMode === 'off') {
        next.chatMode = next.commentTriggerMode === 'all' ? 'all' : 'command';
      }
    } else {
      if (next.readChat === false || next.chatMode === 'off') {
        next.readChat = false;
        next.chatMode = 'off';
      } else {
        next.readChat = true;
        if (!['command', 'all'].includes(next.chatMode)) {
          next.chatMode = next.commentTriggerMode === 'all' ? 'all' : 'command';
        }
      }
    }
    next.commentTriggerMode = next.chatMode === 'command' ? 'prefix' : (next.chatMode === 'all' ? 'all' : 'off');

    next.lang = next.lang || 'id-ID';
    next.engine = ['auto', 'edge', 'google'].includes(next.engine) ? next.engine : 'auto';
    next.edgeVoice = next.edgeVoice || edgeTtsProvider.LANG_TO_DEFAULT_EDGE_VOICE[next.lang] || 'id-ID-GadisNeural';
    next.randomVoice = Boolean(next.randomVoice);
    next.voicePreset = next.voicePreset || 'id-ID-Standard';
    next.maxLength = Math.min(500, Math.max(20, Number(next.maxLength) || 140));
    next.maxQueueLength = Math.min(50, Math.max(1, Number(next.maxQueueLength) || 10));

    return next;
  }

  loadConfig() {
    try {
      const dir = path.dirname(TTS_CONFIG_PATH);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      if (fs.existsSync(TTS_CONFIG_PATH)) {
        const saved = JSON.parse(fs.readFileSync(TTS_CONFIG_PATH, 'utf8'));
        const rawItems = Array.isArray(saved.soundboard?.items)
          ? saved.soundboard.items.slice()
          : DEFAULT_CONFIG.soundboard.items.map(s => ({ ...s }));
        let configChanged = false;
        const savedItems = rawItems.filter(item => {
          if (item && REMOVED_LEGACY_SOUND_IDS.has(item.id)) {
            configChanged = true;
            return false;
          }
          return true;
        });
        const dismissed = new Set(
          Array.isArray(saved.soundboard?.dismissedPresetIds)
            ? saved.soundboard.dismissedPresetIds.map(String)
            : []
        );
        const existingIds = new Set(savedItems.map(i => i?.id).filter(Boolean));
        for (const preset of MEME_PRESET_SOUNDS) {
          if (!existingIds.has(preset.id) && !dismissed.has(preset.id)) {
            savedItems.push({ ...preset });
            existingIds.add(preset.id);
            configChanged = true;
          }
        }
        this.config = {
          tts: this._normalizeTtsConfig(saved.tts || {}, null),
          soundboard: {
            ...DEFAULT_CONFIG.soundboard,
            ...(saved.soundboard || {}),
            dismissedPresetIds: Array.from(dismissed),
            items: savedItems
          }
        };
        if (configChanged) {
          this.saveConfig();
        }
      } else {
        this.saveConfig();
      }
    } catch (e) {
      console.error('[AudioTTS] Failed to load config:', e.message);
    }
  }

  saveConfig(nextConfig) {
    if (nextConfig) {
      if (nextConfig.tts) {
        this.config.tts = this._normalizeTtsConfig({ ...this.config.tts, ...nextConfig.tts }, nextConfig.tts);
      }
      if (nextConfig.soundboard) {
        this.config.soundboard = {
          ...DEFAULT_CONFIG.soundboard,
          ...this.config.soundboard,
          ...nextConfig.soundboard,
          dismissedPresetIds: Array.isArray(nextConfig.soundboard.dismissedPresetIds)
            ? nextConfig.soundboard.dismissedPresetIds
            : (this.config.soundboard.dismissedPresetIds || []),
          items: Array.isArray(nextConfig.soundboard.items)
            ? nextConfig.soundboard.items
            : this.config.soundboard.items
        };
      }
    } else {
      this.config.tts = this._normalizeTtsConfig(this.config.tts, null);
    }
    try {
      const dir = path.dirname(TTS_CONFIG_PATH);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const tmp = `${TTS_CONFIG_PATH}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.config, null, 2), 'utf8');
      fs.renameSync(tmp, TTS_CONFIG_PATH);
    } catch (e) {
      console.error('[AudioTTS] Failed to save config:', e.message);
    }
    return this.config;
  }

  getConfig() {
    return this.config;
  }

  /**
   * Check whether a viewer passes the configured role / specific_users filter
   */
  checkRoleAllowed(userMeta = {}, role = 'everyone', allowedUsersStr = '', minGifterLevel = 1) {
    if (!role || role === 'everyone') return true;
    const uid = String(userMeta.uniqueId || userMeta.user || '').toLowerCase().replace(/^@/, '');

    if (role === 'specific_users') {
      const list = this._parseUserList(allowedUsersStr)
        .map(s => s.toLowerCase().replace(/^@/, ''))
        .filter(Boolean);
      if (list.length === 0) return false;
      return list.includes(uid);
    }
    if (role === 'follower') {
      return Boolean(userMeta.isFollower || Number(userMeta.followRole) >= 1 || userMeta.isAdmin || userMeta.isSubscribe);
    }
    if (role === 'subscriber') {
      return Boolean(userMeta.isSubscribe || userMeta.isSuperFan || userMeta.isAdmin);
    }
    if (role === 'moderator') {
      return Boolean(userMeta.isModerator || userMeta.isAdmin);
    }
    if (role === 'min_gifter') {
      return Number(userMeta.gifterLevel || 0) >= Number(minGifterLevel || 1);
    }
    return true;
  }

  sanitizeText(text) {
    if (!text) return '';
    let clean = String(text)
      .replace(/https?:\/\/\S+/gi, '')
      .replace(/(.)\1{5,}/g, '$1$1$1') // compress repeated characters like "wwwwwwww"
      .trim();

    const badwords = this.config.tts.badwords || [];
    for (const word of badwords) {
      const w = String(word || '').trim();
      if (!w) continue;
      const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      clean = clean.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), 'bip');
    }

    const maxLen = Math.min(500, Math.max(20, Number(this.config.tts.maxLength) || 140));
    if (clean.length > maxLen) {
      clean = clean.slice(0, maxLen);
    }
    return clean;
  }

  formatTemplate(template, vars = {}, opts = {}) {
    if (!template) return '';
    const includeUser = opts.includeUsername !== undefined
      ? Boolean(opts.includeUsername)
      : Boolean(this.config?.tts?.includeUsername);
    let tpl = String(template);
    if (!includeUser && tpl.trim().toLowerCase() === '{nickname} mengirim {repeatcount} {giftname}!') {
      tpl = 'Terima kasih atas {repeatcount} {giftname}!';
    }
    let out = includeUser
      ? tpl
          .replace(/\{nickname\}/gi, vars.nickname || vars.user || 'Penonton')
          .replace(/\{user\}/gi, vars.user || vars.nickname || 'Penonton')
          .replace(/\{username\}/gi, vars.user || vars.nickname || 'Penonton')
      : tpl.replace(/@?\{(?:nickname|user|username)\}/gi, '');

    out = out
      .replace(/\{giftname\}|\{gift\}/gi, vars.giftName || 'Gift')
      .replace(/\{coins\}/gi, String(vars.coins ?? ''))
      .replace(/\{repeatcount\}|\{repeat\}/gi, String(vars.repeatCount ?? 1))
      .replace(/\{comment\}/gi, vars.comment || '')
      .replace(/\{amount\}/gi, vars.amount ? Number(vars.amount).toLocaleString('id-ID') : '0');

    if (!includeUser) {
      out = out
        .replace(/\s+/g, ' ')
        .replace(/\s+([,.!?:;])/g, '$1')
        .replace(/^[\s,:;-]+/, '')
        .trim();
    }
    return out;
  }

  getVoiceParams(preset, explicitLang) {
    const p = preset || this.config.tts.voicePreset || 'id-ID-Standard';
    const rawLang = explicitLang || (TTS_LANG_MAP[String(p).toLowerCase()] ? p : this.config.tts.lang) || 'id-ID';
    const mapped = TTS_LANG_MAP[String(rawLang).toLowerCase()] || { google: 'id', speech: 'id-ID' };

    switch (p) {
      case 'id-ID-Fast':
        return { lang: mapped.google, speechLang: mapped.speech, rate: 1.25, pitch: 1.05 };
      case 'id-ID-Deep':
        return { lang: mapped.google, speechLang: mapped.speech, rate: 0.92, pitch: 0.72 };
      case 'id-ID-Chipmunk':
        return { lang: mapped.google, speechLang: mapped.speech, rate: 1.18, pitch: 1.45 };
      case 'en-US':
      case 'ja-JP': {
        const presetMapped = explicitLang ? mapped : TTS_LANG_MAP[p.toLowerCase()];
        return {
          lang: presetMapped.google,
          speechLang: presetMapped.speech,
          rate: Number(this.config.tts.rate) || 1.0,
          pitch: Number(this.config.tts.pitch) || 1.0
        };
      }
      default:
        return {
          lang: mapped.google,
          speechLang: mapped.speech,
          rate: Number(this.config.tts.rate) || 1.0,
          pitch: Number(this.config.tts.pitch) || 1.0
        };
    }
  }

  _chunkText(text, maxChunkLen = 180) {
    const clean = String(text || '').trim();
    if (!clean) return [];
    if (clean.length <= maxChunkLen) return [clean];

    const chunks = [];
    let rest = clean;
    while (rest.length > 0) {
      if (rest.length <= maxChunkLen) {
        chunks.push(rest);
        break;
      }
      const slice = rest.slice(0, maxChunkLen);
      let splitAt = Math.max(
        slice.lastIndexOf('. '),
        slice.lastIndexOf('! '),
        slice.lastIndexOf('? '),
        slice.lastIndexOf(', ')
      );
      if (splitAt < Math.floor(maxChunkLen * 0.4)) {
        splitAt = slice.lastIndexOf(' ');
      }
      if (splitAt <= 0) {
        splitAt = maxChunkLen;
      } else {
        splitAt += 1;
      }
      const part = rest.slice(0, splitAt).trim();
      if (part) chunks.push(part);
      rest = rest.slice(splitAt).trim();
    }
    return chunks;
  }

  /**
   * Dispatch a TTS utterance to dashboard & overlay clients
   */
  speak(rawText, options = {}, masterTtsEnabled = true) {
    if (!masterTtsEnabled || !this.config.tts.enabled) return false;
    const text = this.sanitizeText(rawText);
    if (!text || text.length < 2) return false;

    const vp = this.getVoiceParams(options.voicePreset, options.lang);
    const engine = options.engine || this.config.tts.engine || 'auto';
    const voice = this.resolveEdgeVoice(options.voice, vp.speechLang, options.randomVoice ?? this.config.tts.randomVoice);
    const rate = options.rate || vp.rate;
    const pitch = options.pitch || vp.pitch;
    const chunks = this._chunkText(text, 180);
    const audioUrls = chunks.map(c =>
      `/api/tts/stream?engine=${encodeURIComponent(engine)}&voice=${encodeURIComponent(voice)}&lang=${encodeURIComponent(vp.lang)}&rate=${encodeURIComponent(rate)}&pitch=${encodeURIComponent(pitch)}&text=${encodeURIComponent(c)}`
    );
    const id = `tts_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const payload = {
      type: 'tts_speak',
      id,
      text,
      chunks,
      engine,
      voice,
      lang: vp.lang,
      speechLang: vp.speechLang,
      rate,
      pitch,
      volume: options.volume ?? this.config.tts.volume ?? 0.9,
      user: options.user || '',
      maxQueueLength: Number(this.config.tts.maxQueueLength) || 10,
      audioUrl: audioUrls[0],
      audioUrls
    };
    this._addLog({
      id,
      user: payload.user || 'System',
      text,
      engine,
      voice,
      lang: vp.speechLang,
      status: 'dispatched'
    });
    this.broadcast(payload);
    this.prefetchChunks(chunks, { engine, voice, lang: vp.lang, rate, pitch });
    return payload;
  }

  /**
   * Evaluate incoming chat message for automatic or !tts command reading
   */
  handleChatTts(chatData, masterTtsEnabled = true, opts = {}) {
    if (!masterTtsEnabled || !this.config.tts.enabled || this.config.tts.readChat === false) return false;
    const mode = this.config.tts.chatMode || 'command';
    if (mode === 'off') return false;

    const rawComment = String(chatData.comment || '').trim();
    if (!rawComment) return false;

    let textToRead = '';
    const cmdPrefix = String(this.config.tts.chatCommand || '!tts').toLowerCase();

    if (mode === 'command') {
      if (!rawComment.toLowerCase().startsWith(cmdPrefix)) return false;
      textToRead = rawComment.slice(cmdPrefix.length).trim();
    } else if (mode === 'all') {
      if (rawComment.startsWith('!')) return false; // ignore other bot commands
      textToRead = rawComment;
    }

    if (!textToRead) return false;

    // Check role / specific_users permission
    const allowed = this.checkRoleAllowed(
      chatData,
      this.config.tts.allowedRole,
      this.config.tts.allowedUsers || this.config.tts.specificUsers,
      this.config.tts.minGifterLevel
    );
    if (!allowed) return false;

    // Per-user TTS cooldown
    const uid = String(chatData.user || chatData.uniqueId || 'anon').toLowerCase();
    const cdMs = (Number(this.config.tts.cooldownSec) || 0) * 1000;
    const now = Date.now();
    if (cdMs > 0 && this.userLastTtsAt.has(uid)) {
      if (now - this.userLastTtsAt.get(uid) < cdMs) return false;
    }
    if (typeof opts.beforeSpeak === 'function' && opts.beforeSpeak() === false) {
      return false;
    }
    if (this.userLastTtsAt.size >= 500) {
      const expireMs = Math.max(cdMs, 60000);
      for (const [k, ts] of this.userLastTtsAt.entries()) {
        if (now - ts >= expireMs) this.userLastTtsAt.delete(k);
      }
      while (this.userLastTtsAt.size >= 1000) {
        const oldestKey = this.userLastTtsAt.keys().next().value;
        if (oldestKey === undefined) break;
        this.userLastTtsAt.delete(oldestKey);
      }
    }
    this.userLastTtsAt.delete(uid);
    this.userLastTtsAt.set(uid, now);

    const spokenText = this.config.tts.includeUsername
      ? `${chatData.nickname || chatData.user || 'Penonton'} bilang: ${textToRead}`
      : textToRead;
    return this.speak(spokenText, { user: uid }, masterTtsEnabled);
  }

  /**
   * Play a soundboard item across overlay & dashboard
   */
  playSound(soundIdOrFile, options = {}, masterTtsEnabled = true) {
    if (!masterTtsEnabled) return null;
    let item = this.config.soundboard.items.find(i => i.id === soundIdOrFile || i.file === soundIdOrFile);
    const fileUrl = item ? item.file : (String(soundIdOrFile).startsWith('/') ? soundIdOrFile : `/sounds/${soundIdOrFile}`);
    const payload = {
      type: 'sound_play',
      id: `snd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      soundId: item?.id || soundIdOrFile,
      name: item?.name || soundIdOrFile,
      file: fileUrl,
      url: fileUrl,
      volume: options.volume ?? this.config.soundboard.volume ?? 0.85,
      overlap: options.overlap ?? this.config.soundboard.overlap ?? false,
      screen: Number(options.screen) || 1
    };
    this.broadcast(payload);
    return payload;
  }

  stopAllAudio() {
    this.broadcast({ type: 'audio_stop_all' });
  }

  /**
   * Save an uploaded audio file (base64 data URI) into public/sounds/
   */
  uploadSound(payload = {}) {
    const { name, icon = '🔊', color = '#6366f1', hotkey = '' } = payload;
    const filename = payload.filename || payload.fileName;
    const dataBase64 = payload.dataBase64 || payload.base64Data;
    if (!filename || !dataBase64) throw new Error('filename dan dataBase64 diperlukan');
    const ext = path.extname(filename).toLowerCase();
    if (!['.mp3', '.wav', '.ogg', '.webm'].includes(ext)) {
      throw new Error('Format audio harus .mp3, .wav, .ogg, atau .webm');
    }
    const safeBase = path.basename(filename, ext).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || `sound_${Date.now()}`;
    const finalName = `${safeBase}_${Date.now().toString(36)}${ext}`;
    const fullPath = path.join(SOUNDS_DIR, finalName);

    if (!fs.existsSync(SOUNDS_DIR)) {
      fs.mkdirSync(SOUNDS_DIR, { recursive: true });
    }
    const rawBase64 = String(dataBase64).replace(/^data:[^;]+;base64,/, '');
    const buf = Buffer.from(rawBase64, 'base64');
    if (buf.length > 8 * 1024 * 1024) {
      throw new Error('Ukuran file suara maksimal 8 MB');
    }
    fs.writeFileSync(fullPath, buf);

    const newItem = {
      id: safeBase + '_' + Date.now().toString(36),
      name: name || safeBase,
      file: `/sounds/${finalName}`,
      icon: icon || '🔊',
      color: color || '#6366f1',
      hotkey: hotkey || ''
    };
    this.config.soundboard.items.push(newItem);
    this.saveConfig();
    return newItem;
  }

  deleteSound(id) {
    const idx = this.config.soundboard.items.findIndex(i => i.id === id);
    if (idx === -1) return false;
    const [removed] = this.config.soundboard.items.splice(idx, 1);
    if (removed && BUILT_IN_SOUND_IDS.has(removed.id)) {
      const dismissed = new Set(
        Array.isArray(this.config.soundboard.dismissedPresetIds)
          ? this.config.soundboard.dismissedPresetIds
          : []
      );
      dismissed.add(removed.id);
      this.config.soundboard.dismissedPresetIds = Array.from(dismissed);
    }
    this.saveConfig();

    if (removed && !BUILT_IN_SOUND_IDS.has(removed.id) && removed.file && String(removed.file).startsWith('/sounds/')) {
      try {
        const fname = path.basename(removed.file);
        const soundsRoot = path.resolve(SOUNDS_DIR);
        const targetPath = path.resolve(soundsRoot, fname);
        if (targetPath.startsWith(soundsRoot + path.sep) && fs.existsSync(targetPath)) {
          fs.unlinkSync(targetPath);
        }
      } catch (e) {
        console.error('[AudioTTS] Failed to delete sound file:', e.message);
      }
    }
    return true;
  }

  _fetchGoogleTtsBuffer(cleanText, mappedLang = 'id') {
    return new Promise((resolve, reject) => {
      const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(mappedLang)}&q=${encodeURIComponent(cleanText)}`;
      https.get(url, {
        agent: this._httpsAgent || undefined,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36'
        },
        timeout: 4500
      }, (upRes) => {
        if (upRes.statusCode !== 200) {
          upRes.resume();
          return reject(new Error(`Google TTS HTTP ${upRes.statusCode}`));
        }
        const chunks = [];
        upRes.on('data', d => chunks.push(d));
        upRes.on('end', () => resolve(Buffer.concat(chunks)));
        upRes.on('error', reject);
      }).on('error', reject).on('timeout', function () {
        this.destroy();
        reject(new Error('Google TTS timeout'));
      });
    });
  }

  async synthesizeBuffer(params = {}) {
    const clean = String(params.text || '').slice(0, 220).trim();
    if (!clean) {
      throw new Error('TTS text required');
    }
    const rawLang = params.lang || this.config.tts.lang || 'id';
    const mapped = TTS_LANG_MAP[String(rawLang).toLowerCase()] || { google: rawLang || 'id', speech: 'id-ID' };
    const engine = ['auto', 'edge', 'google'].includes(params.engine)
      ? params.engine
      : (this.config.tts.engine || 'auto');
    const voice = this.resolveEdgeVoice(params.voice, mapped.speech, false);
    const rate = Number(params.rate) || Number(this.config.tts.rate) || 1.0;
    const pitch = Number(params.pitch) || Number(this.config.tts.pitch) || 1.0;

    const cacheKey = `${engine}|${voice}|${mapped.google}|${rate}|${pitch}|${clean}`;
    const cached = this._cacheGet(cacheKey);
    if (cached) {
      return { buffer: cached.buffer, engine: cached.engine, cacheHit: true };
    }

    const existing = this.inFlightSynth.get(cacheKey);
    if (existing) {
      const res = await existing;
      return { ...res, cacheHit: false, deduped: true };
    }

    const synthPromise = (async () => {
      if (engine === 'google') {
        const googleBuf = await this._fetchGoogleTtsBuffer(clean.slice(0, 200), mapped.google);
        this._cacheSet(cacheKey, googleBuf, 'google');
        return { buffer: googleBuf, engine: 'google' };
      }

      if (engine === 'auto' && edgeTtsProvider.isCircuitOpen()) {
        const googleBuf = await this._fetchGoogleTtsBuffer(clean.slice(0, 200), mapped.google);
        this._cacheSet(cacheKey, googleBuf, 'google');
        return { buffer: googleBuf, engine: 'google' };
      }

      // First unknown probe in 'auto' mode: hedge Edge + Google in parallel so Call #1 has zero 403 delay
      if (engine === 'auto' && !edgeTtsProvider.hasSucceededOnce()) {
        const edgeP = edgeTtsProvider.synthesize({ text: clean, voice, rate, pitch, timeoutMs: 2000, respectCircuit: true })
          .then(buf => (buf && buf.length > 0 ? buf : Promise.reject(new Error('Empty Edge TTS'))))
          .catch(() => null);
        const googleP = this._fetchGoogleTtsBuffer(clean.slice(0, 200), mapped.google);
        googleP.catch(() => {});

        const edgeBuf = await edgeP;
        if (edgeBuf) {
          this._cacheSet(cacheKey, edgeBuf, 'edge');
          return { buffer: edgeBuf, engine: 'edge' };
        }
        const googleBuf = await googleP;
        this._cacheSet(cacheKey, googleBuf, 'google');
        return { buffer: googleBuf, engine: 'google' };
      }

      try {
        const edgeBuf = await edgeTtsProvider.synthesize({
          text: clean,
          voice,
          rate,
          pitch,
          timeoutMs: 2500,
          respectCircuit: engine === 'auto'
        });
        if (edgeBuf && edgeBuf.length > 0) {
          this._cacheSet(cacheKey, edgeBuf, 'edge');
          return { buffer: edgeBuf, engine: 'edge' };
        }
      } catch (err) {
        if (engine === 'edge') {
          console.warn('[AudioTTS] Edge TTS error, falling back to Google:', err.message);
        }
      }

      const googleBuf = await this._fetchGoogleTtsBuffer(clean.slice(0, 200), mapped.google);
      this._cacheSet(cacheKey, googleBuf, 'google');
      return { buffer: googleBuf, engine: 'google' };
    })();

    this.inFlightSynth.set(cacheKey, synthPromise);
    try {
      const result = await synthPromise;
      return { ...result, cacheHit: false };
    } finally {
      this.inFlightSynth.delete(cacheKey);
    }
  }

  prefetchChunks(chunks, { engine, voice, lang, rate, pitch } = {}) {
    if (!Array.isArray(chunks) || chunks.length === 0) return;
    for (const c of chunks.slice(0, 4)) {
      if (!c) continue;
      this.synthesizeBuffer({ text: c, engine, voice, lang, rate, pitch }).catch(() => {});
    }
  }

  /**
   * Stream TTS audio using Edge Neural TTS (with circuit breaker, hedged probe, dedup, LRU cache & Google TTS fallback)
   */
  async streamTts(params = {}, res) {
    const clean = String(params.text || '').slice(0, 220).trim();
    if (!clean) {
      res.status(400).end();
      return;
    }
    try {
      const result = await this.synthesizeBuffer(params);
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Content-Length', String(result.buffer.length));
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('X-TTS-Cache', result.cacheHit ? 'HIT' : 'MISS');
      res.setHeader('X-TTS-Engine', result.engine);
      res.end(result.buffer);
    } catch {
      if (!res.headersSent) res.status(502).end();
    }
  }

  /**
   * Stream free Google Translate TTS MP3 audio so OBS Browser Source & Electron can play Indonesian speech reliably
   */
  streamGoogleTts(text, lang = 'id', res) {
    const clean = String(text || '').slice(0, 200).trim();
    if (!clean) {
      res.status(400).end();
      return;
    }
    const mappedLang = TTS_LANG_MAP[String(lang || 'id').toLowerCase()]?.google || lang || 'id';
    const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(mappedLang)}&q=${encodeURIComponent(clean)}`;
    https.get(url, {
      agent: this._httpsAgent || undefined,
      timeout: 5000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36'
      }
    }, (upRes) => {
      if (upRes.statusCode !== 200) {
        upRes.resume();
        res.status(upRes.statusCode || 502).end();
        return;
      }
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      upRes.pipe(res);
    }).on('error', () => {
      if (!res.headersSent) res.status(502).end();
    }).on('timeout', function () {
      this.destroy();
      if (!res.headersSent) res.status(504).end();
    });
  }
}

module.exports = AudioTtsDriver;
