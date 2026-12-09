using GolfYard.Gameplay;
using GolfYard.Sim;
using UnityEngine;
using UnityEngine.InputSystem;

namespace AgivaBallPickerMod
{
    /// <summary>
    /// In-game settings menu (toggle with F7, close with F7 or Escape) for tuning
    /// Ball Rain quantities live during stream without editing config files manually.
    /// </summary>
    public class ModSettingsUI : MonoBehaviour
    {
        public static bool IsOpen { get; private set; }

        private GUIStyle? _headerStyle;
        private GUIStyle? _sectionStyle;
        private GUIStyle? _labelStyle;
        private GUIStyle? _hintStyle;
        private GUIStyle? _btnStyle;
        private GUIStyle? _primaryBtnStyle;
        private Texture2D? _btnNormalTex;
        private Texture2D? _btnHoverTex;
        private Texture2D? _primaryBtnTex;
        private Texture2D? _cardBgTex;

        private void OnDestroy()
        {
            DestroyTex(ref _btnNormalTex);
            DestroyTex(ref _btnHoverTex);
            DestroyTex(ref _primaryBtnTex);
            DestroyTex(ref _cardBgTex);
            IsOpen = false;
        }

        private static void DestroyTex(ref Texture2D? tex)
        {
            if (tex != null)
            {
                Destroy(tex);
                tex = null;
            }
        }

        private void Update()
        {
            if (AuthManager.IsLockedByUnauthorizedAccount)
            {
                if (IsOpen) CloseMenu();
                return;
            }

            var kb = Keyboard.current;
            if (kb != null)
            {
                if (kb.f7Key.wasPressedThisFrame)
                {
                    if (IsOpen) CloseMenu();
                    else OpenMenu();
                }
                else if (IsOpen && kb.escapeKey.wasPressedThisFrame)
                {
                    CloseMenu();
                }
            }

            if (IsOpen)
            {
                Cursor.lockState = CursorLockMode.None;
                Cursor.visible = true;
                var player = FindAnyObjectByType<PlayerController>();
                if (player != null)
                {
                    player.InputBlocked = true;
                }
            }
        }

        private static void OpenMenu()
        {
            IsOpen = true;
            Cursor.lockState = CursorLockMode.None;
            Cursor.visible = true;
            var player = FindAnyObjectByType<PlayerController>();
            if (player != null)
            {
                player.InputBlocked = true;
            }
        }

        private static void CloseMenu()
        {
            IsOpen = false;
            var session = FindAnyObjectByType<GameSession>();
            if (session != null)
            {
                session.RefreshCursorState();
            }
            else
            {
                Cursor.lockState = CursorLockMode.Locked;
                Cursor.visible = false;
            }
        }

