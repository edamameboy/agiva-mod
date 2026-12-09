// src/paths.js — Centralized Path & Storage Resolution for Agiva Mod
// Handles Dev Mode, Packaged NSIS (Installed), and Portable Executable Mode
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const dotenv = require('dotenv');

// Detect Electron runtime
const isElectron = Boolean(process.versions && process.versions.electron);
let electronApp = null;
let isPackaged = false;

if (isElectron) {
  try {
    electronApp = require('electron').app;
    isPackaged = electronApp ? Boolean(electronApp.isPackaged) : false;
  } catch (e) {
    // child process / worker
  }
}

// 1. Determine Bundled Root (inside app.asar or repo root during dev)
const BUNDLED_ROOT = path.resolve(__dirname, '..');

// 2. Determine Writable User Data Root
let WRITABLE_ROOT;

if (process.env.AGIVA_DATA_DIR) {
  // Explicit custom override
  WRITABLE_ROOT = path.resolve(process.env.AGIVA_DATA_DIR);
} else if (process.env.PORTABLE_EXECUTABLE_DIR) {
  // Running as Electron-Builder portable executable
  // Store user data in an 'agiva-data' folder right next to the portable .exe
  WRITABLE_ROOT = path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'agiva-data');
} else if (isPackaged && electronApp) {
  // Installed application (NSIS): %APPDATA%/junkyard-mod-agiva
  WRITABLE_ROOT = electronApp.getPath('userData');
} else {
  // Development mode / standalone Node.js: project root
  WRITABLE_ROOT = BUNDLED_ROOT;
}

// Ensure base writable directory exists
try {
  if (!fs.existsSync(WRITABLE_ROOT)) {
    fs.mkdirSync(WRITABLE_ROOT, { recursive: true });
  }
} catch (e) {
  console.error('[Paths] Failed to create writable root directory:', e.message);
}

// Specific Writable Paths
const ENV_PATH = path.join(WRITABLE_ROOT, '.env');
const DATA_DIR = path.join(WRITABLE_ROOT, 'data');
const SESSIONS_DIR = path.join(DATA_DIR, 'sessions');
const APP_SETTINGS_PATH = path.join(DATA_DIR, 'app-settings.json');

function getUserPrefsPath() {
  if (process.env.AGIVA_USER_PREFS_PATH) {
    return path.resolve(process.env.AGIVA_USER_PREFS_PATH);
  }
  if (process.env.AGIVA_DATA_DIR) {
    return null;
  }
  return path.join(process.env.APPDATA || os.homedir(), 'Agiva-Mod', 'user-prefs.json');
}

function readJsonSafe(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonSafe(filePath, obj) {
  try {
    if (!filePath) return;
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(obj, null, 2), 'utf8');
  } catch (e) {
    console.error(`[Paths] Failed to write ${filePath}:`, e.message);
  }
}

// Create .env if not exists in packaged mode before loading dotenv
if (WRITABLE_ROOT !== BUNDLED_ROOT && !fs.existsSync(ENV_PATH)) {
  try {
    const sampleEnv = path.join(BUNDLED_ROOT, '.env.example');
    if (fs.existsSync(sampleEnv)) {
      fs.copyFileSync(sampleEnv, ENV_PATH);
    } else {
      fs.writeFileSync(ENV_PATH, '# Agiva Mod Environment\nDASHBOARD_PORT=7030\nMOD_WS_PORT=7827\n', 'utf8');
    }
  } catch (e) {
    console.error('[Paths] Failed to seed .env:', e.message);
  }
}

