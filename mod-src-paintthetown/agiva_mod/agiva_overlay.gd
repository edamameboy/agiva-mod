extends CanvasLayer

const MAX_TOASTS := 4
const DISTRICT_LABELS := {
	"sua_rua": "1. Your Street",
	"vila": "2. Village",
	"praca": "3. Town Square",
	"orla": "4. Seafront",
	"centro": "5. Downtown",
	"porto": "6. Harbor",
	"torre": "7. The Tower",
}

var _status_panel: PanelContainer
var _ws_dot: ColorRect
var _win_label: Label
var _district_label: Label
var _toast_box: VBoxContainer
var _buff_box: VBoxContainer

var _paint_hint_panel: PanelContainer
var _paint_hint_label: Label
var _paint_obj_label: Label
var _cursor_control: Control

var _gacha_panel: PanelContainer
var _gacha_title: Label
var _gacha_slot: Label
var _gacha_sub: Label

var _blackout_rect: ColorRect
var _flash_rect: ColorRect
var _lock_panel: PanelContainer
var _lock_label: Label

var _blackout_timer: float = 0.0
var _flash_timer: float = 0.0
var _flash_duration: float = 0.5
var _flash_color: Color = Color.WHITE

var _toasts: Array[Dictionary] = []
var _buffs: Dictionary = {} # key -> {label, remaining}

var _still_active: bool = false
var _cursor_pos: Vector2 = Vector2.ZERO
var _cursor_hover_paintable: bool = false
var _cursor_painting: bool = false


func _ready() -> void:
	layer = 120
	process_mode = Node.PROCESS_MODE_ALWAYS
	_build_ui()