        private void EnsureStyles(Font? font)
        {
            if (_cardBgTex == null) _cardBgTex = MakeSolidTex(new Color(0.96f, 0.91f, 0.72f, 0.95f));
            if (_btnNormalTex == null) _btnNormalTex = MakeSolidTex(new Color(0.14f, 0.34f, 0.22f, 1f));
            if (_btnHoverTex == null) _btnHoverTex = MakeSolidTex(new Color(0.20f, 0.45f, 0.30f, 1f));
            if (_primaryBtnTex == null) _primaryBtnTex = MakeSolidTex(new Color(0.84f, 0.56f, 0.08f, 1f));

            Font? activeFont = font != null ? font : GUI.skin.label.font;

            if (_headerStyle == null)
            {
                _headerStyle = new GUIStyle(GUI.skin.label)
                {
                    font = activeFont,
                    fontStyle = FontStyle.Bold,
                    alignment = TextAnchor.MiddleCenter
                };
                _headerStyle.normal.textColor = ModOverlay.CreamFillColor;
            }

            if (_sectionStyle == null)
            {
                _sectionStyle = new GUIStyle(GUI.skin.label)
                {
                    font = activeFont,
                    fontStyle = FontStyle.Bold,
                    alignment = TextAnchor.MiddleLeft
                };
                _sectionStyle.normal.textColor = ModOverlay.BorderGreenColor;
            }

            if (_labelStyle == null)
            {
                _labelStyle = new GUIStyle(GUI.skin.label)
                {
                    font = activeFont,
                    fontStyle = FontStyle.Bold,
                    alignment = TextAnchor.MiddleLeft
                };
                _labelStyle.normal.textColor = ModOverlay.CreamTextColor;
            }

            if (_hintStyle == null)
            {
                _hintStyle = new GUIStyle(GUI.skin.label)
                {
                    font = activeFont,
                    fontStyle = FontStyle.Normal,
                    alignment = TextAnchor.MiddleLeft
                };
                _hintStyle.normal.textColor = new Color(0.22f, 0.32f, 0.20f, 0.95f);
            }

            if (_btnStyle == null)
            {
                _btnStyle = new GUIStyle(GUI.skin.button)
                {
                    font = activeFont,
                    fontStyle = FontStyle.Bold,
                    alignment = TextAnchor.MiddleCenter
                };
                _btnStyle.normal.background = _btnNormalTex;
                _btnStyle.hover.background = _btnHoverTex;
                _btnStyle.active.background = _btnHoverTex;
                _btnStyle.normal.textColor = ModOverlay.CreamFillColor;
                _btnStyle.hover.textColor = Color.white;
                _btnStyle.active.textColor = Color.white;
            }

            if (_primaryBtnStyle == null)
            {
                _primaryBtnStyle = new GUIStyle(_btnStyle)
                {
                    font = activeFont,
                    fontStyle = FontStyle.Bold,
                    alignment = TextAnchor.MiddleCenter
                };
                _primaryBtnStyle.normal.background = _primaryBtnTex;
                _primaryBtnStyle.normal.textColor = Color.white;
            }
        }

        private static Texture2D MakeSolidTex(Color color)
        {
            var tex = new Texture2D(1, 1, TextureFormat.RGBA32, false);
            tex.SetPixel(0, 0, color);
            tex.Apply();
            return tex;
        }

