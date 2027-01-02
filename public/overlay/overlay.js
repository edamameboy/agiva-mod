'use strict';

const root = document.getElementById('overlay-root');
const screenStage = document.getElementById('screen-alert-stage');
const widgetStage = document.getElementById('widget-stage');

const relayPathMatch = window.location.pathname.match(/^(\/c\/[^/]+)(?:\/|$)/);
const BASE_PREFIX = relayPathMatch ? relayPathMatch[1] : '';
function resolveOverlayUrl(u) {
  if (!u || !BASE_PREFIX) return u;
  const s = String(u);
  if (s.startsWith('/') && !s.startsWith('//') && !s.startsWith(BASE_PREFIX + '/')) {
    return `${BASE_PREFIX}${s}`;
  }
  return s;
}

const urlParams = new URLSearchParams(window.location.search);
const rawWidgetParam = (urlParams.get('widget') || '').toLowerCase(); // '' | 'timer' | 'wheel' | 'goal' | 'counter' | 'winlose' | 'leaderboard' | 'gifthistory' | 'topgifterticker' | 'poll' | 'giveaway' | 'all' | 'hud' | 'giftgallery' | 'likeathon' | 'likeleaderboard' | 'likes'
const activeWidget = rawWidgetParam === 'winlose'
  ? 'counter'
  : (rawWidgetParam === 'gallery'
      ? 'giftgallery'
      : ((rawWidgetParam === 'likeleaderboard' || rawWidgetParam === 'likes')
          ? 'likeathon'
          : ((rawWidgetParam === 'topgifter' || rawWidgetParam === 'gifters')
              ? 'leaderboard'
              : (rawWidgetParam === 'gift-history'
                  ? 'gifthistory'
                  : ((rawWidgetParam === 'runninggifter' || rawWidgetParam === 'runningtext' || rawWidgetParam === 'topgifter-running')
                      ? 'topgifterticker'
                      : rawWidgetParam)))));
const activeScreen = Number(urlParams.get('screen') || 1);
const goalTypeParam = (urlParams.get('type') || 'coins').toLowerCase();
const lastTypeParam = (urlParams.get('type') || 'follower').toLowerCase();
const muteAudioParam = urlParams.get('mute') === '1';
const galleryColsOverride = urlParams.has('cols') ? Math.max(1, Math.min(10, Number(urlParams.get('cols')))) : 0;
const galleryRowsOverride = urlParams.has('rows') ? Math.max(0, Math.min(10, Number(urlParams.get('rows')))) : -1;
const galleryLayoutOverride = ['grid', 'horizontal', 'vertical'].includes((urlParams.get('layout') || '').toLowerCase())
  ? urlParams.get('layout').toLowerCase()
  : '';
const galleryLimitParam = Math.max(0, Number(urlParams.get('limit') || 0));
const galleryShowCoinsParam = urlParams.get('coins') !== '0';
const galleryTitleParam = urlParams.get('title') || '🎁 GIFT GALLERY — KIRIM GIFT UNTUK AKSI!';

const alertQueue = [];
const MAX_VISIBLE = 4;
const DISPLAY_DURATION = 4000;

let widgetsState = null;
let wheelRotationDeg = 0;
let hudEvents = [];
let hudLocked = false;
let currentViewers = 0;
let currentFollowers = 0;
let overlayChatFeed = [];
let overlayGiftFeed = [];
let sliderMappings = [];
let galleryGiftsMap = new Map();
let galleryEffectsMap = {};
let galleryPageIdx = 0;
let galleryPageTimer = null;
let goalCountdownTimer = null;
let galleryLastTriggered = new Map(); // giftId -> { user, repeatCount, expiresAt }
let activePointsDrop = null;
let masterPausedState = false;
let spotifyState = null;
let activeSongAudio = null;
let activeSongTrackId = '';
let streamBuddiesMap = new Map();
let streamBuddiesLoopRunning = false;
let socialsIdx = 0;
let socialsIntervalTimer = null;
let seasonalLoopRunning = false;
const seasonalParticles = [];
const coinJarCoins = [];
let coinJarLoopRunning = false;
const fxCanvasParticles = [];
let fxCanvasLoopRunning = false;

// ─── Audio & Free Indonesian TTS Queue ────────────────────
const ttsQueue = [];
let isPlayingTts = false;
let ttsPlaybackGen = 0;
const ttsPreloadMap = new Map();
const activeAudioElements = new Set();

function preloadTtsUrl(rawUrl) {
  if (!rawUrl) return;
  const resolved = resolveOverlayUrl(rawUrl);
  if (ttsPreloadMap.has(resolved)) return;
  while (ttsPreloadMap.size >= 6) {
    const oldestKey = ttsPreloadMap.keys().next().value;
    if (!oldestKey) break;
    ttsPreloadMap.delete(oldestKey);
  }
  try {
    const a = new Audio();
    a.preload = 'auto';
    a.src = resolved;
    a.load();
    ttsPreloadMap.set(resolved, a);
  } catch {}
}

function enqueueTts(msg) {
  if (muteAudioParam) return;
  // Only play TTS on default overlay or screen 1 (avoid echo if multiple widget sources are open)
  if (activeWidget && activeWidget !== 'hud') return;
  if (activeScreen !== 1) return;

  const maxQueue = Math.max(1, Number(msg.maxQueueLength) || 10);
  while (ttsQueue.length >= maxQueue) {
    ttsQueue.shift();
  }
  ttsQueue.push(msg);
  if (isPlayingTts) {
    const firstUrl = (Array.isArray(msg.audioUrls) && msg.audioUrls[0]) || msg.audioUrl;
    if (firstUrl) preloadTtsUrl(firstUrl);
  }
  processTtsQueue();
}

function processTtsQueue() {
  if (isPlayingTts || ttsQueue.length === 0) return;
  const item = ttsQueue.shift();
  const myGen = ttsPlaybackGen;
  isPlayingTts = true;

  const urls = Array.isArray(item.audioUrls) && item.audioUrls.length > 0
    ? item.audioUrls
    : (item.audioUrl ? [item.audioUrl] : []);

  const finish = () => {
    if (myGen !== ttsPlaybackGen) return;
    isPlayingTts = false;
    setTimeout(() => {
      if (myGen === ttsPlaybackGen) processTtsQueue();
    }, 30);
  };

  const fallbackSpeech = (textToSpeak) => {
    if (myGen !== ttsPlaybackGen) return;
    if ('speechSynthesis' in window && textToSpeak) {
      try {
        const u = new SpeechSynthesisUtterance(textToSpeak);
        u.lang = item.speechLang || (item.lang === 'en' ? 'en-US' : item.lang === 'ja' ? 'ja-JP' : 'id-ID');
        u.rate = Number(item.rate || 1.0);
        u.pitch = Number(item.pitch || 1.0);
        u.volume = Math.max(0, Math.min(1, Number(item.volume ?? 0.9)));
        u.onend = finish;
        u.onerror = finish;
        window.speechSynthesis.speak(u);
        return;
      } catch {}
    }
    finish();
  };

  if (urls.length === 0) {
    fallbackSpeech(item.text);
    return;
  }

  let chunkIdx = 0;
  const playNextChunk = () => {
    if (myGen !== ttsPlaybackGen) return;
    if (chunkIdx >= urls.length) {
      finish();
      return;
    }
    if (chunkIdx + 1 < urls.length) {
      preloadTtsUrl(urls[chunkIdx + 1]);
    }
    const url = resolveOverlayUrl(urls[chunkIdx]);
    let audio = ttsPreloadMap.get(url);
    if (audio) {
      ttsPreloadMap.delete(url);
    } else {
      audio = new Audio(url);
      audio.preload = 'auto';
    }
    audio.volume = Math.max(0, Math.min(1, Number(item.volume ?? 0.9)));
    audio.playbackRate = Math.max(0.5, Math.min(2.0, Number(item.rate ?? 1.0)));
    activeAudioElements.add(audio);

    let settled = false;
    let startWatchdog = null;
    let maxCapTimer = null;
    const clearTimers = () => {
      if (startWatchdog) { clearTimeout(startWatchdog); startWatchdog = null; }
      if (maxCapTimer) { clearTimeout(maxCapTimer); maxCapTimer = null; }
    };
    const onChunkDone = () => {
      if (settled || myGen !== ttsPlaybackGen) return;
      settled = true;
      clearTimers();
      activeAudioElements.delete(audio);
      chunkIdx++;
      playNextChunk();
    };
    const onChunkError = () => {
      if (settled || myGen !== ttsPlaybackGen) return;
      settled = true;
      clearTimers();
      activeAudioElements.delete(audio);
      try { audio.pause(); } catch {}
      const remainingText = Array.isArray(item.chunks) && item.chunks.length > chunkIdx
        ? item.chunks.slice(chunkIdx).join(' ')
        : item.text;
      fallbackSpeech(remainingText);
    };

    startWatchdog = setTimeout(onChunkError, 15000);
    maxCapTimer = setTimeout(onChunkDone, 45000);
    audio.onplaying = () => {
      if (startWatchdog) { clearTimeout(startWatchdog); startWatchdog = null; }
    };
    audio.onended = onChunkDone;
    audio.onerror = onChunkError;
    audio.play().catch(onChunkError);
  };

  playNextChunk();
}

function playSoundPayload(msg) {
  if (muteAudioParam) return;
  if (activeWidget) return;
  if (msg.screen && Number(msg.screen) !== activeScreen) return;

  if (!msg.overlap) {
    for (const a of activeAudioElements) {
      if (a.dataset?.isSoundboard === '1') {
        try { a.pause(); } catch {}
        activeAudioElements.delete(a);
      }
    }
  }

  const audio = new Audio(resolveOverlayUrl(msg.file));
  audio.dataset.isSoundboard = '1';
  audio.volume = Math.max(0, Math.min(1, Number(msg.volume ?? 0.85)));
  activeAudioElements.add(audio);
  audio.onended = () => activeAudioElements.delete(audio);
  audio.onerror = () => activeAudioElements.delete(audio);
  audio.play().catch(() => activeAudioElements.delete(audio));
}

function stopAllAudio() {
  ttsPlaybackGen++;
  ttsQueue.length = 0;
  ttsPreloadMap.clear();
  isPlayingTts = false;
  for (const a of activeAudioElements) {
    try { a.pause(); } catch {}
  }
  activeAudioElements.clear();
  if ('speechSynthesis' in window) {
    try { window.speechSynthesis.cancel(); } catch {}
  }
}

// ─── Dynamic Theme Customizer ─────────────────────────────
function hexToRgba(hex, alpha = 0.9) {
  const clean = String(hex || '#0b0f19').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(11, 15, 25, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, Number(alpha) ?? 0.9))})`;
}

function applyOverlayTheme(theme = {}) {
  if (!theme || typeof theme !== 'object') return;
  document.body.dataset.pack = theme.pack || 'default';
  const rootStyle = document.documentElement.style;
  const font = theme.fontFamily || 'Inter';
  rootStyle.setProperty('--ov-font', `'${font}', 'Inter', sans-serif`);
  rootStyle.setProperty('--ov-scale', String(Number(theme.fontSizeScale) || 1.0));
  rootStyle.setProperty('--ov-text', theme.textColor || '#f8fafc');
  rootStyle.setProperty('--ov-accent', theme.accentColor || '#6366f1');
  rootStyle.setProperty('--ov-bg', hexToRgba(theme.bgColor || '#0b0f19', theme.bgOpacity ?? 0.9));
  rootStyle.setProperty('--ov-radius', `${Number(theme.borderRadius ?? 16)}px`);

  const loadableFonts = ['Space Grotesk', 'Exo 2', 'Poppins', 'Orbitron', 'Fredoka', 'Comic Neue', 'JetBrains Mono'];
  if (loadableFonts.includes(font)) {
    let link = document.getElementById('agiva-dyn-font');
    if (!link) {
      link = document.createElement('link');
      link.id = 'agiva-dyn-font';
      link.rel = 'stylesheet';
      document.head.appendChild(link);
    }
    const href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(font).replace(/%20/g, '+')}:wght@600;700;800;900&display=swap`;
    if (link.href !== href) link.href = href;
  }

  let customEl = document.getElementById('agiva-custom-css');
  if (!customEl) {
    customEl = document.createElement('style');
    customEl.id = 'agiva-custom-css';
    document.head.appendChild(customEl);
  }
  customEl.textContent = theme.customCss || '';
}

// ─── Multi-Screen Media Alert (Per-Screen Queue) ──────────
const screenAlertQueue = [];
let isShowingScreenAlert = false;

