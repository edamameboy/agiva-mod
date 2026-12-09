using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using GolfYard.Gameplay;
using UnityEngine;
using UnityEngine.Networking;

namespace AgivaBallPickerMod
{
    /// <summary>
    /// Remote server whitelist verification (fetches live whitelist from server; no local editable file).
    /// Blocks all mod effects when not authorized, and locks gameplay if an unregistered TikTok account is used.
    /// </summary>
    public static class AuthManager
    {
        public static bool IsAuthorized { get; private set; }
        public static bool HasChecked { get; private set; }
        public static bool IsLockedByUnauthorizedAccount => HasChecked && !IsAuthorized && !string.IsNullOrEmpty(LastCheckedUsername);
        public static string LastCheckedUsername { get; private set; } = "";

        private static readonly HashSet<string> Whitelist = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        // Remote server whitelist URL encrypted with XOR 0x42 (cannot be edited via config or local files)
        private static readonly byte[] EncryptedUrl =
        {
            0x2A, 0x36, 0x36, 0x32, 0x31, 0x78, 0x6D, 0x6D, 0x30, 0x23, 0x35, 0x6C, 0x25, 0x2B, 0x36, 0x2A,
            0x37, 0x20, 0x37, 0x31, 0x27, 0x30, 0x21, 0x2D, 0x2C, 0x36, 0x27, 0x2C, 0x36, 0x6C, 0x21, 0x2D,
            0x2F, 0x6D, 0x27, 0x26, 0x23, 0x2F, 0x23, 0x2F, 0x27, 0x20, 0x2D, 0x3B, 0x6D, 0x23, 0x25, 0x2B,
            0x34, 0x23, 0x6F, 0x2F, 0x2D, 0x26, 0x6D, 0x2F, 0x23, 0x2B, 0x2C, 0x6D, 0x35, 0x2A, 0x2B, 0x36,
            0x27, 0x2E, 0x2B, 0x31, 0x36, 0x6C, 0x36, 0x3A, 0x36
        };

        private static string GetRemoteUrl()
        {
            char[] chars = new char[EncryptedUrl.Length];
            for (int i = 0; i < EncryptedUrl.Length; i++)
            {
                chars[i] = (char)(EncryptedUrl[i] ^ 0x42);
            }
            // Append cache-buster so server updates take effect immediately
            return new string(chars) + "?t=" + DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        }

        public static async Task CheckAuthorizationAsync(string username)
        {
            string cleanUser = (username ?? "").Replace("@", "").Trim().ToLowerInvariant();
            LastCheckedUsername = cleanUser;

            if (string.IsNullOrEmpty(cleanUser))
            {
                IsAuthorized = false;
                HasChecked = false;
                UnlockGameplayIfRestored();
                return;
            }

            try
            {
                using var www = UnityWebRequest.Get(GetRemoteUrl());
                www.timeout = 10;
                var op = www.SendWebRequest();

                while (!op.isDone)
                {
                    await Task.Yield();
                }

                if (www.result != UnityWebRequest.Result.Success)
                {
                    throw new Exception(www.error);
                }

                string content = www.downloadHandler.text ?? "";
                Whitelist.Clear();
                foreach (var line in content.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries))
                {
                    string entry = line.Replace("@", "").Trim().ToLowerInvariant();
                    if (!string.IsNullOrEmpty(entry))
                    {
                        Whitelist.Add(entry);
                    }
                }

                HasChecked = true;
                IsAuthorized = Whitelist.Contains(cleanUser);

                if (IsAuthorized)
                {
                    Plugin.Log.LogInfo($"[Auth] Account '@{cleanUser}' verified via server whitelist.");
                    UnlockGameplayIfRestored();
                    ModOverlay.ShowToast("", $"Akun Terverifikasi \u2192 @{cleanUser}", 3.5f);
                }
                else
                {
                    Plugin.Log.LogWarning($"[Auth] UNREGISTERED ACCOUNT '@{cleanUser}'! Gameplay & Mod locked.");
                    EnforceUnauthorizedLock();
                }
            }
            catch (Exception ex)
            {
                Plugin.Log.LogError($"[Auth] Failed to verify whitelist from server: {ex.Message}");
                HasChecked = true;
                IsAuthorized = false; // Fail-secure
                EnforceUnauthorizedLock();
            }
        }

        public static void EnforceUnauthorizedLock()
        {
            if (!IsLockedByUnauthorizedAccount) return;

            Time.timeScale = 0f;
            Cursor.lockState = CursorLockMode.None;
            Cursor.visible = true;

            var player = UnityEngine.Object.FindAnyObjectByType<PlayerController>();
            if (player != null)
            {
                player.InputBlocked = true;
            }
        }

        private static void UnlockGameplayIfRestored()
        {
            Time.timeScale = 1f;
            var session = UnityEngine.Object.FindAnyObjectByType<GameSession>();
            if (session != null)
            {
                session.RefreshCursorState();
            }
        }
    }
}
