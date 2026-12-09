using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.InputSystem;

namespace AgivaBallPickerMod
{
    public class ModOverlay : MonoBehaviour
    {
        public static ModOverlay? Instance { get; private set; }

        // Shared palette & texture accessors for ModSettingsUI
        internal static Color CreamTextColor => PillText;
        internal static Color BorderGreenColor => PillBorder;
        internal static Color CreamFillColor => PillFill;

        internal Texture2D? PillNormalTexture => _pillNormalTex;
        internal Texture2D? BadgeTexture => _badgeTex;
        internal Texture2D? WhiteTexture => _whiteTex;
        internal Font? UiFont => _uiFont;
        internal void EnsureResourcesReady() => EnsureResources();

        // Exact Ball Picker native toast palette (sampled from in-game toast pill)
        private static readonly Color PillFill = new Color(1.00f, 0.941f, 0.741f, 1f);        // #FFF0BD warm cream
        private static readonly Color PillFillWin = new Color(1.00f, 0.910f, 0.560f, 1f);     // #FFE88F bright gold reveal
        private static readonly Color PillBorder = new Color(0.098f, 0.255f, 0.165f, 1f);     // #19412A deep forest green
        private static readonly Color PillText = new Color(0.482f, 0.361f, 0.043f, 1f);       // #7B5C0B golden brown
        private static readonly Color PillSubText = new Color(0.28f, 0.36f, 0.22f, 0.90f);    // muted dark olive-green
        private static readonly Color PillShadow = new Color(0.05f, 0.14f, 0.08f, 0.32f);

        private struct ToastItem
        {
            public string Text;
            public float CreatedAt;
            public float ExpireAt;
        }

        // Gacha rolling state driven by BallPickerEffects coroutine
        public sealed class GachaVisualState
        {
            public bool Active;
            public string User = "";
            public string[] Labels = Array.Empty<string>();
            public float ScrollPosition;   // Continuous reel index (e.g. 0.0 -> 38.0)
            public bool Landed;
            public float LandedAt;
            public float Alpha = 1f;
        }

        public static readonly GachaVisualState GachaState = new GachaVisualState();

        private readonly List<ToastItem> _toasts = new List<ToastItem>();

        private Texture2D? _whiteTex;
        private Texture2D? _pillNormalTex;
        private Texture2D? _pillWinTex;
        private Texture2D? _badgeTex;
        private Font? _uiFont;

        private GUIStyle? _pillTextStyle;
        private GUIStyle? _gachaHeaderStyle;
        private GUIStyle? _gachaReelStyle;
        private GUIStyle? _gachaReelDimStyle;
        private GUIStyle? _gachaArrowStyle;

        // Visual effect timers
        private float _blackoutUntil;
        private float _flashUntil;
        private Color _flashColor = Color.white;

        private void Awake()
        {
            Instance = this;
        }

        private void OnDestroy()
        {
            DestroyTex(ref _whiteTex);
            DestroyTex(ref _pillNormalTex);
            DestroyTex(ref _pillWinTex);
            DestroyTex(ref _badgeTex);
            if (_uiFont != null)
            {
                Destroy(_uiFont);
                _uiFont = null;
            }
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
                AuthManager.EnforceUnauthorizedLock();
            }

            var kb = Keyboard.current;
            if (kb != null)
            {
                if (kb.f8Key.wasPressedThisFrame)
                {
                    Plugin.ShowOverlay.Value = !Plugin.ShowOverlay.Value;
                    if (Plugin.ShowOverlay.Value)
                        ShowToast("Agiva", "Notifikasi UI Aktif (F8)", 2.2f);
                }
                else if (kb.f10Key.wasPressedThisFrame)
                {
                    WinTracker.ResetCounter();
                }
                else if (kb.pageUpKey.wasPressedThisFrame)
                {
                    WinTracker.ModifyTarget(1);
                }
                else if (kb.pageDownKey.wasPressedThisFrame)
                {
                    WinTracker.ModifyTarget(-1);
                }
            }

