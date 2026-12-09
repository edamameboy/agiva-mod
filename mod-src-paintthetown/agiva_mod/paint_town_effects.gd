extends Node

const PROJ_SCENE_PATH := "res://scenes/jogador/projetil.tscn"
const SPLAT_SCENE_PATH := "res://scenes/fx/respingo.tscn"

const ALL_TOOL_IDS := ["pincel", "rolo", "rolo_largo", "spray", "spray_turbo", "paintball", "balde", "canhao", "jato"]
const TOOL_DISPLAY_NAMES := {
	"pincel": "Brush",
	"rolo": "Roller",
	"rolo_largo": "Wide Roller",
	"spray": "Spray Gun",
	"spray_turbo": "Turbo Spray",
	"paintball": "Paintball",
	"balde": "Paint Bucket",
	"canhao": "Paint Cannon",
	"jato": "Rainbow Jet",
}

const GACHA_POOL := [
	{"id": "unpaint_nearby", "label": "Hapus Cat Sekitar!"},
	{"id": "partial_unpaint", "label": "Hapus Cat Objek (-20%)"},
	{"id": "paint_bomb", "label": "Bom Cat Massal"},
	{"id": "paint_rain", "label": "Hujan Bola Cat"},
	{"id": "complete_nearby_object", "label": "Cat Instan 1 Objek"},
	{"id": "empty_paint_tank", "label": "Kurangi Cat (-10%)"},
	{"id": "refill_paint_tank", "label": "Tambah Cat (+10%)"},
	{"id": "infinite_paint_buff", "label": "Cat Unlimited (15s)"},
	{"id": "downgrade_to_brush", "label": "Paksa Kuas Kecil (12s)"},
	{"id": "trial_rainbow_jet", "label": "Pinjam Rainbow Jet (5s)"},
	{"id": "random_tool", "label": "Ubah Alat Acak"},
	{"id": "brush_jitter", "label": "Senggol Kuas / Gemetar"},
	{"id": "drone_turbo_swarm", "label": "Bonus +3 Drone (5s)"},
	{"id": "drone_shutdown", "label": "Drone Mogok (10s)"},
	{"id": "add_coins", "label": "Bonus +500 Koin"},
	{"id": "tax_coins", "label": "Pajak Kota (-300 Koin)"},
	{"id": "speed_boost", "label": "Turbo Speed (10s)"},
	{"id": "slow_curse", "label": "Kaki Kena Lem (8s)"},
	{"id": "auto_jump", "label": "Auto Jump (8s)"},
	{"id": "single_hop", "label": "Lompat Kejut 1x"},
	{"id": "super_launch", "label": "Terbang ke Langit!"},
	{"id": "jetpack_overdrive", "label": "Jetpack Gratis (15s)"},
	{"id": "random_teleport", "label": "Teleport Acak"},
	{"id": "screen_blackout", "label": "Layar Gelap (4s)"},
	{"id": "dizzy_camera", "label": "Kamera Mabuk Cat (6s)"},
	{"id": "sky_disco", "label": "Langit Disko (12s)"},
]

var overlay: Node = null
var still_painter: Node = null
var win_manager: Node = null

var _proj_scene: PackedScene = null
var _splat_scene: PackedScene = null

# Active timed states
var _speed_timer: float = 0.0
var _saved_walk_speed: float = -1.0
var _saved_sprint_speed: float = -1.0

var _auto_jump_timer: float = 0.0
var _next_jump_at: float = 0.0

var _inf_paint_timer: float = 0.0
var _saved_inf_paint: bool = false

var _tool_lock_timer: float = 0.0
var _locked_tool_id: String = ""
var _saved_tool_id: String = ""
var _granted_temp_tool: String = ""
var _tool_lock_label: String = ""
var _random_unowned_tool: String = ""
var _connected_gs: Node = null
var _saved_pincel_half_a: float = -1.0
var _saved_pincel_half_b: float = -1.0

var _drone_swarm_timer: float = 0.0
var _saved_drone_ranks: Dictionary = {}

var _drone_off_timer: float = 0.0

var _jetpack_timer: float = 0.0
var _saved_jetpack_ability: bool = false

var _freeze_timer: float = 0.0

var _dizzy_timer: float = 0.0
var _saved_fov: float = -1.0

var _gray_timer: float = 0.0
var _saved_gray_vision: bool = false

var _sky_disco_timer: float = 0.0
var _sky_hue: float = 0.0

# Gacha queue
var _gacha_queue: Array[Dictionary] = []
var _gacha_running: bool = false


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_PAUSABLE
	_proj_scene = load(PROJ_SCENE_PATH) as PackedScene
	_splat_scene = load(SPLAT_SCENE_PATH) as PackedScene
	_bind_gs_signals()


