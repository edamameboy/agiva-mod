// src/updater.js — GitHub Release & Update Checker for Agiva Mod
'use strict';

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const paths = require('./paths');
const pkg = require('../package.json');

const REPO_OWNER = 'edamameboy';
const REPO_NAME = 'agiva-mod';
const GITHUB_REPO_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}`;
const GITHUB_API_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
const RAW_PACKAGE_URL = `https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/main/package.json`;

let updateCache = null;
let lastCheckTime = 0;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
let isDownloading = false;

/**
 * Compare two semver strings: '1.2.1' vs '1.2.2'
 * Returns 1 if v1 > v2, -1 if v1 < v2, 0 if equal
 */
function compareVersions(v1, v2) {
  const clean = v => (v || '').replace(/^[^\d]*/, '').split('-')[0].trim();
  const p1 = clean(v1).split('.').map(n => parseInt(n, 10) || 0);
  const p2 = clean(v2).split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(p1.length, p2.length);

  for (let i = 0; i < len; i++) {
    const num1 = p1[i] || 0;
    const num2 = p2[i] || 0;
    if (num1 > num2) return 1;
    if (num1 < num2) return -1;
  }
  return 0;
}

/**
 * Perform HTTPS GET request with JSON parsing
 */
function fetchJson(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const options = {
      hostname: parsed.hostname,
      path: parsed.pathname + parsed.search,
      method: 'GET',
      headers: {
        'User-Agent': `agiva-mod/${pkg.version}`,
        'Accept': 'application/vnd.github.v3+json, application/json',
        ...headers
      },
      timeout: 10000
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(data);
        } catch (e) {
          return reject(new Error(`Invalid JSON response (status ${res.statusCode})`));
        }
        resolve({ statusCode: res.statusCode, data: json });
      });
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Connection timed out'));
    });

    req.on('error', err => reject(err));
    req.end();
  });
}

/**
 * Perform HTTPS GET request without following redirects, returning status, headers, and text body
 */
function fetchHttpText(url, { timeout = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const options = {
      hostname: parsed.hostname,
      path: parsed.pathname + parsed.search,
      method: 'GET',
      headers: {
        'User-Agent': `agiva-mod/${pkg.version}`,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      },
      timeout
    };

    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        resolve({ statusCode: res.statusCode, headers: res.headers, body });
      });
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Connection timed out'));
    });

    req.on('error', err => reject(err));
    req.end();
  });
}

/**
 * Parse unique release asset download links from GitHub expanded_assets HTML fragment
 */
function parseAssetsFromExpandedHtml(html) {
  if (!html || typeof html !== 'string') return [];
  const prefix = `/${REPO_OWNER}/${REPO_NAME}/releases/download/`;
  const regex = new RegExp(`href="(${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^"]+)"`, 'gi');
  const seen = new Set();
  const assets = [];
  let match;

  while ((match = regex.exec(html)) !== null) {
    const relPath = match[1].split('?')[0];
    if (seen.has(relPath)) continue;
    seen.add(relPath);

    const rawName = relPath.split('/').pop() || '';
    let name = rawName;
    try { name = decodeURIComponent(rawName); } catch {}
    if (!name) continue;

    assets.push({
      name,
      size: null,
      downloadUrl: `https://github.com${relPath}`,
      downloadCount: 0
    });
  }
  return assets;
}

/**
 * Select preferred portable & setup .exe download URLs from normalized assets list
 */
function pickReleaseAssets(assets = []) {
  const exeAssets = assets.filter(a => a && typeof a.name === 'string' && a.name.toLowerCase().endsWith('.exe'));
  const portable =
    exeAssets.find(a => a.name.toLowerCase().includes('portable')) ||
    exeAssets.find(a => !a.name.toLowerCase().includes('setup')) ||
    null;
  const setup = exeAssets.find(a => a.name.toLowerCase().includes('setup')) || null;

  return {
    portableDownloadUrl: portable ? portable.downloadUrl : null,
    setupDownloadUrl: setup ? setup.downloadUrl : null
  };
}

/**
 * Fetch release assets from GitHub web expanded_assets endpoint (rate-limit-free)
 */
