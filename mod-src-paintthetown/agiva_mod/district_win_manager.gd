extends Node

const DISTRICT_ORDER := ["sua_rua", "vila", "praca", "orla", "centro", "porto", "torre"]
const DISTRICT_NAMES := {
	"sua_rua": "1. Your Street",
	"vila": "2. Village",
	"praca": "3. Town Square",
	"orla": "4. Seafront",
	"centro": "5. Downtown",
	"porto": "6. Harbor",
	"torre": "7. The Tower",
}

var ws_client: Node = null
var overlay: Node = null
var still_painter: Node = null

var wins: int = 0
var target: int = 0

var _suppress_auto_win: bool = false
var _connected_gs: Node = null
var _advance_timer: float = -1.0
var _pending_next_area: String = ""


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	_bind_gamestate()


func _get_gs() -> Node:
	return get_node_or_null("/root/GameState")


func _get_player() -> Node3D:
	var tree := get_tree()
	if tree == null:
		return null
	return tree.get_first_node_in_group("jogador") as Node3D


func _bind_gamestate() -> void:
	var gs := _get_gs()
	if gs == null or gs == _connected_gs:
		return
	_connected_gs = gs
	if not gs.is_connected("area_completed", _on_area_completed):
		gs.connect("area_completed", _on_area_completed)
	if not gs.is_connected("ending_finished", _on_ending_finished):
		gs.connect("ending_finished", _on_ending_finished)


func _process(delta: float) -> void:
	_bind_gamestate()
	if _advance_timer > 0.0:
		_advance_timer -= delta
		if _advance_timer <= 0.0:
			var next_id := _pending_next_area
			_pending_next_area = ""
			if not next_id.is_empty():
				teleport_to_district(next_id)

	var gs := _get_gs()
	if gs != null and overlay != null:
		var cur := str(gs.get("current_area"))
		if cur.is_empty():
			cur = "sua_rua"
		var pct := float(gs.call("area_pct", cur))
		overlay.call("update_win_display", wins, target, cur, pct)


func _on_area_completed(area_id: String) -> void:
	if _suppress_auto_win:
		return
	if not (area_id in DISTRICT_ORDER):
		return

	wins += 1
	_sync_ws_event("win", 1)
	var dname: String = DISTRICT_NAMES.get(area_id, area_id)
	if overlay != null:
		overlay.call("show_toast", "", "DISTRIK SELESAI: %s! WIN +1 (WIN %d/%d)" % [dname, wins, target], 5.0)
		overlay.call("trigger_flash", Color(1.0, 0.90, 0.30), 0.65)

	var idx := DISTRICT_ORDER.find(area_id)
	if idx >= 0 and idx + 1 < DISTRICT_ORDER.size():
		var next_id: String = DISTRICT_ORDER[idx + 1]
		_unlock_gates_up_to(idx + 1)
		_pending_next_area = next_id
		_advance_timer = 2.0


func _on_ending_finished() -> void:
	if _suppress_auto_win:
		return
	wins += 1
	_sync_ws_event("win", 1)
	if overlay != null:
		overlay.call("show_toast", "", "KOTA SELESAI 100%! WIN +1 (WIN %d/%d)" % [wins, target], 5.5)
		overlay.call("trigger_flash", Color(0.35, 1.0, 0.55), 0.75)


func _sync_ws_event(event_name: String, delta_val: int) -> void:
	if ws_client != null:
		ws_client.call("send_game_event", event_name, delta_val, wins, target)


func get_active_district_id() -> String:
	var gs := _get_gs()
	if gs == null:
		return "sua_rua"
	var cur := str(gs.get("current_area"))
	if cur in DISTRICT_ORDER:
		return cur
	return "sua_rua"


func unpaint_mesh_synced(pm: Node3D) -> void:
	if pm == null or not is_instance_valid(pm):
		return
	var old_m2 := float(pm.get("painted_m2"))
	var was_complete := bool(pm.get("is_complete"))
	var aid := str(pm.get("area_id"))

	pm.call("debug_reset")

	var gs := _get_gs()
	if gs == null:
		return
	var total_painted := maxf(0.0, float(gs.get("painted_m2")) - old_m2)
	gs.set("painted_m2", total_painted)

	var areas: Dictionary = gs.get("areas")
	if areas.has(aid):
		var a: Dictionary = areas[aid]
		a["painted"] = maxf(0.0, float(a.get("painted", 0.0)) - old_m2)
		if was_complete:
			a["done_objects"] = maxi(0, int(a.get("done_objects", 0)) - 1)
		a["complete"] = false
		var tot := float(a.get("total", 0.0))
		var goal := float(a.get("goal", 0.8))
		a["goal_done"] = tot > 0.0 and (float(a["painted"]) / tot) >= (goal - 0.000001)
		gs.get("area_changed").emit(aid)
	gs.get("total_changed").emit(total_painted, float(gs.get("total_m2")))