func _bind_gs_signals() -> void:
	var gs := _get_gs()
	if gs == null or gs == _connected_gs:
		return
	_connected_gs = gs
	if not gs.is_connected("tool_changed", _on_gs_tool_changed):
		gs.connect("tool_changed", _on_gs_tool_changed)


func _on_gs_tool_changed(new_tool_id: String) -> void:
	if not _random_unowned_tool.is_empty() and new_tool_id != _random_unowned_tool:
		var old_tmp := _random_unowned_tool
		_random_unowned_tool = ""
		var gs := _get_gs()
		if gs != null:
			gs.call("grant", old_tmp, 0)


func _get_gs() -> Node:
	return get_node_or_null("/root/GameState")


func _get_sfx() -> Node:
	return get_node_or_null("/root/Sfx")


func _get_player() -> Node3D:
	var tree := get_tree()
	if tree == null:
		return null
	return tree.get_first_node_in_group("jogador") as Node3D


func _process(delta: float) -> void:
	var player := _get_player()
	var gs := _get_gs()

	# 1. Speed boost / slow curse restore
	if _speed_timer > 0.0:
		_speed_timer -= delta
		if overlay != null:
			var label := "Turbo Speed" if (_saved_walk_speed > 0.0 and player != null and float(player.get("walk_speed")) > _saved_walk_speed) else "Kaki Kena Lem"
			overlay.call("set_buff_timer", "speed", label, _speed_timer)
		if _speed_timer <= 0.0:
			if player != null and is_instance_valid(player) and _saved_walk_speed > 0.0:
				player.set("walk_speed", _saved_walk_speed)
				player.set("sprint_speed", _saved_sprint_speed)
			_saved_walk_speed = -1.0
			_saved_sprint_speed = -1.0

	# 2. Auto Jump
	if _auto_jump_timer > 0.0:
		_auto_jump_timer -= delta
		if overlay != null:
			overlay.call("set_buff_timer", "auto_jump", "Auto Jump", _auto_jump_timer)
		if _auto_jump_timer > 0.0 and player != null and is_instance_valid(player):
			_next_jump_at -= delta
			if _next_jump_at <= 0.0 and player is CharacterBody3D and (player as CharacterBody3D).is_on_floor():
				var vel: Vector3 = player.get("velocity")
				vel.y = float(player.get("jump_velocity")) * 1.35
				player.set("velocity", vel)
				_next_jump_at = 0.16

	# 3. Infinite Paint
	if _inf_paint_timer > 0.0:
		_inf_paint_timer -= delta
		if overlay != null:
			overlay.call("set_buff_timer", "inf_paint", "Cat Unlimited", _inf_paint_timer)
		if _inf_paint_timer <= 0.0 and gs != null:
			gs.set("infinite_paint", _saved_inf_paint)

	# 4. Tool lock / Trial tool / Random tool
	if _tool_lock_timer > 0.0:
		_tool_lock_timer -= delta
		if gs != null and not _locked_tool_id.is_empty():
			if str(gs.get("tool_id")) != _locked_tool_id:
				gs.call("select_tool", _locked_tool_id)
		if overlay != null:
			var tlabel := _tool_lock_label if not _tool_lock_label.is_empty() else ("Kuas Kecil (30%)" if _locked_tool_id == "pincel" else ("Trial: " + _locked_tool_id.capitalize()))
			overlay.call("set_buff_timer", "tool_lock", tlabel, _tool_lock_timer)
		if _tool_lock_timer <= 0.0:
			_clear_temp_tool_lock()

	# 5. Drone Swarm
	if _drone_swarm_timer > 0.0:
		_drone_swarm_timer -= delta
		if overlay != null:
			overlay.call("set_buff_timer", "drone_swarm", "Pasukan Drone", _drone_swarm_timer)
		if _drone_swarm_timer <= 0.0:
			_restore_drone_swarm()

	# 6. Drone Shutdown (continuously overrides all drones while active)
	if _drone_off_timer > 0.0:
		_drone_off_timer -= delta
		if overlay != null:
			overlay.call("set_buff_timer", "drone_off", "Drone Mogok", _drone_off_timer)
		if player != null and is_instance_valid(player):
			var crew := player.get("drones")
			if crew != null:
				for d in crew.get("_list"):
					if is_instance_valid(d):
						(d as Node).set_physics_process(_drone_off_timer <= 0.0)

	# 7. Jetpack Overdrive
	if _jetpack_timer > 0.0:
		_jetpack_timer -= delta
		if overlay != null:
			overlay.call("set_buff_timer", "jetpack", "Jetpack Gratis", _jetpack_timer)
		if _jetpack_timer > 0.0 and player != null and is_instance_valid(player):
			player.set("_fuel", 99.0)
		elif _jetpack_timer <= 0.0 and gs != null:
			var abilities: Dictionary = gs.get("abilities")
			if not _saved_jetpack_ability:
				abilities.erase("jetpack")

	# 8. Freeze Player
	if _freeze_timer > 0.0:
		_freeze_timer -= delta
		if overlay != null:
			overlay.call("set_buff_timer", "freeze", "Beku", _freeze_timer)
		if _freeze_timer <= 0.0 and player != null and is_instance_valid(player):
			player.call("set_controls", true)

	# 9. Dizzy Camera
	if _dizzy_timer > 0.0:
		_dizzy_timer -= delta
		if overlay != null:
			overlay.call("set_buff_timer", "dizzy", "Mabuk Cat", _dizzy_timer)
		if player != null and is_instance_valid(player):
			var cam := player.get("camera") as Camera3D
			if _dizzy_timer > 0.0:
				player.rotate_y(deg_to_rad(185.0) * delta)
				var head := player.get("head") as Node3D
				if head != null:
					head.rotation.x = sin(Time.get_ticks_msec() * 0.008) * 0.35
				if cam != null:
					if _saved_fov < 0.0:
						_saved_fov = cam.fov
					cam.fov = clampf(_saved_fov + sin(Time.get_ticks_msec() * 0.007) * 20.0, 42.0, 108.0)
			else:
				if cam != null and _saved_fov > 0.0:
					cam.fov = _saved_fov
				_saved_fov = -1.0

	# 10. Force Gray Vision
	if _gray_timer > 0.0:
		_gray_timer -= delta
		if overlay != null:
			overlay.call("set_buff_timer", "gray", "Dunia Abu-Abu", _gray_timer)
		if _gray_timer <= 0.0 and gs != null:
			gs.set("gray_vision", _saved_gray_vision)
			gs.get("gray_vision_changed").emit(_saved_gray_vision)

	# 11. Sky Disco
	if _sky_disco_timer > 0.0:
		_sky_disco_timer -= delta
		if overlay != null:
			overlay.call("set_buff_timer", "sky_disco", "Langit Disko", _sky_disco_timer)
		_sky_hue = fmod(_sky_hue + delta * 0.45, 1.0)
		var sky := _find_sky_controller()
		if sky != null:
			if _sky_disco_timer > 0.0:
				sky.set("forced", true)
				var mat := sky.get("_sky") as ProceduralSkyMaterial
				if mat != null:
					var c1 := Color.from_hsv(_sky_hue, 0.78, 0.92)
					var c2 := Color.from_hsv(fmod(_sky_hue + 0.35, 1.0), 0.75, 0.85)
					mat.sky_top_color = c1
					mat.sky_horizon_color = c2
					mat.ground_horizon_color = c2
				var sun := sky.get("sun") as DirectionalLight3D
				if sun != null:
					sun.light_color = Color.from_hsv(fmod(_sky_hue + 0.5, 1.0), 0.55, 1.0)
			else:
				sky.set("forced", false)


