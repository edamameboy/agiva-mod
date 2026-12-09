extends Node

const SPLAT_SCENE_PATH := "res://scenes/fx/respingo.tscn"
const OUTLINE_SHADER_CODE := """shader_type spatial;
render_mode cull_front, unshaded, depth_draw_opaque;
uniform float outline_width = 0.016;
uniform vec3 outline_color : source_color = vec3(1.0, 0.94, 0.42);
void vertex() {
	VERTEX += NORMAL * outline_width;
}
void fragment() {
	ALBEDO = outline_color;
}
"""

var overlay: Node = null
var is_painting_mode: bool = false
var target_obj: Node3D = null

var _outline_mat: ShaderMaterial = null
var _hovered_obj: Node3D = null
var _outlined_mats: Array = []

var _still_cam: Camera3D = null
var _focus_center: Vector3 = Vector3.ZERO
var _orbit_yaw: float = 0.0
var _orbit_pitch: float = 0.28
var _zoom_dist: float = 6.0
var _target_yaw: float = 0.0
var _target_pitch: float = 0.28
var _target_zoom: float = 6.0
var _min_zoom: float = 1.8
var _max_zoom: float = 28.0
var _box_extents: Vector3 = Vector3.ONE * 3.0
var _cam_tween: Tween = null

var _cursor_pos: Vector2 = Vector2.ZERO
var _last_cursor_pos: Vector2 = Vector2.ZERO
var _stroke_dir: Vector3 = Vector3.RIGHT
var _stroke_on: bool = false
var _stroke_last: Vector3 = Vector3.ZERO
var _paint_cooldown: float = 0.0
var _splat_cd: float = 0.0
var _dry_cd: float = 0.0
var _paint_intensity: float = 0.0
var _complete_exit_timer: float = -1.0

var _saved_tool_parent: Node = null
var _saved_tool_pos: Vector3 = Vector3.ZERO
var _saved_tool_rot: Vector3 = Vector3.ZERO
var _tool_detached: bool = false

var _splat_scene: PackedScene = null
var _last_hit_valid: bool = false
var _last_hit_pos: Vector3 = Vector3.ZERO
var _last_hit_norm: Vector3 = Vector3.UP


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_PAUSABLE
	var sh := Shader.new()
	sh.code = OUTLINE_SHADER_CODE
	_outline_mat = ShaderMaterial.new()
	_outline_mat.shader = sh
	_splat_scene = load(SPLAT_SCENE_PATH) as PackedScene


func _get_player() -> Node3D:
	var tree := get_tree()
	if tree == null:
		return null
	return tree.get_first_node_in_group("jogador") as Node3D


func _get_gs() -> Node:
	return get_node_or_null("/root/GameState")


func _get_sfx() -> Node:
	return get_node_or_null("/root/Sfx")


func _is_gameplay_ready() -> bool:
	var gs := _get_gs()
	if gs == null or not bool(gs.get("playing")):
		return false
	if bool(gs.get("ending_running")):
		return false
	var tree := get_tree()
	if tree == null or tree.paused:
		return false
	var shop := tree.get_first_node_in_group("loja")
	if shop != null and bool(shop.get("is_open")):
		return false
	return true


func _resolve_paintable(collider: Object) -> Node3D:
	var n := collider as Node
	while n != null:
		if n.is_in_group("pintavel") and n is Node3D:
			return n as Node3D
		n = n.get_parent()
	return null


func _clear_outline() -> void:
	for m in _outlined_mats:
		if is_instance_valid(m) and m is Material:
			(m as Material).next_pass = null
	_outlined_mats.clear()
	_hovered_obj = null


func _apply_outline(pm: Node3D, dist: float) -> void:
	if pm == _hovered_obj and not _outlined_mats.is_empty():
		var w := clampf(dist * 0.0022, 0.008, 0.045)
		_outline_mat.set_shader_parameter("outline_width", w)
		return

	_clear_outline()
	if pm == null or not is_instance_valid(pm):
		return
	var mats: Variant = pm.get("_materials")
	if typeof(mats) != TYPE_ARRAY:
		return
	var w := clampf(dist * 0.0022, 0.008, 0.045)
	_outline_mat.set_shader_parameter("outline_width", w)
	for m in mats:
		if is_instance_valid(m) and m is Material:
			(m as Material).next_pass = _outline_mat
			_outlined_mats.append(m)
	_hovered_obj = pm