function showScreenAlert(msg) {
  if (activeWidget) return;
  if (Number(msg.screen || 1) !== activeScreen) return;
  if (!screenStage) return;

  const maxLen = Math.max(1, Number(msg.maxQueueLength) || 10);
  while (screenAlertQueue.length >= maxLen) {
    screenAlertQueue.shift();
  }
  screenAlertQueue.push(msg);
  processScreenAlertQueue();
}

function processScreenAlertQueue() {
  if (isShowingScreenAlert || screenAlertQueue.length === 0 || !screenStage) return;
  const msg = screenAlertQueue.shift();
  isShowingScreenAlert = true;

  if (msg.soundUrl && !muteAudioParam) {
    playSoundPayload({ file: msg.soundUrl, volume: 0.85, overlap: true, screen: activeScreen });
  }

  screenStage.className = `screen-alert-stage pos-${msg.position || 'center'}`;

  const anim = widgetsState?.theme?.animation || 'pop';
  const card = document.createElement('div');
  card.className = `screen-alert-card anim-${anim}`;
  if (msg.color) {
    card.style.borderColor = msg.color;
  }
  let mediaHtml = '';
  if (msg.mediaUrl) {
    const resolvedMediaUrl = resolveOverlayUrl(msg.mediaUrl);
    const cleanMedia = msg.mediaUrl.split('?')[0].split('#')[0].toLowerCase();
    if (cleanMedia.endsWith('.mp4') || cleanMedia.endsWith('.webm')) {
      mediaHtml = `<video src="${esc(resolvedMediaUrl)}" autoplay ${muteAudioParam ? 'muted ' : ''}playsinline></video>`;
    } else if (cleanMedia.endsWith('.mp3') || cleanMedia.endsWith('.wav') || cleanMedia.endsWith('.ogg') || cleanMedia.endsWith('.m4a')) {
      if (!muteAudioParam) {
        playSoundPayload({ file: resolvedMediaUrl, volume: 0.85, overlap: true, screen: activeScreen });
      }
    } else {
      mediaHtml = `<img src="${esc(resolvedMediaUrl)}" alt="">`;
    }
  }
  card.innerHTML = `
    ${mediaHtml}
    <div class="screen-alert-title">${esc(msg.title || 'STREAM ALERT')}</div>
    ${msg.subtitle ? `<div class="screen-alert-sub">${esc(msg.subtitle)}</div>` : ''}
  `;
  screenStage.innerHTML = '';
  screenStage.appendChild(card);
  const vid = card.querySelector('video');
  if (vid) vid.play().catch(() => { vid.muted = true; vid.play().catch(() => {}); });

  const dur = Math.max(800, Number(msg.durationMs) || 4000);
  setTimeout(() => {
    card.classList.add('exit');
    setTimeout(() => {
      if (card.parentNode) card.remove();
      isShowingScreenAlert = false;
      processScreenAlertQueue();
    }, 300);
  }, dur);
}

// ─── Interactive Widget Renderers ─────────────────────────
function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return [h, m, rem].map(v => String(v).padStart(2, '0')).join(':');
}