func _find_sky_controller() -> Node:
	var tree := get_tree()
	if tree == null:
		return null
	var jogo := tree.get_first_node_in_group("jogo")
	if jogo != null:
		var s := jogo.get("sky")
		if is_instance_valid(s):
			return s
	return null


func execute(effect_id: String, user: String, label: String, coins: int = 1, data: Dictionary = {}, params: Dictionary = {}) -> void:
	if effect_id.is_empty() or effect_id == "__none__":
		return

	# Check gameplay availability for world/player effects
	var gs := _get_gs()
	var is_system_or_win := effect_id in ["win_add", "win_sub", "win_target_add", "win_target_sub", "win_reset", "reset_progress", "force_close"]
	if not is_system_or_win and (gs == null or not bool(gs.get("playing"))):
		if overlay != null:
			overlay.call("show_toast", user, "%s (Menunggu masuk kota...)" % label, 2.5)
		return

	if effect_id == "gacha":
		_enqueue_gacha(user, coins, data)
		return

	if not is_system_or_win and overlay != null and not effect_id.begins_with("win_"):
		overlay.call("show_toast", user, label, 3.2)

	match effect_id:
		# === WORLD ===
		"unpaint_nearby":
			var cnt := int(params.get("count", clampi(coins, 1, 8)))
			_do_unpaint_nearby(cnt)
		"partial_unpaint":
			_do_partial_unpaint(float(params.get("percent", 0.20)))
		"unpaint_district":
			_do_unpaint_district()
		"paint_bomb":
			var rad := float(params.get("radius", clampf(7.0 + float(coins) * 0.25, 7.0, 20.0)))
			_do_paint_bomb(rad)
		"paint_rain":
			var pcnt := int(params.get("count", clampi(6 + coins, 8, 36)))
			_do_paint_rain(pcnt)
		"complete_nearby_object":
			_do_complete_nearby()
		"complete_current_district":
			if win_manager != null:
				var cur := str(win_manager.call("get_active_district_id"))
				win_manager.call("complete_district_now", cur)
		"unlock_next_gate":
			_do_unlock_next_gate()

		# === PAINT / TOOLS / DRONES ===
		"empty_paint_tank":
			_do_adjust_tank(-float(params.get("percent", 0.10)))
		"refill_paint_tank":
			_do_adjust_tank(float(params.get("percent", 0.10)))
		"infinite_paint_buff":
			if gs != null:
				if _inf_paint_timer <= 0.0:
					_saved_inf_paint = bool(gs.get("infinite_paint"))
				gs.set("infinite_paint", true)
				_inf_paint_timer = 15.0
		"downgrade_to_brush":
			_clear_temp_tool_lock()
			_shrink_pincel_radius(0.30)
			_do_lock_tool("pincel", 12.0, false, "Kuas Kecil (-70%)")
		"trial_cannon":
			_clear_temp_tool_lock()
			_do_lock_tool("canhao", 5.0, true, "Meriam Cat")
		"trial_rainbow_jet":
			_clear_temp_tool_lock()
			_do_lock_tool("jato", 5.0, true, "Rainbow Jet")
		"random_tool":
			_do_random_tool(user)
		"brush_jitter":
			if still_painter != null:
				still_painter.call("apply_brush_jitter", float(params.get("strength", 95.0)))
			_play_sfx("pulo")
		"drone_turbo_swarm":
			_do_drone_swarm(3, 5.0)
		"drone_shutdown":
			_do_drone_shutdown(10.0)

		# === ECONOMY ===
		"add_coins":
			var amt := int(params.get("amount", 500))
			if gs != null:
				gs.set("coins_f", float(gs.get("coins_f")) + float(amt))
				gs.get("coins_changed").emit(int(gs.call("coins")))
				_play_sfx("plim")
		"tax_coins":
			var tax := int(params.get("amount", 300))
			if gs != null:
				gs.set("coins_f", maxf(0.0, float(gs.get("coins_f")) - float(tax)))
				gs.get("coins_changed").emit(int(gs.call("coins")))
				_play_sfx("negado")
		"combo_surge":
			if gs != null:
				gs.set("combo", int(gs.get("combo")) + 5)
				gs.set("_combo_t", float((gs.get("stats") as Dictionary).get("time", 0.0)) + 4.0)
				_play_sfx("plim")
		"strip_random_upgrade":
			_do_strip_random_upgrade()

		# === PLAYER ===
		"speed_boost":
			_do_speed_mult(2.2, 10.0)
		"slow_curse":
			_do_speed_mult(0.35, 8.0)
		"auto_jump":
			_auto_jump_timer = 8.0
			_next_jump_at = 0.0
		"single_hop":
			_do_single_hop()
		"super_launch":
			_do_super_launch(float(params.get("forceY", 32.0)))
		"jetpack_overdrive":
			_do_jetpack_overdrive(15.0)
		"random_teleport":
			_do_random_teleport()
		"teleport_home":
			if win_manager != null:
				win_manager.call("teleport_to_district", "sua_rua")
		"freeze_player":
			_do_freeze_player(4.0)

		# === VISUAL ===
		"screen_blackout":
			if overlay != null:
				overlay.call("trigger_blackout", 4.0)
		"dizzy_camera":
			if still_painter != null and bool(still_painter.get("is_painting_mode")):
				still_painter.call("exit_painting_mode")
			_dizzy_timer = 6.0
			var p := _get_player()
			if p != null:
				p.call("add_trauma", 0.75)
		"force_gray_vision":
			if gs != null:
				if _gray_timer <= 0.0:
					_saved_gray_vision = bool(gs.get("gray_vision"))
				gs.set("gray_vision", true)
				gs.get("gray_vision_changed").emit(true)
				_gray_timer = 10.0
		"sky_disco":
			_sky_disco_timer = 12.0

		# === SPECIAL & SYSTEM ===
		"win_add":
			if win_manager != null:
				win_manager.call("trigger_win_add", user)
		"win_sub":
			if win_manager != null:
				win_manager.call("trigger_win_sub", user)
		"win_target_add":
			if win_manager != null:
				win_manager.call("trigger_win_target", 1, user)
		"win_target_sub":
			if win_manager != null:
				win_manager.call("trigger_win_target", -1, user)
		"win_reset":
			if win_manager != null:
				win_manager.call("trigger_reset_to_first_district", user, false)
		"reset_progress":
			if win_manager != null:
				win_manager.call("trigger_reset_to_first_district", user, true)
		"force_close":
			_do_force_close_and_relaunch()