func _input(event: InputEvent) -> void:
	if not _is_gameplay_ready():
		if is_painting_mode:
			exit_painting_mode()
		return

	var player := _get_player()
	if player == null or not is_instance_valid(player):
		return

	if not is_painting_mode:
		if event is InputEventMouseButton:
			var mb := event as InputEventMouseButton
			if mb.pressed and mb.button_index == MOUSE_BUTTON_LEFT and Input.mouse_mode == Input.MOUSE_MODE_CAPTURED:
				if _hovered_obj != null and is_instance_valid(_hovered_obj) and not bool(_hovered_obj.get("is_complete")):
					var gs := _get_gs()
					var aid := str(_hovered_obj.get("area_id"))
					if gs == null or aid.is_empty() or aid == "segredo" or aid == "central" or bool(gs.call("area_unlocked", aid)):
						enter_painting_mode(_hovered_obj)
						get_viewport().set_input_as_handled()
		return

	# Inside Still-Camera Painting Mode
	if event is InputEventMouseMotion:
		var mm := event as InputEventMouseMotion
		var vp_size := get_viewport().get_visible_rect().size
		_cursor_pos.x = clampf(_cursor_pos.x + mm.relative.x, 12.0, maxf(24.0, vp_size.x - 12.0))
		_cursor_pos.y = clampf(_cursor_pos.y + mm.relative.y, 12.0, maxf(24.0, vp_size.y - 12.0))
		get_viewport().set_input_as_handled()
		return

	if event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		if mb.pressed and mb.button_index == MOUSE_BUTTON_RIGHT:
			exit_painting_mode()
			get_viewport().set_input_as_handled()
			return
		if mb.pressed and mb.button_index == MOUSE_BUTTON_WHEEL_UP:
			var step := maxf(0.35, _target_zoom * 0.12)
			_target_zoom = clampf(_target_zoom - step, _min_zoom, _max_zoom)
			get_viewport().set_input_as_handled()
			return
		if mb.pressed and mb.button_index == MOUSE_BUTTON_WHEEL_DOWN:
			var step := maxf(0.35, _target_zoom * 0.12)
			_target_zoom = clampf(_target_zoom + step, _min_zoom, _max_zoom)
			get_viewport().set_input_as_handled()
			return

	if event is InputEventKey:
		var ek := event as InputEventKey
		if ek.pressed and not ek.echo:
			if ek.keycode == KEY_ESCAPE:
				exit_painting_mode()
				get_viewport().set_input_as_handled()
				return
			# Allow quick tool selection 1..9
			if ek.keycode >= KEY_1 and ek.keycode <= KEY_9:
				var idx := ek.keycode - KEY_1
				var gs := _get_gs()
				if gs != null:
					var tools: Array = gs.get("tools")
					var owned: Array = gs.get("owned_tools")
					if idx < tools.size():
						var tid := str(tools[idx].get("id", ""))
						if tid in owned:
							gs.call("select_tool", tid)
				get_viewport().set_input_as_handled()
				return