func _build_ui() -> void:
	# 1. Fullscreen Flash & Blackout
	_blackout_rect = ColorRect.new()
	_blackout_rect.set_anchors_preset(Control.PRESET_FULL_RECT)
	_blackout_rect.color = Color(0.02, 0.02, 0.03, 0.98)
	_blackout_rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_blackout_rect.visible = false
	add_child(_blackout_rect)

	_flash_rect = ColorRect.new()
	_flash_rect.set_anchors_preset(Control.PRESET_FULL_RECT)
	_flash_rect.color = Color(1, 1, 1, 0)
	_flash_rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_flash_rect.visible = false
	add_child(_flash_rect)

	# 2. Top-Center/Right Compact Agiva Status + WIN Counter
	_status_panel = PanelContainer.new()
	_status_panel.anchor_left = 0.5
	_status_panel.anchor_right = 0.5
	_status_panel.anchor_top = 0.0
	_status_panel.offset_left = -165
	_status_panel.offset_right = 165
	_status_panel.offset_top = 12
	_status_panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_status_panel.add_theme_stylebox_override("panel", _make_panel_style(Color(0.08, 0.10, 0.14, 0.82), Color(1, 1, 1, 0.18), 12))
	add_child(_status_panel)

	var hbox := HBoxContainer.new()
	hbox.alignment = BoxContainer.ALIGNMENT_CENTER
	hbox.add_theme_constant_override("separation", 10)
	hbox.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_status_panel.add_child(hbox)

	_ws_dot = ColorRect.new()
	_ws_dot.custom_minimum_size = Vector2(10, 10)
	_ws_dot.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_ws_dot.color = Color(0.95, 0.30, 0.30)
	_ws_dot.mouse_filter = Control.MOUSE_FILTER_IGNORE
	hbox.add_child(_ws_dot)

	_win_label = Label.new()
	_win_label.text = "WIN 0/0"
	_win_label.add_theme_font_size_override("font_size", 17)
	_win_label.add_theme_color_override("font_color", Color(1.0, 0.88, 0.35))
	hbox.add_child(_win_label)

	var sep := Label.new()
	sep.text = "|"
	sep.add_theme_color_override("font_color", Color(1, 1, 1, 0.35))
	hbox.add_child(sep)

	_district_label = Label.new()
	_district_label.text = "1. Your Street (0%)"
	_district_label.add_theme_font_size_override("font_size", 14)
	_district_label.add_theme_color_override("font_color", Color(0.92, 0.96, 1.0))
	hbox.add_child(_district_label)

	# 3. Toast Feed (Top-Right below WIN / safe margin)
	_toast_box = VBoxContainer.new()
	_toast_box.anchor_left = 1.0
	_toast_box.anchor_right = 1.0
	_toast_box.anchor_top = 0.0
	_toast_box.offset_left = -350
	_toast_box.offset_right = -16
	_toast_box.offset_top = 68
	_toast_box.add_theme_constant_override("separation", 6)
	_toast_box.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_toast_box)

	# 4. Active Buffs (Left side)
	_buff_box = VBoxContainer.new()
	_buff_box.anchor_left = 0.0
	_buff_box.anchor_top = 0.0
	_buff_box.offset_left = 16
	_buff_box.offset_top = 135
	_buff_box.add_theme_constant_override("separation", 5)
	_buff_box.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_buff_box)

	# 5. Still-Camera Painting Mode Cursor + Hint Bar
	_cursor_control = _StillCursorDraw.new()
	_cursor_control.set_anchors_preset(Control.PRESET_FULL_RECT)
	_cursor_control.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_cursor_control.visible = false
	add_child(_cursor_control)

	_paint_hint_panel = PanelContainer.new()
	_paint_hint_panel.anchor_left = 0.5
	_paint_hint_panel.anchor_right = 0.5
	_paint_hint_panel.anchor_top = 1.0
	_paint_hint_panel.anchor_bottom = 1.0
	_paint_hint_panel.offset_left = -410
	_paint_hint_panel.offset_right = 410
	_paint_hint_panel.offset_top = -78
	_paint_hint_panel.offset_bottom = -14
	_paint_hint_panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_paint_hint_panel.visible = false
	_paint_hint_panel.add_theme_stylebox_override("panel", _make_panel_style(Color(0.06, 0.08, 0.12, 0.86), Color(1.0, 0.88, 0.35, 0.65), 10))
	add_child(_paint_hint_panel)

	var pvbox := VBoxContainer.new()
	pvbox.alignment = BoxContainer.ALIGNMENT_CENTER
	pvbox.add_theme_constant_override("separation", 2)
	pvbox.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_paint_hint_panel.add_child(pvbox)

	_paint_obj_label = Label.new()
	_paint_obj_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_paint_obj_label.add_theme_font_size_override("font_size", 15)
	_paint_obj_label.add_theme_color_override("font_color", Color(1.0, 0.92, 0.45))
	pvbox.add_child(_paint_obj_label)

	_paint_hint_label = Label.new()
	_paint_hint_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_paint_hint_label.text = "Mouse: Gerak Kuas  |  Tahan Klik Kiri: Cat  |  WASD: Pan & Tilt  |  Q / E: Putar  |  Scroll: Zoom  |  1-9: Alat  |  Klik Kanan / ESC: Keluar"
	_paint_hint_label.add_theme_font_size_override("font_size", 13)
	_paint_hint_label.add_theme_color_override("font_color", Color(0.92, 0.95, 1.0))
	pvbox.add_child(_paint_hint_label)

	# 6. Gacha Roulette Panel
	_gacha_panel = PanelContainer.new()
	_gacha_panel.anchor_left = 0.5
	_gacha_panel.anchor_right = 0.5
	_gacha_panel.anchor_top = 0.22
	_gacha_panel.offset_left = -210
	_gacha_panel.offset_right = 210
	_gacha_panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_gacha_panel.visible = false
	_gacha_panel.add_theme_stylebox_override("panel", _make_panel_style(Color(0.09, 0.06, 0.16, 0.94), Color(1.0, 0.78, 0.25, 0.95), 14))
	add_child(_gacha_panel)

	var gvbox := VBoxContainer.new()
	gvbox.alignment = BoxContainer.ALIGNMENT_CENTER
	gvbox.add_theme_constant_override("separation", 6)
	gvbox.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_gacha_panel.add_child(gvbox)

	_gacha_title = Label.new()
	_gacha_title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_gacha_title.text = "GACHA SPIN!"
	_gacha_title.add_theme_font_size_override("font_size", 15)
	_gacha_title.add_theme_color_override("font_color", Color(0.75, 0.85, 1.0))
	gvbox.add_child(_gacha_title)

	_gacha_slot = Label.new()
	_gacha_slot.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_gacha_slot.text = "..."
	_gacha_slot.add_theme_font_size_override("font_size", 22)
	_gacha_slot.add_theme_color_override("font_color", Color(1.0, 0.90, 0.30))
	gvbox.add_child(_gacha_slot)

	_gacha_sub = Label.new()
	_gacha_sub.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_gacha_sub.text = ""
	_gacha_sub.add_theme_font_size_override("font_size", 13)
	_gacha_sub.add_theme_color_override("font_color", Color(0.85, 0.88, 0.95))
	gvbox.add_child(_gacha_sub)

	# 7. Auth Lock Banner
	_lock_panel = PanelContainer.new()
	_lock_panel.set_anchors_preset(Control.PRESET_CENTER)
	_lock_panel.offset_left = -280
	_lock_panel.offset_right = 280
	_lock_panel.offset_top = -80
	_lock_panel.offset_bottom = 80
	_lock_panel.visible = false
	_lock_panel.add_theme_stylebox_override("panel", _make_panel_style(Color(0.28, 0.04, 0.05, 0.96), Color(1.0, 0.35, 0.35), 14))
	add_child(_lock_panel)

	_lock_label = Label.new()
	_lock_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_lock_label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	_lock_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_lock_label.add_theme_font_size_override("font_size", 18)
	_lock_label.add_theme_color_override("font_color", Color(1.0, 0.92, 0.92))
	_lock_panel.add_child(_lock_label)


