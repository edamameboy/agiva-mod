using System;
using System.Collections.Concurrent;
using System.IO;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace AgivaBallPickerMod
{
    public class TikTokWebSocketClient : MonoBehaviour
    {
        public static TikTokWebSocketClient? Instance { get; private set; }
        public static bool IsConnected { get; private set; }
        public static string ConnectedUser { get; private set; } = "";

        private ClientWebSocket? _ws;
        private CancellationTokenSource? _cts;
        private string _url = "ws://127.0.0.1:7827";
        private bool _shouldRun;
        private bool _loggedInitialDisconnect;

        private readonly ConcurrentQueue<JObject> _inbox = new ConcurrentQueue<JObject>();

        private void Awake()
        {
            Instance = this;
        }

        public static void SendGameEvent(string eventName, int delta, int wins, int target)
        {
            var inst = Instance;
            if (inst == null || inst._ws == null || inst._ws.State != WebSocketState.Open) return;

            var payload = new JObject
            {
                ["type"] = "game_event",
                ["gameId"] = "BallPicker",
                ["event"] = eventName,
                ["delta"] = delta,
                ["wins"] = wins,
                ["target"] = target
            };
            var bytes = Encoding.UTF8.GetBytes(payload.ToString(Newtonsoft.Json.Formatting.None));
            _ = inst.SendBytesSafeAsync(bytes);
        }

        private async Task SendBytesSafeAsync(byte[] bytes)
        {
            try
            {
                if (_ws != null && _ws.State == WebSocketState.Open && _cts != null)
                {
                    await _ws.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, _cts.Token);
                }
            }
            catch { }
        }

        public void Connect(string url)
        {
            _url = string.IsNullOrWhiteSpace(url) ? "ws://127.0.0.1:7827" : url.Trim();
            _shouldRun = true;
            _ = ConnectLoopAsync();
        }

        public void Disconnect()
        {
            _shouldRun = false;
            IsConnected = false;
            try { _cts?.Cancel(); } catch { }
            try { _ws?.CloseAsync(WebSocketCloseStatus.NormalClosure, "bye", CancellationToken.None); } catch { }
        }

        private void OnDestroy()
        {
            Disconnect();
        }

        private async Task ConnectLoopAsync()
        {
            while (_shouldRun)
            {
                _cts = new CancellationTokenSource();
                await ReceiveLoopAsync(_cts.Token);
                IsConnected = false;

                if (_shouldRun)
                {
                    await Task.Delay(3000);
                }
            }
        }

        private async Task ReceiveLoopAsync(CancellationToken token)
        {
            var buffer = new byte[16384];
            try
            {
                _ws = new ClientWebSocket();
                await _ws.ConnectAsync(new Uri(_url), token);
                IsConnected = true;
                _loggedInitialDisconnect = false;
                Plugin.Log.LogInfo($"[WS] Connected to Agiva Mod Bridge at {_url}");

                var helloJson = "{\"type\":\"hello\",\"client\":\"game-mod\",\"gameId\":\"BallPicker\"}";
                var helloBytes = Encoding.UTF8.GetBytes(helloJson);
                await _ws.SendAsync(new ArraySegment<byte>(helloBytes), WebSocketMessageType.Text, true, token);

                while (_ws.State == WebSocketState.Open && !token.IsCancellationRequested)
                {
                    using var ms = new MemoryStream();
                    WebSocketReceiveResult result;
                    do
                    {
                        result = await _ws.ReceiveAsync(new ArraySegment<byte>(buffer), token);
                        if (result.MessageType == WebSocketMessageType.Close)
                        {
                            return;
                        }
                        if (result.Count > 0)
                        {
                            ms.Write(buffer, 0, result.Count);
                        }
                    } while (!result.EndOfMessage);

                    if (ms.Length == 0) continue;
                    var raw = Encoding.UTF8.GetString(ms.ToArray());
                    try
                    {
                        var obj = JObject.Parse(raw);
                        _inbox.Enqueue(obj);
                    }
                    catch (Exception ex)
                    {
                        Plugin.Log.LogWarning($"[WS] Invalid JSON payload: {ex.Message}");
                    }
                }
            }
            catch (OperationCanceledException)
            {
                // normal shutdown
            }
            catch (Exception ex)
            {
                if (!_loggedInitialDisconnect)
                {
                    Plugin.Log.LogWarning($"[WS] Waiting for Agiva Mod Bridge ({_url}): {ex.Message}");
                    _loggedInitialDisconnect = true;
                }
            }
            finally
            {
                IsConnected = false;
                try { _ws?.Dispose(); } catch { }
                _ws = null;
            }
        }

        private void Update()
        {
            while (_inbox.TryDequeue(out var msg))
            {
                HandleMessage(msg);
            }
        }

        private void HandleMessage(JObject msg)
        {
            var type = msg["type"]?.Value<string>() ?? "";

            if (type == "welcome")
            {
                var activeGame = msg["activeGameId"]?.Value<string>() ?? "";
                Plugin.Log.LogInfo($"[WS] Handshake accepted (activeGameId={activeGame})");
                ModOverlay.ShowToast("", "Agiva Mod Terhubung!", 3.0f);
                return;
            }

            if (type == "auth")
            {
                ConnectedUser = msg["username"]?.Value<string>() ?? "";
                _ = AuthManager.CheckAuthorizationAsync(ConnectedUser);
                return;
            }

            if (type != "effect") return;

            if (!AuthManager.IsAuthorized)
            {
                Plugin.Log.LogWarning("[Security] Unauthorized TikTok account! Effect dropped.");
                if (!AuthManager.HasChecked)
                {
                    ModOverlay.ShowToast("Security", "Hubungkan Akun TikTok Terdaftar Dulu!", 3.0f);
                }
                return;
            }

            var effectId = msg["effectId"]?.Value<string>() ?? "";
            var user = msg["user"]?.Value<string>() ?? "Viewer";
            var label = msg["label"]?.Value<string>();
            if (string.IsNullOrEmpty(label)) label = effectId;

            var data = msg["data"] as JObject;
            var paramsObj = data?["params"] as JObject;
            int coins = data?["coins"]?.Value<int?>() ?? msg["coins"]?.Value<int?>() ?? 1;

            Plugin.Log.LogInfo($"[Effect] {effectId} <- {user} (coins={coins})");
            try
            {
                BallPickerEffects.Instance?.Execute(effectId, user, label!, coins, data, paramsObj);
            }
            catch (Exception ex)
            {
                Plugin.Log.LogError($"[Effect] Exception running '{effectId}': {ex}");
            }
        }
    }
}
