using BepInEx;
using BepInEx.Configuration;
using BepInEx.Logging;
using HarmonyLib;
using UnityEngine;

namespace AgivaBallPickerMod
{
    [BepInPlugin(PluginGuid, PluginName, PluginVersion)]
    public class Plugin : BaseUnityPlugin
    {
        public const string PluginGuid = "com.agivamod.ballpicker";
        public const string PluginName = "Agiva BallPicker TikTok Mod";
        public const string PluginVersion = "1.1.0";

        internal static ManualLogSource Log = null!;
        internal static Plugin Instance = null!;

        internal static ConfigEntry<string> BridgeUrl = null!;
        internal static ConfigEntry<bool> ShowOverlay = null!;
        internal static ConfigEntry<bool> ShowWinCounter = null!;
        internal static ConfigEntry<bool> AllowDangerousEffects = null!;
        internal static ConfigEntry<bool> CompactHud9x16 = null!;
        internal static ConfigEntry<float> SafeZoneWidth = null!;
        internal static ConfigEntry<float> TopLeftHudScale = null!;
        internal static ConfigEntry<float> BottomLeftHudScale = null!;
        internal static ConfigEntry<float> HudEdgeMargin = null!;
        internal static ConfigEntry<int> BallRainBaseCount = null!;
        internal static ConfigEntry<int> BallRainPerCoin = null!;
        internal static ConfigEntry<int> GoldBallRainBaseCount = null!;
        internal static ConfigEntry<int> GoldBallRainPerCoin = null!;
        internal static ConfigEntry<int> BallRainMaxCount = null!;

        private GameObject? _host;
        private Harmony? _harmony;

        private void Awake()
        {
            Instance = this;
            Log = Logger;

            BridgeUrl = Config.Bind("Connection", "BridgeWebSocketUrl", "ws://127.0.0.1:7827",
                "WebSocket URL of the Agiva Mod bridge server (default: ws://127.0.0.1:7827).");
            ShowOverlay = Config.Bind("UI", "ShowOverlay", true,
                "Show Agiva pill notifications and Gacha spin overlay (toggle in-game with F8).");
            ShowWinCounter = Config.Bind("UI", "ShowWinCounter", true,
                "Show WIN 0/0 pill counter in-game (PageUp/PageDown adjusts target, F10 resets to 0/0).");
            CompactHud9x16 = Config.Bind("UI", "CompactHud9x16", true,
                "Compact centered HUD for 9:16 live streaming (no multi-crop needed; toggle center width with F9, resize live with [ and ]).");
            SafeZoneWidth = Config.Bind("UI", "SafeZoneWidth", 980f,
                "Centered HUD width in reference 1920x1080 pixels (adjust live in-game with [ and ] keys).");
            TopLeftHudScale = Config.Bind("UI", "TopLeftHudScale", 0.78f,
                "Scale factor for the top-left Money/Balls/Stars stack in compact mode.");
            BottomLeftHudScale = Config.Bind("UI", "BottomLeftHudScale", 0.80f,
                "Scale factor for the bottom-left Yard Clean + Bag stack in compact mode.");
            HudEdgeMargin = Config.Bind("UI", "HudEdgeMargin", 16f,
                "Margin in pixels from the centered safe-zone edges.");
            AllowDangerousEffects = Config.Bind("Safety", "AllowDangerousEffects", true,
                "Allow reset_progress and force_close effects from TikTok Live.");

            BallRainBaseCount = Config.Bind("BallRain", "NormalBaseCount", 60,
                "Base number of normal golf balls spawned by ball_rain (adjustable in-game via F7).");
            BallRainPerCoin = Config.Bind("BallRain", "NormalPerCoin", 15,
                "Additional normal golf balls per gift coin (0 = fixed amount).");
            GoldBallRainBaseCount = Config.Bind("BallRain", "GoldBaseCount", 25,
                "Base number of gold golf balls spawned by gold_ball_rain (adjustable in-game via F7).");
            GoldBallRainPerCoin = Config.Bind("BallRain", "GoldPerCoin", 5,
                "Additional gold golf balls per gift coin (0 = fixed amount).");
            BallRainMaxCount = Config.Bind("BallRain", "MaxCountPerTrigger", 1500,
                "Safety maximum balls spawned per rain trigger (100 - 5000).");

            _harmony = new Harmony(PluginGuid);
            _harmony.PatchAll();

            // Keep a persistent DontDestroyOnLoad host so scene loads (Splash -> MainMenu -> SampleScene) never kill the WS bridge
            _host = new GameObject("AgivaBallPickerModHost");
            DontDestroyOnLoad(_host);
            _host.hideFlags = HideFlags.HideAndDontSave;

            _host.AddComponent<ModOverlay>();
            _host.AddComponent<ModSettingsUI>();
            _host.AddComponent<HudLayoutPatcher>();
            _host.AddComponent<BallPickerEffects>();
            var ws = _host.AddComponent<TikTokWebSocketClient>();
            ws.Connect(BridgeUrl.Value);

            Log.LogInfo($"[{PluginName}] v{PluginVersion} initialized (Harmony patches active). Connecting to {BridgeUrl.Value}...");
        }

        private void OnDestroy()
        {
            _harmony?.UnpatchSelf();
            if (_host != null)
            {
                Destroy(_host);
                _host = null;
            }
        }
    }
}