            float now = Time.unscaledTime;
            for (int i = _toasts.Count - 1; i >= 0; i--)
            {
                if (now >= _toasts[i].ExpireAt)
                    _toasts.RemoveAt(i);
            }
        }

        public static void ShowToast(string user, string message, float duration = 3.5f)
        {
            if (Instance == null) return;
            string formatted = string.IsNullOrWhiteSpace(user)
                ? message
                : $"{user} \u2192 {message}";

            Instance._toasts.Insert(0, new ToastItem
            {
                Text = formatted,
                CreatedAt = Time.unscaledTime,
                ExpireAt = Time.unscaledTime + Mathf.Max(1.2f, duration)
            });

            if (Instance._toasts.Count > 4)
                Instance._toasts.RemoveAt(Instance._toasts.Count - 1);
        }

        public static void TriggerBlackout(float seconds)
        {
            if (Instance == null) return;
            Instance._blackoutUntil = Mathf.Max(Instance._blackoutUntil, Time.unscaledTime + Mathf.Max(0.5f, seconds));
        }

        public static void TriggerFlash(Color color, float seconds = 0.45f)
        {
            if (Instance == null) return;
            Instance._flashColor = color;
            Instance._flashUntil = Time.unscaledTime + seconds;
        }

        private void EnsureResources()
        {
            if (_whiteTex == null)
            {
                _whiteTex = new Texture2D(1, 1, TextureFormat.RGBA32, false);
                _whiteTex.SetPixel(0, 0, Color.white);
                _whiteTex.Apply();
            }

            // High-res SDF rounded stadium pill (9-slice friendly: border=44px on each side)
            if (_pillNormalTex == null)
                _pillNormalTex = CreateRoundedPillTexture(160, 88, 36f, 5.5f, PillFill, PillBorder, PillShadow);

            if (_pillWinTex == null)
                _pillWinTex = CreateRoundedPillTexture(160, 88, 36f, 6.0f, PillFillWin, PillBorder, PillShadow);

            if (_badgeTex == null)
                _badgeTex = CreateRoundedPillTexture(120, 44, 18f, 3.0f, PillBorder, PillFill, new Color(0, 0, 0, 0.25f));

            if (_uiFont == null)
            {
                _uiFont = LoadBestOsFont(24);
            }

            Font? activeFont = _uiFont != null ? _uiFont : GUI.skin.label.font;

            if (_pillTextStyle == null)
            {
                _pillTextStyle = new GUIStyle(GUI.skin.label)
                {
                    font = activeFont,
                    fontSize = 23,
                    fontStyle = FontStyle.Bold,
                    alignment = TextAnchor.MiddleCenter,
                    wordWrap = false
                };
                _pillTextStyle.normal.textColor = PillText;
            }

            if (_gachaHeaderStyle == null)
            {
                _gachaHeaderStyle = new GUIStyle(GUI.skin.label)
                {
                    font = activeFont,
                    fontSize = 14,
                    fontStyle = FontStyle.Bold,
                    alignment = TextAnchor.MiddleCenter,
                    wordWrap = false
                };
                _gachaHeaderStyle.normal.textColor = PillFill;
            }

            if (_gachaReelStyle == null)
            {
                _gachaReelStyle = new GUIStyle(GUI.skin.label)
                {
                    font = activeFont,
                    fontSize = 25,
                    fontStyle = FontStyle.Bold,
                    alignment = TextAnchor.MiddleCenter,
                    wordWrap = false
                };
                _gachaReelStyle.normal.textColor = PillText;
            }

            if (_gachaReelDimStyle == null)
            {
                _gachaReelDimStyle = new GUIStyle(GUI.skin.label)
                {
                    font = activeFont,
                    fontSize = 18,
                    fontStyle = FontStyle.Bold,
                    alignment = TextAnchor.MiddleCenter,
                    wordWrap = false
                };
                _gachaReelDimStyle.normal.textColor = PillSubText;
            }

            if (_gachaArrowStyle == null)
            {
                _gachaArrowStyle = new GUIStyle(GUI.skin.label)
                {
                    font = activeFont,
                    fontSize = 22,
                    fontStyle = FontStyle.Bold,
                    alignment = TextAnchor.MiddleCenter
                };
                _gachaArrowStyle.normal.textColor = PillBorder;
            }
        }