func enter_painting_mode(pm: Node3D) -> void:
	if pm == null or not is_instance_valid(pm):
		return
	var player := _get_player()
	if player == null:
		return
	var fps_cam := player.get("camera") as Camera3D
	if fps_cam == null:
		return

	is_painting_mode = true
	target_obj = pm
	_clear_outline()

	var box: AABB = pm.call("world_aabb")
	_focus_center = box.get_center()
	_box_extents = box.size.max(Vector3.ONE * 1.5)
	var diag := box.size.length()
	_min_zoom = clampf(diag * 0.35, 1.4, 6.0)
	_max_zoom = clampf(diag * 2.8, 10.0, 45.0)
	_zoom_dist = clampf(diag * 1.15, maxf(2.4, _min_zoom), _max_zoom * 0.85)

	var from_dir := fps_cam.global_position - _focus_center
	if from_dir.length_squared() < 0.001:
		from_dir = Vector3(0, 0.3, 1)
	var flat_len := Vector2(from_dir.x, from_dir.z).length()
	_orbit_yaw = atan2(from_dir.x, from_dir.z)
	_orbit_pitch = clampf(atan2(from_dir.y, maxf(0.1, flat_len)), -0.35, 1.38)
	_target_yaw = _orbit_yaw
	_target_pitch = _orbit_pitch
	_target_zoom = _zoom_dist

	# Pause FPS player control & physics cleanly
	player.call("set_controls", false)
	player.set_physics_process(false)
	player.set("velocity", Vector3.ZERO)
	var pl_loop := player.get("paint_loop") as AudioStreamPlayer
	if pl_loop != null:
		pl_loop.stop()

	# Setup still camera
	if _still_cam == null or not is_instance_valid(_still_cam):
		_still_cam = Camera3D.new()
		_still_cam.name = "AgivaStillCamera"
		get_tree().current_scene.add_child(_still_cam)
	_still_cam.fov = fps_cam.fov
	_still_cam.near = fps_cam.near
	_still_cam.far = fps_cam.far
	_still_cam.cull_mask = fps_cam.cull_mask
	_still_cam.global_transform = fps_cam.global_transform
	_still_cam.make_current()

	var target_xf := _compute_camera_transform()
	if _cam_tween != null and _cam_tween.is_valid():
		_cam_tween.kill()
	_cam_tween = create_tween()
	_cam_tween.set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	_cam_tween.tween_property(_still_cam, "global_transform", target_xf, 0.22)

	# Detach ToolView so brush can move across the 3D object
	var tv := player.get("tool_view") as Node3D
	if tv != null and is_instance_valid(tv):
		_saved_tool_parent = tv.get_parent()
		_saved_tool_pos = tv.position
		_saved_tool_rot = tv.rotation
		var cur_xf := tv.global_transform
		_saved_tool_parent.remove_child(tv)
		get_tree().current_scene.add_child(tv)
		tv.global_transform = cur_xf
		_tool_detached = true

	var vp_rect := get_viewport().get_visible_rect()
	_cursor_pos = vp_rect.size * 0.5
	_last_cursor_pos = _cursor_pos
	_stroke_on = false
	_paint_cooldown = 0.0
	_splat_cd = 0.0
	_dry_cd = 0.0
	_paint_intensity = 0.0
	_complete_exit_timer = -1.0
	Input.mouse_mode = Input.MOUSE_MODE_CAPTURED

	var sfx := _get_sfx()
	if sfx != null:
		sfx.call("ui", "plim")


func exit_painting_mode() -> void:
	if not is_painting_mode:
		return
	is_painting_mode = false
	_stroke_on = false
	_complete_exit_timer = -1.0

	if _cam_tween != null and _cam_tween.is_valid():
		_cam_tween.kill()
	_cam_tween = null

	var player := _get_player()
	if player != null and is_instance_valid(player):
		var tv := player.get("tool_view") as Node3D
		if tv != null and is_instance_valid(tv):
			tv.call("set_spraying", false, Vector3.ZERO, false)
			tv.call("set_jet", false, Vector3.ZERO, Vector3.ZERO)
			tv.call("set_jet_fan", false, Vector3.ZERO, {}, 0.0)
			if _tool_detached and is_instance_valid(_saved_tool_parent):
				if tv.get_parent() != null:
					tv.get_parent().remove_child(tv)
				_saved_tool_parent.add_child(tv)
				tv.position = _saved_tool_pos
				tv.rotation = _saved_tool_rot
		_tool_detached = false

		var pl_loop := player.get("paint_loop") as AudioStreamPlayer
		if pl_loop != null:
			pl_loop.stop()

		var fps_cam := player.get("camera") as Camera3D
		if fps_cam != null and is_instance_valid(fps_cam):
			fps_cam.make_current()

		player.set_physics_process(true)
		player.call("set_controls", true)

	if _still_cam != null and is_instance_valid(_still_cam):
		_still_cam.queue_free()
		_still_cam = null

	target_obj = null
	if overlay != null:
		overlay.call("set_still_painting_ui", false, Vector2.ZERO, false, false, "")