async function fetchAssetsForTag(tag) {
  if (!tag) return [];
  try {
    const url = `${GITHUB_REPO_URL}/releases/expanded_assets/${encodeURIComponent(tag)}`;
    const res = await fetchHttpText(url, { timeout: 10000 });
    if (res.statusCode === 200 && res.body) {
      return parseAssetsFromExpandedHtml(res.body);
    }
  } catch {}
  return [];
}

/**
 * Resolve latest GitHub release metadata & binaries via web redirect (bypasses REST API rate limits)
 */
async function fetchLatestReleaseFromWeb() {
  try {
    const latestRes = await fetchHttpText(`${GITHUB_REPO_URL}/releases/latest`, { timeout: 10000 });
    const location = latestRes.headers?.location || '';
    const tagMatch = location.match(/\/releases\/tag\/([^/?#]+)/i);
    if (!tagMatch || !tagMatch[1]) return null;

    let remoteTag = tagMatch[1];
    try { remoteTag = decodeURIComponent(remoteTag); } catch {}
    const remoteVersion = remoteTag.replace(/^[^\d]*/, '').trim();
    if (!remoteVersion) return null;

    const releaseUrl = `${GITHUB_REPO_URL}/releases/tag/${encodeURIComponent(remoteTag)}`;
    const assets = await fetchAssetsForTag(remoteTag);
    return { remoteTag, remoteVersion, releaseUrl, assets };
  } catch {
    return null;
  }
}

/**
 * Validate that a download URL belongs to official Agiva Mod GitHub releases
 */
function isAllowedDownloadUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    if (process.env.AGIVA_UPDATER_ALLOW_LOCAL === '1' && parsed.protocol === 'http:') {
      return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    }
    if (parsed.protocol !== 'https:') return false;
    if (parsed.hostname === 'github.com' && parsed.pathname.startsWith(`/${REPO_OWNER}/${REPO_NAME}/`)) {
      return true;
    }
    if (parsed.hostname === 'objects.githubusercontent.com') {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Check for updates against GitHub Releases, GitHub Web fallback, & main package.json
 */
async function checkForUpdates({ force = false } = {}) {
  const now = Date.now();
  if (!force && updateCache && (now - lastCheckTime) < CACHE_TTL_MS) {
    return updateCache;
  }

  const currentVersion = pkg.version;
  const isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_DIR);
  const isPackaged = Boolean(paths.isPackaged);
  const canAutoInstall = Boolean(process.env.PORTABLE_EXECUTABLE_FILE || isPackaged);

  let result = {
    ok: true,
    currentVersion,
    latestVersion: currentVersion,
    hasUpdate: false,
    releaseName: '',
    releaseNotes: '',
    releaseUrl: `${GITHUB_REPO_URL}/releases`,
    publishedAt: '',
    assets: [],
    portableDownloadUrl: null,
    setupDownloadUrl: null,
    isPortable,
    isPackaged,
    canAutoInstall,
    source: 'github-api',
    checkedAt: new Date().toISOString()
  };

  try {
    // 1. Try GitHub Releases API first (best for full changelog & metadata)
    try {
      const apiRes = await fetchJson(GITHUB_API_URL);

      if (apiRes.statusCode === 200 && apiRes.data && apiRes.data.tag_name) {
        const release = apiRes.data;
        const remoteTag = release.tag_name;
        const remoteVersion = remoteTag.replace(/^[^\d]*/, '').trim();

        result.latestVersion = remoteVersion;
        result.releaseName = release.name || `Version ${remoteVersion}`;
        result.releaseNotes = release.body || '';
        result.releaseUrl = release.html_url || `${GITHUB_REPO_URL}/releases/tag/${remoteTag}`;
        result.publishedAt = release.published_at || '';
        result.hasUpdate = compareVersions(remoteVersion, currentVersion) > 0;

        if (Array.isArray(release.assets)) {
          result.assets = release.assets.map(a => ({
            name: a.name,
            size: a.size,
            downloadUrl: a.browser_download_url,
            downloadCount: a.download_count
          }));
          const picked = pickReleaseAssets(result.assets);
          result.portableDownloadUrl = picked.portableDownloadUrl;
          result.setupDownloadUrl = picked.setupDownloadUrl;
        }

        updateCache = result;
        lastCheckTime = now;
        return result;
      }
    } catch {}

    // 2. Fallback to rate-limit-free GitHub Web Releases (/releases/latest + /releases/expanded_assets)
    const webRelease = await fetchLatestReleaseFromWeb();
    if (webRelease && webRelease.remoteVersion) {
      result.source = 'github-web';
      result.latestVersion = webRelease.remoteVersion;
      result.hasUpdate = compareVersions(webRelease.remoteVersion, currentVersion) > 0;
      result.releaseName = `Agiva Mod ${webRelease.remoteTag}`;
      result.releaseUrl = webRelease.releaseUrl;
      result.assets = webRelease.assets || [];

      const picked = pickReleaseAssets(result.assets);
      result.portableDownloadUrl = picked.portableDownloadUrl;
      result.setupDownloadUrl = picked.setupDownloadUrl;
      result.releaseNotes = result.hasUpdate
        ? `Rilis terbaru ${webRelease.remoteTag} tersedia di GitHub Releases dan siap dipasang otomatis.`
        : `Aplikasi sudah menggunakan versi terbaru (v${currentVersion}).`;

      updateCache = result;
      lastCheckTime = now;
      return result;
    }

    // 3. Fallback to raw package.json if releases endpoint returned nothing
    const rawRes = await fetchJson(RAW_PACKAGE_URL);
    if (rawRes.statusCode === 200 && rawRes.data && rawRes.data.version) {
      const remoteVersion = rawRes.data.version;
      result.source = 'raw-package';
      result.latestVersion = remoteVersion;
      result.hasUpdate = compareVersions(remoteVersion, currentVersion) > 0;
      result.releaseName = `Agiva Mod v${remoteVersion}`;

      const tagAssets = await fetchAssetsForTag(`v${remoteVersion}`);
      if (tagAssets.length > 0) {
        result.assets = tagAssets;
        const picked = pickReleaseAssets(tagAssets);
        result.portableDownloadUrl = picked.portableDownloadUrl;
        result.setupDownloadUrl = picked.setupDownloadUrl;
        result.releaseUrl = `${GITHUB_REPO_URL}/releases/tag/v${remoteVersion}`;
      }

      result.releaseNotes = result.hasUpdate
        ? `Versi baru v${remoteVersion} telah dirilis di GitHub repository.`
        : 'Aplikasi sudah versi terbaru.';

      updateCache = result;
      lastCheckTime = now;
      return result;
    }

    // If none found yet
    result.hasUpdate = false;
    result.releaseNotes = 'Belum ada rilis baru di repositori GitHub.';
    updateCache = result;
    lastCheckTime = now;
    return result;

  } catch (err) {
    // If offline or connection error, still return current version cleanly without crash
    return {
      ok: false,
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      isPortable,
      isPackaged,
      canAutoInstall,
      releaseUrl: `${GITHUB_REPO_URL}/releases`,
      error: err.message || 'Gagal terhubung ke GitHub',
      checkedAt: new Date().toISOString()
    };
  }
}

/**
 * Download a binary file with HTTP/HTTPS redirect support, inactivity timeout, and truncation guard
 */
function downloadFile(url, destPath, onProgress) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      fs.unlink(destPath, () => {});
      reject(err);
    };

    function get(currentUrl, redirectCount = 0) {
      if (redirectCount > 8) {
        return finishReject(new Error('Terlalu banyak pengalihan (redirect limit exceeded)'));
      }
      try {
        const parsed = new URL(currentUrl);
        const client = parsed.protocol === 'http:' ? http : https;

        const req = client.get(currentUrl, {
          headers: {
            'User-Agent': `agiva-mod/${pkg.version}`,
            'Accept': 'application/octet-stream, */*'
          }
        }, (res) => {
          if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
            const redirectUrl = res.headers.location;
            res.resume();
            if (!redirectUrl) return finishReject(new Error('Redirect URL kosong'));
            const nextUrl = new URL(redirectUrl, currentUrl).href;
            return get(nextUrl, redirectCount + 1);
          }

          if (res.statusCode !== 200) {
            res.resume();
            return finishReject(new Error(`Unduhan gagal dengan status HTTP ${res.statusCode}`));
          }

          const totalBytes = parseInt(res.headers['content-length'] || '0', 10);
          let receivedBytes = 0;
          let lastReportTime = 0;
          const fileStream = fs.createWriteStream(destPath);

          res.on('data', (chunk) => {
            receivedBytes += chunk.length;
            fileStream.write(chunk);

            const now = Date.now();
            if (onProgress && totalBytes > 0 && (now - lastReportTime > 150 || receivedBytes >= totalBytes)) {
              lastReportTime = now;
              const percent = Math.min(100, Math.round((receivedBytes / totalBytes) * 100));
              onProgress({
                percent,
                receivedBytes,
                totalBytes,
                receivedMB: (receivedBytes / (1024 * 1024)).toFixed(1),
                totalMB: (totalBytes / (1024 * 1024)).toFixed(1)
              });
            }
          });

          res.on('end', () => {
            fileStream.end(() => {
              if (settled) return;
              if (totalBytes > 0 && receivedBytes < totalBytes) {
                return finishReject(new Error(`Unduhan terputus (${receivedBytes}/${totalBytes} bytes)`));
              }
              settled = true;
              resolve({ destPath, totalBytes: receivedBytes });
            });
          });

          res.on('error', (err) => {
            fileStream.destroy();
            finishReject(err);
          });

          fileStream.on('error', (err) => {
            fileStream.destroy();
            finishReject(err);
          });
        });

        req.setTimeout(30000, () => {
          req.destroy(new Error('Unduhan timeout karena tidak ada data masuk selama 30 detik'));
        });

        req.on('error', (err) => {
          finishReject(err);
        });
      } catch (err) {
        finishReject(err);
      }
    }

    get(url);
  });
}

