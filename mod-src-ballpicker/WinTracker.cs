using System;
using GolfYard.Gameplay;
using HarmonyLib;
using UnityEngine;

namespace AgivaBallPickerMod
{
    /// <summary>
    /// Tracks stream Win Counter (WIN X/Y, starts at 0/0):
    /// - Automatically +1 when player clears all balls + submits all special balls and the Game Cleared (Stats) panel appears.
    /// - Automatically -1 (can go negative) whenever the game save is reset.
    /// </summary>
    public static class WinTracker
    {
        public static int Wins { get; private set; }
        public static int Target { get; private set; }
        public static float LastWinFlashUntil { get; private set; }

        public static string DisplayText => $"WIN {Wins}/{Target}";

        private static bool _winAwardedThisRun;
        private static float _lastResetAt = -10f;

        public static void OnGameCleared()
        {
            if (_winAwardedThisRun) return;
            _winAwardedThisRun = true;

            Wins++;
            LastWinFlashUntil = Time.unscaledTime + 2.5f;

            Plugin.Log.LogInfo($"[WinTracker] GAME CLEARED! WIN +1 -> {DisplayText}");
            ModOverlay.ShowToast("", $"GAME CLEARED! WIN +1 ({DisplayText})", 5.0f);
            ModOverlay.TriggerFlash(new Color(1f, 0.90f, 0.30f), 0.6f);
            TikTokWebSocketClient.SendGameEvent("win", 1, Wins, Target);
        }

        public static void OnGameReset()
        {
            float now = Time.unscaledTime;
            if (now - _lastResetAt < 1.0f) return;
            _lastResetAt = now;

            _winAwardedThisRun = false;
            Wins--;

            Plugin.Log.LogInfo($"[WinTracker] GAME RESET! WIN -1 -> {DisplayText}");
            ModOverlay.ShowToast("", $"GAME RESET! WIN -1 ({DisplayText})", 4.5f);
            ModOverlay.TriggerFlash(new Color(0.95f, 0.25f, 0.25f), 0.5f);
            TikTokWebSocketClient.SendGameEvent("reset", -1, Wins, Target);
        }

        public static void ModifyWin(int delta, string user = "")
        {
            Wins += delta;
            if (delta > 0) LastWinFlashUntil = Time.unscaledTime + 1.8f;

            string sign = delta >= 0 ? $"+{delta}" : delta.ToString();
            ModOverlay.ShowToast(user, $"WIN {sign} ({DisplayText})", 3.5f);
            TikTokWebSocketClient.SendGameEvent(delta >= 0 ? "win" : "reset", delta, Wins, Target);
        }

        public static void ModifyTarget(int delta, string user = "")
        {
            Target = Mathf.Max(0, Target + delta);
            ModOverlay.ShowToast(user, $"Target Win \u2192 {DisplayText}", 2.5f);
        }

        public static void ResetCounter(string user = "")
        {
            Wins = 0;
            Target = 0;
            _winAwardedThisRun = false;
            ModOverlay.ShowToast(user, $"Counter Reset ({DisplayText})", 2.5f);
        }

        /// <summary>
        /// Harmony patch: triggers WIN +1 the exact moment the Game Cleared (Finale Stats) panel appears.
        /// </summary>
        [HarmonyPatch(typeof(GameSession), nameof(GameSession.ShowFinaleStats))]
        private static class PatchShowFinaleStats
        {
            private static void Postfix(GameSession __instance)
            {
                if (__instance != null && __instance.State == UiState.Stats)
                {
                    OnGameCleared();
                }
            }
        }

        /// <summary>
        /// Harmony patch: triggers WIN -1 whenever the game save is wiped/reset (via TikTok reset_progress or in-game reset).
        /// </summary>
        [HarmonyPatch(typeof(SaveReset), nameof(SaveReset.Wipe))]
        private static class PatchSaveResetWipe
        {
            private static void Postfix(SaveResetResult __result)
            {
                if (__result == SaveResetResult.Done)
                {
                    OnGameReset();
                }
            }
        }
    }
}