func _compute_camera_transform() -> Transform3D:
	var pivot := _focus_center
	var cp := cos(_orbit_pitch)
	var offset := Vector3(
		sin(_orbit_yaw) * cp,
		sin(_orbit_pitch),
		cos(_orbit_yaw) * cp
	) * _zoom_dist
	var pos := pivot + offset
	var basis := Basis.looking_at((pivot - pos).normalized(), Vector3.UP)
	return Transform3D(basis, pos)


func _process(delta: float) -> void:
	if not _is_gameplay_ready():
		_clear_outline()
		if is_painting_mode:
			exit_painting_mode()
		return

	var player := _get_player()
	if player == null or not is_instance_valid(player):
		_clear_outline()
		return

	if not is_painting_mode:
		_process_hover_outline(player)
		return

	_process_still_painting(player, delta)


func _process_hover_outline(player: Node3D) -> void:
	var fps_cam := player.get("camera") as Camera3D
	if fps_cam == null or Input.mouse_mode != Input.MOUSE_MODE_CAPTURED:
		_clear_outline()
		return
	var gs := _get_gs()
	var reach := 8.0
	if gs != null:
		var tool: Dictionary = gs.call("current_tool")
		reach = maxf(6.5, float(player.call("tool_reach", tool)))

	var from := fps_cam.global_position
	var to := from - fps_cam.global_basis.z * reach
	var q := PhysicsRayQueryParameters3D.create(from, to, 4294967295, [player.get_rid()])
	var hit := fps_cam.get_world_3d().direct_space_state.intersect_ray(q)
	if hit.is_empty():
		_clear_outline()
		return

	var pm := _resolve_paintable(hit["collider"])
	if pm == null or bool(pm.get("is_complete")):
		_clear_outline()
		return

	var aid := str(pm.get("area_id"))
	if gs != null and not aid.is_empty() and aid != "segredo" and aid != "central":
		if not bool(gs.call("area_unlocked", aid)):
			_clear_outline()
			return

	var dist := from.distance_to(hit["position"])
	_apply_outline(pm, dist)