func _play_sfx(sound_name: String) -> void:
	var sfx := _get_sfx()
	if sfx != null:
		sfx.call("play", sound_name, -3.0, 1.0, 0.05)


func _do_unpaint_nearby(count: int) -> void:
	var player := _get_player()
	var tree := get_tree()
	if player == null or tree == null or win_manager == null:
		return

	var ppos := player.global_position
	var cands: Array[Dictionary] = []
	for n in tree.get_nodes_in_group("pintavel"):
		if not (n is Node3D):
			continue
		var pm := n as Node3D
		if float(pm.get("painted_m2")) <= 0.01 and not bool(pm.get("is_complete")):
			continue
		var center: Vector3 = pm.call("get_world_center")
		cands.append({"pm": pm, "dist": ppos.distance_to(center)})

	cands.sort_custom(func(a, b): return a["dist"] < b["dist"])
	var done := 0
	for item in cands:
		if done >= count:
			break
		win_manager.call("unpaint_mesh_synced", item["pm"])
		done += 1

	if done > 0:
		_play_sfx("negado")
		if overlay != null:
			overlay.call("trigger_flash", Color(0.65, 0.65, 0.70), 0.35)


func _do_partial_unpaint(frac: float) -> void:
	var tree := get_tree()
	var player := _get_player()
	if tree == null or player == null or win_manager == null:
		return

	var target_pm: Node3D = null
	if still_painter != null and bool(still_painter.get("is_painting_mode")):
		var active_obj := still_painter.get("target_obj") as Node3D
		if active_obj != null and is_instance_valid(active_obj):
			if float(active_obj.get("painted_m2")) > 0.01 or bool(active_obj.get("is_complete")):
				target_pm = active_obj

	if target_pm == null:
		var ppos := player.global_position
		var best_d := 1e9
		for n in tree.get_nodes_in_group("pintavel"):
			if not (n is Node3D):
				continue
			var pm := n as Node3D
			if float(pm.get("painted_m2")) <= 0.01 and not bool(pm.get("is_complete")):
				continue
			var d := ppos.distance_to(pm.call("get_world_center"))
			if d < best_d:
				best_d = d
				target_pm = pm

	if target_pm == null:
		return

	var lost := float(win_manager.call("partial_unpaint_mesh_synced", target_pm, frac))
	if lost > 0.0:
		_play_sfx("negado")
		if overlay != null:
			overlay.call("trigger_flash", Color(0.65, 0.65, 0.70), 0.28)


