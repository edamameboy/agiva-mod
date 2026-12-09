using GolfYard.UI;
using Noesis;
using UnityEngine;
using UnityEngine.InputSystem;

namespace AgivaBallPickerMod
{
    /// <summary>
    /// Compact centered HUD patcher for 9:16 TikTok Live streaming:
    /// - Constrains the entire HUD container into a centered SafeZoneWidth box (default 980px on 1920x1080)
    ///   so OBS only needs ONE clean center crop (no 3-strip cropping!).
    /// - Top-Left: Vertical compact stack (Money -> Balls -> Stars)
    /// - Bottom-Left: Yard Clean dial directly above Bag card (+ Cart Hopper when driving)
    /// - Top-Right / Mid-Left / Bottom-Center: Compact scaled & tucked cleanly inside the safe zone
    /// - Live hotkeys: F9 toggles center safe-zone vs full width, [ and ] resize safe-zone width by ±40px.
    /// </summary>
    public class HudLayoutPatcher : MonoBehaviour
    {
        private NoesisView? _patchedView;
        private Panel? _hudContainer;
        private float _nextCheckAt;
        private bool _centerBoxActive = true;

        private void Update()
        {
            HandleLiveHotkeys();

            if (!Plugin.CompactHud9x16.Value) return;
            if (Time.unscaledTime < _nextCheckAt) return;
            _nextCheckAt = Time.unscaledTime + 0.5f;

            var gameUi = FindAnyObjectByType<NoesisGameUI>();
            if (gameUi == null)
            {
                _patchedView = null;
                _hudContainer = null;
                return;
            }

            var view = gameUi.GetComponent<NoesisView>();
            if (view == null || view.Content == null) return;
            if (_patchedView == view) return;

            if (TryApplyCompact9x16Layout(view.Content))
            {
                _patchedView = view;
                Plugin.Log.LogInfo($"[HUD] Compact centered 9:16 HUD applied (SafeZoneWidth={Plugin.SafeZoneWidth.Value:0}px).");
            }
        }

        private void HandleLiveHotkeys()
        {
            var kb = UnityEngine.InputSystem.Keyboard.current;
            if (kb == null || _hudContainer == null) return;

            if (kb.f9Key.wasPressedThisFrame)
            {
                _centerBoxActive = !_centerBoxActive;
                ApplySafeZoneWidth();
                ModOverlay.ShowToast("", _centerBoxActive
                    ? $"HUD Center 9:16 ({Plugin.SafeZoneWidth.Value:0}px)"
                    : "HUD Full Width (16:9)", 2.2f);
            }
            else if (kb.leftBracketKey.wasPressedThisFrame)
            {
                _centerBoxActive = true;
                Plugin.SafeZoneWidth.Value = Mathf.Clamp(Plugin.SafeZoneWidth.Value - 40f, 640f, 1920f);
                ApplySafeZoneWidth();
                ModOverlay.ShowToast("", $"Lebar HUD Tengah: {Plugin.SafeZoneWidth.Value:0}px", 1.8f);
            }
            else if (kb.rightBracketKey.wasPressedThisFrame)
            {
                _centerBoxActive = true;
                Plugin.SafeZoneWidth.Value = Mathf.Clamp(Plugin.SafeZoneWidth.Value + 40f, 640f, 1920f);
                ApplySafeZoneWidth();
                ModOverlay.ShowToast("", $"Lebar HUD Tengah: {Plugin.SafeZoneWidth.Value:0}px", 1.8f);
            }
        }

        private void ApplySafeZoneWidth()
        {
            if (_hudContainer == null) return;
            if (_centerBoxActive)
            {
                _hudContainer.HorizontalAlignment = HorizontalAlignment.Center;
                _hudContainer.Width = Mathf.Clamp(Plugin.SafeZoneWidth.Value, 640f, 1920f);
            }
            else
            {
                _hudContainer.HorizontalAlignment = HorizontalAlignment.Stretch;
                _hudContainer.Width = float.NaN;
            }
        }