function renderActiveWidget() {
  if (!activeWidget || !widgetStage) return;
  if (root) root.style.display = 'none';
  if (!widgetsState && activeWidget !== 'hud') return;

  if (activeWidget === 'timer') {
    const t = widgetsState.timer || {};
    if (t.hideWhenZero && Number(t.remainingSec) <= 0) {
      widgetStage.innerHTML = '';
      return;
    }
    widgetStage.innerHTML = `
      <div class="w-card">
        <div class="w-title">${esc(t.title || '⏳ SUBATHON TIMER')}</div>
        <div class="w-timer-digits" id="w-timer-digits">${fmtTime(t.remainingSec)}</div>
        <div class="w-timer-badge" id="w-timer-badge">${t.isRunning ? '🟢 RUNNING' : '⏸️ PAUSED'}</div>
      </div>
    `;
  } else if (activeWidget === 'goal') {
    const g = widgetsState.goals?.[goalTypeParam] || widgetsState.goals?.likes || { title: 'Target Goal', current: 0, target: 100 };
    const pct = Math.min(100, Math.round(((g.current || 0) / Math.max(1, g.target || 100)) * 100));
    const remSec = g.deadlineAt > Date.now() ? Math.ceil((g.deadlineAt - Date.now()) / 1000) : 0;
    const deadlineBadge = g.deadlineAt > 0
      ? `<div id="w-goal-countdown" style="margin-top:6px;text-align:right;font-size:12px;font-weight:800;color:${remSec > 0 ? '#facc15' : '#ef4444'};">${remSec > 0 ? `⏳ Sisa ${fmtTime(remSec)}` : '⌛ WAKTU HABIS'}</div>`
      : '';
    widgetStage.innerHTML = `
      <div class="w-card" style="min-width: 380px;">
        <div class="w-goal-header">
          <span>${esc(g.title)}</span>
          <span>${Number(g.current || 0).toLocaleString('id-ID')} / ${Number(g.target || 100).toLocaleString('id-ID')} (${pct}%)</span>
        </div>
        <div class="w-goal-track">
          <div class="w-goal-fill" style="width: ${pct}%;"></div>
        </div>
        ${deadlineBadge}
      </div>
    `;
  } else if (activeWidget === 'counter') {
    const c = widgetsState.counter || { title: '⚔️ REKOR TANTANGAN', wins: 0, loses: 0 };
    widgetStage.innerHTML = `
      <div class="w-card">
        <div class="w-title">${esc(c.title || '⚔️ WIN / LOSE COUNTER')}</div>
        <div class="w-counter-row">
          <div class="w-counter-box">
            <div class="w-counter-num win">${c.wins || 0}</div>
            <div class="w-counter-lbl">WIN</div>
          </div>
          <div style="font-size:24px;color:#475569;font-weight:900;">VS</div>
          <div class="w-counter-box">
            <div class="w-counter-num lose">${c.loses || 0}</div>
            <div class="w-counter-lbl">LOSE</div>
          </div>
        </div>
      </div>
    `;
  } else if (activeWidget === 'wheel') {
    const w = widgetsState.wheel || { title: '🎡 RODA GACHA', segments: [] };
    widgetStage.innerHTML = `
      <div class="w-card" style="min-width: 410px;">
        <div class="w-title">${esc(w.title || '🎡 RODA GACHA STREAMER')}</div>
        <div class="w-wheel-wrap">
          <div class="w-wheel-pointer">🔻</div>
          <canvas id="w-wheel-canvas" width="360" height="360" style="transition: transform 4.2s cubic-bezier(0.15, 0.85, 0.25, 1); transform: rotate(${wheelRotationDeg}deg);"></canvas>
        </div>
        <div class="w-wheel-winner" id="w-wheel-winner">
          ${w.lastWinner ? `🎉 Pemenang Terakhir: ${esc(w.lastWinner.label)}` : 'Menunggu putaran gift...'}
        </div>
      </div>
    `;
    drawWheelCanvas(w.segments || []);
  } else if (activeWidget === 'leaderboard') {
    const tg = widgetsState.topGifter || {};
    const s = Object.assign({
      fontFamily: 'Roboto',
      fontSize: 16,
      lineGap: 15,
      letterSpacing: 1,
      usernameColor: '#38bdf8',
      pointColor: '#e2e8f0',
      rankColor: '#e2e8f0',
      alignRight: false,
      showRank: true,
      showCrown: true,
      showTrophy: true,
      showCoin: true,
      animateCoin: true,
    }, tg.style || {});

    const fontName = String(s.fontFamily || 'Roboto');
    let tgFontLink = document.getElementById('agiva-tg-font');
    if (!tgFontLink) {
      tgFontLink = document.createElement('link');
      tgFontLink.id = 'agiva-tg-font';
      tgFontLink.rel = 'stylesheet';
      document.head.appendChild(tgFontLink);
    }
    const fontHref = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontName)}:wght@600;700;800;900&display=swap`;
    if (tgFontLink.getAttribute('href') !== fontHref) {
      tgFontLink.setAttribute('href', fontHref);
    }

    const lb = widgetsState.leaderboard || { topGifters: [] };
    const list = (Array.isArray(lb) ? lb : (lb.topGifters || [])).slice(0, 10);
    if (list.length === 0) {
      widgetStage.innerHTML = '';
      return;
    }

    const crownSvg = `<svg class="w-lk-crown" viewBox="0 0 36 26" fill="none"><path d="M3 20L1.5 6.5L10.5 13L18 3L25.5 13L34.5 6.5L33 20H3Z" fill="#facc15" stroke="#111827" stroke-width="2" stroke-linejoin="round"/><rect x="3" y="20" width="30" height="3.5" rx="1.5" fill="#eab308" stroke="#111827" stroke-width="1.5"/><text x="18" y="17.2" text-anchor="middle" fill="#ffffff" stroke="#111827" stroke-width="0.6" font-size="10.5" font-weight="900" font-family="Arial,sans-serif">1</text></svg>`;
    const fallbackAvatarSvg = `<svg viewBox="0 0 40 40" width="100%" height="100%" style="display:block;background:#e5e7eb;"><circle cx="20" cy="14.5" r="6.8" fill="#b8bec7"/><path d="M6.5 37c0-7.2 6-11.5 13.5-11.5S33.5 29.8 33.5 37" fill="#b8bec7"/></svg>`;
    const coinSvg = `<svg viewBox="0 0 24 24" width="15" height="15" style="display:block;"><circle cx="12" cy="12" r="10.5" fill="#f59e0b" stroke="#fbbf24" stroke-width="1.2"/><circle cx="12" cy="12" r="7.5" fill="#d97706" stroke="#fde68a" stroke-width="0.9"/><path d="M9 14.5V10.5L10.8 12L12 9.5L13.2 12L15 10.5V14.5H9Z" fill="#fef3c7"/></svg>`;
    const buildWreathSvg = (strokeColor) => `<svg viewBox="0 0 36 32" fill="none"><path d="M11 26.5C5.5 22.5 4 14.5 7 6.5" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round"/><path d="M9.5 23.5L5.2 22.2M7.8 19.2L3.8 17.5M7.4 14.5L4 12.2M8.8 10L6 7.5" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round"/><path d="M25 26.5C30.5 22.5 32 14.5 29 6.5" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round"/><path d="M26.5 23.5L30.8 22.2M28.2 19.2L32.2 17.5M28.6 14.5L32 12.2M27.2 10L30 7.5" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round"/></svg>`;

    const fontSize = Math.max(10, Number(s.fontSize || 16));
    const lineGap = Math.max(0, Number(s.lineGap ?? 15));
    const letterSpacing = Number(s.letterSpacing ?? 1);
    const pointSize = Math.max(11, fontSize - 2);

    const rowsHtml = list.map((entry, idx) => {
      const rank = idx + 1;
      let rankHtml = '';
      if (s.showRank !== false) {
        if (s.showTrophy !== false && rank <= 3) {
          const wColor = rank === 1 ? '#eab308' : (rank === 2 ? '#cbd5e1' : '#d97706');
          rankHtml = `<div class="w-lk-rank"><div class="w-lk-wreath r${rank}">${buildWreathSvg(wColor)}<span>${rank}</span></div></div>`;
        } else {
          rankHtml = `<div class="w-lk-rank" style="color:${esc(s.rankColor)};font-size:${fontSize}px;">${rank}.</div>`;
        }
      }

      const ringClass = rank <= 3 ? ` ring-${rank}` : '';
      const crownHtml = (rank === 1 && s.showCrown !== false) ? crownSvg : '';
      const avatarContent = entry.avatar
        ? `<img src="${esc(entry.avatar)}" alt="" style="width:100%;height:100%;object-fit:cover;">`
        : fallbackAvatarSvg;
      const coinHtml = s.showCoin !== false
        ? `<span class="w-tg-coin${s.animateCoin !== false ? ' anim' : ''}">${coinSvg}</span>`
        : '';

      return `
        <div class="w-lk-row${s.alignRight ? ' align-right' : ''}">
          ${rankHtml}
          <div class="w-lk-avatar-wrap">
            ${crownHtml}
            <div class="w-lk-avatar${ringClass}">
              <div class="w-lk-avatar-inner">${avatarContent}</div>
            </div>
          </div>
          <div class="w-lk-info">
            <div class="w-lk-user" style="color:${esc(s.usernameColor)};font-size:${fontSize}px;letter-spacing:${letterSpacing}px;">${esc(entry.user)}</div>
            <div class="w-lk-points" style="color:${esc(s.pointColor)};font-size:${pointSize}px;letter-spacing:${letterSpacing}px;">
              ${coinHtml}<span>${Number(entry.coins || 0).toLocaleString('id-ID')}</span>
            </div>
          </div>
        </div>
      `;
    }).join('');

    widgetStage.innerHTML = `<div class="w-lk-board" style="font-family:'${esc(fontName)}',sans-serif;gap:${lineGap}px;padding-top:${s.showCrown !== false ? '14px' : '12px'};">${rowsHtml}</div>`;
  } else if (activeWidget === 'poll') {
    const p = widgetsState.poll || { question: 'Live Voting', options: [] };
    const totalVotes = (p.options || []).reduce((s, o) => s + (o.votes || 0), 0);
    widgetStage.innerHTML = `
      <div class="w-card" style="min-width: 380px;">
        <div class="w-title">${p.active ? '📊 VOTING AKTIF (KETIK ANGKA DI CHAT)' : '📊 HASIL VOTING'}</div>
        <div style="font-size:15px;font-weight:800;text-align:center;margin-bottom:8px;">${esc(p.question)}</div>
        <div class="w-list">
          ${(p.options || []).map(o => {
            const pct = totalVotes > 0 ? Math.round(((o.votes || 0) / totalVotes) * 100) : 0;
            return `
              <div class="w-list-item w-poll-bar">
                <div class="w-poll-bar-fill" style="width:${pct}%;"></div>
                <span>[${esc(o.key)}] ${esc(o.label)}</span>
                <span>${o.votes || 0} (${pct}%)</span>
              </div>
            `;
          }).join('')}
        </div>
        ${p.winner ? `<div style="margin-top:8px;text-align:center;color:#22c55e;font-weight:800;">🏆 Pemenang: ${esc(p.winner.label)}</div>` : ''}
      </div>
    `;
  } else if (activeWidget === 'giveaway') {
    const gw = widgetsState.giveaway || { title: '🎁 GIVEAWAY', keyword: '!ikut', participants: [] };
    widgetStage.innerHTML = `
      <div class="w-card" style="min-width: 350px; text-align:center;">
        <div class="w-title">${esc(gw.title)}</div>
        <div style="font-size:13px;color:#cbd5e1;margin-bottom:8px;">Ketik <b style="color:#38bdf8;">${esc(gw.keyword)}</b> di chat untuk ikut!</div>
        <div style="font-size:28px;font-weight:900;color:#a855f7;">${(gw.participants || []).length} Peserta</div>
        ${gw.winner ? `<div style="margin-top:10px;padding:8px;background:rgba(34,197,94,0.2);border:1px solid #22c55e;border-radius:8px;font-weight:800;color:#4ade80;">🎉 Pemenang: @${esc(gw.winner.user)}</div>` : ''}
      </div>
    `;
  } else if (activeWidget === 'all') {
    const t = widgetsState.timer || {};
    const g = widgetsState.goals?.[goalTypeParam] || widgetsState.goals?.coins || { title: 'Target Goal', current: 0, target: 500 };
    const pct = Math.min(100, Math.round(((g.current || 0) / Math.max(1, g.target || 100)) * 100));
    const c = widgetsState.counter || { title: '⚔️ REKOR TANTANGAN', wins: 0, loses: 0 };
    const lb = widgetsState.leaderboard || { topGifters: [] };
    const gifters = (lb.topGifters || []).slice(0, 5);
    const p = widgetsState.poll || {};
    const gw = widgetsState.giveaway || {};

    let pollHtml = '';
    if (p.active) {
      const totalVotes = (p.options || []).reduce((s, o) => s + (o.votes || 0), 0);
      pollHtml = `
        <div class="w-card w-all-card">
          <div class="w-title">📊 LIVE VOTING</div>
          <div style="font-size:13px;font-weight:800;text-align:center;margin-bottom:6px;">${esc(p.question)}</div>
          <div class="w-list">
            ${(p.options || []).map(o => {
              const opct = totalVotes > 0 ? Math.round(((o.votes || 0) / totalVotes) * 100) : 0;
              return `<div class="w-list-item w-poll-bar"><div class="w-poll-bar-fill" style="width:${opct}%;"></div><span>[${esc(o.key)}] ${esc(o.label)}</span><span>${o.votes || 0} (${opct}%)</span></div>`;
            }).join('')}
          </div>
        </div>
      `;
    }

    let gwHtml = '';
    if (gw.active) {
      gwHtml = `
        <div class="w-card w-all-card" style="text-align:center;">
          <div class="w-title">${esc(gw.title || '🎁 GIVEAWAY')}</div>
          <div style="font-size:12px;color:#cbd5e1;">Ketik <b style="color:#38bdf8;">${esc(gw.keyword || '!ikut')}</b> di chat</div>
          <div style="font-size:24px;font-weight:900;color:#a855f7;margin-top:4px;">${(gw.participants || []).length} Peserta</div>
        </div>
      `;
    }

    widgetStage.innerHTML = `
      <div class="w-all-grid">
        <div class="w-card w-all-card">
          <div class="w-title">${esc(t.title || '⏳ SUBATHON TIMER')}</div>
          <div class="w-timer-digits" id="w-timer-digits" style="font-size:36px;">${fmtTime(t.remainingSec)}</div>
          <div class="w-timer-badge" id="w-timer-badge">${t.isRunning ? '🟢 RUNNING' : '⏸️ PAUSED'}</div>
        </div>
        <div class="w-card w-all-card">
          <div class="w-title">🎯 GOAL BAR</div>
          <div class="w-goal-header" style="font-size:13px;">
            <span>${esc(g.title)}</span>
            <span>${Number(g.current || 0).toLocaleString('id-ID')} / ${Number(g.target || 100).toLocaleString('id-ID')} (${pct}%)</span>
          </div>
          <div class="w-goal-track"><div class="w-goal-fill" style="width:${pct}%;"></div></div>
        </div>
        <div class="w-card w-all-card">
          <div class="w-title">${esc(c.title || '⚔️ WIN / LOSE')}</div>
          <div class="w-counter-row">
            <div class="w-counter-box"><div class="w-counter-num win" style="font-size:32px;">${c.wins || 0}</div><div class="w-counter-lbl">WIN</div></div>
            <div style="font-size:18px;color:#475569;font-weight:900;">VS</div>
            <div class="w-counter-box"><div class="w-counter-num lose" style="font-size:32px;">${c.loses || 0}</div><div class="w-counter-lbl">LOSE</div></div>
          </div>
        </div>
        <div class="w-card w-all-card">
          <div class="w-title">👑 TOP GIFTER</div>
          <div class="w-list">
            ${gifters.length === 0
              ? '<div class="w-list-item" style="justify-content:center;color:#64748b;">Belum ada gifter</div>'
              : gifters.map((gf, i) => `<div class="w-list-item"><span>#${i + 1} ${esc(gf.user)}</span><span style="color:#facc15;">${gf.coins} 💎</span></div>`).join('')}
          </div>
        </div>
        ${pollHtml}
        ${gwHtml}
      </div>
    `;
  } else if (activeWidget === 'hud') {
    renderFloatingHud();
  } else if (activeWidget === 'last') {
    const entry = widgetsState.lastX?.[lastTypeParam] || null;
    const labels = {
      follower: '👤 LAST FOLLOWER',
      gifter: '🎁 LAST GIFTER',
      subscriber: '⭐ LAST SUBSCRIBER',
      share: '🔄 LAST SHARE',
      like: '❤️ LAST LIKE',
      chatter: '💬 LAST CHATTER'
    };
    const sub = entry
      ? (entry.giftName ? `${entry.giftName} (${entry.coins}💎)` : entry.comment ? `"${entry.comment}"` : entry.count ? `${entry.count} likes` : 'Baru saja')
      : 'Menunggu event...';
    widgetStage.innerHTML = `
      <div class="w-card" style="min-width:340px; text-align:center;">
        <div class="w-title">${labels[lastTypeParam] || '✨ LAST EVENT'}</div>
        <div style="font-size:22px;font-weight:900;">${entry ? `@${esc(entry.user)}` : '—'}</div>
        <div style="font-size:13px;color:var(--ov-accent);font-weight:700;margin-top:4px;">${esc(sub)}</div>
      </div>
    `;
  } else if (activeWidget === 'chatbox') {
    widgetStage.innerHTML = `
      <div class="w-card w-feed-box">
        <div class="w-title">💬 LIVE CHAT</div>
        ${overlayChatFeed.length === 0
          ? '<div class="w-feed-row" style="color:#64748b;text-align:center;">Menunggu chat masuk...</div>'
          : overlayChatFeed.slice(0, 12).map(m => `
            <div class="w-feed-row ${m.bot ? 'bot' : ''}">
              <strong style="color:${m.bot ? '#4ade80' : 'var(--ov-accent)'};">@${esc(m.user)}:</strong> ${esc(m.text)}
            </div>
          `).join('')}
      </div>
    `;
  } else if (activeWidget === 'giftfeed') {
    widgetStage.innerHTML = `
      <div class="w-card w-feed-box">
        <div class="w-title">🎁 GIFT &amp; DONASI FEED</div>
        ${overlayGiftFeed.length === 0
          ? '<div class="w-feed-row" style="color:#64748b;text-align:center;">Belum ada gift atau donasi...</div>'
          : overlayGiftFeed.slice(0, 12).map(g => `
            <div class="w-feed-row">
              <strong>${esc(g.user)}</strong> <span style="color:#facc15;">${esc(g.detail)}</span>
            </div>
          `).join('')}
      </div>
    `;
  } else if (activeWidget === 'viewers') {
    widgetStage.innerHTML = `
      <div class="w-card" style="min-width:220px;text-align:center;">
        <div class="w-title">👁️ VIEWERS LIVE</div>
        <div style="font-size:38px;font-weight:900;color:#38bdf8;">${Number(currentViewers || 0).toLocaleString('id-ID')}</div>
      </div>
    `;
  } else if (activeWidget === 'followers') {
    const fCount = currentFollowers || widgetsState.goals?.followers?.current || 0;
    widgetStage.innerHTML = `
      <div class="w-card" style="min-width:220px;text-align:center;">
        <div class="w-title">👤 FOLLOWERS</div>
        <div style="font-size:38px;font-weight:900;color:#22c55e;">${Number(fCount).toLocaleString('id-ID')}</div>
      </div>
    `;
  } else if (activeWidget === 'slider') {
    const enabledMaps = (sliderMappings || []).filter(m => m.enabled);
    const chips = enabledMaps.length > 0
      ? enabledMaps.map(m => `<span class="w-slider-chip">🎁 ${esc(m.label || `Gift #${m.giftId}`)} → ⚡ ${esc(m.effectId === '__none__' ? 'Action' : m.effectId)}</span>`).join('')
      : '<span class="w-slider-chip">🎁 Kirim Gift untuk Memicu Efek Live!</span>';
    widgetStage.innerHTML = `
      <div class="w-card w-slider-wrap">
        <div class="w-title">🎯 INTERACTION SLIDER</div>
        <div class="w-slider-track">${chips}${chips}</div>
      </div>
    `;
  } else if (activeWidget === 'giftgallery') {
    const gg = widgetsState?.giftGallery || {};
    const st = gg.style || {};
    const fontName = st.fontFamily || 'Luckiest Guy';
    const fontSize = Math.max(10, Number(st.fontSize) || 28);
    const giftSize = Math.max(24, Math.min(160, Number(st.giftSize) || 72));
    const lineGap = Math.max(0, Number(st.lineGap ?? 12));
    const colGap = Math.max(0, Number(st.colGap ?? st.lineGap ?? 12));
    const letterSpacing = Number(st.letterSpacing ?? 1);
    const titleOffsetY = Number(st.titleOffsetY ?? 100);
    const counterOffsetY = Number(st.counterOffsetY ?? 130);
    const titleColor = st.titleColor || '#ffffff';
    const counterColor = st.counterColor || '#facc15';
    const showGift = st.showGiftImage !== false;
    const showCounter = urlParams.has('counter') ? urlParams.get('counter') !== '0' : (st.showCounter !== false);
    const layoutMode = galleryLayoutOverride || (['grid', 'horizontal', 'vertical'].includes(st.layoutMode) ? st.layoutMode : 'grid');
    const cols = galleryColsOverride || Math.max(1, Math.min(10, Number(st.columns ?? 2) || 2));
    const rows = galleryRowsOverride >= 0 ? galleryRowsOverride : Math.max(0, Math.min(10, Number(st.rows ?? 0) || 0));
    const giftOpacity = Math.max(0.1, Math.min(1, (Number(st.giftOpacity ?? 90)) / 100));

    // Dynamically load Google Font for Gift Gallery
    const fontHref = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontName).replace(/%20/g, '+')}:wght@400;700;800;900&display=swap`;
    let ggFontEl = document.getElementById('agiva-gg-font');
    if (!ggFontEl) {
      ggFontEl = document.createElement('link');
      ggFontEl.id = 'agiva-gg-font';
      ggFontEl.rel = 'stylesheet';
      document.head.appendChild(ggFontEl);
    }
    if (ggFontEl.href !== fontHref) ggFontEl.href = fontHref;

    const rawItems = Array.isArray(gg.items) && gg.items.length > 0
      ? gg.items
      : (sliderMappings || []).filter(m => m.enabled !== false).map((m, idx) => ({
          id: `map_${idx}`,
          giftId: m.giftId,
          title: m.label || `Gift #${m.giftId}`,
          current: 0,
          target: 50
        }));

    const now = Date.now();
    const items = rawItems.filter(m => !m.hidden).map(m => {
      const gInfo = galleryGiftsMap.get(String(m.giftId)) || {};
      const trig = galleryLastTriggered.get(String(m.giftId));
      const giftName = gInfo.name || m.giftName || `Gift #${m.giftId}`;
      const image = gInfo.image || m.giftImage || '';
      return {
        giftId: String(m.giftId),
        giftName,
        image,
        title: m.title || giftName,
        current: Number(m.current) || 0,
        target: Math.max(1, Number(m.target) || 50),
        isTriggered: Boolean(trig && trig.expiresAt > now),
        trig
      };
    });

    const effectiveLimit = galleryLimitParam > 0
      ? galleryLimitParam
      : ((layoutMode === 'grid' && rows > 0) ? cols * rows : 0);
    const perPage = effectiveLimit > 0 ? effectiveLimit : Math.max(1, items.length);
    const totalPages = Math.max(1, Math.ceil(items.length / perPage));
    if (galleryPageIdx >= totalPages) galleryPageIdx = 0;
    const pageItems = items.slice(galleryPageIdx * perPage, (galleryPageIdx + 1) * perPage);

    // Map vertical offset slider (default 100 / 130) relative to gift image bottom
    const titleMarginTop = Math.round(titleOffsetY - 108);
    const counterMarginTop = Math.round(counterOffsetY - titleOffsetY - fontSize * 0.95);
    const layoutClass = layoutMode === 'horizontal'
      ? 'layout-horizontal'
      : (layoutMode === 'vertical' ? 'layout-vertical' : '');

    widgetStage.innerHTML = `
      <div class="w-card w-gallery-card transparent-stage" style="font-family:'${esc(fontName)}', 'Inter', sans-serif;">
        ${pageItems.length === 0
          ? ''
          : `<div class="w-gallery-grid ${layoutClass}" style="--gallery-cols:${cols}; --gallery-row-gap:${lineGap}px; --gallery-col-gap:${colGap}px;">
              ${pageItems.map(it => `
                <div class="w-gallery-item ${it.isTriggered ? 'triggered' : ''}">
                  ${showGift ? (it.image
                    ? `<img class="w-gallery-img" src="${esc(it.image)}" alt="${esc(it.giftName)}" style="width:${giftSize}px; height:${giftSize}px; opacity:${giftOpacity};" onerror="this.style.display='none'">`
                    : `<div class="w-gallery-fallback-icon" style="width:${giftSize}px; height:${giftSize}px; font-size:${Math.round(giftSize * 0.65)}px; opacity:${giftOpacity};">🎁</div>`) : ''}
                  <div class="w-gallery-title-txt" style="color:${esc(titleColor)}; font-size:${fontSize}px; letter-spacing:${letterSpacing}px; margin-top:${showGift ? titleMarginTop : 0}px;">${esc(it.title)}</div>
                  ${showCounter ? `<div class="w-gallery-counter-txt" style="color:${esc(counterColor)}; font-size:${Math.max(12, Math.round(fontSize * 0.86))}px; letter-spacing:${letterSpacing}px; margin-top:${counterMarginTop}px;">${it.current}/${it.target}</div>` : ''}
                  ${it.isTriggered ? `<span class="w-gallery-sender">@${esc(it.trig.user)}${it.trig.repeatCount > 1 ? ` x${it.trig.repeatCount}` : ''}</span>` : ''}
                </div>
              `).join('')}
            </div>`
        }
      </div>
    `;
  } else if (activeWidget === 'dock') {
    widgetStage.style.padding = '8px';
    widgetStage.innerHTML = `
      <div class="w-dock-panel">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>🎮 AGIVA OBS DOCK</strong>
          <span style="font-size:12px;color:#38bdf8;">👁️ ${currentViewers} · 👤 ${currentFollowers}</span>
        </div>
        <div class="w-dock-btns">
          <button class="w-dock-btn" onclick="dockAction('toggle_all')">${masterPausedState ? '▶️ Resume All' : '⏸️ Pause All'}</button>
          <button class="w-dock-btn" onclick="dockAction('clear_queue')">🧹 Clear Queue</button>
          <button class="w-dock-btn" onclick="dockAction('skip_tts')">🔇 Skip TTS</button>
          <button class="w-dock-btn" onclick="dockAction('spin_wheel')">🎡 Spin Wheel</button>
          <button class="w-dock-btn" onclick="dockAction('points_drop')">🎁 Points Drop</button>
          <button class="w-dock-btn" onclick="dockAction('win_add')">🏆 +1 Win</button>
        </div>
        <div style="font-size:11px;font-weight:800;color:#94a3b8;">RECENT FEED</div>
        <div style="display:flex;flex-direction:column;gap:4px;max-height:260px;overflow-y:auto;">
          ${overlayGiftFeed.slice(0, 6).map(g => `<div class="w-feed-row">🎁 <strong>${esc(g.user)}</strong>: ${esc(g.detail)}</div>`).join('')}
          ${overlayChatFeed.slice(0, 6).map(c => `<div class="w-feed-row">💬 <strong>${esc(c.user)}</strong>: ${esc(c.text)}</div>`).join('')}
        </div>
      </div>
    `;
  } else if (activeWidget === 'topgift') {
    const tg = widgetsState.records?.topGift;
    widgetStage.innerHTML = `
      <div class="w-card" style="min-width:320px;text-align:center;">
        <div class="w-title">💎 TOP GIFT SESI INI</div>
        <div style="font-size:22px;font-weight:900;">${tg ? esc(tg.user) : '—'}</div>
        <div style="font-size:14px;color:#facc15;font-weight:800;margin-top:4px;">${tg ? `${esc(tg.giftName)} (${tg.coins} 💎)` : 'Belum ada gift'}</div>
      </div>
    `;
  } else if (activeWidget === 'topstreak') {
    const ts = widgetsState.records?.topStreak;
    widgetStage.innerHTML = `
      <div class="w-card" style="min-width:320px;text-align:center;">
        <div class="w-title">🔥 TOP COMBO STREAK</div>
        <div style="font-size:22px;font-weight:900;">${ts ? esc(ts.user) : '—'}</div>
        <div style="font-size:14px;color:#fb923c;font-weight:800;margin-top:4px;">${ts ? `${esc(ts.giftName)} x${ts.repeatCount} (${ts.coins} 💎)` : 'Belum ada streak'}</div>
      </div>
    `;
  } else if (activeWidget === 'gifthistory') {
    const st = Object.assign({
      maxItems: 5,
      fontSize: 16,
      textColor: '#ffffff',
      coinColor: '#facc15',
      bgOpacity: 60,
      showAvatar: true,
      showGiftImage: true,
      showCoins: true,
    }, widgetsState.topGifter?.giftHistoryStyle || {});
    const list = (widgetsState.giftHistory || []).slice(0, Math.max(1, Number(st.maxItems) || 5));
    if (list.length === 0) {
      widgetStage.innerHTML = '';
      return;
    }
    const fallbackAvatarSvg = `<svg viewBox="0 0 40 40" width="100%" height="100%" style="display:block;background:#e5e7eb;"><circle cx="20" cy="14.5" r="6.8" fill="#b8bec7"/><path d="M6.5 37c0-7.2 6-11.5 13.5-11.5S33.5 29.8 33.5 37" fill="#b8bec7"/></svg>`;
    const bgAlpha = Math.max(0, Math.min(100, Number(st.bgOpacity ?? 60))) / 100;
    const fSize = Math.max(10, Number(st.fontSize) || 16);
    widgetStage.innerHTML = `<div class="w-gh-list">${list.map(item => `
      <div class="w-gh-row" style="background:rgba(128, 134, 144, ${bgAlpha});font-size:${fSize}px;">
        <div class="w-gh-left">
          ${st.showAvatar !== false ? `<div class="w-gh-avatar">${item.avatar ? `<img src="${esc(item.avatar)}" alt="" style="width:100%;height:100%;object-fit:cover;">` : fallbackAvatarSvg}</div>` : ''}
          <div class="w-gh-info">
            <div class="w-gh-user" style="color:${esc(st.textColor)};">${esc(item.user)}</div>
            <div class="w-gh-sub" style="color:${esc(st.textColor)};font-size:${Math.max(12, fSize - 1)}px;">${esc(item.giftName || 'Gift')} &nbsp;${Number(item.repeatCount || 1)}x</div>
          </div>
        </div>
        <div class="w-gh-right">
          ${st.showCoins !== false ? `<div class="w-gh-coins" style="color:${esc(st.coinColor)};">${Number(item.coins || 0).toLocaleString('id-ID')} Coin</div>` : ''}
          ${st.showGiftImage !== false ? (item.giftImage ? `<img src="${esc(item.giftImage)}" alt="" class="w-gh-gift">` : '<span class="w-gh-gift">🌹</span>') : ''}
        </div>
      </div>
    `).join('')}</div>`;
  } else if (activeWidget === 'topgifterticker') {
    const st = Object.assign({
      speedPxPerSec: 100,
      repeatGap: 80,
      direction: 'left',
      shortBehavior: 'scroll',
      bgColor: '#5f9ea0',
      bgOpacity: 100,
      paddingY: 10,
      borderRadius: 0,
      fontFamily: 'Roboto',
      textColor: '#ffffff',
      fontSize: 24,
      fontWeight: 700,
      letterSpacing: 0,
      limit: 10,
      prefix: '',
      separator: '|',
      coinLabel: 'Coin',
      avatarShape: 'rounded',
      showRank: true,
      showAvatar: true,
      showCoins: true,
    }, widgetsState.topGifter?.runningGifterStyle || {});

    const lb = widgetsState.leaderboard || { topGifters: [] };
    const rawList = Array.isArray(lb) ? lb : (lb.topGifters || []);
    const list = rawList.slice(0, Math.max(1, Number(st.limit) || 10));
    if (list.length === 0) {
      widgetStage.innerHTML = '';
      return;
    }

    const fontName = String(st.fontFamily || 'Roboto');
    let rtFontLink = document.getElementById('agiva-rt-font');
    if (!rtFontLink) {
      rtFontLink = document.createElement('link');
      rtFontLink.id = 'agiva-rt-font';
      rtFontLink.rel = 'stylesheet';
      document.head.appendChild(rtFontLink);
    }
    const fontHref = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontName)}:wght@400;500;600;700;800;900&display=swap`;
    if (rtFontLink.getAttribute('href') !== fontHref) {
      rtFontLink.setAttribute('href', fontHref);
    }

    const hexClean = String(st.bgColor || '#5f9ea0').replace('#', '').trim();
    const hexFull = hexClean.length === 3 ? hexClean.split('').map(c => c + c).join('') : hexClean.padEnd(6, '0').slice(0, 6);
    const hexNum = parseInt(hexFull, 16);
    const bgR = Number.isNaN(hexNum) ? 95 : (hexNum >> 16) & 255;
    const bgG = Number.isNaN(hexNum) ? 158 : (hexNum >> 8) & 255;
    const bgB = Number.isNaN(hexNum) ? 160 : hexNum & 255;
    const bgAlpha = Math.max(0, Math.min(100, Number(st.bgOpacity ?? 100))) / 100;

    const fallbackAvatarSvg = `<svg viewBox="0 0 40 40" width="100%" height="100%" style="display:block;background:#e5e7eb;"><circle cx="20" cy="14.5" r="6.8" fill="#b8bec7"/><path d="M6.5 37c0-7.2 6-11.5 13.5-11.5S33.5 29.8 33.5 37" fill="#b8bec7"/></svg>`;
    const speedPxPerSec = Math.max(20, Math.min(400, Number(st.speedPxPerSec ?? 100) || 100));
    const repeatGap = Math.max(0, Math.min(300, Number(st.repeatGap ?? 80)));
    const direction = st.direction === 'right' ? 'right' : 'left';
    const shortBehavior = ['scroll', 'static_center', 'static_left'].includes(st.shortBehavior) ? st.shortBehavior : 'scroll';
    const paddingY = Math.max(0, Math.min(60, Number(st.paddingY ?? 10)));
    const borderRadius = Math.max(0, Math.min(40, Number(st.borderRadius ?? 0)));
    const fSize = Math.max(10, Math.min(64, Number(st.fontSize) || 24));
    const fWeight = Math.max(400, Math.min(900, Number(st.fontWeight) || 700));
    const letterSpacing = Number(st.letterSpacing ?? 0);
    const prefix = String(st.prefix || '').trim();
    const sep = st.separator || '|';
    const coinLabel = st.coinLabel || 'Coin';
    const avatarRadius = st.avatarShape === 'circle' ? '50%' : '4px';

    const itemStyle = `font-size:${fSize}px;color:${esc(st.textColor)};font-weight:${fWeight};letter-spacing:${letterSpacing}px;`;
    const sepStyle = `font-size:${fSize}px;color:${esc(st.textColor)};font-weight:${fWeight};`;
    const prefixHtml = prefix
      ? `<span class="w-rt-item" style="${itemStyle}">${esc(prefix)}</span><span class="w-rt-sep" style="${sepStyle}">${esc(sep)}</span>`
      : '';
    const itemsHtml = list.map((r, i) => `
      <span class="w-rt-item" style="${itemStyle}">
        <span>${st.showRank !== false ? `${i + 1}. ` : ''}${esc(r.user)}</span>
        ${st.showAvatar !== false ? `<span class="w-rt-avatar" style="border-radius:${avatarRadius};">${r.avatar ? `<img src="${esc(r.avatar)}" alt="" style="width:100%;height:100%;object-fit:cover;">` : fallbackAvatarSvg}</span>` : ''}
        ${st.showCoins !== false ? `<span>(${Number(r.coins || 0)} ${esc(coinLabel)})</span>` : ''}
      </span>
      ${i < list.length - 1 ? `<span class="w-rt-sep" style="${sepStyle}">${esc(sep)}</span>` : ''}
    `).join('');

    const stripHtml = `<span class="w-rt-strip" style="padding-right:${repeatGap}px;">${prefixHtml}${itemsHtml}</span>`;
    const barStyle = `background:rgba(${bgR},${bgG},${bgB},${bgAlpha});padding:${paddingY}px 0;border-radius:${borderRadius}px;font-family:'${esc(fontName)}',sans-serif;`;
    widgetStage.innerHTML = `
      <div class="w-rt-bar" style="${barStyle}">
        <div class="w-rt-track">${stripHtml}</div>
      </div>
    `;
    requestAnimationFrame(() => {
      const bar = widgetStage.querySelector('.w-rt-bar');
      const track = widgetStage.querySelector('.w-rt-track');
      const strip = widgetStage.querySelector('.w-rt-strip');
      if (!bar || !track || !strip) return;
      const stripWidth = Math.max(1, Math.round(strip.getBoundingClientRect().width));
      const viewportWidth = Math.max(1, Math.round(bar.getBoundingClientRect().width));
      if (stripWidth < viewportWidth && shortBehavior !== 'scroll') {
        track.className = 'w-rt-track is-static';
        track.style.justifyContent = shortBehavior === 'static_center' ? 'center' : 'flex-start';
        strip.style.paddingRight = '0px';
        return;
      }
      const copies = Math.max(2, Math.ceil(viewportWidth / stripWidth) + 1);
      track.innerHTML = stripHtml.repeat(copies);
      const cycleSec = Math.max(1, stripWidth / speedPxPerSec);
      track.style.setProperty('--rt-shift', `-${stripWidth}px`);
      track.style.animationDuration = `${cycleSec.toFixed(2)}s`;
      track.className = `w-rt-track ${direction === 'right' ? 'dir-right' : 'dir-left'}`;
    });
  } else if (activeWidget === 'giftcounter') {
    const slots = (widgetsState.giftCounters || []).filter(s => s.enabled);
    widgetStage.innerHTML = `
      <div class="w-card" style="min-width:340px;">
        <div class="w-title">🎁 GIFT COUNTER</div>
        <div class="w-list">
          ${slots.length === 0
            ? '<div class="w-list-item">Tidak ada slot aktif</div>'
            : slots.map(s => `<div class="w-list-item"><span>${esc(s.label)}</span><span style="color:#facc15;">${s.count || 0}${s.target ? ` / ${s.target}` : ''}</span></div>`).join('')}
        </div>
      </div>
    `;
  } else if (activeWidget === 'giftbattle') {
    const gb = widgetsState.giftBattle || {};
    const lScore = Number(gb.left?.score) || 0;
    const rScore = Number(gb.right?.score) || 0;
    const total = lScore + rScore;
    const lPct = total > 0 ? Math.round((lScore / total) * 100) : 50;
    const rPct = 100 - lPct;
    widgetStage.innerHTML = `
      <div class="w-card" style="min-width:420px;">
        <div class="w-title">${esc(gb.title || '⚔️ GIFT BATTLE')} (Target ${gb.target || 50})</div>
        <div style="display:flex;justify-content:space-between;font-size:13px;font-weight:800;">
          <span style="color:${esc(gb.left?.color || '#3b82f6')};">${esc(gb.left?.label || 'LEFT')}: ${lScore}</span>
          <span style="color:${esc(gb.right?.color || '#ef4444')};">${rScore} :${esc(gb.right?.label || 'RIGHT')}</span>
        </div>
        <div class="w-battle-bar">
          <div class="w-battle-left" style="width:${lPct}%;background:${esc(gb.left?.color || '#3b82f6')};">${lPct}%</div>
          <div class="w-battle-right" style="width:${rPct}%;background:${esc(gb.right?.color || '#ef4444')};">${rPct}%</div>
        </div>
        ${gb.winner ? `<div style="text-align:center;color:#facc15;font-weight:900;font-size:15px;">🏆 PEMENANG: ${esc(gb.winner.label)}!</div>` : ''}
      </div>
    `;
  } else if (activeWidget === 'coinmatch') {
    const cm = widgetsState.coinMatch || {};
    const list = widgetsState.coinMatchLeaderboard || [];
    widgetStage.innerHTML = `
      <div class="w-card" style="min-width:360px;">
        <div class="w-title">${esc(cm.title || '🏆 COIN MATCH')} · ⏳ ${fmtTime(cm.remainingSec)}</div>
        <div class="w-list">
          ${list.length === 0
            ? '<div class="w-list-item" style="justify-content:center;color:#64748b;">Menunggu penawaran gift...</div>'
            : list.slice(0, 5).map((e, i) => `<div class="w-list-item"><span>#${i + 1} ${esc(e.user)}</span><span style="color:#facc15;">${e.coins} 💎</span></div>`).join('')}
        </div>
      </div>
    `;
  } else if (activeWidget === 'likeathon') {
    const lk = widgetsState.likeathon || {};
    const s = Object.assign({
      fontFamily: 'Roboto',
      fontSize: 16,
      lineGap: 15,
      letterSpacing: 1,
      usernameColor: '#38bdf8',
      pointColor: '#e2e8f0',
      rankColor: '#e2e8f0',
      alignRight: false,
      showRank: true,
      showCrown: true,
      showTrophy: true,
      showHeart: true,
      animateHeart: true,
    }, lk.style || {});

    const fontName = String(s.fontFamily || 'Roboto');
    let lkFontLink = document.getElementById('agiva-lk-font');
    if (!lkFontLink) {
      lkFontLink = document.createElement('link');
      lkFontLink.id = 'agiva-lk-font';
      lkFontLink.rel = 'stylesheet';
      document.head.appendChild(lkFontLink);
    }
    const fontHref = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontName)}:wght@600;700;800;900&display=swap`;
    if (lkFontLink.getAttribute('href') !== fontHref) {
      lkFontLink.setAttribute('href', fontHref);
    }

    const list = (widgetsState.likeathonLeaderboard || []).slice(0, 10);
    if (list.length === 0) {
      widgetStage.innerHTML = '';
      return;
    }

    const crownSvg = `<svg class="w-lk-crown" viewBox="0 0 36 26" fill="none"><path d="M3 20L1.5 6.5L10.5 13L18 3L25.5 13L34.5 6.5L33 20H3Z" fill="#facc15" stroke="#111827" stroke-width="2" stroke-linejoin="round"/><rect x="3" y="20" width="30" height="3.5" rx="1.5" fill="#eab308" stroke="#111827" stroke-width="1.5"/><text x="18" y="17.2" text-anchor="middle" fill="#ffffff" stroke="#111827" stroke-width="0.6" font-size="10.5" font-weight="900" font-family="Arial,sans-serif">1</text></svg>`;
    const fallbackAvatarSvg = `<svg viewBox="0 0 40 40" width="100%" height="100%" style="display:block;background:#e5e7eb;"><circle cx="20" cy="14.5" r="6.8" fill="#b8bec7"/><path d="M6.5 37c0-7.2 6-11.5 13.5-11.5S33.5 29.8 33.5 37" fill="#b8bec7"/></svg>`;
    const heartSvg = `<svg viewBox="0 0 24 24" width="14" height="14" fill="#ef4444" style="display:block;"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>`;
    const buildWreathSvg = (strokeColor) => `<svg viewBox="0 0 36 32" fill="none"><path d="M11 26.5C5.5 22.5 4 14.5 7 6.5" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round"/><path d="M9.5 23.5L5.2 22.2M7.8 19.2L3.8 17.5M7.4 14.5L4 12.2M8.8 10L6 7.5" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round"/><path d="M25 26.5C30.5 22.5 32 14.5 29 6.5" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round"/><path d="M26.5 23.5L30.8 22.2M28.2 19.2L32.2 17.5M28.6 14.5L32 12.2M27.2 10L30 7.5" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round"/></svg>`;

    const fontSize = Math.max(10, Number(s.fontSize || 16));
    const lineGap = Math.max(0, Number(s.lineGap ?? 15));
    const letterSpacing = Number(s.letterSpacing ?? 1);
    const pointSize = Math.max(11, fontSize - 2);

    const rowsHtml = list.map((entry, idx) => {
      const rank = idx + 1;
      let rankHtml = '';
      if (s.showRank !== false) {
        if (s.showTrophy !== false && rank <= 3) {
          const wColor = rank === 1 ? '#eab308' : (rank === 2 ? '#cbd5e1' : '#d97706');
          rankHtml = `<div class="w-lk-rank"><div class="w-lk-wreath r${rank}">${buildWreathSvg(wColor)}<span>${rank}</span></div></div>`;
        } else {
          rankHtml = `<div class="w-lk-rank" style="color:${esc(s.rankColor)};font-size:${fontSize}px;">${rank}.</div>`;
        }
      }

      const ringClass = rank <= 3 ? ` ring-${rank}` : '';
      const crownHtml = (rank === 1 && s.showCrown !== false) ? crownSvg : '';
      const avatarContent = entry.avatar
        ? `<img src="${esc(entry.avatar)}" alt="" style="width:100%;height:100%;object-fit:cover;">`
        : fallbackAvatarSvg;
      const heartHtml = s.showHeart !== false
        ? `<span class="w-lk-heart${s.animateHeart !== false ? ' pulse' : ''}">${heartSvg}</span>`
        : '';

      return `
        <div class="w-lk-row${s.alignRight ? ' align-right' : ''}">
          ${rankHtml}
          <div class="w-lk-avatar-wrap">
            ${crownHtml}
            <div class="w-lk-avatar${ringClass}">
              <div class="w-lk-avatar-inner">${avatarContent}</div>
            </div>
          </div>
          <div class="w-lk-info">
            <div class="w-lk-user" style="color:${esc(s.usernameColor)};font-size:${fontSize}px;letter-spacing:${letterSpacing}px;">${esc(entry.user)}</div>
            <div class="w-lk-points" style="color:${esc(s.pointColor)};font-size:${pointSize}px;letter-spacing:${letterSpacing}px;">
              ${heartHtml}<span>${Number(entry.likes || 0).toLocaleString('id-ID')}</span>
            </div>
          </div>
        </div>
      `;
    }).join('');

    widgetStage.innerHTML = `<div class="w-lk-board" style="font-family:'${esc(fontName)}',sans-serif;gap:${lineGap}px;">${rowsHtml}</div>`;
  } else if (activeWidget === 'coinjar') {
    const cj = widgetsState.coinJar || { title: '🪙 COIN JAR', totalCoins: 0, capacityCoins: 500 };
    if (!document.getElementById('w-coinjar-canvas')) {
      widgetStage.innerHTML = `
        <div class="w-card" style="text-align:center;min-width:310px;">
          <div class="w-title" id="w-coinjar-title">${esc(cj.title || '🪙 COIN JAR')}</div>
          <canvas id="w-coinjar-canvas" width="260" height="300" style="display:block;margin:0 auto;"></canvas>
          <div id="w-coinjar-total" style="margin-top:6px;font-weight:900;color:#facc15;">${cj.totalCoins || 0} / ${cj.capacityCoins || 500} 💎</div>
        </div>
      `;
      startCoinJarPhysicsLoop();
    } else {
      const totEl = document.getElementById('w-coinjar-total');
      if (totEl) totEl.textContent = `${cj.totalCoins || 0} / ${cj.capacityCoins || 500} 💎`;
    }
  } else if (['firework', 'cannon', 'likefountain', 'emojify'].includes(activeWidget)) {
    if (!document.getElementById('w-fx-stage')) {
      widgetStage.style.padding = '0';
      widgetStage.innerHTML = `<div class="w-fx-stage" id="w-fx-stage"><canvas id="w-fx-canvas" style="width:100%;height:100%;display:block;"></canvas></div>`;
      startFxCanvasLoop();
    }
  } else if (activeWidget === 'frame') {
    widgetStage.innerHTML = `
      <div class="w-frame-box">
        <div class="w-frame-banner">🎮 AGIVA LIVE STREAM</div>
      </div>
    `;
  } else if (activeWidget === 'song-request' || activeWidget === 'spotify') {
    const cur = spotifyState?.currentTrack || null;
    const q = (spotifyState?.queue || []).slice(0, 4);
    const cmd = spotifyState?.config?.commandPlay || '!play';
    const coverHtml = cur?.coverUrl
      ? `<img src="${esc(cur.coverUrl)}" alt="" style="width:68px;height:68px;border-radius:12px;object-fit:cover;border:2px solid var(--ov-accent, #10b981);flex-shrink:0;">`
      : `<div style="width:68px;height:68px;border-radius:12px;background:rgba(16,185,129,0.2);border:2px solid #10b981;display:flex;align-items:center;justify-content:center;font-size:30px;flex-shrink:0;">🎵</div>`;

    widgetStage.innerHTML = `
      <div class="w-card" style="min-width: 390px; max-width: 460px;">
        <div class="w-title" style="display:flex;justify-content:space-between;align-items:center;">
          <span>🎵 SONG REQUEST LIVE</span>
          <span style="font-size:11px;color:#4ade80;">Ketik ${esc(cmd)} &lt;judul&gt;</span>
        </div>
        ${cur ? `
          <div style="display:flex;gap:12px;align-items:center;background:rgba(15,23,42,0.65);padding:10px;border-radius:12px;border:1px solid rgba(255,255,255,0.12);">
            ${coverHtml}
            <div style="min-width:0;flex:1;">
              <div style="font-size:15px;font-weight:900;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(cur.title)}</div>
              <div style="font-size:12px;font-weight:700;color:#38bdf8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px;">${esc(cur.artist)}</div>
              <div style="font-size:11px;color:#cbd5e1;margin-top:4px;">🎧 Req by <strong style="color:#facc15;">@${esc(cur.requestedByName || cur.requestedBy || 'Viewer')}</strong></div>
            </div>
          </div>
        ` : `
          <div style="text-align:center;padding:14px 8px;color:#94a3b8;font-size:13px;">
            Belum ada lagu diputar.<br>Ketik <strong style="color:#4ade80;">${esc(cmd)} Judul Lagu</strong> di Live Chat!
          </div>
        `}
        ${q.length > 0 ? `
          <div style="margin-top:10px;">
            <div style="font-size:11px;font-weight:800;color:#94a3b8;text-transform:uppercase;margin-bottom:6px;">Antrean Berikutnya (${spotifyState.queue.length})</div>
            <div class="w-list">
              ${q.map((item, idx) => `
                <div class="w-list-item" style="font-size:12px;padding:6px 10px;">
                  <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:250px;">#${idx + 1} ${esc(item.title)} — ${esc(item.artist)}</span>
                  <span style="color:#facc15;font-size:11px;">@${esc(item.requestedByName || item.requestedBy)}</span>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}
      </div>
    `;

    // Optional preview audio playback on song-request widget
    if (cur && cur.id !== activeSongTrackId) {
      activeSongTrackId = cur.id;
      if (activeSongAudio) {
        try { activeSongAudio.pause(); } catch {}
        activeSongAudio = null;
      }
      if (!muteAudioParam && spotifyState?.config?.autoPlayOverlayAudio !== false && cur.previewUrl) {
        try {
          const aud = new Audio(cur.previewUrl);
          aud.volume = 0.8;
          activeSongAudio = aud;
          aud.onended = () => {
            fetch(resolveOverlayUrl('/api/spotify/skip'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: 'AutoNext' }) }).catch(() => {});
          };
          aud.play().catch(() => {});
        } catch {}
      }
    } else if (!cur && activeSongAudio) {
      activeSongTrackId = '';
      try { activeSongAudio.pause(); } catch {}
      activeSongAudio = null;
    }
  } else if (activeWidget === 'streambuddies' || activeWidget === 'buddies') {
    if (!document.getElementById('w-buddies-stage')) {
      widgetStage.style.padding = '0';
      widgetStage.innerHTML = `<div id="w-buddies-stage" style="position:fixed;left:0;right:0;bottom:0;height:180px;overflow:hidden;pointer-events:none;"></div>`;
      // Seed buddies from leaderboard topGifters if empty
      const gifters = widgetsState?.leaderboard?.topGifters || [];
      gifters.slice(0, widgetsState?.streamBuddies?.maxBuddies || 8).forEach((g) => {
        upsertStreamBuddy(g.user, '', '');
      });
      if (streamBuddiesMap.size === 0) {
        upsertStreamBuddy('Streamer_Agiva', '', '👋 Halo semuanya!');
      }
      startStreamBuddiesLoop();
    }
  } else if (activeWidget === 'penalty' || activeWidget === 'penaltybattle') {
    const pb = widgetsState?.penaltyBattle || { title: '⚽ PENALTY BATTLE', goals: 0, saves: 0, keeperDir: 'center', lastShot: null, minCoinsToShoot: 5 };
    const shot = pb.lastShot;
    const posMap = { left: '18%', center: '50%', right: '82%' };
    const keeperX = posMap[shot ? shot.keeperDir : (pb.keeperDir || 'center')] || '50%';
    const ballX = shot ? (posMap[shot.shotDir] || '50%') : '50%';
    const ballY = shot ? '28px' : '115px';

    widgetStage.innerHTML = `
      <div class="w-card" style="min-width: 410px; text-align:center;">
        <div class="w-title">${esc(pb.title || '⚽ PENALTY BATTLE')}</div>
        <div style="display:flex;justify-content:space-around;font-weight:900;font-size:15px;margin-bottom:8px;">
          <span style="color:#4ade80;">⚽ GOL: ${pb.goals || 0}</span>
          <span style="font-size:11px;color:#94a3b8;align-self:center;">Gift min ${pb.minCoinsToShoot || 5}💎 / Chat !kiri !tengah !kanan</span>
          <span style="color:#f43f5e;">🧤 SAVE: ${pb.saves || 0}</span>
        </div>
        <div style="position:relative;height:150px;background:linear-gradient(180deg,#064e3b,#047857);border:3px solid #fff;border-radius:12px;overflow:hidden;">
          <div style="position:absolute;top:8px;left:10%;right:10%;height:70px;border:3px solid rgba(255,255,255,0.85);border-bottom:none;border-radius:6px 6px 0 0;"></div>
          <div id="w-penalty-keeper" style="position:absolute;top:36px;left:${keeperX};transform:translateX(-50%);font-size:34px;transition:left 0.35s ease;">🧤</div>
          <div id="w-penalty-ball" style="position:absolute;top:${ballY};left:${ballX};transform:translateX(-50%);font-size:26px;transition:all 0.35s cubic-bezier(0.2,0.9,0.3,1);">⚽</div>
        </div>
        <div id="w-penalty-banner" style="margin-top:8px;font-weight:900;font-size:13px;color:${shot ? (shot.isGoal ? '#4ade80' : '#facc15') : '#cbd5e1'};">
          ${shot
            ? (shot.isGoal
              ? `🎉 GOOOLL! @${esc(shot.user)} mengecoh kiper (${shot.shotDir.toUpperCase()})!`
              : `🧤 DITANGKAP KIPER! Tendangan @${esc(shot.user)} ke ${shot.shotDir.toUpperCase()} terbaca!`)
            : 'Kirim Gift atau ketik !penalti kiri/tengah/kanan untuk menendang!'}
        </div>
      </div>
    `;
  } else if (activeWidget === 'socials') {
    const soc = widgetsState?.socials || { enabled: true, intervalSec: 6, items: [] };
    const items = Array.isArray(soc.items) && soc.items.length > 0
      ? soc.items
      : [{ platform: 'tiktok', icon: '🎵', handle: '@agiva.live' }];
    const curItem = items[socialsIdx % items.length];

    widgetStage.innerHTML = `
      <div class="w-card" style="min-width: 310px; display:flex; align-items:center; gap:12px; padding:12px 18px;">
        <div style="font-size:28px;">${esc(curItem.icon || '🔗')}</div>
        <div>
          <div style="font-size:10px;font-weight:800;text-transform:uppercase;color:#38bdf8;letter-spacing:1px;">${esc(curItem.platform || 'SOCIAL')}</div>
          <div style="font-size:17px;font-weight:900;color:#fff;">${esc(curItem.handle)}</div>
        </div>
      </div>
    `;
    if (!socialsIntervalTimer) {
      socialsIntervalTimer = setInterval(() => {
        socialsIdx++;
        if (activeWidget === 'socials') renderActiveWidget();
      }, Math.max(2000, (Number(soc.intervalSec) || 6) * 1000));
    }
  } else if (activeWidget === 'seasonal' || activeWidget === 'snow') {
    if (!document.getElementById('w-seasonal-canvas')) {
      widgetStage.style.padding = '0';
      widgetStage.innerHTML = `<canvas id="w-seasonal-canvas" style="position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;"></canvas>`;
      startSeasonalFxLoop();
    }
  }
}

