/* ─────────────────────────────────────────────────────────
   Agiva Universal Streamer Mod Bridge — Dashboard App v3.0
   ───────────────────────────────────────────────────────── */
'use strict';

// ─── Theme Setup ──────────────────────────────────────────
const themeBtn = document.getElementById('btn-theme');
if (localStorage.getItem('theme') === 'dark') {
  document.body.setAttribute('data-theme', 'dark');
}
themeBtn?.addEventListener('click', () => {
  if (document.body.getAttribute('data-theme') === 'dark') {
    document.body.removeAttribute('data-theme');
    localStorage.setItem('theme', 'light');
  } else {
    document.body.setAttribute('data-theme', 'dark');
    localStorage.setItem('theme', 'dark');
  }
});

// ─── WebSocket ────────────────────────────────────────────
let ws = null;
let wsReconnectTimer = null;

function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);

  ws.onopen = () => {
    clearTimeout(wsReconnectTimer);
  };
  ws.onmessage = (e) => {
    try { handleServerMsg(JSON.parse(e.data)); } catch {}
  };
  ws.onclose = () => {
    wsReconnectTimer = setTimeout(connectWS, 3000);
  };
}

// ─── State ────────────────────────────────────────────────
let appState = {
  isConnected: false,
  connectionMode: 'eulerstream',
  activeConnectionProvider: 'none',
  currentUsername: '',
  roomStats: { viewers: 0, likes: 0, gifts: 0, followers: 0, shares: 0, donations: 0 },
  queueStatus: { queued: 0 },
  modClients: 0,
  activeGameId: 'CarJunkyard',
  activePresetId: 'default',
  masterSwitches: { all: true, wsMod: true, keystroke: true, rcon: true, webhook: true }
};

let config = null;
let games = [];
let events = [];
let giftsData = [];
let currentEffectFilter = 'all';
let ttsSoundConfig = null;
let widgetState = null;
let compatPortsStatus = null;
let actionsData = { version: 1, actions: [], events: [] };
let ttsVoices = [];
let obsResources = { connected: false, currentScene: '', scenes: [], sceneItems: {}, inputs: [], filters: {} };
let mediaFiles = [];
let activeMediaPickCallback = null;
let wheelEditorDirty = false;
let widgetsFormHydrated = false;
let pointsState = null;
let chatbotState = null;
let intervalsState = null;
let loyaltyFormHydrated = false;
let chatbotFormHydrated = false;
let miniGamesHydrated = false;

// ─── Server Message Handler ───────────────────────────────
function handleServerMsg(msg) {
  switch (msg.type) {
    case 'state':
      appState = { ...appState, ...msg };
      if (msg.masterSwitches) renderMasterSwitches(msg.masterSwitches);
      if (msg.ttsSoundConfig) { ttsSoundConfig = msg.ttsSoundConfig; renderTtsTab(); }
      if (msg.widgetState) {
        widgetState = msg.widgetState;
        renderWidgetsTab(!widgetsFormHydrated);
        if (typeof renderOverlaysCategoryTabs === 'function') renderOverlaysCategoryTabs(false);
      }
      if (msg.compatPorts) { compatPortsStatus = msg.compatPorts; renderCompatPorts(); }
      if (msg.actionsData) { actionsData = msg.actionsData; renderActionsAndMatrix(); }
      if (msg.ttsVoices) { ttsVoices = msg.ttsVoices; renderTtsTab(); }
      if (msg.obsStatus) renderObsStatus(msg.obsStatus);
      renderConnectionState();
      renderStats();
      break;
    case 'points_update':
      pointsState = msg.state;
      renderLoyaltyTab(false);
      break;
    case 'points_drop':
      if (pointsState) {
        pointsState.activeDrop = msg.drop;
        renderLoyaltyTab(false);
      }
      break;
    case 'chatbot_update':
      chatbotState = msg.state;
      renderChatbotSection(false);
      break;
    case 'chatbot_message':
      if (chatbotState) {
        if (!Array.isArray(chatbotState.logs)) chatbotState.logs = [];
        chatbotState.logs.unshift({ id: msg.id, time: msg.time, text: msg.text, status: msg.status });
        if (chatbotState.logs.length > 50) chatbotState.logs.length = 50;
        renderChatbotSection(false);
      }
      break;
    case 'intervals_update':
      intervalsState = msg.state;
      renderIntervalsSection();
      break;
    case 'gift_battle_winner':
      toast(`⚔️ Pemenang Gift Battle: ${msg.winner?.label || '-'}!`, 'success');
      break;
    case 'coin_match_ended':
      toast(`🏆 Coin Match selesai!`, 'success');
      break;
    case 'stats':
      appState.roomStats = msg.roomStats;
      renderStats();
      break;
    case 'event':
      addFeedItem(msg.event);
      addEventRow(msg.event);
      break;
    case 'effect':
      showActiveEffect(msg);
      break;
    case 'tts_speak':
      handleDashboardTtsSpeak(msg.payload || msg);
      break;
    case 'tts_skip':
    case 'audio_stop':
    case 'audio_stop_all':
      stopDashboardTts();
      break;
    case 'sound_play':
    case 'soundboard_play':
      handleDashboardSoundPlay(msg.payload || msg);
      break;
    case 'widget_update':
    case 'widgets_update':
      widgetState = msg.state || msg.payload?.fullState || widgetState;
      renderWidgetsTab(false);
      if (typeof renderOverlaysCategoryTabs === 'function') renderOverlaysCategoryTabs(false);
      break;
    case 'timer_tick':
      if (widgetState && widgetState.timer) {
        widgetState.timer.remainingSec = msg.remainingSec;
        widgetState.timer.isRunning = msg.isRunning;
        updateTimerPreviewOnly(msg.remainingSec, msg.isRunning);
      }
      break;
    case 'timer_ended':
      toast('⏱️ Subathon Timer selesai (00:00:00)!', 'info');
      break;
    case 'actions_updated':
      if (msg.actionsData) {
        actionsData = msg.actionsData;
        renderActionsAndMatrix();
        safeRenderConfigurator();
        renderWidgetsTab(false);
      }
      break;
    case 'compat_ports':
      compatPortsStatus = msg.status;
      renderCompatPorts();
      break;
    case 'obs_status':
      renderObsStatus(msg.status);
      break;
    case 'master_switches':
      appState.masterSwitches = msg.masterSwitches;
      renderMasterSwitches(msg.masterSwitches);
      break;
    case 'game_switched':
      config = msg.config;
      games = msg.games || games;
      appState.activeGameId = msg.activeGameId;
      appState.activePresetId = msg.activePresetId;
      renderGameSelector(games);
      renderConfigurator();
      renderEffectsLib(currentEffectFilter);
      renderSettings();
      break;
    case 'error':
      toast(msg.message, 'error');
      break;
    case 'games_updated':
      if (msg.games) {
        games = msg.games;
        renderGameSelector(games);
      }
      if (msg.presetsFolder) {
        const pInput = document.getElementById('info-presets-folder');
        if (pInput) pInput.value = msg.presetsFolder;
      }
      break;
    case 'spotify_update':
      if (msg.state) {
        spotifyState = msg.state;
        renderSpotifySection(false);
      }
      break;
    case 'streamerbot_status':
      if (msg.status) {
        streamerBotState = msg.status;
        renderStreamerBotAndVoicemodSection(false);
      }
      break;
    case 'integrations_update':
      if (msg.state) {
        const prevPin = integrationsState?.lanRemote?.pin;
        const prevRelay = integrationsState?.relayStatus;
        integrationsState = {
          ...integrationsState,
          ...msg.state,
          relayStatus: msg.state.relayStatus || prevRelay,
          lanRemote: {
            ...(integrationsState?.lanRemote || {}),
            ...(msg.state.lanRemote || {}),
            pin: msg.state.lanRemote?.pin || prevPin || '2486'
          }
        };
        renderStreamerBotAndVoicemodSection(false);
        renderLanRemoteSection(false);
      }
      break;
    case 'relay_status':
      if (msg.relayStatus) {
        if (!integrationsState) integrationsState = {};
        integrationsState.relayStatus = msg.relayStatus;
        renderLanRemoteSection(false);
      }
      break;
    case 'update_available':
      if (msg.update) handleUpdateAvailable(msg.update);
      break;
    case 'update_progress': {
      isUpdateDownloading = true;
      setUpdateProgressUI({
        show: true,
        percent: msg.percent || 0,
        status: msg.status || 'Mengunduh pembaruan...',
        bytes: msg.receivedMB ? `${msg.receivedMB} MB / ${msg.totalMB || '?'} MB` : null
      });
      break;
    }
    case 'update_ready': {
      isUpdateDownloading = false;
      setUpdateProgressUI({
        show: true,
        percent: 100,
        status: '✅ Unduhan Selesai! Membuka versi terbaru...',
        bytes: null
      });
      const mIcon = document.getElementById('modal-update-status-icon');
      const mTitle = document.getElementById('modal-update-status-title');
      if (mIcon) mIcon.textContent = '✅';
      if (mTitle) mTitle.textContent = 'Unduhan Selesai! Menyiapkan Restart...';
      toast(msg.message || 'Pembaruan siap! Aplikasi akan segera me-restart.', 'success');
      break;
    }
    case 'update_error': {
      isUpdateDownloading = false;
      toast(msg.message || 'Pembaruan gagal diunduh.', 'error');
      const btnA = document.getElementById('btn-auto-update');
      if (btnA) btnA.disabled = false;
      const btnM = document.getElementById('btn-modal-apply-update');
      if (btnM) btnM.disabled = false;
      setUpdateProgressUI({
        show: true,
        percent: null,
        status: `❌ ${msg.message || 'Gagal mengunduh pembaruan'}`,
        bytes: null
      });
      break;
    }
  }
}

// ─── Tab Navigation ───────────────────────────────────────
document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', (e) => {
    e.preventDefault();
    const tab = item.dataset.tab;
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
    item.classList.add('active');
    document.getElementById(`tab-${tab}`)?.classList.add('active');
    document.getElementById('page-title').textContent = {
      dashboard: 'Dashboard',
      configurator: 'Preset & Trigger Configurator',
      tts: 'TTS Bahasa Indonesia & Soundboard',
      widgets: 'Stream Widgets & Multi-Screen Overlay',
      loyalty: 'Points, Chatbot & Interval Timers',
      integrations: 'Port Bridge, OBS, Donasi & Analytics',
      effects: 'Effects Library',
      gifts: 'TikTok Gifts Data',
      events: 'Live Events Log',
      settings: 'Settings & Drivers',
      'ov-like-leaderboard': 'Overlays — Like Leaderboard',
      'ov-chat': 'Overlays — Live Chat',
      'ov-top-gifter': 'Overlays — Top Gifter & Streak',
      'ov-goals': 'Overlays — Stream Goals',
      'ov-gift-gallery': 'Overlays — Gallery Gift'
    }[tab] || tab;

    if (tab === 'configurator') { renderConfigurator(); renderActionsAndMatrix(); }
    if (tab === 'tts') { renderTtsTab(); refreshTtsLogs(); }
    if (tab === 'widgets') renderWidgetsTab(false);
    if (tab === 'loyalty') { renderLoyaltyTab(false); renderChatbotSection(false); renderIntervalsSection(); }
    if (tab === 'integrations') renderIntegrationsTab();
    if (tab === 'effects') renderEffectsLib(currentEffectFilter);
    if (tab === 'events') renderEventsTable();
    if (tab === 'settings') renderSettings();
    if (tab === 'gifts') renderGiftsTab();
    if (tab.startsWith('ov-')) renderOverlaysCategoryTabs(true);
  });
});

// ─── Master Kill-Switches (Sakelar Kontrol) ───────────────
function renderMasterSwitches(switches = appState.masterSwitches) {
  if (!switches) return;
  ['all', 'wsMod', 'keystroke', 'rcon', 'tts', 'obs'].forEach(key => {
    const btn = document.getElementById(`sw-${key}`);
    if (btn) {
      btn.classList.toggle('active', Boolean(switches[key]));
    }
  });
}

document.querySelectorAll('.switch-pill').forEach(btn => {
  btn.addEventListener('click', async () => {
    const key = btn.dataset.switch;
    const nextVal = !btn.classList.contains('active');
    const res = await api('POST', '/api/master-switches', { [key]: nextVal });
    if (res.success) {
      appState.masterSwitches = res.masterSwitches;
      renderMasterSwitches(res.masterSwitches);
      toast(`Sakelar ${key.toUpperCase()}: ${nextVal ? 'AKTIF (ON)' : 'MATI (OFF)'}`, nextVal ? 'success' : 'info');
    }
  });
});

// ─── TikTok Connect ───────────────────────────────────────
document.getElementById('btn-connect')?.addEventListener('click', async () => {
  const username = document.getElementById('username-input').value.trim().replace('@', '');
  if (!username) return toast('Masukkan username TikTok', 'error');

  const btn = document.getElementById('btn-connect');
  btn.textContent = 'Connecting...';
  btn.disabled = true;

  try {
    const res = await api('POST', '/api/connect', { username });
    if (res.success) toast(`Connected to @${username} (${res.provider || 'Eulerstream'})!`, 'success');
    else toast(res.error || 'Failed to connect', 'error');
  } catch (e) {
    toast(e.message, 'error');
  }
  btn.textContent = 'Connect';
  btn.disabled = false;
});

document.getElementById('btn-disconnect')?.addEventListener('click', async () => {
  await api('POST', '/api/disconnect');
  toast('Disconnected', 'info');
});

function renderConnectionState() {
  const { isConnected, currentUsername, modClients, activeConnectionProvider } = appState;
  const statusEl = document.getElementById('connect-status');
  const statusLabel = document.getElementById('status-label');
  const form = document.getElementById('connect-form');
  const btnDisc = document.getElementById('btn-disconnect');

  if (isConnected) {
    statusEl.className = 'connect-status connected';
    const provTag = activeConnectionProvider === 'connector' ? ' [Native]' : '';
    statusLabel.textContent = `@${currentUsername}${provTag}`;
    form.style.display = 'none';
    btnDisc.style.display = '';
    const giftUserInput = document.getElementById('gifts-username-input');
    if (giftUserInput && !giftUserInput.value.trim() && currentUsername) {
      giftUserInput.value = currentUsername;
    }
  } else {
    statusEl.className = 'connect-status disconnected';
    statusLabel.textContent = 'Disconnected';
    form.style.display = '';
    btnDisc.style.display = 'none';
  }

  document.getElementById('stat-modclients').textContent = modClients || 0;
}

// ─── Stats Rendering ──────────────────────────────────────
function renderStats() {
  const s = appState.roomStats || {};
  document.getElementById('stat-viewers').textContent = fmt(s.viewers);
  document.getElementById('stat-likes').textContent = fmt(s.likes);
  document.getElementById('stat-gifts').textContent = fmt(s.gifts);
  document.getElementById('stat-followers').textContent = fmt(s.followers);
  document.getElementById('stat-queue').textContent = appState.queueStatus?.queued || 0;
}

function fmt(n) {
  if (!n) return '0';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return n.toString();
}

// ─── Live Feed ────────────────────────────────────────────
function addFeedItem(ev) {
  const feed = document.getElementById('live-feed');
  if (!feed) return;
  const empty = feed.querySelector('.feed-empty');
  if (empty) empty.remove();

  const icons = {
    gift: '🎁',
    follow: '👤',
    subscribe: '⭐',
    member: '👋',
    like: '❤️',
    share: '🔄',
    repost: '🔁',
    emote: '😄',
    envelope: '🧧',
    question: '❓',
    battle: '⚔️',
    chat: '💬',
    donation: '💸'
  };
  const details = {
    gift: `${ev.giftName} (${ev.coins}💎)`,
    follow: 'followed the stream!',
    subscribe: 'subscribed to streamer!',
    member: 'joined the stream',
    like: `sent ${ev.count} likes`,
    share: 'shared the stream!',
    repost: 'reposted the stream!',
    emote: `sent emote ${ev.emoteId || ''}`.trim(),
    envelope: `sent angpao (${ev.coins || 0}💎)`,
    question: `"${ev.question || ''}"`,
    battle: 'PK Battle dimulai!',
    chat: `"${ev.comment || ''}"`,
    donation: `Rp ${Number(ev.amount || 0).toLocaleString('id-ID')} (${ev.platform || 'Donasi'})`
  };

  const div = document.createElement('div');
  div.className = `feed-item ${ev.type}`;
  div.innerHTML = `
    <span class="feed-icon">${icons[ev.type] || '📢'}</span>
    <span class="feed-user">${esc(ev.user)}</span>
    <span class="feed-detail">${esc(details[ev.type] || '')}</span>
    <span class="feed-time">${timeAgo(ev.time)}</span>
  `;
  feed.insertBefore(div, feed.firstChild);
  if (feed.children.length > 50) feed.lastChild.remove();
}

function showActiveEffect(eff) {
  const el = document.getElementById('active-effect');
  if (!el) return;
  const driverTag = eff.driver ? ` [${eff.driver.toUpperCase()}]` : '';
  el.innerHTML = `<div class="effect-active">
    <div class="effect-name">${esc(eff.label || eff.effectId)}${esc(driverTag)}</div>
    <div class="effect-user">triggered by ${esc(eff.user)}</div>
  </div>`;
  setTimeout(() => {
    el.innerHTML = '<div class="effect-idle">No active effect</div>';
  }, 4000);
}

// ─── Queue ────────────────────────────────────────────────
document.getElementById('btn-clear-queue')?.addEventListener('click', async () => {
  await api('DELETE', '/api/queue');
  document.getElementById('queue-list').innerHTML = '<div class="queue-empty">Queue empty</div>';
  toast('Queue cleared', 'success');
});

// ─── Modular Game & Preset Selector ───────────────────────
const gameBadgeBtn = document.getElementById('active-game-badge');
const gameDropdown = document.getElementById('game-dropdown');

gameBadgeBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  const isOpen = gameDropdown.style.display !== 'none';
  gameDropdown.style.display = isOpen ? 'none' : 'block';
  gameBadgeBtn.setAttribute('aria-expanded', String(!isOpen));
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('#game-selector')) {
    if (gameDropdown) gameDropdown.style.display = 'none';
    gameBadgeBtn?.setAttribute('aria-expanded', 'false');
  }
});

function getActiveGameObj() {
  const activeId = config?.activeGameId || appState.activeGameId || 'CarJunkyard';
  return games.find(g => g.id === activeId) || games[0] || null;
}

function renderGameSelector(gamesData) {
  games = gamesData || [];
  const activeId = config?.activeGameId || appState.activeGameId || (games[0]?.id ?? 'CarJunkyard');
  const activePresetId = config?.activePresetId || appState.activePresetId || 'default';
  const activeGame = games.find(g => g.id === activeId) || games[0];

  const list = document.getElementById('game-list');
  if (list) {
    list.innerHTML = '';
    games.forEach(g => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `game-option ${g.id === activeGame?.id ? 'active' : ''}`;
      const effectCount = Object.keys(g.effects || {}).length;
      const driverLabel = (g.driver || 'ws-mod').toUpperCase();
      btn.innerHTML = `
        <div class="game-option-left">
          <span style="font-size:20px">${esc(g.icon || '🎮')}</span>
          <div>
            <div>${esc(g.name)}</div>
            <span class="game-option-sub">${effectCount} Efek · ${(g.presets || []).length || 1} Preset</span>
          </div>
        </div>
        <span class="driver-pill ${esc(g.driver || 'ws-mod')}">${esc(driverLabel)}</span>
      `;
      btn.addEventListener('click', () => selectActiveGame(g.id, 'default'));
      list.appendChild(btn);
    });
  }

  if (activeGame) {
    document.getElementById('game-icon').textContent = activeGame.icon || '🎮';
    document.getElementById('game-name').textContent = activeGame.name;
    const pill = document.getElementById('game-driver-pill');
    if (pill) {
      pill.textContent = (activeGame.driver || 'ws-mod').toUpperCase();
      pill.className = `driver-pill ${activeGame.driver || 'ws-mod'}`;
    }

    // Update target info in Control Bar
    const targetInfo = document.getElementById('active-target-info');
    if (targetInfo) {
      const proc = activeGame.targetProcess ? ` → ${activeGame.targetProcess}` : '';
      targetInfo.textContent = `Target: ${activeGame.name} [${(activeGame.driver || 'ws-mod').toUpperCase()}${proc}]`;
    }

    // Populate Preset Selector Dropdown
    const presetSelect = document.getElementById('preset-select');
    const presetsList = config?.presets || activeGame.presets || [{ id: 'default', name: 'Default' }];
    if (presetSelect) {
      presetSelect.innerHTML = presetsList
        .map(p => `<option value="${esc(p.id)}" ${p.id === activePresetId ? 'selected' : ''}>${esc(p.name)}</option>`)
        .join('');
    }

    // Update Configurator Context Banner
    const ccbIcon = document.getElementById('ccb-icon');
    const ccbGame = document.getElementById('ccb-game-name');
    const ccbPreset = document.getElementById('ccb-preset-name');
    const ccbDesc = document.getElementById('ccb-driver-desc');
    const currentPresetObj = presetsList.find(p => p.id === activePresetId) || presetsList[0];

    if (ccbIcon) ccbIcon.textContent = activeGame.icon || '🎮';
    if (ccbGame) ccbGame.textContent = activeGame.name;
    if (ccbPreset) ccbPreset.textContent = currentPresetObj?.name || activePresetId;
    if (ccbDesc) {
      const driverDescMap = {
        'ws-mod': 'Driver: Unity / C# Mod WebSocket (:7827)',
        'keystroke': `Driver: Keystroke Macro (${(activeGame.inputMethod || 'sendinput').toUpperCase()}) → ${activeGame.targetProcess || 'Active Window'}`,
        'rcon': `Driver: Minecraft RCON / ServerTap (${activeGame.rconConfig?.host || '127.0.0.1'}:${activeGame.rconConfig?.port || 4567})`
      };
      ccbDesc.textContent = `${driverDescMap[activeGame.driver] || 'Driver: Custom'} · ${Object.keys(activeGame.effects || {}).length} Efek tersedia`;
    }
  }
}

async function selectActiveGame(gameId, presetId = 'default') {
  if (gameDropdown) gameDropdown.style.display = 'none';
  if (typeof configAutoSaveDirty !== 'undefined' && (configAutoSaveDirty || configAutoSaveTimer || configAutoSaveInFlight)) {
    await flushConfigAutoSave();
  }
  try {
    const res = await api('POST', '/api/games/select', { gameId, presetId });
    if (res.success) {
      config = res.config;
      games = res.games || games;
      appState.activeGameId = res.activeGameId;
      appState.activePresetId = res.activePresetId;
      renderGameSelector(games);
      renderConfigurator();
      renderEffectsLib(currentEffectFilter);
      renderSettings();
      toast(`Game aktif: ${getActiveGameObj()?.name || gameId} (Preset: ${res.activePresetId})`, 'success');
    } else {
      toast(res.error || 'Gagal mengganti game', 'error');
    }
  } catch (e) {
    toast(e.message, 'error');
  }
}

// Preset Dropdown Change
document.getElementById('preset-select')?.addEventListener('change', (e) => {
  const presetId = e.target.value;
  const activeId = config?.activeGameId || appState.activeGameId || 'CarJunkyard';
  selectActiveGame(activeId, presetId);
});

// Create / Duplicate Preset Button
document.getElementById('btn-new-preset')?.addEventListener('click', async () => {
  const name = prompt('Masukkan nama Preset baru (akan menyalin konfigurasi saat ini):', 'Mode Rusuh / Subathon');
  if (!name || !name.trim()) return;
  if (typeof configAutoSaveDirty !== 'undefined' && (configAutoSaveDirty || configAutoSaveTimer || configAutoSaveInFlight)) {
    await flushConfigAutoSave();
  }
  const activeId = config?.activeGameId || appState.activeGameId || 'CarJunkyard';
  collectAllConfiguratorTables();
  const res = await api('POST', `/api/games/${encodeURIComponent(activeId)}/presets`, {
    name: name.trim(),
    copyFromCurrent: true
  });
  if (res.success) {
    config = res.config;
    games = res.games;
    appState.activePresetId = res.activePresetId;
    renderGameSelector(games);
    renderConfigurator();
    toast(`Preset "${name.trim()}" berhasil dibuat!`, 'success');
  } else {
    toast(res.error || 'Gagal membuat preset', 'error');
  }
});

// Delete Preset Button
document.getElementById('btn-delete-preset')?.addEventListener('click', async () => {
  const activeId = config?.activeGameId || appState.activeGameId || 'CarJunkyard';
  const presetId = config?.activePresetId || appState.activePresetId || 'default';
  if (presetId === 'default') {
    return toast('Preset Default tidak dapat dihapus.', 'error');
  }
  if (!confirm(`Hapus preset "${presetId}"?`)) return;
  const res = await api('DELETE', `/api/games/${encodeURIComponent(activeId)}/presets/${encodeURIComponent(presetId)}`);
  if (res.success) {
    cancelPendingConfigAutoSave();
    config = res.config;
    games = res.games;
    appState.activePresetId = res.activePresetId;
    renderGameSelector(games);
    renderConfigurator();
    toast('Preset dihapus, kembali ke Default.', 'info');
  } else {
    toast(res.error || 'Gagal menghapus preset', 'error');
  }
});

// Export Preset JSON
document.getElementById('btn-export-preset')?.addEventListener('click', () => {
  if (!config) return;
  collectAllConfiguratorTables();
  const activeId = config.activeGameId || 'CarJunkyard';
  const presetId = config.activePresetId || 'default';
  const exportPayload = {
    agivaPresetVersion: '3.0',
    gameId: activeId,
    id: presetId,
    name: `${activeId} - ${presetId}`,
    giftMappings: config.giftMappings || [],
    coinTiers: config.coinTiers || [],
    chatCommands: config.chatCommands || [],
    donationTiers: config.donationTiers || [],
    socialEvents: config.socialEvents || [],
    eventMappings: config.eventMappings || { like: { thresholds: [] } }
  };
  const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${activeId}-${presetId}.agiva-preset.json`;
  a.click();
  URL.revokeObjectURL(url);
  toast('Preset berhasil di-export!', 'success');
});

// Import Preset JSON
const presetFileInput = document.getElementById('preset-file-input');
document.getElementById('btn-import-preset')?.addEventListener('click', () => {
  presetFileInput?.click();
});
presetFileInput?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const activeId = config?.activeGameId || appState.activeGameId || 'CarJunkyard';
    const presetName = parsed.name || file.name.replace(/\.json$/i, '');
    const res = await api('POST', `/api/games/${encodeURIComponent(activeId)}/presets`, {
      name: presetName,
      presetData: parsed
    });
    if (res.success) {
      cancelPendingConfigAutoSave();
      config = res.config;
      games = res.games;
      appState.activePresetId = res.activePresetId;
      renderGameSelector(games);
      renderConfigurator();
      toast(`Preset "${presetName}" berhasil di-import!`, 'success');
    } else {
      toast(res.error || 'Gagal import preset', 'error');
    }
  } catch (err) {
    toast('File JSON tidak valid: ' + err.message, 'error');
  }
  presetFileInput.value = '';
});

// ─── Modals Helper (Add Game, Add Effect, Simulator) ──────
function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.style.display = 'flex';
}
function closeModal(id) {
  if (id === 'modal-sound-crop') {
    if (typeof cancelCropDecode === 'function') cancelCropDecode();
    if (typeof stopCropPreview === 'function') stopCropPreview();
  }
  const el = document.getElementById(id);
  if (el) el.style.display = 'none';
}
document.querySelectorAll('[data-close]').forEach(btn => {
  btn.addEventListener('click', () => closeModal(btn.dataset.close));
});
document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) {
      if (backdrop.id === 'modal-sound-crop') {
        if (typeof cancelCropDecode === 'function') cancelCropDecode();
        if (typeof stopCropPreview === 'function') stopCropPreview();
      }
      backdrop.style.display = 'none';
    }
  });
});

// Open Add Game Modal
document.getElementById('btn-open-add-game')?.addEventListener('click', () => {
  if (gameDropdown) gameDropdown.style.display = 'none';
  openModal('modal-add-game');
});

document.getElementById('btn-submit-new-game')?.addEventListener('click', async () => {
  const name = document.getElementById('new-game-name').value.trim();
  const icon = document.getElementById('new-game-icon').value.trim() || '🎮';
  const driver = document.getElementById('new-game-driver').value;
  const inputMethod = document.getElementById('new-game-input-method').value;
  const targetProcess = document.getElementById('new-game-process').value.trim();
  const description = document.getElementById('new-game-desc').value.trim();

  if (!name) return toast('Masukkan nama game terlebih dahulu', 'error');
  const id = name.replace(/[^a-zA-Z0-9_-]/g, '');

  // Create default starter effect based on driver
  const starterEffects = {};
  if (driver === 'keystroke') {
    starterEffects.jump_action = {
      id: 'jump_action',
      label: 'Lompat (HOLD SPACE)',
      description: 'Tahan tombol SPACE selama 350ms',
      category: 'player',
      duration: 400,
      driver: 'keystroke',
      macro: 'HOLD 350 SPACE'
    };
    starterEffects.forward_action = {
      id: 'forward_action',
      label: 'Maju Paksa (2 Detik)',
      description: 'Tahan tombol W selama 2000ms',
      category: 'player',
      duration: 2000,
      driver: 'keystroke',
      macro: 'HOLD 2000 W'
    };
  } else if (driver === 'rcon') {
    starterEffects.rcon_cmd_1 = {
      id: 'rcon_cmd_1',
      label: 'Say Hello Viewer',
      description: 'Kirim pesan sambutan ke server',
      category: 'world',
      duration: 500,
      driver: 'rcon',
      command: 'say Terima kasih {user} atas dukungannya!'
    };
  } else {
    starterEffects.custom_mod_effect = {
      id: 'custom_mod_effect',
      label: 'Custom Mod Effect',
      description: 'Kirim trigger ke mod WebSocket (:7827)',
      category: 'special',
      duration: 1000,
      driver: 'ws-mod'
    };
  }

  const res = await api('POST', '/api/games/create', {
    id,
    name,
    icon,
    driver,
    inputMethod,
    targetProcess,
    description,
    effects: starterEffects
  });

  if (res.success) {
    config = res.config;
    games = res.games;
    appState.activeGameId = res.activeGameId;
    appState.activePresetId = 'default';
    closeModal('modal-add-game');
    renderGameSelector(games);
    renderConfigurator();
    renderEffectsLib('all');
    renderSettings();
    toast(`Game "${name}" berhasil ditambahkan!`, 'success');
  } else {
    toast(res.error || 'Gagal membuat game', 'error');
  }
});

// Open Add Effect Modal
function openAddEffectModal() {
  const activeGame = getActiveGameObj();
  const labelEl = document.getElementById('new-eff-label');
  const idEl = document.getElementById('new-eff-id');
  const durEl = document.getElementById('new-eff-duration');
  const macroEl = document.getElementById('new-eff-macro');
  const cmdEl = document.getElementById('new-eff-cmd');
  const descEl = document.getElementById('new-eff-desc');
  if (labelEl) labelEl.value = '';
  if (idEl) { idEl.value = ''; delete idEl.dataset.touched; }
  if (durEl) durEl.value = '500';
  if (macroEl) macroEl.value = '';
  if (cmdEl) cmdEl.value = '';
  if (descEl) descEl.value = '';
  if (activeGame) {
    document.getElementById('new-eff-driver').value = activeGame.driver || 'keystroke';
    toggleEffectDriverFields();
  }
  openModal('modal-add-effect');
}
document.getElementById('btn-open-add-effect')?.addEventListener('click', openAddEffectModal);
document.getElementById('btn-cfg-add-effect')?.addEventListener('click', openAddEffectModal);

function toggleEffectDriverFields() {
  const drv = document.getElementById('new-eff-driver').value;
  document.getElementById('new-eff-macro-box').style.display = drv === 'keystroke' ? 'block' : 'none';
  document.getElementById('new-eff-cmd-box').style.display = drv === 'rcon' ? 'block' : 'none';
}
document.getElementById('new-eff-driver')?.addEventListener('change', toggleEffectDriverFields);

document.getElementById('new-eff-label')?.addEventListener('input', (e) => {
  const idInput = document.getElementById('new-eff-id');
  if (idInput && !idInput.dataset.touched) {
    idInput.value = e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  }
});
document.getElementById('new-eff-id')?.addEventListener('input', (e) => {
  e.target.dataset.touched = 'true';
});

document.getElementById('btn-submit-new-effect')?.addEventListener('click', async () => {
  const activeId = config?.activeGameId || appState.activeGameId || 'CarJunkyard';
  const label = document.getElementById('new-eff-label').value.trim();
  const id = document.getElementById('new-eff-id').value.trim();
  const category = document.getElementById('new-eff-cat').value;
  const duration = parseInt(document.getElementById('new-eff-duration').value) || 0;
  const driver = document.getElementById('new-eff-driver').value;
  const macro = document.getElementById('new-eff-macro').value.trim();
  const command = document.getElementById('new-eff-cmd').value.trim();
  const description = document.getElementById('new-eff-desc').value.trim();

  if (!label || !id) return toast('Nama dan ID Efek wajib diisi', 'error');

  if (configAutoSaveDirty || configAutoSaveTimer || configAutoSaveInFlight) {
    await flushConfigAutoSave();
  }
  const res = await api('POST', `/api/games/${encodeURIComponent(activeId)}/effects`, {
    id,
    label,
    category,
    duration,
    driver,
    macro,
    command,
    description
  });

  if (res.success) {
    config = res.config;
    games = res.games;
    closeModal('modal-add-effect');
    renderGameSelector(games);
    renderConfigurator();
    renderEffectsLib(currentEffectFilter);
    toast(`Efek "${label}" berhasil ditambahkan ke ${activeId}!`, 'success');
  } else {
    toast(res.error || 'Gagal menyimpan efek', 'error');
  }
});

// ─── Live Event Simulator Modal ───────────────────────────
function openSimulatorModal() {
  const simSelect = document.getElementById('sim-gift-select');
  if (simSelect) {
    const sampleGifts = giftsData.length > 0
      ? giftsData.slice(0, 40)
      : [
          { id: 5655, name: 'Rose', coins: 1 },
          { id: 5487, name: 'Finger Heart', coins: 5 },
          { id: 5879, name: 'Doughnut', coins: 30 },
          { id: 8913, name: 'RosaNebula', coins: 99 },
          { id: 19447, name: 'Galaxy', coins: 1000 }
        ];
    simSelect.innerHTML = sampleGifts
      .map(g => `<option value="${g.id}" data-name="${esc(g.name)}" data-coins="${g.coins}">${esc(g.name)} (${g.coins}💎 - ID: ${g.id})</option>`)
      .join('');
  }
  openModal('modal-simulator');
}
document.getElementById('btn-open-simulator')?.addEventListener('click', openSimulatorModal);
document.getElementById('btn-quick-sim')?.addEventListener('click', openSimulatorModal);

document.getElementById('btn-sim-gift')?.addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    const user = document.getElementById('sim-user').value.trim() || 'Budi_Agiva';
    const sel = document.getElementById('sim-gift-select');
    const opt = sel.options[sel.selectedIndex];
    const giftId = Number(sel.value) || 5655;
    const giftName = opt?.dataset.name || 'Rose';
    const coins = Number(opt?.dataset.coins) || 1;
    await api('POST', '/api/simulate', { type: 'gift', user, giftId, giftName, coins });
    toast(`Simulasi Gift: ${giftName} (${coins}💎) dari ${user}`, 'success');
  } finally {
    setTimeout(() => { btn.disabled = false; }, 400);
  }
});

document.querySelectorAll('[data-sim]').forEach(btn => {
  btn.addEventListener('click', async (e) => {
    const button = e.currentTarget;
    if (button.disabled) return;
    button.disabled = true;
    try {
      const user = document.getElementById('sim-user').value.trim() || 'Budi_Agiva';
      const type = button.dataset.sim;
      const count = Number(button.dataset.count) || 50;
      await api('POST', '/api/simulate', { type, user, count });
      toast(`Simulasi ${type.toUpperCase()} dikirim!`, 'success');
    } finally {
      setTimeout(() => { button.disabled = false; }, 400);
    }
  });
});

document.getElementById('btn-sim-chat')?.addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    const user = document.getElementById('sim-user').value.trim() || 'Budi_Agiva';
    const comment = document.getElementById('sim-chat-input').value.trim() || '!lompat';
    await api('POST', '/api/simulate', { type: 'chat', user, comment });
    toast(`Simulasi Chat "${comment}" dikirim!`, 'success');
  } finally {
    setTimeout(() => { btn.disabled = false; }, 400);
  }
});

document.getElementById('btn-sim-donation')?.addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    const user = document.getElementById('sim-user').value.trim() || 'Budi_Agiva';
    const amount = Number(document.getElementById('sim-donation-amount').value) || 10000;
    await api('POST', '/api/simulate', { type: 'donation', user, amount, platform: 'saweria' });
    toast(`Simulasi Donasi Rp ${amount.toLocaleString('id-ID')} dikirim!`, 'success');
  } finally {
    setTimeout(() => { btn.disabled = false; }, 400);
  }
});

// ─── Gifts Data Tab ───────────────────────────────────────
async function renderGiftsTab() {
  const grid = document.getElementById('gifts-data-grid');
  if (!grid) return;
  if (giftsData.length === 0) {
    grid.innerHTML = '<div class="feed-empty">Belum ada data gift. Silakan update.</div>';
    return;
  }

  grid.innerHTML = '';
  giftsData.forEach(g => {
    const card = document.createElement('div');
    card.className = 'gift-card';
    card.innerHTML = `
      <img src="${esc(g.image)}" alt="${esc(g.name)}" class="gift-image" onerror="this.style.display='none'">
      <div class="gift-name">${esc(g.name)}</div>
      <div class="gift-coins">${g.coins} Coin${g.coins !== 1 ? 's' : ''}</div>
      <div class="gift-id">ID: ${g.id}</div>
    `;
    grid.appendChild(card);
  });
}

document.getElementById('btn-update-gifts')?.addEventListener('click', async () => {
  const inputEl = document.getElementById('gifts-username-input');
  const username = (inputEl?.value || appState.currentUsername || '').trim().replace(/^@/, '');

  const btn = document.getElementById('btn-update-gifts');
  btn.textContent = 'Updating...';
  btn.disabled = true;

  try {
    const res = await api('POST', '/api/gifts/update', { username });
    if (res.success) {
      giftsData = res.gifts;
      renderGiftsTab();
      if (document.getElementById('tab-configurator').classList.contains('active')) {
        safeRenderConfigurator();
      }
      toast(`Berhasil memperbarui ${res.count || res.gifts.length} data gift!`, 'success');
    } else {
      toast(res.error || 'Gagal memperbarui data', 'error');
    }
  } catch (e) {
    toast(e.message, 'error');
  }
  btn.innerHTML = '🔄 Update Gift';
  btn.disabled = false;
});

// ─── Configurator (Filtered Strictly by Active Game) ──────
function renderConfigurator() {
  if (!config) return;
  renderGiftTable();
  renderCoinTierTable();
  renderChatCmdTable();
  renderDonationTable();
  renderEventRows();
  renderLikeTable();
}

/**
 * Only return effects belonging to the ACTIVE game so effects from other games never mix!
 */
function getEffectOptions() {
  const activeId = config?.activeGameId || appState.activeGameId || 'CarJunkyard';
  const activeGame = config?.games?.[activeId] || Object.values(config?.games || {})[0];
  const options = [];
  if (activeGame && activeGame.effects) {
    for (const [id, eff] of Object.entries(activeGame.effects)) {
      options.push({ id, label: eff.label || id, category: eff.category || 'general' });
    }
  }
  return options;
}

function getFirstEffectId() {
  const opts = getEffectOptions();
  return opts[0]?.id || '';
}

function buildEffectSelect(selected, name) {
  const opts = getEffectOptions();
  const hasSavedMissing = Boolean(
    selected &&
    selected !== '__none__' &&
    selected !== '__random__' &&
    !opts.some(o => o.id === selected)
  );
  return `<select class="tier-effect-select" name="${esc(name)}">
    <option value="__none__" ${selected === '__none__' ? 'selected' : ''}>🚫 Nonaktif / Tanpa Efek Game (Hanya Multi-Action)</option>
    <option value="__random__" ${selected === '__random__' ? 'selected' : ''}>🎲 ACAK / GACHA (Semua Efek Game)</option>
    ${hasSavedMissing ? `<option value="${esc(selected)}" selected>⚠️ ${esc(selected)} (Tersimpan)</option>` : ''}
    ${opts.map(o => `<option value="${esc(o.id)}" ${o.id === selected ? 'selected' : ''}>${esc(o.label)} (${esc(o.id)})</option>`).join('')}
  </select>`;
}

function buildChainCell(rowObj = {}) {
  const sounds = ttsSoundConfig?.soundboard?.items || [];
  const actions = actionsData?.actions || [];
  const soundId = rowObj.soundId || '';
  const actionId = rowObj.actionId || '';
  const spinWheel = Boolean(rowObj.spinWheel);
  const screen = rowObj.overlayScreen !== undefined ? Number(rowObj.overlayScreen) : 1;
  const hasMissingSound = Boolean(soundId && !sounds.some(s => s.id === soundId));
  const hasMissingAction = Boolean(actionId && !actions.some(a => a.id === actionId));
  return `
    <div class="chain-mini-wrap">
      <select class="tier-label-input" data-field="soundId" title="Putar Soundboard" style="max-width:120px">
        <option value="">🔇 Tanpa Sound</option>
        ${hasMissingSound ? `<option value="${esc(soundId)}" selected>⚠️ ${esc(soundId)} (Tersimpan)</option>` : ''}
        ${sounds.map(s => `<option value="${esc(s.id)}" ${s.id === soundId ? 'selected' : ''}>🎵 ${esc(s.name)}</option>`).join('')}
      </select>
      <select class="tier-label-input" data-field="actionId" title="Jalankan Multi-Step Action" style="max-width:130px">
        <option value="">⚡ Tanpa Action</option>
        ${hasMissingAction ? `<option value="${esc(actionId)}" selected>⚠️ ${esc(actionId)} (Tersimpan)</option>` : ''}
        ${actions.map(a => `<option value="${esc(a.id)}" ${a.id === actionId ? 'selected' : ''}>⚡ ${esc(a.name)}</option>`).join('')}
      </select>
      <select class="tier-label-input" data-field="overlayScreen" title="Target Layar Overlay" style="max-width:105px">
        <option value="0" ${screen === 0 ? 'selected' : ''}>🖥️ Tanpa Screen</option>
        <option value="1" ${screen === 1 ? 'selected' : ''}>Screen 1</option>
        <option value="2" ${screen === 2 ? 'selected' : ''}>Screen 2</option>
        <option value="3" ${screen === 3 ? 'selected' : ''}>Screen 3</option>
        <option value="4" ${screen === 4 ? 'selected' : ''}>Screen 4</option>
        <option value="5" ${screen === 5 ? 'selected' : ''}>Screen 5</option>
      </select>
      <label class="checkbox-label" style="margin:0;font-size:11px" title="Ikut memutar Spin Wheel">
        <input type="checkbox" data-field="spinWheel" ${spinWheel ? 'checked' : ''}> 🎡 Spin
      </label>
    </div>
  `;
}

function buildRoleCell(ruleObj = {}) {
  const role = ruleObj.allowedRole || ruleObj.requiredRole || 'everyone';
  const specUsers = ruleObj.allowedUsers !== undefined
    ? ruleObj.allowedUsers
    : (Array.isArray(ruleObj.specificUsers)
      ? ruleObj.specificUsers.join(', ')
      : (ruleObj.specificUsers || ''));
  return `
    <div class="chain-mini-wrap">
      <select class="tier-label-input" data-field="allowedRole" style="max-width:135px">
        <option value="everyone" ${role === 'everyone' ? 'selected' : ''}>Everyone (Semua)</option>
        <option value="follower" ${role === 'follower' ? 'selected' : ''}>Follower</option>
        <option value="subscriber" ${role === 'subscriber' ? 'selected' : ''}>Subscriber</option>
        <option value="moderator" ${role === 'moderator' ? 'selected' : ''}>Moderator</option>
        <option value="min_gifter" ${role === 'min_gifter' ? 'selected' : ''}>Min. Gifter</option>
        <option value="specific_users" ${role === 'specific_users' ? 'selected' : ''}>Specific Users</option>
      </select>
      <input class="tier-label-input" data-field="allowedUsers" value="${esc(specUsers)}" placeholder="@user1, @user2" title="Whitelist Specific Users (pisahkan koma)" style="max-width:130px">
    </div>
  `;
}

let activeGiftPickerRow = null;

function buildGiftSelect(selected) {
  const selectedGift = giftsData.find(g => String(g.id) === String(selected));
  const displayText = selectedGift
    ? `${selectedGift.name} (${selectedGift.coins}💎)`
    : (selected ? `Gift ID: ${selected}` : '-- Pilih Gift --');
  const thumbHtml = selectedGift?.image
    ? `<img src="${esc(selectedGift.image)}" alt="" class="gift-picker-thumb" loading="lazy">`
    : '<span class="gift-picker-emoji">🎁</span>';

  return `
    <div class="gift-picker-cell">
      <input type="hidden" data-field="giftId" value="${esc(selected ?? '')}">
      <button type="button" class="gift-picker-btn" onclick="openGiftPicker(this)">
        ${thumbHtml}
        <span class="gift-picker-text">${esc(displayText)}</span>
        <span class="gift-picker-caret">▾</span>
      </button>
    </div>
  `;
}

function getGiftCatalogForPicker() {
  if (Array.isArray(giftsData) && giftsData.length > 0) return giftsData;
  return [
    { id: 5655, name: 'Rose', coins: 1, image: '' },
    { id: 5487, name: 'Finger Heart', coins: 5, image: '' },
    { id: 5879, name: 'Doughnut', coins: 30, image: '' },
    { id: 8913, name: 'RosaNebula', coins: 99, image: '' },
    { id: 19447, name: 'Galaxy', coins: 1000, image: '' }
  ];
}

function renderGiftPickerGrid() {
  const grid = document.getElementById('gift-picker-grid');
  if (!grid) return;
  const term = (document.getElementById('gift-picker-search')?.value || '').trim().toLowerCase();
  const sortMode = document.getElementById('gift-picker-sort')?.value || 'coins-asc';
  const currentId = activeGiftPickerRow?.querySelector('input[data-field="giftId"]')?.value || '';

  let list = [...getGiftCatalogForPicker()];
  if (term) {
    list = list.filter(g =>
      String(g.name || '').toLowerCase().includes(term) ||
      String(g.id || '').includes(term) ||
      String(g.coins || '').includes(term)
    );
  }
  if (sortMode === 'coins-asc') list.sort((a, b) => (a.coins || 0) - (b.coins || 0));
  else if (sortMode === 'coins-desc') list.sort((a, b) => (b.coins || 0) - (a.coins || 0));
  else if (sortMode === 'name') list.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

  if (list.length === 0) {
    grid.innerHTML = '<div class="feed-empty" style="grid-column:1/-1;">Gift tidak ditemukan. Coba kata kunci lain atau update katalog gift.</div>';
    return;
  }

  grid.innerHTML = list.map(g => `
    <button type="button" class="gift-picker-item ${String(g.id) === String(currentId) ? 'selected' : ''}" data-gift-id="${esc(g.id)}">
      ${g.image ? `<img src="${esc(g.image)}" alt="${esc(g.name)}" loading="lazy">` : '<span style="font-size:28px;">🎁</span>'}
      <span class="gift-picker-item-name">${esc(g.name)}</span>
      <span class="gift-picker-item-meta">${g.coins}💎 · ID ${g.id}</span>
    </button>
  `).join('');
}

let giftPickerContext = null;

window.openGiftPicker = function(btnEl) {
  giftPickerContext = null;
  activeGiftPickerRow = btnEl?.closest('tr') || null;
  const searchEl = document.getElementById('gift-picker-search');
  if (searchEl) searchEl.value = '';
  renderGiftPickerGrid();
  openModal('modal-gift-picker');
  setTimeout(() => searchEl?.focus(), 40);
};

window.openGiftPickerForGallery = function(editItemId = null) {
  activeGiftPickerRow = null;
  giftPickerContext = { mode: 'gallery', editItemId };
  const searchEl = document.getElementById('gift-picker-search');
  if (searchEl) searchEl.value = '';
  renderGiftPickerGrid();
  openModal('modal-gift-picker');
  setTimeout(() => searchEl?.focus(), 40);
};

let pendingGalleryItemDraft = null;

function setGalleryModalSelectedGift(gift) {
  const imgBox = document.getElementById('gg-modal-gift-img');
  const nameEl = document.getElementById('gg-modal-gift-name');
  const coinsEl = document.getElementById('gg-modal-gift-coins');
  if (!gift) {
    if (imgBox) imgBox.innerHTML = '🎁';
    if (nameEl) nameEl.textContent = 'Pilih Gift';
    if (coinsEl) coinsEl.textContent = '';
    return;
  }
  if (imgBox) {
    imgBox.innerHTML = gift.image
      ? `<img src="${esc(gift.image)}" alt="" style="width:32px;height:32px;object-fit:contain;">`
      : '🎁';
  }
  if (nameEl) nameEl.textContent = gift.name || `Gift #${gift.id}`;
  if (coinsEl) coinsEl.textContent = `${Number(gift.coins || 0)} Koin · ID ${gift.id}`;
}

function populateGalleryModalInteractionSelects(selectedEffectId = '', selectedActionId = '') {
  const effEl = document.getElementById('gg-modal-effect-select');
  if (effEl) {
    const effOpts = getEffectOptions();
    effEl.innerHTML = `
      <option value="">-- Tanpa Efek Game --</option>
      <option value="__random__" ${selectedEffectId === '__random__' ? 'selected' : ''}>🎲 ACAK / GACHA (Semua Efek Game)</option>
      ${effOpts.map(o => `<option value="${esc(o.id)}" ${o.id === selectedEffectId ? 'selected' : ''}>⚡ ${esc(o.label)} (${esc(o.id)})</option>`).join('')}
    `;
    effEl.value = selectedEffectId || '';
  }

  const actEl = document.getElementById('gg-modal-action-select');
  if (actEl) {
    const acts = actionsData?.actions || [];
    actEl.innerHTML = `
      <option value="">-- Tanpa Multi-Step Action --</option>
      ${acts.map(a => `<option value="${esc(a.id)}" ${a.id === selectedActionId ? 'selected' : ''}>🎬 ${esc(a.name)}</option>`).join('')}
    `;
    actEl.value = selectedActionId || '';
  }
}

window.openGalleryItemModal = async function(editItemId = null) {
  if (!config) {
    try { config = await api('GET', '/api/config'); } catch {}
  }
  const existing = editItemId
    ? (widgetState?.giftGallery?.items || []).find(it => it.id === editItemId)
    : null;

  const catalog = getGiftCatalogForPicker();
  const matchedGift = existing
    ? (catalog.find(g => String(g.id) === String(existing.giftId)) || {
        id: existing.giftId,
        name: existing.giftName || `Gift #${existing.giftId}`,
        coins: existing.giftCoins || 0,
        image: existing.giftImage || ''
      })
    : null;

  pendingGalleryItemDraft = {
    editItemId: existing ? existing.id : null,
    giftId: matchedGift ? matchedGift.id : ''
  };

  const modalTitle = document.getElementById('modal-gg-item-title');
  if (modalTitle) modalTitle.textContent = existing ? '✏️ Edit Gift' : '🎁 Tambah Gift';

  const titleIn = document.getElementById('gg-modal-title-input');
  if (titleIn) titleIn.value = existing ? (existing.title || '') : '';
  const targetIn = document.getElementById('gg-modal-target-input');
  if (targetIn) targetIn.value = String(existing ? (existing.target || 50) : 50);
  const onCompleteEl = document.getElementById('gg-modal-on-complete');
  if (onCompleteEl) onCompleteEl.value = existing?.onComplete || 'keep';
  const trigEl = document.getElementById('gg-modal-trigger-mode');
  if (trigEl) trigEl.value = existing?.triggerMode || 'on_complete';

  setGalleryModalSelectedGift(matchedGift);
  populateGalleryModalInteractionSelects(existing?.effectId || '', existing?.actionId || '');

  openModal('modal-gg-item');
  setTimeout(() => titleIn?.focus(), 40);
};

document.getElementById('btn-gg-modal-pick-gift')?.addEventListener('click', () => {
  activeGiftPickerRow = null;
  giftPickerContext = { mode: 'gallery_modal' };
  const searchEl = document.getElementById('gift-picker-search');
  if (searchEl) searchEl.value = '';
  renderGiftPickerGrid();
  openModal('modal-gift-picker');
  setTimeout(() => searchEl?.focus(), 40);
});

document.getElementById('gift-picker-search')?.addEventListener('input', renderGiftPickerGrid);
document.getElementById('gift-picker-sort')?.addEventListener('change', renderGiftPickerGrid);
document.getElementById('gift-picker-grid')?.addEventListener('click', (e) => {
  const itemBtn = e.target.closest('.gift-picker-item');
  if (!itemBtn) return;
  const id = itemBtn.dataset.giftId;
  const gift = getGiftCatalogForPicker().find(g => String(g.id) === String(id));
  if (!gift) return;

  if (giftPickerContext?.mode === 'gallery_modal' || giftPickerContext?.mode === 'gallery') {
    giftPickerContext = null;
    closeModal('modal-gift-picker');
    if (!pendingGalleryItemDraft) {
      pendingGalleryItemDraft = { editItemId: null, giftId: gift.id };
    } else {
      pendingGalleryItemDraft.giftId = gift.id;
    }
    setGalleryModalSelectedGift(gift);
    const titleIn = document.getElementById('gg-modal-title-input');
    if (titleIn && !titleIn.value.trim()) {
      titleIn.value = gift.name || '';
    }
    return;
  }

  if (!activeGiftPickerRow) return;
  const hidden = activeGiftPickerRow.querySelector('input[data-field="giftId"]');
  const pickerBtn = activeGiftPickerRow.querySelector('.gift-picker-btn');
  if (hidden) hidden.value = gift.id;
  if (pickerBtn) {
    const thumbHtml = gift.image
      ? `<img src="${esc(gift.image)}" alt="" class="gift-picker-thumb" loading="lazy">`
      : '<span class="gift-picker-emoji">🎁</span>';
    pickerBtn.innerHTML = `
      ${thumbHtml}
      <span class="gift-picker-text">${esc(gift.name)} (${gift.coins}💎)</span>
      <span class="gift-picker-caret">▾</span>
    `;
  }
  closeModal('modal-gift-picker');
  scheduleConfigAutoSave(150);
});

document.getElementById('btn-gg-modal-save')?.addEventListener('click', async () => {
  if (!pendingGalleryItemDraft || !pendingGalleryItemDraft.giftId) {
    toast('Silakan pilih Gift terlebih dahulu!', 'error');
    document.getElementById('btn-gg-modal-pick-gift')?.click();
    return;
  }
  const title = document.getElementById('gg-modal-title-input')?.value.trim() || document.getElementById('gg-modal-gift-name')?.textContent || 'Gift';
  const target = Math.max(1, Number(document.getElementById('gg-modal-target-input')?.value) || 50);
  const onComplete = document.getElementById('gg-modal-on-complete')?.value || 'keep';
  const effectId = document.getElementById('gg-modal-effect-select')?.value || '';
  const actionId = document.getElementById('gg-modal-action-select')?.value || '';
  const triggerMode = document.getElementById('gg-modal-trigger-mode')?.value || 'on_complete';

  const { editItemId, giftId } = pendingGalleryItemDraft;
  pendingGalleryItemDraft = null;
  closeModal('modal-gg-item');

  const payload = editItemId
    ? { action: 'update', id: editItemId, giftId, title, target, onComplete, effectId, actionId, triggerMode }
    : { action: 'add', giftId, title, target, onComplete, effectId, actionId, triggerMode };

  const res = await api('POST', '/api/widgets/gift-gallery', payload);
  if (res.giftGallery) {
    if (!widgetState) widgetState = {};
    widgetState.giftGallery = res.giftGallery;
  }
  renderOverlaysCategoryTabs(false);
  toast(`Gift "${title}" berhasil disimpan ke Gallery Gift!`, 'success');
});

// 1. Specific Gift Table (8 columns matching index.html thead)
function renderGiftTable() {
  const tbody = document.getElementById('gift-rows');
  if (!tbody) return;
  tbody.innerHTML = '';
  (config.giftMappings || []).forEach((tier, i) => {
    const tr = document.createElement('tr');
    tr.dataset.rowIdx = i;
    tr.dataset.rowId = tier.id || '';
    tr.innerHTML = `
      <td><input class="tier-label-input" value="${esc(tier.label)}" data-field="label"></td>
      <td>${buildGiftSelect(tier.giftId)}</td>
      <td>${buildEffectSelect(tier.effectId, 'effectId')}</td>
      <td>${buildRoleCell(tier)}</td>
      <td>${buildChainCell(tier)}</td>
      <td><label class="toggle-switch"><input type="checkbox" data-field="enabled" ${tier.enabled ? 'checked' : ''}><span class="toggle-slider"></span></label></td>
      <td><button type="button" class="btn-sm success" onclick="testRowEffect(this, 'gift')">▶ Test</button></td>
      <td><button type="button" class="btn-sm danger" onclick="deleteTier(${i})">✕</button></td>
    `;
    tbody.appendChild(tr);
  });
}

// 2. Coin Range Tiers Table
function renderCoinTierTable() {
  const tbody = document.getElementById('coin-rows');
  if (!tbody) return;
  tbody.innerHTML = '';
  if (!config.coinTiers) config.coinTiers = [];
  config.coinTiers.forEach((tier, i) => {
    const tr = document.createElement('tr');
    tr.dataset.rowIdx = i;
    tr.dataset.rowId = tier.id || '';
    tr.innerHTML = `
      <td><input class="tier-num-input" type="number" data-field="minCoins" value="${tier.minCoins ?? 1}" min="1" style="width:90px"></td>
      <td><input class="tier-num-input" type="number" data-field="maxCoins" value="${tier.maxCoins ?? 99}" min="1" style="width:105px"></td>
      <td>${buildEffectSelect(tier.effectId, 'coin_eff_' + i)}</td>
      <td>${buildChainCell(tier)}</td>
      <td><label class="toggle-switch"><input type="checkbox" data-field="enabled" ${tier.enabled ? 'checked' : ''}><span class="toggle-slider"></span></label></td>
      <td><button type="button" class="btn-sm success" onclick="testRowEffect(this, 'coin_tier')">▶ Test</button></td>
      <td><button type="button" class="btn-sm danger" onclick="deleteCoinTier(${i})">✕</button></td>
    `;
    tbody.appendChild(tr);
  });
}

// 3. Chat Command Table (9 columns matching index.html thead)
function renderChatCmdTable() {
  const tbody = document.getElementById('chatcmd-rows');
  if (!tbody) return;
  tbody.innerHTML = '';
  if (!config.chatCommands) config.chatCommands = [];
  config.chatCommands.forEach((cmd, i) => {
    const role = cmd.allowedRole || cmd.requiredRole || 'everyone';
    const specUsers = cmd.allowedUsers !== undefined
      ? cmd.allowedUsers
      : (Array.isArray(cmd.specificUsers)
        ? cmd.specificUsers.join(', ')
        : (cmd.specificUsers || ''));
    const tr = document.createElement('tr');
    tr.dataset.rowIdx = i;
    tr.innerHTML = `
      <td><input class="tier-label-input" data-field="command" value="${esc(cmd.command || '!aksi')}" placeholder="!lompat" style="max-width:110px"></td>
      <td>
        <select class="tier-label-input" data-field="allowedRole" style="max-width:135px">
          <option value="everyone" ${role === 'everyone' ? 'selected' : ''}>Everyone (Semua)</option>
          <option value="follower" ${role === 'follower' ? 'selected' : ''}>Follower</option>
          <option value="subscriber" ${role === 'subscriber' ? 'selected' : ''}>Subscriber</option>
          <option value="moderator" ${role === 'moderator' ? 'selected' : ''}>Moderator</option>
          <option value="min_gifter" ${role === 'min_gifter' ? 'selected' : ''}>Min. Gifter</option>
          <option value="specific_users" ${role === 'specific_users' ? 'selected' : ''}>Specific Users</option>
        </select>
      </td>
      <td>
        <div class="chain-mini-wrap">
          <input class="tier-label-input" data-field="allowedUsers" value="${esc(specUsers)}" placeholder="@user1, @user2" title="Whitelist Specific Users (pisahkan koma)" style="max-width:130px">
          <input class="tier-num-input" type="number" data-field="minGifterLevel" value="${cmd.minGifterLevel ?? 1}" min="0" title="Min. Gifter Level" style="width:54px">
        </div>
      </td>
      <td><input class="tier-num-input" type="number" data-field="cooldown" value="${cmd.cooldown ?? 10}" min="0" style="width:68px" title="Global Cooldown (detik)"></td>
      <td><input class="tier-num-input" type="number" data-field="userCooldown" value="${cmd.userCooldown ?? 30}" min="0" style="width:68px" title="Cooldown Per-User (detik)"></td>
      <td>${buildEffectSelect(cmd.effectId, 'cmd_eff_' + i)}</td>
      <td><label class="toggle-switch"><input type="checkbox" data-field="enabled" ${cmd.enabled ? 'checked' : ''}><span class="toggle-slider"></span></label></td>
      <td><button type="button" class="btn-sm success" onclick="testRowEffect(this, 'chat')">▶ Test</button></td>
      <td><button type="button" class="btn-sm danger" onclick="deleteChatCmd(${i})">✕</button></td>
    `;
    tbody.appendChild(tr);
  });
}

// 4. Donation Platform Tiers Table
function renderDonationTable() {
  const tbody = document.getElementById('donation-rows');
  if (!tbody) return;
  tbody.innerHTML = '';
  if (!config.donationTiers) config.donationTiers = [];
  config.donationTiers.forEach((tier, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><input class="tier-label-input" data-field="label" value="${esc(tier.label || 'Donasi Rp 10rb+')}"></td>
      <td><input class="tier-num-input" type="number" data-field="minAmount" value="${tier.minAmount ?? 10000}" step="1000" style="width:140px"></td>
      <td>${buildEffectSelect(tier.effectId, 'don_eff_' + i)}</td>
      <td><label class="toggle-switch"><input type="checkbox" ${tier.enabled ? 'checked' : ''}><span class="toggle-slider"></span></label></td>
      <td><button type="button" class="btn-sm success" onclick="testRowEffect(this, 'donation')">▶ Test</button></td>
      <td><button type="button" class="btn-sm danger" onclick="deleteDonationTier(${i})">✕</button></td>
    `;
    tbody.appendChild(tr);
  });
}

// 5. Social Event Rows
function renderEventRows() {
  const container = document.getElementById('event-rows');
  if (!container) return;

  if (!config.socialEvents) {
    config.socialEvents = [];
    if (config.eventMappings?.follow) config.socialEvents.push({ eventType: 'follow', ...config.eventMappings.follow });
  }

  const evList = config.socialEvents;
  const options = ['follow', 'share', 'repost', 'member', 'like', 'subscribe', 'emote', 'envelope'];

  let html = '<table class="config-table" style="width:100%"><thead><tr><th>Event Type</th><th>Effect (Game Aktif)</th><th>Enabled</th><th>Test</th><th></th></tr></thead><tbody>';

  evList.forEach((ev, i) => {
    const rowOptions = ev.eventType && !options.includes(ev.eventType) ? [...options, ev.eventType] : options;
    html += `<tr>
      <td>
        <select class="tier-label-input" data-field="eventType">
          ${rowOptions.map(o => `<option value="${esc(o)}" ${o === ev.eventType ? 'selected' : ''}>${esc(o.toUpperCase())}</option>`).join('')}
        </select>
      </td>
      <td>${buildEffectSelect(ev.effectId, 'effectId')}</td>
      <td><label class="toggle-switch"><input type="checkbox" ${ev.enabled ? 'checked' : ''}><span class="toggle-slider"></span></label></td>
      <td><button type="button" class="btn-sm success" onclick="testRowEffect(this, 'social')">▶ Test</button></td>
      <td><button type="button" class="btn-sm danger" onclick="deleteEventRow(${i})">✕</button></td>
    </tr>`;
  });
  html += '</tbody></table>';
  container.innerHTML = html;
}

// 6. Like Threshold Table
function renderLikeTable() {
  const tbody = document.getElementById('like-rows');
  if (!tbody) return;
  tbody.innerHTML = '';
  if (!config.eventMappings) config.eventMappings = {};
  if (!config.eventMappings.like) config.eventMappings.like = { thresholds: [] };
  const thresholds = config.eventMappings.like.thresholds || [];
  thresholds.forEach((t, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><input class="tier-num-input" type="number" value="${t.count}" style="width:100px"></td>
      <td>${buildEffectSelect(t.effectId, 'like_' + i)}</td>
      <td><label class="toggle-switch"><input type="checkbox" ${t.enabled ? 'checked' : ''}><span class="toggle-slider"></span></label></td>
      <td><button type="button" class="btn-sm success" onclick="testRowEffect(this, 'like')">▶ Test</button></td>
      <td><button type="button" class="btn-sm danger" onclick="deleteLikeRow(${i})">✕</button></td>
    `;
    tbody.appendChild(tr);
  });
}

// Test current row's selected effect dynamically (including Multi-Action Chain)
window.testRowEffect = (btnEl, source) => {
  if (btnEl) {
    btnEl.disabled = true;
    setTimeout(() => { btnEl.disabled = false; }, 400);
  }
  const tr = btnEl?.closest('tr');
  const sel = tr?.querySelector('.tier-effect-select');
  const effectId = sel ? sel.value : getFirstEffectId();
  const rawScreen = tr?.querySelector('select[data-field="overlayScreen"]')?.value;
  const parsedScreen = parseInt(rawScreen, 10);
  const chainActions = {
    label: tr?.querySelector('input[data-field="label"]')?.value.trim() || '',
    soundId: tr?.querySelector('select[data-field="soundId"]')?.value || '',
    actionId: tr?.querySelector('select[data-field="actionId"]')?.value || '',
    overlayScreen: Number.isNaN(parsedScreen) ? 0 : parsedScreen,
    spinWheel: Boolean(tr?.querySelector('input[data-field="spinWheel"]')?.checked)
  };
  window.testEffect(effectId, source, chainActions);
};

// Row Deletions & Additions (with Auto-Save)
window.deleteTier = (i) => { collectAllConfiguratorTables(); config.giftMappings.splice(i, 1); renderGiftTable(); scheduleConfigAutoSave(150); };
window.deleteCoinTier = (i) => { collectAllConfiguratorTables(); config.coinTiers.splice(i, 1); renderCoinTierTable(); scheduleConfigAutoSave(150); };
window.deleteChatCmd = (i) => { collectAllConfiguratorTables(); config.chatCommands.splice(i, 1); renderChatCmdTable(); scheduleConfigAutoSave(150); };
window.deleteDonationTier = (i) => { collectAllConfiguratorTables(); config.donationTiers.splice(i, 1); renderDonationTable(); scheduleConfigAutoSave(150); };
window.deleteEventRow = (i) => { collectAllConfiguratorTables(); config.socialEvents.splice(i, 1); renderEventRows(); scheduleConfigAutoSave(150); };
window.deleteLikeRow = (i) => { collectAllConfiguratorTables(); config.eventMappings.like.thresholds.splice(i, 1); renderLikeTable(); scheduleConfigAutoSave(150); };

document.getElementById('btn-add-tier')?.addEventListener('click', () => {
  collectAllConfiguratorTables();
  config.giftMappings.push({ id: `tier_${Date.now()}`, label: 'New Gift Tier', giftId: 5655, effectId: getFirstEffectId(), multiplyByRepeat: true, enabled: true });
  renderGiftTable();
  scheduleConfigAutoSave(150);
});
document.getElementById('btn-add-cointier')?.addEventListener('click', () => {
  collectAllConfiguratorTables();
  config.coinTiers.push({ id: `coin_${Date.now()}`, minCoins: 1, maxCoins: 10, effectId: getFirstEffectId(), enabled: true });
  renderCoinTierTable();
  scheduleConfigAutoSave(150);
});
document.getElementById('btn-add-chatcmd')?.addEventListener('click', () => {
  collectAllConfiguratorTables();
  config.chatCommands.push({ command: '!aksi', cooldown: 10, effectId: getFirstEffectId(), enabled: true });
  renderChatCmdTable();
  scheduleConfigAutoSave(150);
});
document.getElementById('btn-add-donation')?.addEventListener('click', () => {
  collectAllConfiguratorTables();
  config.donationTiers.push({ label: 'Donasi Rp 10.000+', minAmount: 10000, effectId: getFirstEffectId(), enabled: true });
  renderDonationTable();
  scheduleConfigAutoSave(150);
});
document.getElementById('btn-add-event')?.addEventListener('click', () => {
  collectAllConfiguratorTables();
  config.socialEvents.push({ eventType: 'follow', effectId: getFirstEffectId(), enabled: true });
  renderEventRows();
  scheduleConfigAutoSave(150);
});
document.getElementById('btn-add-threshold')?.addEventListener('click', () => {
  collectAllConfiguratorTables();
  config.eventMappings.like.thresholds.push({ count: 100, effectId: getFirstEffectId(), enabled: true });
  renderLikeTable();
  scheduleConfigAutoSave(150);
});

function collectAllConfiguratorTables() {
  if (!config) return;
  collectGiftTableData();
  collectCoinTierData();
  collectChatCmdData();
  collectDonationData();
  collectEventRows();
  collectLikeTable();
}

// ─── Serialized Debounced Auto-Save Engine (Configurator & Queue) ───
let configAutoSaveTimer = null;
let configAutoSaveInFlight = false;
let configAutoSaveQueued = false;
let configAutoSaveDirty = false;
let configAutoSavePromise = null;

function cancelPendingConfigAutoSave() {
  if (configAutoSaveTimer) {
    clearTimeout(configAutoSaveTimer);
    configAutoSaveTimer = null;
  }
  configAutoSaveDirty = false;
  setConfigAutoSaveStatus('saved', '✓ Auto-Save Aktif');
}

function safeRenderConfigurator() {
  if (config && (configAutoSaveDirty || configAutoSaveTimer)) {
    collectAllConfiguratorTables();
  }
  renderConfigurator();
}

function setConfigAutoSaveStatus(state, label) {
  const pill = document.getElementById('config-autosave-status');
  if (!pill) return;
  pill.classList.remove('is-saving', 'is-saved', 'is-error');
  if (state === 'saving') pill.classList.add('is-saving');
  else if (state === 'error') pill.classList.add('is-error');
  else pill.classList.add('is-saved');
  pill.textContent = label;
}

function collectQueueSettingsIntoConfig() {
  if (!config) return;
  const qSizeEl = document.getElementById('queue-size');
  const qDelayEl = document.getElementById('queue-delay');
  const qDropEl = document.getElementById('queue-drop');
  if (!qSizeEl && !qDelayEl && !qDropEl) return;
  if (!config.queueSettings) config.queueSettings = {};
  if (qSizeEl) config.queueSettings.maxQueueSize = parseInt(qSizeEl.value, 10) || 100;
  if (qDelayEl) config.queueSettings.minDelayBetweenEffects = Math.max(0, parseInt(qDelayEl.value, 10) || 0);
  if (qDropEl) config.queueSettings.dropOnFull = qDropEl.value === 'true';
}

function scheduleConfigAutoSave(delayMs = 500) {
  if (!config) return;
  configAutoSaveDirty = true;
  setConfigAutoSaveStatus('saving', '⏳ Menyimpan...');
  if (configAutoSaveTimer) clearTimeout(configAutoSaveTimer);
  configAutoSaveTimer = setTimeout(() => {
    configAutoSaveTimer = null;
    flushConfigAutoSave({ showToast: false });
  }, delayMs);
}

async function flushConfigAutoSave({ showToast = false } = {}) {
  if (configAutoSaveTimer) {
    clearTimeout(configAutoSaveTimer);
    configAutoSaveTimer = null;
  }
  if (!config) return { success: false, error: 'Config belum dimuat' };

  if (configAutoSaveInFlight) {
    configAutoSaveQueued = true;
    await configAutoSavePromise;
    return { success: !configAutoSaveDirty };
  }

  configAutoSaveInFlight = true;
  let lastRes = { success: true };

  configAutoSavePromise = (async () => {
    try {
      do {
        configAutoSaveQueued = false;
        collectAllConfiguratorTables();
        collectQueueSettingsIntoConfig();
        setConfigAutoSaveStatus('saving', '⏳ Menyimpan...');
        const res = await api('PUT', '/api/config', config);
        lastRes = res || { success: false };
        if (res && res.success) {
          if (res.config) {
            config = res.config;
          }
          if (!configAutoSaveQueued) {
            configAutoSaveDirty = false;
            setConfigAutoSaveStatus('saved', '✓ Tersimpan otomatis');
          }
        } else {
          setConfigAutoSaveStatus('error', '⚠️ Gagal simpan');
          toast(res?.error || 'Gagal menyimpan konfigurasi', 'error');
        }
      } while (configAutoSaveQueued);

      if (showToast && lastRes?.success) {
        toast(`Preset "${config.activePresetId}" untuk ${config.activeGameId} berhasil disimpan!`, 'success');
      }
    } catch (err) {
      lastRes = { success: false, error: err.message };
      setConfigAutoSaveStatus('error', '⚠️ Gagal simpan');
      toast(err.message || 'Gagal menyimpan konfigurasi', 'error');
    } finally {
      configAutoSaveInFlight = false;
      configAutoSavePromise = null;
    }
  })();

  await configAutoSavePromise;
  return lastRes;
}

// Delegated auto-save listeners for all Configurator tables
(() => {
  const sections = document.querySelector('#tab-configurator .config-sections');
  if (!sections) return;
  const tableSelector = '#gift-rows, #coin-rows, #chatcmd-rows, #donation-rows, #event-rows, #like-rows';
  sections.addEventListener('change', (e) => {
    const target = e.target;
    if (!target?.closest(tableSelector)) return;
    if (target.matches('select, input[type="checkbox"]')) {
      scheduleConfigAutoSave(200);
    }
  });
  sections.addEventListener('input', (e) => {
    const target = e.target;
    if (!target?.closest(tableSelector)) return;
    if (target.matches('input[type="text"], input[type="number"], input:not([type]), textarea')) {
      scheduleConfigAutoSave(600);
    }
  });
})();

// Flush pending config edits when hiding/closing tab
function flushConfigKeepalive() {
  if (!config || (!configAutoSaveDirty && !configAutoSaveTimer)) return;
  if (configAutoSaveTimer) {
    clearTimeout(configAutoSaveTimer);
    configAutoSaveTimer = null;
  }
  collectAllConfiguratorTables();
  collectQueueSettingsIntoConfig();
  configAutoSaveDirty = false;
  try {
    fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
      keepalive: true
    }).catch(() => {});
  } catch {}
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushConfigKeepalive();
});
window.addEventListener('pagehide', flushConfigKeepalive);

document.getElementById('btn-save-config')?.addEventListener('click', () => {
  flushConfigAutoSave({ showToast: true });
});

function collectGiftTableData() {
  const rows = document.querySelectorAll('#gift-rows tr');
  const prevList = Array.isArray(config.giftMappings) ? config.giftMappings : [];
  config.giftMappings = [];
  rows.forEach((tr, i) => {
    const rowId = tr.dataset.rowId || '';
    const rowIdx = Number(tr.dataset.rowIdx);
    const prev = (rowId && prevList.find(p => p && p.id === rowId))
      || (Number.isInteger(rowIdx) && prevList[rowIdx])
      || {};
    const labelInput = tr.querySelector('input[data-field="label"]');
    const giftIdInput = tr.querySelector('input[data-field="giftId"]');
    const effectSelect = tr.querySelector('.tier-effect-select');
    const allowedRole = tr.querySelector('select[data-field="allowedRole"]')?.value || 'everyone';
    const allowedUsers = tr.querySelector('input[data-field="allowedUsers"]')?.value.trim() || '';
    const multiplyByRepeat = true;
    const soundId = tr.querySelector('select[data-field="soundId"]')?.value || '';
    const actionId = tr.querySelector('select[data-field="actionId"]')?.value || '';
    const rawScreen = tr.querySelector('select[data-field="overlayScreen"]')?.value;
    const parsedScreen = parseInt(rawScreen, 10);
    const overlayScreen = Number.isNaN(parsedScreen) ? 0 : parsedScreen;
    const spinWheel = tr.querySelector('input[data-field="spinWheel"]')?.checked ?? false;
    const enabled = tr.querySelector('input[data-field="enabled"]')?.checked ?? true;
    const rawGiftId = giftIdInput ? giftIdInput.value : '';
    const entry = {
      ...prev,
      id: rowId || `tier_${i + 1}`,
      label: labelInput ? labelInput.value : `Tier ${i + 1}`,
      giftId: rawGiftId && !isNaN(rawGiftId) ? Number(rawGiftId) : rawGiftId,
      effectId: effectSelect ? effectSelect.value : getFirstEffectId(),
      allowedRole,
      allowedUsers,
      multiplyByRepeat,
      soundId,
      actionId,
      overlayScreen,
      spinWheel,
      enabled
    };
    config.giftMappings.push(entry);
  });
}

function collectCoinTierData() {
  const rows = document.querySelectorAll('#coin-rows tr');
  const prevList = Array.isArray(config.coinTiers) ? config.coinTiers : [];
  config.coinTiers = [];
  rows.forEach((tr, i) => {
    const rowId = tr.dataset.rowId || '';
    const rowIdx = Number(tr.dataset.rowIdx);
    const prev = (rowId && prevList.find(p => p && p.id === rowId))
      || (Number.isInteger(rowIdx) && prevList[rowIdx])
      || {};
    const minCoins = Math.max(1, parseInt(tr.querySelector('input[data-field="minCoins"]')?.value, 10) || 1);
    const rawMax = parseInt(tr.querySelector('input[data-field="maxCoins"]')?.value, 10) || 99;
    const maxCoins = Math.max(minCoins, rawMax);
    const effectId = tr.querySelector('.tier-effect-select')?.value || getFirstEffectId();
    const soundId = tr.querySelector('select[data-field="soundId"]')?.value || '';
    const actionId = tr.querySelector('select[data-field="actionId"]')?.value || '';
    const rawScreen = tr.querySelector('select[data-field="overlayScreen"]')?.value;
    const parsedScreen = parseInt(rawScreen, 10);
    const overlayScreen = Number.isNaN(parsedScreen) ? 0 : parsedScreen;
    const spinWheel = tr.querySelector('input[data-field="spinWheel"]')?.checked ?? false;
    const enabled = tr.querySelector('input[data-field="enabled"]')?.checked ?? true;
    config.coinTiers.push({ ...prev, id: rowId || `coin_${i + 1}`, minCoins, maxCoins, effectId, soundId, actionId, overlayScreen, spinWheel, enabled });
  });
}

function collectChatCmdData() {
  const rows = document.querySelectorAll('#chatcmd-rows tr');
  const prevList = Array.isArray(config.chatCommands) ? config.chatCommands : [];
  config.chatCommands = [];
  rows.forEach((tr, i) => {
    const rowIdx = Number(tr.dataset.rowIdx);
    const prev = (Number.isInteger(rowIdx) && prevList[rowIdx]) || {};
    const command = tr.querySelector('input[data-field="command"]')?.value.trim() || '!aksi';
    const allowedRole = tr.querySelector('select[data-field="allowedRole"]')?.value || 'everyone';
    const allowedUsers = tr.querySelector('input[data-field="allowedUsers"]')?.value.trim() || '';
    const specificUsers = allowedUsers.split(',').map(s => s.trim()).filter(Boolean);
    const rawLv = parseInt(tr.querySelector('input[data-field="minGifterLevel"]')?.value, 10);
    const minGifterLevel = Number.isFinite(rawLv) ? Math.max(0, rawLv) : 1;
    const cooldown = Math.max(0, parseInt(tr.querySelector('input[data-field="cooldown"]')?.value, 10) || 0);
    const userCooldown = Math.max(0, parseInt(tr.querySelector('input[data-field="userCooldown"]')?.value, 10) || 0);
    const effectId = tr.querySelector('.tier-effect-select')?.value || getFirstEffectId();
    const enabled = tr.querySelector('input[data-field="enabled"]')?.checked ?? true;
    config.chatCommands.push({
      ...prev,
      command,
      allowedRole,
      allowedUsers,
      specificUsers,
      minGifterLevel,
      cooldown,
      userCooldown,
      effectId,
      enabled
    });
  });
}

function collectDonationData() {
  const rows = document.querySelectorAll('#donation-rows tr');
  config.donationTiers = [];
  rows.forEach(tr => {
    const label = tr.querySelector('input[data-field="label"]')?.value || 'Donasi';
    const minAmount = parseInt(tr.querySelector('input[data-field="minAmount"]')?.value) || 10000;
    const effectId = tr.querySelector('.tier-effect-select')?.value || getFirstEffectId();
    const enabled = tr.querySelector('input[type="checkbox"]')?.checked ?? true;
    config.donationTiers.push({ label, minAmount, effectId, enabled });
  });
}

function collectEventRows() {
  const rows = document.querySelectorAll('#event-rows tbody tr');
  const prevList = Array.isArray(config.socialEvents) ? config.socialEvents : [];
  config.socialEvents = [];
  rows.forEach((tr, i) => {
    const typeSelect = tr.querySelector('select[data-field="eventType"]');
    const effectSelect = tr.querySelector('.tier-effect-select');
    const enabled = tr.querySelector('input[type="checkbox"]')?.checked ?? true;
    if (typeSelect && effectSelect) {
      const prev = prevList[i] && prevList[i].eventType === typeSelect.value ? prevList[i] : {};
      config.socialEvents.push({
        ...prev,
        eventType: typeSelect.value,
        effectId: effectSelect.value,
        enabled
      });
    }
  });
  if (config.eventMappings && typeof config.eventMappings === 'object') {
    for (const [k, v] of Object.entries(config.eventMappings)) {
      if (k !== 'like' && v && typeof v === 'object' && 'enabled' in v) {
        v.enabled = false;
      }
    }
  }
}

function collectLikeTable() {
  const rows = document.querySelectorAll('#like-rows tr');
  if (!config.eventMappings) config.eventMappings = {};
  if (!config.eventMappings.like) config.eventMappings.like = { thresholds: [] };
  config.eventMappings.like.thresholds = [];
  rows.forEach(tr => {
    const count = parseInt(tr.querySelector('input[type="number"]')?.value) || 100;
    const effectId = tr.querySelector('.tier-effect-select')?.value || getFirstEffectId();
    const enabled = tr.querySelector('input[type="checkbox"]')?.checked ?? true;
    config.eventMappings.like.thresholds.push({ count, effectId, enabled });
  });
}

let isTestingEffect = false;
window.testEffect = async (effectId, source = 'test', chainActions = null) => {
  if (isTestingEffect) return;
  isTestingEffect = true;
  try {
    const res = await api('POST', '/api/test-effect', { effectId, user: 'dashboard-test', source, chainActions });
    if (res.success) {
      if (res.skipGameEffect) {
        toast(res.chainExecuted ? 'Testing Multi-Action (Tanpa Efek Game)!' : 'Efek Nonaktif — pilih Action/Sound/Wheel terlebih dahulu!', res.chainExecuted ? 'success' : 'info');
      } else {
        toast(`Testing: ${res.effectId || effectId} [${(res.driver || 'ws-mod').toUpperCase()}]${res.chainExecuted ? ' + Multi-Action' : ''}`, 'success');
      }
    } else {
      toast(res.error || 'Failed to test effect', 'error');
    }
  } catch (err) {
    toast(err.message || 'Failed to test effect', 'error');
  } finally {
    setTimeout(() => { isTestingEffect = false; }, 350);
  }
};

// ─── Effects Library (Filtered Strictly to Active Game) ───
function renderEffectsLib(filterCat = 'all') {
  currentEffectFilter = filterCat;
  if (!config) return;
  const grid = document.getElementById('effects-grid');
  if (!grid) return;
  grid.innerHTML = '';

  const catIcons = { camera: '📷', player: '🏃', minigame: '🎮', world: '🌍', visual: '✨', special: '⚡', system: '🛑', ui: '🖥️' };
  const activeId = config.activeGameId || appState.activeGameId || 'CarJunkyard';
  const activeGame = config.games?.[activeId] || Object.values(config.games || {})[0];

  if (!activeGame || !activeGame.effects) {
    grid.innerHTML = '<div class="feed-empty">Belum ada efek untuk game ini. Klik "+ Tambah Efek Baru".</div>';
    return;
  }

  for (const eff of Object.values(activeGame.effects)) {
    if (filterCat !== 'all' && eff.category !== filterCat) continue;
    const driver = eff.driver || activeGame.driver || 'ws-mod';
    const codeSnippet = eff.macro
      ? `Macro: ${eff.macro}`
      : eff.command
        ? `RCON: ${eff.command}`
        : `Mod ID: ${eff.id}`;

    const card = document.createElement('div');
    card.className = 'effect-card-item';
    card.innerHTML = `
      <div class="ec-top">
        <div class="ec-icon">${catIcons[eff.category] || '✨'}</div>
        <span class="driver-pill ${esc(driver)}">${esc(driver)}</span>
      </div>
      <div class="ec-name">${esc(eff.label)}</div>
      <div class="ec-desc">${esc(eff.description || '')}</div>
      <div class="ec-code">${esc(codeSnippet)}</div>
      <div class="ec-meta">
        <span class="ec-cat">${esc(eff.category || 'general')}</span>
        <span class="ec-dur">${eff.duration ? eff.duration + 'ms' : 'Instant'}</span>
      </div>
      <div class="ec-actions">
        <button type="button" class="btn-sm success" style="flex:1" onclick="testEffect('${esc(eff.id)}')">▶ Test Effect</button>
        <button type="button" class="btn-sm danger" title="Hapus Efek" onclick="deleteGameEffect('${esc(eff.id)}')">✕</button>
      </div>
    `;
    grid.appendChild(card);
  }

  document.querySelectorAll('.filter-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.cat === filterCat);
  });
}

window.deleteGameEffect = async (effectId) => {
  const activeId = config?.activeGameId || appState.activeGameId || 'CarJunkyard';
  if (!confirm(`Hapus efek "${effectId}" dari game ${activeId}?`)) return;
  const res = await api('DELETE', `/api/games/${encodeURIComponent(activeId)}/effects/${encodeURIComponent(effectId)}`);
  if (res.success) {
    config = res.config;
    games = res.games;
    renderGameSelector(games);
    renderEffectsLib(currentEffectFilter);
    renderConfigurator();
    toast(`Efek "${effectId}" dihapus.`, 'info');
  } else {
    toast(res.error || 'Gagal menghapus efek', 'error');
  }
};

document.querySelectorAll('.filter-btn').forEach(btn => {
  btn.addEventListener('click', () => renderEffectsLib(btn.dataset.cat));
});

// ─── Events Table ─────────────────────────────────────────
function isEventTypeVisible(type) {
  const chk = document.getElementById(`filter-${type}`);
  return chk ? chk.checked : true;
}

['gift', 'follow', 'subscribe', 'member', 'like', 'share', 'emote', 'chat', 'donation'].forEach(t => {
  document.getElementById(`filter-${t}`)?.addEventListener('change', renderEventsTable);
});

function renderEventsTable() {
  const tbody = document.getElementById('events-body');
  if (!tbody) return;
  tbody.innerHTML = '';
  events.filter(ev => isEventTypeVisible(ev.type)).slice(0, 100).forEach(ev => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td style="font-family:var(--font-mono);font-size:11px">${new Date(ev.time).toLocaleTimeString()}</td>
      <td><span class="type-badge ${esc(ev.type)}">${esc(ev.type)}</span></td>
      <td><strong>${esc(ev.user)}</strong></td>
      <td>${formatEventDetail(ev)}</td>
    `;
    tbody.appendChild(tr);
  });
}

function addEventRow(ev) {
  events.unshift(ev);
  if (events.length > 500) events.pop();
  if (!isEventTypeVisible(ev.type)) return;
  const tbody = document.getElementById('events-body');
  if (!tbody) return;
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td style="font-family:var(--font-mono);font-size:11px">${new Date(ev.time).toLocaleTimeString()}</td>
    <td><span class="type-badge ${esc(ev.type)}">${esc(ev.type)}</span></td>
    <td><strong>${esc(ev.user)}</strong></td>
    <td>${formatEventDetail(ev)}</td>
  `;
  tr.style.animation = 'slideIn 0.2s ease';
  tbody.insertBefore(tr, tbody.firstChild);
  if (tbody.children.length > 100) tbody.lastChild.remove();
}

function formatEventDetail(ev) {
  if (ev.type === 'gift') return `<span>${esc(ev.giftName)} · <strong>${ev.coins}💎</strong></span>`;
  if (ev.type === 'like') return `${ev.count} likes`;
  if (ev.type === 'chat') return `"${esc(ev.comment || '')}"`;
  if (ev.type === 'donation') return `Rp ${Number(ev.amount || 0).toLocaleString('id-ID')} (${esc(ev.platform || 'Donasi')})`;
  if (ev.type === 'subscribe') return 'Subscribed!';
  if (ev.type === 'emote') return `Emote ${esc(ev.emoteId || '')}`;
  if (ev.type === 'envelope') return `Angpao ${ev.coins || 0}💎`;
  if (ev.type === 'battle') return 'PK Battle!';
  return '—';
}

// ─── Settings & Drivers Tab ───────────────────────────────
function renderSettings() {
  const activeGame = getActiveGameObj();
  if (activeGame) {
    const methodEl = document.getElementById('driver-input-method');
    const procEl = document.getElementById('driver-target-process');
    if (methodEl) methodEl.value = activeGame.inputMethod || 'sendinput';
    if (procEl) procEl.value = activeGame.targetProcess || '';
  }

  const incomingUrlEl = document.getElementById('incoming-webhook-url');
  if (incomingUrlEl) {
    incomingUrlEl.value = `${getOverlayBaseOrigin()}/api/webhook/donation/saweria`;
  }

  const countLabel = document.getElementById('games-count-label');
  if (countLabel) countLabel.textContent = games.length;

  const gamesList = document.getElementById('settings-games');
  if (!gamesList) return;
  gamesList.innerHTML = '';
  games.forEach(g => {
    const div = document.createElement('div');
    div.style = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border:2px solid var(--line);border-radius:var(--radius);margin-bottom:8px;';
    const deleteBtn = g.id !== 'CarJunkyard'
      ? `<button type="button" class="btn-sm danger" onclick="removeCustomGame('${esc(g.id)}')">Hapus</button>`
      : '';
    div.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;">
        <span style="font-size:20px">${esc(g.icon)}</span>
        <div>
          <div style="font-weight:800;font-size:13px">${esc(g.name)}</div>
          <div style="font-size:11px;color:var(--text-muted);font-family:var(--font-mono)">ID: ${esc(g.id)} · Driver: ${esc(g.driver || 'ws-mod')}</div>
        </div>
      </div>
      <div style="display:flex;gap:6px;">
        <button type="button" class="btn-sm" onclick="selectActiveGame('${esc(g.id)}', 'default')">Pilih</button>
        ${deleteBtn}
      </div>
    `;
    gamesList.appendChild(div);
  });
}

window.removeCustomGame = async (gameId) => {
  if (!confirm(`Hapus game "${gameId}" beserta semua presetnya?`)) return;
  const res = await api('DELETE', `/api/games/${encodeURIComponent(gameId)}`);
  if (res.success) {
    config = res.config;
    games = res.games;
    renderGameSelector(games);
    renderSettings();
    renderConfigurator();
    toast(`Game "${gameId}" dihapus.`, 'info');
  } else {
    toast(res.error || 'Gagal menghapus game', 'error');
  }
};

document.getElementById('connection-mode-select')?.addEventListener('change', async (e) => {
  const mode = e.target.value;
  const res = await api('POST', '/api/connection-mode', { mode });
  if (res.success) {
    appState.connectionMode = mode;
    toast(`Mode Koneksi diubah ke: ${mode.toUpperCase()}`, 'success');
  }
});

document.getElementById('btn-scan-windows')?.addEventListener('click', async () => {
  const btn = document.getElementById('btn-scan-windows');
  btn.textContent = 'Scanning...';
  const windows = await api('GET', '/api/windows');
  btn.textContent = '🔄 Scan';
  const sel = document.getElementById('running-windows-select');
  if (Array.isArray(windows) && windows.length > 0) {
    sel.style.display = 'block';
    sel.innerHTML = `<option value="">-- Pilih Jendela Aplikasi yang Sedang Berjalan (${windows.length}) --</option>` +
      windows.map(w => `<option value="${esc(w.processName)}">${esc(w.processName)} — ${esc(w.windowTitle)}</option>`).join('');
    sel.onchange = () => {
      if (sel.value) document.getElementById('driver-target-process').value = sel.value;
    };
    toast(`Ditemukan ${windows.length} proses window aktif`, 'success');
  } else {
    toast('Tidak ada proses window yang terdeteksi', 'info');
  }
});

let driverAutoSaveTimer = null;
async function saveDriverSettings({ showToast = false } = {}) {
  const activeGame = getActiveGameObj();
  if (!activeGame) return;
  const inputMethod = document.getElementById('driver-input-method')?.value;
  const targetProcess = document.getElementById('driver-target-process')?.value.trim() || '';

  const res = await api('POST', '/api/games/create', {
    ...activeGame,
    inputMethod,
    targetProcess
  });
  if (res.success) {
    config = res.config;
    games = res.games;
    renderGameSelector(games);
    if (showToast) toast(`Pengaturan driver untuk ${activeGame.name} disimpan!`, 'success');
  }
}

document.getElementById('btn-save-driver-settings')?.addEventListener('click', () => saveDriverSettings({ showToast: true }));
document.getElementById('driver-input-method')?.addEventListener('change', () => saveDriverSettings({ showToast: false }));
['input', 'change'].forEach(ev => {
  document.getElementById('driver-target-process')?.addEventListener(ev, () => {
    if (driverAutoSaveTimer) clearTimeout(driverAutoSaveTimer);
    driverAutoSaveTimer = setTimeout(() => { driverAutoSaveTimer = null; saveDriverSettings({ showToast: false }); }, ev === 'change' ? 200 : 600);
  });
});

document.getElementById('btn-copy-webhook')?.addEventListener('click', () => {
  const val = document.getElementById('incoming-webhook-url').value;
  navigator.clipboard?.writeText(val);
  toast('URL Webhook disalin ke clipboard!', 'success');
});

document.getElementById('btn-show-key')?.addEventListener('click', () => {
  const inp = document.getElementById('api-key-input');
  inp.type = inp.type === 'password' ? 'text' : 'password';
});

async function saveApiKeySetting({ showToast = false } = {}) {
  const key = document.getElementById('api-key-input')?.value ?? '';
  await api('POST', '/api/apikey', { key });
  if (showToast) toast('Eulerstream API Key saved!', 'success');
}
document.getElementById('btn-save-key')?.addEventListener('click', () => saveApiKeySetting({ showToast: true }));
document.getElementById('api-key-input')?.addEventListener('change', () => saveApiKeySetting({ showToast: false }));

document.getElementById('btn-show-session')?.addEventListener('click', () => {
  const inp = document.getElementById('session-id-input');
  inp.type = inp.type === 'password' ? 'text' : 'password';
});

async function saveSessionIdSetting({ showToast = false } = {}) {
  const session = document.getElementById('session-id-input')?.value ?? '';
  await api('POST', '/api/sessionid', { session });
  if (showToast) toast('Session ID saved!', 'success');
}
document.getElementById('btn-save-session')?.addEventListener('click', () => saveSessionIdSetting({ showToast: true }));
document.getElementById('session-id-input')?.addEventListener('change', () => saveSessionIdSetting({ showToast: false }));

let webhookAutoSaveTimer = null;
async function saveWebhookSetting({ showToast = false } = {}) {
  const url = document.getElementById('webhook-url')?.value ?? '';
  const secret = document.getElementById('webhook-secret')?.value ?? '';
  await api('POST', '/api/webhook', { url, secret });
  if (showToast) toast('Outgoing Webhook saved!', 'success');
}
document.getElementById('btn-save-webhook')?.addEventListener('click', () => saveWebhookSetting({ showToast: true }));
['webhook-url', 'webhook-secret'].forEach(id => {
  ['input', 'change'].forEach(ev => {
    document.getElementById(id)?.addEventListener(ev, () => {
      if (webhookAutoSaveTimer) clearTimeout(webhookAutoSaveTimer);
      webhookAutoSaveTimer = setTimeout(() => { webhookAutoSaveTimer = null; saveWebhookSetting({ showToast: false }); }, ev === 'change' ? 200 : 600);
    });
  });
});

document.getElementById('btn-save-queue')?.addEventListener('click', async () => {
  const res = await flushConfigAutoSave({ showToast: false });
  if (res?.success) toast('Queue settings saved!', 'success');
});
['queue-size', 'queue-delay', 'queue-drop'].forEach(id => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('change', () => scheduleConfigAutoSave(200));
  if (el.tagName === 'INPUT') el.addEventListener('input', () => scheduleConfigAutoSave(450));
});

// ─── Batch A: Free Indonesian TTS & Soundboard ────────────
const dashTtsQueue = [];
let isPlayingDashTts = false;
let currentDashboardTtsAudio = null;

let dashTtsPlaybackGen = 0;
const dashTtsPreloadMap = new Map();

function preloadDashTtsUrl(url) {
  if (!url) return;
  if (dashTtsPreloadMap.has(url)) return;
  while (dashTtsPreloadMap.size >= 6) {
    const oldestKey = dashTtsPreloadMap.keys().next().value;
    if (!oldestKey) break;
    dashTtsPreloadMap.delete(oldestKey);
  }
  try {
    const a = new Audio();
    a.preload = 'auto';
    a.src = url;
    a.load();
    dashTtsPreloadMap.set(url, a);
  } catch {}
}

function handleDashboardTtsSpeak(payload) {
  if (!payload || !payload.text) return;
  const playLocal = document.getElementById('tts-play-in-dashboard')?.checked ?? true;
  if (!playLocal) return;

  const maxQueue = Math.max(1, Number(payload.maxQueueLength) || 10);
  while (dashTtsQueue.length >= maxQueue) {
    dashTtsQueue.shift();
  }
  dashTtsQueue.push(payload);
  if (isPlayingDashTts) {
    const firstUrl = (Array.isArray(payload.audioUrls) && payload.audioUrls[0]) || payload.audioUrl;
    if (firstUrl) preloadDashTtsUrl(firstUrl);
  }
  processDashboardTtsQueue();
}

function processDashboardTtsQueue() {
  if (isPlayingDashTts || dashTtsQueue.length === 0) return;
  const payload = dashTtsQueue.shift();
  const myGen = dashTtsPlaybackGen;
  isPlayingDashTts = true;

  const urls = Array.isArray(payload.audioUrls) && payload.audioUrls.length > 0
    ? payload.audioUrls
    : (payload.audioUrl ? [payload.audioUrl] : []);
  const rawVol = Number(payload.volume ?? 0.9);
  const normVol = Math.max(0, Math.min(1, rawVol > 1 ? rawVol / 100 : rawVol));
  const playbackRate = Math.max(0.5, Math.min(2.0, Number(payload.rate ?? payload.speed ?? 1.0)));

  const finish = () => {
    if (myGen !== dashTtsPlaybackGen) return;
    currentDashboardTtsAudio = null;
    isPlayingDashTts = false;
    setTimeout(() => {
      if (myGen === dashTtsPlaybackGen) processDashboardTtsQueue();
    }, 30);
  };

  const fallbackSpeech = (textToSpeak) => {
    if (myGen !== dashTtsPlaybackGen) return;
    if ('speechSynthesis' in window && textToSpeak) {
      try {
        const u = new SpeechSynthesisUtterance(textToSpeak);
        u.lang = payload.speechLang || payload.lang || 'id-ID';
        u.rate = playbackRate;
        u.pitch = Number(payload.pitch || 1.0);
        u.volume = normVol;
        u.onend = finish;
        u.onerror = finish;
        window.speechSynthesis.speak(u);
        return;
      } catch {}
    }
    finish();
  };

  if (urls.length === 0) {
    fallbackSpeech(payload.text);
    return;
  }

  let chunkIdx = 0;
  const playNextChunk = () => {
    if (myGen !== dashTtsPlaybackGen) return;
    if (chunkIdx >= urls.length) {
      finish();
      return;
    }
    if (chunkIdx + 1 < urls.length) {
      preloadDashTtsUrl(urls[chunkIdx + 1]);
    }
    const url = urls[chunkIdx];
    let audio = dashTtsPreloadMap.get(url);
    if (audio) {
      dashTtsPreloadMap.delete(url);
    } else {
      audio = new Audio(url);
      audio.preload = 'auto';
    }
    audio.volume = normVol;
    audio.playbackRate = playbackRate;
    currentDashboardTtsAudio = audio;

    let settled = false;
    let startWatchdog = null;
    let maxCapTimer = null;
    const clearTimers = () => {
      if (startWatchdog) { clearTimeout(startWatchdog); startWatchdog = null; }
      if (maxCapTimer) { clearTimeout(maxCapTimer); maxCapTimer = null; }
    };
    const onDone = () => {
      if (settled || myGen !== dashTtsPlaybackGen) return;
      settled = true;
      clearTimers();
      chunkIdx++;
      playNextChunk();
    };
    const onErr = () => {
      if (settled || myGen !== dashTtsPlaybackGen) return;
      settled = true;
      clearTimers();
      try { audio.pause(); } catch {}
      const remainingText = Array.isArray(payload.chunks) && payload.chunks.length > chunkIdx
        ? payload.chunks.slice(chunkIdx).join(' ')
        : payload.text;
      fallbackSpeech(remainingText);
    };

    startWatchdog = setTimeout(onErr, 15000);
    maxCapTimer = setTimeout(onDone, 45000);
    audio.onplaying = () => {
      if (startWatchdog) { clearTimeout(startWatchdog); startWatchdog = null; }
    };
    audio.onended = onDone;
    audio.onerror = onErr;
    audio.play().catch(onErr);
  };

  playNextChunk();
}

const dashboardSoundAudios = new Set();

function stopDashboardTts() {
  dashTtsPlaybackGen++;
  dashTtsQueue.length = 0;
  dashTtsPreloadMap.clear();
  isPlayingDashTts = false;
  if (currentDashboardTtsAudio) {
    try { currentDashboardTtsAudio.pause(); } catch {}
    currentDashboardTtsAudio = null;
  }
  for (const a of dashboardSoundAudios) {
    try { a.pause(); } catch {}
  }
  dashboardSoundAudios.clear();
  if ('speechSynthesis' in window) {
    try { window.speechSynthesis.cancel(); } catch {}
  }
}

function handleDashboardSoundPlay(payload) {
  const src = payload?.file || payload?.url;
  if (!src) return;
  const playLocal = document.getElementById('tts-play-in-dashboard')?.checked ?? true;
  if (!playLocal) return;
  if (!payload.overlap) {
    for (const a of dashboardSoundAudios) {
      try { a.pause(); } catch {}
    }
    dashboardSoundAudios.clear();
  }
  const rawVol = Number(payload.volume ?? 0.85);
  const audio = new Audio(src);
  audio.volume = Math.max(0, Math.min(1, rawVol > 1 ? rawVol / 100 : rawVol));
  dashboardSoundAudios.add(audio);
  const cleanup = () => dashboardSoundAudios.delete(audio);
  audio.addEventListener('ended', cleanup, { once: true });
  audio.addEventListener('error', cleanup, { once: true });
  audio.play().catch(cleanup);
}

function renderTtsTab() {
  if (!ttsSoundConfig) return;
  const tts = ttsSoundConfig.tts || {};
  const sb = ttsSoundConfig.soundboard || {};

  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el && document.activeElement !== el) el.value = v;
  };
  const setChk = (id, v) => {
    const el = document.getElementById(id);
    if (el && document.activeElement !== el) el.checked = Boolean(v);
  };

  // Populate Edge Neural Voice options from backend catalog
  const voiceSel = document.getElementById('tts-edge-voice-select');
  if (voiceSel) {
    const curVoice = tts.edgeVoice || '';
    const voicesList = Array.isArray(ttsVoices) ? ttsVoices : [];
    const expectedHtml = `<option value="">✨ Otomatis Ikuti Bahasa Utama</option>` +
      voicesList.map(v => `<option value="${esc(v.id)}">${esc(v.name)} (${esc(v.lang)} · ${esc(v.gender || 'Neutral')})</option>`).join('');
    if (voiceSel.innerHTML !== expectedHtml) {
      voiceSel.innerHTML = expectedHtml;
    }
    if (document.activeElement !== voiceSel) voiceSel.value = curVoice;
  }

  const rawVol = Number(tts.volume ?? 0.9);
  const volPct = rawVol <= 1 ? Math.round(rawVol * 100) : Math.round(rawVol);
  const rateVal = tts.rate ?? tts.speed ?? 1.0;
  const usersStr = tts.allowedUsers || (Array.isArray(tts.specificUsers) ? tts.specificUsers.join(', ') : '');
  const cdSec = tts.cooldownSec ?? tts.userCooldownSec ?? 3;
  const minLevel = tts.minGifterLevel ?? tts.minGifterCoins ?? 1;
  const readChatEnabled = tts.readChat !== false && tts.chatMode !== 'off';

  setVal('tts-enabled-select', tts.enabled !== false ? 'true' : 'false');
  setVal('tts-engine-select', tts.engine || 'auto');
  setVal('tts-lang-select', tts.lang || 'id-ID');
  setChk('tts-random-voice', tts.randomVoice);
  setVal('tts-max-queue', tts.maxQueueLength || 10);
  setVal('tts-volume-range', volPct);
  setVal('tts-speed-range', rateVal);
  const volLabel = document.getElementById('tts-vol-val');
  if (volLabel) volLabel.textContent = volPct;
  const spdLabel = document.getElementById('tts-speed-val');
  if (spdLabel) spdLabel.textContent = rateVal;

  setVal('tts-role-select', tts.allowedRole || 'everyone');
  setVal('tts-prefix-input', tts.chatMode === 'all' ? '' : (tts.chatCommand || tts.commentPrefix || '!tts'));
  setVal('tts-specific-users', usersStr);
  setVal('tts-min-coins', minLevel);
  setVal('tts-cooldown-sec', cdSec);
  setChk('tts-read-chat', readChatEnabled);
  setChk('tts-read-gift', tts.readGifts !== false);
  setChk('tts-read-donation', tts.readDonations !== false);
  setChk('tts-include-username', Boolean(tts.includeUsername));
  setVal('tts-template-gift', tts.giftTemplate || 'Terima kasih atas {repeatcount} {giftname}!');
  setVal('tts-badwords', (tts.badwords || []).join(', '));

  const grid = document.getElementById('soundboard-grid');
  if (grid) {
    grid.innerHTML = '';
    (sb.items || []).forEach(item => {
      const div = document.createElement('div');
      div.className = 'sound-card';
      const rawName = String(item.name || item.id || '');
      const iconStr = String(item.icon || '').trim();
      const displayName = (iconStr && !rawName.startsWith(iconStr)) ? `${iconStr} ${rawName}` : rawName;
      if (typeof item.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(item.color.trim())) {
        div.style.borderTop = `4px solid ${item.color.trim()}`;
      }
      div.innerHTML = `
        <div class="sound-card-title">${esc(displayName)}</div>
        <div class="sound-card-actions">
          <button type="button" class="btn-sm success" style="flex:1" onclick="playSoundItem('${esc(item.id)}')">▶ Play</button>
          <button type="button" class="btn-sm danger" onclick="deleteSoundItem('${esc(item.id)}')">✕</button>
        </div>
      `;
      grid.appendChild(div);
    });
  }
}

async function refreshTtsLogs() {
  const listEl = document.getElementById('tts-logs-list');
  if (!listEl) return;
  try {
    const logs = await api('GET', '/api/tts/logs');
    if (!Array.isArray(logs) || logs.length === 0) {
      listEl.innerHTML = '<div class="form-hint">Belum ada riwayat TTS pada sesi ini.</div>';
      return;
    }
    listEl.innerHTML = logs.slice(0, 50).map(l => `
      <div class="tts-log-item">
        <div class="tts-log-info">
          <div class="action-card-title">
            <span>@${esc(l.user || 'Anon')}</span>
            <span class="badge-pill">${esc((l.engine || 'auto').toUpperCase())}</span>
            <span class="action-card-meta">${esc(l.voice || l.lang || '-')} · ${new Date(l.time || Date.now()).toLocaleTimeString()}</span>
          </div>
          <div style="font-size:12px;">"${esc(l.text || '')}"</div>
        </div>
        <span class="badge-pill" style="background:${l.status === 'failed' ? '#ff7675' : '#55efc4'}">${esc(l.status || 'ok')}</span>
      </div>
    `).join('');
  } catch {}
}

document.getElementById('btn-tts-logs-refresh')?.addEventListener('click', refreshTtsLogs);
document.getElementById('btn-tts-logs-clear')?.addEventListener('click', async () => {
  await api('DELETE', '/api/tts/logs');
  await refreshTtsLogs();
  toast('Riwayat log TTS dihapus.', 'info');
});

document.getElementById('tts-volume-range')?.addEventListener('input', (e) => {
  const el = document.getElementById('tts-vol-val');
  if (el) el.textContent = e.target.value;
});
document.getElementById('tts-speed-range')?.addEventListener('input', (e) => {
  const el = document.getElementById('tts-speed-val');
  if (el) el.textContent = e.target.value;
});

let ttsAutoSaveTimer = null;
async function saveTtsSettings({ showToast = false } = {}) {
  const readChat = document.getElementById('tts-read-chat')?.checked ?? true;
  const prefixRaw = document.getElementById('tts-prefix-input')?.value.trim() || '';
  const specUsers = (document.getElementById('tts-specific-users')?.value || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  const badwords = (document.getElementById('tts-badwords')?.value || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  const volPct = Number(document.getElementById('tts-volume-range')?.value ?? 90);
  const rateVal = Number(document.getElementById('tts-speed-range')?.value ?? 1.0);
  const minLevel = Number(document.getElementById('tts-min-coins')?.value ?? 1);
  const cdSec = Number(document.getElementById('tts-cooldown-sec')?.value ?? 3);

  const payload = {
    tts: {
      enabled: document.getElementById('tts-enabled-select')?.value === 'true',
      engine: document.getElementById('tts-engine-select')?.value || 'auto',
      lang: document.getElementById('tts-lang-select')?.value || 'id-ID',
      edgeVoice: document.getElementById('tts-edge-voice-select')?.value || '',
      randomVoice: document.getElementById('tts-random-voice')?.checked ?? false,
      maxQueueLength: Math.max(1, Math.min(100, Number(document.getElementById('tts-max-queue')?.value ?? 10))),
      volume: Math.min(1, Math.max(0, volPct / 100)),
      rate: rateVal,
      speed: rateVal,
      allowedRole: document.getElementById('tts-role-select')?.value || 'everyone',
      allowedUsers: specUsers.join(', '),
      specificUsers: specUsers,
      minGifterLevel: minLevel,
      cooldownSec: cdSec,
      userCooldownSec: cdSec,
      readChat,
      chatMode: !readChat ? 'off' : (prefixRaw ? 'command' : 'all'),
      chatCommand: prefixRaw || '!tts',
      readGifts: document.getElementById('tts-read-gift')?.checked ?? true,
      readDonations: document.getElementById('tts-read-donation')?.checked ?? true,
      includeUsername: Boolean(document.getElementById('tts-include-username')?.checked),
      giftTemplate: document.getElementById('tts-template-gift')?.value || '',
      badwords
    }
  };
  const res = await api('PUT', '/api/tts-sound/config', payload);
  if (res.success) {
    ttsSoundConfig = res.config;
    if (showToast) toast('Pengaturan TTS diperbarui!', 'success');
  }
}

function scheduleTtsAutoSave(delayMs = 450) {
  if (ttsAutoSaveTimer) clearTimeout(ttsAutoSaveTimer);
  ttsAutoSaveTimer = setTimeout(() => {
    ttsAutoSaveTimer = null;
    saveTtsSettings({ showToast: false });
  }, delayMs);
}

document.getElementById('btn-tts-save')?.addEventListener('click', () => {
  if (ttsAutoSaveTimer) { clearTimeout(ttsAutoSaveTimer); ttsAutoSaveTimer = null; }
  saveTtsSettings({ showToast: true });
});

[
  'tts-enabled-select', 'tts-engine-select', 'tts-lang-select', 'tts-edge-voice-select',
  'tts-random-voice', 'tts-max-queue', 'tts-volume-range', 'tts-speed-range',
  'tts-role-select', 'tts-prefix-input', 'tts-specific-users', 'tts-min-coins',
  'tts-cooldown-sec', 'tts-read-chat', 'tts-read-gift', 'tts-read-donation',
  'tts-include-username', 'tts-template-gift', 'tts-badwords'
].forEach(id => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('change', () => scheduleTtsAutoSave(200));
  if (el.matches('input[type="text"], input[type="number"], input[type="range"], input:not([type]), textarea')) {
    el.addEventListener('input', () => scheduleTtsAutoSave(450));
  }
});

document.getElementById('btn-tts-test')?.addEventListener('click', async () => {
  const text = document.getElementById('tts-test-input')?.value.trim() || 'Halo streamer Agiva!';
  const lang = document.getElementById('tts-lang-select')?.value || 'id-ID';
  const voice = document.getElementById('tts-edge-voice-select')?.value || '';
  const engine = document.getElementById('tts-engine-select')?.value || 'auto';
  await api('POST', '/api/tts/speak', { text, lang, voice, engine, user: 'Dashboard-Test' });
  toast('Memutar suara TTS...', 'success');
  setTimeout(refreshTtsLogs, 500);
});

document.getElementById('btn-tts-skip')?.addEventListener('click', async () => {
  stopDashboardTts();
  await api('POST', '/api/tts/skip');
  toast('Suara TTS di-skip!', 'info');
});

window.playSoundItem = async (id) => {
  const res = await api('POST', '/api/soundboard/play', { id });
  if (!res.success) toast(res.error || 'Gagal memutar suara', 'error');
};

window.deleteSoundItem = async (id) => {
  const res = await api('DELETE', `/api/soundboard/${encodeURIComponent(id)}`);
  if (res.success) {
    ttsSoundConfig = await api('GET', '/api/tts-sound/config');
    renderTtsTab();
    toast('Efek suara dihapus', 'info');
  }
};

// ─── Soundboard Manual Upload & Web Audio Crop / Trim ─────
const soundCropState = {
  file: null,
  audioBuffer: null,
  audioCtx: null,
  previewSource: null,
  previewRaf: null,
  previewStartAt: 0,
  previewOffsetSec: 0,
  playheadSec: null,
  duration: 0,
  startSec: 0,
  endSec: 0,
  peaks: [],
  dragTarget: null,
  decodeFailed: false,
  decodeSeq: 0,
  isDecoding: false
};

function cancelCropDecode() {
  soundCropState.decodeSeq++;
  soundCropState.isDecoding = false;
}

function stopCropPreview() {
  if (soundCropState.previewRaf) {
    cancelAnimationFrame(soundCropState.previewRaf);
    soundCropState.previewRaf = null;
  }
  if (soundCropState.previewSource) {
    try {
      soundCropState.previewSource.onended = null;
      soundCropState.previewSource.stop();
      soundCropState.previewSource.disconnect();
    } catch {}
    soundCropState.previewSource = null;
  }
  soundCropState.playheadSec = null;
  if (soundCropState.audioBuffer) drawCropWaveform();
}

function getSoundCropContext() {
  if (!soundCropState.audioCtx || soundCropState.audioCtx.state === 'closed') {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    soundCropState.audioCtx = new AudioCtx();
  }
  return soundCropState.audioCtx;
}

function computeWaveformPeaks(audioBuffer, bars = 140) {
  const len = audioBuffer.length;
  const chCount = audioBuffer.numberOfChannels;
  const step = Math.max(1, Math.floor(len / bars));
  const peaks = new Array(bars).fill(0);
  for (let b = 0; b < bars; b++) {
    const start = b * step;
    const end = Math.min(len, start + step);
    let maxVal = 0;
    for (let c = 0; c < chCount; c++) {
      const data = audioBuffer.getChannelData(c);
      for (let i = start; i < end; i++) {
        const v = Math.abs(data[i]);
        if (v > maxVal) maxVal = v;
      }
    }
    peaks[b] = maxVal;
  }
  const peakMax = Math.max(0.01, ...peaks);
  return peaks.map(p => p / peakMax);
}

function drawCropWaveform() {
  const canvas = document.getElementById('sc-waveform');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, w, h);

  const dur = Math.max(0.01, soundCropState.duration);
  const xStart = (soundCropState.startSec / dur) * w;
  const xEnd = (soundCropState.endSec / dur) * w;

  // Highlight selected region
  ctx.fillStyle = 'rgba(34, 197, 94, 0.16)';
  ctx.fillRect(xStart, 0, Math.max(1, xEnd - xStart), h);

  // Waveform bars
  const peaks = soundCropState.peaks;
  if (peaks.length > 0) {
    const barW = w / peaks.length;
    for (let i = 0; i < peaks.length; i++) {
      const bx = i * barW;
      const mid = bx + barW / 2;
      const inSelection = mid >= xStart && mid <= xEnd;
      const bh = Math.max(4, peaks[i] * (h - 14));
      ctx.fillStyle = inSelection ? '#38bdf8' : 'rgba(148, 163, 184, 0.35)';
      ctx.fillRect(bx + 1, (h - bh) / 2, Math.max(1.5, barW - 2), bh);
    }
  }

  // Dim excluded areas
  ctx.fillStyle = 'rgba(2, 6, 23, 0.52)';
  if (xStart > 0) ctx.fillRect(0, 0, xStart, h);
  if (xEnd < w) ctx.fillRect(xEnd, 0, w - xEnd, h);

  // Start / End handles
  ctx.fillStyle = '#22c55e';
  ctx.fillRect(Math.max(0, xStart - 2), 0, 4, h);
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(Math.min(w - 4, xEnd - 2), 0, 4, h);

  // Live playhead
  if (soundCropState.playheadSec !== null) {
    const xp = (soundCropState.playheadSec / dur) * w;
    ctx.fillStyle = '#facc15';
    ctx.fillRect(xp - 1, 0, 2, h);
  }
}

function syncCropInputs(skipInputId = null) {
  const dur = Math.max(0.05, soundCropState.duration);
  const startSec = Math.max(0, Math.min(dur - 0.05, soundCropState.startSec));
  const endSec = Math.max(startSec + 0.05, Math.min(dur, soundCropState.endSec));
  soundCropState.startSec = Number(startSec.toFixed(2));
  soundCropState.endSec = Number(endSec.toFixed(2));

  const sRange = document.getElementById('sc-start-range');
  const sNum = document.getElementById('sc-start-sec');
  const eRange = document.getElementById('sc-end-range');
  const eNum = document.getElementById('sc-end-sec');
  const maxStr = dur.toFixed(2);
  if (sRange) { sRange.max = maxStr; sRange.value = String(soundCropState.startSec); }
  if (sNum) {
    sNum.max = maxStr;
    if (skipInputId !== 'sc-start-sec') sNum.value = String(soundCropState.startSec);
  }
  if (eRange) { eRange.max = maxStr; eRange.value = String(soundCropState.endSec); }
  if (eNum) {
    eNum.max = maxStr;
    if (skipInputId !== 'sc-end-sec') eNum.value = String(soundCropState.endSec);
  }

  const info = document.getElementById('sc-duration-info');
  if (info) {
    const selLen = Math.max(0, soundCropState.endSec - soundCropState.startSec);
    info.textContent = `Total: ${dur.toFixed(2)} dtk · Pilihan: ${soundCropState.startSec.toFixed(2)}s – ${soundCropState.endSec.toFixed(2)}s (${selLen.toFixed(2)} dtk)`;
  }
  drawCropWaveform();
}

function setCropRange(startSec, endSec) {
  stopCropPreview();
  soundCropState.startSec = Number(startSec) || 0;
  soundCropState.endSec = Number(endSec) || soundCropState.duration;
  syncCropInputs();
}

function encodeMonoPcm16Wav(channelSlices, sampleRate) {
  const numSamples = channelSlices.length > 0 ? channelSlices[0].length : 0;
  const chCount = Math.max(1, channelSlices.length);
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    let sum = 0;
    for (let c = 0; c < chCount; c++) sum += channelSlices[c][i] || 0;
    const sample = Math.max(-1, Math.min(1, sum / chCount));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7FFF, true);
    offset += 2;
  }
  return new Uint8Array(buffer);
}

function uint8ToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function encodeCroppedWavBase64(audioBuffer, startSec, endSec) {
  const srcRate = audioBuffer.sampleRate;
  const startSample = Math.max(0, Math.min(audioBuffer.length - 1, Math.floor(startSec * srcRate)));
  const endSample = Math.max(startSample + 1, Math.min(audioBuffer.length, Math.floor(endSec * srcRate)));
  const srcLen = endSample - startSample;

  const candidateRates = [...new Set([Math.min(srcRate, 44100), 22050, 16000, 11025, 8000].filter(r => r <= srcRate))];
  let targetRate = candidateRates[candidateRates.length - 1];
  for (const r of candidateRates) {
    const estBytes = 44 + Math.ceil((srcLen / srcRate) * r) * 2;
    if (estBytes <= 7.8 * 1024 * 1024) {
      targetRate = r;
      break;
    }
  }
  const finalEstBytes = 44 + Math.ceil((srcLen / srcRate) * targetRate) * 2;
  if (finalEstBytes > 7.9 * 1024 * 1024) {
    throw new Error('Durasi crop terlalu panjang (melebihi batas 8 MB). Silakan potong durasi lebih pendek.');
  }

  const ratio = srcRate / targetRate;
  const outLen = Math.max(1, Math.floor(srcLen / ratio));
  const channelSlices = [];
  for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
    const ch = audioBuffer.getChannelData(c);
    if (ratio === 1) {
      channelSlices.push(ch.subarray(startSample, endSample));
    } else {
      const resampled = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const idx = startSample + Math.min(srcLen - 1, Math.floor(i * ratio));
        resampled[i] = ch[idx];
      }
      channelSlices.push(resampled);
    }
  }
  const wavBytes = encodeMonoPcm16Wav(channelSlices, Math.round(targetRate));
  return `data:audio/wav;base64,${uint8ToBase64(wavBytes)}`;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Gagal membaca file audio'));
    reader.readAsDataURL(file);
  });
}

function startCropPreview() {
  if (!soundCropState.audioBuffer) return;
  stopCropPreview();
  const ctx = getSoundCropContext();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});

  const start = Math.max(0, soundCropState.startSec);
  const dur = Math.max(0.05, soundCropState.endSec - start);
  const src = ctx.createBufferSource();
  src.buffer = soundCropState.audioBuffer;
  src.connect(ctx.destination);
  soundCropState.previewSource = src;
  soundCropState.previewStartAt = ctx.currentTime;
  soundCropState.previewOffsetSec = start;
  soundCropState.playheadSec = start;

  src.onended = () => {
    if (soundCropState.previewSource === src) {
      stopCropPreview();
    }
  };
  src.start(0, start, dur);

  const tick = () => {
    if (!soundCropState.previewSource) return;
    const elapsed = ctx.currentTime - soundCropState.previewStartAt;
    soundCropState.playheadSec = Math.min(soundCropState.endSec, soundCropState.previewOffsetSec + elapsed);
    drawCropWaveform();
    soundCropState.previewRaf = requestAnimationFrame(tick);
  };
  soundCropState.previewRaf = requestAnimationFrame(tick);
}

async function openSoundCropModal(file) {
  stopCropPreview();
  const seq = ++soundCropState.decodeSeq;
  soundCropState.file = file;
  soundCropState.audioBuffer = null;
  soundCropState.peaks = [];
  soundCropState.decodeFailed = false;
  soundCropState.isDecoding = true;
  soundCropState.duration = 0;
  soundCropState.startSec = 0;
  soundCropState.endSec = 0;

  const baseName = file.name.replace(/\.[^.]+$/, '');
  const nameInp = document.getElementById('sc-name');
  const iconInp = document.getElementById('sc-icon');
  const colorInp = document.getElementById('sc-color');
  const warnEl = document.getElementById('sc-long-warning');
  const noteEl = document.getElementById('sc-decode-note');
  const controlsEl = document.getElementById('sc-crop-controls');
  const infoEl = document.getElementById('sc-duration-info');
  const saveBtn = document.getElementById('sc-btn-save');
  const previewBtn = document.getElementById('sc-btn-preview');
  if (nameInp) nameInp.value = baseName;
  if (iconInp) iconInp.value = '🔊';
  if (colorInp) colorInp.value = '#6366f1';
  if (warnEl) warnEl.style.display = 'none';
  if (noteEl) noteEl.style.display = 'none';
  if (controlsEl) controlsEl.style.display = 'block';
  if (infoEl) infoEl.textContent = 'Mendekode file audio...';
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = '⏳ Memuat audio...'; }
  if (previewBtn) previewBtn.disabled = true;

  openModal('modal-sound-crop');

  try {
    const arr = await file.arrayBuffer();
    if (seq !== soundCropState.decodeSeq) return;
    const ctx = getSoundCropContext();
    const decoded = await ctx.decodeAudioData(arr.slice(0));
    if (seq !== soundCropState.decodeSeq) return;
    soundCropState.isDecoding = false;
    soundCropState.audioBuffer = decoded;
    soundCropState.duration = decoded.duration;
    soundCropState.peaks = computeWaveformPeaks(decoded, 140);
    if (decoded.duration > 10) {
      soundCropState.startSec = 0;
      soundCropState.endSec = 10;
      if (warnEl) warnEl.style.display = 'block';
    } else {
      soundCropState.startSec = 0;
      soundCropState.endSec = decoded.duration;
      if (warnEl) warnEl.style.display = 'none';
    }
    if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = '💾 Simpan ke Soundboard'; }
    if (previewBtn) previewBtn.disabled = false;
    syncCropInputs();
  } catch {
    if (seq !== soundCropState.decodeSeq) return;
    soundCropState.isDecoding = false;
    soundCropState.decodeFailed = true;
    soundCropState.duration = 0;
    if (controlsEl) controlsEl.style.display = 'none';
    if (noteEl) noteEl.style.display = 'block';
    if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = '💾 Simpan ke Soundboard'; }
    if (previewBtn) previewBtn.disabled = true;
  }
}

document.getElementById('soundboard-upload-input')?.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  openSoundCropModal(file);
});

document.getElementById('sc-start-range')?.addEventListener('input', (e) => {
  const val = Number(e.target.value);
  if (!Number.isFinite(val)) return;
  stopCropPreview();
  soundCropState.startSec = val;
  if (soundCropState.endSec < val + 0.05) {
    soundCropState.endSec = Math.min(soundCropState.duration, val + 0.05);
  }
  syncCropInputs();
});

document.getElementById('sc-end-range')?.addEventListener('input', (e) => {
  const val = Number(e.target.value);
  if (!Number.isFinite(val)) return;
  stopCropPreview();
  soundCropState.endSec = val;
  if (soundCropState.startSec > val - 0.05) {
    soundCropState.startSec = Math.max(0, val - 0.05);
  }
  syncCropInputs();
});

document.getElementById('sc-start-sec')?.addEventListener('input', (e) => {
  if (e.target.value.trim() === '') return;
  const val = parseFloat(e.target.value);
  if (!Number.isFinite(val)) return;
  stopCropPreview();
  soundCropState.startSec = val;
  if (soundCropState.endSec < val + 0.05) {
    soundCropState.endSec = Math.min(soundCropState.duration, val + 0.05);
  }
  syncCropInputs('sc-start-sec');
});
['change', 'blur'].forEach(evName => {
  document.getElementById('sc-start-sec')?.addEventListener(evName, () => syncCropInputs());
});

document.getElementById('sc-end-sec')?.addEventListener('input', (e) => {
  if (e.target.value.trim() === '') return;
  const val = parseFloat(e.target.value);
  if (!Number.isFinite(val)) return;
  stopCropPreview();
  soundCropState.endSec = val;
  if (soundCropState.startSec > val - 0.05) {
    soundCropState.startSec = Math.max(0, val - 0.05);
  }
  syncCropInputs('sc-end-sec');
});
['change', 'blur'].forEach(evName => {
  document.getElementById('sc-end-sec')?.addEventListener(evName, () => syncCropInputs());
});

document.getElementById('sc-quick-3')?.addEventListener('click', () => setCropRange(0, Math.min(3, soundCropState.duration)));
document.getElementById('sc-quick-5')?.addEventListener('click', () => setCropRange(0, Math.min(5, soundCropState.duration)));
document.getElementById('sc-quick-10')?.addEventListener('click', () => setCropRange(0, Math.min(10, soundCropState.duration)));
document.getElementById('sc-quick-full')?.addEventListener('click', () => setCropRange(0, soundCropState.duration));
document.getElementById('sc-btn-preview')?.addEventListener('click', startCropPreview);
document.getElementById('sc-btn-stop')?.addEventListener('click', stopCropPreview);

(() => {
  const canvas = document.getElementById('sc-waveform');
  if (!canvas) return;
  const secFromEvent = (ev) => {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
    return ratio * soundCropState.duration;
  };
  canvas.addEventListener('pointerdown', (ev) => {
    if (!soundCropState.audioBuffer) return;
    stopCropPreview();
    const t = secFromEvent(ev);
    const dStart = Math.abs(t - soundCropState.startSec);
    const dEnd = Math.abs(t - soundCropState.endSec);
    soundCropState.dragTarget = dStart <= dEnd ? 'start' : 'end';
    canvas.setPointerCapture?.(ev.pointerId);
    if (soundCropState.dragTarget === 'start') soundCropState.startSec = t;
    else soundCropState.endSec = t;
    syncCropInputs();
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!soundCropState.dragTarget || !soundCropState.audioBuffer) return;
    const t = secFromEvent(ev);
    if (soundCropState.dragTarget === 'start') {
      soundCropState.startSec = Math.min(t, soundCropState.endSec - 0.05);
    } else {
      soundCropState.endSec = Math.max(t, soundCropState.startSec + 0.05);
    }
    syncCropInputs();
  });
  const endDrag = () => { soundCropState.dragTarget = null; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
})();

document.getElementById('sc-btn-save')?.addEventListener('click', async () => {
  const file = soundCropState.file;
  if (!file || soundCropState.isDecoding) return;
  stopCropPreview();
  const btn = document.getElementById('sc-btn-save');
  if (btn) { btn.disabled = true; btn.textContent = 'Menyimpan...'; }

  try {
    const baseName = file.name.replace(/\.[^.]+$/, '');
    const name = document.getElementById('sc-name')?.value.trim() || baseName;
    const icon = document.getElementById('sc-icon')?.value.trim() || '🔊';
    const color = document.getElementById('sc-color')?.value || '#6366f1';

    let uploadFilename = file.name;
    let dataBase64 = '';
    let finalDuration = soundCropState.duration;

    const isUncropped = soundCropState.decodeFailed || !soundCropState.audioBuffer ||
      (soundCropState.startSec <= 0.02 && soundCropState.endSec >= soundCropState.duration - 0.02);
    const origExt = (file.name.match(/\.[^.]+$/)?.[0] || '').toLowerCase();
    const serverAllowedOrig = ['.mp3', '.wav', '.ogg', '.webm'].includes(origExt);

    if (isUncropped && serverAllowedOrig && file.size <= 8 * 1024 * 1024) {
      dataBase64 = await readFileAsDataUrl(file);
    } else if (soundCropState.audioBuffer) {
      finalDuration = Math.max(0.05, soundCropState.endSec - soundCropState.startSec);
      dataBase64 = encodeCroppedWavBase64(soundCropState.audioBuffer, soundCropState.startSec, soundCropState.endSec);
      uploadFilename = `${baseName}_crop.wav`;
    } else if (!serverAllowedOrig) {
      throw new Error('Format audio tidak didukung. Gunakan file .mp3, .wav, .ogg, atau .webm.');
    } else {
      throw new Error('Ukuran file audio melebihi batas 8 MB dan tidak dapat di-crop di browser.');
    }

    const res = await api('POST', '/api/soundboard/upload', {
      name,
      icon,
      color,
      filename: uploadFilename,
      dataBase64
    });
    if (res.success) {
      ttsSoundConfig = await api('GET', '/api/tts-sound/config');
      renderTtsTab();
      closeModal('modal-sound-crop');
      const durNote = finalDuration > 0 ? ` (${finalDuration.toFixed(1)} dtk)` : '';
      toast(`Sound "${res.item.name}" berhasil ditambahkan${durNote}!`, 'success');
    } else {
      toast(res.error || 'Gagal upload audio', 'error');
    }
  } catch (err) {
    toast(err.message || 'Gagal memproses audio', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '💾 Simpan ke Soundboard'; }
  }
});

// ─── Batch B: Stream Widgets & Multi-Screen Overlay ───────
function getActiveCreatorRelaySlug() {
  const lan = integrationsState?.lanRemote || {};
  const rel = integrationsState?.relayStatus || {};
  const raw = lan.creatorSlug || rel.creatorSlug || appState?.currentUsername || lan.fallbackCreatorSlug || 'creator';
  return String(raw || 'creator')
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9_.-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'creator';
}

function getOverlayBaseOrigin() {
  const lan = integrationsState?.lanRemote;
  const pub = String(lan?.publicDomain || '').trim().replace(/\/+$/, '');
  if (lan?.usePublicDomainForCopy !== false && pub) {
    if (lan?.relayEnabled !== false) {
      return `${pub}/c/${encodeURIComponent(getActiveCreatorRelaySlug())}`;
    }
    return pub;
  }
  return location.origin;
}

document.querySelectorAll('[data-copy-overlay]').forEach(btn => {
  btn.addEventListener('click', () => {
    const pathPart = btn.dataset.copyOverlay;
    const fullUrl = `${getOverlayBaseOrigin()}${pathPart}`;
    navigator.clipboard?.writeText(fullUrl);
    toast(`Disalin: ${fullUrl}`, 'success');
  });
});

function updateTimerPreviewOnly(remSec, isRun) {
  const rem = Math.max(0, Number(remSec ?? 0));
  const h = String(Math.floor(rem / 3600)).padStart(2, '0');
  const m = String(Math.floor((rem % 3600) / 60)).padStart(2, '0');
  const s = String(rem % 60).padStart(2, '0');
  const timerPreview = document.getElementById('widget-timer-preview');
  if (timerPreview) timerPreview.textContent = `${h}:${m}:${s} ${isRun ? '🟢' : '⏸️'}`;
}

function setWidgetInputIfIdle(id, val, force = false) {
  const el = document.getElementById(id);
  if (!el) return;
  if (!force && document.activeElement === el) return;
  el.value = val ?? '';
}

function setWidgetCheckIfIdle(id, val, force = false) {
  const el = document.getElementById(id);
  if (!el) return;
  if (!force && document.activeElement === el) return;
  el.checked = Boolean(val);
}

function populateSelectOptionsPreservingValue(selectEl, optionsHtml, selectedValue, force = false) {
  if (!selectEl) return;
  if (selectEl.innerHTML !== optionsHtml) {
    selectEl.innerHTML = optionsHtml;
  }
  if (force || document.activeElement !== selectEl) {
    selectEl.value = selectedValue || '';
  }
}

function buildWheelSegRowHtml(seg = {}, idx = 0) {
  const effOpts = getEffectOptions();
  const actList = actionsData?.actions || [];
  const defColors = ['#ff6b35', '#ef4444', '#3b82f6', '#a855f7', '#10b981', '#eab308'];
  const color = seg.color || defColors[idx % defColors.length];
  return `
    <div class="wheel-seg-row" data-seg-id="${esc(seg.id || `seg_${idx + 1}`)}">
      <input type="color" class="wheel-seg-color" data-wfield="color" value="${esc(color)}" title="Warna Segmen">
      <input type="text" class="form-input" data-wfield="label" value="${esc(seg.label || '')}" placeholder="Label Hadiah" style="flex:2; min-width:110px;">
      <input type="number" class="form-input" data-wfield="weight" value="${Number(seg.weight) || 10}" min="1" max="100" title="Bobot Probabilitas (%)" style="width:68px;">
      <select class="form-input" data-wfield="effectId" title="Efek Game" style="flex:1; min-width:105px;">
        <option value="">-- Efek Game --</option>
        ${effOpts.map(o => `<option value="${esc(o.id)}" ${o.id === seg.effectId ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
      </select>
      <select class="form-input" data-wfield="actionId" title="Action" style="flex:1; min-width:105px;">
        <option value="">-- Action --</option>
        ${actList.map(a => `<option value="${esc(a.id)}" ${a.id === seg.actionId ? 'selected' : ''}>⚡ ${esc(a.name)}</option>`).join('')}
      </select>
      <button type="button" class="btn-sm danger btn-wheel-del-seg" title="Hapus Segmen">✕</button>
    </div>
  `;
}

function renderWheelEditor(wheelObj, force = false) {
  if (!wheelObj) return;
  setWidgetInputIfIdle('wheel-title-input', wheelObj.title || '🎡 RODA GACHA STREAMER', force);
  setWidgetCheckIfIdle('wheel-auto-trigger', wheelObj.autoTriggerEffect !== false, force);

  const editor = document.getElementById('wheel-segments-editor');
  if (!editor) return;
  if (wheelEditorDirty && !force) return;

  const segs = Array.isArray(wheelObj.segments) ? wheelObj.segments : [];
  editor.innerHTML = segs.slice(0, 24).map((seg, idx) => buildWheelSegRowHtml(seg, idx)).join('');
}

function syncGoalFormFromState(force = false) {
  if (!widgetState?.goals) return;
  const type = document.getElementById('goal-type-select')?.value || 'coins';
  const g = widgetState.goals[type] || widgetState.goals.coins || {};

  const badge = document.getElementById('goal-current-progress');
  if (badge) {
    badge.textContent = `${Number(g.current || 0).toLocaleString('id-ID')} / ${Number(g.target || 0).toLocaleString('id-ID')}`;
  }

  const effOptsHtml = '<option value="">-- Tanpa Efek Otomatis --</option>' +
    getEffectOptions().map(o => `<option value="${esc(o.id)}">${esc(o.label)} (${esc(o.id)})</option>`).join('');
  populateSelectOptionsPreservingValue(document.getElementById('goal-reward-effect'), effOptsHtml, g.rewardEffectId || '', force);

  if (force || !widgetsFormHydrated) {
    setWidgetInputIfIdle('goal-coins-title', g.title || 'Target Goal', force);
    setWidgetInputIfIdle('goal-coins-target', g.target ?? 100, force);
    setWidgetCheckIfIdle('goal-auto-scale', g.autoScale !== false, force);
    const remMins = g.deadlineAt > Date.now() ? Math.ceil((g.deadlineAt - Date.now()) / 60000) : 0;
    setWidgetInputIfIdle('goal-countdown-mins', remMins, force);
  }
}

function syncThemeFormFromState(force = false) {
  const th = widgetState?.theme;
  if (!th) return;
  if (!force && widgetsFormHydrated) return;
  setWidgetInputIfIdle('theme-pack-select', th.pack || 'default', force);
  setWidgetInputIfIdle('theme-font-family', th.fontFamily || 'Inter', force);
  setWidgetInputIfIdle('theme-font-scale', th.fontSizeScale ?? 1.0, force);
  setWidgetInputIfIdle('theme-text-color', th.textColor || '#f8fafc', force);
  setWidgetInputIfIdle('theme-accent-color', th.accentColor || '#6366f1', force);
  setWidgetInputIfIdle('theme-bg-color', th.bgColor || '#0b0f19', force);
  setWidgetInputIfIdle('theme-bg-opacity', th.bgOpacity ?? 0.9, force);
  setWidgetInputIfIdle('theme-border-radius', th.borderRadius ?? 16, force);
  setWidgetInputIfIdle('theme-animation', th.animation || 'pop', force);
  setWidgetInputIfIdle('theme-custom-css', th.customCss || '', force);
}

function syncScreenFormFromState(force = false) {
  const sid = document.getElementById('screen-config-select')?.value || '1';
  const sc = widgetState?.screens?.[sid];
  if (!sc) return;
  if (!force && widgetsFormHydrated) return;
  setWidgetInputIfIdle('screen-pos-select', sc.position || 'center', force);
  setWidgetInputIfIdle('screen-duration-ms', sc.defaultDurationMs ?? 4000, force);
  setWidgetInputIfIdle('screen-max-queue', sc.maxQueueLength ?? 10, force);
}

function renderWidgetsTab(forceForm = false) {
  if (!widgetState) return;
  const timer = widgetState.timer || widgetState.subathonTimer || {};
  const isRun = Boolean(timer.isRunning ?? timer.running);
  updateTimerPreviewOnly(timer.remainingSec ?? timer.remainingSeconds ?? 0, isRun);

  const wl = widgetState.counter || widgetState.winLose || { wins: 0, loses: 0 };
  const wlPrev = document.getElementById('winlose-preview');
  if (wlPrev) wlPrev.textContent = `WIN ${wl.wins || 0} - ${wl.loses ?? wl.losses ?? 0} LOSE`;

  const gw = widgetState.giveaway || {};
  const entries = gw.participants || gw.entries || [];
  const gwCount = document.getElementById('giveaway-count-label');
  if (gwCount) gwCount.textContent = `${entries.length} Peserta`;
  const gwKw = document.getElementById('giveaway-kw-preview');
  if (gwKw) gwKw.textContent = gw.keyword || '!ikut';
  const gwWin = document.getElementById('giveaway-winner-banner');
  if (gwWin) {
    gwWin.textContent = gw.winner ? `🎉 Pemenang Terakhir: @${gw.winner.nickname || gw.winner.user}` : '';
  }

  // Action & Effect dropdowns inside Timer widget
  const actOptsHtml = '<option value="">-- Tanpa Action --</option>' +
    (actionsData?.actions || []).map(a => `<option value="${esc(a.id)}">⚡ ${esc(a.name)}</option>`).join('');
  const effOptsHtml = '<option value="">-- Tanpa Efek Game --</option>' +
    getEffectOptions().map(o => `<option value="${esc(o.id)}">${esc(o.label)} (${esc(o.id)})</option>`).join('');
  populateSelectOptionsPreservingValue(document.getElementById('timer-end-action'), actOptsHtml, timer.endActionId || '', forceForm || !widgetsFormHydrated);
  populateSelectOptionsPreservingValue(document.getElementById('timer-end-effect'), effOptsHtml, timer.endEffectId || '', forceForm || !widgetsFormHydrated);

  if (forceForm || !widgetsFormHydrated) {
    const auto = timer.autoAdd || {};
    setWidgetInputIfIdle('timer-title-input', timer.title || 'SUBATHON TIMER', forceForm);
    setWidgetInputIfIdle('timer-sec-per-coin', auto.secPerCoin ?? 2, forceForm);
    setWidgetInputIfIdle('timer-sec-per-100likes', auto.secPer100Likes ?? 5, forceForm);
    setWidgetInputIfIdle('timer-sec-per-follow', auto.secPerFollow ?? 10, forceForm);
    setWidgetInputIfIdle('timer-sec-per-sub', auto.secPerSub ?? 60, forceForm);
    setWidgetInputIfIdle('timer-sec-per-chat', auto.secPerChat ?? 0, forceForm);
    setWidgetInputIfIdle('timer-sec-per-10kidr', auto.secPer10kIdr ?? 60, forceForm);
    setWidgetInputIfIdle('timer-boost-mult', timer.boostMultiplier ?? 2, forceForm);
    setWidgetCheckIfIdle('timer-boost-enabled', timer.boostEnabled, forceForm);
    setWidgetCheckIfIdle('timer-random-enabled', timer.randomBonusEnabled, forceForm);
    setWidgetCheckIfIdle('timer-hide-zero', timer.hideWhenZero, forceForm);
  }

  renderWheelEditor(widgetState.wheel || widgetState.spinWheel, forceForm || !widgetsFormHydrated);
  syncGoalFormFromState(forceForm);
  syncThemeFormFromState(forceForm);
  syncScreenFormFromState(forceForm);
  if (typeof syncMiniGamesUi === 'function') syncMiniGamesUi(forceForm || !miniGamesHydrated);
  widgetsFormHydrated = true;
}

document.getElementById('wheel-segments-editor')?.addEventListener('input', () => {
  wheelEditorDirty = true;
});
document.getElementById('wheel-segments-editor')?.addEventListener('change', () => {
  wheelEditorDirty = true;
});
document.getElementById('wheel-segments-editor')?.addEventListener('click', (e) => {
  const delBtn = e.target.closest('.btn-wheel-del-seg');
  if (!delBtn) return;
  const row = delBtn.closest('.wheel-seg-row');
  if (row) {
    row.remove();
    wheelEditorDirty = true;
  }
});

document.getElementById('btn-wheel-add-seg')?.addEventListener('click', () => {
  const editor = document.getElementById('wheel-segments-editor');
  if (!editor) return;
  const count = editor.querySelectorAll('.wheel-seg-row').length;
  if (count >= 24) return toast('Maksimal 24 segmen Spin Wheel!', 'error');
  editor.insertAdjacentHTML('beforeend', buildWheelSegRowHtml({ label: `Hadiah ${count + 1}`, weight: 10 }, count));
  wheelEditorDirty = true;
});

document.getElementById('btn-timer-start')?.addEventListener('click', () => api('POST', '/api/widgets/timer', { action: 'start' }));
document.getElementById('btn-timer-pause')?.addEventListener('click', () => api('POST', '/api/widgets/timer', { action: 'pause' }));
document.getElementById('btn-timer-add60')?.addEventListener('click', () => api('POST', '/api/widgets/timer', { action: 'add', seconds: 60 }));
document.getElementById('btn-timer-add300')?.addEventListener('click', () => api('POST', '/api/widgets/timer', { action: 'add', seconds: 300 }));
document.getElementById('btn-timer-reset')?.addEventListener('click', () => api('POST', '/api/widgets/timer', { action: 'reset', seconds: 3600 }));
document.getElementById('btn-timer-save')?.addEventListener('click', async () => {
  const title = document.getElementById('timer-title-input')?.value || 'SUBATHON TIMER';
  const payload = {
    action: 'config',
    title,
    boostEnabled: document.getElementById('timer-boost-enabled')?.checked ?? false,
    boostMultiplier: Math.max(1, Number(document.getElementById('timer-boost-mult')?.value ?? 2)),
    randomBonusEnabled: document.getElementById('timer-random-enabled')?.checked ?? false,
    hideWhenZero: document.getElementById('timer-hide-zero')?.checked ?? false,
    endActionId: document.getElementById('timer-end-action')?.value || '',
    endEffectId: document.getElementById('timer-end-effect')?.value || '',
    autoAdd: {
      enabled: true,
      secPerCoin: Number(document.getElementById('timer-sec-per-coin')?.value ?? 2),
      secPer100Likes: Number(document.getElementById('timer-sec-per-100likes')?.value ?? 5),
      secPerFollow: Number(document.getElementById('timer-sec-per-follow')?.value ?? 10),
      secPerSub: Number(document.getElementById('timer-sec-per-sub')?.value ?? 60),
      secPerChat: Number(document.getElementById('timer-sec-per-chat')?.value ?? 0),
      secPer10kIdr: Number(document.getElementById('timer-sec-per-10kidr')?.value ?? 60)
    }
  };
  const res = await api('POST', '/api/widgets/timer', payload);
  if (res.timer && widgetState) widgetState.timer = res.timer;
  toast('Konfigurasi Subathon Timer disimpan!', 'success');
});

document.getElementById('btn-wheel-spin')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/wheel/spin', { triggeredBy: 'Streamer' });
  if (res.success && res.result?.winner) {
    toast(`🎡 Roda Berputar! Hasil: ${res.result.winner.label}`, 'success');
  }
});

document.getElementById('btn-wheel-save')?.addEventListener('click', async () => {
  const editor = document.getElementById('wheel-segments-editor');
  const rows = editor ? Array.from(editor.querySelectorAll('.wheel-seg-row')) : [];
  const segments = rows.slice(0, 24).map((row, idx) => {
    const label = row.querySelector('[data-wfield="label"]')?.value.trim();
    if (!label) return null;
    return {
      id: row.dataset.segId || `seg_${idx + 1}`,
      label,
      color: row.querySelector('[data-wfield="color"]')?.value || '#ff6b35',
      weight: Math.max(1, Number(row.querySelector('[data-wfield="weight"]')?.value) || 10),
      effectId: row.querySelector('[data-wfield="effectId"]')?.value || '',
      actionId: row.querySelector('[data-wfield="actionId"]')?.value || ''
    };
  }).filter(Boolean);
  const title = document.getElementById('wheel-title-input')?.value.trim() || '🎡 RODA GACHA STREAMER';
  const autoTriggerEffect = document.getElementById('wheel-auto-trigger')?.checked ?? true;
  const res = await api('PUT', '/api/widgets/wheel', { title, autoTriggerEffect, segments });
  if (res.wheel && widgetState) widgetState.wheel = res.wheel;
  wheelEditorDirty = false;
  toast(`Disimpan ${segments.length} segmen Spin Wheel!`, 'success');
});

document.getElementById('goal-type-select')?.addEventListener('change', () => {
  syncGoalFormFromState(true);
});

document.getElementById('btn-copy-selected-goal')?.addEventListener('click', () => {
  const type = document.getElementById('goal-type-select')?.value || 'coins';
  const fullUrl = `${getOverlayBaseOrigin()}/overlay?widget=goal&type=${encodeURIComponent(type)}`;
  navigator.clipboard?.writeText(fullUrl);
  toast(`Disalin URL Goal "${type}": ${fullUrl}`, 'success');
});

document.getElementById('btn-goal-save')?.addEventListener('click', async () => {
  const type = document.getElementById('goal-type-select')?.value || 'coins';
  const title = document.getElementById('goal-coins-title')?.value || 'Target Goal';
  const target = Number(document.getElementById('goal-coins-target')?.value || 100);
  const autoScale = document.getElementById('goal-auto-scale')?.checked ?? true;
  const rewardEffectId = document.getElementById('goal-reward-effect')?.value || '';
  const countdownMinutes = Number(document.getElementById('goal-countdown-mins')?.value || 0);
  const res = await api('POST', '/api/widgets/goals', { type, title, target, autoScale, rewardEffectId, countdownMinutes });
  if (res.goal && widgetState?.goals) widgetState.goals[type] = res.goal;
  syncGoalFormFromState(true);
  toast(`Goal "${type}" diperbarui!`, 'success');
});

document.getElementById('btn-goal-reset')?.addEventListener('click', async () => {
  const type = document.getElementById('goal-type-select')?.value || 'coins';
  const res = await api('POST', '/api/widgets/goals', { type, reset: true });
  if (res.goal && widgetState?.goals) widgetState.goals[type] = res.goal;
  syncGoalFormFromState(true);
  toast(`Progress Goal "${type}" di-reset ke 0!`, 'info');
});

document.getElementById('btn-theme-save')?.addEventListener('click', async () => {
  const payload = {
    pack: document.getElementById('theme-pack-select')?.value || 'default',
    fontFamily: document.getElementById('theme-font-family')?.value || 'Inter',
    fontSizeScale: Number(document.getElementById('theme-font-scale')?.value ?? 1.0),
    textColor: document.getElementById('theme-text-color')?.value || '#f8fafc',
    accentColor: document.getElementById('theme-accent-color')?.value || '#6366f1',
    bgColor: document.getElementById('theme-bg-color')?.value || '#0b0f19',
    bgOpacity: Number(document.getElementById('theme-bg-opacity')?.value ?? 0.9),
    borderRadius: Number(document.getElementById('theme-border-radius')?.value ?? 16),
    animation: document.getElementById('theme-animation')?.value || 'pop',
    customCss: document.getElementById('theme-custom-css')?.value || ''
  };
  const res = await api('POST', '/api/widgets/theme', payload);
  if (res.theme && widgetState) widgetState.theme = res.theme;
  toast('Tema Overlay Live diterapkan ke semua Browser Source!', 'success');
});

document.getElementById('screen-config-select')?.addEventListener('change', () => {
  syncScreenFormFromState(true);
});

let screenAutoSaveTimer = null;
async function saveScreenConfig({ showToast = false } = {}) {
  const id = document.getElementById('screen-config-select')?.value || '1';
  const payload = {
    position: document.getElementById('screen-pos-select')?.value || 'center',
    defaultDurationMs: Math.max(500, Number(document.getElementById('screen-duration-ms')?.value ?? 4000)),
    maxQueueLength: Math.max(1, Number(document.getElementById('screen-max-queue')?.value ?? 10))
  };
  const res = await api('POST', `/api/widgets/screen/${encodeURIComponent(id)}`, payload);
  if (res.screen && widgetState?.screens) widgetState.screens[id] = res.screen;
  if (showToast) toast(`Konfigurasi Screen ${id} disimpan!`, 'success');
}

document.getElementById('btn-screen-save')?.addEventListener('click', () => {
  if (screenAutoSaveTimer) { clearTimeout(screenAutoSaveTimer); screenAutoSaveTimer = null; }
  saveScreenConfig({ showToast: true });
});

['screen-pos-select', 'screen-duration-ms', 'screen-max-queue'].forEach(id => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('change', () => {
    if (screenAutoSaveTimer) clearTimeout(screenAutoSaveTimer);
    screenAutoSaveTimer = setTimeout(() => { screenAutoSaveTimer = null; saveScreenConfig({ showToast: false }); }, 200);
  });
  if (el.tagName === 'INPUT') {
    el.addEventListener('input', () => {
      if (screenAutoSaveTimer) clearTimeout(screenAutoSaveTimer);
      screenAutoSaveTimer = setTimeout(() => { screenAutoSaveTimer = null; saveScreenConfig({ showToast: false }); }, 500);
    });
  }
});

document.getElementById('btn-win-plus')?.addEventListener('click', () => api('POST', '/api/widgets/winlose', { action: 'add_win' }));
document.getElementById('btn-win-minus')?.addEventListener('click', () => api('POST', '/api/widgets/winlose', { action: 'sub_win' }));
document.getElementById('btn-lose-plus')?.addEventListener('click', () => api('POST', '/api/widgets/winlose', { action: 'add_loss' }));
document.getElementById('btn-lose-minus')?.addEventListener('click', () => api('POST', '/api/widgets/winlose', { action: 'sub_loss' }));
document.getElementById('btn-winlose-reset')?.addEventListener('click', () => api('POST', '/api/widgets/winlose', { action: 'reset' }));

document.getElementById('btn-poll-start')?.addEventListener('click', async () => {
  const question = document.getElementById('poll-question-input')?.value || 'Vote Sekarang!';
  const options = (document.getElementById('poll-options-input')?.value || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  await api('POST', '/api/widgets/poll', { action: 'start', question, options });
  toast('Live Voting Poll dimulai!', 'success');
});
document.getElementById('btn-poll-stop')?.addEventListener('click', async () => {
  await api('POST', '/api/widgets/poll', { action: 'stop' });
  toast('Poll ditutup.', 'info');
});

document.getElementById('btn-giveaway-open')?.addEventListener('click', async () => {
  const keyword = document.getElementById('giveaway-keyword-input')?.value.trim() || '!ikut';
  await api('POST', '/api/widgets/giveaway', { action: 'open', keyword });
  toast(`Pendaftaran Giveaway dibuka (Ketik ${keyword} di chat)!`, 'success');
});
document.getElementById('btn-giveaway-draw')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/giveaway', { action: 'draw' });
  if (res.winner) {
    toast(`🎉 Pemenang Giveaway: @${res.winner.nickname || res.winner.user}!`, 'success');
  } else {
    toast('Belum ada peserta giveaway yang terdaftar.', 'error');
  }
});
document.getElementById('btn-giveaway-clear')?.addEventListener('click', () => api('POST', '/api/widgets/giveaway', { action: 'clear' }));

// ─── Batch C: Ports (On/Off), Donations, OBS, HUD & Analytics ──
function renderCompatPorts() {
  if (!compatPortsStatus) return;
  const masterChk = document.getElementById('compat-enabled-master');
  if (masterChk) masterChk.checked = Boolean(compatPortsStatus.enabled);
  const badge = document.getElementById('compat-master-badge');
  if (badge) {
    badge.textContent = compatPortsStatus.enabled ? 'ACTIVE' : 'OFF';
    badge.style.background = compatPortsStatus.enabled ? '#55efc4' : '#dfe6e9';
  }
  const ports = compatPortsStatus.ports || {};
  ['wsRaw62024', 'wsSocket62025', 'httpApi62030', 'wsTikFinity21213'].forEach(key => {
    const p = ports[key];
    if (!p) return;
    const chk = document.getElementById(`compat-port-${p.port}`);
    if (chk) chk.checked = Boolean(p.enabled);
    const st = document.getElementById(`port-status-${p.port}`);
    if (st) {
      st.textContent = p.listening
        ? `🟢 Listening di 127.0.0.1:${p.port} (${p.clients || 0} client)`
        : (p.lastError ? `🔴 Error: ${p.lastError}` : '⚪ Nonaktif (Off)');
    }
  });
}

let compatAutoSaveTimer = null;
async function saveCompatPortsSettings({ showToast = false } = {}) {
  const enabled = document.getElementById('compat-enabled-master')?.checked ?? true;
  const ports = {
    wsRaw62024: { enabled: document.getElementById('compat-port-62024')?.checked ?? true },
    wsSocket62025: { enabled: document.getElementById('compat-port-62025')?.checked ?? true },
    httpApi62030: { enabled: document.getElementById('compat-port-62030')?.checked ?? true },
    wsTikFinity21213: { enabled: document.getElementById('compat-port-21213')?.checked ?? true }
  };
  const res = await api('PUT', '/api/compat-ports', { enabled, ports });
  if (res.success) {
    compatPortsStatus = res.status;
    renderCompatPorts();
    if (showToast) toast('Status Port Kompatibilitas (:62024/:62025/:62030/:21213) berhasil diperbarui!', 'success');
  }
}
document.getElementById('btn-save-compat-ports')?.addEventListener('click', () => {
  if (compatAutoSaveTimer) { clearTimeout(compatAutoSaveTimer); compatAutoSaveTimer = null; }
  saveCompatPortsSettings({ showToast: true });
});
['compat-enabled-master', 'compat-port-62024', 'compat-port-62025', 'compat-port-62030', 'compat-port-21213'].forEach(id => {
  document.getElementById(id)?.addEventListener('change', () => {
    if (compatAutoSaveTimer) clearTimeout(compatAutoSaveTimer);
    compatAutoSaveTimer = setTimeout(() => { compatAutoSaveTimer = null; saveCompatPortsSettings({ showToast: false }); }, 250);
  });
});

function updateSaweriaBadge(saw) {
  const badge = document.getElementById('saweria-socket-badge');
  if (!badge) return;
  const st = String(saw?.status || (saw?.connected ? 'connected' : (saw?.enabled ? 'connecting' : 'disconnected'))).toUpperCase();
  badge.textContent = st === 'DISCONNECTED' && !saw?.enabled ? 'OFF' : st;
  badge.style.background = st === 'CONNECTED' ? '#55efc4' : (st === 'ERROR' ? '#ff7675' : '#dfe6e9');
}

let donationAutoSaveTimer = null;
async function saveDonationSettings({ showToast = false } = {}) {
  const idrPerCoin = Number(document.getElementById('donation-idr-per-coin')?.value || 250);
  const saweriaEnabled = document.getElementById('saweria-enabled-select')?.value === 'true';
  const streamKey = document.getElementById('saweria-stream-key')?.value.trim() || '';
  const res = await api('PUT', '/api/donations/config', {
    idrPerCoin,
    platforms: {
      saweria: { enabled: saweriaEnabled, streamKey }
    }
  });
  if (res.success) {
    const saw = res.status?.platforms?.saweria || res.status?.saweria;
    updateSaweriaBadge(saw);
    if (showToast) toast('Konfigurasi Direct Donation & Kurs Koin disimpan!', 'success');
  }
}
document.getElementById('btn-save-donation-config')?.addEventListener('click', () => {
  if (donationAutoSaveTimer) { clearTimeout(donationAutoSaveTimer); donationAutoSaveTimer = null; }
  saveDonationSettings({ showToast: true });
});
['donation-idr-per-coin', 'saweria-enabled-select', 'saweria-stream-key'].forEach(id => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('change', () => {
    if (donationAutoSaveTimer) clearTimeout(donationAutoSaveTimer);
    donationAutoSaveTimer = setTimeout(() => { donationAutoSaveTimer = null; saveDonationSettings({ showToast: false }); }, 250);
  });
  if (el.tagName === 'INPUT') {
    el.addEventListener('input', () => {
      if (donationAutoSaveTimer) clearTimeout(donationAutoSaveTimer);
      donationAutoSaveTimer = setTimeout(() => { donationAutoSaveTimer = null; saveDonationSettings({ showToast: false }); }, 500);
    });
  }
});

document.getElementById('btn-test-donation')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/donations/test', {
    platform: 'saweria',
    user: 'Sultan_Saweria',
    amount: 25000,
    message: 'Semangat terus bang live streamingnya!'
  });
  if (res.success) {
    toast(`Simulasi Saweria Rp 25.000 → Otomatis Konversi ${res.donation?.coinsEquivalent || 100} Koin!`, 'success');
  }
});

function renderObsStatus(st) {
  if (!st) return;
  const badge = document.getElementById('obs-status-badge');
  const isConn = Boolean(st.isConnected ?? st.connected);
  obsResources = {
    connected: isConn,
    currentScene: st.currentScene || '',
    scenes: Array.isArray(st.scenes) ? st.scenes : [],
    sceneItems: st.sceneItems && typeof st.sceneItems === 'object' ? st.sceneItems : {},
    inputs: Array.isArray(st.inputs) ? st.inputs : [],
    filters: st.filters && typeof st.filters === 'object' ? st.filters : {}
  };

  if (badge) {
    badge.textContent = isConn ? (st.currentScene ? `CONNECTED (${st.currentScene})` : 'CONNECTED') : 'DISCONNECTED';
    badge.style.background = isConn ? '#55efc4' : '#dfe6e9';
  }
  const urlEl = document.getElementById('obs-url-input');
  if (urlEl && st.url && document.activeElement !== urlEl) {
    urlEl.value = st.url;
  }

  const sumEl = document.getElementById('obs-resources-summary');
  if (sumEl) {
    if (!isConn) {
      sumEl.textContent = 'OBS belum terhubung — hubungkan OBS Studio v28+ (WebSocket v5 :4455) untuk otomatis mendeteksi Scenes, Sources, Audio Inputs, dan Filters ke Action Builder.';
    } else {
      const sourceCount = Object.values(obsResources.sceneItems).reduce((acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0), 0);
      const filterCount = Object.values(obsResources.filters).reduce((acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0), 0);
      sumEl.innerHTML = `✅ <strong>OBS Terhubung</strong> · Scene aktif: <code>${esc(obsResources.currentScene || '-')}</code> · <strong>${obsResources.scenes.length}</strong> Scenes, <strong>${sourceCount}</strong> Sources, <strong>${obsResources.inputs.length}</strong> Inputs, <strong>${filterCount}</strong> Filters siap di Action Builder.`;
    }
  }

  updateObsDatalists();
}

function updateObsDatalists() {
  const fillDl = (id, vals) => {
    const dl = document.getElementById(id);
    if (!dl) return;
    const uniq = [...new Set(vals.filter(Boolean))];
    dl.innerHTML = uniq.map(v => `<option value="${esc(v)}"></option>`).join('');
  };
  fillDl('dl-obs-scenes', obsResources.scenes || []);
  const allSources = [];
  for (const list of Object.values(obsResources.sceneItems || {})) {
    if (Array.isArray(list)) {
      list.forEach(item => allSources.push(typeof item === 'string' ? item : item?.sourceName));
    }
  }
  const allInputs = (obsResources.inputs || []).map(i => typeof i === 'string' ? i : i?.inputName);
  fillDl('dl-obs-sources', [...allSources, ...allInputs]);
  fillDl('dl-obs-inputs', allInputs);
  const allFilters = [];
  for (const list of Object.values(obsResources.filters || {})) {
    if (Array.isArray(list)) {
      list.forEach(f => allFilters.push(typeof f === 'string' ? f : f?.filterName));
    }
  }
  fillDl('dl-obs-filters', allFilters);
}

document.getElementById('btn-obs-connect')?.addEventListener('click', async () => {
  const url = document.getElementById('obs-url-input')?.value.trim() || 'ws://127.0.0.1:4455';
  const password = document.getElementById('obs-password-input')?.value || '';
  const res = await api('POST', '/api/obs/connect', { enabled: true, url, password });
  if (res.status) renderObsStatus(res.status);
  const isConn = Boolean(res.status?.isConnected ?? res.status?.connected);
  if (res.error) {
    toast(res.error, 'error');
  } else {
    toast(isConn ? 'Terhubung ke OBS Studio WebSocket!' : 'Mencoba menghubungkan ke OBS Studio...', isConn ? 'success' : 'info');
  }
});

document.getElementById('btn-obs-disconnect')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/obs/disconnect');
  renderObsStatus(res.status);
  toast('Koneksi OBS Studio diputuskan.', 'info');
});

document.getElementById('btn-obs-refresh')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/obs/refresh');
  if (res.status) renderObsStatus(res.status);
  if (res.success === false && res.error) toast(res.error, 'error');
  else toast('Daftar Scenes, Sources & Filters OBS diperbarui!', 'success');
});

document.getElementById('btn-obs-test-replay')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/obs/action', { type: 'replay' });
  if (res.success === false || res.error) toast(res.error || 'Gagal Save Replay Buffer OBS (pastikan aktif di OBS)', 'error');
  else toast('🎬 Perintah Save Replay Buffer dikirim ke OBS!', 'success');
});

async function toggleFloatingHud() {
  const res = await api('POST', '/api/electron/hud', { visible: true });
  if (res.success) {
    toast('Floating In-Game HUD (Always-on-Top) ditampilkan!', 'success');
  } else {
    window.open('/overlay?widget=hud', 'AgivaFloatingHUD', 'width=420,height=640,menubar=no,toolbar=no');
  }
}
document.getElementById('btn-open-floating-hud')?.addEventListener('click', toggleFloatingHud);
document.getElementById('btn-topbar-hud')?.addEventListener('click', toggleFloatingHud);

document.getElementById('btn-open-tt-login')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/electron/tiktok-login');
  if (res.success) {
    toast('Jendela Login TikTok dibuka! Silakan login untuk mengambil SessionID otomatis.', 'info');
  } else {
    toast(res.error || 'Fitur ini khusus mode Aplikasi Desktop (Electron).', 'info');
  }
});

function renderHotkeysInfo(hotkeys = {}) {
  const hint = document.getElementById('hotkeys-info-hint');
  if (hint) {
    hint.innerHTML = `Global Hotkeys Aktif: <code>${esc(hotkeys.toggle_all || 'Alt+P')}</code> (Pause/Resume), <code>${esc(hotkeys.clear_queue || 'Alt+C')}</code> (Clear Queue), <code>${esc(hotkeys.skip_tts || 'Alt+S')}</code> (Skip Audio), <code>${esc(hotkeys.toggle_hud || 'Alt+H')}</code> (Toggle HUD), <code>${esc(hotkeys.toggle_hud_lock || 'Alt+L')}</code> (Lock HUD), <code>${esc(hotkeys.spin_wheel || 'Alt+W')}</code> (Spin Wheel), <code>${esc(hotkeys.win_add || 'Alt+1')}</code>/<code>${esc(hotkeys.lose_add || 'Alt+2')}</code> (+Win/+Lose).`;
  }
  const map = {
    'hk-toggle-all': hotkeys.toggle_all,
    'hk-clear-queue': hotkeys.clear_queue,
    'hk-skip-tts': hotkeys.skip_tts,
    'hk-toggle-hud': hotkeys.toggle_hud,
    'hk-toggle-hud-lock': hotkeys.toggle_hud_lock,
    'hk-spin-wheel': hotkeys.spin_wheel
  };
  for (const [id, val] of Object.entries(map)) {
    const el = document.getElementById(id);
    if (el && val) el.value = val;
  }
}

document.getElementById('btn-save-hotkeys')?.addEventListener('click', async () => {
  const payload = {
    toggle_all: document.getElementById('hk-toggle-all')?.value.trim() || 'Alt+P',
    clear_queue: document.getElementById('hk-clear-queue')?.value.trim() || 'Alt+C',
    skip_tts: document.getElementById('hk-skip-tts')?.value.trim() || 'Alt+S',
    toggle_hud: document.getElementById('hk-toggle-hud')?.value.trim() || 'Alt+H',
    toggle_hud_lock: document.getElementById('hk-toggle-hud-lock')?.value.trim() || 'Alt+L',
    spin_wheel: document.getElementById('hk-spin-wheel')?.value.trim() || 'Alt+W'
  };
  const res = await api('POST', '/api/desktop/hotkeys', payload);
  if (res.success) {
    renderHotkeysInfo(res.hotkeys);
    toast('Global Hotkeys diperbarui!', 'success');
  }
});

async function renderIntegrationsTab() {
  try {
    compatPortsStatus = await api('GET', '/api/compat-ports');
    renderCompatPorts();
    const don = await api('GET', '/api/donations/config');
    const donCfg = don?.config || don;
    if (donCfg) {
      const idrEl = document.getElementById('donation-idr-per-coin');
      if (idrEl) idrEl.value = donCfg.idrPerCoin || 250;
      const saw = donCfg.platforms?.saweria || donCfg.saweria;
      if (saw) {
        const sawEn = document.getElementById('saweria-enabled-select');
        if (sawEn) sawEn.value = saw.enabled ? 'true' : 'false';
        const sawKey = document.getElementById('saweria-stream-key');
        if (sawKey && saw.streamKey) sawKey.value = saw.streamKey;
        updateSaweriaBadge(saw);
      }
    }
    const obsSt = await api('GET', '/api/obs/status');
    renderObsStatus(obsSt);
    const deskSt = await api('GET', '/api/desktop/status');
    if (deskSt?.hotkeys) renderHotkeysInfo(deskSt.hotkeys);
    await refreshAnalytics();
  } catch {}
}

async function refreshAnalytics() {
  try {
    const data = await api('GET', '/api/analytics');
    const cur = data?.current || data;
    if (!cur) return;
    const totals = cur.totals || {};
    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setTxt('an-total-coins', (totals.coinsCount ?? totals.coins ?? 0).toLocaleString('id-ID'));
    setTxt('an-total-idr', 'Rp ' + (totals.donationsIdr ?? totals.donationIdr ?? 0).toLocaleString('id-ID'));
    setTxt('an-total-gifts', (totals.giftsCount ?? totals.gifts ?? 0).toLocaleString('id-ID'));
    setTxt('an-peak-viewers', (cur.peakViewers ?? totals.peakViewers ?? appState.roomStats?.viewers ?? 0).toLocaleString('id-ID'));

    const topEl = document.getElementById('analytics-top-gifters');
    if (topEl) {
      if ((cur.topGifters || []).length === 0) {
        topEl.textContent = 'Belum ada data gift pada sesi ini.';
      } else {
        topEl.innerHTML = cur.topGifters.slice(0, 5)
          .map((g, i) => `<div>#${i + 1} <strong>${esc(g.nickname || g.user)}</strong> — ${g.coins} 💎 (${g.giftsCount ?? g.gifts ?? 1}x gift)</div>`)
          .join('');
      }
    }
  } catch {}
}

document.getElementById('btn-new-analytics-session')?.addEventListener('click', async () => {
  await api('POST', '/api/analytics/new-session');
  await refreshAnalytics();
  toast('Sesi baru dimulai!', 'success');
});

// ─── API Helper ───────────────────────────────────────────
async function api(method, pathUrl, body) {
  const res = await fetch(pathUrl, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  return res.json();
}

// ─── Toast ────────────────────────────────────────────────
function toast(msg, type = 'info') {
  const icons = { success: '✅', error: '❌', info: 'ℹ️' };
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<span>${icons[type] || 'ℹ️'}</span><span>${esc(msg)}</span>`;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

// ─── Helpers ──────────────────────────────────────────────
function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function timeAgo(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return `${Math.max(0, s)}s ago`;
  return `${Math.floor(s / 60)}m ago`;
}

// ─── App Updates & GitHub Integration ────────────────────
let currentUpdateInfo = null;
let isUpdateDownloading = false;

async function openExternalUrl(url) {
  if (!url) return;
  try {
    const res = await api('POST', '/api/open-external', { url });
    if (!res || !res.opened) {
      window.open(url, '_blank');
    }
  } catch {
    window.open(url, '_blank');
  }
}

function getTargetDownloadUrl(update) {
  const isPortable = Boolean(update?.isPortable ?? appState?.isPortable);
  if (isPortable) {
    return update?.portableDownloadUrl || update?.setupDownloadUrl || (update?.assets && update.assets[0]?.downloadUrl) || '';
  }
  return update?.setupDownloadUrl || update?.portableDownloadUrl || (update?.assets && update.assets[0]?.downloadUrl) || '';
}

function formatUpdateModeLabel(update) {
  const isPortable = update?.isPortable ?? appState?.isPortable;
  const isPackaged = update?.isPackaged ?? update?.canAutoInstall ?? appState?.desktopStatus?.isElectron;
  if (isPortable) return 'Portable (.exe) — Unduh Versi Baru ke Folder Kerja & Buka Otomatis';
  if (isPackaged) return 'Desktop App — Unduh & Jalankan Installer Setup';
  return 'Web / Dev Mode (Unduh ke Temp)';
}

function setUpdateProgressUI({ show, percent, status, bytes }) {
  const prefixes = ['', 'modal-'];
  for (const pre of prefixes) {
    const box = document.getElementById(`${pre}update-progress-box`);
    const bar = document.getElementById(`${pre}update-progress-bar`);
    const pct = document.getElementById(`${pre}update-progress-percent`);
    const st = document.getElementById(`${pre}update-progress-status`);
    const bt = document.getElementById(`${pre}update-progress-bytes`);

    if (box && typeof show === 'boolean') box.style.display = show ? 'block' : 'none';
    if (bar && typeof percent === 'number') bar.style.width = `${percent}%`;
    if (pct && typeof percent === 'number') pct.textContent = `${percent}%`;
    if (st && typeof status === 'string') st.textContent = status;
    if (bt && typeof bytes === 'string') bt.textContent = bytes;
  }
}

function setTopbarUpdateBadge(update, state) {
  const topbarBtn = document.getElementById('btn-topbar-update');
  const topbarDot = document.getElementById('topbar-update-dot');
  const topbarText = document.getElementById('topbar-update-text');
  if (!topbarBtn || !topbarText) return;

  topbarBtn.style.display = 'inline-flex';
  if (state === 'available' && update?.latestVersion) {
    topbarBtn.classList.remove('is-idle');
    if (topbarDot) topbarDot.style.display = 'inline-block';
    topbarText.textContent = `✨ Update v${update.latestVersion}`;
  } else {
    topbarBtn.classList.add('is-idle');
    if (topbarDot) topbarDot.style.display = 'none';
    topbarText.textContent = '🔄 Auto Update';
  }
}

function renderUpdateModal(update, state = 'idle') {
  const curVerEl = document.getElementById('modal-update-current-ver');
  const latestVerEl = document.getElementById('modal-update-latest-ver');
  const modeEl = document.getElementById('modal-update-mode-label');
  const iconEl = document.getElementById('modal-update-status-icon');
  const titleEl = document.getElementById('modal-update-status-title');
  const descEl = document.getElementById('modal-update-status-desc');
  const notesEl = document.getElementById('modal-update-notes');
  const btnCheck = document.getElementById('btn-modal-check-update');
  const btnApply = document.getElementById('btn-modal-apply-update');

  const curVer = update?.currentVersion || appState?.appVersion || '1.7.14';
  if (curVerEl) curVerEl.textContent = `v${curVer}`;
  if (modeEl) modeEl.textContent = formatUpdateModeLabel(update);

  if (state === 'checking') {
    if (latestVerEl) latestVerEl.textContent = 'Memeriksa...';
    if (iconEl) iconEl.textContent = '⏳';
    if (titleEl) titleEl.textContent = 'Memeriksa Pembaruan...';
    if (descEl) descEl.textContent = 'Menghubungi GitHub Releases untuk mengecek rilis terbaru.';
    if (notesEl) notesEl.style.display = 'none';
    if (btnCheck) btnCheck.disabled = true;
    if (btnApply) btnApply.disabled = true;
    return;
  }

  if (btnCheck) btnCheck.disabled = false;

  if (state === 'available' && update) {
    const targetUrl = getTargetDownloadUrl(update);
    if (latestVerEl) latestVerEl.textContent = `v${update.latestVersion}`;
    if (iconEl) iconEl.textContent = '🚀';
    if (titleEl) titleEl.textContent = `Versi Baru Tersedia: v${update.latestVersion}`;
    if (descEl) {
      const dateStr = update.publishedAt ? new Date(update.publishedAt).toLocaleDateString() : 'Terbaru';
      descEl.textContent = targetUrl
        ? `Rilis ${dateStr} siap diunduh dan dipasang otomatis.`
        : `Rilis v${update.latestVersion} ditemukan, namun file .exe belum dilampirkan di GitHub Releases.`;
    }
    if (notesEl) {
      if (update.releaseNotes) {
        notesEl.textContent = update.releaseNotes;
        notesEl.style.display = 'block';
      } else {
        notesEl.style.display = 'none';
      }
    }
    if (btnApply) {
      if (targetUrl) {
        btnApply.style.display = 'inline-block';
        btnApply.disabled = isUpdateDownloading;
        btnApply.onclick = () => startAutoUpdateDownload(update);
      } else {
        btnApply.style.display = 'none';
      }
    }
    return;
  }

  if (state === 'error') {
    if (latestVerEl) latestVerEl.textContent = 'Gagal cek';
    if (iconEl) iconEl.textContent = '⚠️';
    if (titleEl) titleEl.textContent = 'Pengecekan Pembaruan Gagal';
    if (descEl) descEl.textContent = update?.error || 'Tidak dapat terhubung ke GitHub Releases.';
    if (notesEl) notesEl.style.display = 'none';
    if (btnApply) btnApply.style.display = 'none';
    return;
  }

  // Up-to-date
  const latestVer = update?.latestVersion || curVer;
  if (latestVerEl) latestVerEl.textContent = `v${latestVer}`;
  if (iconEl) iconEl.textContent = '✅';
  if (titleEl) titleEl.textContent = 'Aplikasi Sudah Versi Terbaru';
  if (descEl) descEl.textContent = update?.releaseNotes || `Anda sudah menjalankan Agiva Mod v${curVer}.`;
  if (notesEl) notesEl.style.display = 'none';
  if (btnApply) btnApply.style.display = 'none';
}

async function startAutoUpdateDownload(update) {
  if (isUpdateDownloading) {
    toast('Proses unduhan pembaruan sedang berjalan.', 'info');
    return;
  }
  const targetDownloadUrl = getTargetDownloadUrl(update);
  if (!targetDownloadUrl) {
    toast('File .exe pembaruan tidak ditemukan pada rilis GitHub terbaru.', 'error');
    return;
  }

  const curVer = update?.currentVersion || appState?.appVersion || '1.7.14';
  const nextVer = update?.latestVersion || 'terbaru';
  const isPortable = Boolean(update?.isPortable ?? appState?.isPortable);
  const confirmMsg = isPortable
    ? `Unduh Agiva Mod v${nextVer} (dari v${curVer}) ke folder kerja sekarang?\n\nFile versi baru akan langsung dibuka otomatis dan pengaturan lama tetap terbaca.`
    : `Unduh installer Agiva Mod v${nextVer} (dari v${curVer}) dan jalankan sekarang?\n\nSemua data dan pengaturan lama akan tetap dipertahankan.`;
  if (!confirm(confirmMsg)) return;

  const btnAuto = document.getElementById('btn-auto-update');
  const btnModalApply = document.getElementById('btn-modal-apply-update');
  if (btnAuto) btnAuto.disabled = true;
  if (btnModalApply) btnModalApply.disabled = true;

  isUpdateDownloading = true;
  setUpdateProgressUI({
    show: true,
    percent: 0,
    status: 'Memulai unduhan...',
    bytes: '0.0 MB / ... MB'
  });

  try {
    const res = await api('POST', '/api/update/apply', {
      downloadUrl: targetDownloadUrl,
      latestVersion: update?.latestVersion || ''
    });
    if (!res || !res.success) {
      isUpdateDownloading = false;
      toast(res?.error || 'Gagal memulai proses unduh pembaruan', 'error');
      if (btnAuto) btnAuto.disabled = false;
      if (btnModalApply) btnModalApply.disabled = false;
      setUpdateProgressUI({
        show: true,
        status: `❌ ${res?.error || 'Gagal memulai proses unduh'}`
      });
    }
  } catch (err) {
    isUpdateDownloading = false;
    toast('Error update: ' + err.message, 'error');
    if (btnAuto) btnAuto.disabled = false;
    if (btnModalApply) btnModalApply.disabled = false;
    setUpdateProgressUI({
      show: true,
      status: `❌ ${err.message || 'Gagal memulai proses unduh'}`
    });
  }
}

async function checkAppUpdates(force = false) {
  const iconEl = document.getElementById('update-status-icon');
  const titleEl = document.getElementById('update-status-title');
  const descEl = document.getElementById('update-status-desc');
  const btnCheck = document.getElementById('btn-check-updates');

  if (iconEl) iconEl.textContent = '⏳';
  if (titleEl) titleEl.textContent = 'Memeriksa Pembaruan...';
  if (descEl) descEl.textContent = 'Menghubungi server GitHub...';
  if (btnCheck) btnCheck.disabled = true;

  renderUpdateModal(currentUpdateInfo || { currentVersion: appState?.appVersion }, 'checking');

  try {
    const res = await api('GET', `/api/update/check${force ? '?force=1' : ''}`);
    currentUpdateInfo = res;
    if (btnCheck) btnCheck.disabled = false;

    if (res && res.ok === false && res.error) {
      if (iconEl) iconEl.textContent = '⚠️';
      if (titleEl) titleEl.textContent = 'Pengecekan Gagal';
      if (descEl) descEl.textContent = res.error;
      setTopbarUpdateBadge(res, 'idle');
      renderUpdateModal(res, 'error');
      return;
    }

    if (res && res.hasUpdate) {
      handleUpdateAvailable(res);
      toast(`Update baru tersedia: v${res.latestVersion}!`, 'info');
    } else {
      if (iconEl) iconEl.textContent = '✅';
      if (titleEl) titleEl.textContent = 'Aplikasi Up-to-Date';
      if (descEl) descEl.textContent = res.releaseNotes || `Anda menggunakan versi terbaru (v${res.currentVersion || '1.7.14'}).`;
      const banner = document.getElementById('update-banner');
      if (banner) banner.style.display = 'none';
      setTopbarUpdateBadge(res, 'idle');
      renderUpdateModal(res, 'up-to-date');
    }
  } catch (err) {
    if (btnCheck) btnCheck.disabled = false;
    if (iconEl) iconEl.textContent = '⚠️';
    if (titleEl) titleEl.textContent = 'Pengecekan Gagal';
    if (descEl) descEl.textContent = err.message || 'Tidak dapat terhubung ke GitHub.';
    setTopbarUpdateBadge(currentUpdateInfo, 'idle');
    renderUpdateModal({ currentVersion: appState?.appVersion, error: err.message }, 'error');
  }
}

function handleUpdateAvailable(update) {
  currentUpdateInfo = update;
  setTopbarUpdateBadge(update, 'available');
  renderUpdateModal(update, 'available');

  const iconEl = document.getElementById('update-status-icon');
  const titleEl = document.getElementById('update-status-title');
  const descEl = document.getElementById('update-status-desc');
  const banner = document.getElementById('update-banner');
  const badgeEl = document.getElementById('update-new-ver-badge');
  const releaseTitleEl = document.getElementById('update-release-title');
  const notesEl = document.getElementById('update-release-notes');

  if (iconEl) iconEl.textContent = '🚀';
  if (titleEl) titleEl.textContent = `Versi Baru Ditemukan: v${update.latestVersion}`;
  if (descEl) descEl.textContent = `Dirilis pada: ${update.publishedAt ? new Date(update.publishedAt).toLocaleDateString() : 'Terbaru'}`;

  if (banner) banner.style.display = 'block';
  if (badgeEl) badgeEl.textContent = `v${update.latestVersion}`;
  if (releaseTitleEl) releaseTitleEl.textContent = update.releaseName || `Agiva Mod v${update.latestVersion}`;
  if (notesEl) notesEl.textContent = update.releaseNotes || 'Pembaruan stabilitas dan fitur baru.';

  const btnAuto = document.getElementById('btn-auto-update');
  const targetDownloadUrl = getTargetDownloadUrl(update);
  if (btnAuto) {
    if (targetDownloadUrl) {
      btnAuto.style.display = 'inline-block';
      btnAuto.disabled = isUpdateDownloading;
      btnAuto.onclick = () => startAutoUpdateDownload(update);
    } else {
      btnAuto.style.display = 'none';
    }
  }

  const btnPortable = document.getElementById('btn-download-portable');
  if (btnPortable) {
    if (update.portableDownloadUrl) {
      btnPortable.style.display = 'inline-block';
      btnPortable.onclick = () => openExternalUrl(update.portableDownloadUrl);
    } else {
      btnPortable.style.display = 'none';
    }
  }

  const btnSetup = document.getElementById('btn-download-setup');
  if (btnSetup) {
    if (update.setupDownloadUrl) {
      btnSetup.style.display = 'inline-block';
      btnSetup.onclick = () => openExternalUrl(update.setupDownloadUrl);
    } else {
      btnSetup.style.display = 'none';
    }
  }

  const btnRelease = document.getElementById('btn-open-release-page');
  if (btnRelease) {
    btnRelease.onclick = () => openExternalUrl(update.releaseUrl || 'https://github.com/edamameboy/agiva-mod/releases');
  }
}

// ─── Init ─────────────────────────────────────────────────
async function init() {
  const status = await api('GET', '/api/status');
  appState = { ...appState, ...status };
  if (status.ttsSoundConfig) ttsSoundConfig = status.ttsSoundConfig;
  if (status.widgetState) widgetState = status.widgetState;
  if (status.compatPorts) compatPortsStatus = status.compatPorts;
  if (Array.isArray(status.ttsVoices) && status.ttsVoices.length > 0) {
    ttsVoices = status.ttsVoices;
  } else {
    ttsVoices = await api('GET', '/api/tts/voices').catch(() => []);
  }
  if (status.actionsData) {
    actionsData = status.actionsData;
  } else {
    actionsData = await api('GET', '/api/actions').catch(() => ({ version: 1, actions: [], events: [] }));
  }
  pointsState = status.pointsSummary || await api('GET', '/api/points').catch(() => null);
  chatbotState = status.chatbotConfig || await api('GET', '/api/chatbot').catch(() => null);
  intervalsState = status.intervalsData || await api('GET', '/api/intervals').catch(() => null);
  spotifyState = status.spotifyState || await api('GET', '/api/spotify').catch(() => null);
  streamerBotState = status.streamerBotStatus || await api('GET', '/api/integrations/streamerbot').catch(() => null);
  integrationsState = status.integrationsState || await api('GET', '/api/integrations/voicemod').catch(() => null);
  renderConnectionState();
  renderStats();
  renderMasterSwitches(appState.masterSwitches);
  renderTtsTab();
  renderWidgetsTab(true);
  renderCompatPorts();
  renderActionsAndMatrix();
  renderLoyaltyTab(true);
  renderChatbotSection(true);
  renderIntervalsSection();
  renderSpotifySection(true);
  renderStreamerBotAndVoicemodSection(true);
  renderLanRemoteSection(true);
  if (status.obsStatus) renderObsStatus(status.obsStatus);

  // Populate App Info in Settings Card
  const verBadge = document.getElementById('app-version-badge');
  const curVer = document.getElementById('info-current-ver');
  const appMode = document.getElementById('info-app-mode');
  const storagePath = document.getElementById('info-storage-path');
  const presetsFolderInput = document.getElementById('info-presets-folder');
  const curVerStr = `v${status.appVersion || '1.7.14'}`;

  if (verBadge) verBadge.textContent = curVerStr;
  if (curVer) curVer.textContent = curVerStr;
  if (appMode) {
    if (status.isPortable) appMode.textContent = 'Portable (.exe) standalone';
    else if (status.desktopStatus?.isElectron) appMode.textContent = 'Desktop App (Electron)';
    else appMode.textContent = 'Web Node.js Server';
  }
  if (storagePath) storagePath.textContent = status.storagePath || '-';
  if (presetsFolderInput) presetsFolderInput.value = status.presetsFolder || '';

  // Wire Presets Folder Selector
  document.getElementById('btn-browse-presets-folder')?.addEventListener('click', async () => {
    try {
      const res = await api('POST', '/api/dialog/select-folder', { defaultPath: presetsFolderInput?.value });
      if (res && !res.canceled && res.folderPath) {
        if (presetsFolderInput) presetsFolderInput.value = res.folderPath;
      } else if (res && !res.folderPath && res.mode !== 'electron') {
        const manual = prompt('Masukkan direktori folder presets game:', presetsFolderInput?.value || '');
        if (manual && presetsFolderInput) {
          presetsFolderInput.value = manual.trim();
        }
      }
    } catch (err) {
      toast('Gagal membuka dialog folder: ' + err.message, 'error');
    }
  });

  document.getElementById('btn-save-presets-folder')?.addEventListener('click', async () => {
    const folderPath = presetsFolderInput?.value?.trim();
    if (!folderPath) {
      toast('Path folder tidak boleh kosong!', 'error');
      return;
    }
    try {
      const res = await api('POST', '/api/settings/presets-folder', { folderPath });
      if (res && res.success) {
        toast(`Folder preset berhasil diubah! Memuat ${res.games?.length || 0} game.`, 'success');
        if (res.games) {
          games = res.games;
          renderGameSelector(games);
        }
      } else {
        toast(res?.error || 'Gagal mengubah folder preset', 'error');
      }
    } catch (err) {
      toast('Gagal menyimpan folder: ' + err.message, 'error');
    }
  });

  // Wire App Update Buttons (Settings Card + Always-Visible Topbar Auto-Update Modal)
  document.getElementById('btn-topbar-update')?.addEventListener('click', () => {
    openModal('modal-auto-update');
    if (isUpdateDownloading) {
      renderUpdateModal(currentUpdateInfo || { currentVersion: appState?.appVersion }, currentUpdateInfo?.hasUpdate ? 'available' : 'up-to-date');
    } else {
      checkAppUpdates(true);
    }
  });
  document.getElementById('btn-modal-check-update')?.addEventListener('click', () => checkAppUpdates(true));
  document.getElementById('btn-modal-open-release')?.addEventListener('click', () => {
    openExternalUrl(currentUpdateInfo?.releaseUrl || `${status.repoUrl || 'https://github.com/edamameboy/agiva-mod'}/releases`);
  });
  document.getElementById('btn-check-updates')?.addEventListener('click', () => checkAppUpdates(true));
  document.getElementById('btn-visit-github')?.addEventListener('click', () => {
    openExternalUrl(status.repoUrl || 'https://github.com/edamameboy/agiva-mod');
  });

  config = await api('GET', '/api/config');
  const gamesData = await api('GET', '/api/games');
  renderGameSelector(gamesData);
  renderConfigurator();
  renderWidgetsTab(true);
  refreshTtsLogs();

  giftsData = await api('GET', '/api/gifts');
  if (typeof renderOverlaysCategoryTabs === 'function') renderOverlaysCategoryTabs(true);

  events = await api('GET', '/api/events');
  events.slice().reverse().forEach(ev => addFeedItem(ev));

  // Run initial background update check
  setTimeout(() => checkAppUpdates(false), 2000);

  if (config?.queueSettings) {
    const qs = config.queueSettings;
    const qsEl = document.getElementById('queue-size');
    const qdEl = document.getElementById('queue-delay');
    const dropEl = document.getElementById('queue-drop');
    if (qsEl) qsEl.value = qs.maxQueueSize || 100;
    if (qdEl) qdEl.value = qs.minDelayBetweenEffects || 500;
    if (dropEl) dropEl.value = qs.dropOnFull ? 'true' : 'false';
  }

  if (appState?.connectionMode) {
    const modeSel = document.getElementById('connection-mode-select');
    if (modeSel) modeSel.value = appState.connectionMode;
  }

  if (appState?.webhookUrl) {
    const hookEl = document.getElementById('webhook-url');
    if (hookEl) hookEl.value = appState.webhookUrl;
  }
  if (appState?.webhookSecret) {
    const secEl = document.getElementById('webhook-secret');
    if (secEl) secEl.value = appState.webhookSecret;
  }

  if (appState?.currentUsername) {
    const userEl = document.getElementById('username-input');
    if (userEl) userEl.value = appState.currentUsername;
    const giftUserEl = document.getElementById('gifts-username-input');
    if (giftUserEl && !giftUserEl.value.trim()) giftUserEl.value = appState.currentUsername;
  }

  if (appState?.eulerstreamKey) {
    const keyEl = document.getElementById('api-key-input');
    if (keyEl) keyEl.value = appState.eulerstreamKey;
  }

  if (appState?.tiktokSessionId) {
    const sessEl = document.getElementById('session-id-input');
    if (sessEl) sessEl.value = appState.tiktokSessionId;
  }

  connectWS();

  let lastQueueSig = '';
  setInterval(async () => {
    if (document.hidden) return;
    try {
      const q = await api('GET', '/api/queue');
      const items = q.items || [];
      const sig = `${q.queued || 0}|${items.map(i => `${i.effectId}:${i.user}`).join(',')}`;
      if (sig === lastQueueSig) return;
      lastQueueSig = sig;
      document.getElementById('stat-queue').textContent = q.queued || 0;
      const ql = document.getElementById('queue-list');
      if ((q.queued || 0) === 0) {
        ql.innerHTML = '<div class="queue-empty">Queue empty</div>';
      } else {
        ql.innerHTML = items.map(i =>
          `<div class="queue-item"><span class="qi-effect">${esc(i.effectId)}</span><span class="qi-user">${esc(i.user)}</span></div>`
        ).join('');
      }
    } catch {}
  }, 1500);
}

// ─── Phase 2: Actions Engine, Event Matrix & Media Library ─
const STEP_TYPES = [
  { id: 'game_effect', label: '🎮 Jalankan Efek Game' },
  { id: 'delay', label: '⏳ Jeda Waktu (Delay ms)' },
  { id: 'sound', label: '🎵 Putar Soundboard' },
  { id: 'tts', label: '🗣️ Baca Teks TTS' },
  { id: 'screen_alert', label: '🖼️ Tampilkan Screen Alert / GIF' },
  { id: 'obs_scene', label: '🎥 OBS Ganti Scene' },
  { id: 'obs_source', label: '👁️ OBS Show/Hide Source' },
  { id: 'obs_filter', label: '✨ OBS Toggle Filter' },
  { id: 'obs_mute', label: '🎙️ OBS Mute/Unmute Input' },
  { id: 'obs_text', label: '📝 OBS Ubah Text Source' },
  { id: 'obs_replay', label: '🎬 OBS Save Replay Buffer' },
  { id: 'timer_add', label: '⏱️ Tambah/Kurang Subathon Timer' },
  { id: 'spin_wheel', label: '🎡 Putar Spin Wheel' },
  { id: 'custom_goal', label: '🎯 Tambah Progress Goal' },
  { id: 'webhook', label: '🌐 Kirim Webhook Event' }
];

function formatRuleConditionSummary(ev) {
  const parts = [];
  if (ev.giftId) parts.push(`Gift:${ev.giftId}`);
  if (ev.minCoins > 0) parts.push(`>=${ev.minCoins}💎`);
  if (ev.maxCoins > 0) parts.push(`<=${ev.maxCoins}💎`);
  if (ev.minAmount > 0) parts.push(`>=Rp${Number(ev.minAmount).toLocaleString('id-ID')}`);
  if (ev.command) parts.push(`Cmd:${ev.command}`);
  if (ev.allowedRole && ev.allowedRole !== 'everyone') parts.push(`Role:${ev.allowedRole}`);
  if (ev.cooldownSec > 0) parts.push(`CD:${ev.cooldownSec}s`);
  return parts.join(' · ') || 'Semua event ini';
}

function renderActionsAndMatrix() {
  const actions = Array.isArray(actionsData?.actions) ? actionsData.actions : [];
  const rules = Array.isArray(actionsData?.events) ? actionsData.events : [];

  const actListEl = document.getElementById('actions-list');
  if (actListEl) {
    if (actions.length === 0) {
      actListEl.innerHTML = '<div class="form-hint">Belum ada Action dibuat. Klik <strong>+ Buat Action Baru</strong> untuk membuat workflow multi-step.</div>';
    } else {
      actListEl.innerHTML = actions.map(a => `
        <div class="action-card">
          <div class="action-card-info">
            <div class="action-card-title">
              <span>⚡ ${esc(a.name)}</span>
              <span class="badge-pill">${(a.steps || []).length} Steps</span>
              ${a.priority === 'high' ? '<span class="badge-pill" style="background:#ffeaa7;">🔥 HIGH</span>' : ''}
            </div>
            <div class="action-card-meta">${esc(a.description || a.id)}</div>
          </div>
          <div class="action-card-actions">
            <button type="button" class="btn-sm success" onclick="testActionById('${esc(a.id)}')">▶ Test</button>
            <button type="button" class="btn-sm" onclick="openActionBuilder('${esc(a.id)}')">✏️ Edit</button>
            <button type="button" class="btn-sm danger" onclick="deleteActionById('${esc(a.id)}')">✕</button>
          </div>
        </div>
      `).join('');
    }
  }

  const ruleListEl = document.getElementById('events-matrix-list');
  if (ruleListEl) {
    if (rules.length === 0) {
      ruleListEl.innerHTML = '<div class="form-hint">Belum ada Event Rule Matrix. Klik <strong>+ Tambah Event Rule</strong> untuk menghubungkan event TikTok ke Action.</div>';
    } else {
      ruleListEl.innerHTML = rules.map(r => {
        const names = (r.actionIds || []).map(aid => actions.find(a => a.id === aid)?.name || aid);
        return `
          <div class="event-rule-card">
            <div class="event-rule-info">
              <div class="action-card-title">
                <span>${r.enabled ? '🟢' : '⚪'} ${esc(r.name || r.eventType)}</span>
                <span class="badge-pill">${esc(String(r.eventType || '').toUpperCase())}</span>
                <span class="action-card-meta">→ ${esc(names.join(', ') || '(Belum ada action)')}</span>
              </div>
              <div class="action-card-meta">${esc(formatRuleConditionSummary(r))}</div>
            </div>
            <div class="action-card-actions">
              <button type="button" class="btn-sm" onclick="editEventRule('${esc(r.id)}')">✏️ Edit</button>
              <button type="button" class="btn-sm danger" onclick="deleteEventRule('${esc(r.id)}')">✕</button>
            </div>
          </div>
        `;
      }).join('');
    }
  }
}

window.testActionById = async (id) => {
  const res = await api('POST', `/api/actions/${encodeURIComponent(id)}/test`, { user: 'Streamer_Test' });
  if (res.success) toast('Action dijalankan!', 'success');
  else toast(res.error || 'Gagal menjalankan action', 'error');
};

window.deleteActionById = async (id) => {
  const res = await api('DELETE', `/api/actions/${encodeURIComponent(id)}`);
  if (res.success) {
    actionsData = await api('GET', '/api/actions');
    renderActionsAndMatrix();
    safeRenderConfigurator();
    renderWidgetsTab(false);
    toast('Action dihapus.', 'info');
  }
};

function renderStepFieldsHtml(step = {}) {
  const type = step.type || 'game_effect';
  const effOpts = getEffectOptions();
  const sounds = ttsSoundConfig?.soundboard?.items || [];
  const voices = Array.isArray(ttsVoices) ? ttsVoices : [];
  const goals = ['custom_1', 'custom_2', 'custom_3', 'coins', 'likes', 'followers', 'donations', 'shares', 'subscribers'];

  switch (type) {
    case 'game_effect': {
      const hasMissingEff = Boolean(step.effectId && step.effectId !== '__random__' && !effOpts.some(o => o.id === step.effectId));
      return `
        <select class="form-input" data-sfield="effectId" style="flex:2; min-width:160px;">
          <option value="__random__" ${step.effectId === '__random__' ? 'selected' : ''}>🎲 ACAK / GACHA (Semua Efek Game)</option>
          ${hasMissingEff ? `<option value="${esc(step.effectId)}" selected>⚠️ ${esc(step.effectId)} (Tersimpan)</option>` : ''}
          ${effOpts.map(o => `<option value="${esc(o.id)}" ${o.id === step.effectId ? 'selected' : ''}>${esc(o.label)} (${esc(o.id)})</option>`).join('')}
        </select>
      `;
    }
    case 'delay':
      return `<input type="number" class="form-input" data-sfield="ms" value="${Number(step.ms) || 500}" min="50" max="30000" placeholder="Durasi ms" style="max-width:140px;"> <span class="action-card-meta">ms</span>`;
    case 'sound': {
      const hasMissingSound = Boolean(step.soundId && !sounds.some(s => s.id === step.soundId));
      return `
        <select class="form-input" data-sfield="soundId" style="flex:2;">
          ${hasMissingSound ? `<option value="${esc(step.soundId)}" selected>⚠️ ${esc(step.soundId)} (Tersimpan)</option>` : ''}
          ${sounds.map(s => `<option value="${esc(s.id)}" ${s.id === step.soundId ? 'selected' : ''}>🎵 ${esc(s.name)}</option>`).join('')}
        </select>
        <input type="number" class="form-input" data-sfield="screen" value="${Number(step.screen) || 1}" min="1" max="5" title="Screen 1-5" style="max-width:75px;">
      `;
    }
    case 'tts':
      return `
        <input type="text" class="form-input" data-sfield="template" value="${esc(step.template || 'Terima kasih atas dukungannya!')}" placeholder="Teks / {nickname}, {comment}, {giftname}" style="flex:2; min-width:180px;">
        <select class="form-input" data-sfield="voice" style="flex:1; min-width:130px;">
          <option value="">Suara Default</option>
          ${voices.map(v => `<option value="${esc(v.id)}" ${v.id === step.voice ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}
        </select>
      `;
    case 'screen_alert':
      return `
        <input type="number" class="form-input" data-sfield="screen" value="${Number(step.screen) || 1}" min="1" max="5" title="Screen 1-5" style="max-width:65px;">
        <input type="text" class="form-input" data-sfield="title" value="${esc(step.title || '{nickname}')}" placeholder="Judul Alert" style="flex:1; min-width:110px;">
        <input type="text" class="form-input" data-sfield="subtitle" value="${esc(step.subtitle || '')}" placeholder="Subjudul" style="flex:1; min-width:110px;">
        <input type="text" class="form-input" data-sfield="mediaUrl" value="${esc(step.mediaUrl || '')}" placeholder="URL /media/..." style="flex:1; min-width:120px;">
        <input type="hidden" data-sfield="soundUrl" value="${esc(step.soundUrl || '')}">
        <input type="hidden" data-sfield="color" value="${esc(step.color || '')}">
        <button type="button" class="btn-sm btn-pick-step-media">🗂️</button>
        <input type="number" class="form-input" data-sfield="durationMs" value="${Number(step.durationMs) || 4000}" min="500" max="30000" title="Durasi ms" style="max-width:85px;">
      `;
    case 'obs_scene':
      return `
        <input type="text" class="form-input" list="dl-obs-scenes" data-sfield="sceneName" value="${esc(step.sceneName || '')}" placeholder="Nama Scene OBS" style="flex:2;">
        <input type="number" class="form-input" data-sfield="durationSec" value="${Number(step.durationSec) || 0}" min="0" placeholder="Revert (dtk, 0=permanen)" style="max-width:130px;">
      `;
    case 'obs_source':
      return `
        <input type="text" class="form-input" list="dl-obs-scenes" data-sfield="sceneName" value="${esc(step.sceneName || '')}" placeholder="Scene (kosong=aktif)" style="flex:1;">
        <input type="text" class="form-input" list="dl-obs-sources" data-sfield="sourceName" value="${esc(step.sourceName || '')}" placeholder="Nama Source OBS" style="flex:1;">
        <select class="form-input" data-sfield="enabled" style="max-width:110px;">
          <option value="true" ${step.enabled !== false ? 'selected' : ''}>👁️ Tampilkan</option>
          <option value="false" ${step.enabled === false ? 'selected' : ''}>🙈 Sembunyikan</option>
        </select>
        <input type="number" class="form-input" data-sfield="durationSec" value="${Number(step.durationSec) || 0}" min="0" placeholder="Revert (dtk)" style="max-width:95px;">
      `;
    case 'obs_filter':
      return `
        <input type="text" class="form-input" list="dl-obs-sources" data-sfield="sourceName" value="${esc(step.sourceName || '')}" placeholder="Source / Scene" style="flex:1;">
        <input type="text" class="form-input" list="dl-obs-filters" data-sfield="filterName" value="${esc(step.filterName || '')}" placeholder="Nama Filter OBS" style="flex:1;">
        <input type="number" class="form-input" data-sfield="durationSec" value="${Number(step.durationSec) || 8}" min="1" placeholder="Durasi dtk" style="max-width:95px;">
      `;
    case 'obs_mute':
      return `
        <input type="text" class="form-input" list="dl-obs-inputs" data-sfield="inputName" value="${esc(step.inputName || 'Mic/Aux')}" placeholder="Audio Input OBS" style="flex:2;">
        <input type="number" class="form-input" data-sfield="durationSec" value="${Number(step.durationSec) || 10}" min="1" placeholder="Durasi dtk" style="max-width:110px;">
      `;
    case 'obs_text':
      return `
        <input type="text" class="form-input" list="dl-obs-inputs" data-sfield="inputName" value="${esc(step.inputName || '')}" placeholder="Nama Text GDI+/FreeType Input" style="flex:1;">
        <input type="text" class="form-input" data-sfield="textTemplate" value="${esc(step.textTemplate || 'Top Gifter: {nickname}')}" placeholder="Teks Template ({nickname}, {giftname})" style="flex:2;">
      `;
    case 'obs_replay':
      return `<span class="action-card-meta">Menyimpan klip terakhir dari OBS Replay Buffer (memerlukan Replay Buffer aktif di OBS Studio).</span>`;
    case 'timer_add':
      return `<input type="number" class="form-input" data-sfield="seconds" value="${Number(step.seconds) || 30}" placeholder="Detik (+/-)" style="max-width:140px;"> <span class="action-card-meta">detik ke Subathon Timer</span>`;
    case 'spin_wheel':
      return `<span class="action-card-meta">Memutar Spin Wheel / Roda Gacha di Overlay &amp; menjalankan efek pemenang.</span>`;
    case 'custom_goal':
      return `
        <select class="form-input" data-sfield="goalType" style="flex:1;">
          ${goals.map(g => `<option value="${g}" ${g === (step.goalType || 'custom_1') ? 'selected' : ''}>${g}</option>`).join('')}
        </select>
        <input type="number" class="form-input" data-sfield="delta" value="${Number(step.delta) || 1}" placeholder="Tambah Nilai" style="max-width:120px;">
      `;
    case 'webhook':
      return `<input type="text" class="form-input" data-sfield="note" value="${esc(step.payload?.note || '')}" placeholder="Kirim event 'action' ke Outgoing Webhook URL" style="flex:1;">`;
    default:
      return '';
  }
}

function appendActionStepRow(step = { type: 'game_effect' }) {
  const container = document.getElementById('action-steps-container');
  if (!container) return;
  const row = document.createElement('div');
  row.className = 'action-step-row';
  row.innerHTML = `
    <select class="form-input" data-sfield="type" style="max-width:210px; margin-bottom:0;">
      ${STEP_TYPES.map(t => `<option value="${t.id}" ${t.id === (step.type || 'game_effect') ? 'selected' : ''}>${t.label}</option>`).join('')}
    </select>
    <div class="action-step-fields">${renderStepFieldsHtml(step)}</div>
    <button type="button" class="btn-sm danger btn-del-step" title="Hapus Step">✕</button>
  `;
  container.appendChild(row);
}

window.openActionBuilder = (actionId = '') => {
  const act = actionId ? (actionsData?.actions || []).find(a => a.id === actionId) : null;
  document.getElementById('action-edit-id').value = act?.id || '';
  document.getElementById('action-edit-name').value = act?.name || '';
  document.getElementById('action-edit-desc').value = act?.description || '';
  document.getElementById('action-edit-priority').value = act?.priority || 'normal';

  const container = document.getElementById('action-steps-container');
  if (container) {
    container.innerHTML = '';
    const steps = act?.steps?.length ? act.steps : [{ type: 'game_effect', effectId: getFirstEffectId() }];
    steps.forEach(s => appendActionStepRow(s));
  }
  updateObsDatalists();
  openModal('modal-action-builder');
};

document.getElementById('btn-new-action')?.addEventListener('click', () => window.openActionBuilder(''));
document.getElementById('btn-action-add-step')?.addEventListener('click', () => appendActionStepRow({ type: 'delay', ms: 500 }));

document.getElementById('action-steps-container')?.addEventListener('change', (e) => {
  if (e.target.dataset.sfield === 'type') {
    const row = e.target.closest('.action-step-row');
    const fieldsEl = row?.querySelector('.action-step-fields');
    if (fieldsEl) fieldsEl.innerHTML = renderStepFieldsHtml({ type: e.target.value });
  }
});

document.getElementById('action-steps-container')?.addEventListener('click', (e) => {
  const delBtn = e.target.closest('.btn-del-step');
  if (delBtn) {
    delBtn.closest('.action-step-row')?.remove();
    return;
  }
  const pickBtn = e.target.closest('.btn-pick-step-media');
  if (pickBtn) {
    const input = pickBtn.closest('.action-step-fields')?.querySelector('[data-sfield="mediaUrl"]');
    openMediaLibraryModal((url) => {
      if (input) input.value = url;
    });
  }
});

document.getElementById('btn-action-save')?.addEventListener('click', async () => {
  const name = document.getElementById('action-edit-name')?.value.trim();
  if (!name) return toast('Nama Action wajib diisi!', 'error');
  const id = document.getElementById('action-edit-id')?.value.trim() || undefined;
  const description = document.getElementById('action-edit-desc')?.value.trim() || '';
  const priority = document.getElementById('action-edit-priority')?.value || 'normal';

  const rows = Array.from(document.querySelectorAll('#action-steps-container .action-step-row'));
  if (rows.length === 0) return toast('Tambahkan minimal 1 step pada Action!', 'error');
  const steps = rows.map(row => {
    const type = row.querySelector('[data-sfield="type"]')?.value || 'delay';
    const get = (f) => row.querySelector(`[data-sfield="${f}"]`);
    switch (type) {
      case 'game_effect':
        return { type, effectId: get('effectId')?.value || '', multiplyByRepeat: true };
      case 'delay':
        return { type, ms: Number(get('ms')?.value) || 500 };
      case 'sound':
        return { type, soundId: get('soundId')?.value || '', screen: Number(get('screen')?.value) || 1 };
      case 'tts':
        return { type, template: get('template')?.value || '', voice: get('voice')?.value || '' };
      case 'screen_alert':
        return {
          type,
          screen: Number(get('screen')?.value) || 1,
          title: get('title')?.value || '',
          subtitle: get('subtitle')?.value || '',
          mediaUrl: get('mediaUrl')?.value || '',
          soundUrl: get('soundUrl')?.value || '',
          color: get('color')?.value || '',
          durationMs: Number(get('durationMs')?.value) || 4000
        };
      case 'obs_scene':
        return { type, sceneName: get('sceneName')?.value.trim() || '', durationSec: Number(get('durationSec')?.value) || 0 };
      case 'obs_source':
        return {
          type,
          sceneName: get('sceneName')?.value.trim() || '',
          sourceName: get('sourceName')?.value.trim() || '',
          enabled: get('enabled')?.value !== 'false',
          durationSec: Number(get('durationSec')?.value) || 0
        };
      case 'obs_filter':
        return { type, sourceName: get('sourceName')?.value.trim() || '', filterName: get('filterName')?.value.trim() || '', durationSec: Number(get('durationSec')?.value) || 8 };
      case 'obs_mute':
        return { type, inputName: get('inputName')?.value.trim() || '', durationSec: Number(get('durationSec')?.value) || 10 };
      case 'obs_text':
        return { type, inputName: get('inputName')?.value.trim() || '', textTemplate: get('textTemplate')?.value || '' };
      case 'timer_add':
        return { type, seconds: Number(get('seconds')?.value) || 0 };
      case 'custom_goal':
        return { type, goalType: get('goalType')?.value || 'custom_1', delta: Number(get('delta')?.value) || 1 };
      case 'webhook':
        return { type, payload: { note: get('note')?.value || '' } };
      default:
        return { type };
    }
  });

  const res = await api('POST', '/api/actions', { id, name, description, priority, steps });
  if (res.success && res.data) {
    actionsData = res.data;
    renderActionsAndMatrix();
    safeRenderConfigurator();
    renderWidgetsTab(false);
    closeModal('modal-action-builder');
    toast(`Action "${name}" disimpan!`, 'success');
  } else {
    toast(res.error || 'Gagal menyimpan Action', 'error');
  }
});

// Event Rules Matrix Editor
function openEventRuleEditor(rule = null) {
  const editor = document.getElementById('event-rule-editor');
  if (!editor) return;
  document.getElementById('rule-edit-id').value = rule?.id || '';
  document.getElementById('rule-name').value = rule?.name || '';
  document.getElementById('rule-event-type').value = rule?.eventType || 'gift';
  document.getElementById('rule-gift-id').value = rule?.giftId || '';
  document.getElementById('rule-min-coins').value = rule?.minCoins ?? 0;
  const maxCoinsEl = document.getElementById('rule-max-coins');
  if (maxCoinsEl) maxCoinsEl.value = rule?.maxCoins ?? 0;
  document.getElementById('rule-min-amount').value = rule?.minAmount ?? 0;
  document.getElementById('rule-command').value = rule?.command || '';
  document.getElementById('rule-role').value = rule?.allowedRole || 'everyone';
  const minGifterEl = document.getElementById('rule-min-gifter');
  if (minGifterEl) minGifterEl.value = rule?.minGifterLevel ?? 1;
  document.getElementById('rule-cooldown').value = rule?.cooldownSec ?? 0;
  document.getElementById('rule-allowed-users').value = rule?.allowedUsers || '';
  document.getElementById('rule-enabled').checked = rule ? rule.enabled !== false : true;

  const checksEl = document.getElementById('rule-actions-checks');
  const selectedIds = new Set(Array.isArray(rule?.actionIds) ? rule.actionIds : []);
  const actions = actionsData?.actions || [];
  if (checksEl) {
    checksEl.innerHTML = actions.length === 0
      ? '<span class="action-card-meta">Buat Action terlebih dahulu di atas.</span>'
      : actions.map(a => `<label class="checkbox-label" style="margin:0; font-size:12px;"><input type="checkbox" value="${esc(a.id)}" ${selectedIds.has(a.id) ? 'checked' : ''}> ⚡ ${esc(a.name)}</label>`).join('');
  }
  editor.style.display = 'flex';
}

document.getElementById('btn-add-event-rule')?.addEventListener('click', () => openEventRuleEditor(null));
document.getElementById('btn-cancel-event-rule')?.addEventListener('click', () => {
  const editor = document.getElementById('event-rule-editor');
  if (editor) editor.style.display = 'none';
});

window.editEventRule = (id) => {
  const rule = (actionsData?.events || []).find(r => r.id === id);
  if (rule) openEventRuleEditor(rule);
};

window.deleteEventRule = async (id) => {
  const res = await api('DELETE', `/api/events-matrix/${encodeURIComponent(id)}`);
  if (res.success) {
    actionsData = await api('GET', '/api/actions');
    renderActionsAndMatrix();
    toast('Event Rule dihapus.', 'info');
  }
};

document.getElementById('btn-save-event-rule')?.addEventListener('click', async () => {
  const actionIds = Array.from(document.querySelectorAll('#rule-actions-checks input:checked')).map(c => c.value);
  if (actionIds.length === 0) {
    return toast('Pilih minimal 1 Target Action untuk Event Rule ini!', 'error');
  }
  const rawMinGifter = parseInt(document.getElementById('rule-min-gifter')?.value, 10);
  const payload = {
    id: document.getElementById('rule-edit-id')?.value.trim() || undefined,
    name: document.getElementById('rule-name')?.value.trim() || undefined,
    eventType: document.getElementById('rule-event-type')?.value || 'gift',
    giftId: document.getElementById('rule-gift-id')?.value.trim() || '',
    minCoins: Math.max(0, Number(document.getElementById('rule-min-coins')?.value) || 0),
    maxCoins: Math.max(0, Number(document.getElementById('rule-max-coins')?.value) || 0),
    minAmount: Math.max(0, Number(document.getElementById('rule-min-amount')?.value) || 0),
    command: document.getElementById('rule-command')?.value.trim() || '',
    allowedRole: document.getElementById('rule-role')?.value || 'everyone',
    minGifterLevel: Number.isFinite(rawMinGifter) ? Math.max(0, rawMinGifter) : 1,
    cooldownSec: Math.max(0, Number(document.getElementById('rule-cooldown')?.value) || 0),
    allowedUsers: document.getElementById('rule-allowed-users')?.value.trim() || '',
    enabled: document.getElementById('rule-enabled')?.checked ?? true,
    actionIds
  };
  const res = await api('POST', '/api/events-matrix', payload);
  if (res.success && res.data) {
    actionsData = res.data;
    document.getElementById('event-rule-editor').style.display = 'none';
    renderActionsAndMatrix();
    toast('Event Rule Matrix disimpan!', 'success');
  } else {
    toast(res.error || 'Gagal menyimpan Event Rule', 'error');
  }
});

// Export & Import Actions Bundle
document.getElementById('btn-export-actions')?.addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(actionsData || { version: 1, actions: [], events: [] }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `agiva-actions-bundle-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

document.getElementById('btn-import-actions')?.addEventListener('click', () => {
  document.getElementById('actions-import-file')?.click();
});

document.getElementById('actions-import-file')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const res = await api('POST', '/api/actions/import', parsed);
    if (res.success && res.data) {
      actionsData = res.data;
      renderActionsAndMatrix();
      safeRenderConfigurator();
      renderWidgetsTab(false);
      toast('Bundle Actions & Event Matrix berhasil di-import!', 'success');
    } else {
      toast(res.error || 'Gagal import actions bundle', 'error');
    }
  } catch (err) {
    toast('File JSON tidak valid: ' + err.message, 'error');
  }
  e.target.value = '';
});

// Media Library Modal
async function refreshMediaLibrary() {
  const grid = document.getElementById('media-library-grid');
  if (!grid) return;
  try {
    mediaFiles = await api('GET', '/api/media');
    if (!Array.isArray(mediaFiles) || mediaFiles.length === 0) {
      grid.innerHTML = '<div class="form-hint">Belum ada file di Media Library. Klik <strong>+ Upload Media</strong> di kanan atas.</div>';
      return;
    }
    grid.innerHTML = mediaFiles.map(item => {
      const ext = (item.filename.split('.').pop() || '').toLowerCase();
      const isImg = ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext);
      const isVid = ['mp4', 'webm'].includes(ext);
      const preview = isImg
        ? `<img class="media-thumb" src="${esc(item.url)}" alt="" loading="lazy">`
        : `<div class="media-thumb">${isVid ? '🎬' : '🔊'}</div>`;
      return `
        <div class="media-card">
          ${preview}
          <div class="media-name" title="${esc(item.filename)}">${esc(item.filename)}</div>
          <div class="action-card-meta">${Math.max(1, Math.round((item.size || 0) / 1024))} KB</div>
          <div class="input-row">
            ${activeMediaPickCallback
              ? `<button type="button" class="btn-sm success" style="flex:1" onclick="pickMediaUrl('${esc(item.url)}')">✔ Pilih</button>`
              : `<button type="button" class="btn-sm" style="flex:1" onclick="copyMediaUrl('${esc(item.url)}')">📋 Copy</button>`}
            <button type="button" class="btn-sm danger" onclick="deleteMediaFile('${esc(item.filename)}')">✕</button>
          </div>
        </div>
      `;
    }).join('');
  } catch {}
}

function openMediaLibraryModal(pickCb = null) {
  activeMediaPickCallback = pickCb;
  const hint = document.getElementById('media-library-hint');
  if (hint) {
    hint.textContent = pickCb
      ? 'Klik "✔ Pilih" pada gambar/GIF/video/audio untuk langsung memasangnya ke step Screen Alert.'
      : 'Upload file media sekali (maks 10MB) lalu salin URL /media/... atau pilih langsung ke Screen Alert di Action Builder.';
  }
  openModal('modal-media-library');
  refreshMediaLibrary();
}

window.pickMediaUrl = (url) => {
  if (typeof activeMediaPickCallback === 'function') {
    activeMediaPickCallback(url);
  }
  activeMediaPickCallback = null;
  closeModal('modal-media-library');
};

window.copyMediaUrl = (url) => {
  const full = `${location.origin}${url}`;
  navigator.clipboard?.writeText(full);
  toast(`URL disalin: ${url}`, 'success');
};

window.deleteMediaFile = async (filename) => {
  const res = await api('DELETE', `/api/media/${encodeURIComponent(filename)}`);
  if (res.success) {
    await refreshMediaLibrary();
    toast('File media dihapus.', 'info');
  }
};

document.getElementById('btn-open-media-library')?.addEventListener('click', () => openMediaLibraryModal(null));
document.getElementById('btn-open-media-from-tts')?.addEventListener('click', () => openMediaLibraryModal(null));

document.getElementById('media-upload-input')?.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) {
    toast('Ukuran file media maksimal 10 MB!', 'error');
    e.target.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = async () => {
    const res = await api('POST', '/api/media/upload', { filename: file.name, dataBase64: reader.result });
    if (res.success) {
      await refreshMediaLibrary();
      toast(`Media "${res.item.filename}" di-upload!`, 'success');
    } else {
      toast(res.error || 'Gagal upload media', 'error');
    }
  };
  reader.readAsDataURL(file);
  e.target.value = '';
});

// ─── Phase 3: Mini-Games, Points Economy, Chatbot & Interval Timers ─
document.getElementById('btn-copy-lastx')?.addEventListener('click', () => {
  const type = document.getElementById('lastx-type-select')?.value || 'follower';
  const fullUrl = `${getOverlayBaseOrigin()}/overlay?widget=last&type=${encodeURIComponent(type)}`;
  navigator.clipboard?.writeText(fullUrl);
  toast(`Disalin URL Last "${type}": ${fullUrl}`, 'success');
});

function syncMiniGamesUi(force = false) {
  if (!widgetState) return;
  const gb = widgetState.giftBattle || {};
  const gbBadge = document.getElementById('gb-status-badge');
  if (gbBadge) {
    const l = gb.left?.score || 0;
    const r = gb.right?.score || 0;
    gbBadge.textContent = gb.active ? `LIVE (${l} vs ${r})` : (gb.winner ? `🏆 ${gb.winner.label}` : `IDLE (${l} vs ${r})`);
  }
  if (force || !miniGamesHydrated) {
    setWidgetInputIfIdle('gb-title', gb.title || '⚔️ GIFT BATTLE', force);
    setWidgetInputIfIdle('gb-target', gb.target || 50, force);
    setWidgetInputIfIdle('gb-left-label', gb.left?.label || 'TEAM A (Rose)', force);
    setWidgetInputIfIdle('gb-left-gift', gb.left?.giftId || 5655, force);
    setWidgetInputIfIdle('gb-right-label', gb.right?.label || 'TEAM B (Doughnut)', force);
    setWidgetInputIfIdle('gb-right-gift', gb.right?.giftId || 5879, force);
  }

  const cm = widgetState.coinMatch || {};
  const cmBadge = document.getElementById('cm-status-badge');
  if (cmBadge) {
    cmBadge.textContent = cm.active ? `LIVE (${cm.remainingSec}s)` : `IDLE (${cm.durationSec || 120}s)`;
  }
  if (force || !miniGamesHydrated) {
    setWidgetInputIfIdle('cm-duration', cm.durationSec || 120, force);
  }

  const lk = widgetState.likeathon || {};
  const lkBadge = document.getElementById('lk-status-badge');
  if (lkBadge) {
    lkBadge.textContent = lk.active ? `LIVE (-${lk.decayPercent}%/${lk.decayIntervalSec}s)` : 'IDLE';
  }
  if (force || !miniGamesHydrated) {
    setWidgetInputIfIdle('lk-decay-pct', lk.decayPercent ?? 10, force);
    setWidgetInputIfIdle('lk-decay-sec', lk.decayIntervalSec ?? 10, force);
  }

  if (force || !miniGamesHydrated) {
    const slots = widgetState.giftCounters || [];
    [1, 2, 3].forEach((n, idx) => {
      const s = slots[idx] || {};
      setWidgetCheckIfIdle(`gc-${n}-en`, s.enabled, force);
      setWidgetInputIfIdle(`gc-${n}-label`, s.label || '', force);
      setWidgetInputIfIdle(`gc-${n}-gift`, s.giftId || '', force);
      setWidgetInputIfIdle(`gc-${n}-target`, s.target ?? 0, force);
    });
    const cj = widgetState.coinJar || {};
    setWidgetInputIfIdle('cj-capacity', cj.capacityCoins || 500, force);

    const pb = widgetState.penaltyBattle || {};
    setWidgetInputIfIdle('pb-min-coins', pb.minCoinsToShoot || 5, force);

    const sb = widgetState.streamBuddies || {};
    setWidgetInputIfIdle('sb-max-buddies', sb.maxBuddies || 8, force);

    const sfx = widgetState.seasonalFx || {};
    setWidgetInputIfIdle('seasonal-fx-mode', sfx.mode || 'snow', force);

    const soc = widgetState.socials || {};
    if (Array.isArray(soc.items) && soc.items.length > 0) {
      const str = soc.items.map(it => `${it.platform}:${it.handle}`).join(', ');
      setWidgetInputIfIdle('socials-handles-input', str, force);
    }
  }
  const pb = widgetState.penaltyBattle || {};
  const pbBadge = document.getElementById('pb-status-badge');
  if (pbBadge) {
    pbBadge.textContent = `GOL ${pb.goals || 0} : ${pb.saves || 0} SAVE`;
  }
  miniGamesHydrated = true;
}

document.getElementById('btn-pb-shoot')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/penalty-battle', { action: 'shoot', user: 'Streamer_Test' });
  if (res.penaltyBattle) {
    widgetState.penaltyBattle = res.penaltyBattle;
    syncMiniGamesUi(false);
    toast(res.result?.isGoal ? '⚽ GOOOLL!' : '🧤 DITANGKAP KIPER!', res.result?.isGoal ? 'success' : 'info');
  }
});

document.getElementById('btn-pb-save')?.addEventListener('click', async () => {
  const minCoinsToShoot = Number(document.getElementById('pb-min-coins')?.value) || 5;
  const res = await api('POST', '/api/widgets/penalty-battle', { action: 'config', minCoinsToShoot, active: true });
  if (res.penaltyBattle) {
    widgetState.penaltyBattle = res.penaltyBattle;
    syncMiniGamesUi(false);
    toast('Pengaturan Penalty Battle disimpan!', 'success');
  }
});

document.getElementById('btn-pb-reset')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/penalty-battle', { action: 'reset' });
  if (res.penaltyBattle) {
    widgetState.penaltyBattle = res.penaltyBattle;
    syncMiniGamesUi(false);
    toast('Skor Penalty Battle di-reset.', 'info');
  }
});

document.getElementById('btn-extra-overlays-save')?.addEventListener('click', async () => {
  const maxBuddies = Number(document.getElementById('sb-max-buddies')?.value) || 8;
  const mode = document.getElementById('seasonal-fx-mode')?.value || 'snow';
  const rawSoc = document.getElementById('socials-handles-input')?.value.trim() || '';

  await api('POST', '/api/widgets/stream-buddies', { enabled: true, maxBuddies });
  await api('POST', '/api/widgets/seasonal-fx', { enabled: true, mode });

  if (rawSoc) {
    const iconMap = { tiktok: '🎵', instagram: '📸', youtube: '▶️', saweria: '💸', discord: '💬', twitter: '🐦' };
    const items = rawSoc.split(',').map(part => {
      const [plat, ...rest] = part.trim().split(':');
      const handle = rest.length > 0 ? rest.join(':').trim() : plat.trim();
      const platform = (rest.length > 0 ? plat.trim() : 'tiktok').toLowerCase();
      return { platform, icon: iconMap[platform] || '🔗', handle };
    }).filter(it => it.handle);
    if (items.length > 0) {
      await api('POST', '/api/widgets/socials', { enabled: true, items });
    }
  }
  toast('Stream Buddies, Social Rotator & Seasonal FX diperbarui!', 'success');
});

function readGiftBattlePayload(action) {
  return {
    action,
    title: document.getElementById('gb-title')?.value || '⚔️ GIFT BATTLE',
    target: Number(document.getElementById('gb-target')?.value) || 50,
    left: {
      label: document.getElementById('gb-left-label')?.value || 'TEAM A',
      giftId: document.getElementById('gb-left-gift')?.value || 5655
    },
    right: {
      label: document.getElementById('gb-right-label')?.value || 'TEAM B',
      giftId: document.getElementById('gb-right-gift')?.value || 5879
    }
  };
}
document.getElementById('btn-gb-start')?.addEventListener('click', () => api('POST', '/api/widgets/gift-battle', readGiftBattlePayload('start')));
document.getElementById('btn-gb-stop')?.addEventListener('click', () => api('POST', '/api/widgets/gift-battle', { action: 'stop' }));
document.getElementById('btn-gb-reset')?.addEventListener('click', () => api('POST', '/api/widgets/gift-battle', { action: 'reset' }));

document.getElementById('btn-cm-start')?.addEventListener('click', () => api('POST', '/api/widgets/coin-match', { action: 'start', durationSec: Number(document.getElementById('cm-duration')?.value) || 120 }));
document.getElementById('btn-cm-end')?.addEventListener('click', () => api('POST', '/api/widgets/coin-match', { action: 'end' }));
document.getElementById('btn-cm-winners')?.addEventListener('click', () => api('POST', '/api/widgets/coin-match', { action: 'show_winners' }));
document.getElementById('btn-cm-reset')?.addEventListener('click', () => api('POST', '/api/widgets/coin-match', { action: 'reset' }));

document.getElementById('btn-lk-start')?.addEventListener('click', () => api('POST', '/api/widgets/likeathon', {
  action: 'start',
  decayPercent: Number(document.getElementById('lk-decay-pct')?.value) || 10,
  decayIntervalSec: Number(document.getElementById('lk-decay-sec')?.value) || 10
}));
document.getElementById('btn-lk-stop')?.addEventListener('click', () => api('POST', '/api/widgets/likeathon', { action: 'stop' }));
document.getElementById('btn-lk-reset')?.addEventListener('click', () => api('POST', '/api/widgets/likeathon', { action: 'reset' }));

document.getElementById('btn-gc-save')?.addEventListener('click', async () => {
  const slots = [1, 2, 3].map(n => ({
    id: `slot_${n}`,
    enabled: Boolean(document.getElementById(`gc-${n}-en`)?.checked),
    label: document.getElementById(`gc-${n}-label`)?.value || `Slot ${n}`,
    giftId: document.getElementById(`gc-${n}-gift`)?.value || '',
    target: Number(document.getElementById(`gc-${n}-target`)?.value) || 0
  }));
  await api('POST', '/api/widgets/gift-counters', { slots });
  toast('Gift Counters disimpan!', 'success');
});

document.getElementById('btn-cj-save')?.addEventListener('click', async () => {
  const capacityCoins = Number(document.getElementById('cj-capacity')?.value) || 500;
  await api('POST', '/api/widgets/coin-jar', { action: 'config', capacityCoins, enabled: true });
  toast('Kapasitas Coin Jar diperbarui!', 'success');
});
document.getElementById('btn-cj-reset')?.addEventListener('click', () => api('POST', '/api/widgets/coin-jar', { action: 'reset' }));
document.getElementById('btn-records-reset')?.addEventListener('click', async () => {
  await api('POST', '/api/widgets/records/reset');
  toast('Top Gift, Top Streak & Last X di-reset!', 'info');
});

// Loyalty Points Rendering & Controls
function renderLoyaltyTab(force = false) {
  if (!pointsState) return;
  const cfg = pointsState.config || {};
  if (force || !loyaltyFormHydrated) {
    setWidgetCheckIfIdle('pts-enabled', cfg.enabled !== false, force);
    setWidgetInputIfIdle('pts-currency-name', cfg.currencyName || 'Agiva Points', force);
    setWidgetInputIfIdle('pts-currency-symbol', cfg.currencySymbol || '⭐', force);
    setWidgetInputIfIdle('pts-per-coin', cfg.pointsPerCoin ?? 10, force);
    setWidgetInputIfIdle('pts-per-likes', cfg.pointsPer100Likes ?? 5, force);
    setWidgetInputIfIdle('pts-per-follow', cfg.pointsPerFollow ?? 25, force);
    setWidgetInputIfIdle('pts-per-share', cfg.pointsPerShare ?? 15, force);
    setWidgetInputIfIdle('pts-per-sub', cfg.pointsPerSub ?? 200, force);
    setWidgetInputIfIdle('pts-per-chat', cfg.pointsPerChat ?? 2, force);
    setWidgetInputIfIdle('pts-sub-bonus', cfg.subBonusPercent ?? 50, force);
    setWidgetInputIfIdle('pts-spin-cost', cfg.spinCostPoints ?? 50, force);
    setWidgetInputIfIdle('pts-tts-cost', cfg.ttsCostPoints ?? 0, force);
    loyaltyFormHydrated = true;
  }

  const dropBadge = document.getElementById('pts-drop-badge');
  if (dropBadge) {
    const d = pointsState.activeDrop;
    dropBadge.textContent = d?.active ? `🎁 DROP ${d.keyword} (${d.winners?.length || 0}/${d.maxWinners || 5})` : 'DROP IDLE';
  }
  const chBadge = document.getElementById('pts-challenge-badge');
  if (chBadge) {
    chBadge.textContent = pointsState.challenge?.active ? '🏁 CHALLENGE AKTIF' : 'NORMAL';
  }

  const lbEl = document.getElementById('pts-leaderboard-list');
  if (lbEl) {
    const lb = pointsState.leaderboard || [];
    const sym = cfg.currencySymbol || '⭐';
    lbEl.innerHTML = lb.length === 0
      ? '<div class="form-hint">Belum ada penonton tercatat.</div>'
      : lb.slice(0, 15).map((u, i) => `
        <div class="loyalty-row">
          <span><strong>#${i + 1} @${esc(u.user)}</strong> · Lv.${u.level || 1}${u.isSub ? ' ⭐SUB' : ''}</span>
          <strong>${Number(u.points || 0).toLocaleString('id-ID')} ${esc(sym)}</strong>
        </div>
      `).join('');
  }

  const txEl = document.getElementById('pts-transactions-list');
  if (txEl) {
    const txs = pointsState.transactions || [];
    txEl.innerHTML = txs.length === 0
      ? '<div class="form-hint">Belum ada transaksi poin.</div>'
      : txs.slice(0, 20).map(tx => `
        <div class="loyalty-row">
          <span>@${esc(tx.user)} <span class="action-card-meta">(${esc(tx.reason || tx.type)})</span></span>
          <strong style="color:${tx.delta >= 0 ? 'var(--accent-green)' : 'var(--accent-red)'};">${tx.delta >= 0 ? '+' : ''}${tx.delta}</strong>
        </div>
      `).join('');
  }
}

document.getElementById('btn-pts-save')?.addEventListener('click', async () => {
  const payload = {
    enabled: Boolean(document.getElementById('pts-enabled')?.checked),
    currencyName: document.getElementById('pts-currency-name')?.value || 'Agiva Points',
    currencySymbol: document.getElementById('pts-currency-symbol')?.value || '⭐',
    pointsPerCoin: Number(document.getElementById('pts-per-coin')?.value) || 0,
    pointsPer100Likes: Number(document.getElementById('pts-per-likes')?.value) || 0,
    pointsPerFollow: Number(document.getElementById('pts-per-follow')?.value) || 0,
    pointsPerShare: Number(document.getElementById('pts-per-share')?.value) || 0,
    pointsPerSub: Number(document.getElementById('pts-per-sub')?.value) || 0,
    pointsPerChat: Number(document.getElementById('pts-per-chat')?.value) || 0,
    subBonusPercent: Number(document.getElementById('pts-sub-bonus')?.value) || 0,
    spinCostPoints: Number(document.getElementById('pts-spin-cost')?.value) || 0,
    ttsCostPoints: Number(document.getElementById('pts-tts-cost')?.value) || 0
  };
  const res = await api('PUT', '/api/points/config', payload);
  if (res.state) { pointsState = res.state; renderLoyaltyTab(true); }
  toast('Aturan Loyalty Points disimpan!', 'success');
});

document.getElementById('btn-pts-drop-start')?.addEventListener('click', async () => {
  const keyword = document.getElementById('pts-drop-keyword')?.value.trim() || '!get';
  const amount = Number(document.getElementById('pts-drop-amount')?.value) || 50;
  const res = await api('POST', '/api/points/drop', { action: 'start', keyword, amount });
  if (res.state) { pointsState = res.state; renderLoyaltyTab(false); }
  toast(`🎁 Points Drop "${keyword}" (+${amount}) dimulai!`, 'success');
});
document.getElementById('btn-pts-drop-stop')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/points/drop', { action: 'stop' });
  if (res.state) { pointsState = res.state; renderLoyaltyTab(false); }
  toast('Points Drop dihentikan.', 'info');
});
document.getElementById('btn-pts-challenge-start')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/points/challenge', { action: 'start' });
  if (res.state) { pointsState = res.state; renderLoyaltyTab(false); }
  toast('🏁 Challenge Mode dimulai (poin sementara direset ke 0)!', 'success');
});
document.getElementById('btn-pts-challenge-merge')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/points/challenge', { action: 'end', mode: 'merge' });
  if (res.state) { pointsState = res.state; renderLoyaltyTab(false); }
  toast('✅ Poin Challenge digabungkan ke saldo awal!', 'success');
});
document.getElementById('btn-pts-challenge-discard')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/points/challenge', { action: 'end', mode: 'discard' });
  if (res.state) { pointsState = res.state; renderLoyaltyTab(false); }
  toast('↩️ Poin dikembalikan seperti sebelum Challenge.', 'info');
});
document.getElementById('btn-pts-halving')?.addEventListener('click', async () => {
  const percent = Number(document.getElementById('pts-halving-pct')?.value) || 50;
  const res = await api('POST', '/api/points/halving', { percent });
  if (res.state) { pointsState = res.state; renderLoyaltyTab(false); }
  toast(`✂️ Halving -${percent}% diterapkan (${res.affected || 0} user)!`, 'info');
});
document.getElementById('btn-pts-adjust')?.addEventListener('click', async () => {
  const user = document.getElementById('pts-adj-user')?.value.trim();
  const delta = Number(document.getElementById('pts-adj-delta')?.value) || 0;
  if (!user || delta === 0) return toast('Masukkan username & jumlah +/- poin!', 'error');
  const res = await api('POST', '/api/points/adjust', { user, delta });
  if (res.state) { pointsState = res.state; renderLoyaltyTab(false); }
  toast(`Saldo @${user} diubah (${delta > 0 ? '+' : ''}${delta})!`, 'success');
});

// Active Chatbot Rendering & Controls
function renderChatbotSection(force = false) {
  if (!chatbotState) return;
  const cfg = chatbotState.config || {};
  if (force || !chatbotFormHydrated) {
    setWidgetCheckIfIdle('bot-enabled', cfg.enabled !== false, force);
    setWidgetCheckIfIdle('bot-send-tiktok', cfg.sendToTikTok, force);
    setWidgetInputIfIdle('bot-rate-limit', cfg.maxMessagesPer15Sec ?? 3, force);
    setWidgetCheckIfIdle('bot-welcome-enabled', cfg.welcomeEnabled, force);
    setWidgetInputIfIdle('bot-welcome-tpl', cfg.welcomeTemplate || '', force);
    setWidgetCheckIfIdle('bot-gift-enabled', cfg.thankGiftEnabled, force);
    setWidgetInputIfIdle('bot-gift-tpl', cfg.thankGiftTemplate || '', force);
    setWidgetCheckIfIdle('bot-follow-enabled', cfg.followReplyEnabled, force);
    setWidgetInputIfIdle('bot-follow-tpl', cfg.followTemplate || '', force);
    chatbotFormHydrated = true;
  }

  const cmdsEl = document.getElementById('bot-cmds-list');
  if (cmdsEl) {
    const cmds = cfg.customCommands || [];
    cmdsEl.innerHTML = cmds.length === 0
      ? '<div class="form-hint">Belum ada custom command chatbot.</div>'
      : cmds.map(c => `
        <div class="loyalty-row">
          <span><code>${esc(c.trigger)}</code> → ${esc(c.response)} ${c.costPoints > 0 ? `(${c.costPoints}⭐)` : ''}</span>
          <button type="button" class="btn-sm danger" onclick="deleteChatbotCmd('${esc(c.id)}')">✕</button>
        </div>
      `).join('');
  }

  const logsEl = document.getElementById('bot-logs-list');
  if (logsEl) {
    const logs = chatbotState.logs || [];
    logsEl.innerHTML = logs.length === 0
      ? '<div class="form-hint">Belum ada log pesan chatbot.</div>'
      : logs.slice(0, 15).map(l => `
        <div class="loyalty-row">
          <span>${esc(l.text)}</span>
          <span class="badge-pill">${esc(l.status || 'ok')}</span>
        </div>
      `).join('');
  }
}

window.deleteChatbotCmd = async (id) => {
  const res = await api('DELETE', `/api/chatbot/command/${encodeURIComponent(id)}`);
  if (res.state) { chatbotState = res.state; renderChatbotSection(false); }
};

document.getElementById('btn-bot-save')?.addEventListener('click', async () => {
  const payload = {
    enabled: Boolean(document.getElementById('bot-enabled')?.checked),
    sendToTikTok: Boolean(document.getElementById('bot-send-tiktok')?.checked),
    maxMessagesPer15Sec: Number(document.getElementById('bot-rate-limit')?.value) || 3,
    welcomeEnabled: Boolean(document.getElementById('bot-welcome-enabled')?.checked),
    welcomeTemplate: document.getElementById('bot-welcome-tpl')?.value || '',
    thankGiftEnabled: Boolean(document.getElementById('bot-gift-enabled')?.checked),
    thankGiftTemplate: document.getElementById('bot-gift-tpl')?.value || '',
    followReplyEnabled: Boolean(document.getElementById('bot-follow-enabled')?.checked),
    followTemplate: document.getElementById('bot-follow-tpl')?.value || ''
  };
  const res = await api('PUT', '/api/chatbot/config', payload);
  if (res.state) { chatbotState = res.state; renderChatbotSection(true); }
  toast('Pengaturan Active Chatbot disimpan!', 'success');
});

document.getElementById('btn-bot-cmd-add')?.addEventListener('click', async () => {
  const trigger = document.getElementById('bot-cmd-trigger')?.value.trim();
  const response = document.getElementById('bot-cmd-response')?.value.trim();
  if (!trigger || !response) return toast('Isi trigger & balasan command!', 'error');
  const res = await api('POST', '/api/chatbot/command', {
    trigger,
    response,
    costPoints: Number(document.getElementById('bot-cmd-cost')?.value) || 0,
    cooldownSec: Number(document.getElementById('bot-cmd-cd')?.value) || 5
  });
  if (res.state) {
    chatbotState = res.state;
    document.getElementById('bot-cmd-trigger').value = '';
    document.getElementById('bot-cmd-response').value = '';
    renderChatbotSection(false);
    toast(`Command "${trigger}" ditambahkan!`, 'success');
  }
});

document.getElementById('btn-bot-send')?.addEventListener('click', async () => {
  const text = document.getElementById('bot-test-msg')?.value.trim();
  if (!text) return;
  const res = await api('POST', '/api/chatbot/send', { text });
  if (res.state) { chatbotState = res.state; renderChatbotSection(false); }
  document.getElementById('bot-test-msg').value = '';
  toast('Pesan chatbot dikirim ke Chat Overlay / TikTok!', 'success');
});

document.getElementById('btn-bot-logs-clear')?.addEventListener('click', async () => {
  await api('DELETE', '/api/chatbot/logs');
  if (chatbotState) chatbotState.logs = [];
  renderChatbotSection(false);
});

// Interval Timers Rendering & Controls
function renderIntervalsSection() {
  if (!intervalsState) return;
  setWidgetCheckIfIdle('iv-only-live', intervalsState.onlyWhenLive !== false, false);

  const actSel = document.getElementById('iv-action-id');
  if (actSel) {
    const cur = actSel.value;
    actSel.innerHTML = '<option value="">-- Pilih Action --</option>' +
      (actionsData?.actions || []).map(a => `<option value="${esc(a.id)}">⚡ ${esc(a.name)}</option>`).join('');
    if (cur) actSel.value = cur;
  }

  const listEl = document.getElementById('intervals-list');
  if (listEl) {
    const timers = intervalsState.timers || [];
    listEl.innerHTML = timers.length === 0
      ? '<div class="form-hint">Belum ada Interval Timer.</div>'
      : timers.map(t => `
        <div class="loyalty-row">
          <span><strong>⏰ ${esc(t.name)}</strong> · tiap ${t.intervalMinutes} menit (${esc(t.mode)})</span>
          <div class="input-row" style="margin:0;">
            <button type="button" class="btn-sm success" onclick="triggerIntervalNow('${esc(t.id)}')">▶ Jalankan</button>
            <button type="button" class="btn-sm danger" onclick="deleteIntervalTimer('${esc(t.id)}')">✕</button>
          </div>
        </div>
      `).join('');
  }
}

window.triggerIntervalNow = async (id) => {
  await api('POST', `/api/intervals/${encodeURIComponent(id)}/trigger`);
  toast('Interval timer dijalankan manual!', 'success');
};
window.deleteIntervalTimer = async (id) => {
  const res = await api('DELETE', `/api/intervals/${encodeURIComponent(id)}`);
  if (res.state) { intervalsState = res.state; renderIntervalsSection(); }
};

document.getElementById('iv-only-live')?.addEventListener('change', async (e) => {
  const res = await api('PUT', '/api/intervals/settings', { onlyWhenLive: Boolean(e.target.checked) });
  if (res.state) intervalsState = res.state;
});

document.getElementById('btn-iv-add')?.addEventListener('click', async () => {
  const name = document.getElementById('iv-name')?.value.trim() || 'Interval Timer';
  const intervalMinutes = Number(document.getElementById('iv-minutes')?.value) || 5;
  const mode = document.getElementById('iv-mode')?.value || 'chat';
  const actionId = document.getElementById('iv-action-id')?.value || '';
  const chatMessage = document.getElementById('iv-chat-msg')?.value.trim() || '';
  const dropAmount = Number(document.getElementById('iv-drop-amt')?.value) || 50;
  const res = await api('POST', '/api/intervals', { name, intervalMinutes, mode, actionId, chatMessage, dropAmount, enabled: true });
  if (res.state) {
    intervalsState = res.state;
    document.getElementById('iv-name').value = '';
    renderIntervalsSection();
    toast(`Interval "${name}" ditambahkan!`, 'success');
  }
});

// ─── Phase 4: Spotify Song Requests, Streamer.bot, Voicemod, IFTTT, LAN Remote & Ctrl+K ──
let spotifyState = null;
let streamerBotState = null;
let integrationsState = null;

function renderSpotifySection(populateInputs = true) {
  if (!spotifyState) return;
  const cfg = spotifyState.config || {};
  const badge = document.getElementById('spotify-status-badge');
  if (badge) {
    const label = !cfg.enabled
      ? 'OFF'
      : (cfg.mode === 'spotify' ? (cfg.hasSpotifyToken ? 'SPOTIFY OAUTH' : 'OAUTH NEEDED') : 'STANDALONE ACTIVE');
    badge.textContent = label;
    badge.style.background = cfg.enabled ? '#55efc4' : '#dfe6e9';
  }

  if (populateInputs) {
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    setVal('sp-enabled-select', cfg.enabled ? 'true' : 'false');
    setVal('sp-mode-select', cfg.mode || 'standalone');
    setVal('sp-cost-points', cfg.costPoints ?? 0);
    setVal('sp-allowed-role', cfg.allowedRole || 'all');
    setVal('sp-max-queue', cfg.maxQueueSize ?? 20);
    setVal('sp-max-user', cfg.maxPerUser ?? 3);
    setVal('sp-client-id', cfg.clientId || '');
    setVal('sp-client-secret', cfg.clientSecret || '');
    const expEl = document.getElementById('sp-allow-explicit');
    if (expEl) expEl.checked = Boolean(cfg.allowExplicit);
    const autoEl = document.getElementById('sp-autoplay-overlay');
    if (autoEl) autoEl.checked = cfg.autoPlayOverlayAudio !== false;
  }

  const npEl = document.getElementById('sp-now-playing');
  if (npEl) {
    const cur = spotifyState.currentTrack;
    if (cur) {
      npEl.innerHTML = `🎶 <strong>Sedang Diputar:</strong> ${esc(cur.title)} — <em>${esc(cur.artist)}</em> · Req by <code>@${esc(cur.requestedByName || cur.requestedBy)}</code>`;
    } else {
      npEl.textContent = 'Belum ada lagu yang sedang diputar. Ketik !play <judul lagu> di chat atau tambah manual di atas.';
    }
  }

  const qEl = document.getElementById('sp-queue-list');
  if (qEl) {
    const q = spotifyState.queue || [];
    qEl.innerHTML = q.length === 0
      ? '<div class="form-hint">Antrean lagu kosong.</div>'
      : q.map((item, idx) => `
        <div class="loyalty-row">
          <div>
            <strong>#${idx + 1} ${esc(item.title)}</strong> — <span class="form-hint">${esc(item.artist)}</span>
            <span class="badge-pill" style="margin-left:6px;">@${esc(item.requestedByName || item.requestedBy)}</span>
          </div>
          <button type="button" class="btn-sm danger" onclick="removeSpotifyQueueItem('${esc(item.id)}')">✕</button>
        </div>
      `).join('');
  }
}

window.removeSpotifyQueueItem = async (id) => {
  const res = await api('DELETE', `/api/spotify/queue/${encodeURIComponent(id)}`);
  if (res.state) {
    spotifyState = res.state;
    renderSpotifySection(false);
  }
};

document.getElementById('btn-sp-save')?.addEventListener('click', async () => {
  const patch = {
    enabled: document.getElementById('sp-enabled-select')?.value === 'true',
    mode: document.getElementById('sp-mode-select')?.value || 'standalone',
    costPoints: Number(document.getElementById('sp-cost-points')?.value) || 0,
    allowedRole: document.getElementById('sp-allowed-role')?.value || 'all',
    maxQueueSize: Number(document.getElementById('sp-max-queue')?.value) || 20,
    maxPerUser: Number(document.getElementById('sp-max-user')?.value) || 3,
    allowExplicit: Boolean(document.getElementById('sp-allow-explicit')?.checked),
    autoPlayOverlayAudio: Boolean(document.getElementById('sp-autoplay-overlay')?.checked),
    clientId: document.getElementById('sp-client-id')?.value.trim() || '',
    clientSecret: document.getElementById('sp-client-secret')?.value.trim() || ''
  };
  const res = await api('PUT', '/api/spotify/config', patch);
  if (res.state) {
    spotifyState = res.state;
    renderSpotifySection(true);
    toast('Pengaturan Spotify Song Request disimpan!', 'success');
  }
});

document.getElementById('btn-sp-oauth')?.addEventListener('click', async () => {
  const clientId = document.getElementById('sp-client-id')?.value.trim() || '';
  const clientSecret = document.getElementById('sp-client-secret')?.value.trim() || '';
  await api('PUT', '/api/spotify/config', { clientId, clientSecret, mode: 'spotify' });
  const res = await api('GET', '/api/spotify/auth-url');
  if (res.success && res.url) {
    openExternalUrl(res.url);
  } else {
    toast(res.error || 'Isi Spotify Client ID terlebih dahulu.', 'error');
  }
});

document.getElementById('btn-sp-copy-overlay')?.addEventListener('click', () => {
  const url = `${getOverlayBaseOrigin()}/overlay?widget=song-request`;
  navigator.clipboard?.writeText(url);
  toast(`URL Overlay Song Request disalin: ${url}`, 'success');
});

document.getElementById('btn-sp-add')?.addEventListener('click', async () => {
  const inp = document.getElementById('sp-manual-query');
  const query = inp?.value.trim() || '';
  if (!query) return toast('Masukkan judul lagu terlebih dahulu.', 'error');
  const res = await api('POST', '/api/spotify/request', { query, user: 'Streamer', force: true });
  if (res.success) {
    inp.value = '';
    spotifyState = res.state;
    renderSpotifySection(false);
    toast(`Ditambahkan: ${res.track?.title} — ${res.track?.artist}`, 'success');
  } else {
    toast(res.error || 'Gagal menambahkan lagu', 'error');
  }
});

document.getElementById('btn-sp-skip')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/spotify/skip', { user: 'Streamer' });
  if (res.state) {
    spotifyState = res.state;
    renderSpotifySection(false);
    toast('Lagu di-skip!', 'info');
  }
});

document.getElementById('btn-sp-clear')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/spotify/clear');
  if (res.state) {
    spotifyState = res.state;
    renderSpotifySection(false);
    toast('Antrean lagu dibersihkan.', 'info');
  }
});

function renderStreamerBotAndVoicemodSection(populateInputs = true) {
  const sb = streamerBotState || {};
  const vm = integrationsState?.voicemod || {};
  const presets = integrationsState?.iftttPresets || [];

  const sbBadge = document.getElementById('sb-status-badge');
  if (sbBadge) {
    const sbTxt = sb.isConnected ? 'SB CONNECTED' : (sb.enabled ? 'SB CONNECTING' : 'SB OFF');
    const vmTxt = vm.isConnected ? ' · VM ON' : '';
    sbBadge.textContent = `${sbTxt}${vmTxt}`;
    sbBadge.style.background = (sb.isConnected || vm.isConnected) ? '#55efc4' : '#dfe6e9';
  }

  if (populateInputs) {
    const sbEn = document.getElementById('sb-enabled-select');
    if (sbEn) sbEn.value = sb.enabled ? 'true' : 'false';
    const sbUrl = document.getElementById('sb-url-input');
    if (sbUrl && sb.url) sbUrl.value = sb.url;
    const sbAct = document.getElementById('sb-action-name');
    if (sbAct && sb.defaultActionName) sbAct.value = sb.defaultActionName;

    const vmEn = document.getElementById('vm-enabled-select');
    if (vmEn) vmEn.value = vm.enabled ? 'true' : 'false';
    const vmKey = document.getElementById('vm-apikey-input');
    if (vmKey && vm.apiKey) vmKey.value = vm.apiKey;
    const vmVoice = document.getElementById('vm-voice-select');
    if (vmVoice && vm.activeVoice) vmVoice.value = vm.activeVoice;
  }

  const iftttEl = document.getElementById('ifttt-presets-list');
  if (iftttEl && populateInputs) {
    iftttEl.innerHTML = presets.map((p, idx) => `
      <div class="loyalty-row" style="flex-wrap:wrap; gap:6px;">
        <div style="min-width:180px; font-weight:700; font-size:12px;">${esc(p.name)}</div>
        <input type="text" class="form-input ifttt-url-in" data-idx="${idx}" value="${esc(p.url || '')}" placeholder="https://maker.ifttt.com/trigger/.../with/key/..." style="flex:1; min-width:180px; margin-bottom:0; padding:5px 8px; font-size:11px;">
        <button type="button" class="btn-sm success" onclick="testIftttPreset('${esc(p.id)}')">▶ Tes</button>
      </div>
    `).join('');
  }
}

window.testIftttPreset = async (presetId) => {
  const res = await api('POST', '/api/integrations/ifttt/trigger', { presetId });
  if (res.ok) {
    toast(res.message || `Webhook IFTTT "${res.preset}" berhasil dipicu!`, 'success');
  } else {
    toast(res.error || 'Gagal memicu IFTTT webhook', 'error');
  }
};

document.getElementById('btn-sb-save')?.addEventListener('click', async () => {
  const enabled = document.getElementById('sb-enabled-select')?.value === 'true';
  const url = document.getElementById('sb-url-input')?.value.trim() || 'ws://127.0.0.1:8080/';
  const defaultActionName = document.getElementById('sb-action-name')?.value.trim() || 'AgivaTikTokEvent';
  const res = await api('PUT', '/api/integrations/streamerbot', { enabled, url, defaultActionName });
  if (res.status) {
    streamerBotState = res.status;
    renderStreamerBotAndVoicemodSection(false);
    toast('Konfigurasi Streamer.bot disimpan!', 'success');
  }
});

document.getElementById('btn-sb-test')?.addEventListener('click', async () => {
  const actionName = document.getElementById('sb-action-name')?.value.trim() || 'AgivaTikTokEvent';
  const res = await api('POST', '/api/integrations/streamerbot/test', { actionName });
  toast(
    res.sent
      ? `DoAction "${actionName}" dikirim ke Streamer.bot (:8080)!`
      : `Payload DoAction "${actionName}" (14 variabel) disiapkan (Streamer.bot WS belum aktif).`,
    res.sent ? 'success' : 'info'
  );
});

document.getElementById('btn-vm-save')?.addEventListener('click', async () => {
  const enabled = document.getElementById('vm-enabled-select')?.value === 'true';
  const apiKey = document.getElementById('vm-apikey-input')?.value.trim() || 'agiva-voicemod-key';
  const res = await api('PUT', '/api/integrations/voicemod', { enabled, apiKey });
  if (res.voicemod) {
    if (!integrationsState) integrationsState = {};
    integrationsState.voicemod = res.voicemod;
    renderStreamerBotAndVoicemodSection(false);
    toast('Pengaturan Voicemod Control API disimpan!', 'success');
  }
});

document.getElementById('btn-vm-apply-voice')?.addEventListener('click', async () => {
  const voice = document.getElementById('vm-voice-select')?.value || 'nofx';
  const res = await api('POST', '/api/integrations/voicemod/action', { type: 'loadVoice', value: voice });
  toast(`Voicemod voice diubah ke: ${voice}${res.sent ? '' : ' (Mode Pratinjau)'}`, 'success');
});

document.getElementById('btn-vm-toggle-hearmyself')?.addEventListener('click', async () => {
  await api('POST', '/api/integrations/voicemod/action', { type: 'toggleHearMyVoice' });
  toast('Toggle Hear Myself dikirim ke Voicemod!', 'info');
});

document.getElementById('btn-ifttt-save')?.addEventListener('click', async () => {
  const presets = (integrationsState?.iftttPresets || []).map((p, idx) => {
    const inp = document.querySelector(`.ifttt-url-in[data-idx="${idx}"]`);
    const url = inp ? inp.value.trim() : p.url;
    return { ...p, url, enabled: Boolean(url) };
  });
  const res = await api('PUT', '/api/integrations/ifttt', { presets });
  if (res.presets) {
    if (!integrationsState) integrationsState = {};
    integrationsState.iftttPresets = res.presets;
    toast('Preset Webhook IFTTT / Smart Home disimpan!', 'success');
  }
});

// ─── Compact Pure-JS ISO QR Code SVG Generator (Offline, Version 1–6 Byte Mode, ECC-L) ──
const QR_CAP_L = [0, 17, 32, 53, 78, 106, 134];
const QR_EC_CODEWORDS_L = [0, 7, 10, 15, 20, 26, 18];
const QR_BLOCKS_L = [0, 1, 1, 1, 1, 1, 2];
const QR_ALIGN_POS = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34]];

function qrGfMul(a, b, exp, log) {
  return (a === 0 || b === 0) ? 0 : exp[(log[a] + log[b]) % 255];
}

function qrReedSolomon(data, ecLen) {
  const exp = new Uint8Array(512);
  const log = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    exp[i] = x;
    log[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) exp[i] = exp[i - 255];

  let gen = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j];
      next[j + 1] ^= qrGfMul(gen[j], exp[i], exp, log);
    }
    gen = next;
  }

  const msg = new Uint8Array(data.length + ecLen);
  msg.set(data, 0);
  for (let i = 0; i < data.length; i++) {
    const coef = msg[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        msg[i + j] ^= qrGfMul(gen[j], coef, exp, log);
      }
    }
  }
  return msg.slice(data.length);
}

function generateQrSvg(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  let ver = 1;
  while (ver <= 6 && bytes.length > QR_CAP_L[ver]) ver++;
  if (ver > 6) return `<div style="color:#000;font-size:10px;text-align:center;padding:8px;">URL terlalu panjang untuk QR</div>`;

  const size = 17 + ver * 4;
  const ecPerBlock = QR_EC_CODEWORDS_L[ver];
  const numBlocks = QR_BLOCKS_L[ver];
  const totalDataBytes = QR_CAP_L[ver] + 2;

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  for (let i = 0; i < 4 && bits.length < totalDataBytes * 8; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCw = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    dataCw.push(byte);
  }
  const pads = [0xec, 0x11];
  let padIdx = 0;
  while (dataCw.length < totalDataBytes) {
    dataCw.push(pads[padIdx++ % 2]);
  }

  const blockSize = Math.floor(totalDataBytes / numBlocks);
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < numBlocks; b++) {
    const slice = Uint8Array.from(dataCw.slice(b * blockSize, (b + 1) * blockSize));
    dataBlocks.push(slice);
    ecBlocks.push(qrReedSolomon(slice, ecPerBlock));
  }

  const finalCw = [];
  for (let i = 0; i < blockSize; i++) {
    for (let b = 0; b < numBlocks; b++) finalCw.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (let b = 0; b < numBlocks; b++) finalCw.push(ecBlocks[b][i]);
  }

  const grid = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));

  const placeFinder = (row, col) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = row + r, cc = col + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const on = (r >= 0 && r <= 6 && (c === 0 || c === 6)) ||
                   (c >= 0 && c <= 6 && (r === 0 || r === 6)) ||
                   (r >= 2 && r <= 4 && c >= 2 && c <= 4);
        grid[rr][cc] = on ? 1 : 0;
        reserved[rr][cc] = 1;
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  const align = QR_ALIGN_POS[ver];
  if (align.length > 0) {
    for (const r of align) {
      for (const c of align) {
        if (reserved[r][c]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const on = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            grid[r + dr][c + dc] = on ? 1 : 0;
            reserved[r + dr][c + dc] = 1;
          }
        }
      }
    }
  }

  for (let i = 8; i < size - 8; i++) {
    grid[6][i] = grid[i][6] = (i % 2 === 0) ? 1 : 0;
    reserved[6][i] = reserved[i][6] = 1;
  }

  for (let i = 0; i < 9; i++) {
    if (i !== 6) { reserved[8][i] = 1; reserved[i][8] = 1; }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = 1;
    reserved[size - 1 - i][8] = 1;
  }
  grid[size - 8][8] = 1;
  reserved[size - 8][8] = 1;

  const streamBits = [];
  for (const cw of finalCw) {
    for (let i = 7; i >= 0; i--) streamBits.push((cw >> i) & 1);
  }

  let bitPtr = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < size; step++) {
      const row = upward ? (size - 1 - step) : step;
      for (let dx = 0; dx < 2; dx++) {
        const cc = col - dx;
        if (!reserved[row][cc]) {
          const bit = bitPtr < streamBits.length ? streamBits[bitPtr++] : 0;
          const masked = ((row + cc) % 2 === 0) ? (bit ^ 1) : bit;
          grid[row][cc] = masked;
        }
      }
    }
    upward = !upward;
  }

  // Format bits for ECC-L (01) + Mask 0 (000) -> 0x77c4
  const fmt = 0x77c4;
  const fBits = [];
  for (let i = 0; i < 15; i++) fBits.push((fmt >> i) & 1);
  const fCoords1 = [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,7],[8,8],[7,8],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8]];
  for (let i = 0; i < 15; i++) {
    grid[fCoords1[i][0]][fCoords1[i][1]] = fBits[14 - i];
  }
  for (let i = 0; i < 7; i++) grid[size - 1 - i][8] = fBits[14 - i];
  for (let i = 7; i < 15; i++) grid[8][size - 15 + i] = fBits[14 - i];

  let rects = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c] === 1) {
        rects += `<rect x="${c}" y="${r}" width="1" height="1"/>`;
      }
    }
  }
  return `<svg viewBox="-1 -1 ${size + 2} ${size + 2}" width="152" height="152" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges"><rect x="-1" y="-1" width="${size + 2}" height="${size + 2}" fill="#fff"/><g fill="#000">${rects}</g></svg>`;
}

window.copyTunnelUrl = (url) => {
  navigator.clipboard?.writeText(url);
  toast(`URL disalin: ${url}`, 'success');
};

function renderLanRemoteSection(populateInputs = true) {
  const lan = integrationsState?.lanRemote || {
    enabled: true,
    pin: '2486',
    publicDomain: 'https://widget.cornermoji.site',
    publicGuardEnabled: true,
    usePublicDomainForCopy: true,
    relayEnabled: true,
    creatorSlug: ''
  };
  const rel = integrationsState?.relayStatus || {};
  const activeSlug = getActiveCreatorRelaySlug();
  const urls = integrationsState?.lanUrls || [`${location.origin}/remote`];

  const badge = document.getElementById('lan-remote-badge');
  if (badge) {
    const relayStateTxt = lan.relayEnabled !== false
      ? (rel.isConnected ? `RELAY ONLINE (@${activeSlug})` : 'RELAY CONNECTING')
      : 'DIRECT TUNNEL';
    badge.textContent = `${relayStateTxt} · ${lan.publicGuardEnabled !== false ? 'GUARD ON' : 'OPEN'}`;
    badge.style.background = (rel.isConnected || lan.enabled) ? '#55efc4' : '#dfe6e9';
  }

  if (populateInputs) {
    const enEl = document.getElementById('lan-remote-enabled');
    if (enEl) enEl.value = lan.enabled ? 'true' : 'false';
    const pinEl = document.getElementById('lan-remote-pin');
    if (pinEl) pinEl.value = lan.pin || '2486';
    const domEl = document.getElementById('public-tunnel-domain');
    if (domEl) domEl.value = lan.publicDomain ?? 'https://widget.cornermoji.site';
    const slugEl = document.getElementById('public-creator-slug');
    if (slugEl) slugEl.value = lan.creatorSlug || '';
    const relEnEl = document.getElementById('public-relay-enabled');
    if (relEnEl) relEnEl.checked = lan.relayEnabled !== false;
    const guardEl = document.getElementById('public-tunnel-guard');
    if (guardEl) guardEl.checked = lan.publicGuardEnabled !== false;
    const copyEl = document.getElementById('public-tunnel-use-copy');
    if (copyEl) copyEl.checked = lan.usePublicDomainForCopy !== false;
  }

  const rawDomain = String(lan.publicDomain || '').trim().replace(/\/+$/, '') || location.origin;
  const baseForWebhooks = (lan.relayEnabled !== false && lan.publicDomain)
    ? `${rawDomain}/c/${encodeURIComponent(activeSlug)}`
    : rawDomain;

  const whBox = document.getElementById('public-tunnel-webhooks');
  if (whBox) {
    const platforms = [
      { id: 'saweria', label: 'Saweria' },
      { id: 'sociabuzz', label: 'SociaBuzz' },
      { id: 'trakteer', label: 'Trakteer' },
      { id: 'bagibagi', label: 'BagiBagi' }
    ];
    const relayConnHtml = lan.relayEnabled !== false
      ? (rel.isConnected
          ? `<span style="color:#10b981;font-weight:800;">🟢 Terhubung ke Relay Hub</span> (Slug Creator Aktif: <code>@${esc(activeSlug)}</code> · ${Number(rel.remoteViewers) || 0} overlay aktif)`
          : `<span style="color:#f59e0b;font-weight:700;">⏳ Menghubungkan ke Relay Hub (<code>${esc(rawDomain)}/relay-agent</code>)...</span> (Slug Creator: <code>@${esc(activeSlug)}</code>)`)
      : `<span style="color:var(--text-muted);">Mode Direct Single-PC Tunnel Aktif (Port <code>:7030</code>)</span>`;

    whBox.innerHTML = `
      <div style="margin-bottom:8px;font-size:12px;">${relayConnHtml}</div>
      <div style="margin-bottom:6px;font-weight:700;font-size:12px;">🔗 URL Publik Khusus Creator <code>@${esc(activeSlug)}</code>:</div>
      <div style="display:flex;flex-direction:column;gap:4px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span>📺 <strong>Overlay Utama:</strong> <code>${esc(baseForWebhooks)}/overlay</code></span>
          <button type="button" class="btn-sm" onclick="copyTunnelUrl('${esc(baseForWebhooks)}/overlay')">📋 Copy</button>
        </div>
        ${platforms.map(p => {
          const fullWh = `${baseForWebhooks}/api/webhook/donation/${p.id}`;
          return `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <span>💸 <strong>Webhook ${esc(p.label)}:</strong> <code>${esc(fullWh)}</code></span>
            <button type="button" class="btn-sm" onclick="copyTunnelUrl('${esc(fullWh)}')">📋 Copy</button>
          </div>`;
        }).join('')}
      </div>
      <div class="form-hint" style="margin-top:8px;">
        💡 <strong>Self-Hosted Relay Hub:</strong> Jalankan <code>relay-hub/docker-compose.yml</code> (Port <code>:7030</code>), lalu arahkan Cloudflare Tunnel <code>${esc(rawDomain.replace(/^https?:\/\//, ''))}</code> ke port <code>:7030</code>.
      </div>
    `;
  }

  const primaryUrl = (lan.publicDomain && lan.usePublicDomainForCopy !== false)
    ? `${baseForWebhooks}/remote`
    : (urls[0] || `${location.origin}/remote`);
  const qrUrlWithPin = `${primaryUrl}?pin=${encodeURIComponent(lan.pin || '2486')}`;

  const urlsBox = document.getElementById('lan-remote-urls');
  if (urlsBox) {
    const allRemoteUrls = [];
    if (lan.publicDomain) {
      allRemoteUrls.push(`${baseForWebhooks}/remote`);
    }
    for (const u of urls) {
      if (!allRemoteUrls.includes(u)) allRemoteUrls.push(u);
    }
    urlsBox.innerHTML = allRemoteUrls.map(u => `<div>🔗 <a href="${esc(u)}?pin=${encodeURIComponent(lan.pin || '')}" target="_blank" style="color:var(--accent-blue);font-weight:700;">${esc(u)}</a> (PIN: <code>${esc(lan.pin || '2486')}</code>)</div>`).join('');
  }

  const qrBox = document.getElementById('lan-qr-box');
  if (qrBox) {
    qrBox.innerHTML = generateQrSvg(qrUrlWithPin);
  }
  const qrCap = document.getElementById('lan-qr-caption');
  if (qrCap) {
    qrCap.textContent = `PIN: ${lan.pin || '2486'}`;
  }
}

document.getElementById('btn-lan-save')?.addEventListener('click', async () => {
  const enabled = document.getElementById('lan-remote-enabled')?.value === 'true';
  const pin = document.getElementById('lan-remote-pin')?.value.trim() || '2486';
  const publicDomain = document.getElementById('public-tunnel-domain')?.value.trim() ?? '';
  const creatorSlug = document.getElementById('public-creator-slug')?.value.trim() ?? '';
  const relayEnabled = document.getElementById('public-relay-enabled')?.checked ?? true;
  const publicGuardEnabled = document.getElementById('public-tunnel-guard')?.checked ?? true;
  const usePublicDomainForCopy = document.getElementById('public-tunnel-use-copy')?.checked ?? true;
  const res = await api('PUT', '/api/remote/config', {
    enabled,
    pin,
    publicDomain,
    creatorSlug,
    relayEnabled,
    publicGuardEnabled,
    usePublicDomainForCopy
  });
  if (res.success) {
    if (!integrationsState) integrationsState = {};
    integrationsState.lanRemote = res.lanRemote;
    integrationsState.lanUrls = res.urls;
    if (res.relayStatus) integrationsState.relayStatus = res.relayStatus;
    renderLanRemoteSection(true);
    renderSettings();
    toast('Pengaturan Multi-Creator Relay Hub, Security Guard & Mobile PIN disimpan!', 'success');
  }
});

document.getElementById('btn-lan-regen')?.addEventListener('click', async () => {
  const res = await api('PUT', '/api/remote/config', { regenerate: true });
  if (res.success) {
    if (!integrationsState) integrationsState = {};
    integrationsState.lanRemote = res.lanRemote;
    integrationsState.lanUrls = res.urls;
    renderLanRemoteSection(true);
    toast(`PIN baru dibuat: ${res.lanRemote?.pin}`, 'success');
  }
});

// ─── Full Config Backup & Restore (.agiva-backup.json) ───
document.getElementById('btn-export-full-backup')?.addEventListener('click', () => {
  window.open('/api/backup/export', '_blank');
  toast('Mengunduh file Full Backup (.agiva-backup.json)...', 'success');
});

document.getElementById('input-import-full-backup')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const bundle = JSON.parse(text);
    const res = await api('POST', '/api/backup/import', bundle);
    if (res.success) {
      toast(res.message || 'Full Backup berhasil dipulihkan!', 'success');
      setTimeout(() => location.reload(), 900);
    } else {
      toast(res.error || 'Gagal memulihkan file backup', 'error');
    }
  } catch (err) {
    toast('File backup rusak atau bukan JSON valid: ' + err.message, 'error');
  }
  e.target.value = '';
});

// ─── Global Search & Command Palette (Ctrl+K) ────────────
function buildCommandPaletteItems(query = '') {
  const q = String(query || '').toLowerCase().trim();
  const items = [];

  // 1. Navigation Tabs
  const tabs = [
    { id: 'dashboard', title: '📊 Buka Tab: Dashboard Utama' },
    { id: 'configurator', title: '⚙️ Buka Tab: Actions & Triggers Configurator' },
    { id: 'tts', title: '🔊 Buka Tab: TTS Bahasa Indonesia & Soundboard' },
    { id: 'widgets', title: '🎡 Buka Tab: Stream Widgets & Multi-Screen Overlay' },
    { id: 'ov-like-leaderboard', title: '❤️ Buka Overlay: Like Leaderboard' },
    { id: 'ov-chat', title: '💬 Buka Overlay: Live Chat Box' },
    { id: 'ov-top-gifter', title: '🎁 Buka Overlay: Top Gifter & Top Streak' },
    { id: 'ov-goals', title: '🎯 Buka Overlay: Stream Goals' },
    { id: 'ov-gift-gallery', title: '🏛️ Buka Overlay: Gallery Gift' },
    { id: 'loyalty', title: '💎 Buka Tab: Loyalty Points, Chatbot & Interval Timers' },
    { id: 'effects', title: '✨ Buka Tab: Effects Library' },
    { id: 'integrations', title: '🔌 Buka Tab: OBS, Ports, Spotify, Streamer.bot & Mobile QR' },
    { id: 'gifts', title: '🎁 Buka Tab: TikTok Gifts Data' },
    { id: 'events', title: '📋 Buka Tab: Live Events Log' },
    { id: 'settings', title: '🔧 Buka Tab: Settings, Backup & Auto Update' }
  ];
  for (const t of tabs) {
    items.push({
      badge: 'TAB',
      title: t.title,
      sub: `Navigasi cepat ke tab ${t.id}`,
      run: () => {
        document.querySelector(`.nav-item[data-tab="${t.id}"]`)?.click();
      }
    });
  }

  // 2. Quick System Actions
  items.push(
    {
      badge: 'COMMAND',
      title: '⏯️ Pause / Resume Semua Interaksi (Master Switch)',
      sub: 'Toggle Master Switch On/Off',
      run: () => document.getElementById('sw-all')?.click()
    },
    {
      badge: 'COMMAND',
      title: '🧪 Buka Live Event Simulator',
      sub: 'Simulasi Gift, Like, Chat, Follow & Donasi tanpa harus Live',
      run: () => openModal('modal-simulator')
    },
    {
      badge: 'COMMAND',
      title: '🔄 Cek & Pasang Auto Update Aplikasi',
      sub: 'Buka modal Auto Update GitHub Releases',
      run: () => document.getElementById('btn-topbar-update')?.click()
    },
    {
      badge: 'COMMAND',
      title: '📥 Export Full Config Backup (.agiva-backup.json)',
      sub: 'Unduh seluruh konfigurasi game, actions, widgets & TTS',
      run: () => document.getElementById('btn-export-full-backup')?.click()
    }
  );

  // 3. Active Game Effects
  const activeGame = games.find(g => g.id === appState.activeGameId);
  if (activeGame && activeGame.effects) {
    for (const [effId, ef] of Object.entries(activeGame.effects)) {
      items.push({
        badge: 'EFFECT',
        title: `⚡ Test Efek: ${ef.label || effId}`,
        sub: `Game: ${activeGame.name} · ID: ${effId} · Driver: ${ef.driver || 'ws-mod'}`,
        run: async () => {
          await api('POST', '/api/test-effect', { effectId: effId });
          toast(`Test efek "${ef.label || effId}" dikirim!`, 'success');
        }
      });
    }
  }

  // 4. Reusable Multi-Step Actions
  for (const act of (actionsData?.actions || [])) {
    items.push({
      badge: 'ACTION',
      title: `🎬 Jalankan Action: ${act.name}`,
      sub: `${(act.steps || []).length} steps · ID: ${act.id}`,
      run: async () => {
        await api('POST', `/api/actions/${encodeURIComponent(act.id)}/test`);
        toast(`Action "${act.name}" dijalankan!`, 'success');
      }
    });
  }

  // 5. Soundboard Sounds
  for (const snd of (ttsSoundConfig?.soundboard?.items || [])) {
    items.push({
      badge: 'SOUND',
      title: `🔊 Putar Soundboard: ${snd.name || snd.id}`,
      sub: `File: ${snd.file || snd.id}`,
      run: async () => {
        await api('POST', '/api/soundboard/play', { id: snd.id });
        toast(`Memutar suara "${snd.name || snd.id}"`, 'info');
      }
    });
  }

  if (!q) return items.slice(0, 25);
  return items.filter(it =>
    it.title.toLowerCase().includes(q) ||
    it.sub.toLowerCase().includes(q) ||
    it.badge.toLowerCase().includes(q)
  ).slice(0, 30);
}

let currentPaletteItems = [];

function renderCommandPaletteResults(query = '') {
  const box = document.getElementById('cmd-palette-results');
  if (!box) return;
  currentPaletteItems = buildCommandPaletteItems(query);
  if (currentPaletteItems.length === 0) {
    box.innerHTML = '<div class="form-hint" style="padding:12px;text-align:center;">Tidak ada hasil yang cocok.</div>';
    return;
  }
  box.innerHTML = currentPaletteItems.map((it, idx) => `
    <div class="loyalty-row" style="cursor:pointer;" onclick="runCommandPaletteItem(${idx})">
      <div>
        <span class="badge-pill" style="margin-right:6px;">${esc(it.badge)}</span>
        <strong>${esc(it.title)}</strong>
        <div class="form-hint">${esc(it.sub)}</div>
      </div>
      <span class="btn-sm primary">↵ Jalankan</span>
    </div>
  `).join('');
}

window.runCommandPaletteItem = (idx) => {
  const item = currentPaletteItems[idx];
  closeModal('modal-cmd-palette');
  if (item && typeof item.run === 'function') {
    item.run();
  }
};

function openCommandPalette() {
  openModal('modal-cmd-palette');
  const inp = document.getElementById('cmd-palette-input');
  if (inp) {
    inp.value = '';
    renderCommandPaletteResults('');
    setTimeout(() => inp.focus(), 40);
  }
}

document.getElementById('btn-open-cmd-palette')?.addEventListener('click', openCommandPalette);

document.getElementById('cmd-palette-input')?.addEventListener('input', (e) => {
  renderCommandPaletteResults(e.target.value);
});

document.getElementById('cmd-palette-input')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && currentPaletteItems.length > 0) {
    e.preventDefault();
    window.runCommandPaletteItem(0);
  } else if (e.key === 'Escape') {
    closeModal('modal-cmd-palette');
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const cropModal = document.getElementById('modal-sound-crop');
    if (cropModal && cropModal.style.display === 'flex') {
      closeModal('modal-sound-crop');
    }
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    const modal = document.getElementById('modal-cmd-palette');
    if (modal && modal.style.display === 'flex') {
      closeModal('modal-cmd-palette');
    } else {
      openCommandPalette();
    }
  }
});

// ─── Overlays Category (Overlay Studio & Gallery Gift) ───────────────────────
document.addEventListener('click', (e) => {
  const copyBtn = e.target.closest('[data-copy-input]');
  if (copyBtn) {
    const inp = document.getElementById(copyBtn.dataset.copyInput);
    if (inp && inp.value) {
      navigator.clipboard?.writeText(inp.value);
      toast(`Disalin: ${inp.value}`, 'success');
    }
    return;
  }
  const tabBtn = e.target.closest('[data-open-tab]');
  if (tabBtn) {
    document.querySelector(`.nav-item[data-tab="${tabBtn.dataset.openTab}"]`)?.click();
  }
});

function readGalleryStyleFromInputs() {
  return {
    fontFamily: document.getElementById('gg-font-family')?.value || 'Luckiest Guy',
    fontSize: Number(document.getElementById('gg-font-size')?.value ?? 28),
    giftSize: Math.max(24, Math.min(160, Number(document.getElementById('gg-gift-size')?.value) || 72)),
    lineGap: Math.max(0, Number(document.getElementById('gg-line-gap')?.value ?? 12)),
    colGap: Math.max(0, Number(document.getElementById('gg-col-gap')?.value ?? 12)),
    letterSpacing: Number(document.getElementById('gg-letter-spacing')?.value ?? 1),
    titleOffsetY: Number(document.getElementById('gg-title-offset')?.value ?? 100),
    counterOffsetY: Number(document.getElementById('gg-counter-offset')?.value ?? 130),
    titleColor: document.getElementById('gg-title-color')?.value || '#ffffff',
    counterColor: document.getElementById('gg-counter-color')?.value || '#facc15',
    showGiftImage: document.getElementById('gg-show-gift')?.checked !== false,
    showCounter: document.getElementById('gg-show-counter')?.checked !== false,
    layoutMode: document.getElementById('gg-layout-mode')?.value || 'grid',
    columns: Math.max(1, Math.min(10, Number(document.getElementById('gg-columns')?.value) || 2)),
    rows: Math.max(0, Math.min(10, Number(document.getElementById('gg-rows')?.value) || 0)),
    giftOpacity: Number(document.getElementById('gg-gift-opacity')?.value ?? 90)
  };
}

function syncGalleryLayoutInputsState() {
  const mode = document.getElementById('gg-layout-mode')?.value || 'grid';
  const isGrid = mode === 'grid';
  ['gg-columns', 'gg-rows'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.disabled = !isGrid;
      el.style.opacity = isGrid ? '1' : '0.45';
    }
  });
}

function renderGiftGalleryPreview(styleOverride = null) {
  const preview = document.getElementById('gg-live-preview');
  if (!preview) return;
  const gg = widgetState?.giftGallery || {};
  const st = styleOverride || gg.style || {};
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
  const showCounter = st.showCounter !== false;
  const layoutMode = ['grid', 'horizontal', 'vertical'].includes(st.layoutMode) ? st.layoutMode : 'grid';
  const columns = Math.max(1, Math.min(10, Number(st.columns ?? 2) || 2));
  const rows = Math.max(0, Math.min(10, Number(st.rows ?? 0) || 0));
  const giftOpacity = Math.max(0.1, Math.min(1, (Number(st.giftOpacity ?? 90)) / 100));

  const href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontName).replace(/%20/g, '+')}:wght@400;700;800;900&display=swap`;
  let fLink = document.getElementById('agiva-dash-gg-font');
  if (!fLink) {
    fLink = document.createElement('link');
    fLink.id = 'agiva-dash-gg-font';
    fLink.rel = 'stylesheet';
    document.head.appendChild(fLink);
  }
  if (fLink.href !== href) fLink.href = href;

  const catalog = getGiftCatalogForPicker();
  const giftMap = new Map(catalog.map(g => [String(g.id), g]));
  const visibleItems = (Array.isArray(gg.items) ? gg.items : []).filter(it => !it.hidden);

  const titleMarginTop = Math.round(titleOffsetY - 108);
  const counterMarginTop = Math.round(counterOffsetY - titleOffsetY - fontSize * 0.95);

  if (visibleItems.length === 0) {
    preview.innerHTML = '<div class="form-hint">Belum ada gift aktif untuk ditampilkan di Preview. Klik "+ Tambah Gift" atau reset goal tersembunyi.</div>';
    return;
  }

  const maxPreviewItems = (layoutMode === 'grid' && rows > 0) ? columns * rows : visibleItems.length;
  const shownItems = visibleItems.slice(0, maxPreviewItems);
  const layoutClass = layoutMode === 'horizontal'
    ? 'layout-horizontal'
    : (layoutMode === 'vertical' ? 'layout-vertical' : '');
  const gridTemplateStyle = layoutMode === 'grid'
    ? `grid-template-columns: repeat(${columns}, auto);`
    : '';

  preview.innerHTML = `
    <div class="gg-preview-grid ${layoutClass}" style="${gridTemplateStyle} row-gap:${lineGap}px; column-gap:${colGap}px; font-family:'${esc(fontName)}', 'Inter', sans-serif;">
      ${shownItems.map(it => {
        const g = giftMap.get(String(it.giftId)) || {};
        const imgUrl = g.image || it.giftImage || '';
        const giftLabel = g.name || it.giftName || 'GIFT';
        return `
          <div class="gg-preview-item">
            ${showGift ? (imgUrl
              ? `<img src="${esc(imgUrl)}" alt="${esc(giftLabel)}" style="width:${giftSize}px; height:${giftSize}px; opacity:${giftOpacity};">`
              : `<div style="width:${giftSize}px; height:${giftSize}px; display:flex; align-items:center; justify-content:center; font-size:${Math.round(giftSize * 0.65)}px; opacity:${giftOpacity};">🎁</div>`) : ''}
            <div class="ov-outline-txt" style="color:${esc(titleColor)}; font-size:${fontSize}px; letter-spacing:${letterSpacing}px; margin-top:${showGift ? titleMarginTop : 0}px;">${esc(it.title || giftLabel)}</div>
            ${showCounter ? `<div class="ov-outline-txt" style="color:${esc(counterColor)}; font-size:${Math.max(12, Math.round(fontSize * 0.86))}px; letter-spacing:${letterSpacing}px; margin-top:${counterMarginTop}px;">${Number(it.current) || 0}/${Math.max(1, Number(it.target) || 50)}</div>` : ''}
          </div>
        `;
      }).join('')}
    </div>
    ${visibleItems.length > shownItems.length ? `<div class="form-hint" style="margin-top:8px; color:#94a3b8;">Menampilkan ${shownItems.length} dari ${visibleItems.length} item (${columns} kolom × ${rows} baris · sisanya bergantian otomatis di Overlay)</div>` : ''}
  `;
}

function renderGiftGalleryItems() {
  const list = document.getElementById('gg-items-list');
  if (!list) return;
  const gg = widgetState?.giftGallery || {};
  const items = Array.isArray(gg.items) ? gg.items : [];
  const catalog = getGiftCatalogForPicker();
  const giftMap = new Map(catalog.map(g => [String(g.id), g]));
  const effOpts = getEffectOptions();
  const effLabelMap = new Map(effOpts.map(e => [e.id, e.label]));
  const actList = actionsData?.actions || [];
  const actLabelMap = new Map(actList.map(a => [a.id, a.name]));
  const onCompleteLabels = {
    keep: 'Keep Goal Unchanged',
    reset: 'Reset Goal',
    double: 'Double Goal',
    add_target: 'Increase Goal',
    hide: 'Hide Goal'
  };

  const infoEl = document.getElementById('gg-preset-info');
  if (infoEl) {
    const presetName = config?.activePresetId || appState?.activePresetId || 'default';
    infoEl.textContent = `ℹ️ Menampilkan ${items.length} gift di Gallery Gift (Preset aktif: ${presetName}). Setiap gift masuk dari live otomatis menambah counter.`;
  }

  if (items.length === 0) {
    list.innerHTML = '<div class="form-hint">Belum ada gift di Gallery. Klik "+ Tambah Gift" atau "Impor dari Preset Aktif".</div>';
    return;
  }

  list.innerHTML = items.map(it => {
    const g = giftMap.get(String(it.giftId)) || {};
    const imgUrl = g.image || it.giftImage || '';
    const coinsVal = Number(g.coins ?? it.giftCoins ?? 0);
    const giftName = g.name || it.giftName || `ID ${it.giftId}`;

    const interactions = [];
    if (it.effectId && it.effectId !== '__none__') {
      interactions.push(it.effectId === '__random__' ? '🎲 Random Efek' : `⚡ ${effLabelMap.get(it.effectId) || it.effectId}`);
    }
    if (it.actionId) {
      interactions.push(`🎬 ${actLabelMap.get(it.actionId) || it.actionId}`);
    }
    const trigModeTxt = interactions.length > 0
      ? `${interactions.join(' + ')} (${it.triggerMode === 'every_gift' ? 'Tiap Gift' : 'Saat Goal Tercapai'})`
      : 'Belum ada interaksi terhubung';

    return `
      <div class="gg-gallery-row" data-gg-id="${esc(it.id)}">
        <div class="gg-gallery-left">
          <button type="button" class="btn-sm" title="Edit Gift, Target & Interaksi" onclick="openGalleryItemModal('${esc(it.id)}')">✏️</button>
          <div class="gg-gift-thumb">
            ${imgUrl ? `<img src="${esc(imgUrl)}" alt="">` : '<span style="font-size:28px;">🎁</span>'}
            <span>${coinsVal} Koin</span>
          </div>
          <div>
            <div style="font-weight:800; font-size:14px;">${esc(it.title || giftName)} ${it.hidden ? '<span class="badge-pill" style="background:#ef4444;color:#fff;margin-left:6px;">🙈 Tersembunyi (Target Tercapai)</span>' : ''}</div>
            <div class="form-hint" style="margin:0;">Target: ${Number(it.target || 50)}x · ${esc(giftName)} · ${esc(onCompleteLabels[it.onComplete] || 'Keep Goal Unchanged')}</div>
            <div class="form-hint" style="margin:2px 0 0; color:${interactions.length > 0 ? 'var(--accent-blue)' : 'var(--text-muted)'}; font-weight:700;">🔗 ${esc(trigModeTxt)}</div>
          </div>
        </div>
        <div class="gg-counter-ctrl">
          <button type="button" class="btn-sm" onclick="ggItemAction('${esc(it.id)}', 'dec')">−</button>
          <input type="number" class="form-input" value="${Number(it.current) || 0}" min="0" onchange="ggItemSet('${esc(it.id)}', this.value)">
          <button type="button" class="btn-sm" onclick="ggItemAction('${esc(it.id)}', 'inc')">+</button>
          <button type="button" class="btn-sm danger" title="Reset Nilai ke 0" onclick="ggItemAction('${esc(it.id)}', 'reset')">🔄</button>
          <button type="button" class="btn-sm danger" title="Hapus dari Gallery" onclick="ggItemAction('${esc(it.id)}', 'delete')">✕</button>
        </div>
      </div>
    `;
  }).join('');
}

window.ggItemAction = async (id, action) => {
  const res = await api('POST', '/api/widgets/gift-gallery', { action, id });
  if (res.giftGallery && widgetState) widgetState.giftGallery = res.giftGallery;
  renderOverlaysCategoryTabs(false);
};

window.ggItemSet = async (id, val) => {
  const res = await api('POST', '/api/widgets/gift-gallery', { action: 'set', id, current: Math.max(0, Number(val) || 0) });
  if (res.giftGallery && widgetState) widgetState.giftGallery = res.giftGallery;
  renderOverlaysCategoryTabs(false);
};

function readLikeStyleFromInputs() {
  return {
    fontFamily: document.getElementById('lk-font-family')?.value || 'Roboto',
    fontSize: Number(document.getElementById('lk-font-size')?.value ?? 16),
    lineGap: Number(document.getElementById('lk-line-gap')?.value ?? 15),
    letterSpacing: Number(document.getElementById('lk-letter-spacing')?.value ?? 1),
    usernameColor: document.getElementById('lk-username-color')?.value || '#38bdf8',
    pointColor: document.getElementById('lk-point-color')?.value || '#e2e8f0',
    rankColor: document.getElementById('lk-rank-color')?.value || '#e2e8f0',
    alignRight: Boolean(document.getElementById('lk-align-right')?.checked),
    showRank: document.getElementById('lk-show-rank')?.checked !== false,
    showCrown: document.getElementById('lk-show-crown')?.checked !== false,
    showTrophy: document.getElementById('lk-show-trophy')?.checked !== false,
    showHeart: document.getElementById('lk-show-heart')?.checked !== false,
    animateHeart: document.getElementById('lk-animate-heart')?.checked !== false
  };
}

const LK_CROWN_SVG = `<svg class="lk-crown-svg" viewBox="0 0 36 26" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M3 20L1.5 6.5L10.5 13L18 3L25.5 13L34.5 6.5L33 20H3Z" fill="#facc15" stroke="#111827" stroke-width="2" stroke-linejoin="round"/><rect x="3" y="20" width="30" height="3.5" rx="1.5" fill="#eab308" stroke="#111827" stroke-width="1.5"/><text x="18" y="17.2" text-anchor="middle" fill="#ffffff" stroke="#111827" stroke-width="0.6" font-size="10.5" font-weight="900" font-family="Arial,sans-serif">1</text></svg>`;
const LK_AVATAR_FALLBACK_SVG = `<svg viewBox="0 0 40 40" width="100%" height="100%" style="display:block;background:#e5e7eb;"><circle cx="20" cy="14.5" r="6.8" fill="#b8bec7"/><path d="M6.5 37c0-7.2 6-11.5 13.5-11.5S33.5 29.8 33.5 37" fill="#b8bec7"/></svg>`;
const LK_HEART_SVG = `<svg viewBox="0 0 24 24" width="14" height="14" fill="#ef4444" style="display:block;"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>`;

const LK_PREVIEW_SAMPLES = [
  { user: 'Example User 1', likes: 123, previewHtml: '<div style="width:100%;height:100%;background:radial-gradient(circle at 30% 30%, #34d399, #0f766e 68%, #064e3b);"></div>' },
  { user: 'Example User 2', likes: 123, avatar: '' },
  { user: 'Example User 3', likes: 123, avatar: '' },
  { user: 'Example User 4', likes: 123, previewHtml: '<svg viewBox="0 0 40 40" width="100%" height="100%" style="display:block;"><defs><linearGradient id="lkSun4" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#fef08a"/><stop offset="55%" stop-color="#f59e0b"/><stop offset="100%" stop-color="#78350f"/></linearGradient></defs><rect width="40" height="40" fill="url(#lkSun4)"/><circle cx="19" cy="17" r="6" fill="#1c1917"/><path d="M9 39c2-9 7-13 11-13s9 4 11 13" fill="#1c1917"/></svg>' },
  { user: 'Example User 5', likes: 123, previewHtml: '<div style="width:100%;height:100%;background:#2f6f24;color:#ffffff;font-weight:700;font-size:19px;display:flex;align-items:center;justify-content:center;font-family:Inter,sans-serif;">N</div>' },
  { user: 'Example User 6', likes: 123, previewHtml: '<div style="width:100%;height:100%;background:#ffffff;"></div>' },
  { user: 'Example User 7', likes: 123, avatar: '' },
  { user: 'Example User 8', likes: 123, previewHtml: '<svg viewBox="0 0 40 40" width="100%" height="100%" style="display:block;background:#f8fafc;"><circle cx="20" cy="21" r="11" fill="#ffffff" stroke="#e2e8f0" stroke-width="1.2"/><polygon points="11,14 14,7 18,12" fill="#f1f5f9"/><polygon points="29,14 26,7 22,12" fill="#f1f5f9"/><circle cx="16" cy="20" r="1.6" fill="#1e293b"/><circle cx="24" cy="20" r="1.6" fill="#1e293b"/><polygon points="18.5,23 21.5,23 20,24.8" fill="#fb7185"/></svg>' },
  { user: 'Example User 9', likes: 123, previewHtml: '<svg viewBox="0 0 40 40" width="100%" height="100%" style="display:block;background:#e2e8f0;"><rect y="22" width="40" height="18" fill="#cbd5e1"/><circle cx="20" cy="15" r="5.5" fill="#fed7aa"/><path d="M14.5 13c0-3.5 2.5-5.5 5.5-5.5s5.5 2 5.5 5.5H14.5z" fill="#dc2626"/><path d="M11 39c1-7 4-11 9-11s8 4 9 11" fill="#1e293b"/></svg>' },
  { user: 'Example User 10', likes: 123, avatar: '' }
];

function buildLkWreathSvg(rank, rankColor) {
  const stroke = rank === 1 ? '#eab308' : (rank === 2 ? '#cbd5e1' : (rank === 3 ? '#d97706' : rankColor));
  const textCol = rank === 1 ? '#facc15' : (rank === 2 ? '#e2e8f0' : (rank === 3 ? '#f59e0b' : rankColor));
  return `<span class="lk-wreath r${rank}" style="color:${esc(textCol)};">
    <svg viewBox="0 0 36 32" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M11 26.5C5.5 22.5 4 14.5 7 6.5" stroke="${stroke}" stroke-width="2" stroke-linecap="round"/>
      <path d="M9.5 23.5L5.2 22.2M7.8 19.2L3.8 17.5M7.4 14.5L4 12.2M8.8 10L6 7.5" stroke="${stroke}" stroke-width="2" stroke-linecap="round"/>
      <path d="M25 26.5C30.5 22.5 32 14.5 29 6.5" stroke="${stroke}" stroke-width="2" stroke-linecap="round"/>
      <path d="M26.5 23.5L30.8 22.2M28.2 19.2L32.2 17.5M28.6 14.5L32 12.2M27.2 10L30 7.5" stroke="${stroke}" stroke-width="2" stroke-linecap="round"/>
    </svg>
    <span>${rank}</span>
  </span>`;
}

function renderLikeLeaderboardPreview(styleOverride = null) {
  const lkPrev = document.getElementById('ov-like-preview');
  if (!lkPrev) return;
  const lk = widgetState?.likeathon || {};
  const st = styleOverride || lk.style || {};
  const fontName = st.fontFamily || 'Roboto';
  const fontSize = Math.max(10, Number(st.fontSize) || 16);
  const lineGap = Math.max(0, Number(st.lineGap ?? 15));
  const letterSpacing = Number(st.letterSpacing ?? 1);
  const usernameColor = st.usernameColor || '#38bdf8';
  const pointColor = st.pointColor || '#e2e8f0';
  const rankColor = st.rankColor || '#e2e8f0';
  const alignRight = Boolean(st.alignRight);
  const showRank = st.showRank !== false;
  const showCrown = st.showCrown !== false;
  const showTrophy = st.showTrophy !== false;
  const showHeart = st.showHeart !== false;
  const animateHeart = st.animateHeart !== false;

  const href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontName).replace(/%20/g, '+')}:wght@400;600;700;800;900&display=swap`;
  let lkFontEl = document.getElementById('agiva-dash-lk-font');
  if (!lkFontEl) {
    lkFontEl = document.createElement('link');
    lkFontEl.id = 'agiva-dash-lk-font';
    lkFontEl.rel = 'stylesheet';
    document.head.appendChild(lkFontEl);
  }
  if (lkFontEl.href !== href) lkFontEl.href = href;

  const liveRows = Array.isArray(widgetState?.likeathonLeaderboard) ? widgetState.likeathonLeaderboard : [];
  const rows = liveRows.length === 0 ? LK_PREVIEW_SAMPLES : liveRows.slice(0, 10);

  lkPrev.innerHTML = `
    <div class="lk-board" style="gap:${lineGap}px; font-family:'${esc(fontName)}', 'Inter', sans-serif; padding-top:${showCrown ? '14px' : '0'};">
      ${rows.map((r, idx) => {
        const rank = idx + 1;
        const ringCls = rank <= 3 ? `ring-${rank}` : '';
        const rankHtml = showRank
          ? `<div class="lk-rank-wrap" style="font-size:${Math.max(12, Math.round(fontSize * 0.9))}px; color:${esc(rankColor)};">${showTrophy && rank <= 3 ? buildLkWreathSvg(rank, rankColor) : `${rank}.`}</div>`
          : '';
        const avatarInnerHtml = r.avatar
          ? `<img src="${esc(r.avatar)}" alt="" style="width:100%;height:100%;object-fit:cover;" onerror="this.remove()">`
          : (r.previewHtml || LK_AVATAR_FALLBACK_SVG);
        return `
          <div class="lk-row ${alignRight ? 'align-right' : ''}">
            ${rankHtml}
            <div class="lk-avatar-wrap">
              ${showCrown && rank === 1 ? LK_CROWN_SVG : ''}
              <div class="lk-avatar ${ringCls}">
                <div class="lk-avatar-inner">${avatarInnerHtml}</div>
              </div>
            </div>
            <div class="lk-info">
              <div class="lk-user" style="color:${esc(usernameColor)}; font-size:${fontSize}px; letter-spacing:${letterSpacing}px;">${esc(r.user)}</div>
              <div class="lk-points" style="color:${esc(pointColor)}; font-size:${Math.max(11, Math.round(fontSize * 0.92))}px; letter-spacing:${letterSpacing}px;">
                ${showHeart ? `<span class="lk-heart ${animateHeart ? 'pulse' : ''}">${LK_HEART_SVG}</span>` : ''}
                <span>${Number(r.likes || 0).toLocaleString('id-ID')}</span>
              </div>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

const TG_COIN_SVG = `<svg viewBox="0 0 24 24" width="15" height="15" style="display:block;"><circle cx="12" cy="12" r="10.5" fill="#f59e0b" stroke="#fbbf24" stroke-width="1.2"/><circle cx="12" cy="12" r="7.5" fill="#d97706" stroke="#fde68a" stroke-width="0.9"/><path d="M9 14.5V10.5L10.8 12L12 9.5L13.2 12L15 10.5V14.5H9Z" fill="#fef3c7"/></svg>`;

function readTopGifterStyleFromInputs() {
  return {
    fontFamily: document.getElementById('tg-font-family')?.value || 'Roboto',
    fontSize: Number(document.getElementById('tg-font-size')?.value ?? 16),
    lineGap: Number(document.getElementById('tg-line-gap')?.value ?? 15),
    letterSpacing: Number(document.getElementById('tg-letter-spacing')?.value ?? 1),
    usernameColor: document.getElementById('tg-username-color')?.value || '#38bdf8',
    pointColor: document.getElementById('tg-point-color')?.value || '#e2e8f0',
    rankColor: document.getElementById('tg-rank-color')?.value || '#e2e8f0',
    alignRight: Boolean(document.getElementById('tg-align-right')?.checked),
    showRank: document.getElementById('tg-show-rank')?.checked !== false,
    showCrown: document.getElementById('tg-show-crown')?.checked !== false,
    showTrophy: document.getElementById('tg-show-trophy')?.checked !== false,
    showCoin: document.getElementById('tg-show-coin')?.checked !== false,
    animateCoin: document.getElementById('tg-animate-coin')?.checked !== false
  };
}

function readGiftHistoryStyleFromInputs() {
  return {
    maxItems: Math.max(1, Math.min(20, Number(document.getElementById('gh-max-items')?.value ?? 5) || 5)),
    fontSize: Math.max(10, Math.min(48, Number(document.getElementById('gh-font-size')?.value ?? 16) || 16)),
    textColor: document.getElementById('gh-text-color')?.value || '#ffffff',
    coinColor: document.getElementById('gh-coin-color')?.value || '#facc15',
    bgOpacity: Math.max(0, Math.min(100, Number(document.getElementById('gh-bg-opacity')?.value ?? 60))),
    showAvatar: document.getElementById('gh-show-avatar')?.checked !== false,
    showGiftImage: document.getElementById('gh-show-gift-img')?.checked !== false,
    showCoins: document.getElementById('gh-show-coins')?.checked !== false
  };
}

function hexToRgba(hex, opacityPct = 100) {
  const clean = String(hex || '#5f9ea0').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  const r = Number.isNaN(num) ? 95 : (num >> 16) & 255;
  const g = Number.isNaN(num) ? 158 : (num >> 8) & 255;
  const b = Number.isNaN(num) ? 160 : num & 255;
  const alpha = Math.max(0, Math.min(100, Number(opacityPct) ?? 100)) / 100;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function readRunningGifterStyleFromInputs() {
  return {
    speedPxPerSec: Math.max(20, Math.min(400, Number(document.getElementById('rt-speed-px')?.value ?? 100) || 100)),
    repeatGap: Math.max(0, Math.min(300, Number(document.getElementById('rt-repeat-gap')?.value ?? 80))),
    direction: document.getElementById('rt-direction')?.value || 'left',
    shortBehavior: document.getElementById('rt-short-behavior')?.value || 'scroll',
    bgColor: document.getElementById('rt-bg-color')?.value || '#5f9ea0',
    bgOpacity: Math.max(0, Math.min(100, Number(document.getElementById('rt-bg-opacity')?.value ?? 100))),
    paddingY: Math.max(0, Math.min(60, Number(document.getElementById('rt-padding-y')?.value ?? 10))),
    borderRadius: Math.max(0, Math.min(40, Number(document.getElementById('rt-border-radius')?.value ?? 0))),
    fontFamily: document.getElementById('rt-font-family')?.value || 'Roboto',
    textColor: document.getElementById('rt-text-color')?.value || '#ffffff',
    fontSize: Math.max(10, Math.min(64, Number(document.getElementById('rt-font-size')?.value ?? 24) || 24)),
    fontWeight: Math.max(400, Math.min(900, Number(document.getElementById('rt-font-weight')?.value ?? 700) || 700)),
    letterSpacing: Math.max(-2, Math.min(20, Number(document.getElementById('rt-letter-spacing')?.value ?? 0))),
    limit: Math.max(1, Math.min(20, Number(document.getElementById('rt-limit')?.value ?? 10) || 10)),
    prefix: (document.getElementById('rt-prefix')?.value || '').slice(0, 40),
    separator: (document.getElementById('rt-separator')?.value || '|').slice(0, 8) || '|',
    coinLabel: (document.getElementById('rt-coin-label')?.value || 'Coin').slice(0, 16) || 'Coin',
    avatarShape: document.getElementById('rt-avatar-shape')?.value || 'rounded',
    showRank: document.getElementById('rt-show-rank')?.checked !== false,
    showAvatar: document.getElementById('rt-show-avatar')?.checked !== false,
    showCoins: document.getElementById('rt-show-coins')?.checked !== false
  };
}

function renderTopGifterPreview(styleOverride = null) {
  const tgPrev = document.getElementById('ov-tg-preview');
  if (!tgPrev) return;
  const tg = widgetState?.topGifter || {};
  const st = styleOverride || tg.style || {};
  const fontName = st.fontFamily || 'Roboto';
  const fontSize = Math.max(10, Number(st.fontSize) || 16);
  const lineGap = Math.max(0, Number(st.lineGap ?? 15));
  const letterSpacing = Number(st.letterSpacing ?? 1);
  const usernameColor = st.usernameColor || '#38bdf8';
  const pointColor = st.pointColor || '#e2e8f0';
  const rankColor = st.rankColor || '#e2e8f0';
  const alignRight = Boolean(st.alignRight);
  const showRank = st.showRank !== false;
  const showCrown = st.showCrown !== false;
  const showTrophy = st.showTrophy !== false;
  const showCoin = st.showCoin !== false;
  const animateCoin = st.animateCoin !== false;

  const href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontName).replace(/%20/g, '+')}:wght@400;600;700;800;900&display=swap`;
  let tgFontEl = document.getElementById('agiva-dash-tg-font');
  if (!tgFontEl) {
    tgFontEl = document.createElement('link');
    tgFontEl.id = 'agiva-dash-tg-font';
    tgFontEl.rel = 'stylesheet';
    document.head.appendChild(tgFontEl);
  }
  if (tgFontEl.href !== href) tgFontEl.href = href;

  const rawLb = widgetState?.leaderboard;
  const liveRows = Array.isArray(rawLb) ? rawLb : (Array.isArray(rawLb?.topGifters) ? rawLb.topGifters : []);
  const rows = liveRows.length === 0
    ? LK_PREVIEW_SAMPLES.map(s => ({ ...s, coins: 123 }))
    : liveRows.slice(0, 10);

  tgPrev.innerHTML = `
    <div class="lk-board" style="gap:${lineGap}px; font-family:'${esc(fontName)}', 'Inter', sans-serif; padding-top:${showCrown ? '14px' : '0'};">
      ${rows.map((r, idx) => {
        const rank = idx + 1;
        const ringCls = rank <= 3 ? `ring-${rank}` : '';
        const rankHtml = showRank
          ? `<div class="lk-rank-wrap" style="font-size:${Math.max(12, Math.round(fontSize * 0.9))}px; color:${esc(rankColor)};">${showTrophy && rank <= 3 ? buildLkWreathSvg(rank, rankColor) : `${rank}.`}</div>`
          : '';
        const avatarInnerHtml = r.avatar
          ? `<img src="${esc(r.avatar)}" alt="" style="width:100%;height:100%;object-fit:cover;" onerror="this.remove()">`
          : (r.previewHtml || LK_AVATAR_FALLBACK_SVG);
        return `
          <div class="lk-row ${alignRight ? 'align-right' : ''}">
            ${rankHtml}
            <div class="lk-avatar-wrap">
              ${showCrown && rank === 1 ? LK_CROWN_SVG : ''}
              <div class="lk-avatar ${ringCls}">
                <div class="lk-avatar-inner">${avatarInnerHtml}</div>
              </div>
            </div>
            <div class="lk-info">
              <div class="lk-user" style="color:${esc(usernameColor)}; font-size:${fontSize}px; letter-spacing:${letterSpacing}px;">${esc(r.user)}</div>
              <div class="lk-points" style="color:${esc(pointColor)}; font-size:${Math.max(11, Math.round(fontSize * 0.92))}px; letter-spacing:${letterSpacing}px;">
                ${showCoin ? `<span class="tg-coin ${animateCoin ? 'anim' : ''}">${TG_COIN_SVG}</span>` : ''}
                <span>${Number(r.coins || 0).toLocaleString('id-ID')}</span>
              </div>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderGiftHistoryPreview(styleOverride = null) {
  const el = document.getElementById('ov-gifthistory-preview');
  if (!el) return;
  const st = styleOverride || widgetState?.topGifter?.giftHistoryStyle || {};
  const maxItems = Math.max(1, Math.min(20, Number(st.maxItems) || 5));
  const fontSize = Math.max(10, Number(st.fontSize) || 16);
  const textColor = st.textColor || '#ffffff';
  const coinColor = st.coinColor || '#facc15';
  const bgOpacity = Math.max(0, Math.min(100, Number(st.bgOpacity ?? 60))) / 100;
  const showAvatar = st.showAvatar !== false;
  const showGiftImage = st.showGiftImage !== false;
  const showCoins = st.showCoins !== false;

  const roseMeta = typeof getGiftCatalogForPicker === 'function'
    ? getGiftCatalogForPicker().find(g => String(g.id) === '5655' || String(g.name || '').toLowerCase() === 'rose')
    : null;
  const liveHist = Array.isArray(widgetState?.giftHistory) ? widgetState.giftHistory : [];
  const rows = liveHist.length > 0
    ? liveHist.slice(0, maxItems)
    : [
        { user: 'Test User', giftName: 'Rose', repeatCount: 3, coins: 3, giftImage: roseMeta?.image || '', avatar: '' },
        { user: 'Test User', giftName: 'Rose', repeatCount: 3, coins: 3, giftImage: roseMeta?.image || '', avatar: '' }
      ];

  el.innerHTML = rows.map(item => {
    const imgUrl = item.giftImage || (String(item.giftId) === '5655' ? roseMeta?.image : '') || '';
    const giftMedia = imgUrl
      ? `<img src="${esc(imgUrl)}" alt="" class="gh-gift-img" onerror="this.outerHTML='<span class=\\'gh-gift-img\\'>🌹</span>'">`
      : `<span class="gh-gift-img">🌹</span>`;
    const avatarHtml = showAvatar
      ? `<div class="gh-avatar">${item.avatar ? `<img src="${esc(item.avatar)}" alt="" style="width:100%;height:100%;object-fit:cover;">` : LK_AVATAR_FALLBACK_SVG}</div>`
      : '';
    return `
      <div class="gh-item-row" style="background:rgba(128, 134, 144, ${bgOpacity}); font-size:${fontSize}px;">
        <div class="gh-left">
          ${avatarHtml}
          <div class="gh-meta">
            <div class="gh-user" style="color:${esc(textColor)};">${esc(item.user)}</div>
            <div class="gh-gift-line" style="color:${esc(textColor)}; font-size:${Math.max(12, fontSize - 1)}px;">${esc(item.giftName || 'Gift')} &nbsp;${Number(item.repeatCount || 1)}x</div>
          </div>
        </div>
        <div class="gh-right">
          ${showCoins ? `<div class="gh-coins" style="color:${esc(coinColor)};">${Number(item.coins || 0).toLocaleString('id-ID')} Coin</div>` : ''}
          ${showGiftImage ? giftMedia : ''}
        </div>
      </div>
    `;
  }).join('');
}

function renderRunningGifterPreview(styleOverride = null) {
  const inlineEl = document.getElementById('ov-running-gifter-preview');
  const modalEl = document.getElementById('rt-modal-preview');
  const modalVisible = document.getElementById('modal-rt-customize')?.style.display !== 'none';
  const targets = [];
  if (inlineEl) targets.push({ el: inlineEl, isModal: false });
  if (modalEl && modalVisible) targets.push({ el: modalEl, isModal: true });
  if (targets.length === 0) return;

  const st = styleOverride || widgetState?.topGifter?.runningGifterStyle || {};
  const speedPxPerSec = Math.max(20, Math.min(400, Number(st.speedPxPerSec ?? 100) || 100));
  const repeatGap = Math.max(0, Math.min(300, Number(st.repeatGap ?? 80)));
  const direction = st.direction === 'right' ? 'right' : 'left';
  const shortBehavior = ['scroll', 'static_center', 'static_left'].includes(st.shortBehavior) ? st.shortBehavior : 'scroll';
  const bgColor = st.bgColor || '#5f9ea0';
  const bgOpacity = Math.max(0, Math.min(100, Number(st.bgOpacity ?? 100)));
  const paddingY = Math.max(0, Math.min(60, Number(st.paddingY ?? 10)));
  const borderRadius = Math.max(0, Math.min(40, Number(st.borderRadius ?? 0)));
  const fontName = st.fontFamily || 'Roboto';
  const textColor = st.textColor || '#ffffff';
  const fontSize = Math.max(10, Math.min(64, Number(st.fontSize ?? 24) || 24));
  const fontWeight = Math.max(400, Math.min(900, Number(st.fontWeight ?? 700) || 700));
  const letterSpacing = Number(st.letterSpacing ?? 0);
  const limit = Math.max(1, Math.min(20, Number(st.limit ?? 10) || 10));
  const prefix = String(st.prefix || '').trim();
  const sep = st.separator || '|';
  const coinLabel = st.coinLabel || 'Coin';
  const avatarRadius = st.avatarShape === 'circle' ? '50%' : '4px';
  const showRank = st.showRank !== false;
  const showAvatar = st.showAvatar !== false;
  const showCoins = st.showCoins !== false;

  const fontHref = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontName).replace(/%20/g, '+')}:wght@400;500;600;700;800;900&display=swap`;
  let rtFontEl = document.getElementById('agiva-dash-rt-font');
  if (!rtFontEl) {
    rtFontEl = document.createElement('link');
    rtFontEl.id = 'agiva-dash-rt-font';
    rtFontEl.rel = 'stylesheet';
    document.head.appendChild(rtFontEl);
  }
  if (rtFontEl.href !== fontHref) rtFontEl.href = fontHref;

  const rawLb = widgetState?.leaderboard;
  const liveRows = Array.isArray(rawLb) ? rawLb : (Array.isArray(rawLb?.topGifters) ? rawLb.topGifters : []);
  const rows = liveRows.length > 0
    ? liveRows.slice(0, limit)
    : [
        { user: 'Andi', coins: 128500, avatar: '' },
        { user: 'Budi', coins: 42000, avatar: '' },
        { user: 'Citra', coins: 15000, avatar: '' }
      ];

  const itemStyle = `font-size:${fontSize}px; color:${esc(textColor)}; font-weight:${fontWeight}; letter-spacing:${letterSpacing}px;`;
  const sepStyle = `font-size:${fontSize}px; color:${esc(textColor)}; font-weight:${fontWeight};`;
  const prefixHtml = prefix
    ? `<span class="rt-item" style="${itemStyle}">${esc(prefix)}</span><span class="rt-sep" style="${sepStyle}">${esc(sep)}</span>`
    : '';
  const itemsHtml = rows.map((r, i) => `
    <span class="rt-item" style="${itemStyle}">
      <span>${showRank ? `${i + 1}. ` : ''}${esc(r.user)}</span>
      ${showAvatar ? `<span class="rt-avatar" style="border-radius:${avatarRadius};">${r.avatar ? `<img src="${esc(r.avatar)}" alt="" style="width:100%;height:100%;object-fit:cover;">` : LK_AVATAR_FALLBACK_SVG}</span>` : ''}
      ${showCoins ? `<span>(${Number(r.coins || 0)} ${esc(coinLabel)})</span>` : ''}
    </span>
    ${i < rows.length - 1 ? `<span class="rt-sep" style="${sepStyle}">${esc(sep)}</span>` : ''}
  `).join('');

  const stripHtml = `<span class="rt-strip" style="padding-right:${repeatGap}px;">${prefixHtml}${itemsHtml}</span>`;
  const barStyle = `background:${hexToRgba(bgColor, bgOpacity)}; padding:${paddingY}px 0; border-radius:${borderRadius}px; font-family:'${esc(fontName)}', 'Inter', sans-serif;`;

  targets.forEach(({ el, isModal }) => {
    el.innerHTML = `
      <div class="rt-bar" style="${barStyle}">
        <div class="rt-track">${stripHtml}</div>
      </div>
    `;
    requestAnimationFrame(() => {
      const bar = el.querySelector('.rt-bar');
      const track = el.querySelector('.rt-track');
      const strip = el.querySelector('.rt-strip');
      if (!bar || !track || !strip) return;

      const stripWidth = Math.max(1, Math.round(strip.getBoundingClientRect().width));
      const viewportWidth = Math.max(1, Math.round(bar.getBoundingClientRect().width));

      if (stripWidth < viewportWidth && shortBehavior !== 'scroll') {
        track.className = 'rt-track is-static';
        track.style.justifyContent = shortBehavior === 'static_center' ? 'center' : 'flex-start';
        strip.style.paddingRight = '0px';
        if (isModal) {
          const metaEl = document.getElementById('rt-preview-meta');
          if (metaEl) metaEl.textContent = `Diam · strip ${stripWidth}px · 1 salinan`;
        }
        return;
      }

      const copies = Math.max(2, Math.ceil(viewportWidth / stripWidth) + 1);
      track.innerHTML = stripHtml.repeat(copies);
      const cycleSec = Math.max(1, stripWidth / speedPxPerSec);
      track.style.setProperty('--rt-shift', `-${stripWidth}px`);
      track.style.animationDuration = `${cycleSec.toFixed(2)}s`;
      track.className = `rt-track ${direction === 'right' ? 'dir-right' : 'dir-left'}`;

      if (isModal) {
        const metaEl = document.getElementById('rt-preview-meta');
        if (metaEl) {
          metaEl.textContent = `≈${speedPxPerSec} px/detik · strip ${stripWidth}px · ${cycleSec.toFixed(1)} dtk/siklus · ${copies} salinan`;
        }
      }
    });
  });
}

async function renderOverlaysCategoryTabs(populateInputs = true) {
  if (!widgetState) {
    try {
      widgetState = await api('GET', '/api/widgets');
    } catch {}
  }
  const base = getOverlayBaseOrigin();
  const setUrl = (id, path) => {
    const el = document.getElementById(id);
    if (el) el.value = `${base}${path}`;
  };
  setUrl('ov-like-url', '/overlay?widget=likeathon');
  setUrl('ov-chat-url', '/overlay?widget=chatbox');
  setUrl('ov-topgift-url', '/overlay?widget=topgift');
  setUrl('ov-topstreak-url', '/overlay?widget=topstreak');
  setUrl('ov-gifthistory-url', '/overlay?widget=gifthistory');
  setUrl('ov-running-gifter-url', '/overlay?widget=topgifterticker');
  setUrl('ov-leaderboard-url', '/overlay?widget=leaderboard');
  setUrl('gg-overlay-url', '/overlay?widget=giftgallery');

  const gType = document.getElementById('ov-goal-type')?.value || 'coins';
  setUrl('ov-goal-url', `/overlay?widget=goal&type=${encodeURIComponent(gType)}`);

  // Like Leaderboard Studio
  const lk = widgetState?.likeathon || {};
  const lkStyle = lk.style || {};
  const lkBadge = document.getElementById('ov-like-badge');
  if (lkBadge) {
    lkBadge.textContent = lk.active ? `DECAY ON (-${lk.decayPercent || 10}%/${lk.decayIntervalSec || 10}s)` : 'DECAY OFF';
    lkBadge.style.background = lk.active ? '#55efc4' : '#dfe6e9';
  }
  if (populateInputs) {
    setWidgetCheckIfIdle('lk-ov-auto-decay', Boolean(lk.active), true);
    setWidgetInputIfIdle('lk-ov-decay-pct', lk.decayPercent ?? 10, true);
    const dVal = document.getElementById('lk-ov-decay-val');
    if (dVal) dVal.textContent = `${lk.decayPercent ?? 10}%`;
    const dHint = document.getElementById('lk-ov-decay-hint');
    if (dHint) dHint.textContent = `* Mengurangi ${lk.decayPercent ?? 10}% jumlah point setiap ${lk.decayIntervalSec ?? 10} detik`;

    setWidgetInputIfIdle('lk-font-family', lkStyle.fontFamily || 'Roboto', true);
    setWidgetInputIfIdle('lk-font-size', lkStyle.fontSize ?? 16, true);
    setWidgetInputIfIdle('lk-line-gap', lkStyle.lineGap ?? 15, true);
    setWidgetInputIfIdle('lk-letter-spacing', lkStyle.letterSpacing ?? 1, true);
    setWidgetInputIfIdle('lk-username-color', lkStyle.usernameColor || '#38bdf8', true);
    setWidgetInputIfIdle('lk-point-color', lkStyle.pointColor || '#e2e8f0', true);
    setWidgetInputIfIdle('lk-rank-color', lkStyle.rankColor || '#e2e8f0', true);
    setWidgetCheckIfIdle('lk-align-right', Boolean(lkStyle.alignRight), true);
    setWidgetCheckIfIdle('lk-show-rank', lkStyle.showRank !== false, true);
    setWidgetCheckIfIdle('lk-show-crown', lkStyle.showCrown !== false, true);
    setWidgetCheckIfIdle('lk-show-trophy', lkStyle.showTrophy !== false, true);
    setWidgetCheckIfIdle('lk-show-heart', lkStyle.showHeart !== false, true);
    setWidgetCheckIfIdle('lk-animate-heart', lkStyle.animateHeart !== false, true);
  }
  renderLikeLeaderboardPreview(populateInputs ? null : readLikeStyleFromInputs());

  const lkHistEl = document.getElementById('ov-like-history');
  if (lkHistEl) {
    const hist = Array.isArray(widgetState?.likeHistory) ? widgetState.likeHistory : [];
    lkHistEl.innerHTML = hist.length === 0
      ? '<div class="form-hint">Belum ada aktivitas like pada sesi ini.</div>'
      : hist.slice(0, 10).map(h => `
        <div class="loyalty-row">
          <span>❤️ <strong>@${esc(h.user)}</strong> (+${Number(h.count || 1).toLocaleString('id-ID')} like)</span>
          <span class="form-hint" style="margin:0;">${h.time ? new Date(h.time).toLocaleTimeString() : ''}</span>
        </div>
      `).join('');
  }

  // Top Gift & Top Streak
  const rec = widgetState?.records || {};
  const tgUser = document.getElementById('ov-topgift-user');
  const tgVal = document.getElementById('ov-topgift-val');
  if (tgUser) tgUser.textContent = rec.topGift ? `👤 @${rec.topGift.user}` : '👤 CONTOH PENONTON';
  if (tgVal) tgVal.textContent = rec.topGift ? `${Number(rec.topGift.coins || 0).toLocaleString('id-ID')}C` : '34.999C';

  const tsUser = document.getElementById('ov-topstreak-user');
  const tsVal = document.getElementById('ov-topstreak-val');
  if (tsUser) tsUser.textContent = rec.topStreak ? `👤 @${rec.topStreak.user}` : '👤 CONTOH PENONTON';
  if (tsVal) tsVal.textContent = rec.topStreak ? `${Number(rec.topStreak.repeatCount || 1)}X` : '50X';

  // Top Gifter Studio (Leaderboard, Gift History, Running Text)
  const tg = widgetState?.topGifter || {};
  const tgStyle = tg.style || {};
  const ghStyle = tg.giftHistoryStyle || {};
  const rtStyle = tg.runningGifterStyle || {};
  if (populateInputs) {
    const srcVal = tg.dataSource || 'realtime';
    document.querySelectorAll('input[name="tg-data-source"]').forEach(rad => {
      rad.checked = (rad.value === srcVal);
      rad.closest('.tg-source-option')?.classList.toggle('active', rad.checked);
    });

    setWidgetInputIfIdle('tg-font-family', tgStyle.fontFamily || 'Roboto', true);
    setWidgetInputIfIdle('tg-font-size', tgStyle.fontSize ?? 16, true);
    setWidgetInputIfIdle('tg-line-gap', tgStyle.lineGap ?? 15, true);
    setWidgetInputIfIdle('tg-letter-spacing', tgStyle.letterSpacing ?? 1, true);
    setWidgetInputIfIdle('tg-username-color', tgStyle.usernameColor || '#38bdf8', true);
    setWidgetInputIfIdle('tg-point-color', tgStyle.pointColor || '#e2e8f0', true);
    setWidgetInputIfIdle('tg-rank-color', tgStyle.rankColor || '#e2e8f0', true);
    setWidgetCheckIfIdle('tg-align-right', Boolean(tgStyle.alignRight), true);
    setWidgetCheckIfIdle('tg-show-rank', tgStyle.showRank !== false, true);
    setWidgetCheckIfIdle('tg-show-crown', tgStyle.showCrown !== false, true);
    setWidgetCheckIfIdle('tg-show-trophy', tgStyle.showTrophy !== false, true);
    setWidgetCheckIfIdle('tg-show-coin', tgStyle.showCoin !== false, true);
    setWidgetCheckIfIdle('tg-animate-coin', tgStyle.animateCoin !== false, true);

    setWidgetInputIfIdle('gh-max-items', ghStyle.maxItems ?? 5, true);
    setWidgetInputIfIdle('gh-font-size', ghStyle.fontSize ?? 16, true);
    setWidgetInputIfIdle('gh-text-color', ghStyle.textColor || '#ffffff', true);
    setWidgetInputIfIdle('gh-coin-color', ghStyle.coinColor || '#facc15', true);
    setWidgetInputIfIdle('gh-bg-opacity', ghStyle.bgOpacity ?? 60, true);
    const ghOpVal = document.getElementById('gh-bg-opacity-val');
    if (ghOpVal) ghOpVal.textContent = `${ghStyle.bgOpacity ?? 60}%`;
    setWidgetCheckIfIdle('gh-show-avatar', ghStyle.showAvatar !== false, true);
    setWidgetCheckIfIdle('gh-show-gift-img', ghStyle.showGiftImage !== false, true);
    setWidgetCheckIfIdle('gh-show-coins', ghStyle.showCoins !== false, true);

    setWidgetInputIfIdle('rt-speed-px', rtStyle.speedPxPerSec ?? 100, true);
    setWidgetInputIfIdle('rt-speed-px-range', rtStyle.speedPxPerSec ?? 100, true);
    setWidgetInputIfIdle('rt-repeat-gap', rtStyle.repeatGap ?? 80, true);
    setWidgetInputIfIdle('rt-repeat-gap-range', rtStyle.repeatGap ?? 80, true);
    setWidgetInputIfIdle('rt-direction', rtStyle.direction || 'left', true);
    setWidgetInputIfIdle('rt-short-behavior', rtStyle.shortBehavior || 'scroll', true);
    setWidgetInputIfIdle('rt-bg-color', rtStyle.bgColor || '#5f9ea0', true);
    setWidgetInputIfIdle('rt-bg-opacity', rtStyle.bgOpacity ?? 100, true);
    const rtOpVal = document.getElementById('rt-bg-opacity-val');
    if (rtOpVal) rtOpVal.textContent = `${rtStyle.bgOpacity ?? 100}%`;
    setWidgetInputIfIdle('rt-padding-y', rtStyle.paddingY ?? 10, true);
    setWidgetInputIfIdle('rt-border-radius', rtStyle.borderRadius ?? 0, true);
    setWidgetInputIfIdle('rt-font-family', rtStyle.fontFamily || 'Roboto', true);
    setWidgetInputIfIdle('rt-text-color', rtStyle.textColor || '#ffffff', true);
    setWidgetInputIfIdle('rt-font-size', rtStyle.fontSize ?? 24, true);
    setWidgetInputIfIdle('rt-font-weight', String(rtStyle.fontWeight ?? 700), true);
    setWidgetInputIfIdle('rt-letter-spacing', rtStyle.letterSpacing ?? 0, true);
    setWidgetInputIfIdle('rt-limit', rtStyle.limit ?? 10, true);
    setWidgetInputIfIdle('rt-prefix', rtStyle.prefix || '', true);
    setWidgetInputIfIdle('rt-separator', rtStyle.separator || '|', true);
    setWidgetInputIfIdle('rt-coin-label', rtStyle.coinLabel || 'Coin', true);
    setWidgetInputIfIdle('rt-avatar-shape', rtStyle.avatarShape || 'rounded', true);
    setWidgetCheckIfIdle('rt-show-rank', rtStyle.showRank !== false, true);
    setWidgetCheckIfIdle('rt-show-avatar', rtStyle.showAvatar !== false, true);
    setWidgetCheckIfIdle('rt-show-coins', rtStyle.showCoins !== false, true);
  }
  renderTopGifterPreview(populateInputs ? null : readTopGifterStyleFromInputs());
  renderGiftHistoryPreview(populateInputs ? null : readGiftHistoryStyleFromInputs());
  renderRunningGifterPreview(populateInputs ? null : readRunningGifterStyleFromInputs());

  // Goals Preview
  const goalObj = widgetState?.goals?.[gType] || { title: 'Target Goal', current: 0, target: 100 };
  const ovGoalBadge = document.getElementById('ov-goal-badge');
  if (ovGoalBadge) ovGoalBadge.textContent = gType.toUpperCase();
  const ovGoalPrev = document.getElementById('ov-goal-preview');
  if (ovGoalPrev) {
    const pct = Math.min(100, Math.round(((Number(goalObj.current) || 0) / Math.max(1, Number(goalObj.target) || 100)) * 100));
    ovGoalPrev.innerHTML = `
      <div style="width:100%; max-width:440px;">
        <div style="display:flex;justify-content:space-between;font-weight:800;font-size:14px;margin-bottom:8px;">
          <span>${esc(goalObj.title)}</span>
          <span style="color:#facc15;">${Number(goalObj.current || 0).toLocaleString('id-ID')} / ${Number(goalObj.target || 100).toLocaleString('id-ID')} (${pct}%)</span>
        </div>
        <div style="width:100%;height:20px;background:#1e293b;border-radius:999px;overflow:hidden;border:1px solid #334155;">
          <div style="width:${pct}%;height:100%;background:linear-gradient(90deg,#6366f1,#22c55e);"></div>
        </div>
      </div>
    `;
  }

  // Gallery Gift
  const ggStyle = widgetState?.giftGallery?.style || {};
  if (populateInputs) {
    setWidgetInputIfIdle('gg-font-family', ggStyle.fontFamily || 'Luckiest Guy', true);
    setWidgetInputIfIdle('gg-font-size', ggStyle.fontSize ?? 28, true);
    setWidgetInputIfIdle('gg-gift-size', ggStyle.giftSize ?? 72, true);
    setWidgetInputIfIdle('gg-line-gap', ggStyle.lineGap ?? 12, true);
    setWidgetInputIfIdle('gg-col-gap', ggStyle.colGap ?? ggStyle.lineGap ?? 12, true);
    setWidgetInputIfIdle('gg-letter-spacing', ggStyle.letterSpacing ?? 1, true);
    setWidgetInputIfIdle('gg-title-offset', ggStyle.titleOffsetY ?? 100, true);
    setWidgetInputIfIdle('gg-counter-offset', ggStyle.counterOffsetY ?? 130, true);
    setWidgetInputIfIdle('gg-title-color', ggStyle.titleColor || '#ffffff', true);
    setWidgetInputIfIdle('gg-counter-color', ggStyle.counterColor || '#facc15', true);
    setWidgetCheckIfIdle('gg-show-gift', ggStyle.showGiftImage !== false, true);
    setWidgetCheckIfIdle('gg-show-counter', ggStyle.showCounter !== false, true);
    setWidgetInputIfIdle('gg-layout-mode', ggStyle.layoutMode || 'grid', true);
    setWidgetInputIfIdle('gg-columns', ggStyle.columns ?? 2, true);
    setWidgetInputIfIdle('gg-rows', ggStyle.rows ?? 0, true);
    setWidgetInputIfIdle('gg-gift-opacity', ggStyle.giftOpacity ?? 90, true);
    const opLbl = document.getElementById('gg-opacity-val');
    if (opLbl) opLbl.textContent = `${ggStyle.giftOpacity ?? 90}%`;
    syncGalleryLayoutInputsState();
  }
  renderGiftGalleryPreview(populateInputs ? null : readGalleryStyleFromInputs());
  renderGiftGalleryItems();
}

document.getElementById('ov-goal-type')?.addEventListener('change', () => renderOverlaysCategoryTabs(false));

document.getElementById('lk-ov-auto-decay')?.addEventListener('change', async (e) => {
  const active = Boolean(e.target.checked);
  const decayPercent = Number(document.getElementById('lk-ov-decay-pct')?.value || 10);
  const res = await api('POST', '/api/widgets/likeathon', { action: 'config', active, decayPercent });
  if (res.likeathon && widgetState) widgetState.likeathon = res.likeathon;
  renderOverlaysCategoryTabs(true);
  toast(`Pengurangan Otomatis: ${active ? 'AKTIF' : 'NONAKTIF'}`, active ? 'success' : 'info');
});

document.getElementById('lk-ov-decay-pct')?.addEventListener('input', (e) => {
  const pct = Number(e.target.value || 10);
  const dVal = document.getElementById('lk-ov-decay-val');
  if (dVal) dVal.textContent = `${pct}%`;
  const dHint = document.getElementById('lk-ov-decay-hint');
  if (dHint) dHint.textContent = `* Mengurangi ${pct}% jumlah point setiap ${widgetState?.likeathon?.decayIntervalSec || 10} detik`;
});

document.getElementById('lk-ov-decay-pct')?.addEventListener('change', async (e) => {
  const decayPercent = Number(e.target.value || 10);
  const res = await api('POST', '/api/widgets/likeathon', { action: 'config', decayPercent });
  if (res.likeathon && widgetState) widgetState.likeathon = res.likeathon;
  renderOverlaysCategoryTabs(true);
  toast(`Intensitas pengurangan diatur ke ${decayPercent}%`, 'info');
});

[
  'lk-font-family', 'lk-font-size', 'lk-line-gap', 'lk-letter-spacing',
  'lk-username-color', 'lk-point-color', 'lk-rank-color', 'lk-align-right',
  'lk-show-rank', 'lk-show-crown', 'lk-show-trophy', 'lk-show-heart', 'lk-animate-heart'
].forEach(id => {
  const el = document.getElementById(id);
  if (!el) return;
  const onLkChange = () => renderLikeLeaderboardPreview(readLikeStyleFromInputs());
  el.addEventListener('input', onLkChange);
  el.addEventListener('change', onLkChange);
});

document.getElementById('btn-lk-style-save')?.addEventListener('click', async () => {
  const style = readLikeStyleFromInputs();
  const res = await api('POST', '/api/widgets/likeathon', { action: 'style', style });
  if (res.likeathon && widgetState) widgetState.likeathon = res.likeathon;
  renderOverlaysCategoryTabs(true);
  toast('Tampilan Like Leaderboard disimpan & diterapkan ke Overlay!', 'success');
});

document.getElementById('btn-lk-style-reset')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/likeathon', { action: 'reset_style' });
  if (res.likeathon && widgetState) widgetState.likeathon = res.likeathon;
  renderOverlaysCategoryTabs(true);
  toast('Gaya Like Leaderboard dikembalikan ke default.', 'info');
});

document.getElementById('btn-lk-test')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/likeathon', { action: 'test' });
  if (res.likeathon && widgetState) widgetState.likeathon = res.likeathon;
  const fresh = await api('GET', '/api/widgets');
  if (fresh) widgetState = fresh;
  renderOverlaysCategoryTabs(false);
  toast('Data Tes Like Leaderboard dikirim ke Overlay!', 'success');
});

document.getElementById('btn-ov-like-reset')?.addEventListener('click', async () => {
  await api('POST', '/api/widgets/likeathon', { action: 'reset' });
  const fresh = await api('GET', '/api/widgets');
  if (fresh) widgetState = fresh;
  renderOverlaysCategoryTabs(false);
  toast('Skor & Riwayat Like Leaderboard di-reset.', 'info');
});

document.getElementById('btn-ov-test-topgift')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/records/test', { type: 'topGift' });
  if (res.records && widgetState) widgetState.records = res.records;
  renderOverlaysCategoryTabs(false);
  toast('Tes Top Gift dikirim ke Overlay!', 'success');
});
document.getElementById('btn-ov-test-topstreak')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/records/test', { type: 'topStreak' });
  if (res.records && widgetState) widgetState.records = res.records;
  renderOverlaysCategoryTabs(false);
  toast('Tes Top Streak dikirim ke Overlay!', 'success');
});
document.getElementById('btn-ov-reset-topgift')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/records/reset');
  if (res.records && widgetState) widgetState.records = res.records;
  renderOverlaysCategoryTabs(false);
  toast('Rekor Top Gift & Streak di-reset.', 'info');
});
document.getElementById('btn-ov-reset-topstreak')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/records/reset');
  if (res.records && widgetState) widgetState.records = res.records;
  renderOverlaysCategoryTabs(false);
  toast('Rekor Top Gift & Streak di-reset.', 'info');
});

document.querySelectorAll('input[name="tg-data-source"]').forEach(rad => {
  rad.addEventListener('change', async () => {
    if (!rad.checked) return;
    document.querySelectorAll('.tg-source-option').forEach(lbl => lbl.classList.remove('active'));
    rad.closest('.tg-source-option')?.classList.add('active');
    const res = await api('POST', '/api/widgets/top-gifter', { action: 'config', dataSource: rad.value });
    if (widgetState) {
      if (res.topGifter) widgetState.topGifter = res.topGifter;
      if (res.leaderboard) widgetState.leaderboard = res.leaderboard;
    }
    renderOverlaysCategoryTabs(false);
    toast(`Sumber data Top Gifter diubah ke: ${rad.value}`, 'info');
  });
});

[
  'tg-font-family', 'tg-font-size', 'tg-line-gap', 'tg-letter-spacing',
  'tg-username-color', 'tg-point-color', 'tg-rank-color', 'tg-align-right',
  'tg-show-rank', 'tg-show-crown', 'tg-show-trophy', 'tg-show-coin', 'tg-animate-coin'
].forEach(id => {
  const el = document.getElementById(id);
  if (!el) return;
  const onTgChange = () => renderTopGifterPreview(readTopGifterStyleFromInputs());
  el.addEventListener('input', onTgChange);
  el.addEventListener('change', onTgChange);
});

document.getElementById('btn-tg-style-save')?.addEventListener('click', async () => {
  const style = readTopGifterStyleFromInputs();
  const res = await api('POST', '/api/widgets/top-gifter', { action: 'style', style });
  if (res.topGifter && widgetState) widgetState.topGifter = res.topGifter;
  renderOverlaysCategoryTabs(true);
  toast('Tampilan Top Gifter Leaderboard disimpan & diterapkan ke Overlay!', 'success');
});

document.getElementById('btn-tg-style-reset')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/top-gifter', { action: 'reset_style' });
  if (res.topGifter && widgetState) widgetState.topGifter = res.topGifter;
  renderOverlaysCategoryTabs(true);
  toast('Gaya Top Gifter Leaderboard dikembalikan ke default.', 'info');
});

document.getElementById('btn-tg-test')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/top-gifter', { action: 'test' });
  if (widgetState) {
    if (res.topGifter) widgetState.topGifter = res.topGifter;
    if (res.leaderboard) widgetState.leaderboard = res.leaderboard;
    if (res.giftHistory) widgetState.giftHistory = res.giftHistory;
  }
  renderOverlaysCategoryTabs(false);
  toast('Data Tes Top Gifter dikirim ke Overlay!', 'success');
});

document.getElementById('btn-ov-tg-reset')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/top-gifter', { action: 'reset', all: true });
  if (widgetState) {
    if (res.topGifter) widgetState.topGifter = res.topGifter;
    if (res.leaderboard) widgetState.leaderboard = res.leaderboard;
  }
  renderOverlaysCategoryTabs(false);
  toast('Leaderboard Top Gifter di-reset.', 'info');
});

document.getElementById('btn-gh-customize')?.addEventListener('click', () => {
  const panel = document.getElementById('gh-customize-panel');
  if (panel) panel.style.display = panel.style.display === 'none' ? 'flex' : 'none';
});

[
  'gh-max-items', 'gh-font-size', 'gh-text-color', 'gh-coin-color',
  'gh-bg-opacity', 'gh-show-avatar', 'gh-show-gift-img', 'gh-show-coins'
].forEach(id => {
  const el = document.getElementById(id);
  if (!el) return;
  const onGhChange = () => {
    if (id === 'gh-bg-opacity') {
      const lbl = document.getElementById('gh-bg-opacity-val');
      if (lbl) lbl.textContent = `${el.value}%`;
    }
    renderGiftHistoryPreview(readGiftHistoryStyleFromInputs());
  };
  el.addEventListener('input', onGhChange);
  el.addEventListener('change', onGhChange);
});

document.getElementById('btn-gh-style-save')?.addEventListener('click', async () => {
  const style = readGiftHistoryStyleFromInputs();
  const res = await api('POST', '/api/widgets/top-gifter', { action: 'gift_history_style', style });
  if (res.topGifter && widgetState) widgetState.topGifter = res.topGifter;
  renderOverlaysCategoryTabs(true);
  toast('Tampilan Gift History disimpan & diterapkan ke Overlay!', 'success');
});

document.getElementById('btn-gh-style-reset')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/top-gifter', { action: 'reset_gift_history_style' });
  if (res.topGifter && widgetState) widgetState.topGifter = res.topGifter;
  renderOverlaysCategoryTabs(true);
  toast('Gaya Gift History dikembalikan ke default.', 'info');
});

document.getElementById('btn-gh-test')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/top-gifter', { action: 'test_gift_history' });
  if (res.giftHistory && widgetState) widgetState.giftHistory = res.giftHistory;
  renderOverlaysCategoryTabs(false);
  toast('Contoh Gift History dikirim ke Overlay!', 'success');
});

document.getElementById('btn-gh-clear')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/top-gifter', { action: 'clear_gift_history' });
  if (res.giftHistory && widgetState) widgetState.giftHistory = res.giftHistory;
  renderOverlaysCategoryTabs(false);
  toast('Riwayat Gift History dibersihkan.', 'info');
});

document.getElementById('btn-rt-customize')?.addEventListener('click', () => {
  const modal = document.getElementById('modal-rt-customize');
  if (!modal) return;
  modal.style.display = 'flex';
  renderOverlaysCategoryTabs(true);
  renderRunningGifterPreview(readRunningGifterStyleFromInputs());
});

document.querySelectorAll('.rt-seg-tab').forEach(tabBtn => {
  tabBtn.addEventListener('click', () => {
    const key = tabBtn.dataset.rtTab;
    document.querySelectorAll('.rt-seg-tab').forEach(b => b.classList.toggle('active', b === tabBtn));
    document.querySelectorAll('.rt-seg-pane').forEach(p => {
      p.style.display = p.id === `rt-pane-${key}` ? 'block' : 'none';
    });
  });
});

const bindRtSyncPair = (rangeId, numId) => {
  const rangeEl = document.getElementById(rangeId);
  const numEl = document.getElementById(numId);
  if (!rangeEl || !numEl) return;
  const fromRange = () => {
    numEl.value = rangeEl.value;
    renderRunningGifterPreview(readRunningGifterStyleFromInputs());
  };
  const fromNum = () => {
    rangeEl.value = numEl.value;
    renderRunningGifterPreview(readRunningGifterStyleFromInputs());
  };
  rangeEl.addEventListener('input', fromRange);
  rangeEl.addEventListener('change', fromRange);
  numEl.addEventListener('input', fromNum);
  numEl.addEventListener('change', fromNum);
};
bindRtSyncPair('rt-speed-px-range', 'rt-speed-px');
bindRtSyncPair('rt-repeat-gap-range', 'rt-repeat-gap');

[
  'rt-direction', 'rt-short-behavior', 'rt-bg-color', 'rt-bg-opacity',
  'rt-padding-y', 'rt-border-radius', 'rt-font-family', 'rt-text-color',
  'rt-font-size', 'rt-font-weight', 'rt-letter-spacing', 'rt-limit',
  'rt-prefix', 'rt-separator', 'rt-coin-label', 'rt-avatar-shape',
  'rt-show-rank', 'rt-show-avatar', 'rt-show-coins'
].forEach(id => {
  const el = document.getElementById(id);
  if (!el) return;
  const onRtChange = () => {
    if (id === 'rt-bg-opacity') {
      const lbl = document.getElementById('rt-bg-opacity-val');
      if (lbl) lbl.textContent = `${el.value}%`;
    }
    renderRunningGifterPreview(readRunningGifterStyleFromInputs());
  };
  el.addEventListener('input', onRtChange);
  el.addEventListener('change', onRtChange);
});

document.getElementById('btn-rt-style-save')?.addEventListener('click', async () => {
  const style = readRunningGifterStyleFromInputs();
  const res = await api('POST', '/api/widgets/top-gifter', { action: 'running_style', style });
  if (res.topGifter && widgetState) widgetState.topGifter = res.topGifter;
  const modal = document.getElementById('modal-rt-customize');
  if (modal) modal.style.display = 'none';
  renderOverlaysCategoryTabs(true);
  toast('Tampilan Running Text Top Gifter disimpan & diterapkan ke Overlay!', 'success');
});

document.getElementById('btn-rt-style-reset')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/top-gifter', { action: 'reset_running_style' });
  if (res.topGifter && widgetState) widgetState.topGifter = res.topGifter;
  renderOverlaysCategoryTabs(true);
  renderRunningGifterPreview();
  toast('Gaya Running Text dikembalikan ke default.', 'info');
});

[
  'gg-font-family', 'gg-font-size', 'gg-gift-size', 'gg-line-gap', 'gg-col-gap', 'gg-letter-spacing',
  'gg-title-offset', 'gg-counter-offset', 'gg-title-color', 'gg-counter-color',
  'gg-show-gift', 'gg-show-counter', 'gg-layout-mode', 'gg-columns', 'gg-rows',
  'gg-gift-opacity'
].forEach(id => {
  const el = document.getElementById(id);
  if (!el) return;
  const onChg = () => {
    if (id === 'gg-gift-opacity') {
      const lbl = document.getElementById('gg-opacity-val');
      if (lbl) lbl.textContent = `${el.value}%`;
    }
    if (id === 'gg-layout-mode') {
      syncGalleryLayoutInputsState();
    }
    renderGiftGalleryPreview(readGalleryStyleFromInputs());
  };
  el.addEventListener('input', onChg);
  el.addEventListener('change', onChg);
});

document.getElementById('btn-gg-style-save')?.addEventListener('click', async () => {
  const style = readGalleryStyleFromInputs();
  const res = await api('POST', '/api/widgets/gift-gallery', { action: 'style', style });
  if (res.giftGallery && widgetState) widgetState.giftGallery = res.giftGallery;
  renderOverlaysCategoryTabs(true);
  toast('Tampilan Gallery Gift disimpan & diterapkan ke Overlay!', 'success');
});

document.getElementById('btn-gg-style-reset')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/gift-gallery', { action: 'reset_style' });
  if (res.giftGallery && widgetState) widgetState.giftGallery = res.giftGallery;
  renderOverlaysCategoryTabs(true);
  toast('Gaya Gallery Gift dikembalikan ke default.', 'info');
});

document.getElementById('btn-gg-add-gift')?.addEventListener('click', () => {
  window.openGalleryItemModal(null);
});

document.getElementById('btn-gg-sync-preset')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/gift-gallery', { action: 'sync_preset' });
  if (res.giftGallery && widgetState) widgetState.giftGallery = res.giftGallery;
  renderOverlaysCategoryTabs(false);
  toast('Daftar gift berhasil diimpor dari Preset aktif!', 'success');
});

document.getElementById('btn-gg-reset-counts')?.addEventListener('click', async () => {
  const res = await api('POST', '/api/widgets/gift-gallery', { action: 'reset_all_counts' });
  if (res.giftGallery && widgetState) widgetState.giftGallery = res.giftGallery;
  renderOverlaysCategoryTabs(false);
  toast('Semua counter Gallery Gift di-reset ke 0.', 'info');
});

init();