        private static Font? LoadBestOsFont(int size)
        {
            try
            {
                string[] installed = Font.GetOSInstalledFontNames();
                string[] preferred = { "Segoe UI", "Trebuchet MS", "Verdana", "Calibri", "Tahoma", "Arial" };

                foreach (string target in preferred)
                {
                    string? exactMatch = null;
                    for (int i = 0; i < installed.Length; i++)
                    {
                        if (string.Equals(installed[i], target, StringComparison.OrdinalIgnoreCase))
                        {
                            exactMatch = installed[i];
                            break;
                        }
                    }

                    if (exactMatch == null) continue;

                    var candidate = Font.CreateDynamicFontFromOSFont(exactMatch, size);
                    if (candidate != null)
                    {
                        candidate.RequestCharactersInTexture("Agiva0123456789", size, FontStyle.Bold);
                        if (candidate.GetCharacterInfo('A', out _, size, FontStyle.Bold))
                        {
                            Plugin.Log.LogInfo($"[UI] Loaded OS font: {exactMatch}");
                            return candidate;
                        }
                        Destroy(candidate);
                    }
                }
            }
            catch (Exception ex)
            {
                Plugin.Log.LogWarning($"[UI] OS font fallback: {ex.Message}");
            }
            return null;
        }

        /// <summary>
        /// Generates a crisp anti-aliased rounded pill texture with dark-green border and soft drop shadow.
        /// Designed for 9-slice rendering so any pill width stays razor-sharp.
        /// </summary>
        private static Texture2D CreateRoundedPillTexture(
            int width, int height, float radius, float borderWidth,
            Color fillColor, Color borderColor, Color shadowColor)
        {
            var tex = new Texture2D(width, height, TextureFormat.RGBA32, false)
            {
                wrapMode = TextureWrapMode.Clamp,
                filterMode = FilterMode.Bilinear
            };

            const float padX = 6f;
            const float padTop = 4f;
            const float padBottom = 8f; // room for soft drop shadow below

            float halfW = (width - padX * 2f) * 0.5f;
            float halfH = (height - padTop - padBottom) * 0.5f;
            float cx = width * 0.5f;
            float cy = padBottom + halfH; // Texture2D y=0 is bottom
            float r = Mathf.Min(radius, Mathf.Min(halfW, halfH));

            var pixels = new Color[width * height];
            for (int y = 0; y < height; y++)
            {
                for (int x = 0; x < width; x++)
                {
                    float px = x + 0.5f;
                    float py = y + 0.5f;

                    float dMain = RoundedRectSdf(px - cx, py - cy, halfW, halfH, r);
                    float dShadow = RoundedRectSdf(px - cx, py - (cy - 3.5f), halfW, halfH, r);

                    // Soft drop shadow outside the pill
                    float shadowAlpha = Mathf.Clamp01(1f - (dShadow + 1f) / 6f) * shadowColor.a;
                    Color col = new Color(shadowColor.r, shadowColor.g, shadowColor.b, shadowAlpha);

                    // Main pill body (border + inner cream fill)
                    float outerMask = Mathf.Clamp01(0.75f - dMain);
                    if (outerMask > 0f)
                    {
                        float innerMask = Mathf.Clamp01(0.75f - (dMain + borderWidth));
                        Color pillCol = Color.Lerp(borderColor, fillColor, innerMask);
                        pillCol.a = outerMask;

                        // Alpha composite pill over shadow
                        float outA = pillCol.a + col.a * (1f - pillCol.a);
                        if (outA > 0.0001f)
                        {
                            col.r = (pillCol.r * pillCol.a + col.r * col.a * (1f - pillCol.a)) / outA;
                            col.g = (pillCol.g * pillCol.a + col.g * col.a * (1f - pillCol.a)) / outA;
                            col.b = (pillCol.b * pillCol.a + col.b * col.a * (1f - pillCol.a)) / outA;
                            col.a = outA;
                        }
                    }

                    pixels[y * width + x] = col;
                }
            }

            tex.SetPixels(pixels);
            tex.Apply(false, false);
            return tex;
        }

