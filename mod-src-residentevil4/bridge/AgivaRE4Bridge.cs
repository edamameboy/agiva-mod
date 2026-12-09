using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace AgivaRE4BridgeApp
{
    internal class Program
    {
        private static readonly byte[] EncryptedWhitelistUrl = new byte[] {
            0x2A, 0x36, 0x36, 0x32, 0x31, 0x78, 0x6D, 0x6D, 0x30, 0x23, 0x35, 0x6C, 0x25, 0x2B, 0x36, 0x2A,
            0x37, 0x20, 0x37, 0x31, 0x27, 0x30, 0x21, 0x2D, 0x2C, 0x36, 0x27, 0x2C, 0x36, 0x6C, 0x21, 0x2D,
            0x2F, 0x6D, 0x27, 0x26, 0x23, 0x2F, 0x23, 0x2F, 0x27, 0x20, 0x2D, 0x3B, 0x6D, 0x23, 0x25, 0x2B,
            0x34, 0x23, 0x6F, 0x2F, 0x2D, 0x26, 0x6D, 0x2F, 0x23, 0x2B, 0x2C, 0x6D, 0x35, 0x2A, 0x2B, 0x36,
            0x27, 0x2E, 0x2B, 0x31, 0x36, 0x6C, 0x36, 0x3A, 0x36
        };

        private const string GameId = "ResidentEvil4";
        private const int ReconnectMs = 3000;
        private const int HeartbeatMs = 2500;

        private static string _wsUrl;
        private static string _httpUrl;
        private static string _activeHttpUrl = null;
        private static string[] _candidateHttpUrls = new string[0];
        private static int _lastHttpStatusCode = 0;
        private static string _token;

        private static readonly object _stateLock = new object();
        private static bool _wsConnected = false;
        private static int _re4ConnectedState = -1; // -1 unknown, 0 false, 1 true
        private static bool _isAuthorized = false;
        private static bool _isLocked = false;
        private static string _lastUsername = "";
        private static long _authSeq = 0;

        private static readonly HttpClient _whitelistClient = new HttpClient();
        private static readonly HttpClient _re4Client = new HttpClient();
        private static readonly JavaScriptSerializer _json = new JavaScriptSerializer();

        public static int Main(string[] args)
        {
            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | (SecurityProtocolType)768;

            _wsUrl = GetEnvOrDefault("AGIVA_WS_URL", "ws://127.0.0.1:7827");
            _httpUrl = GetEnvOrDefault("RE4_HTTP_URL", "http://localhost:8082/trigger_effect");
            _candidateHttpUrls = BuildCandidateUrls(_httpUrl);
            _token = GetEnvOrDefault("RE4_TOKEN", "agiva_re4_prod_2026");

            _whitelistClient.Timeout = TimeSpan.FromSeconds(10);
            _re4Client.Timeout = TimeSpan.FromSeconds(3);

            Console.Title = "Agiva RE4 Remake Bridge (Zero-Dependency)";
            Console.WriteLine("====================================================");
            Console.WriteLine(" Agiva RE4 Remake Companion Bridge (.NET Standalone)");
            Console.WriteLine(" WS Bridge : " + _wsUrl);
            Console.WriteLine(" RE4 HTTP  : " + _httpUrl);
            Console.WriteLine("====================================================");

            CancellationTokenSource cts = new CancellationTokenSource();
            Console.CancelKeyPress += delegate(object sender, ConsoleCancelEventArgs e) {
                e.Cancel = true;
                cts.Cancel();
            };

            Task heartbeatTask = Task.Run(delegate { return HeartbeatLoopAsync(cts.Token); });
            Task wsTask = Task.Run(delegate { return WebSocketLoopAsync(cts.Token); });

            try
            {
                Task.WaitAll(new Task[] { heartbeatTask, wsTask });
            }
            catch (AggregateException)
            {
            }
            return 0;
        }

        private static string GetEnvOrDefault(string name, string fallback)
        {
            string val = Environment.GetEnvironmentVariable(name);
            if (string.IsNullOrEmpty(val)) return fallback;
            return val.Trim();
        }

        private static string NormalizeUsername(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return "";
            return raw.Replace("@", "").Trim().ToLowerInvariant();
        }

        private static string DecodeWhitelistUrl()
        {
            char[] chars = new char[EncryptedWhitelistUrl.Length];
            for (int i = 0; i < EncryptedWhitelistUrl.Length; i++)
            {
                chars[i] = (char)(EncryptedWhitelistUrl[i] ^ 0x42);
            }
            long unix = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalSeconds;
            return new string(chars) + "?t=" + unix.ToString();
        }

        private static string GetSyncEffectState()
        {
            lock (_stateLock)
            {
                if (_isLocked) return "locked";
                if (_isAuthorized) return "authorized";
                return "waiting";
            }
        }

        private static async Task HeartbeatLoopAsync(CancellationToken ct)
        {
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    await SyncStateToRe4Async(ct);
                }
                catch
                {
                }
                try
                {
                    await Task.Delay(HeartbeatMs, ct);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }
        }

        private static async Task SyncStateToRe4Async(CancellationToken ct)
        {
            string effState;
            string user;
            bool wsConn;
            lock (_stateLock)
            {
                effState = _isLocked ? "locked" : (_isAuthorized ? "authorized" : "waiting");
                user = _lastUsername;
                wsConn = _wsConnected;
            }

            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["command"] = "__agiva_sync";
            payload["effect"] = effState;
            payload["username"] = user;
            payload["ws_connected"] = wsConn;
            await SendToRe4Async(payload, false, ct);
        }

        private static string[] BuildCandidateUrls(string primaryUrl)
        {
            List<string> list = new List<string>();
            list.Add(primaryUrl);
            try
            {
                Uri uri = new Uri(primaryUrl);
                string host = uri.Host.ToLowerInvariant();
                if (host == "localhost" || host == "127.0.0.1" || host == "::1")
                {
                    string scheme = uri.Scheme;
                    string portPart = uri.IsDefaultPort ? "" : (":" + uri.Port.ToString());
                    string pq = uri.PathAndQuery;
                    string[] hosts = new string[] { "localhost", "[::1]", "127.0.0.1" };
                    for (int i = 0; i < hosts.Length; i++)
                    {
                        string cand = scheme + "://" + hosts[i] + portPart + pq;
                        if (!list.Contains(cand))
                        {
                            list.Add(cand);
                        }
                    }
                }
            }
            catch
            {
            }
            return list.ToArray();
        }

        private static async Task<bool> SendToRe4Async(Dictionary<string, object> payload, bool logErrors, CancellationToken ct)
        {
            if (!payload.ContainsKey("command") || payload["command"] == null) payload["command"] = "";
            if (!payload.ContainsKey("effect") || payload["effect"] == null) payload["effect"] = "";
            payload["command"] = payload["command"].ToString();
            payload["effect"] = payload["effect"].ToString();

            string jsonBody = _json.Serialize(payload);

            List<string> tryUrls = new List<string>();
            string cached;
            lock (_stateLock) { cached = _activeHttpUrl; }
            if (!string.IsNullOrEmpty(cached))
            {
                tryUrls.Add(cached);
            }
            for (int i = 0; i < _candidateHttpUrls.Length; i++)
            {
                if (!tryUrls.Contains(_candidateHttpUrls[i]))
                {
                    tryUrls.Add(_candidateHttpUrls[i]);
                }
            }

            Exception lastNonConnErr = null;
            bool hadConnErr = false;

            for (int i = 0; i < tryUrls.Count; i++)
            {
                string targetUrl = tryUrls[i];
                try
                {
                    using (HttpRequestMessage req = new HttpRequestMessage(HttpMethod.Post, targetUrl))
                    {
                        req.Headers.TryAddWithoutValidation("supertoken", _token);
                        req.Content = new StringContent(jsonBody, Encoding.UTF8, "application/json");
                        using (HttpResponseMessage res = await _re4Client.SendAsync(req, ct))
                        {
                            if (!res.IsSuccessStatusCode)
                            {
                                int code = (int)res.StatusCode;
                                bool shouldLog = logErrors;
                                lock (_stateLock)
                                {
                                    if (_lastHttpStatusCode != code)
                                    {
                                        _lastHttpStatusCode = code;
                                        shouldLog = true;
                                    }
                                }
                                if (shouldLog)
                                {
                                    Console.WriteLine("[RE4] HTTP status " + code.ToString() + " from " + targetUrl);
                                }
                                return false;
                            }
                        }
                    }

                    lock (_stateLock)
                    {
                        _activeHttpUrl = targetUrl;
                        _lastHttpStatusCode = 200;
                        if (_re4ConnectedState != 1)
                        {
                            _re4ConnectedState = 1;
                            Console.WriteLine("[RE4] Connected to REFramework HttpBridge (" + targetUrl + ").");
                        }
                    }
                    return true;
                }
                catch (OperationCanceledException)
                {
                    return false;
                }
                catch (Exception ex)
                {
                    bool isConnErr = ex is HttpRequestException || ex.InnerException is WebException;
                    if (isConnErr)
                    {
                        hadConnErr = true;
                        lock (_stateLock)
                        {
                            if (_activeHttpUrl == targetUrl) _activeHttpUrl = null;
                        }
                    }
                    else
                    {
                        lastNonConnErr = ex;
                    }
                }
            }

            if (hadConnErr)
            {
                lock (_stateLock)
                {
                    if (_re4ConnectedState != 0)
                    {
                        _re4ConnectedState = 0;
                        Console.WriteLine("[RE4] Waiting for Resident Evil 4 Remake (HttpBridge :8082 not reachable yet)...");
                    }
                }
            }
            else if (lastNonConnErr != null && logErrors)
            {
                Console.WriteLine("[RE4] HTTP forward error: " + lastNonConnErr.Message);
            }
            return false;
        }

        private static async Task WebSocketLoopAsync(CancellationToken ct)
        {
            while (!ct.IsCancellationRequested)
            {
                ClientWebSocket ws = null;
                try
                {
                    ws = new ClientWebSocket();
                    await ws.ConnectAsync(new Uri(_wsUrl), ct);

                    lock (_stateLock) { _wsConnected = true; }
                    Console.WriteLine("[WS] Connected to Agiva-Mod (" + _wsUrl + "). Sending handshake...");

                    Dictionary<string, object> hello = new Dictionary<string, object>();
                    hello["type"] = "hello";
                    hello["client"] = "game-mod";
                    hello["gameId"] = GameId;
                    byte[] helloBytes = Encoding.UTF8.GetBytes(_json.Serialize(hello));
                    await ws.SendAsync(new ArraySegment<byte>(helloBytes), WebSocketMessageType.Text, true, ct);

                    await SyncStateToRe4Async(ct);

                    byte[] buffer = new byte[16384];
                    MemoryStream ms = new MemoryStream();
                    while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
                    {
                        WebSocketReceiveResult result = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), ct);
                        if (result.MessageType == WebSocketMessageType.Close)
                        {
                            break;
                        }
                        ms.Write(buffer, 0, result.Count);
                        if (result.EndOfMessage)
                        {
                            string text = Encoding.UTF8.GetString(ms.ToArray());
                            ms.SetLength(0);
                            await HandleWsMessageAsync(text, ct);
                        }
                    }
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                catch
                {
                    // Reconnect silently when Agiva-Mod is not running yet
                }
                finally
                {
                    bool wasConn;
                    lock (_stateLock)
                    {
                        wasConn = _wsConnected;
                        _wsConnected = false;
                    }
                    if (wasConn)
                    {
                        Console.WriteLine("[WS] Disconnected from Agiva-Mod. Reconnecting in 3s...");
                    }
                    if (ws != null)
                    {
                        try { ws.Dispose(); } catch { }
                    }
                }

                try { await SyncStateToRe4Async(ct); } catch { }

                try
                {
                    await Task.Delay(ReconnectMs, ct);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }
        }

        private static async Task HandleWsMessageAsync(string text, CancellationToken ct)
        {
            Dictionary<string, object> msg = null;
            try
            {
                msg = _json.Deserialize<Dictionary<string, object>>(text);
            }
            catch
            {
                return;
            }
            if (msg == null || !msg.ContainsKey("type")) return;

            string msgType = Convert.ToString(msg["type"]);
            if (msgType == "welcome")
            {
                string welcomeText = msg.ContainsKey("message") ? Convert.ToString(msg["message"]) : "connected";
                string activeGame = msg.ContainsKey("activeGameId") ? Convert.ToString(msg["activeGameId"]) : "none";
                Console.WriteLine("[WS] Welcome: " + welcomeText + " (activeGameId=" + activeGame + ")");
            }
            else if (msgType == "auth")
            {
                string username = msg.ContainsKey("username") ? Convert.ToString(msg["username"]) : "";
                await HandleAuthAsync(username, ct);
            }
            else if (msgType == "effect")
            {
                await HandleEffectAsync(msg, ct);
            }
        }

        private static async Task HandleAuthAsync(string rawUsername, CancellationToken ct)
        {
            string clean = NormalizeUsername(rawUsername);
            long seq;
            lock (_stateLock)
            {
                _authSeq++;
                seq = _authSeq;
                _lastUsername = clean;
                if (string.IsNullOrEmpty(clean))
                {
                    _isAuthorized = false;
                    _isLocked = false;
                }
            }

            if (string.IsNullOrEmpty(clean))
            {
                Console.WriteLine("[Auth] Username cleared -> waiting for TikTok login.");
                await SyncStateToRe4Async(ct);
                return;
            }

            Console.WriteLine("[Auth] Verifying @" + clean + " against remote whitelist...");
            try
            {
                string url = DecodeWhitelistUrl();
                string content = await _whitelistClient.GetStringAsync(url);

                bool stillLatest;
                lock (_stateLock) { stillLatest = (seq == _authSeq); }
                if (!stillLatest) return;

                HashSet<string> entries = new HashSet<string>();
                string[] lines = content.Split(new char[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
                for (int i = 0; i < lines.Length; i++)
                {
                    string entry = NormalizeUsername(lines[i]);
                    if (!string.IsNullOrEmpty(entry))
                    {
                        entries.Add(entry);
                    }
                }

                bool matched = entries.Contains(clean);
                lock (_stateLock)
                {
                    _isAuthorized = matched;
                    _isLocked = !matched;
                }

                if (matched)
                {
                    Console.WriteLine("[Auth] Account @" + clean + " VERIFIED via remote whitelist.");
                }
                else
                {
                    Console.WriteLine("[Auth] UNREGISTERED ACCOUNT @" + clean + "! Mod & gameplay LOCKED. Hubungi @mameboii di TikTok.");
                }
            }
            catch (Exception ex)
            {
                lock (_stateLock)
                {
                    if (seq != _authSeq) return;
                    _isAuthorized = false;
                    _isLocked = true;
                }
                Console.WriteLine("[Auth] Whitelist check failed (" + ex.Message + "). Fail-secure LOCK active. Hubungi @mameboii di TikTok.");
            }

            await SyncStateToRe4Async(ct);
        }

        private static async Task HandleEffectAsync(Dictionary<string, object> msg, CancellationToken ct)
        {
            bool allowed;
            string currentUser;
            lock (_stateLock)
            {
                allowed = _isAuthorized && !_isLocked;
                currentUser = _lastUsername;
            }

            string effectId = msg.ContainsKey("effectId") ? Convert.ToString(msg["effectId"]).Trim() : "";
            if (!allowed)
            {
                Console.WriteLine("[Effect] Dropped '" + effectId + "' (not authorized; user='" + (string.IsNullOrEmpty(currentUser) ? "none" : currentUser) + "').");
                return;
            }
            if (string.IsNullOrEmpty(effectId)) return;

            int coins = 1;
            try
            {
                object rawCoins = null;
                if (msg.ContainsKey("data") && msg["data"] is Dictionary<string, object>)
                {
                    Dictionary<string, object> dataDict = (Dictionary<string, object>)msg["data"];
                    if (dataDict.ContainsKey("coins")) rawCoins = dataDict["coins"];
                }
                if (rawCoins == null && msg.ContainsKey("coins"))
                {
                    rawCoins = msg["coins"];
                }
                if (rawCoins != null)
                {
                    int parsed = Convert.ToInt32(rawCoins);
                    if (parsed >= 1) coins = parsed;
                }
            }
            catch
            {
                coins = 1;
            }

            string user = msg.ContainsKey("user") && msg["user"] != null ? Convert.ToString(msg["user"]) : "Viewer";
            string label = msg.ContainsKey("label") && msg["label"] != null ? Convert.ToString(msg["label"]) : effectId;

            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["command"] = effectId;
            payload["effect"] = coins.ToString();
            payload["username"] = user;
            payload["coins"] = coins;
            payload["label"] = label;

            bool ok = await SendToRe4Async(payload, true, ct);
            if (ok)
            {
                Console.WriteLine("[Effect] -> RE4: " + effectId + " (user=@" + user + ", coins=" + coins.ToString() + ")");
            }
        }
    }
}