        private void OnGUI()
        {
            if (!IsOpen || AuthManager.IsLockedByUnauthorizedAccount) return;

            var overlay = ModOverlay.Instance;
            if (overlay == null) return;
            overlay.EnsureResourcesReady();

            if (overlay.WhiteTexture == null || overlay.PillNormalTexture == null || overlay.BadgeTexture == null)
                return;

            EnsureStyles(overlay.UiFont);
            if (_headerStyle == null || _sectionStyle == null || _labelStyle == null || _hintStyle == null || _btnStyle == null || _primaryBtnStyle == null)
                return;

            float uiScale = Mathf.Clamp(Screen.height / 1080f, 0.75f, 1.35f);

            // Dim backdrop
            GUI.color = new Color(0.02f, 0.05f, 0.03f, 0.62f);
            GUI.DrawTexture(new Rect(0f, 0f, Screen.width, Screen.height), overlay.WhiteTexture);
            GUI.color = Color.white;

            float panelW = Mathf.Min(540f * uiScale, Screen.width * 0.90f);
            float panelH = Mathf.Min(560f * uiScale, Screen.height * 0.88f);
            float panelX = (Screen.width - panelW) * 0.5f;
            float panelY = (Screen.height - panelH) * 0.5f;
            var panelRect = new Rect(panelX, panelY, panelW, panelH);

            // Rounded outer border + warm cream body
            GUI.color = ModOverlay.BorderGreenColor;
            GUI.DrawTexture(new Rect(panelRect.x - 4f * uiScale, panelRect.y - 4f * uiScale, panelRect.width + 8f * uiScale, panelRect.height + 8f * uiScale), overlay.WhiteTexture);
            GUI.color = Color.white;
            if (_cardBgTex != null)
            {
                GUI.DrawTexture(panelRect, _cardBgTex);
            }

            // Header bar
            float pad = 20f * uiScale;
            float headerH = 46f * uiScale;
            var headerRect = new Rect(panelRect.x + pad, panelRect.y + 14f * uiScale, panelRect.width - pad * 2f, headerH);
            ModOverlay.DrawPill(headerRect, overlay.BadgeTexture, 24, 1f);

            _headerStyle.fontSize = Mathf.RoundToInt(18f * uiScale);
            _sectionStyle.fontSize = Mathf.RoundToInt(17f * uiScale);
            _labelStyle.fontSize = Mathf.RoundToInt(15f * uiScale);
            _hintStyle.fontSize = Mathf.RoundToInt(13f * uiScale);
            _btnStyle.fontSize = Mathf.RoundToInt(14f * uiScale);
            _primaryBtnStyle.fontSize = Mathf.RoundToInt(15f * uiScale);

            GUI.Label(headerRect, "PENGATURAN MOD AGIVA (F7)", _headerStyle);

            float y = headerRect.yMax + 14f * uiScale;
            float innerW = panelRect.width - pad * 2f;
            float leftX = panelRect.x + pad;

            // Section 1: Normal Ball Rain
            GUI.Label(new Rect(leftX, y, innerW, 24f * uiScale), "1. Hujan Bola Biasa (ball_rain)", _sectionStyle);
            y += 26f * uiScale;

            Plugin.BallRainBaseCount.Value = DrawIntStepperSlider(
                leftX, y, innerW, uiScale,
                $"Jumlah Dasar: {Plugin.BallRainBaseCount.Value}",
                Plugin.BallRainBaseCount.Value, 1, 2000, 10, 100);
            y += 42f * uiScale;

            Plugin.BallRainPerCoin.Value = DrawIntStepperSlider(
                leftX, y, innerW, uiScale,
                $"Tambahan / Koin: {Plugin.BallRainPerCoin.Value}",
                Plugin.BallRainPerCoin.Value, 0, 200, 1, 5);
            y += 38f * uiScale;

            string normalPreview = FormatRainPreview(Plugin.BallRainBaseCount.Value, Plugin.BallRainPerCoin.Value, Plugin.BallRainMaxCount.Value);
            GUI.Label(new Rect(leftX, y, innerW, 20f * uiScale), normalPreview, _hintStyle);
            y += 28f * uiScale;

            // Section 2: Gold Ball Rain
            GUI.Label(new Rect(leftX, y, innerW, 24f * uiScale), "2. Hujan Bola Emas (gold_ball_rain)", _sectionStyle);
            y += 26f * uiScale;

            Plugin.GoldBallRainBaseCount.Value = DrawIntStepperSlider(
                leftX, y, innerW, uiScale,
                $"Jumlah Dasar: {Plugin.GoldBallRainBaseCount.Value}",
                Plugin.GoldBallRainBaseCount.Value, 1, 1000, 5, 50);
            y += 42f * uiScale;

            Plugin.GoldBallRainPerCoin.Value = DrawIntStepperSlider(
                leftX, y, innerW, uiScale,
                $"Tambahan / Koin: {Plugin.GoldBallRainPerCoin.Value}",
                Plugin.GoldBallRainPerCoin.Value, 0, 100, 1, 5);
            y += 38f * uiScale;

            string goldPreview = FormatRainPreview(Plugin.GoldBallRainBaseCount.Value, Plugin.GoldBallRainPerCoin.Value, Plugin.BallRainMaxCount.Value);
            GUI.Label(new Rect(leftX, y, innerW, 20f * uiScale), goldPreview, _hintStyle);
            y += 28f * uiScale;

            // Section 3: Max Cap
            GUI.Label(new Rect(leftX, y, innerW, 24f * uiScale), "3. Batas Maksimal per Trigger", _sectionStyle);
            y += 26f * uiScale;

            Plugin.BallRainMaxCount.Value = DrawIntStepperSlider(
                leftX, y, innerW, uiScale,
                $"Maksimal Bola: {Plugin.BallRainMaxCount.Value}",
                Plugin.BallRainMaxCount.Value, 100, 5000, 50, 200);
            y += 50f * uiScale;

            // Footer buttons
            float btnGap = 8f * uiScale;
            float btnH = 40f * uiScale;
            float btnW = (innerW - btnGap * 3f) / 4f;

            if (GUI.Button(new Rect(leftX, y, btnW, btnH), "Tes Bola", _btnStyle))
            {
                BallPickerEffects.Instance?.TestBallRainFromSettings(BallType.Normal);
            }
            if (GUI.Button(new Rect(leftX + (btnW + btnGap) * 1f, y, btnW, btnH), "Tes Emas", _btnStyle))
            {
                BallPickerEffects.Instance?.TestBallRainFromSettings(BallType.Gold);
            }
            if (GUI.Button(new Rect(leftX + (btnW + btnGap) * 2f, y, btnW, btnH), "Default", _btnStyle))
            {
                Plugin.BallRainBaseCount.Value = 60;
                Plugin.BallRainPerCoin.Value = 15;
                Plugin.GoldBallRainBaseCount.Value = 25;
                Plugin.GoldBallRainPerCoin.Value = 5;
                Plugin.BallRainMaxCount.Value = 1500;
                ModOverlay.ShowToast("Settings", "Reset Hujan Bola ke Default", 2.2f);
            }
            if (GUI.Button(new Rect(leftX + (btnW + btnGap) * 3f, y, btnW, btnH), "Simpan", _primaryBtnStyle))
            {
                Plugin.Instance.Config.Save();
                CloseMenu();
                ModOverlay.ShowToast("Settings", "Pengaturan Hujan Bola Tersimpan!", 2.5f);
            }

            GUI.Label(
                new Rect(leftX, panelRect.yMax - 26f * uiScale, innerW, 20f * uiScale),
                "Hotkey: F7 Buka/Tutup Pengaturan  |  F8 Notifikasi  |  F9/[/] Frame 9:16",
                _hintStyle);
        }