// Auto-migrate legacy default DASHBOARD_PORT=3000 -> 7030 in existing .env
if (fs.existsSync(ENV_PATH)) {
  try {
    const rawEnv = fs.readFileSync(ENV_PATH, 'utf8');
    if (/^DASHBOARD_PORT=3000\r?$/m.test(rawEnv)) {
      const migratedEnv = rawEnv
        .replace(/^# Port untuk web dashboard & API \(default: 3000\)\r?$/m, '# Port untuk web dashboard & API (default: 7030)')
        .replace(/^DASHBOARD_PORT=3000\r?$/m, 'DASHBOARD_PORT=7030');
      fs.writeFileSync(ENV_PATH, migratedEnv, 'utf8');
    }
  } catch {}
}

// Load environment variables from writable ENV_PATH (or bundled .env) BEFORE resolving GAMES_DIR
if (fs.existsSync(ENV_PATH)) {
  dotenv.config({ path: ENV_PATH });
} else {
  const fallbackEnv = path.join(BUNDLED_ROOT, '.env');
  if (fs.existsSync(fallbackEnv)) {
    dotenv.config({ path: fallbackEnv });
  }
}

function resolveInitialGamesDir() {
  const envDir = String(process.env.GAMES_DIR || process.env.PRESETS_DIR || '').trim();
  if (envDir) {
    return { dir: path.resolve(envDir), isCustom: true };
  }
  const appSettingsDir = String(readJsonSafe(APP_SETTINGS_PATH)?.gamesDir || '').trim();
  if (appSettingsDir) {
    return { dir: path.resolve(appSettingsDir), isCustom: true };
  }
  const userPrefsPath = getUserPrefsPath();
  const userPrefsDir = String(readJsonSafe(userPrefsPath)?.gamesDir || '').trim();
  if (userPrefsDir && fs.existsSync(path.resolve(userPrefsDir))) {
    return { dir: path.resolve(userPrefsDir), isCustom: true };
  }
  return { dir: path.join(WRITABLE_ROOT, 'games'), isCustom: false };
}

const initialGamesResolution = resolveInitialGamesDir();
let currentGamesDir = initialGamesResolution.dir;
let isCustomGamesDir = initialGamesResolution.isCustom;

function getGamesDir() {
  return currentGamesDir;
}

function setGamesDir(newDir) {
  if (newDir && typeof newDir === 'string') {
    currentGamesDir = path.resolve(newDir);
    isCustomGamesDir = true;
    const existed = fs.existsSync(currentGamesDir);
    if (!existed) {
      fs.mkdirSync(currentGamesDir, { recursive: true });
    }
    if (!existed || fs.readdirSync(currentGamesDir).length === 0) {
      copyDirIfMissing(BUNDLED_GAMES_DIR, currentGamesDir);
    }
    const existingAppSettings = readJsonSafe(APP_SETTINGS_PATH) || {};
    writeJsonSafe(APP_SETTINGS_PATH, {
      ...existingAppSettings,
      gamesDir: currentGamesDir,
      updatedAt: new Date().toISOString()
    });
    const userPrefsPath = getUserPrefsPath();
    if (userPrefsPath) {
      const existingPrefs = readJsonSafe(userPrefsPath) || {};
      writeJsonSafe(userPrefsPath, {
        ...existingPrefs,
        gamesDir: currentGamesDir,
        updatedAt: new Date().toISOString()
      });
    }
  }
  return currentGamesDir;
}

const SOUNDS_DIR = (WRITABLE_ROOT === BUNDLED_ROOT)
  ? path.join(BUNDLED_ROOT, 'public/sounds')
  : path.join(WRITABLE_ROOT, 'sounds');

const MEDIA_DIR = (WRITABLE_ROOT === BUNDLED_ROOT)
  ? path.join(BUNDLED_ROOT, 'public/media')
  : path.join(WRITABLE_ROOT, 'media');

const EFFECTS_CONFIG_PATH = path.join(WRITABLE_ROOT, 'effects-config.json');
const GIFTS_DATA_PATH = path.join(WRITABLE_ROOT, 'gifts-data.json');
const HOTKEYS_PATH = path.join(DATA_DIR, 'hotkeys.json');
const TTS_CONFIG_PATH = path.join(DATA_DIR, 'tts-sound-config.json');
const COMPAT_CONFIG_PATH = path.join(DATA_DIR, 'compat-ports.json');
const OBS_CONFIG_PATH = path.join(DATA_DIR, 'obs-config.json');
const DONATION_CONFIG_PATH = path.join(DATA_DIR, 'donation-config.json');
const WIDGETS_CONFIG_PATH = path.join(DATA_DIR, 'widgets-config.json');
const ACTIONS_CONFIG_PATH = path.join(DATA_DIR, 'actions-config.json');
const POINTS_CONFIG_PATH = path.join(DATA_DIR, 'points-db.json');
const CHATBOT_CONFIG_PATH = path.join(DATA_DIR, 'chatbot-config.json');
const INTERVALS_CONFIG_PATH = path.join(DATA_DIR, 'intervals-config.json');
const SPOTIFY_CONFIG_PATH = path.join(DATA_DIR, 'spotify-config.json');
const INTEGRATIONS_CONFIG_PATH = path.join(DATA_DIR, 'integrations-config.json');

// Bundled reference paths (read-only fallbacks / seeds)
const BUNDLED_SOUNDS_DIR = path.join(BUNDLED_ROOT, 'public/sounds');
const BUNDLED_MEDIA_DIR = path.join(BUNDLED_ROOT, 'public/media');
const BUNDLED_GAMES_DIR = path.join(BUNDLED_ROOT, 'games');
const BUNDLED_EFFECTS_CONFIG = path.join(BUNDLED_ROOT, 'effects-config.json');
const BUNDLED_GIFTS_DATA = path.join(BUNDLED_ROOT, 'gifts-data.json');
const BUNDLED_DATA_DIR = path.join(BUNDLED_ROOT, 'data');

// Helper to copy directory recursively if not exists
function copyDirIfMissing(srcDir, destDir) {
  try {
    if (!fs.existsSync(srcDir)) return;
    if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
    const entries = fs.readdirSync(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      const srcPath = path.join(srcDir, entry.name);
      const destPath = path.join(destDir, entry.name);
      if (entry.isDirectory()) {
        copyDirIfMissing(srcPath, destPath);
      } else if (!fs.existsSync(destPath)) {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  } catch (err) {
    console.error(`[Paths] Error copying directory ${srcDir} to ${destDir}:`, err.message);
  }
}

// Initial bootstrap if running in packaged mode (portable or installed)
if (WRITABLE_ROOT !== BUNDLED_ROOT) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(SESSIONS_DIR)) fs.mkdirSync(SESSIONS_DIR, { recursive: true });
    if (!fs.existsSync(SOUNDS_DIR)) fs.mkdirSync(SOUNDS_DIR, { recursive: true });
    if (!fs.existsSync(MEDIA_DIR)) fs.mkdirSync(MEDIA_DIR, { recursive: true });

    // Seed effects-config.json if missing
    if (!fs.existsSync(EFFECTS_CONFIG_PATH) && fs.existsSync(BUNDLED_EFFECTS_CONFIG)) {
      fs.copyFileSync(BUNDLED_EFFECTS_CONFIG, EFFECTS_CONFIG_PATH);
    }
    // Seed gifts-data.json if missing
    if (!fs.existsSync(GIFTS_DATA_PATH) && fs.existsSync(BUNDLED_GIFTS_DATA)) {
      fs.copyFileSync(BUNDLED_GIFTS_DATA, GIFTS_DATA_PATH);
    }
    // Seed games directory if missing, or add only completely new bundled games when using default folder
    if (!fs.existsSync(currentGamesDir) && fs.existsSync(BUNDLED_GAMES_DIR)) {
      copyDirIfMissing(BUNDLED_GAMES_DIR, currentGamesDir);
    } else if (!isCustomGamesDir && fs.existsSync(BUNDLED_GAMES_DIR)) {
      for (const entry of fs.readdirSync(BUNDLED_GAMES_DIR, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const destGameDir = path.join(currentGamesDir, entry.name);
        if (!fs.existsSync(destGameDir)) {
          copyDirIfMissing(path.join(BUNDLED_GAMES_DIR, entry.name), destGameDir);
        }
      }
    }
    // Seed bundled data/*.json templates
    if (fs.existsSync(BUNDLED_DATA_DIR)) {
      copyDirIfMissing(BUNDLED_DATA_DIR, DATA_DIR);
    }
  } catch (e) {
    console.error('[Paths] Initialization error:', e.message);
  }
}

module.exports = {
  isElectron,
  isPackaged,
  BUNDLED_ROOT,
  WRITABLE_ROOT,
  ENV_PATH,
  DATA_DIR,
  SESSIONS_DIR,
  APP_SETTINGS_PATH,
  get GAMES_DIR() { return currentGamesDir; },
  getGamesDir,
  setGamesDir,
  copyDirIfMissing,
  SOUNDS_DIR,
  MEDIA_DIR,
  BUNDLED_SOUNDS_DIR,
  BUNDLED_MEDIA_DIR,
  BUNDLED_GAMES_DIR,
  EFFECTS_CONFIG_PATH,
  GIFTS_DATA_PATH,
  HOTKEYS_PATH,
  TTS_CONFIG_PATH,
  COMPAT_CONFIG_PATH,
  OBS_CONFIG_PATH,
  DONATION_CONFIG_PATH,
  WIDGETS_CONFIG_PATH,
  ACTIONS_CONFIG_PATH,
  POINTS_CONFIG_PATH,
  CHATBOT_CONFIG_PATH,
  INTERVALS_CONFIG_PATH,
  SPOTIFY_CONFIG_PATH,
  INTEGRATIONS_CONFIG_PATH
};