        private static float RoundedRectSdf(float x, float y, float halfW, float halfH, float r)
        {
            float qx = Mathf.Abs(x) - (halfW - r);
            float qy = Mathf.Abs(y) - (halfH - r);
            float outDist = Mathf.Sqrt(Mathf.Max(qx, 0f) * Mathf.Max(qx, 0f) + Mathf.Max(qy, 0f) * Mathf.Max(qy, 0f));
            float inDist = Mathf.Min(Mathf.Max(qx, qy), 0f);
            return outDist + inDist - r;
        }

        /// <summary>
        /// Draws a pixel-snapped horizontal 3-slice stadium pill with zero seam gaps at any resolution or scale.
        /// </summary>
        internal static void DrawPill(Rect rect, Texture2D tex, int capPixels, float alpha)
        {
            var prev = GUI.color;
            GUI.color = new Color(1f, 1f, 1f, alpha);

            float x0 = Mathf.Round(rect.x);
            float x3 = Mathf.Round(rect.xMax);
            float y0 = Mathf.Round(rect.y);
            float h = Mathf.Max(2f, Mathf.Round(rect.height));
            float totalW = Mathf.Max(2f, x3 - x0);

            float uCap = Mathf.Clamp((float)capPixels / tex.width, 0.05f, 0.45f);
            float uInset = 1.5f / tex.width; // sample pure flat interior for middle stretch
            float capW = Mathf.Round(Mathf.Min(h * ((float)capPixels / tex.height), totalW * 0.48f));

            float x1 = x0 + capW;
            float x2 = x3 - capW;
            float midW = x2 - x1;

            // Left rounded cap
            GUI.DrawTextureWithTexCoords(
                new Rect(x0, y0, capW, h),
                tex,
                new Rect(0f, 0f, uCap, 1f));

            // Flat middle stretch (exact pixel-snapped edges: x1 -> x2)
            if (midW > 0f)
            {
                GUI.DrawTextureWithTexCoords(
                    new Rect(x1, y0, midW, h),
                    tex,
                    new Rect(uCap + uInset, 0f, Mathf.Max(0.01f, 1f - (uCap + uInset) * 2f), 1f));
            }

            // Right rounded cap
            GUI.DrawTextureWithTexCoords(
                new Rect(x2, y0, x3 - x2, h),
                tex,
                new Rect(1f - uCap, 0f, uCap, 1f));

            GUI.color = prev;
        }