func partial_unpaint_mesh_synced(pm: Node3D, frac: float = 0.20) -> float:
	if pm == null or not is_instance_valid(pm):
		return 0.0

	var p_gpu := get_node_or_null("/root/PinturaGPU")
	if p_gpu != null and bool(p_gpu.get("available")) and bool(p_gpu.call("has", pm)):
		p_gpu.call("sync_now")

	var w := int(pm.get("_w"))
	var h := int(pm.get("_h"))
	var data: PackedByteArray = pm.get("_data")
	var excl: PackedByteArray = pm.get("_excluded")
	if w <= 0 or h <= 0 or data.size() < w * h:
		return 0.0

	var painted_alpha := int(pm.get("PAINTED_ALPHA")) if pm.get("PAINTED_ALPHA") != null else 204
	var total_px := int(pm.get("total_px"))
	var total_m2 := float(pm.get("total_m2"))
	var was_complete := bool(pm.get("is_complete"))
	var old_m2 := float(pm.get("painted_m2"))
	var old_px := int(pm.get("painted_px"))
	var aid := str(pm.get("area_id"))

	if was_complete:
		old_px = total_px
		old_m2 = total_m2
		var has_excl := excl.size() >= w * h
		for idx in range(w * h):
			if not has_excl or excl[idx] == 0:
				data[idx] = 255
			else:
				data[idx] = 0

	if old_px <= 0:
		return 0.0

	var target_erase := maxi(1, int(ceil(float(old_px) * clampf(frac, 0.01, 1.0))))
	var erased_px := 0
	var has_excl := excl.size() >= w * h

	# Erase up to 4 organic circular gray blotches so ~10% of the painted area turns back to gray
	for _blotch in range(4):
		if erased_px >= target_erase:
			break
		var cx := -1
		var cy := -1
		for _try in range(64):
			var rx := randi() % w
			var ry := randi() % h
			var ridx := ry * w + rx
			if (not has_excl or excl[ridx] == 0) and data[ridx] >= painted_alpha:
				cx = rx
				cy = ry
				break
		if cx < 0:
			var stride := maxi(1, (w * h) / 256)
			var start := randi() % (w * h)
			for k in range(256):
				var idx := (start + k * stride) % (w * h)
				if (not has_excl or excl[idx] == 0) and data[idx] >= painted_alpha:
					cx = idx % w
					cy = idx / w
					break
		if cx < 0:
			break

		var remaining := target_erase - erased_px
		var rad_f := clampf(sqrt(float(remaining) / PI) * 1.15, 2.0, float(maxi(w, h)) * 0.45)
		var rad_i := int(ceil(rad_f))
		var r2 := rad_f * rad_f
		var x0 := maxi(0, cx - rad_i)
		var x1 := mini(w - 1, cx + rad_i)
		var y0 := maxi(0, cy - rad_i)
		var y1 := mini(h - 1, cy + rad_i)
		for py in range(y0, y1 + 1):
			var dy := float(py - cy)
			var row_off := py * w
			for px in range(x0, x1 + 1):
				var dx := float(px - cx)
				if dx * dx + dy * dy <= r2:
					var idx := row_off + px
					if not has_excl or excl[idx] == 0:
						if data[idx] >= painted_alpha:
							erased_px += 1
						data[idx] = 0

	if erased_px <= 0:
		return 0.0

	var new_px := maxi(0, old_px - erased_px)
	var new_m2 := total_m2 * (float(new_px) / float(maxi(1, total_px)))
	var lost_m2 := maxf(0.0, old_m2 - new_m2)

	pm.set("_data", data)
	pm.set("painted_px", new_px)
	pm.set("painted_m2", new_m2)
	pm.set("is_complete", false)
	pm.call("_set_param", "fill", 0.0)
	pm.set("_dil_full", true)
	pm.call("_mark_dirty")
	if p_gpu != null and bool(p_gpu.get("available")) and bool(p_gpu.call("has", pm)):
		p_gpu.call("upload_mask", pm)

	var gs := _get_gs()
	if gs != null:
		var total_painted := maxf(0.0, float(gs.get("painted_m2")) - lost_m2)
		gs.set("painted_m2", total_painted)
		var areas: Dictionary = gs.get("areas")
		if areas.has(aid):
			var a: Dictionary = areas[aid]
			a["painted"] = maxf(0.0, float(a.get("painted", 0.0)) - lost_m2)
			if was_complete:
				a["done_objects"] = maxi(0, int(a.get("done_objects", 0)) - 1)
			a["complete"] = false
			var tot := float(a.get("total", 0.0))
			var goal := float(a.get("goal", 0.8))
			a["goal_done"] = tot > 0.0 and (float(a["painted"]) / tot) >= (goal - 0.000001)
			gs.get("area_changed").emit(aid)
		gs.get("total_changed").emit(total_painted, float(gs.get("total_m2")))
	return lost_m2