func _make_panel_style(bg: Color, border: Color, radius: int) -> StyleBoxFlat:
	var st := StyleBoxFlat.new()
	st.bg_color = bg
	st.border_color = border
	st.set_border_width_all(2)
	st.set_corner_radius_all(radius)
	st.content_margin_left = 14
	st.content_margin_right = 14
	st.content_margin_top = 8
	st.content_margin_bottom = 8
	return st


func set_ws_connected(connected: bool) -> void:
	if _ws_dot != null:
		_ws_dot.color = Color(0.25, 0.95, 0.45) if connected else Color(0.95, 0.30, 0.30)


func update_win_display(wins: int, target: int, area_id: String, pct: float) -> void:
	if _win_label != null:
		_win_label.text = "WIN %d/%d" % [wins, target]
	if _district_label != null:
		var name_str: String = DISTRICT_LABELS.get(area_id, area_id.capitalize())
		_district_label.text = "%s (%d%%)" % [name_str, int(floor(pct * 100.0))]


func set_auth_lock(locked: bool, username: String) -> void:
	if _lock_panel == null:
		return
	_lock_panel.visible = locked
	if locked:
		_lock_label.text = "AKUN TIKTOK TIDAK TERDAFTAR\n@%s\nHubungkan akun yang terdaftar di Agiva Mod untuk membuka gameplay." % username


func show_toast(user: String, message: String, duration: float = 3.5) -> void:
	var panel := PanelContainer.new()
	panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	panel.add_theme_stylebox_override("panel", _make_panel_style(Color(0.08, 0.11, 0.17, 0.88), Color(0.35, 0.78, 1.0, 0.7), 10))
	var lbl := Label.new()
	lbl.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	lbl.add_theme_font_size_override("font_size", 14)
	lbl.add_theme_color_override("font_color", Color(0.96, 0.98, 1.0))
	if user.is_empty():
		lbl.text = message
	else:
		lbl.text = "@%s -> %s" % [user, message]
	panel.add_child(lbl)
	_toast_box.add_child(panel)
	_toasts.append({"node": panel, "ttl": duration})

	while _toasts.size() > MAX_TOASTS:
		var oldest: Dictionary = _toasts.pop_front()
		if is_instance_valid(oldest["node"]):
			oldest["node"].queue_free()