/**
 * Sanitize and resolve update download destination cleanly:
 * - Portable mode: save into the same folder as the current portable .exe (shares `agiva-data/`)
 * - Setup / Dev mode: save installer into dedicated temp update folder
 */
function resolveUpdateDestination(targetUrl, { isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_DIR), remoteVersion = '' } = {}) {
  let fileName = '';
  try {
    const parsed = new URL(targetUrl);
    const rawBase = decodeURIComponent(path.basename(parsed.pathname || ''));
    if (rawBase && rawBase.toLowerCase().endsWith('.exe')) {
      fileName = rawBase.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    }
  } catch {}

  const verTag = String(remoteVersion || 'update').replace(/[^a-zA-Z0-9._-]/g, '');
  if (!fileName) {
    fileName = `Agiva-Mod-${verTag}-${isPortable ? 'portable' : 'setup'}.exe`;
  }

  if (isPortable && process.env.PORTABLE_EXECUTABLE_DIR) {
    const targetDir = path.resolve(process.env.PORTABLE_EXECUTABLE_DIR);
    if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
    let destPath = path.join(targetDir, fileName);
    const currentExe = process.env.PORTABLE_EXECUTABLE_FILE ? path.resolve(process.env.PORTABLE_EXECUTABLE_FILE) : '';
    if (currentExe && path.resolve(destPath).toLowerCase() === currentExe.toLowerCase()) {
      const altName = `Agiva-Mod-${verTag || Date.now()}-new-portable.exe`;
      destPath = path.join(targetDir, altName);
    }
    return destPath;
  }

  const updateTmpDir = path.join(os.tmpdir(), 'Agiva-Mod-Update');
  if (!fs.existsSync(updateTmpDir)) fs.mkdirSync(updateTmpDir, { recursive: true });
  return path.join(updateTmpDir, fileName);
}