func _do_unpaint_district() -> void:
	if win_manager == null:
		return
	var cur := str(win_manager.call("get_active_district_id"))
	win_manager.call("reset_district_to_gray", cur)
	_play_sfx("negado")
	if overlay != null:
		overlay.call("trigger_flash", Color(0.55, 0.55, 0.60), 0.6)


func _do_paint_bomb(radius: float) -> void:
	var player := _get_player()
	var tree := get_tree()
	if player == null or tree == null:
		return
	var ppos := player.global_position + Vector3.UP * 1.0
	for n in tree.get_nodes_in_group("pintavel"):
		if not (n is Node3D) or bool(n.get("is_complete")):
			continue
		var box: AABB = n.call("world_aabb")
		if box.grow(radius).has_point(ppos):
			n.call("splash_grow", ppos, radius, 1.5, player)

	if _splat_scene != null:
		var s := _splat_scene.instantiate()
		tree.current_scene.add_child(s)
		s.call("burst", ppos, Vector3.UP, 1.4, Color.from_hsv(randf(), 0.85, 1.0))
	_play_sfx("canhao_disparo")


func _do_paint_rain(count: int) -> void:
	var player := _get_player()
	var tree := get_tree()
	if player == null or tree == null or _proj_scene == null:
		return
	var ppos := player.global_position
	for i in range(count):
		var off := Vector3(randf_range(-9.0, 9.0), randf_range(12.0, 22.0), randf_range(-9.0, 9.0))
		var vel := Vector3(randf_range(-3.5, 3.5), randf_range(-12.0, -6.0), randf_range(-3.5, 3.5))
		var col := Color.from_hsv(randf(), 0.85, 1.0)
		var proj := _proj_scene.instantiate()
		tree.current_scene.add_child(proj)
		proj.call("launch", player, ppos + off, vel, 18.0, 2.6, false, col)
	_play_sfx("arremesso")