        private void OnGUI()
        {
            EnsureResources();
            if (_whiteTex == null || _pillNormalTex == null || _pillWinTex == null || _badgeTex == null) return;

            float now = Time.unscaledTime;

            // Screen Blackout effect (always renders even if overlay is toggled off)
            if (now < _blackoutUntil)
            {
                float remain = _blackoutUntil - now;
                float alpha = remain < 0.7f ? Mathf.Clamp01(remain / 0.7f) * 0.96f : 0.96f;
                GUI.color = new Color(0.02f, 0.02f, 0.04f, alpha);
                GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), _whiteTex);
                GUI.color = Color.white;
            }

            // Brief screen flash
            if (now < _flashUntil)
            {
                float alpha = Mathf.Clamp01((_flashUntil - now) / 0.45f) * 0.32f;
                GUI.color = new Color(_flashColor.r, _flashColor.g, _flashColor.b, alpha);
                GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), _whiteTex);
                GUI.color = Color.white;
            }

            // Hard lock screen when an unregistered TikTok account is connected (cannot be hidden with F8)
            if (AuthManager.IsLockedByUnauthorizedAccount)
            {
                DrawUnauthorizedLockScreen();
                return;
            }

            if (!Plugin.ShowOverlay.Value) return;

            // Adaptive scale for 1080p / 1440p / 720p screens
            // Start at y=118 (scaled) so Agiva notifications & Gacha sit with a clean gap below the swinging YARD banner
            float uiScale = Mathf.Clamp(Screen.height / 1080f, 0.75f, 1.35f);
            float cursorY = 118f * uiScale;

            // 0. Persistent WIN 0/0 Pill Counter (top-right inside safe-zone, right below V TIPS)
            if (Plugin.ShowWinCounter.Value)
            {
                DrawWinCounterPill(uiScale, now);
            }

            // 1. Gacha Rolling Spin UI (Top-Center priority!)
            if (GachaState.Active && GachaState.Labels.Length > 0)
            {
                cursorY = DrawGachaSpinner(cursorY, uiScale, now);
                cursorY += 12f * uiScale;
            }

            // 2. Notification Pills (Top-Center, Ball Picker cream + dark-green style)
            DrawNotificationPills(cursorY, uiScale, now);
        }

        private void DrawWinCounterPill(float uiScale, float now)
        {
            if (_pillTextStyle == null || _pillNormalTex == null || _pillWinTex == null) return;

            int savedFontSize = _pillTextStyle.fontSize;
            _pillTextStyle.fontSize = Mathf.RoundToInt(20f * uiScale);

            var content = new GUIContent(WinTracker.DisplayText);
            Vector2 textSize = _pillTextStyle.CalcSize(content);
            float pillW = Mathf.Max(148f * uiScale, textSize.x + 48f * uiScale);
            float pillH = 54f * uiScale;

            // Right-align cleanly inside the centered 9:16 safe-zone box, right below ESC SETTINGS & V TIPS
            float margin = Mathf.Clamp(Plugin.HudEdgeMargin.Value, 4f, 80f) * uiScale;
            float rightEdge = Plugin.CompactHud9x16.Value
                ? Screen.width * 0.5f + (Mathf.Clamp(Plugin.SafeZoneWidth.Value, 640f, 1920f) / 1920f) * Screen.width * 0.5f
                : Screen.width;

            float x = rightEdge - margin - pillW;
            float y = 166f * uiScale;

            var tex = now < WinTracker.LastWinFlashUntil ? _pillWinTex : _pillNormalTex;
            var rect = new Rect(x, y, pillW, pillH);
            DrawPill(rect, tex, 44, 1f);

            GUI.Label(new Rect(rect.x + 12f * uiScale, rect.y - 2f * uiScale, rect.width - 24f * uiScale, rect.height), content, _pillTextStyle);
            _pillTextStyle.fontSize = savedFontSize;
        }

        private void DrawUnauthorizedLockScreen()
        {
            if (_whiteTex == null || _pillNormalTex == null || _pillTextStyle == null) return;

            float uiScale = Mathf.Clamp(Screen.height / 1080f, 0.75f, 1.35f);

            // Full-screen dark block overlay so the game cannot be played
            GUI.color = new Color(0.03f, 0.04f, 0.06f, 0.94f);
            GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), _whiteTex);
            GUI.color = Color.white;

            float boxW = Mathf.Min(680f * uiScale, Screen.width * 0.90f);
            float boxH = 160f * uiScale;
            var boxRect = new Rect((Screen.width - boxW) * 0.5f, (Screen.height - boxH) * 0.5f, boxW, boxH);
            DrawPill(boxRect, _pillNormalTex, 44, 1f);

            int savedSize = _pillTextStyle.fontSize;
            Color savedCol = _pillTextStyle.normal.textColor;

            _pillTextStyle.fontSize = Mathf.RoundToInt(24f * uiScale);
            _pillTextStyle.normal.textColor = new Color(0.75f, 0.12f, 0.12f, 1f);
            GUI.Label(
                new Rect(boxRect.x + 24f * uiScale, boxRect.y + 22f * uiScale, boxRect.width - 48f * uiScale, 44f * uiScale),
                $"AKUN TIKTOK @{AuthManager.LastCheckedUsername} TIDAK TERDAFTAR!",
                _pillTextStyle);

            _pillTextStyle.fontSize = Mathf.RoundToInt(18f * uiScale);
            _pillTextStyle.normal.textColor = PillText;
            GUI.Label(
                new Rect(boxRect.x + 24f * uiScale, boxRect.y + 74f * uiScale, boxRect.width - 48f * uiScale, 54f * uiScale),
                "Game & Mod dikunci karena akun tidak ada di whitelist server.",
                _pillTextStyle);

            _pillTextStyle.fontSize = savedSize;
            _pillTextStyle.normal.textColor = savedCol;
        }

        private void DrawNotificationPills(float startY, float uiScale, float now)
        {
            if (_pillTextStyle == null || _pillNormalTex == null) return;

            _pillTextStyle.fontSize = Mathf.RoundToInt(23f * uiScale);
            float pillHeight = 68f * uiScale;
            float padX = 46f * uiScale;
            float gap = 8f * uiScale;
            float y = startY;

            for (int i = 0; i < _toasts.Count; i++)
            {
                var item = _toasts[i];
                float age = now - item.CreatedAt;
                float remain = item.ExpireAt - now;

                float fadeIn = Mathf.Clamp01(age / 0.18f);
                float fadeOut = remain < 0.45f ? Mathf.Clamp01(remain / 0.45f) : 1f;
                float alpha = fadeIn * fadeOut;

                // Subtle pop-in slide from slightly above
                float easePop = 1f - Mathf.Pow(1f - fadeIn, 3f);
                float slideY = (1f - easePop) * (-16f * uiScale);

                var content = new GUIContent(item.Text);
                Vector2 textSize = _pillTextStyle.CalcSize(content);
                float maxAllowedW = Plugin.CompactHud9x16.Value
                    ? Mathf.Min(Screen.width * 0.86f, (Plugin.SafeZoneWidth.Value / 1920f) * Screen.width - 36f * uiScale)
                    : Screen.width * 0.86f;
                float pillWidth = Mathf.Clamp(textSize.x + padX * 2f, 240f * uiScale, Mathf.Max(260f * uiScale, maxAllowedW));
                float x = (Screen.width - pillWidth) * 0.5f;

                var rect = new Rect(x, y + slideY, pillWidth, pillHeight);
                DrawPill(rect, _pillNormalTex, 44, alpha);

                var prev = GUI.color;
                GUI.color = new Color(1f, 1f, 1f, alpha);
                // Slight upward offset (-2px) because shadow sits at bottom of pill texture
                GUI.Label(new Rect(rect.x + 20f * uiScale, rect.y - 2f * uiScale, rect.width - 40f * uiScale, rect.height), content, _pillTextStyle);
                GUI.color = prev;

                y += pillHeight + gap;
            }
        }

        private float DrawGachaSpinner(float topY, float uiScale, float now)
        {
            if (_pillNormalTex == null || _pillWinTex == null || _badgeTex == null ||
                _gachaHeaderStyle == null || _gachaReelStyle == null || _gachaReelDimStyle == null || _gachaArrowStyle == null)
                return topY;

            float alpha = GachaState.Alpha;

            // Elastic punch bounce on landing
            float scaleBoost = 1f;
            if (GachaState.Landed)
            {
                float tLand = Mathf.Clamp01((now - GachaState.LandedAt) / 0.35f);
                scaleBoost = 1f + Mathf.Sin(tLand * Mathf.PI) * 0.08f;
            }

            _gachaHeaderStyle.fontSize = Mathf.RoundToInt(14f * uiScale);
            _gachaReelStyle.fontSize = Mathf.RoundToInt(26f * uiScale * scaleBoost);
            _gachaReelDimStyle.fontSize = Mathf.RoundToInt(17f * uiScale);
            _gachaArrowStyle.fontSize = Mathf.RoundToInt(22f * uiScale);

            // Header badge ("GACHA SPIN - username")
            string headerText = GachaState.Landed
                ? $"HASIL GACHA  |  {GachaState.User}"
                : $"GACHA SPIN  |  {GachaState.User}";
            var headerContent = new GUIContent(headerText);
            float headerW = Mathf.Max(240f * uiScale, _gachaHeaderStyle.CalcSize(headerContent).x + 42f * uiScale);
            float headerH = 34f * uiScale;
            var headerRect = new Rect((Screen.width - headerW) * 0.5f, topY, headerW, headerH);
            DrawPill(headerRect, _badgeTex, 24, alpha);

            var prev = GUI.color;
            GUI.color = new Color(1f, 1f, 1f, alpha);
            GUI.Label(new Rect(headerRect.x, headerRect.y - 1f * uiScale, headerRect.width, headerRect.height), headerContent, _gachaHeaderStyle);
            GUI.color = prev;

            // Main rolling pill reel underneath header
            float maxGachaW = Plugin.CompactHud9x16.Value
                ? Mathf.Min(Screen.width * 0.88f, (Plugin.SafeZoneWidth.Value / 1920f) * Screen.width - 36f * uiScale)
                : Screen.width * 0.88f;
            float pillW = Mathf.Clamp(480f * uiScale * scaleBoost, 300f * uiScale, Mathf.Max(320f * uiScale, maxGachaW));
            float pillH = 92f * uiScale * scaleBoost;
            float pillX = (Screen.width - pillW) * 0.5f;
            float pillY = headerRect.yMax - 6f * uiScale;
            var pillRect = new Rect(pillX, pillY, pillW, pillH);

            var activeTex = GachaState.Landed ? _pillWinTex : _pillNormalTex;
            DrawPill(pillRect, activeTex, 44, alpha);

            // Clipped rolling slot window inside the cream pill
            float insetX = 40f * uiScale;
            float insetY = 12f * uiScale;
            var clipRect = new Rect(pillRect.x + insetX, pillRect.y + insetY, pillRect.width - insetX * 2f, pillRect.height - insetY * 2f - 4f * uiScale);

            int count = GachaState.Labels.Length;
            float scroll = GachaState.ScrollPosition;
            int baseIdx = Mathf.FloorToInt(scroll);
            float frac = scroll - baseIdx; // 0..1 fractional offset between items
            float rowStep = 34f * uiScale;
            float centerY = clipRect.height * 0.5f;

            GUI.BeginGroup(clipRect);
            for (int offset = -1; offset <= 2; offset++)
            {
                int idx = ((baseIdx + offset) % count + count) % count;
                float delta = offset - frac; // 0 = dead center
                float itemY = centerY + delta * rowStep;
                float dist = Mathf.Abs(delta);
                if (dist > 1.35f) continue;

                float itemAlpha = Mathf.Clamp01(1f - dist * 0.78f) * alpha;
                var style = dist < 0.35f ? _gachaReelStyle : _gachaReelDimStyle;

                GUI.color = new Color(1f, 1f, 1f, itemAlpha);
                GUI.Label(new Rect(0f, itemY - 20f * uiScale, clipRect.width, 40f * uiScale), GachaState.Labels[idx], style);
            }
            GUI.EndGroup();

            // Left & right pointer arrows inside the pill
            GUI.color = new Color(1f, 1f, 1f, alpha);
            GUI.Label(new Rect(pillRect.x + 14f * uiScale, pillRect.y - 2f * uiScale, 26f * uiScale, pillRect.height), ">", _gachaArrowStyle);
            GUI.Label(new Rect(pillRect.xMax - 40f * uiScale, pillRect.y - 2f * uiScale, 26f * uiScale, pillRect.height), "<", _gachaArrowStyle);
            GUI.color = prev;

            return pillRect.yMax;
        }
    }
}