func _process_still_painting(player: Node3D, delta: float) -> void:
	if target_obj == null or not is_instance_valid(target_obj) or _still_cam == null or not is_instance_valid(_still_cam):
		exit_painting_mode()
		return

	# Auto-exit shortly after target object finishes 100%
	if bool(target_obj.get("is_complete")):
		if _complete_exit_timer < 0.0:
			_complete_exit_timer = 0.85
		_complete_exit_timer -= delta
		if _complete_exit_timer <= 0.0:
			exit_painting_mode()
			return

	# 1. Camera controls locked to object center:
	#    Q / E = rotate around center, A / D = horizontal pan around center, W / S = vertical tilt, Scroll = zoom
	if _cam_tween == null or not _cam_tween.is_valid():
		var rot_dir := 0.0
		if Input.is_key_pressed(KEY_E):
			rot_dir += 1.0
		if Input.is_key_pressed(KEY_Q):
			rot_dir -= 1.0
		_target_yaw += rot_dir * 1.45 * delta

		var pan_x := 0.0
		if Input.is_key_pressed(KEY_D):
			pan_x += 1.0
		if Input.is_key_pressed(KEY_A):
			pan_x -= 1.0
		_target_yaw += pan_x * 1.15 * delta

		var tilt_y := 0.0
		if Input.is_key_pressed(KEY_W):
			tilt_y += 1.0
		if Input.is_key_pressed(KEY_S):
			tilt_y -= 1.0
		_target_pitch = clampf(_target_pitch + tilt_y * 1.15 * delta, -0.35, 1.38)

		var cam_smooth := 1.0 - exp(-delta * 12.0)
		_orbit_yaw = lerpf(_orbit_yaw, _target_yaw, cam_smooth)
		_orbit_pitch = lerpf(_orbit_pitch, _target_pitch, cam_smooth)
		_zoom_dist = lerpf(_zoom_dist, _target_zoom, cam_smooth)

		_still_cam.global_transform = _compute_camera_transform()

	# 2. Raycast from cursor
	var ray_from := _still_cam.project_ray_origin(_cursor_pos)
	var ray_dir := _still_cam.project_ray_normal(_cursor_pos)
	var ray_len := _zoom_dist + _box_extents.length() * 2.5
	var q := PhysicsRayQueryParameters3D.create(ray_from, ray_from + ray_dir * ray_len, 4294967295, [player.get_rid()])
	var hit := _still_cam.get_world_3d().direct_space_state.intersect_ray(q)

	var hit_pm: Node3D = null
	if not hit.is_empty():
		hit_pm = _resolve_paintable(hit["collider"])

	_last_hit_valid = (hit_pm == target_obj and is_instance_valid(target_obj) and not bool(target_obj.get("is_complete")))
	if not hit.is_empty():
		_last_hit_pos = hit["position"]
		_last_hit_norm = hit["normal"]
	else:
		_last_hit_pos = ray_from + ray_dir * (_zoom_dist * 0.65)
		_last_hit_norm = -ray_dir

	# Track mouse motion direction in 3D tangent plane for brush angle
	var mouse_delta := _cursor_pos - _last_cursor_pos
	_last_cursor_pos = _cursor_pos
	if mouse_delta.length_squared() > 1.0:
		var world_move := (_still_cam.global_basis.x * mouse_delta.x - _still_cam.global_basis.y * mouse_delta.y)
		var tangent := world_move - _last_hit_norm * world_move.dot(_last_hit_norm)
		if tangent.length_squared() > 0.0001:
			_stroke_dir = _stroke_dir.lerp(tangent.normalized(), 0.35).normalized()

	# 3. Paint execution
	_paint_cooldown = maxf(0.0, _paint_cooldown - delta)
	_splat_cd = maxf(0.0, _splat_cd - delta)
	_dry_cd = maxf(0.0, _dry_cd - delta)

	var gs := _get_gs()
	var tool: Dictionary = gs.call("current_tool") if gs != null else {"id": "pincel", "kind": "contact", "speed": 3.0, "half_a": 0.16, "half_b": 0.16, "shape": "ellipse"}
	var kind := str(tool.get("kind", "contact"))
	var want := Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT)
	if want and gs != null and not bool(gs.call("has_paint")):
		if _dry_cd <= 0.0:
			_dry_cd = 0.45
			var sfx := _get_sfx()
			if sfx != null:
				sfx.call("play", "sem_tinta", -6.0, 1.0, 0.06)
			gs.get("paint_empty").emit()
		want = false

	var painting := false
	var gained := 0.0
	var tv := player.get("tool_view") as Node3D

	if kind == "contact" or kind == "spray":
		if want and _last_hit_valid:
			painting = true
			var dist := ray_from.distance_to(_last_hit_pos)
			var reach := maxf(8.0, float(player.call("tool_reach", tool)))
			var spread := 1.0 if kind == "contact" else lerpf(0.55, 1.5, clampf(dist / reach, 0.0, 1.0))
			var wide := float(gs.call("up_mult", "largura")) if gs != null else 1.0
			var a := float(tool.get("half_a", 0.16)) * spread * wide
			var b := float(tool.get("half_b", 0.16)) * spread * wide
			var is_rect := str(tool.get("shape", "ellipse")) == "rect"
			var spd := float(player.call("paint_speed", tool))
			gained = _stroke_on_still(player, ray_from, _last_hit_pos, _last_hit_norm, a, b, is_rect, spd * delta)
			if gs != null and gained > 0.0:
				gs.call("use_paint", gained)
			if tv != null:
				tv.call("dip", target_obj.call("color_at", _last_hit_pos))
				if _splat_cd <= 0.0:
					_splat_cd = 0.07 if kind == "contact" else 0.12
					_spawn_splat_fx(_last_hit_pos, _last_hit_norm, 0.25 if kind == "contact" else 0.55, tv.call("tip_color"))
		else:
			_stroke_on = false
		if tv != null:
			tv.call("set_spraying", want and kind == "spray" and _last_hit_valid, _last_hit_pos, _last_hit_valid)
	elif kind == "throw" or kind == "cannon" or kind == "rapid":
		if want and _last_hit_valid and _paint_cooldown <= 0.0 and gs != null:
			_paint_cooldown = float(tool.get("cooldown", 0.5)) / maxf(0.1, float(gs.call("up_mult", "cadencia")))
			gs.call("use_paint", float(player.call("shot_cost", tool)))
			var r := float(tool.get("half_a", 2.0)) * float(gs.call("up_mult", "calibre"))
			target_obj.call("splash_grow", _last_hit_pos + _last_hit_norm * 0.15, r, 1.4, player)
			if tv != null:
				tv.call("dip", target_obj.call("color_at", _last_hit_pos))
				tv.call("recoil", 0.5)
				_spawn_splat_fx(_last_hit_pos, _last_hit_norm, 0.55, tv.call("tip_color"))
			var sfx := _get_sfx()
			if sfx != null:
				sfx.call("play_3d", str(tool.get("sound", "arremesso")), _last_hit_pos)
			painting = true
	elif kind == "jet":
		if want and _last_hit_valid and gs != null:
			painting = true
			var dt := float(tool.get("cooldown", 0.05)) / maxf(0.1, float(gs.call("up_mult", "cadencia")))
			var r := float(tool.get("half_a", 3.5)) * float(gs.call("up_mult", "calibre"))
			if _paint_cooldown <= 0.0:
				_paint_cooldown = dt
				var strength := minf(float(tool.get("speed", 650.0)) * dt / maxf(0.1, PI * r * r * 0.75), 4.0)
				target_obj.call("splash_grow", _last_hit_pos + _last_hit_norm * 0.25, r, strength, player)
				gs.call("use_paint", float(tool.get("speed", 650.0)) * dt * 0.05)
				gained = 0.01
			if tv != null:
				var muzzle: Vector3 = tv.call("muzzle_pos", _still_cam.global_position)
				tv.call("set_jet", true, muzzle, _last_hit_pos)
		elif tv != null:
			tv.call("set_jet", false, Vector3.ZERO, Vector3.ZERO)

	# 4. Update ToolView 3D transform to follow object surface shape!
	_update_3d_brush_pose(tv, kind, painting, delta)

	# 5. Audio intensity
	var shooter := kind in ["throw", "cannon", "rapid"]
	var target_int := (1.0 if gained > 0.0 else 0.45) if (painting and not shooter) else 0.0
	_paint_intensity = lerpf(_paint_intensity, target_int, 1.0 - exp(-delta * 12.0))
	var pl_loop := player.get("paint_loop") as AudioStreamPlayer
	if pl_loop != null and pl_loop.stream != null:
		if _paint_intensity > 0.03:
			if not pl_loop.playing:
				pl_loop.play()
			pl_loop.volume_db = linear_to_db(_paint_intensity) - 3.0
		elif pl_loop.playing:
			pl_loop.stop()

	# 6. Update UI overlay
	if overlay != null:
		var raw_name := str(target_obj.get("display_name"))
		var nice_name := tr(raw_name) if not raw_name.is_empty() else "Object"
		var pct := int(floor(float(target_obj.call("coverage")) * 100.0))
		var obj_txt := "%s — %d%% selesai" % [nice_name, pct]
		overlay.call("set_still_painting_ui", true, _cursor_pos, _last_hit_valid, painting, obj_txt)


