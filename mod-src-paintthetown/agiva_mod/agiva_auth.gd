extends Node

signal auth_changed(is_authorized: bool, username: String, is_locked: bool)

# Same XOR 0x42 remote server whitelist URL used by AgivaBallPickerMod
const ENCRYPTED_URL := [
	0x2A, 0x36, 0x36, 0x32, 0x31, 0x78, 0x6D, 0x6D, 0x30, 0x23, 0x35, 0x6C, 0x25, 0x2B, 0x36, 0x2A,
	0x37, 0x20, 0x37, 0x31, 0x27, 0x30, 0x21, 0x2D, 0x2C, 0x36, 0x27, 0x2C, 0x36, 0x6C, 0x21, 0x2D,
	0x2F, 0x6D, 0x27, 0x26, 0x23, 0x2F, 0x23, 0x2F, 0x27, 0x20, 0x2D, 0x3B, 0x6D, 0x23, 0x25, 0x2B,
	0x34, 0x23, 0x6F, 0x2F, 0x2D, 0x26, 0x6D, 0x2F, 0x23, 0x2B, 0x2C, 0x6D, 0x35, 0x2A, 0x2B, 0x36,
	0x27, 0x2E, 0x2B, 0x31, 0x36, 0x6C, 0x36, 0x3A, 0x36
]

var is_authorized: bool = false
var has_checked: bool = false
var last_checked_username: String = ""

var _http: HTTPRequest = null
var _pending_user: String = ""
var _whitelist: Dictionary = {}


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	_http = HTTPRequest.new()
	_http.timeout = 10.0
	add_child(_http)
	_http.request_completed.connect(_on_request_completed)


func is_locked_by_unauthorized() -> bool:
	return has_checked and (not is_authorized) and (not last_checked_username.is_empty())


func _get_remote_url() -> String:
	var s := ""
	for b in ENCRYPTED_URL:
		s += char(int(b) ^ 0x42)
	return "%s?t=%d" % [s, int(Time.get_unix_time_from_system())]


func check_authorization(username: String) -> void:
	var clean := username.replace("@", "").strip_edges().to_lower()
	last_checked_username = clean

	if clean.is_empty():
		is_authorized = false
		has_checked = false
		_unlock_gameplay()
		auth_changed.emit(false, "", false)
		return

	_pending_user = clean
	if _http.get_http_client_status() != HTTPClient.STATUS_DISCONNECTED:
		_http.cancel_request()

	var err := _http.request(_get_remote_url())
	if err != OK:
		push_warning("[AgivaAuth] Failed to start whitelist HTTP request: %d" % err)
		has_checked = true
		is_authorized = false
		_enforce_lock()
		auth_changed.emit(false, clean, is_locked_by_unauthorized())


func _on_request_completed(result: int, response_code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	var clean := _pending_user
	if clean != last_checked_username:
		return

	if result != HTTPRequest.RESULT_SUCCESS or response_code < 200 or response_code >= 300:
		push_warning("[AgivaAuth] Whitelist fetch failed (result=%d, code=%d)" % [result, response_code])
		has_checked = true
		is_authorized = false
		_enforce_lock()
		auth_changed.emit(false, clean, is_locked_by_unauthorized())
		return

	var content := body.get_string_from_utf8()
	_whitelist.clear()
	for line in content.split("\n", false):
		var entry := line.replace("\r", "").replace("@", "").strip_edges().to_lower()
		if not entry.is_empty():
			_whitelist[entry] = true

	has_checked = true
	is_authorized = _whitelist.has(clean)

	if is_authorized:
		print("[AgivaAuth] Account '@%s' verified via server whitelist." % clean)
		_unlock_gameplay()
	else:
		push_warning("[AgivaAuth] UNREGISTERED ACCOUNT '@%s'! Gameplay & Mod locked." % clean)
		_enforce_lock()

	auth_changed.emit(is_authorized, clean, is_locked_by_unauthorized())


func _enforce_lock() -> void:
	if not is_locked_by_unauthorized():
		return
	var tree := get_tree()
	if tree != null:
		tree.paused = true
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE


func _unlock_gameplay() -> void:
	var tree := get_tree()
	if tree != null and tree.paused:
		# Only unpause if no menu/shop is open
		var shop := tree.get_first_node_in_group("loja")
		var pause_open := false
		var jogo := tree.get_first_node_in_group("jogo")
		if jogo != null and jogo.get("_state") == "pausa":
			pause_open = true
		if not pause_open and (shop == null or not shop.get("is_open")):
			tree.paused = false