/**
 * Launch downloaded executable directly via Electron shell (zero hidden scripts) and quit cleanly
 */
function launchDownloadedUpdate(downloadedExePath, options = {}) {
  const {
    skipExit = false,
    onBeforeExit = null,
    forceLaunch = false
  } = options || {};

  const isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_DIR);
  const isPackaged = Boolean(paths.isPackaged);

  if (!isPortable && !isPackaged && !forceLaunch) {
    return {
      success: true,
      mode: 'dev',
      message: `File update berhasil diunduh ke: ${downloadedExePath}. Silakan jalankan file tersebut secara manual.`,
      newExePath: downloadedExePath
    };
  }

  if (skipExit) {
    return {
      success: true,
      mode: isPortable ? 'portable' : 'setup',
      newExePath: downloadedExePath,
      targetDir: path.dirname(downloadedExePath)
    };
  }

  setTimeout(async () => {
    try {
      if (typeof onBeforeExit === 'function') {
        await onBeforeExit();
      }
    } catch (e) {
      console.error('[Updater] Pre-exit cleanup error:', e?.message || e);
    }

    try {
      global.agivaElectronBridge?.releaseSingleInstanceLock?.();
    } catch {}

    let openOk = false;
    try {
      if (global.agivaElectronBridge && typeof global.agivaElectronBridge.openPath === 'function') {
        const res = await global.agivaElectronBridge.openPath(downloadedExePath);
        openOk = Boolean(res?.ok);
        if (!openOk) {
          console.error('[Updater] shell.openPath failed:', res?.error || 'unknown');
        }
      } else {
        const child = spawn(downloadedExePath, [], {
          cwd: path.dirname(downloadedExePath),
          detached: true,
          stdio: 'ignore'
        });
        child.unref();
        openOk = true;
      }
    } catch (err) {
      console.error('[Updater] Failed to launch update binary:', err?.message || err);
    }

    if (!openOk) {
      try {
        global.agivaElectronBridge?.showItemInFolder?.(downloadedExePath);
      } catch {}
      return;
    }

    setTimeout(() => {
      if (global.agivaElectronBridge && typeof global.agivaElectronBridge.quit === 'function') {
        global.agivaElectronBridge.quit();
      } else {
        process.exit(0);
      }
    }, 250);

    const failsafe = setTimeout(() => process.exit(0), 2000);
    if (typeof failsafe.unref === 'function') failsafe.unref();
  }, 350);

  return {
    success: true,
    mode: isPortable ? 'portable' : 'setup',
    newExePath: downloadedExePath,
    targetDir: path.dirname(downloadedExePath)
  };
}