func _do_complete_nearby() -> void:
	var player := _get_player()
	var tree := get_tree()
	var gs := _get_gs()
	if player == null or tree == null:
		return
	var ppos := player.global_position
	var best: Node3D = null
	var best_d := 1e9
	for n in tree.get_nodes_in_group("pintavel"):
		if not (n is Node3D) or bool(n.get("is_complete")):
			continue
		var aid := str(n.get("area_id"))
		if gs != null and not aid.is_empty() and aid != "segredo" and aid != "central":
			if not bool(gs.call("area_unlocked", aid)):
				continue
		var d := ppos.distance_to(n.call("get_world_center"))
		if d < best_d:
			best_d = d
			best = n as Node3D
	if best != null:
		best.call("force_complete")
		_play_sfx("obra_completa")


func _do_unlock_next_gate() -> void:
	var tree := get_tree()
	var gs := _get_gs()
	if tree == null or tree.current_scene == null or gs == null or win_manager == null:
		return
	var gates: Array = []
	win_manager.call("_collect_gates", tree.current_scene, gates)
	for g in gates:
		if not bool(g.get("_open")):
			var needed := str(g.get("area_needed"))
			var areas: Dictionary = gs.get("areas")
			if areas.has(needed):
				areas[needed]["goal_done"] = true
				gs.get("area_goal_reached").emit(needed)
			g.call("_open_now", true)
			break


func _do_adjust_tank(delta_frac: float) -> void:
	var gs := _get_gs()
	if gs == null:
		return
	var tid := str(gs.get("tool_id"))
	var mx := float(gs.call("tank_max", tid))
	if mx <= 0.0:
		return
	var cur := float(gs.call("paint_of", tid))
	var nxt := clampf(cur + mx * delta_frac, 0.0, mx)
	var left: Dictionary = gs.get("paint_left")
	left[tid] = nxt
	gs.get("paint_changed").emit(tid)
	if delta_frac < 0.0:
		_play_sfx("sem_tinta")
		if cur > 0.0 and nxt <= 0.0:
			gs.get("paint_empty").emit()
	else:
		_play_sfx("plim")
		if nxt >= mx:
			gs.get("paint_refilled").emit()


func _shrink_pincel_radius(scale: float) -> void:
	var gs := _get_gs()
	if gs == null:
		return
	var tools: Array = gs.get("tools")
	for t in tools:
		if typeof(t) == TYPE_DICTIONARY and str(t.get("id", "")) == "pincel":
			if _saved_pincel_half_a < 0.0:
				_saved_pincel_half_a = float(t.get("half_a", 0.16))
				_saved_pincel_half_b = float(t.get("half_b", 0.16))
			t["half_a"] = _saved_pincel_half_a * scale
			t["half_b"] = _saved_pincel_half_b * scale
			break


func _restore_pincel_radius() -> void:
	if _saved_pincel_half_a < 0.0:
		return
	var gs := _get_gs()
	if gs != null:
		var tools: Array = gs.get("tools")
		for t in tools:
			if typeof(t) == TYPE_DICTIONARY and str(t.get("id", "")) == "pincel":
				t["half_a"] = _saved_pincel_half_a
				t["half_b"] = _saved_pincel_half_b
				break
	_saved_pincel_half_a = -1.0
	_saved_pincel_half_b = -1.0


func _clear_temp_tool_lock() -> void:
	_restore_pincel_radius()
	var gs := _get_gs()
	if gs != null:
		if not _granted_temp_tool.is_empty():
			gs.call("grant", _granted_temp_tool, 0)
			_granted_temp_tool = ""
		if not _saved_tool_id.is_empty():
			var owned: Array = gs.get("owned_tools")
			if _saved_tool_id in owned:
				gs.call("select_tool", _saved_tool_id)
	_locked_tool_id = ""
	_saved_tool_id = ""
	_tool_lock_label = ""
	_tool_lock_timer = 0.0


func _do_lock_tool(target_tool: String, duration: float, is_trial: bool, display_label: String = "") -> void:
	var gs := _get_gs()
	if gs == null:
		return
	if _saved_tool_id.is_empty():
		_saved_tool_id = str(gs.get("tool_id"))
	var owned: Array = gs.get("owned_tools")
	if is_trial and not (target_tool in owned):
		_granted_temp_tool = target_tool
		gs.call("grant", target_tool, 1)
	_locked_tool_id = target_tool
	_tool_lock_label = display_label
	_tool_lock_timer = duration
	gs.call("select_tool", target_tool)
	var left: Dictionary = gs.get("paint_left")
	left[target_tool] = float(gs.call("tank_max", target_tool))
	gs.get("paint_changed").emit(target_tool)