func _update_3d_brush_pose(tv: Node3D, kind: String, painting: bool, delta: float) -> void:
	if tv == null or not is_instance_valid(tv) or _still_cam == null:
		return

	var to_cam := (_still_cam.global_position - _last_hit_pos).normalized()
	var desired_pos: Vector3
	var desired_basis: Basis

	if kind == "contact":
		# Contact brush/roller hugs the surface and aligns to surface normal + stroke direction
		var stand_off := 0.18 if painting else 0.28
		desired_pos = _last_hit_pos + _last_hit_norm * stand_off + to_cam * 0.14
		var forward := (-_last_hit_norm).normalized()
		var up_vec := _stroke_dir
		if absf(forward.dot(up_vec)) > 0.94:
			up_vec = Vector3.UP if absf(forward.y) < 0.9 else Vector3.RIGHT
		desired_basis = Basis.looking_at(forward, up_vec).orthonormalized()
		if painting:
			# Subtle physical brush stroke tilt while dragging
			desired_basis = desired_basis.rotated(desired_basis.x, sin(Time.get_ticks_msec() * 0.022) * 0.14)
	else:
		# Spray / Cannon / Jet floats slightly away from surface and aims at hit point
		desired_pos = _last_hit_pos + _last_hit_norm * 0.55 + to_cam * 0.55
		var aim_dir := (_last_hit_pos - desired_pos).normalized()
		if aim_dir.length_squared() < 0.001:
			aim_dir = -_still_cam.global_basis.z
		var up_ref := Vector3.UP if absf(aim_dir.y) < 0.92 else Vector3.RIGHT
		desired_basis = Basis.looking_at(aim_dir, up_ref).orthonormalized()

	var t := 1.0 - exp(-delta * 22.0)
	tv.global_position = tv.global_position.lerp(desired_pos, t)
	var cur_q := tv.global_transform.basis.orthonormalized().get_rotation_quaternion()
	var tgt_q := desired_basis.get_rotation_quaternion()
	tv.global_transform = Transform3D(Basis(cur_q.slerp(tgt_q, t)), tv.global_position)


