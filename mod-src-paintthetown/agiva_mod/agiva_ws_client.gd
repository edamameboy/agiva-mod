extends Node

signal connected_changed(connected: bool)
signal welcome_received(active_game_id: String)
signal auth_received(username: String)
signal effect_received(effect_id: String, user: String, label: String, coins: int, data: Dictionary, params: Dictionary)

const DEFAULT_URL := "ws://127.0.0.1:7827"
const GAME_ID := "PaintTheTown"
const RECONNECT_DELAY := 3.0

var ws_url: String = DEFAULT_URL
var is_connected_to_bridge: bool = false
var connected_user: String = ""

var _peer: WebSocketPeer = null
var _should_run: bool = false
var _reconnect_timer: float = 0.0
var _sent_hello: bool = false
var _logged_waiting: bool = false


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS


func start(url: String = DEFAULT_URL) -> void:
	ws_url = url.strip_edges()
	if ws_url.is_empty():
		ws_url = DEFAULT_URL
	_should_run = true
	_reconnect_timer = 0.0
	_connect_now()


func stop() -> void:
	_should_run = false
	_close_peer()


func send_game_event(event_name: String, delta: int, wins: int, target: int) -> void:
	if _peer == null or _peer.get_ready_state() != WebSocketPeer.STATE_OPEN:
		return
	var payload := {
		"type": "game_event",
		"gameId": GAME_ID,
		"event": event_name,
		"delta": delta,
		"wins": wins,
		"target": target,
	}
	_peer.send_text(JSON.stringify(payload))


func _connect_now() -> void:
	_close_peer()
	_peer = WebSocketPeer.new()
	_sent_hello = false
	var err := _peer.connect_to_url(ws_url)
	if err != OK:
		if not _logged_waiting:
			push_warning("[AgivaWS] Waiting for Agiva Mod Bridge (%s): err=%d" % [ws_url, err])
			_logged_waiting = true
		_peer = null
		_reconnect_timer = RECONNECT_DELAY


func _close_peer() -> void:
	if _peer != null:
		if _peer.get_ready_state() == WebSocketPeer.STATE_OPEN:
			_peer.close(1000, "bye")
		_peer = null
	if is_connected_to_bridge:
		is_connected_to_bridge = false
		connected_changed.emit(false)


func _process(delta: float) -> void:
	if not _should_run:
		return

	if _peer == null:
		_reconnect_timer -= delta
		if _reconnect_timer <= 0.0:
			_connect_now()
		return

	_peer.poll()
	var state := _peer.get_ready_state()

	if state == WebSocketPeer.STATE_OPEN:
		if not _sent_hello:
			_sent_hello = true
			_logged_waiting = false
			is_connected_to_bridge = true
			connected_changed.emit(true)
			var hello := {
				"type": "hello",
				"client": "game-mod",
				"gameId": GAME_ID,
			}
			_peer.send_text(JSON.stringify(hello))
			print("[AgivaWS] Connected to Agiva Mod Bridge at %s" % ws_url)

		while _peer.get_available_packet_count() > 0:
			var raw := _peer.get_packet().get_string_from_utf8()
			_handle_raw_message(raw)
	elif state == WebSocketPeer.STATE_CLOSED:
		if is_connected_to_bridge:
			print("[AgivaWS] Disconnected from Agiva Mod Bridge")
		_close_peer()
		_reconnect_timer = RECONNECT_DELAY


func _handle_raw_message(raw: String) -> void:
	var parsed: Variant = JSON.parse_string(raw)
	if typeof(parsed) != TYPE_DICTIONARY:
		return
	var msg: Dictionary = parsed
	var msg_type := str(msg.get("type", ""))

	if msg_type == "welcome":
		var active_game := str(msg.get("activeGameId", ""))
		welcome_received.emit(active_game)
		return

	if msg_type == "auth":
		connected_user = str(msg.get("username", ""))
		auth_received.emit(connected_user)
		return

	if msg_type != "effect":
		return

	var effect_id := str(msg.get("effectId", ""))
	if effect_id.is_empty():
		return
	var user := str(msg.get("user", "Viewer"))
	var label := str(msg.get("label", effect_id))
	if label.is_empty():
		label = effect_id

	var data: Dictionary = {}
	if typeof(msg.get("data")) == TYPE_DICTIONARY:
		data = msg["data"]
	var params: Dictionary = {}
	if typeof(data.get("params")) == TYPE_DICTIONARY:
		params = data["params"]

	var coins := 1
	if data.has("coins"):
		coins = maxi(1, int(data["coins"]))
	elif msg.has("coins"):
		coins = maxi(1, int(msg["coins"]))

	effect_received.emit(effect_id, user, label, coins, data, params)