const BUDDY_AVATARS = ['🦊', '🐱', '🐼', '🐯', '🐸', '🐧', '🦄', '🐲', '🐹', '🐰'];

function upsertStreamBuddy(user, avatar = '', bubbleText = '') {
  if (!user) return;
  const maxB = Math.max(1, Number(widgetsState?.streamBuddies?.maxBuddies) || 8);
  let b = streamBuddiesMap.get(user);
  if (!b) {
    if (streamBuddiesMap.size >= maxB) {
      const oldestKey = streamBuddiesMap.keys().next().value;
      if (oldestKey) streamBuddiesMap.delete(oldestKey);
    }
    const idx = streamBuddiesMap.size;
    b = {
      user,
      avatar,
      emoji: BUDDY_AVATARS[idx % BUDDY_AVATARS.length],
      x: 10 + Math.random() * 75,
      vx: (Math.random() < 0.5 ? -1 : 1) * (0.08 + Math.random() * 0.08),
      bubble: '',
      bubbleUntil: 0
    };
    streamBuddiesMap.set(user, b);
  }
  if (avatar) b.avatar = avatar;
  if (bubbleText) {
    b.bubble = bubbleText;
    b.bubbleUntil = Date.now() + 5500;
  }
}

function startStreamBuddiesLoop() {
  if (streamBuddiesLoopRunning) return;
  streamBuddiesLoopRunning = true;
  const tick = () => {
    const stage = document.getElementById('w-buddies-stage');
    if (!stage) {
      streamBuddiesLoopRunning = false;
      return;
    }
    const now = Date.now();
    let html = '';
    for (const b of streamBuddiesMap.values()) {
      b.x += b.vx;
      if (b.x < 4) { b.x = 4; b.vx = Math.abs(b.vx); }
      if (b.x > 92) { b.x = 92; b.vx = -Math.abs(b.vx); }
      const showBubble = b.bubble && now < b.bubbleUntil;
      const flip = b.vx < 0 ? 'scaleX(-1)' : 'scaleX(1)';
      const avatarHtml = b.avatar
        ? `<img src="${esc(b.avatar)}" alt="" style="width:42px;height:42px;border-radius:50%;border:2px solid #38bdf8;object-fit:cover;display:block;margin:0 auto;">`
        : `<div style="font-size:34px;line-height:1;transform:${flip};">${b.emoji}</div>`;
      html += `
        <div style="position:absolute;bottom:8px;left:${b.x.toFixed(2)}%;transform:translateX(-50%);text-align:center;transition:left 0.05s linear;">
          ${showBubble ? `<div style="background:rgba(15,23,42,0.92);color:#fff;border:1px solid #38bdf8;border-radius:10px;padding:4px 8px;font-size:11px;font-weight:700;white-space:nowrap;max-width:190px;overflow:hidden;text-overflow:ellipsis;margin-bottom:4px;">${esc(b.bubble)}</div>` : ''}
          ${avatarHtml}
          <div style="font-size:10px;font-weight:800;color:#f8fafc;background:rgba(0,0,0,0.65);padding:1px 6px;border-radius:999px;margin-top:2px;white-space:nowrap;">@${esc(b.user)}</div>
        </div>
      `;
    }
    stage.innerHTML = html;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function startSeasonalFxLoop() {
  if (seasonalLoopRunning) return;
  seasonalLoopRunning = true;
  const step = () => {
    const canvas = document.getElementById('w-seasonal-canvas');
    if (!canvas) { seasonalLoopRunning = false; return; }
    const w = canvas.width = window.innerWidth || 1280;
    const h = canvas.height = window.innerHeight || 720;
    const ctx = canvas.getContext('2d');
    const mode = (urlParams.get('type') || widgetsState?.seasonalFx?.mode || 'snow').toLowerCase();
    const targetCount = Math.max(15, Math.min(120, Number(widgetsState?.seasonalFx?.density) || 45));

    while (seasonalParticles.length < targetCount) {
      seasonalParticles.push({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 1.2,
        vy: 1.2 + Math.random() * 2.2,
        r: 4 + Math.random() * 5,
        color: ['#f472b6', '#38bdf8', '#facc15', '#4ade80', '#a855f7'][Math.floor(Math.random() * 5)],
        char: String.fromCharCode(0x30A0 + Math.floor(Math.random() * 96))
      });
    }
    while (seasonalParticles.length > targetCount) seasonalParticles.pop();

    ctx.clearRect(0, 0, w, h);
    for (const p of seasonalParticles) {
      p.x += p.vx;
      p.y += p.vy;
      if (p.y > h + 20) { p.y = -15; p.x = Math.random() * w; }
      if (p.x < -20) p.x = w + 15;
      if (p.x > w + 20) p.x = -15;

      if (mode === 'sakura') {
        ctx.fillStyle = '#f9a8d4';
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.r, p.r * 0.6, p.y * 0.03, 0, Math.PI * 2);
        ctx.fill();
      } else if (mode === 'confetti') {
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x, p.y, p.r * 1.4, p.r * 0.8);
      } else if (mode === 'matrix') {
        ctx.fillStyle = '#22c55e';
        ctx.font = 'bold 15px JetBrains Mono, monospace';
        ctx.fillText(p.char, p.x, p.y);
      } else {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

window.dockAction = async (kind) => {
  try {
    if (kind === 'toggle_all') {
      masterPausedState = !masterPausedState;
      await fetch(resolveOverlayUrl('/api/master-switches'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ all: !masterPausedState })
      });
      renderActiveWidget();
    } else if (kind === 'clear_queue') {
      await fetch(resolveOverlayUrl('/api/queue'), { method: 'DELETE' });
    } else if (kind === 'skip_tts') {
      await fetch(resolveOverlayUrl('/api/tts/skip'), { method: 'POST' });
    } else if (kind === 'spin_wheel') {
      await fetch(resolveOverlayUrl('/api/widgets/wheel/spin'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: 'OBS Dock' }) });
    } else if (kind === 'points_drop') {
      await fetch(resolveOverlayUrl('/api/points/drop'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'start' }) });
    } else if (kind === 'win_add') {
      await fetch(resolveOverlayUrl('/api/widgets/winlose'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'add_win' }) });
    }
  } catch {}
};

