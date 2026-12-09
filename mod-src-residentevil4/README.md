# Agiva RE4 Remake Mod (`ResidentEvil4`)

Paket mod interaktif TikTok Live untuk **Resident Evil 4 Remake (`re4.exe`)** berbasis REFramework + Direct2D, dengan **68 efek**, Gacha Rolling Spin D2D, Overlay 9:16 top-center, 3D viewer nametag di atas kepala musuh, dan Remote Whitelist Auth.

## Struktur Paket

- `game-files/` — File mod siap-copy ke folder instalasi Resident Evil 4 Remake (sebelah `re4.exe`):
  - `dinput8.dll` (REFramework)
  - `HttpBridge.dll` (HTTP Server port `8082`)
  - `reframework/plugins/reframework-d2d.dll` (Direct2D Overlay & 3D Nametag)
  - `reframework/autorun/reframework-d2d.lua`
  - `reframework/autorun/agiva-re4.lua`
- `bridge/` — Companion Bridge standalone (**tanpa perlu install Node.js**):
  - `AgivaRE4Bridge.exe` (.NET Framework 4.8 bawaan Windows 10/11, ~23 KB)
  - `start-re4-bridge.bat`
  - `AgivaRE4Bridge.cs` & `agiva-re4-bridge.js` (source code)

## Cara Instalasi & Pakai

1. **Backup** terlebih dahulu jika di folder game RE4 Remake sudah ada `dinput8.dll` atau folder `reframework/`.
2. **Copy semua isi** di dalam folder `game-files/` ke folder instalasi **Resident Evil 4 Remake** (tempat `re4.exe` berada).
3. Jalankan **`Agiva-Mod`** dan pilih game **`Resident Evil 4 Remake (Agiva REFramework)`**:
   - **Mode Seamless (`Agiva-Mod v1.7.6+`)**: Tidak perlu menjalankan bridge terpisah — `Agiva-Mod` otomatis terhubung langsung ke `HttpBridge.dll` (`http://127.0.0.1:8082/trigger_effect`).
   - **Mode Standalone (`Agiva-Mod v1.7.5` / eksternal)**: Jalankan **`bridge/AgivaRE4Bridge.exe`** (atau `bridge/start-re4-bridge.bat`). Jika berjalan bersamaan dengan `v1.7.6+`, built-in driver otomatis mengalah sehingga efek tidak pernah terpicu dua kali.
4. Buka game **Resident Evil 4 Remake**, muat save/campaign, lalu tes efek dari dashboard `Agiva-Mod` (pastikan akun TikTok terdaftar di whitelist, atau hubungi `@mameboii`).
