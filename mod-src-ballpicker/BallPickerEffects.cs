using System;
using System.Collections;
using System.Collections.Generic;
using System.Reflection;
using GolfYard.Gameplay;
using GolfYard.Sim;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace AgivaBallPickerMod
{
    public class BallPickerEffects : MonoBehaviour
    {
        public static BallPickerEffects? Instance { get; private set; }

        private static readonly FieldInfo? VerticalVelocityField =
            typeof(PlayerController).GetField("_verticalVelocity", BindingFlags.NonPublic | BindingFlags.Instance);
        private static readonly FieldInfo? ZoneUnlockedMaskField =
            typeof(ZoneProgress).GetField("_unlockedMask", BindingFlags.NonPublic | BindingFlags.Instance);
        private static readonly FieldInfo? ZoneRemainingField =
            typeof(ZoneProgress).GetField("_remaining", BindingFlags.NonPublic | BindingFlags.Instance);
        private static readonly FieldInfo? ZoneChangedEventField =
            typeof(ZoneProgress).GetField("Changed", BindingFlags.NonPublic | BindingFlags.Instance);

        private float _savedMoveSpeed = -1f;
        private float _speedRestoreAt;
        private float _autoJumpUntil;
        private float _nextAutoJumpAt;
        private float _godFlyUntil;
        private float _toolLockUntil;
        private float _dizzyUntil;
        private float _savedFov = -1f;

        private readonly struct GachaEntry
        {
            public readonly string EffectId;
            public readonly string DisplayName;

            public GachaEntry(string effectId, string displayName)
            {
                EffectId = effectId;
                DisplayName = displayName;
            }
        }

        private readonly struct GachaRequest
        {
            public readonly string User;
            public readonly int Coins;
            public readonly JObject? Data;

            public GachaRequest(string user, int coins, JObject? data)
            {
                User = user;
                Coins = coins;
                Data = data;
            }
        }

        private static readonly GachaEntry[] GachaPool =
        {
            new GachaEntry("ball_rain",       "Hujan Bola Golf"),
            new GachaEntry("gold_ball_rain",  "Hujan Bola EMAS"),
            new GachaEntry("ball_explosion",  "Ledakan Bola Golf"),
            new GachaEntry("super_vacuum",    "Sedot Bola Massal"),
            new GachaEntry("spill_bag",       "Tumpahkan Tas!"),
            new GachaEntry("add_money",       "Bonus Uang +$250"),
            new GachaEntry("tax_money",       "Kena Pajak -$100"),
            new GachaEntry("fill_bag",        "Penuhi Tas Bola"),
            new GachaEntry("speed_boost",     "Turbo Speed (10s)"),
            new GachaEntry("slow_curse",      "Kaki Berat / Slow"),
            new GachaEntry("auto_jump",       "Lompat-Lompat (8s)"),
            new GachaEntry("super_launch",    "Terbang ke Langit"),
            new GachaEntry("god_fly",         "Mode Terbang (10s)"),
            new GachaEntry("random_teleport", "Teleport Acak"),
            new GachaEntry("drop_tool",       "Lepas & Kunci Alat"),
            new GachaEntry("screen_blackout", "Layar Gelap (4s)"),
            new GachaEntry("dizzy_camera",    "Kamera Pusing (5s)")
        };

        private static readonly string[] GachaLabels = BuildGachaLabels();

        private readonly Queue<GachaRequest> _gachaQueue = new Queue<GachaRequest>();
        private bool _gachaRunning;

        private static string[] BuildGachaLabels()
        {
            var labels = new string[GachaPool.Length];
            for (int i = 0; i < GachaPool.Length; i++)
                labels[i] = GachaPool[i].DisplayName;
            return labels;
        }

        private void Awake()
        {
            Instance = this;
        }

        private GameSession? GetSession() => FindAnyObjectByType<GameSession>();
        private PlayerController? GetPlayer() => FindAnyObjectByType<PlayerController>();
        private BallSimSystem? GetSim() => GetSession()?.Sim ?? FindAnyObjectByType<BallSimSystem>();
        private CartController? GetCart() => FindAnyObjectByType<CartController>();
        private ToolBelt? GetToolBelt() => FindAnyObjectByType<ToolBelt>();

        private void Update()
        {
            float now = Time.time;
            var player = GetPlayer();

            // Speed boost / slow curse restoration
            if (_savedMoveSpeed > 0f && now >= _speedRestoreAt)
            {
                if (player != null) player.MoveSpeed = _savedMoveSpeed;
                _savedMoveSpeed = -1f;
            }

            // Auto-jump tick
            if (now < _autoJumpUntil && player != null && !player.MotionSuspended && !player.GodFly)
            {
                if (now >= _nextAutoJumpAt && player.Controller != null && player.Controller.isGrounded)
                {
                    SetPlayerVerticalVelocity(player, Mathf.Sqrt(2f * Mathf.Abs(Physics.gravity.y) * Mathf.Max(1.4f, player.JumpHeight * 1.4f)));
                    _nextAutoJumpAt = now + 0.15f;
                }
            }

            // God-fly auto-disable
            if (_godFlyUntil > 0f && now >= _godFlyUntil)
            {
                _godFlyUntil = 0f;
                if (player != null && player.GodFly)
                    player.SetGodFly(false);
            }

            // Tool lock auto-unlock
            if (_toolLockUntil > 0f && now >= _toolLockUntil)
            {
                _toolLockUntil = 0f;
                var belt = GetToolBelt();
                var cart = GetCart();
                if (belt != null && (cart == null || !cart.IsDriving))
                    belt.Locked = false;
            }

            // Dizzy camera spin + FOV wobble
            if (_dizzyUntil > 0f)
            {
                var cam = Camera.main;
                if (now < _dizzyUntil && player != null)
                {
                    float newYaw = player.LookYaw + 210f * Time.deltaTime;
                    float wobblePitch = Mathf.Sin(now * 9f) * 28f;
                    player.SetLookDirection(newYaw, wobblePitch);
                    if (cam != null)
                    {
                        if (_savedFov < 0f) _savedFov = cam.fieldOfView;
                        cam.fieldOfView = Mathf.Clamp(_savedFov + Mathf.Sin(now * 7f) * 22f, 35f, 110f);
                    }
                }
                else
                {
                    _dizzyUntil = 0f;
                    if (cam != null && _savedFov > 0f)
                    {
                        cam.fieldOfView = _savedFov;
                        _savedFov = -1f;
                    }
                }
            }
        }

        public void Execute(string effectId, string user, string label, int coins, JObject? data, JObject? paramsObj, bool suppressToast = false)
        {
            var session = GetSession();
            int countParam = GetIntParam(paramsObj, "count", 0);
            float amountParam = GetFloatParam(paramsObj, "amount", 0f);
            float durationParam = GetFloatParam(paramsObj, "duration", 0f);

            string toastMessage = label;

            switch (effectId)
            {
                case "ball_rain":
                {
                    int maxCap = Mathf.Clamp(Plugin.BallRainMaxCount.Value, 10, 5000);
                    int computed = Plugin.BallRainBaseCount.Value + Math.Max(0, coins) * Plugin.BallRainPerCoin.Value;
                    int spawnCount = countParam > 0 ? Mathf.Clamp(countParam, 1, maxCap) : Mathf.Clamp(computed, 1, maxCap);
                    int actual = SpawnBallRain(spawnCount, BallType.Normal);
                    toastMessage = $"Hujan {actual} Bola Golf!";
                    ModOverlay.TriggerFlash(new Color(1f, 0.85f, 0.4f), 0.3f);
                    break;
                }
                case "gold_ball_rain":
                {
                    int maxCap = Mathf.Clamp(Plugin.BallRainMaxCount.Value, 10, 5000);
                    int computed = Plugin.GoldBallRainBaseCount.Value + Math.Max(0, coins) * Plugin.GoldBallRainPerCoin.Value;
                    int spawnCount = countParam > 0 ? Mathf.Clamp(countParam, 1, maxCap) : Mathf.Clamp(computed, 1, maxCap);
                    int actual = SpawnBallRain(spawnCount, BallType.Gold);
                    toastMessage = $"Hujan {actual} Bola EMAS!";
                    ModOverlay.TriggerFlash(new Color(1f, 0.9f, 0.2f), 0.4f);
                    break;
                }
                case "ball_explosion":
                {
                    float radius = GetFloatParam(paramsObj, "radius", 18f);
                    int blasted = TriggerBallExplosion(radius);
                    toastMessage = blasted > 0 ? $"Ledakan Bola! ({blasted} bola mental)" : "Ledakan Bola Golf!";
                    ModOverlay.TriggerFlash(new Color(1f, 0.45f, 0.15f), 0.4f);
                    break;
                }
                case "super_vacuum":
                {
                    TriggerSuperVacuum();
                    toastMessage = "Sedot Bola Massal!";
                    break;
                }
                case "spill_bag":
                {
                    int spilled = SpillPlayerBag();
                    toastMessage = spilled > 0 ? $"Tas Tumpah! ({spilled} bola jatuh)" : "Tas Tumpah! (Tas kosong)";
                    break;
                }
                case "spill_cart":
                {
                    int spilled = SpillCartHopper();
                    toastMessage = spilled > 0 ? $"Cart Tumpah! ({spilled} bola jatuh)" : "Cart Tumpah! (Cart kosong)";
                    ModOverlay.TriggerFlash(new Color(1f, 0.45f, 0.2f), 0.35f);
                    break;
                }
                case "add_money":
                {
                    float amt = amountParam > 0f ? amountParam : Mathf.Max(250f, coins * 50f);
                    if (session?.Economy != null) session.Economy.Earn(amt);
                    toastMessage = $"Bonus Uang +${amt:0}";
                    break;
                }
                case "tax_money":
                {
                    float amt = amountParam > 0f ? amountParam : 100f;
                    if (session?.Economy != null)
                    {
                        float deduct = Mathf.Min(amt, session.Economy.Money);
                        if (deduct > 0f) session.Economy.TrySpend(deduct);
                    }
                    toastMessage = $"Kena Pajak -${amt:0}";
                    break;
                }
                case "bankrupt":
                {
                    float lost = 0f;
                    if (session?.Economy != null && session.Economy.Cents > 0)
                    {
                        lost = session.Economy.Money;
                        session.Economy.TrySpendCents(session.Economy.Cents);
                    }
                    toastMessage = lost > 0f ? $"AUTO MISKIN! (-${lost:0} \u2192 $0)" : "AUTO MISKIN! (Sudah $0)";
                    ModOverlay.TriggerFlash(new Color(0.95f, 0.2f, 0.2f), 0.5f);
                    break;
                }
                case "fill_bag":
                {
                    int added = FillPlayerBag();
                    toastMessage = $"Tas Penuh! (+{added} bola)";
                    break;
                }
                case "clear_bag":
                {
                    int cleared = session?.Bag?.Clear() ?? 0;
                    toastMessage = $"Tas Dikosongkan! (-{cleared} bola)";
                    break;
                }
                case "speed_boost":
                {
                    float sec = durationParam > 0f ? durationParam : 10f;
                    ApplySpeedMultiplier(2.2f, sec);
                    toastMessage = $"Turbo Speed ({sec:0}s)!";
                    break;
                }
                case "slow_curse":
                {
                    float sec = durationParam > 0f ? durationParam : 8f;
                    ApplySpeedMultiplier(0.35f, sec);
                    toastMessage = $"Kaki Berat ({sec:0}s)!";
                    break;
                }
                case "auto_jump":
                {
                    float sec = durationParam > 0f ? durationParam : 8f;
                    _autoJumpUntil = Mathf.Max(_autoJumpUntil, Time.time + sec);
                    toastMessage = $"Lompat-Lompat ({sec:0}s)!";
                    break;
                }
                case "super_launch":
                {
                    LaunchPlayerSkyward(16f);
                    toastMessage = "Terbang ke Langit!";
                    break;
                }
                case "god_fly":
                {
                    float sec = durationParam > 0f ? durationParam : 10f;
                    EnableTempGodFly(sec);
                    toastMessage = $"Mode Terbang ({sec:0}s)!";
                    break;
                }
                case "random_teleport":
                {
                    TeleportPlayerRandom();
                    toastMessage = "Teleport Acak!";
                    ModOverlay.TriggerFlash(new Color(0.75f, 0.35f, 1f), 0.35f);
                    break;
                }
                case "teleport_home":
                {
                    session?.Unstuck();
                    toastMessage = "Dipulangkan ke Base!";
                    break;
                }
                case "drop_tool":
                {
                    float sec = durationParam > 0f ? durationParam : 5f;
                    DropAndLockTool(sec);
                    toastMessage = $"Alat Lepas & Terkunci ({sec:0}s)!";
                    break;
                }
                case "cart_launch":
                {
                    LaunchCart(false);
                    toastMessage = "Golf Cart Terbang!";
                    break;
                }
                case "cart_eject":
                {
                    LaunchCart(true);
                    toastMessage = "Ditendang dari Cart!";
                    break;
                }
                case "screen_blackout":
                {
                    float sec = durationParam > 0f ? durationParam : 4f;
                    ModOverlay.TriggerBlackout(sec);
                    toastMessage = $"Layar Gelap ({sec:0}s)!";
                    break;
                }
                case "dizzy_camera":
                {
                    float sec = durationParam > 0f ? durationParam : 5f;
                    _dizzyUntil = Mathf.Max(_dizzyUntil, Time.time + sec);
                    toastMessage = $"Kamera Pusing ({sec:0}s)!";
                    break;
                }
                case "clean_current_yard":
                {
                    int clearedYardNo = CleanCurrentYard();
                    toastMessage = clearedYardNo > 0
                        ? $"Yard {clearedYardNo} Bersih 100%!"
                        : "Semua Yard Sudah Bersih!";
                    ModOverlay.TriggerFlash(new Color(0.3f, 0.95f, 0.45f), 0.45f);
                    break;
                }
                case "rollback_yard":
                {
                    int rolledYardNo = RollbackToPreviousYard(out int restoredBalls);
                    toastMessage = rolledYardNo > 0
                        ? $"Mundur ke Yard {rolledYardNo}! ({restoredBalls} bola balik)"
                        : "Gagal Mundur Yard";
                    ModOverlay.TriggerFlash(new Color(0.95f, 0.3f, 0.25f), 0.45f);
                    break;
                }
                case "win_add":
                {
                    WinTracker.ModifyWin(1, user);
                    return;
                }
                case "win_sub":
                {
                    WinTracker.ModifyWin(-1, user);
                    return;
                }
                case "win_target_add":
                {
                    WinTracker.ModifyTarget(1, user);
                    return;
                }
                case "win_target_sub":
                {
                    WinTracker.ModifyTarget(-1, user);
                    return;
                }
                case "win_reset":
                {
                    WinTracker.ResetCounter(user);
                    return;
                }
                case "gacha":
                {
                    EnqueueGachaSpin(user, coins, data);
                    return;
                }
                case "reset_progress":
                {
                    if (!Plugin.AllowDangerousEffects.Value)
                    {
                        ModOverlay.ShowToast(user, "Reset Progress (Diblokir Config)");
                        return;
                    }
                    session?.TryStartNewGame();
                    toastMessage = "RESET PROGRESS!";
                    break;
                }
                case "force_close":
                {
                    if (!Plugin.AllowDangerousEffects.Value)
                    {
                        ModOverlay.ShowToast(user, "Force Close (Diblokir Config)");
                        return;
                    }
                    ModOverlay.ShowToast(user, "FORCE CLOSE!", 2f);
                    StartCoroutine(DelayedQuit(session));
                    return;
                }
                default:
                    Plugin.Log.LogWarning($"[Effect] Unknown effectId: {effectId}");
                    return;
            }

            if (!suppressToast)
            {
                ModOverlay.ShowToast(user, toastMessage);
            }
        }

        private void EnqueueGachaSpin(string user, int coins, JObject? data)
        {
            _gachaQueue.Enqueue(new GachaRequest(user, coins, data));
            if (!_gachaRunning)
            {
                StartCoroutine(ProcessGachaQueue());
            }
        }

        private IEnumerator ProcessGachaQueue()
        {
            _gachaRunning = true;
            var state = ModOverlay.GachaState;

            while (_gachaQueue.Count > 0)
            {
                var req = _gachaQueue.Dequeue();
                int winIndex = UnityEngine.Random.Range(0, GachaPool.Length);
                int totalItems = GachaPool.Length;

                // Start at random reel offset and spin ~2.5 full cycles smoothly into winIndex
                int startIndex = UnityEngine.Random.Range(0, totalItems);
                int extraCycles = 2 * totalItems;
                int steps = extraCycles + ((winIndex - startIndex + totalItems) % totalItems);
                if (steps < totalItems * 2) steps += totalItems;

                state.Labels = GachaLabels;
                state.User = string.IsNullOrWhiteSpace(req.User) ? "Viewer" : req.User;
                state.ScrollPosition = startIndex;
                state.Landed = false;
                state.Alpha = 0f;
                state.Active = true;

                // Fade in + smooth ease-out quintic rolling spin (~3.0s)
                const float spinDuration = 3.0f;
                float elapsed = 0f;
                while (elapsed < spinDuration)
                {
                    elapsed += Time.unscaledDeltaTime;
                    float t = Mathf.Clamp01(elapsed / spinDuration);
                    state.Alpha = Mathf.Clamp01(elapsed / 0.2f);

                    // Quintic ease-out: fast blur -> gradual slow ticks -> suspenseful final click
                    float eased = 1f - Mathf.Pow(1f - t, 4f);
                    state.ScrollPosition = startIndex + steps * eased;
                    yield return null;
                }

                // Snap cleanly onto winning entry
                state.ScrollPosition = winIndex;
                state.Landed = true;
                state.LandedAt = Time.unscaledTime;
                state.Alpha = 1f;
                ModOverlay.TriggerFlash(new Color(1f, 0.92f, 0.45f), 0.35f);

                // Brief dramatic hold before triggering the effect
                yield return new WaitForSecondsRealtime(0.55f);

                var winner = GachaPool[winIndex];
                try
                {
                    // Run winning effect (suppress duplicate toast because the Gacha banner already displays the result)
                    Execute(winner.EffectId, req.User, winner.DisplayName, req.Coins, req.Data, null, suppressToast: true);
                }
                catch (Exception ex)
                {
                    Plugin.Log.LogError($"[Gacha] Error executing '{winner.EffectId}': {ex}");
                }

                // Keep winning result visible briefly
                yield return new WaitForSecondsRealtime(1.35f);

                // Smooth fade out
                float fadeElapsed = 0f;
                const float fadeDuration = 0.35f;
                while (fadeElapsed < fadeDuration)
                {
                    fadeElapsed += Time.unscaledDeltaTime;
                    state.Alpha = 1f - Mathf.Clamp01(fadeElapsed / fadeDuration);
                    yield return null;
                }

                state.Active = false;
                state.Landed = false;
                yield return new WaitForSecondsRealtime(0.15f);
            }

            _gachaRunning = false;
        }

        private int CleanCurrentYard()
        {
            var session = GetSession();
            if (session == null || session.Sim == null || !session.Sim.Ready || session.Zones == null) return 0;

            int nextSlice = session.CheatNextSlice();
            if (nextSlice < 0)
            {
                if (!session.Zones.IsFieldActuallyClean)
                {
                    session.CheatCollectField();
                    return session.Zones.SliceCount;
                }
                return 0;
            }

            session.CheatCollectNextSlice();
            return nextSlice + 1;
        }

        private int RollbackToPreviousYard(out int restoredCount)
        {
            restoredCount = 0;
            var session = GetSession();
            var sim = GetSim();
            if (session == null || sim == null || !sim.Ready || session.Zones == null || session.ZoneConfig == null)
                return 0;

            if (sim.InitialSnapshot == null || !sim.InitialSnapshot.HasData)
                return 0;

            ZoneProgress zones = session.Zones;
            ZoneDef zoneDef = session.ZoneConfig;

            int currentActive = zones.ActiveSlice;
            int targetSlice;
            if (zones.AllSlicesComplete)
            {
                targetSlice = zones.SliceCount - 1;
            }
            else if (currentActive > 0)
            {
                // Roll back to the previous yard (e.g. Yard 3 -> Yard 2, Yard 2 -> Yard 1)
                targetSlice = currentActive - 1;
            }
            else
            {
                // Already on Yard 1: reset Yard 1 back to 0% clean
                targetSlice = 0;
            }

            BallState[] fresh = SnapshotCodec.Decode(sim.InitialSnapshot.blob);
            BallState[] current = sim.ReadbackAllSync();
            if (fresh == null || current == null || fresh.Length != current.Length)
                return 0;

            ZoneMath.StampAll(fresh, zoneDef);

            for (int i = 0; i < current.Length; i++)
            {
                BallState f = fresh[i];
                if (f.Phase == BallPhase.Dead) continue;

                int sliceIdx = ZoneMath.SliceIndex(f.Position.z, zoneDef);
                // Restore targetSlice AND currentActive slice (so rolling back Yard 2 -> Yard 1 resets both cleanly)
                if (sliceIdx < targetSlice || sliceIdx > currentActive) continue;

                // Ensure restored balls are always pickable on the grass (even if a sand pile was already dug)
                if (f.Surface == 1u) f.Surface = 0u;
                f.Phase = BallPhase.Active;
                f.SleepTimer = 0f;
                current[i] = f;
                restoredCount++;
            }

            if (restoredCount > 0)
            {
                ZoneMath.StampAll(current, zoneDef);
                sim.UploadState(current, current.Length);
            }

            // Clear unlock bits for targetSlice and any slice above it so ActiveSlice immediately returns to targetSlice
            if (ZoneUnlockedMaskField != null)
            {
                uint mask = zones.UnlockedMask;
                for (int s = targetSlice; s < zones.SliceCount; s++)
                {
                    mask &= ~(1u << s);
                    zones.CheatMarkEverDirty(s);
                }
                ZoneUnlockedMaskField.SetValue(zones, mask);
            }

            // Immediately update cached remaining count so HUD flips without waiting for next GPU readback
            if (ZoneRemainingField?.GetValue(zones) is long[] remArr && targetSlice < remArr.Length)
            {
                long initCount = zones.InitialInSlice(targetSlice);
                remArr[targetSlice] = initCount > 0 ? initCount : Math.Max(1, restoredCount);
            }

            if (ZoneChangedEventField?.GetValue(zones) is Action changedHandler)
            {
                changedHandler.Invoke();
            }

            return targetSlice + 1;
        }

        private IEnumerator DelayedQuit(GameSession? session)
        {
            yield return new WaitForSecondsRealtime(1.5f);
            if (session != null) session.QuitApplication();
            else Application.Quit();
        }

        private int SpawnBallRain(int requestedCount, BallType ballType)
        {
            var sim = GetSim();
            var player = GetPlayer();
            if (sim == null || !sim.Ready || player == null) return 0;

            BallState[] balls = sim.ReadbackAllSync();
            if (balls == null || balls.Length == 0) return 0;

            Vector3 origin = player.transform.position;
            ZoneDef? zones = sim.Zones;
            int spawned = 0;

            // Pass 1: Revive Dead (already collected) balls
            for (int i = 0; i < balls.Length && spawned < requestedCount; i++)
            {
                if (balls[i].Phase == BallPhase.Dead)
                {
                    balls[i] = CreateDroppedBall(origin, zones, ballType, 4.5f, 8.5f, 5.5f);
                    spawned++;
                }
            }

            // Pass 2: If fresh save has few Dead balls, relocate far-away Sleeping balls above the player
            if (spawned < requestedCount)
            {
                for (int i = balls.Length - 1; i >= 0 && spawned < requestedCount; i--)
                {
                    if (balls[i].Phase == BallPhase.Sleeping)
                    {
                        Vector3 diff = balls[i].Position - origin;
                        if (diff.sqrMagnitude > 400f)
                        {
                            balls[i] = CreateDroppedBall(origin, zones, ballType, 4.5f, 8.5f, 5.5f);
                            spawned++;
                        }
                    }
                }
            }

            if (spawned > 0)
            {
                if (zones != null)
                    ZoneMath.StampAll(balls, zones);
                sim.UploadState(balls, balls.Length);
            }
            return spawned;
        }

        private static BallState CreateDroppedBall(Vector3 origin, ZoneDef? zones, BallType ballType, float radius, float minHeight, float jitterHeight)
        {
            Vector2 rnd = UnityEngine.Random.insideUnitCircle * radius;
            float x = origin.x + rnd.x;
            float z = origin.z + rnd.y;
            if (zones != null && zones.IsValid)
            {
                x = Mathf.Clamp(x, zones.netMinXZ.x + 2f, zones.netMaxXZ.x - 2f);
                z = Mathf.Clamp(z, zones.netMinXZ.y + 2f, zones.netMaxXZ.y - 2f);
            }
            float y = origin.y + minHeight + UnityEngine.Random.Range(0f, jitterHeight);

            var state = BallState.Spawn(new Vector3(x, y, z));
            state.Type = (uint)ballType;
            state.Velocity = new Vector3(
                UnityEngine.Random.Range(-2.5f, 2.5f),
                UnityEngine.Random.Range(-3f, 1.5f),
                UnityEngine.Random.Range(-2.5f, 2.5f)
            );
            return state;
        }

        private int TriggerBallExplosion(float radius)
        {
            var sim = GetSim();
            var player = GetPlayer();
            if (sim == null || !sim.Ready || player == null) return 0;

            BallState[] balls = sim.ReadbackAllSync();
            if (balls == null || balls.Length == 0) return 0;

            float r = Mathf.Clamp(radius, 4f, 45f);
            float rSq = r * r;
            Vector3 center = player.transform.position + player.transform.forward * 2.5f;
            int blasted = 0;

            for (int i = 0; i < balls.Length; i++)
            {
                BallState b = balls[i];
                if (b.Phase != BallPhase.Active && b.Phase != BallPhase.Sleeping) continue;
                if (b.Surface == 1u) continue; // skip balls buried inside sand piles

                float dx = b.Position.x - center.x;
                float dz = b.Position.z - center.z;
                float distSq = dx * dx + dz * dz;
                if (distSq > rSq) continue;

                float dist = Mathf.Sqrt(distSq);
                Vector2 dirXZ;
                if (dist > 0.05f)
                {
                    dirXZ = new Vector2(dx / dist, dz / dist);
                }
                else
                {
                    float angle = UnityEngine.Random.Range(0f, Mathf.PI * 2f);
                    dirXZ = new Vector2(Mathf.Cos(angle), Mathf.Sin(angle));
                }

                float falloff = Mathf.Lerp(1.0f, 0.45f, dist / r);
                float horizSpeed = UnityEngine.Random.Range(6.5f, 15.0f) * falloff;
                float upSpeed = UnityEngine.Random.Range(6.5f, 15.5f) * falloff;

                b.Position.y += 0.18f;
                b.Velocity = new Vector3(dirXZ.x * horizSpeed, upSpeed, dirXZ.y * horizSpeed);
                b.Phase = BallPhase.Active;
                b.SleepTimer = 0f;
                balls[i] = b;
                blasted++;
            }

            if (blasted > 0)
            {
                sim.UploadState(balls, balls.Length);
            }

            // Also burst any buried sand-pile balls nearby
            sim.SandBurst(new Vector2(center.x, center.z), r, Time.time * 100f, new Vector4(4.5f, 13f, 5.5f, 12f));
            return blasted;
        }

        private void TriggerSuperVacuum()
        {
            var session = GetSession();
            var sim = GetSim();
            var player = GetPlayer();
            if (session == null || sim == null || !sim.Ready || player == null || session.Bag == null) return;

            int freeSpace = Mathf.Max(0, session.Bag.Capacity - session.Bag.Count);
            if (freeSpace <= 0)
            {
                session.NotifyBagFull();
                return;
            }

            Vector3 p = player.transform.position;
            sim.HandTarget = p + Vector3.up * 1.1f;
            sim.RequestCapsuleCapture(p - Vector3.right * 0.5f, p + Vector3.right * 0.5f, 9f, 1.5f, Mathf.Min(freeSpace, 250), flight: true);
        }

        internal int TestBallRainFromSettings(BallType ballType)
        {
            int maxCap = Mathf.Clamp(Plugin.BallRainMaxCount.Value, 10, 5000);
            int baseCount = ballType == BallType.Gold ? Plugin.GoldBallRainBaseCount.Value : Plugin.BallRainBaseCount.Value;
            int perCoin = ballType == BallType.Gold ? Plugin.GoldBallRainPerCoin.Value : Plugin.BallRainPerCoin.Value;
            int target = Mathf.Clamp(baseCount + perCoin, 1, maxCap);
            int actual = SpawnBallRain(target, ballType);
            string label = ballType == BallType.Gold ? $"Tes Hujan {actual} Bola EMAS!" : $"Tes Hujan {actual} Bola Golf!";
            ModOverlay.ShowToast("Settings", label, 3.0f);
            return actual;
        }

        private int SpillCartHopper()
        {
            var session = GetSession();
            var sim = GetSim();
            var player = GetPlayer();
            var cart = GetCart();

            FindAnyObjectByType<CartIntake>()?.FlushToHopper();

            if (session?.CartHopper == null) return 0;

            int total = session.CartHopper.Clear(out int gold, out int mossy);
            if (total <= 0 || sim == null || !sim.Ready) return total;

            BallState[] balls = sim.ReadbackAllSync();
            if (balls == null || balls.Length == 0) return total;

            Vector3 origin = (cart != null && cart.gameObject.activeInHierarchy)
                ? cart.transform.position
                : (player != null ? player.transform.position : Vector3.zero);
            ZoneDef? zones = sim.Zones;
            int goldLeft = gold;
            int mossyLeft = mossy;
            int dropped = 0;

            for (int i = 0; i < balls.Length && dropped < total; i++)
            {
                if (balls[i].Phase != BallPhase.Dead) continue;

                BallType t = BallType.Normal;
                if (goldLeft > 0) { t = BallType.Gold; goldLeft--; }
                else if (mossyLeft > 0) { t = BallType.Mossy; mossyLeft--; }

                balls[i] = CreateDroppedBall(origin, zones, t, 3.5f, 1.8f, 1.8f);
                dropped++;
            }

            if (dropped > 0)
            {
                if (zones != null) ZoneMath.StampAll(balls, zones);
                sim.UploadState(balls, balls.Length);
            }
            return total;
        }

        private int SpillPlayerBag()
        {
            var session = GetSession();
            var sim = GetSim();
            var player = GetPlayer();
            if (session?.Bag == null) return 0;

            int total = session.Bag.Clear(out int gold, out int mossy);
            if (total <= 0 || sim == null || !sim.Ready || player == null) return total;

            BallState[] balls = sim.ReadbackAllSync();
            if (balls == null || balls.Length == 0) return total;

            Vector3 origin = player.transform.position;
            ZoneDef? zones = sim.Zones;
            int goldLeft = gold;
            int mossyLeft = mossy;
            int dropped = 0;

            for (int i = 0; i < balls.Length && dropped < total; i++)
            {
                if (balls[i].Phase != BallPhase.Dead) continue;

                BallType t = BallType.Normal;
                if (goldLeft > 0) { t = BallType.Gold; goldLeft--; }
                else if (mossyLeft > 0) { t = BallType.Mossy; mossyLeft--; }

                balls[i] = CreateDroppedBall(origin, zones, t, 2.5f, 1.8f, 1.6f);
                dropped++;
            }

            if (dropped > 0)
            {
                if (zones != null) ZoneMath.StampAll(balls, zones);
                sim.UploadState(balls, balls.Length);
            }
            return total;
        }

        private int FillPlayerBag()
        {
            var session = GetSession();
            if (session?.Bag == null) return 0;
            int added = 0;
            while (!session.Bag.IsFull)
            {
                BallType t = UnityEngine.Random.value < 0.15f ? BallType.Gold : BallType.Normal;
                if (!session.Bag.TryAdd(t)) break;
                added++;
            }
            return added;
        }

        private void ApplySpeedMultiplier(float mult, float seconds)
        {
            var player = GetPlayer();
            if (player == null) return;
            if (_savedMoveSpeed <= 0f)
                _savedMoveSpeed = player.MoveSpeed;
            player.MoveSpeed = Mathf.Clamp(_savedMoveSpeed * mult, 1.0f, 18f);
            _speedRestoreAt = Time.time + seconds;
        }

        private void LaunchPlayerSkyward(float velocity)
        {
            var cart = GetCart();
            if (cart != null && cart.IsDriving)
                cart.Exit();

            var player = GetPlayer();
            if (player == null) return;
            if (player.GodFly) player.SetGodFly(false);
            SetPlayerVerticalVelocity(player, velocity);
        }

        private static void SetPlayerVerticalVelocity(PlayerController player, float velocity)
        {
            VerticalVelocityField?.SetValue(player, velocity);
        }

        private void EnableTempGodFly(float seconds)
        {
            var cart = GetCart();
            if (cart != null && cart.IsDriving)
                cart.Exit();

            var player = GetPlayer();
            if (player == null) return;
            player.SetGodFly(true);
            _godFlyUntil = Mathf.Max(_godFlyUntil, Time.time + seconds);
        }

        private void TeleportPlayerRandom()
        {
            var cart = GetCart();
            if (cart != null && cart.IsDriving)
                cart.Exit();

            var player = GetPlayer();
            var sim = GetSim();
            if (player == null) return;

            float minX = -38f, maxX = 38f, minZ = -125f, maxZ = 120f;
            if (sim?.Zones != null && sim.Zones.IsValid)
            {
                minX = sim.Zones.fieldMinXZ.x + 6f;
                maxX = sim.Zones.fieldMaxXZ.x - 6f;
                minZ = sim.Zones.fieldMinXZ.y + 8f;
                maxZ = sim.Zones.fieldMaxXZ.y - 8f;
            }

            Vector3 target = player.transform.position;
            for (int attempt = 0; attempt < 10; attempt++)
            {
                float x = UnityEngine.Random.Range(minX, maxX);
                float z = UnityEngine.Random.Range(minZ, maxZ);
                if (Physics.Raycast(new Vector3(x, 80f, z), Vector3.down, out var hit, 160f, ~0, QueryTriggerInteraction.Ignore))
                {
                    target = hit.point + Vector3.up * 0.5f;
                    break;
                }
            }

            player.WarpTo(target);
        }

        private void DropAndLockTool(float seconds)
        {
            var belt = GetToolBelt();
            if (belt == null) return;
            belt.ForceHand();
            belt.Locked = true;
            _toolLockUntil = Mathf.Max(_toolLockUntil, Time.time + seconds);
        }

        private void LaunchCart(bool ejectFirst)
        {
            var cart = GetCart();
            if (cart == null || !cart.gameObject.activeInHierarchy) return;

            if (ejectFirst && cart.IsDriving)
                cart.Exit();

            if (cart.Body != null)
            {
                Vector3 dir = new Vector3(UnityEngine.Random.Range(-1f, 1f), 0f, UnityEngine.Random.Range(-1f, 1f)).normalized;
                cart.Body.AddForce(Vector3.up * 11f + dir * 7f, ForceMode.VelocityChange);
                cart.Body.AddTorque(UnityEngine.Random.insideUnitSphere * 6f, ForceMode.VelocityChange);
            }
        }

        private static int GetIntParam(JObject? obj, string key, int fallback)
        {
            if (obj == null) return fallback;
            var tok = obj[key];
            if (tok == null) return fallback;
            return int.TryParse(tok.ToString(), out int v) ? v : fallback;
        }

        private static float GetFloatParam(JObject? obj, string key, float fallback)
        {
            if (obj == null) return fallback;
            var tok = obj[key];
            if (tok == null) return fallback;
            return float.TryParse(tok.ToString(), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out float v) ? v : fallback;
        }
    }
}