func _do_random_tool(user: String = "") -> void:
	_bind_gs_signals()
	_clear_temp_tool_lock()
	var gs := _get_gs()
	if gs == null:
		return
	if not _random_unowned_tool.is_empty():
		var prev := _random_unowned_tool
		_random_unowned_tool = ""
		gs.call("grant", prev, 0)

	var current_id := str(gs.get("tool_id"))
	var pool: Array[String] = []
	for tid in ALL_TOOL_IDS:
		if tid != current_id:
			pool.append(tid)
	if pool.is_empty():
		pool.append("pincel")
	var picked: String = pool[randi() % pool.size()]
	var owned: Array = gs.get("owned_tools")
	if not (picked in owned):
		_random_unowned_tool = picked
		gs.call("grant", picked, 1)

	gs.call("select_tool", picked)
	var left: Dictionary = gs.get("paint_left")
	left[picked] = float(gs.call("tank_max", picked))
	gs.get("paint_changed").emit(picked)
	_play_sfx("plim")

	var nice: String = TOOL_DISPLAY_NAMES.get(picked, picked.capitalize())
	if overlay != null:
		overlay.call("show_toast", user, "Ganti Alat Acak -> %s" % nice, 3.0)


func _do_force_close_and_relaunch() -> void:
	_clear_temp_tool_lock()
	var gs := _get_gs()
	if gs != null and not _random_unowned_tool.is_empty():
		gs.call("grant", _random_unowned_tool, 0)
		_random_unowned_tool = ""
	var sg := get_node_or_null("/root/SaveGame")
	if sg != null:
		sg.call("save_game")

	var exe_path := OS.get_executable_path()
	var exe_dir := exe_path.get_base_dir()
	if OS.get_name() == "Windows":
		var cmd := 'ping -n 3 127.0.0.1 >nul & start "" /D "%s" "%s"' % [exe_dir, exe_path]
		OS.create_process("cmd.exe", ["/c", cmd])
	else:
		OS.create_process(exe_path, [])
	get_tree().quit(0)


func _restore_drone_swarm() -> void:
	_drone_swarm_timer = 0.0
	if overlay != null:
		overlay.call("set_buff_timer", "drone_swarm", "", 0.0)
	var gs := _get_gs()
	if gs == null or _saved_drone_ranks.is_empty():
		_saved_drone_ranks.clear()
		return
	var ranks: Dictionary = gs.get("tree_ranks")
	for did in _saved_drone_ranks.keys():
		var orig := int(_saved_drone_ranks[did])
		if orig <= 0:
			ranks.erase(did)
		else:
			ranks[did] = orig
	_saved_drone_ranks.clear()
	gs.call("_rebuild_derived")
	gs.get("inventory_changed").emit()


func _do_drone_swarm(extra: int, duration: float) -> void:
	if _drone_off_timer > 0.0:
		if overlay != null:
			overlay.call("show_toast", "", "Bonus Drone diblokir (Drone sedang mogok!)", 2.5)
		return
	var gs := _get_gs()
	if gs == null:
		return
	var ranks: Dictionary = gs.get("tree_ranks")
	if _drone_swarm_timer <= 0.0:
		_saved_drone_ranks.clear()
		for i in range(1, 6):
			var key := "drone%d" % i
			_saved_drone_ranks[key] = int(ranks.get(key, 0))
	var added := 0
	for i in range(1, 6):
		if added >= extra:
			break
		var key := "drone%d" % i
		if int(ranks.get(key, 0)) == 0:
			ranks[key] = 1
			added += 1
	gs.call("_rebuild_derived")
	gs.get("inventory_changed").emit()
	_drone_swarm_timer = duration


func _do_drone_shutdown(duration: float) -> void:
	# Override & cancel any active bonus drone swarm immediately
	if _drone_swarm_timer > 0.0 or not _saved_drone_ranks.is_empty():
		_restore_drone_swarm()
	_drone_off_timer = duration
	var player := _get_player()
	if player == null:
		return
	var crew := player.get("drones")
	if crew == null:
		return
	for d in crew.get("_list"):
		if is_instance_valid(d):
			(d as Node).set_physics_process(false)


func _do_strip_random_upgrade() -> void:
	var gs := _get_gs()
	if gs == null:
		return
	var ranks: Dictionary = gs.get("tree_ranks")
	var cands: Array[String] = []
	for k in ranks.keys():
		var ks := str(k)
		if ks != "pincel" and int(ranks[ks]) > 0:
			cands.append(ks)
	if cands.is_empty():
		return
	var pick := cands[randi() % cands.size()]
	gs.call("grant", pick, int(ranks[pick]) - 1)
	_play_sfx("negado")


func _do_speed_mult(mult: float, duration: float) -> void:
	var player := _get_player()
	if player == null:
		return
	if _saved_walk_speed < 0.0:
		_saved_walk_speed = float(player.get("walk_speed"))
		_saved_sprint_speed = float(player.get("sprint_speed"))
	player.set("walk_speed", _saved_walk_speed * mult)
	player.set("sprint_speed", _saved_sprint_speed * mult)
	_speed_timer = duration