func set_buff_timer(key: String, label: String, remaining: float) -> void:
	if remaining <= 0.0:
		if _buffs.has(key):
			var entry: Dictionary = _buffs[key]
			if is_instance_valid(entry.get("node")):
				entry["node"].queue_free()
			_buffs.erase(key)
		return

	if not _buffs.has(key):
		var panel := PanelContainer.new()
		panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
		panel.add_theme_stylebox_override("panel", _make_panel_style(Color(0.10, 0.12, 0.18, 0.85), Color(1.0, 0.72, 0.25, 0.75), 8))
		var lbl := Label.new()
		lbl.add_theme_font_size_override("font_size", 13)
		lbl.add_theme_color_override("font_color", Color(1.0, 0.94, 0.78))
		panel.add_child(lbl)
		_buff_box.add_child(panel)
		_buffs[key] = {"node": panel, "lbl": lbl, "label": label, "remaining": remaining}
	var item: Dictionary = _buffs[key]
	item["label"] = label
	item["remaining"] = remaining
	if is_instance_valid(item.get("lbl")):
		item["lbl"].text = "%s: %.1fs" % [label, remaining]


func trigger_blackout(duration: float) -> void:
	_blackout_timer = maxf(_blackout_timer, duration)
	if _blackout_rect != null:
		_blackout_rect.visible = true


func trigger_flash(color: Color, duration: float = 0.5) -> void:
	_flash_color = color
	_flash_duration = maxf(0.1, duration)
	_flash_timer = _flash_duration
	if _flash_rect != null:
		_flash_rect.visible = true


func show_gacha(user: String, slot_text: String, sub_text: String = "") -> void:
	if _gacha_panel == null:
		return
	_gacha_panel.visible = true
	_gacha_title.text = "GACHA SPIN (%s)" % ("@" + user if not user.is_empty() else "Viewer")
	_gacha_slot.text = slot_text
	_gacha_sub.text = sub_text


func hide_gacha() -> void:
	if _gacha_panel != null:
		_gacha_panel.visible = false


func set_still_painting_ui(active: bool, cursor_pos: Vector2, hover_paintable: bool, painting: bool, obj_text: String = "") -> void:
	_still_active = active
	_cursor_pos = cursor_pos
	_cursor_hover_paintable = hover_paintable
	_cursor_painting = painting

	if _paint_hint_panel != null:
		_paint_hint_panel.visible = active
		if active:
			_paint_obj_label.text = obj_text
	if _cursor_control != null:
		_cursor_control.visible = active
		if active:
			_cursor_control.set("cursor_pos", cursor_pos)
			_cursor_control.set("hover_paintable", hover_paintable)
			_cursor_control.set("painting", painting)
			_cursor_control.queue_redraw()


func _process(delta: float) -> void:
	# Update toasts
	var i := _toasts.size() - 1
	while i >= 0:
		_toasts[i]["ttl"] -= delta
		if _toasts[i]["ttl"] <= 0.0:
			var n: Node = _toasts[i]["node"]
			if is_instance_valid(n):
				n.queue_free()
			_toasts.remove_at(i)
		i -= 1

	# Blackout timer
	if _blackout_timer > 0.0:
		_blackout_timer -= delta
		if _blackout_timer <= 0.0 and _blackout_rect != null:
			_blackout_rect.visible = false

	# Flash timer
	if _flash_timer > 0.0 and _flash_rect != null:
		_flash_timer -= delta
		if _flash_timer <= 0.0:
			_flash_rect.visible = false
		else:
			var alpha := clampf(_flash_timer / _flash_duration, 0.0, 1.0) * 0.45
			_flash_rect.color = Color(_flash_color.r, _flash_color.g, _flash_color.b, alpha)


class _StillCursorDraw extends Control:
	var cursor_pos: Vector2 = Vector2.ZERO
	var hover_paintable: bool = false
	var painting: bool = false

	func _draw() -> void:
		var radius := 11.0 if not painting else 8.5
		var ring_col := Color(0.35, 1.0, 0.55, 0.95) if hover_paintable else Color(1.0, 1.0, 1.0, 0.75)
		if painting:
			ring_col = Color(1.0, 0.90, 0.30, 1.0)
		draw_arc(cursor_pos, radius + 1.5, 0.0, TAU, 28, Color(0, 0, 0, 0.65), 3.0, true)
		draw_arc(cursor_pos, radius, 0.0, TAU, 28, ring_col, 2.0, true)
		draw_circle(cursor_pos, 2.8, ring_col)