/**
 * Verify downloaded Windows PE executable file has valid MZ magic header and non-trivial size
 */
function assertValidWindowsExe(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error('File pembaruan tidak ditemukan setelah unduhan.');
  }
  const stat = fs.statSync(filePath);
  if (!stat || stat.size < 64) {
    throw new Error('File pembaruan rusak atau ukurannya terlalu kecil.');
  }
  const header = Buffer.alloc(2);
  const fd = fs.openSync(filePath, 'r');
  try {
    fs.readSync(fd, header, 0, 2, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (header[0] !== 0x4D || header[1] !== 0x5A) {
    throw new Error('File yang diunduh bukan executable Windows (.exe) yang valid.');
  }
}

/**
 * High-level download and apply update
 */
async function downloadAndApplyUpdate(targetUrl, onProgress, options = {}) {
  if (isDownloading) {
    throw new Error('Proses pengunduhan pembaruan sedang berlangsung!');
  }

  if (!targetUrl) {
    throw new Error('URL unduhan pembaruan tidak ditemukan');
  }

  if (!isAllowedDownloadUrl(targetUrl)) {
    throw new Error('URL unduhan tidak diizinkan (harus dari rilis resmi GitHub Agiva Mod).');
  }

  isDownloading = true;
  let destPath = resolveUpdateDestination(targetUrl, {
    remoteVersion: options?.remoteVersion || ''
  });
  const partPath = `${destPath}.${Date.now()}.download`;

  try {
    await downloadFile(targetUrl, partPath, onProgress);
    assertValidWindowsExe(partPath);
    try {
      if (fs.existsSync(destPath)) {
        fs.unlinkSync(destPath);
      }
    } catch {
      const ext = path.extname(destPath);
      const stem = path.basename(destPath, ext);
      destPath = path.join(path.dirname(destPath), `${stem}-${Date.now()}${ext}`);
    }
    fs.renameSync(partPath, destPath);
    isDownloading = false;
    return launchDownloadedUpdate(destPath, options);
  } catch (err) {
    isDownloading = false;
    try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch {}
    throw err;
  }
}

module.exports = {
  checkForUpdates,
  downloadAndApplyUpdate,
  launchDownloadedUpdate,
  performSelfRestart: launchDownloadedUpdate,
  resolveUpdateDestination,
  isAllowedDownloadUrl,
  getCurrentVersion: () => pkg.version,
  getRepoUrl: () => GITHUB_REPO_URL
};