        private int DrawIntStepperSlider(float x, float y, float width, float uiScale, string label, int value, int min, int max, int smallStep, int bigStep)
        {
            float labelW = 162f * uiScale;
            float btnW = 38f * uiScale;
            float gap = 4f * uiScale;
            float h = 30f * uiScale;

            GUI.Label(new Rect(x, y, labelW, h), label, _labelStyle!);

            float ctrlX = x + labelW + 6f * uiScale;
            float controlsW = width - labelW - 6f * uiScale;
            float sliderW = Mathf.Max(60f * uiScale, controlsW - (btnW * 4f + gap * 4f));

            int next = value;

            if (GUI.Button(new Rect(ctrlX, y, btnW, h), $"-{bigStep}", _btnStyle!))
                next = value - bigStep;
            ctrlX += btnW + gap;

            if (GUI.Button(new Rect(ctrlX, y, btnW, h), $"-{smallStep}", _btnStyle!))
                next = value - smallStep;
            ctrlX += btnW + gap;

            float sliderVal = GUI.HorizontalSlider(new Rect(ctrlX, y + 7f * uiScale, sliderW, 20f * uiScale), value, min, max);
            if (!Mathf.Approximately(sliderVal, value))
                next = Mathf.RoundToInt(sliderVal);
            ctrlX += sliderW + gap;

            if (GUI.Button(new Rect(ctrlX, y, btnW, h), $"+{smallStep}", _btnStyle!))
                next = value + smallStep;
            ctrlX += btnW + gap;

            if (GUI.Button(new Rect(ctrlX, y, btnW, h), $"+{bigStep}", _btnStyle!))
                next = value + bigStep;

            return Mathf.Clamp(next, min, max);
        }

        private static string FormatRainPreview(int baseCount, int perCoin, int maxCap)
        {
            if (perCoin <= 0)
            {
                int fixedAmt = Mathf.Clamp(baseCount, 1, maxCap);
                return $"   Preview: Tetap {fixedAmt} bola (tidak terpengaruh jumlah koin)";
            }

            int c1 = Mathf.Clamp(baseCount + perCoin * 1, 1, maxCap);
            int c10 = Mathf.Clamp(baseCount + perCoin * 10, 1, maxCap);
            return $"   Preview: 1 Koin = {c1} bola  |  10 Koin = {c10} bola (Max {maxCap})";
        }
    }
}