func reset_district_to_gray(area_id: String) -> int:
	var tree := get_tree()
	if tree == null:
		return 0
	var count := 0
	for n in tree.get_nodes_in_group("pintavel"):
		if n is Node3D and str(n.get("area_id")) == area_id:
			if float(n.get("painted_m2")) > 0.0 or bool(n.get("is_complete")):
				count += 1
			unpaint_mesh_synced(n as Node3D)

	var gs := _get_gs()
	if gs != null:
		var areas: Dictionary = gs.get("areas")
		if areas.has(area_id):
			var a: Dictionary = areas[area_id]
			a["painted"] = 0.0
			a["done_objects"] = 0
			a["complete"] = false
			a["goal_done"] = false
			gs.get("area_changed").emit(area_id)
	return count


func complete_district_now(area_id: String) -> int:
	var tree := get_tree()
	if tree == null:
		return 0
	var count := 0
	for n in tree.get_nodes_in_group("pintavel"):
		if n is Node3D and str(n.get("area_id")) == area_id and not bool(n.get("is_complete")):
			n.call("force_complete")
			count += 1

	var gs := _get_gs()
	if gs != null:
		var areas: Dictionary = gs.get("areas")
		if areas.has(area_id):
			var a: Dictionary = areas[area_id]
			a["goal_done"] = true
			a["complete"] = true
			gs.get("area_goal_reached").emit(area_id)
			gs.get("area_changed").emit(area_id)
	return count


func _collect_gates(node: Node, out: Array) -> void:
	if node == null:
		return
	if node.get("area_needed") != null and node.get("next_area") != null and node.has_method("_open_now"):
		out.append(node)
	for c in node.get_children():
		_collect_gates(c, out)


func _set_gate_locked(gate: Node, locked: bool) -> void:
	if gate == null or not is_instance_valid(gate):
		return
	if not locked:
		if not bool(gate.get("_open")):
			gate.call("_open_now", false)
		return

	gate.set("_open", false)
	var block := gate.get("_block") as StaticBody3D
	if block != null:
		block.process_mode = Node.PROCESS_MODE_INHERIT
		for c in block.get_children():
			if c is CollisionShape3D:
				(c as CollisionShape3D).disabled = false
	var holo := gate.get("_holo") as GeometryInstance3D
	if holo != null:
		holo.visible = true
		holo.set_instance_shader_parameter("apagar", 0.0)
	var arm := gate.get("_arm") as Node3D
	if arm != null:
		arm.rotation.z = 0.0
	var light := gate.get("_light") as OmniLight3D
	if light != null:
		light.light_color = Color(1.0, 0.35, 0.35)
	if gate.has_method("_refresh_sign"):
		gate.call("_refresh_sign")


func _unlock_gates_up_to(max_unlocked_idx: int) -> void:
	var tree := get_tree()
	if tree == null or tree.current_scene == null:
		return
	var gates: Array = []
	_collect_gates(tree.current_scene, gates)
	for g in gates:
		var needed := str(g.get("area_needed"))
		var idx := DISTRICT_ORDER.find(needed)
		if idx != -1:
			_set_gate_locked(g, idx >= max_unlocked_idx)


func teleport_to_district(area_id: String) -> void:
	if still_painter != null and bool(still_painter.get("is_painting_mode")):
		still_painter.call("exit_painting_mode")

	var tree := get_tree()
	var player := _get_player()
	var gs := _get_gs()
	if tree == null or player == null or gs == null:
		return

	var target_pos := Vector3.ZERO
	var found := false

	if area_id == "sua_rua":
		var jogo := tree.get_first_node_in_group("jogo")
		if jogo != null and is_instance_valid(jogo.get("spawn")):
			target_pos = (jogo.get("spawn") as Node3D).global_position
			found = true

	if not found:
		var gates: Array = []
		_collect_gates(tree.current_scene, gates)
		for g in gates:
			if str(g.get("next_area")) == area_id and g is Node3D:
				var g3 := g as Node3D
				# Step slightly past gate into the new district
				var fwd := -g3.global_basis.z
				target_pos = _snap_to_ground(g3.global_position + fwd * 5.0 + Vector3.UP * 3.0, player)
				found = true
				break

	if not found:
		for b in tree.get_nodes_in_group("bairro"):
			if str(b.get("area_id")) == area_id:
				var paintables: Array = b.get("paintables")
				if not paintables.is_empty():
					var sum := Vector3.ZERO
					var cnt := 0
					for pm in paintables:
						if is_instance_valid(pm):
							var box: AABB = pm.call("world_aabb")
							sum += box.get_center()
							cnt += 1
					if cnt > 0:
						var avg := sum / float(cnt)
						target_pos = _snap_to_ground(avg + Vector3.UP * 15.0, player)
						found = true
				break

	if found:
		player.global_position = target_pos
		player.set("velocity", Vector3.ZERO)
		gs.call("set_current_area", area_id)