func _stroke_on_still(player: Node3D, ray_from: Vector3, point: Vector3, normal: Vector3, a: float, b: float, is_rect: bool, budget_m2: float) -> float:
	var from := _stroke_last if (_stroke_on and _stroke_last.distance_to(point) < maxf(4.0, ray_from.distance_to(point) * 0.6)) else point
	_stroke_on = true
	_stroke_last = point

	var seg := point - from
	var length := seg.length()
	var area := (4.0 * a * b) if is_rect else (PI * a * b)
	var spacing := maxf(0.04, minf(a, b) * 0.7)
	var steps := clampi(ceili(length / spacing), 1, 24)
	var per_budget := budget_m2 / float(steps)
	var ray_dir := (point - ray_from).normalized()
	var ax := _stroke_dir
	var total_gained := 0.0

	var space := _still_cam.get_world_3d().direct_space_state
	for i in range(steps):
		var frac := float(i + 1) / float(steps) if steps > 1 else 1.0
		var p := from.lerp(point, frac)
		var q := PhysicsRayQueryParameters3D.create(ray_from, p + ray_dir * 0.35, 4294967295, [player.get_rid()])
		var h := space.intersect_ray(q)
		if h.is_empty():
			continue
		var pm := _resolve_paintable(h["collider"])
		if pm != target_obj:
			continue
		var strength := clampf(per_budget * 2.5 / maxf(0.02, area), 0.15, 1.0)
		var g := float(pm.call("stamp", h["position"], ray_dir, ax, a, b, is_rect, strength, player))
		total_gained += g
	return total_gained


func _spawn_splat_fx(pos: Vector3, normal: Vector3, size: float, color: Color) -> void:
	if _splat_scene == null:
		return
	var s := _splat_scene.instantiate()
	get_tree().current_scene.add_child(s)
	s.call("burst", pos, normal, size, color)


func apply_brush_jitter(strength_px: float = 95.0) -> void:
	var player := _get_player()
	if is_painting_mode:
		var vp_size := get_viewport().get_visible_rect().size
		var ang := randf() * TAU
		var mag := randf_range(strength_px * 0.65, strength_px)
		_cursor_pos.x = clampf(_cursor_pos.x + cos(ang) * mag, 12.0, maxf(24.0, vp_size.x - 12.0))
		_cursor_pos.y = clampf(_cursor_pos.y + sin(ang) * mag, 12.0, maxf(24.0, vp_size.y - 12.0))
		_stroke_on = false
		if player != null and is_instance_valid(player):
			var tv := player.get("tool_view") as Node3D
			if tv != null and is_instance_valid(tv):
				tv.call("recoil", 0.45)
	elif player != null and is_instance_valid(player):
		player.rotate_y(randf_range(-0.22, 0.22))
		player.call("add_trauma", 0.35)