        private bool TryApplyCompact9x16Layout(FrameworkElement root)
        {
            var hudCanvas = root.FindName("HudCanvas") as Noesis.Grid;
            if (hudCanvas == null) return false;

            Panel? hudContainer = FindHudContainer(hudCanvas);
            if (hudContainer == null) return false;

            _hudContainer = hudContainer;
            _centerBoxActive = true;
            ApplySafeZoneWidth();

            StackPanel? topLeft = null;
            StackPanel? bottomLeft = null;
            StackPanel? bottomRight = null;
            StackPanel? bottomCenter = null;

            float margin = Mathf.Clamp(Plugin.HudEdgeMargin.Value, 4f, 80f);
            float topScale = Mathf.Clamp(Plugin.TopLeftHudScale.Value, 0.5f, 1.2f);
            float bottomScale = Mathf.Clamp(Plugin.BottomLeftHudScale.Value, 0.5f, 1.2f);

            int rightButtonIdx = 0;

            for (int i = 0; i < hudContainer.Children.Count; i++)
            {
                var child = hudContainer.Children[i];

                if (child is StackPanel sp)
                {
                    if (sp.HorizontalAlignment == HorizontalAlignment.Left && sp.VerticalAlignment == VerticalAlignment.Top && sp.Children.Count == 3)
                        topLeft = sp;
                    else if (sp.HorizontalAlignment == HorizontalAlignment.Left && sp.VerticalAlignment == VerticalAlignment.Bottom)
                        bottomLeft = sp;
                    else if (sp.HorizontalAlignment == HorizontalAlignment.Right && sp.VerticalAlignment == VerticalAlignment.Bottom)
                        bottomRight = sp;
                    else if (sp.HorizontalAlignment == HorizontalAlignment.Center && sp.VerticalAlignment == VerticalAlignment.Bottom)
                        bottomCenter = sp;
                }
                else if (child is Button btn &&
                         btn.HorizontalAlignment == HorizontalAlignment.Right &&
                         btn.VerticalAlignment == VerticalAlignment.Top)
                {
                    // ESC SETTINGS & V TIPS top-right buttons: tighten right margin & scale compactly
                    float topY = rightButtonIdx == 0 ? margin + 10f : margin + 84f;
                    btn.Margin = new Thickness(0f, topY, margin, 0f);
                    btn.RenderTransformOrigin = new Noesis.Point(1f, 0f);
                    btn.RenderTransform = BuildRotateScale(1.5f, 0.80f);
                    rightButtonIdx++;
                }
                else if (child is FrameworkElement fe)
                {
                    // Mid-left TAB UPGRADES button
                    if (fe.Name == "HudUpgradesWrap")
                    {
                        fe.Margin = new Thickness(margin, 0f, 0f, 0f);
                        fe.RenderTransformOrigin = new Noesis.Point(0f, 0.5f);
                        fe.RenderTransform = BuildRotateScale(-1.5f, 0.82f);
                    }
                    // Combo sticker (originally Left/Top Margin 60,176,0,0 -> move below vertical Money/Balls/Stars)
                    else if (fe.HorizontalAlignment == HorizontalAlignment.Left &&
                             fe.VerticalAlignment == VerticalAlignment.Top &&
                             fe.Margin.Top > 120f && fe.Margin.Top < 220f)
                    {
                        fe.Margin = new Thickness(margin, 232f, 0f, 0f);
                    }
                }
            }

            if (topLeft == null) return false;

            // 1. Top-Left: Vertical compact stack (Money -> Balls -> Stars)
            topLeft.Orientation = Noesis.Orientation.Vertical;
            topLeft.Spacing = 10f;
            topLeft.Margin = new Thickness(margin, margin, 0f, 0f);
            topLeft.RenderTransformOrigin = new Noesis.Point(0f, 0f);
            topLeft.RenderTransform = new ScaleTransform(topScale, topScale);

            for (int i = 0; i < topLeft.Children.Count; i++)
            {
                if (topLeft.Children[i] is FrameworkElement child)
                {
                    child.HorizontalAlignment = HorizontalAlignment.Left;
                    child.Margin = new Thickness(0f);
                    if (i == 0) child.Width = float.NaN;
                }
            }

            // 2. Bottom-Left: Move Yard Clean dial (& Cart Hopper) from Bottom-Right directly above Bag card
            if (bottomLeft != null)
            {
                bottomLeft.Spacing = 10f;
                bottomLeft.Margin = new Thickness(margin, 0f, 0f, margin);
                bottomLeft.RenderTransformOrigin = new Noesis.Point(0f, 1f);
                bottomLeft.RenderTransform = new ScaleTransform(bottomScale, bottomScale);

                if (bottomRight != null && bottomRight.Children.Count > 0)
                {
                    int insertIdx = Mathf.Max(0, bottomLeft.Children.Count - 1);
                    while (bottomRight.Children.Count > 0)
                    {
                        var elem = bottomRight.Children[0];
                        bottomRight.Children.RemoveAt(0);

                        if (elem is FrameworkElement fe)
                        {
                            fe.HorizontalAlignment = HorizontalAlignment.Left;
                            fe.Margin = bottomRight.Children.Count == 0
                                ? new Thickness(12f, 0f, 0f, 4f)
                                : new Thickness(0f);
                        }

                        bottomLeft.Children.Insert(insertIdx, elem);
                        insertIdx++;
                    }
                }
            }

            // 3. Bottom-Center: Compact tool hotbar so it sits cleanly next to Bag card inside the centered box
            if (bottomCenter != null)
            {
                bottomCenter.Spacing = 12f;
                bottomCenter.Margin = new Thickness(0f, 0f, 0f, margin);
                bottomCenter.RenderTransformOrigin = new Noesis.Point(0.5f, 1f);
                bottomCenter.RenderTransform = new ScaleTransform(0.82f, 0.82f);
            }

            return true;
        }

        private static TransformGroup BuildRotateScale(float angleDeg, float scale)
        {
            var group = new TransformGroup();
            group.Children.Add(new RotateTransform(angleDeg));
            group.Children.Add(new ScaleTransform(scale, scale));
            return group;
        }

        private static Panel? FindHudContainer(Panel root)
        {
            for (int i = 0; i < root.Children.Count; i++)
            {
                if (root.Children[i] is not Panel panel) continue;

                for (int j = 0; j < panel.Children.Count; j++)
                {
                    if (panel.Children[j] is StackPanel sp &&
                        sp.HorizontalAlignment == HorizontalAlignment.Left &&
                        sp.VerticalAlignment == VerticalAlignment.Top &&
                        sp.Children.Count == 3)
                    {
                        return panel;
                    }
                }

                var nested = FindHudContainer(panel);
                if (nested != null) return nested;
            }
            return null;
        }
    }
}