func _snap_to_ground(probe: Vector3, player: Node3D) -> Vector3:
	var space := player.get_world_3d().direct_space_state
	var q := PhysicsRayQueryParameters3D.create(probe + Vector3.UP * 15.0, probe + Vector3.DOWN * 60.0, 4294967295, [player.get_rid()])
	var hit := space.intersect_ray(q)
	if not hit.is_empty():
		return hit["position"] + Vector3.UP * 1.1
	return probe


func trigger_win_add(user: String = "") -> void:
	wins += 1
	_sync_ws_event("win", 1)

	var cur := get_active_district_id()
	var idx := DISTRICT_ORDER.find(cur)
	_suppress_auto_win = true
	complete_district_now(cur)
	_suppress_auto_win = false

	var next_idx := mini(idx + 1, DISTRICT_ORDER.size() - 1)
	var next_id: String = DISTRICT_ORDER[next_idx]
	_unlock_gates_up_to(next_idx)
	if idx < DISTRICT_ORDER.size() - 1:
		teleport_to_district(next_id)

	var dname: String = DISTRICT_NAMES.get(next_id, next_id)
	if overlay != null:
		overlay.call("show_toast", user, "WIN +1 -> Pindah ke %s (WIN %d/%d)" % [dname, wins, target], 4.5)
		overlay.call("trigger_flash", Color(1.0, 0.90, 0.30), 0.55)


func trigger_win_sub(user: String = "") -> void:
	wins -= 1
	_sync_ws_event("reset", -1)

	var cur := get_active_district_id()
	var idx := DISTRICT_ORDER.find(cur)
	var prev_idx := maxi(0, idx - 1)
	var prev_id: String = DISTRICT_ORDER[prev_idx]

	reset_district_to_gray(cur)
	if prev_id != cur:
		reset_district_to_gray(prev_id)

	# Ensure all districts >= prev_idx are locked behind gates
	_unlock_gates_up_to(prev_idx)
	teleport_to_district(prev_id)

	var dname: String = DISTRICT_NAMES.get(prev_id, prev_id)
	if overlay != null:
		overlay.call("show_toast", user, "WIN -1 -> Mundur ke %s (WIN %d/%d)" % [dname, wins, target], 4.5)
		overlay.call("trigger_flash", Color(0.95, 0.25, 0.25), 0.55)


func trigger_win_target(delta_val: int, user: String = "") -> void:
	target = maxi(0, target + delta_val)
	if overlay != null:
		overlay.call("show_toast", user, "Target Win -> WIN %d/%d" % [wins, target], 3.0)


func trigger_reset_to_first_district(user: String = "", is_full_wipe: bool = false) -> void:
	if still_painter != null and bool(still_painter.get("is_painting_mode")):
		still_painter.call("exit_painting_mode")

	if is_full_wipe:
		wins -= 1
		_sync_ws_event("reset", -1)
		if overlay != null:
			overlay.call("show_toast", user, "RESET PROGRESS! Kembali ke Distrik 1 (WIN %d/%d)" % [wins, target], 4.5)
			overlay.call("trigger_flash", Color(0.95, 0.25, 0.25), 0.6)
		var sg := get_node_or_null("/root/SaveGame")
		var gs := _get_gs()
		if sg != null:
			sg.call("delete_save")
		if gs != null:
			gs.call("reset")
		var tree := get_tree()
		if tree != null:
			tree.paused = false
			tree.reload_current_scene()
		return

	# win_reset: return to 0/0 and reset all districts to gray, load District 1
	wins = 0
	target = 0
	_sync_ws_event("reset", 0)
	for d in DISTRICT_ORDER:
		reset_district_to_gray(d)
	_unlock_gates_up_to(0)
	teleport_to_district("sua_rua")
	if overlay != null:
		overlay.call("show_toast", user, "WIN & Kota Direset -> Distrik 1 (WIN 0/0)", 4.0)
		overlay.call("trigger_flash", Color(0.95, 0.45, 0.25), 0.5)