function renderPointsDropBanner() {
  if (activeWidget && activeWidget !== 'all') return;
  if (!activeWidget && activeScreen !== 1) return;
  let el = document.getElementById('points-drop-banner');
  if (!activePointsDrop || !activePointsDrop.active) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.id = 'points-drop-banner';
    el.className = 'points-drop-banner';
    document.body.appendChild(el);
  }
  el.textContent = `🎁 POINTS DROP! Ketik ${activePointsDrop.keyword} untuk +${activePointsDrop.amount} ⭐ (${activePointsDrop.winners?.length || 0}/${activePointsDrop.maxWinners || 5})`;
}

function startCoinJarPhysicsLoop() {
  if (coinJarLoopRunning) return;
  coinJarLoopRunning = true;
  const step = () => {
    const canvas = document.getElementById('w-coinjar-canvas');
    if (!canvas) { coinJarLoopRunning = false; return; }
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Liquid fill background inside jar
    const cj = widgetsState?.coinJar || { totalCoins: 0, capacityCoins: 500 };
    const ratio = Math.min(1, (Number(cj.totalCoins) || 0) / Math.max(1, Number(cj.capacityCoins) || 500));
    const fillH = Math.round((h - 48) * ratio);
    if (fillH > 0) {
      ctx.fillStyle = 'rgba(250, 204, 21, 0.25)';
      ctx.fillRect(34, h - 18 - fillH, w - 68, fillH);
    }

    // Update falling coins
    for (const c of coinJarCoins) {
      c.vy += 0.45;
      c.x += c.vx;
      c.y += c.vy;
      if (c.x < 44) { c.x = 44; c.vx *= -0.6; }
      if (c.x > w - 44) { c.x = w - 44; c.vx *= -0.6; }
      const floorY = h - 26 - Math.min(fillH * 0.4, 90);
      if (c.y >= floorY) {
        c.y = floorY;
        c.vy *= -0.35;
        c.vx *= 0.85;
      }
      ctx.beginPath();
      ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
      ctx.fillStyle = c.color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#92400e';
      ctx.stroke();
    }
    if (coinJarCoins.length > 90) coinJarCoins.splice(0, coinJarCoins.length - 90);

    // Draw Glass Jar Outline
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 4;
    ctx.strokeRect(30, 32, w - 60, h - 46);
    ctx.strokeRect(58, 12, w - 116, 20);
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function startFxCanvasLoop() {
  if (fxCanvasLoopRunning) return;
  fxCanvasLoopRunning = true;
  const step = () => {
    const canvas = document.getElementById('w-fx-canvas');
    if (!canvas) { fxCanvasLoopRunning = false; return; }
    if (canvas.width !== window.innerWidth || canvas.height !== window.innerHeight) {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let i = fxCanvasParticles.length - 1; i >= 0; i--) {
      const p = fxCanvasParticles[i];
      p.vy += p.g ?? 0.14;
      p.x += p.vx;
      p.y += p.vy;
      p.life -= 0.015;
      if (p.life <= 0) {
        fxCanvasParticles.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function spawnGiftFirework() {
  const w = window.innerWidth || 800;
  const h = window.innerHeight || 600;
  const cx = w * (0.25 + Math.random() * 0.5);
  const cy = h * (0.2 + Math.random() * 0.4);
  const cols = ['#facc15', '#38bdf8', '#f472b6', '#4ade80', '#a855f7'];
  for (let i = 0; i < 36; i++) {
    const ang = (Math.PI * 2 * i) / 36;
    const spd = 2 + Math.random() * 5;
    fxCanvasParticles.push({ x: cx, y: cy, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, size: 4 + Math.random() * 4, color: cols[i % cols.length], life: 1, g: 0.08 });
  }
}

function spawnGiftCannon() {
  const w = window.innerWidth || 800;
  const h = window.innerHeight || 600;
  const fromLeft = Math.random() < 0.5;
  const sx = fromLeft ? 20 : w - 20;
  const cols = ['#f59e0b', '#ef4444', '#22c55e', '#3b82f6'];
  for (let i = 0; i < 24; i++) {
    fxCanvasParticles.push({
      x: sx,
      y: h - 30,
      vx: (fromLeft ? 1 : -1) * (4 + Math.random() * 7),
      vy: -(9 + Math.random() * 6),
      size: 6,
      color: cols[i % cols.length],
      life: 1.2,
      g: 0.22
    });
  }
}

function spawnDomParticleBurst(symbols = ['❤️']) {
  const stage = document.getElementById('w-fx-stage');
  if (!stage) return;
  for (let i = 0; i < Math.min(8, symbols.length * 3); i++) {
    const sp = document.createElement('div');
    sp.className = 'w-fx-particle';
    sp.textContent = symbols[i % symbols.length];
    sp.style.left = `${10 + Math.random() * 80}%`;
    sp.style.bottom = `${10 + Math.random() * 35}px`;
    stage.appendChild(sp);
    setTimeout(() => sp.remove(), 2600);
  }
}

function drawWheelCanvas(segments) {
  const canvas = document.getElementById('w-wheel-canvas');
  if (!canvas || !segments || segments.length === 0) return;
  const ctx = canvas.getContext('2d');
  const cx = canvas.width / 2;
  const cy = canvas.height / 2;
  const radius = cx - 8;
  const sliceAngle = (2 * Math.PI) / segments.length;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  segments.forEach((seg, i) => {
    // Draw starting from -90 deg (top pointer)
    const startAngle = -Math.PI / 2 + i * sliceAngle;
    const endAngle = startAngle + sliceAngle;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, startAngle, endAngle);
    ctx.closePath();
    ctx.fillStyle = seg.color || '#6366f1';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.8)';
    ctx.stroke();

    // Text label
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(startAngle + sliceAngle / 2);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 13px Inter, sans-serif';
    ctx.fillText(String(seg.label || '').slice(0, 18), radius - 16, 5);
    ctx.restore();
  });
}

function animateWheelSpin(spinMsg) {
  if (activeWidget !== 'wheel') return;
  const segs = spinMsg.segments || widgetsState?.wheel?.segments || [];
  if (segs.length === 0) return;

  const sliceDeg = 360 / segs.length;
  const targetCenterDeg = spinMsg.winnerIndex * sliceDeg + sliceDeg / 2;
  const extraSpins = 360 * 5;
  wheelRotationDeg = wheelRotationDeg + extraSpins + (360 - (wheelRotationDeg % 360)) + (360 - targetCenterDeg);

  const canvas = document.getElementById('w-wheel-canvas');
  if (canvas) {
    canvas.style.transform = `rotate(${wheelRotationDeg}deg)`;
  }
  setTimeout(() => {
    const winEl = document.getElementById('w-wheel-winner');
    if (winEl && spinMsg.winner) {
      winEl.textContent = `🎉 Hasil: ${spinMsg.winner.label} (oleh ${spinMsg.user})`;
    }
  }, spinMsg.spinDurationMs || 4200);
}

function renderFloatingHud() {
  if (!widgetStage) return;
  widgetStage.style.padding = '0';
  widgetStage.innerHTML = `
    <div class="hud-window">
      <div class="hud-header">
        <span>🎮 AGIVA HUD · 👁️ ${currentViewers}</span>
        <div style="display:flex;gap:6px;">
          <button class="hud-btn" id="btn-hud-lock" onclick="toggleHudLock()">${hudLocked ? '🔒 Locked' : '🔓 Click-Through'}</button>
        </div>
      </div>
      <div class="hud-feed" id="hud-feed-list">
        ${hudEvents.length === 0
          ? '<div style="color:#64748b;text-align:center;margin-top:20px;">Menunggu chat & gift masuk...</div>'
          : hudEvents.map(ev => `<div class="hud-feed-row"><span class="hud-feed-user">@${esc(ev.user)}</span><span>${esc(ev.text)}</span></div>`).join('')}
      </div>
    </div>
  `;
}

window.toggleHudLock = async function () {
  hudLocked = !hudLocked;
  try {
    await fetch('/api/desktop/hud', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'lock', locked: hudLocked })
    });
  } catch {}
  renderFloatingHud();
};

async function loadGiftGalleryData() {
  const [cfg, gifts] = await Promise.all([
    fetch(resolveOverlayUrl('/api/config')).then(r => r.json()).catch(() => ({})),
    fetch(resolveOverlayUrl('/api/gifts')).then(r => r.json()).catch(() => ([]))
  ]);
  sliderMappings = cfg.giftMappings || [];
  if (cfg.activeGameEffects) {
    galleryEffectsMap = cfg.activeGameEffects;
  } else if (cfg.activeGameId && cfg.games?.[cfg.activeGameId]?.effects) {
    galleryEffectsMap = cfg.games[cfg.activeGameId].effects;
  }
  if (Array.isArray(gifts)) {
    galleryGiftsMap = new Map(gifts.map(g => [String(g.id), g]));
  }
}

// ─── Initial Fetch & WebSocket ────────────────────────────
async function loadInitialWidgets() {
  try {
    const res = await fetch(resolveOverlayUrl('/api/widgets'));
    widgetsState = await res.json();
    applyOverlayTheme(widgetsState?.theme);

    if (activeWidget === 'slider') {
      const cfg = await fetch(resolveOverlayUrl('/api/config')).then(r => r.json()).catch(() => ({}));
      sliderMappings = cfg.giftMappings || [];
    }
    if (activeWidget === 'giftgallery') {
      await loadGiftGalleryData();
      if (!galleryPageTimer) {
        galleryPageTimer = setInterval(() => {
          const gg = widgetsState?.giftGallery || {};
          const st = gg.style || {};
          const rawList = Array.isArray(gg.items) && gg.items.length > 0 ? gg.items : (sliderMappings || []).filter(m => m.enabled !== false);
          const total = rawList.filter(m => !m.hidden).length;
          const layoutMode = galleryLayoutOverride || st.layoutMode || 'grid';
          const cols = galleryColsOverride || Math.max(1, Math.min(10, Number(st.columns ?? 2) || 2));
          const rows = galleryRowsOverride >= 0 ? galleryRowsOverride : Math.max(0, Math.min(10, Number(st.rows ?? 0) || 0));
          const perPage = galleryLimitParam > 0 ? galleryLimitParam : ((layoutMode === 'grid' && rows > 0) ? cols * rows : 0);
          if (perPage > 0 && total > perPage) {
            galleryPageIdx = (galleryPageIdx + 1) % Math.ceil(total / perPage);
            renderActiveWidget();
          }
        }, 8000);
      }
    }
    if (['dock', 'viewers', 'followers'].includes(activeWidget)) {
      const st = await fetch(resolveOverlayUrl('/api/status')).then(r => r.json()).catch(() => ({}));
      currentViewers = st.roomStats?.viewers || currentViewers;
      currentFollowers = st.roomStats?.followers || currentFollowers;
      masterPausedState = st.masterSwitches?.all === false;
    }
    if (activeWidget === 'song-request' || activeWidget === 'spotify') {
      spotifyState = await fetch(resolveOverlayUrl('/api/spotify')).then(r => r.json()).catch(() => ({ queue: [], currentTrack: null }));
    }

    renderActiveWidget();

    if (activeWidget === 'goal' && !goalCountdownTimer) {
      goalCountdownTimer = setInterval(() => {
        const g = widgetsState?.goals?.[goalTypeParam] || widgetsState?.goals?.likes;
        const cdEl = document.getElementById('w-goal-countdown');
        if (cdEl && g?.deadlineAt > 0) {
          const remSec = g.deadlineAt > Date.now() ? Math.ceil((g.deadlineAt - Date.now()) / 1000) : 0;
          cdEl.textContent = remSec > 0 ? `⏳ Sisa ${fmtTime(remSec)}` : '⌛ WAKTU HABIS';
          cdEl.style.color = remSec > 0 ? '#facc15' : '#ef4444';
        }
      }, 1000);
    }
  } catch {}
}

function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}${BASE_PREFIX}/ws`);

  ws.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.type === 'event') {
        pushAlert(msg.event);
        const ev = msg.event;
        if (ev.type === 'chat' && ev.comment) {
          overlayChatFeed.unshift({ user: ev.user, text: ev.comment, bot: false });
          if (overlayChatFeed.length > 30) overlayChatFeed.pop();
          if (activeWidget === 'chatbox' || activeWidget === 'dock') renderActiveWidget();
        }
        if (ev.type === 'gift' || ev.type === 'donation') {
          const detail = ev.type === 'gift' ? `${ev.giftName} (${ev.coins}💎)` : `Rp ${Number(ev.amount || 0).toLocaleString('id-ID')}`;
          overlayGiftFeed.unshift({ user: ev.user, detail });
          if (overlayGiftFeed.length > 30) overlayGiftFeed.pop();
          if (activeWidget === 'giftfeed' || activeWidget === 'dock') renderActiveWidget();
          if (ev.type === 'gift' && activeWidget === 'giftgallery' && ev.giftId) {
            galleryLastTriggered.set(String(ev.giftId), {
              user: ev.user || 'Penonton',
              repeatCount: Number(ev.repeatCount) || 1,
              expiresAt: Date.now() + 3500
            });
            renderActiveWidget();
            setTimeout(() => {
              if (activeWidget === 'giftgallery') renderActiveWidget();
            }, 3600);
          }
        }
        if (activeWidget === 'hud') {
          const desc = ev.type === 'gift' ? `🎁 mengirim ${ev.giftName} (${ev.coins}💎)`
            : ev.type === 'chat' ? `💬 ${ev.comment}`
            : ev.type === 'donation' ? `💸 donasi Rp ${Number(ev.amount || 0).toLocaleString('id-ID')}: ${ev.comment || ''}`
            : ev.type === 'follow' ? `👤 mulai follow!`
            : ev.type === 'like' ? `❤️ +${ev.count} like` : ev.type;
          hudEvents.unshift({ user: ev.user, text: desc });
          if (hudEvents.length > 40) hudEvents.pop();
          renderFloatingHud();
        }
      }
      if (msg.type === 'chatbot_message') {
        overlayChatFeed.unshift({ user: msg.user || 'AgivaBot', text: msg.text, bot: true });
        if (overlayChatFeed.length > 30) overlayChatFeed.pop();
        if (activeWidget === 'chatbox' || activeWidget === 'dock') renderActiveWidget();
      }
      if (msg.type === 'stats' && msg.roomStats) {
        currentViewers = msg.roomStats.viewers || 0;
        currentFollowers = msg.roomStats.followers || currentFollowers;
        if (['viewers', 'followers', 'dock'].includes(activeWidget)) renderActiveWidget();
      }
      if (msg.type === 'gift_fx') {
        if (activeWidget === 'firework') spawnGiftFirework();
        if (activeWidget === 'cannon') spawnGiftCannon();
      }
      if (msg.type === 'like_fx' && activeWidget === 'likefountain') {
        spawnDomParticleBurst(['❤️', '💖', '🩷', '💕']);
      }
      if (msg.type === 'emoji_fx' && activeWidget === 'emojify') {
        const syms = Array.isArray(msg.emojis) && msg.emojis.length > 0 ? msg.emojis : ['😄', '🔥', '✨'];
        spawnDomParticleBurst(syms);
      }
      if (msg.type === 'coin_jar_drop') {
        const count = Math.min(12, Math.max(1, Math.ceil((Number(msg.coins) || 1) / 10)));
        for (let i = 0; i < count; i++) {
          coinJarCoins.push({
            x: 65 + Math.random() * 130,
            y: 10 - i * 14,
            vx: (Math.random() - 0.5) * 3,
            vy: 1,
            r: 8 + Math.min(6, Math.floor((Number(msg.coins) || 1) / 50)),
            color: (Number(msg.coins) || 1) >= 100 ? '#f472b6' : '#facc15'
          });
        }
      }
      if (msg.type === 'points_drop') {
        activePointsDrop = msg.drop;
        renderPointsDropBanner();
      }
      if (msg.type === 'master_switches' && msg.masterSwitches) {
        masterPausedState = msg.masterSwitches.all === false;
        if (activeWidget === 'dock') renderActiveWidget();
      }
      if (msg.type === 'effect') pushEffectAlert(msg);
      if (msg.type === 'tts_speak') enqueueTts(msg);
      if (msg.type === 'sound_play') playSoundPayload(msg);
      if (msg.type === 'audio_stop_all') stopAllAudio();
      if (msg.type === 'screen_alert') showScreenAlert(msg);
      if (msg.type === 'widgets_update') {
        widgetsState = msg.state;
        applyOverlayTheme(widgetsState?.theme);
        renderActiveWidget();
      }
      if (msg.type === 'config_updated' && (activeWidget === 'giftgallery' || activeWidget === 'slider')) {
        loadGiftGalleryData().then(() => renderActiveWidget()).catch(() => {});
      }
      if (msg.type === 'timer_tick' && widgetsState?.timer) {
        const wasZero = Number(widgetsState.timer.remainingSec) <= 0;
        widgetsState.timer.remainingSec = msg.remainingSec;
        widgetsState.timer.isRunning = msg.isRunning;
        if (widgetsState.timer.hideWhenZero && activeWidget === 'timer' && (Number(msg.remainingSec) <= 0 || wasZero)) {
          renderActiveWidget();
        } else {
          const dig = document.getElementById('w-timer-digits');
          const bdg = document.getElementById('w-timer-badge');
          if (dig) dig.textContent = fmtTime(msg.remainingSec);
          if (bdg) bdg.textContent = msg.isRunning ? '🟢 RUNNING' : '⏸️ PAUSED';
        }
      }
      if (msg.type === 'timer_ended' && widgetsState?.timer) {
        widgetsState.timer.remainingSec = 0;
        widgetsState.timer.isRunning = false;
        if (widgetsState.timer.hideWhenZero && activeWidget === 'timer') {
          renderActiveWidget();
        }
      }
      if (msg.type === 'wheel_spin') {
        animateWheelSpin(msg);
      }
      if (msg.type === 'spotify_update' && msg.state) {
        spotifyState = msg.state;
        if (activeWidget === 'song-request' || activeWidget === 'spotify') {
          renderActiveWidget();
        }
      }
      if (msg.type === 'buddy_event') {
        upsertStreamBuddy(msg.user, msg.avatar, msg.text);
      }
      if (msg.type === 'penalty_shot' && msg.penaltyBattle) {
        if (widgetsState) widgetsState.penaltyBattle = msg.penaltyBattle;
        if (activeWidget === 'penalty' || activeWidget === 'penaltybattle') {
          renderActiveWidget();
        }
      }
    } catch {}
  };

  ws.onclose = () => setTimeout(connectWS, 3000);
}

// ─── Default Alert Types ──────────────────────────────────
const configs = {
  gift: (ev) => ({
    icon: '🎁',
    type: ev.coins >= 5000 ? 'chaos' : 'gift',
    title: `${ev.user}`,
    sub: `sent ${ev.giftName} · ${ev.coins}💎`,
    tag: 'GIFT',
    duration: ev.coins >= 5000 ? 6000 : DISPLAY_DURATION
  }),
  donation: (ev) => ({
    icon: '💸',
    type: 'gift',
    title: `${ev.user} (${ev.platform || 'Donasi'})`,
    sub: `Rp ${Number(ev.amount || 0).toLocaleString('id-ID')} · ${ev.comment || ''}`,
    tag: 'DONASI',
    duration: 5000
  }),
  follow: (ev) => ({
    icon: '👤', type: 'follow',
    title: ev.user, sub: 'is now following!',
    tag: 'FOLLOW', duration: DISPLAY_DURATION
  }),
  member: (ev) => ({
    icon: '👋', type: 'member',
    title: ev.user, sub: 'joined the stream',
    tag: 'JOIN', duration: 3000
  }),
  like: (ev) => ({
    icon: '❤️', type: 'like',
    title: ev.user, sub: `sent ${ev.count} likes`,
    tag: 'LIKES', duration: 2500
  })
};

function pushAlert(ev) {
  if (activeWidget || activeScreen !== 1) return;
  const cfg = configs[ev.type]?.(ev);
  if (!cfg) return;
  alertQueue.push(cfg);
  processQueue();
}

function pushEffectAlert(msg) {
  if (activeWidget || activeScreen !== 1) return;
  if (!msg.effectId || msg.effectId === 'hud_notify' || msg.effectId === '__none__') return;
  alertQueue.push({
    icon: '⚡',
    type: 'effect',
    title: msg.label || msg.effectId,
    sub: `by ${msg.user}`,
    tag: 'EFFECT',
    duration: 3000
  });
  processQueue();
}

function processQueue() {
  if (!root) return;
  const visible = root.querySelectorAll('.alert:not(.exit)').length;
  if (visible >= MAX_VISIBLE || alertQueue.length === 0) return;

  const cfg = alertQueue.shift();
  showAlert(cfg);
}

function showAlert(cfg) {
  const div = document.createElement('div');
  div.className = `alert ${cfg.type}`;
  div.style.setProperty('--duration', `${cfg.duration}ms`);
  div.innerHTML = `
    <span class="alert-icon">${cfg.icon}</span>
    <div class="alert-body">
      <div class="alert-title">${esc(cfg.title)}</div>
      <div class="alert-sub">${esc(cfg.sub)}</div>
    </div>
    <span class="alert-tag">${cfg.tag}</span>
  `;

  root.insertBefore(div, root.firstChild);

  setTimeout(() => {
    div.classList.add('exit');
    setTimeout(() => {
      div.remove();
      processQueue();
    }, 350);
  }, cfg.duration);
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

loadInitialWidgets();
connectWS();