func _do_super_launch(force_y: float) -> void:
	if still_painter != null and bool(still_painter.get("is_painting_mode")):
		still_painter.call("exit_painting_mode")
	var player := _get_player()
	if player == null:
		return
	var vel: Vector3 = player.get("velocity")
	vel.y = force_y
	player.set("velocity", vel)
	player.call("add_trauma", 0.65)
	_play_sfx("pulo")


func _do_single_hop() -> void:
	if still_painter != null and bool(still_painter.get("is_painting_mode")):
		still_painter.call("apply_brush_jitter", 55.0)
		_play_sfx("pulo")
		return
	var player := _get_player()
	if player == null:
		return
	var vel: Vector3 = player.get("velocity")
	vel.y = maxf(vel.y, float(player.get("jump_velocity")) * 1.35)
	player.set("velocity", vel)
	_play_sfx("pulo")


func _do_jetpack_overdrive(duration: float) -> void:
	var gs := _get_gs()
	var player := _get_player()
	if gs == null or player == null:
		return
	var abilities: Dictionary = gs.get("abilities")
	if _jetpack_timer <= 0.0:
		_saved_jetpack_ability = bool(abilities.get("jetpack", false))
	abilities["jetpack"] = true
	player.set("_fuel", 99.0)
	_jetpack_timer = duration


func _do_random_teleport() -> void:
	var active_obj: Node3D = null
	if still_painter != null and bool(still_painter.get("is_painting_mode")):
		active_obj = still_painter.get("target_obj") as Node3D
		still_painter.call("exit_painting_mode")

	if active_obj != null and is_instance_valid(active_obj) and win_manager != null:
		win_manager.call("unpaint_mesh_synced", active_obj)
		_play_sfx("negado")
		if overlay != null:
			overlay.call("trigger_flash", Color(0.65, 0.65, 0.72), 0.4)
			overlay.call("show_toast", "", "Teleport Acak! Cat objek yang sedang dicat diulang!", 3.2)

	var player := _get_player()
	var tree := get_tree()
	var gs := _get_gs()
	if player == null or tree == null or gs == null:
		return

	var cur_area := str(gs.get("current_area"))
	if win_manager != null:
		cur_area = str(win_manager.call("get_active_district_id"))

	var all_in_district: Array[Node3D] = []
	var far_in_district: Array[Node3D] = []
	var ppos := player.global_position
	for n in tree.get_nodes_in_group("pintavel"):
		if n is Node3D and str(n.get("area_id")) == cur_area:
			var pm := n as Node3D
			all_in_district.append(pm)
			var box_c: Vector3 = pm.call("get_world_center")
			if ppos.distance_to(box_c) >= 4.0:
				far_in_district.append(pm)

	var cands := far_in_district if not far_in_district.is_empty() else all_in_district
	if cands.is_empty():
		return
	var pick := cands[randi() % cands.size()]
	var box: AABB = pick.call("world_aabb")
	var probe := box.get_center() + Vector3(randf_range(-3.0, 3.0), box.size.y * 0.5 + 8.0, randf_range(-3.0, 3.0))
	if win_manager != null:
		player.global_position = win_manager.call("_snap_to_ground", probe, player)
	else:
		player.global_position = probe
	player.set("velocity", Vector3.ZERO)
	gs.call("set_current_area", cur_area)


func _do_freeze_player(duration: float) -> void:
	if still_painter != null and bool(still_painter.get("is_painting_mode")):
		still_painter.call("exit_painting_mode")
	var player := _get_player()
	if player == null:
		return
	player.call("set_controls", false)
	player.set("velocity", Vector3.ZERO)
	_freeze_timer = duration


func _enqueue_gacha(user: String, coins: int, data: Dictionary) -> void:
	_gacha_queue.append({"user": user, "coins": coins, "data": data})
	if not _gacha_running:
		_run_gacha_loop()


func _run_gacha_loop() -> void:
	_gacha_running = true
	while not _gacha_queue.is_empty():
		var req: Dictionary = _gacha_queue.pop_front()
		var winner: Dictionary = GACHA_POOL[randi() % GACHA_POOL.size()]
		var steps := 18
		for i in range(steps):
			if overlay != null:
				var preview: Dictionary = GACHA_POOL[randi() % GACHA_POOL.size()]
				if i == steps - 1:
					preview = winner
				overlay.call("show_gacha", req["user"], preview["label"], "Mengundi efek..." if i < steps - 1 else "TERPILIH!")
			var delay := lerpf(0.05, 0.24, float(i) / float(steps))
			await get_tree().create_timer(delay).timeout
		execute(winner["id"], req["user"], winner["label"], int(req["coins"]), req["data"], {})
		await get_tree().create_timer(1.1).timeout
		if overlay != null:
			overlay.call("hide_gacha")
	_gacha_running = false
