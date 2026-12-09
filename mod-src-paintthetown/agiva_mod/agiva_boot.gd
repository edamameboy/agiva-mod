extends Node

var ws_client: Node = null
var auth: Node = null
var overlay: Node = null
var still_painter: Node = null
var win_manager: Node = null
var effects: Node = null

var _base_dir: String = ""


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	_base_dir = _resolve_base_dir()
	print("[AgivaPaintMod] Initializing from %s" % _base_dir)

	ws_client = _load_child("agiva_ws_client.gd", "AgivaWsClient")
	auth = _load_child("agiva_auth.gd", "AgivaAuth")
	overlay = _load_child("agiva_overlay.gd", "AgivaOverlay")
	still_painter = _load_child("still_camera_painter.gd", "StillCameraPainter")
	win_manager = _load_child("district_win_manager.gd", "DistrictWinManager")
	effects = _load_child("paint_town_effects.gd", "PaintTownEffects")

	if still_painter != null:
		still_painter.set("overlay", overlay)
	if win_manager != null:
		win_manager.set("ws_client", ws_client)
		win_manager.set("overlay", overlay)
		win_manager.set("still_painter", still_painter)
	if effects != null:
		effects.set("overlay", overlay)
		effects.set("still_painter", still_painter)
		effects.set("win_manager", win_manager)

	if ws_client != null:
		ws_client.connect("connected_changed", _on_ws_connected_changed)
		ws_client.connect("welcome_received", _on_welcome_received)
		ws_client.connect("auth_received", _on_auth_received)
		ws_client.connect("effect_received", _on_effect_received)
		ws_client.call("start", "ws://127.0.0.1:7827")

	if auth != null:
		auth.connect("auth_changed", _on_auth_changed)

	print("[AgivaPaintMod] BOOT_OK")
	for arg in OS.get_cmdline_user_args() + OS.get_cmdline_args():
		if arg == "--agiva-probe":
			get_tree().create_timer(1.2).timeout.connect(func(): get_tree().quit(0))
			break


func _resolve_base_dir() -> String:
	var exe_dir := OS.get_executable_path().get_base_dir().path_join("agiva_mod")
	if FileAccess.file_exists(exe_dir.path_join("agiva_ws_client.gd")):
		return exe_dir
	return "res://agiva_mod"


func _load_child(file_name: String, node_name: String) -> Node:
	var full_path := _base_dir.path_join(file_name)
	var src := FileAccess.get_file_as_string(full_path)
	if src.is_empty():
		push_error("[AgivaPaintMod] Missing script: %s" % full_path)
		return null
	var script := GDScript.new()
	script.source_code = src
	var err := script.reload()
	if err != OK:
		push_error("[AgivaPaintMod] Failed to compile %s (err=%d)" % [full_path, err])
		return null
	var inst: Variant = script.new()
	if not (inst is Node):
		push_error("[AgivaPaintMod] Script is not a Node: %s" % full_path)
		return null
	var node := inst as Node
	node.name = node_name
	add_child(node)
	return node


func _on_ws_connected_changed(connected: bool) -> void:
	if overlay != null:
		overlay.call("set_ws_connected", connected)


func _on_welcome_received(_active_game_id: String) -> void:
	if overlay != null:
		overlay.call("show_toast", "", "Agiva Mod Terhubung!", 3.0)


func _on_auth_received(username: String) -> void:
	if auth != null:
		auth.call("check_authorization", username)


func _on_auth_changed(is_authorized: bool, username: String, is_locked: bool) -> void:
	if overlay != null:
		overlay.call("set_auth_lock", is_locked, username)
		if is_authorized and not username.is_empty():
			overlay.call("show_toast", "", "Akun Terverifikasi -> @%s" % username, 3.5)


func _on_effect_received(effect_id: String, user: String, label: String, coins: int, data: Dictionary, params: Dictionary) -> void:
	if auth == null or not bool(auth.get("is_authorized")):
		push_warning("[AgivaAuth] Unauthorized TikTok account! Effect '%s' dropped." % effect_id)
		if auth != null and not bool(auth.get("has_checked")) and overlay != null:
			overlay.call("show_toast", "Security", "Hubungkan Akun TikTok Terdaftar Dulu!", 3.0)
		return

	if effects != null:
		effects.call("execute", effect_id, user, label, coins, data, params)
