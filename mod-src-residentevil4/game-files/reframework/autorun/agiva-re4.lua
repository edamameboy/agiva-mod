-- Agiva RE4 Remake Interactive Mod for REFramework
-- Connects to agiva-mod via HttpBridge.dll (:8082) <- agiva-re4-bridge.js <- ws://127.0.0.1:7827

local HttpBridge = require("HttpBridge")

-- ============================================================================
-- 1. LOGGER
-- ============================================================================
local Logger = {}
local LOG_FILE = "AgivaRE4.log"

function Logger.init()
    local f = io.open(LOG_FILE, "w")
    if f then
        f:write("=== Agiva RE4 Mod Log Initialized ===\n")
        f:close()
    end
end

function Logger.log(msg)
    local ts = os.date("%H:%M:%S")
    local line = string.format("[%s] %s", ts, tostring(msg))
    print("[AgivaRE4] " .. tostring(msg))
    local f = io.open(LOG_FILE, "a")
    if f then
        f:write(line .. "\n")
        f:close()
    end
end

-- ============================================================================
-- 2. TIMER SCHEDULER
-- ============================================================================
local Timer = {
    events = {},
    next_id = 1,
    last_time = os.clock()
}

function Timer.ScheduleDelayedEvent(fn, delay)
    local id = Timer.next_id
    Timer.next_id = id + 1
    Timer.events[id] = {
        id = id,
        fn = fn,
        kind = "delayed",
        elapsed = 0,
        delay = delay or 0
    }
    return id
end

function Timer.ScheduleRepeatingEvent(fn, interval, max_duration)
    local id = Timer.next_id
    Timer.next_id = id + 1
    Timer.events[id] = {
        id = id,
        fn = fn,
        kind = "repeating",
        elapsed = 0,
        delay = interval or 0.5,
        max_duration = max_duration or -1,
        last_exec = 0
    }
    return id
end

function Timer.CancelEvent(id)
    if id then
        Timer.events[id] = nil
    end
end

function Timer.Update()
    local now = os.clock()
    local dt = now - Timer.last_time
    Timer.last_time = now
    if dt > 0.1 or dt < 0 then
        dt = 0.033
    end

    local ids = {}
    for id in pairs(Timer.events) do
        table.insert(ids, id)
    end

    for _, id in ipairs(ids) do
        local ev = Timer.events[id]
        if ev then
            ev.elapsed = ev.elapsed + dt
            if ev.kind == "delayed" then
                if ev.elapsed >= ev.delay then
                    pcall(ev.fn)
                    Timer.events[id] = nil
                end
            elseif ev.kind == "repeating" then
                if ev.max_duration > 0 and ev.elapsed >= ev.max_duration then
                    Timer.events[id] = nil
                elseif ev.elapsed - ev.last_exec >= ev.delay then
                    pcall(ev.fn)
                    ev.last_exec = ev.elapsed
                end
            end
        end
    end
end

-- ============================================================================
-- 3. GAME HELPERS & DATABASES
-- ============================================================================
local Helpers = {}

function Helpers.GetCharacterManager()
    return sdk.get_managed_singleton("chainsaw.CharacterManager")
end

function Helpers.GetPlayer()
    local mgr = Helpers.GetCharacterManager()
    if not mgr then return nil end
    local ok, res = pcall(function() return mgr:call("getPlayerContextRef") end)
    if ok then return res end
    return nil
end

function Helpers.GetInventoryManager()
    return sdk.get_managed_singleton("chainsaw.InventoryManager")
end

function Helpers.GetPlayerCommonParams()
    local scene_mgr = sdk.get_native_singleton("via.SceneManager")
    local scene_td = sdk.find_type_definition("via.SceneManager")
    if not scene_mgr or not scene_td then return nil end
    local scene = sdk.call_native_func(scene_mgr, scene_td, "get_CurrentScene")
    if not scene then return nil end

    local head_names = {
        "ch0a0z0_head",
        "ch3a8z0_head",
        "ch6i0z0_head",
        "ch6i1z0_head",
        "ch6i2z0_head",
        "ch6i3z0_head",
        "ch6i5z0_head"
    }
    local head_obj = nil
    for _, name in ipairs(head_names) do
        head_obj = scene:call("findGameObject(System.String)", name)
        if head_obj then break end
    end
    if not head_obj then return nil end
    return head_obj:call("getComponent(System.Type)", sdk.typeof("chainsaw.PlayerCommonParameter"))
end

function Helpers.WarpBody(body_go)
    if not body_go then return end
    local ctrl = body_go:call("getComponent(System.Type)", sdk.typeof("via.physics.CharacterController"))
    if ctrl then
        pcall(function() ctrl:call("warp") end)
    end
end

local ITEM_DB = {
    first_aid_spray      = { id = 114416000, count = 1,     label = "First Aid Spray" },
    herb_green           = { id = 114400000, count = 1,     label = "Green Herb" },
    herb_red             = { id = 114401600, count = 1,     label = "Red Herb" },
    herb_yellow          = { id = 114403200, count = 1,     label = "Yellow Herb" },
    herb_mixed_gry       = { id = 114412800, count = 1,     label = "Mixed Herb (G+R+Y)" },
    key_small            = { id = 119244800, count = 1,     label = "Small Key" },
    money_pesetas        = { id = 124000000, count = 10000, label = "10.000 Pesetas" },
    spam_pesetas         = { id = 124000000, count = 1000,  label = "1.000 Pesetas" },
    money_spinel         = { id = 120800000, count = 5,     label = "5 Spinels" },
    ammo_handgun         = { id = 112800000, count = 30,    label = "Handgun Ammo x30" },
    ammo_shotgun         = { id = 112803200, count = 10,    label = "Shotgun Shells x10" },
    ammo_rifle           = { id = 112804800, count = 10,    label = "Rifle Ammo x10" },
    ammo_smg             = { id = 112806400, count = 60,    label = "SMG Ammo x60" },
    ammo_magnum          = { id = 112801600, count = 5,     label = "Magnum Ammo x5" },
    grenade_hand         = { id = 277075456, count = 1,     label = "Hand Grenade" },
    grenade_flash        = { id = 277078656, count = 1,     label = "Flash Grenade" },
    grenade_heavy        = { id = 277077056, count = 1,     label = "Heavy Grenade" },
    weapon_sg09r         = { id = 274835456, count = 1,     label = "SG-09 R" },
    weapon_red9          = { id = 274838656, count = 1,     label = "Red9" },
    weapon_w870          = { id = 274995456, count = 1,     label = "W-870 Shotgun" },
    weapon_striker       = { id = 274998656, count = 1,     label = "Striker" },
    weapon_tmp           = { id = 275155456, count = 1,     label = "TMP" },
    weapon_stingray      = { id = 275477056, count = 1,     label = "Stingray" },
    weapon_broken_butterfly = { id = 275635456, count = 1,  label = "Broken Butterfly" },
    weapon_rpg           = { id = 276275456, count = 1,     label = "Rocket Launcher" },
    knife_combat         = { id = 276437056, count = 1,     label = "Combat Knife" }
}

local CHAR_DB = {
    ch8_0000 = 80000,
    ch8_1000 = 81000,
    ch8_1100 = 81100,
    ch8_g1z0 = 81101,
    ch8_g5z0 = 81102,
    ch8_g9z0 = 81103,
    ch8_gaz0 = 81104,
    ch8_g3z0 = 81105,
    ch8_g0z0 = 81106,
    ch8_g2z0 = 81107,
    ch8_g4z0 = 81108,
    ch7_k0z0 = 81109,
    ch0_a0z0 = 100000,
    ch0_a1z0 = 110000,
    ch1_c0z0 = 200000, -- Ganado Villager
    ch1_c0z1 = 200001, -- Zealot Cultist
    ch1_c0z2 = 200002, -- Soldier
    ch1_d1z1 = 200003, -- Dr. Salvador (Chainsaw)
    ch1_d2z0 = 200004, -- Bella Sisters
    ch1_d3z0 = 200005, -- Colmillo (Dog)
    ch1_f0z0 = 200006, -- Brute
    ch1_f1z0 = 200007, -- Armadura
    ch1_d0z0 = 200008, -- Garrador
    ch1_e0z0 = 200009, -- Plaga Spider
    ch1_c8z0 = 200010, -- Novistador
    ch1_b7z0 = 200011,
    ch1_d4z0 = 200012,
    ch1_f7z0 = 200013,
    ch1_d5z0 = 200014, -- Regenerador
    ch1_f2z0 = 200015, -- El Gigante
    ch1_d6z0 = 200016,
    ch1_f6z0 = 200017, -- Verdugo
    ch1_f8z0 = 200018,
    ch1_b5z1 = 200019,
    ch1_f4z1 = 200020,
    ch1_f5z1 = 200021,
    ch4_d7z0 = 200022, -- Mendez
    ch4_f9z0 = 200023, -- Salazar
    ch4_faz0 = 200024, -- Krauser
    ch4_faz1 = 200025,
    ch1_fcz0 = 200026,
    ch1_fdz0 = 200027,
    ch4_fez0 = 200028, -- Saddler
    ch4_fbz0 = 200029
}

-- ============================================================================
-- 4. CONFIG & SHARED STATE
-- ============================================================================
local State = {
    show_overlay = true,
    show_world_nametags = true,
    debug_nav = false,
    auth = {
        status = "waiting", -- "waiting" | "authorized" | "locked"
        locked = false,
        was_locked = false,
        username = "",
        ws_connected = false
    },
    active_buffs = {},      -- [group_key] = { id, label, viewer, time_left, max_time, color, payload, on_tick, on_stop }
    toasts = {},            -- array of { viewer, label, time_left, max_time, color }
    gacha = {
        active = false,
        phase = "idle",     -- "idle" | "spinning" | "revealed"
        elapsed = 0,
        next_step_at = 0,
        step_interval = 0.05,
        current_index = 1,
        winner = nil,
        viewer = "Viewer",
        pool = {}
    }
}

-- ============================================================================
-- 5. VIRTUAL NAVIGATION GRAPH
-- ============================================================================
local VirtualNav = {
    CELL_SIZE = 1.5,
    MERGE_DIST = 6.25,
    LINK_DIST = 5.0,
    MAX_NODES = 2500,
    nodes = {},
    order = {},
    grid = {},
    next_id = 0,
    last_node = nil,
    last_pos = nil
}

local function dist_sq(a, b)
    local dx = a.x - b.x
    local dy = a.y - b.y
    local dz = a.z - b.z
    return dx * dx + dy * dy + dz * dz
end

local function cell_key(pos)
    local cx = math.floor(pos.x / VirtualNav.CELL_SIZE)
    local cy = math.floor(pos.y / VirtualNav.CELL_SIZE)
    local cz = math.floor(pos.z / VirtualNav.CELL_SIZE)
    return string.format("%d_%d_%d", cx, cy, cz)
end

local function remove_from_grid(key, node_id)
    local list = VirtualNav.grid[key]
    if not list then return end
    for i, id in ipairs(list) do
        if id == node_id then
            table.remove(list, i)
            if #list == 0 then
                VirtualNav.grid[key] = nil
            end
            return
        end
    end
end

local function add_nav_node(pos, kind)
    VirtualNav.next_id = VirtualNav.next_id + 1
    local id = VirtualNav.next_id
    local node = { id = id, x = pos.x, y = pos.y, z = pos.z, kind = kind, neighbors = {} }
    VirtualNav.nodes[id] = node

    local key = cell_key(pos)
    if not VirtualNav.grid[key] then VirtualNav.grid[key] = {} end
    table.insert(VirtualNav.grid[key], id)
    table.insert(VirtualNav.order, id)

    if #VirtualNav.order > VirtualNav.MAX_NODES then
        local old_id = table.remove(VirtualNav.order, 1)
        local old_node = VirtualNav.nodes[old_id]
        if old_node then
            remove_from_grid(cell_key(old_node), old_id)
            for nb_id in pairs(old_node.neighbors) do
                if VirtualNav.nodes[nb_id] then
                    VirtualNav.nodes[nb_id].neighbors[old_id] = nil
                end
            end
            VirtualNav.nodes[old_id] = nil
        end
    end
    return node
end

local function find_nearest_node(pos, max_sq)
    local cx = math.floor(pos.x / VirtualNav.CELL_SIZE)
    local cy = math.floor(pos.y / VirtualNav.CELL_SIZE)
    local cz = math.floor(pos.z / VirtualNav.CELL_SIZE)
    local best = nil
    local best_sq = max_sq

    for ox = -1, 1 do
        for oy = -1, 1 do
            for oz = -1, 1 do
                local key = string.format("%d_%d_%d", cx + ox, cy + oy, cz + oz)
                local list = VirtualNav.grid[key]
                if list then
                    for _, id in ipairs(list) do
                        local n = VirtualNav.nodes[id]
                        if n then
                            local d = dist_sq(pos, n)
                            if d < best_sq then
                                best_sq = d
                                best = n
                            end
                        end
                    end
                end
            end
        end
    end
    return best
end

function VirtualNav.ingest_node(pos, prev_id, kind)
    local player = Helpers.GetPlayer()
    if player then
        local body = player:call("get_BodyGameObject")
        local tf = body and body:call("get_Transform")
        local ppos = tf and tf:call("get_Position")
        if ppos and math.abs(pos.y - ppos.y) > 1.0 then
            return prev_id
        end
    end

    local threshold = (VirtualNav.CELL_SIZE * VirtualNav.CELL_SIZE) * 0.5
    local nearest = find_nearest_node(pos, threshold)
    local curr_id
    if nearest then
        curr_id = nearest.id
        if kind == 1 then nearest.kind = 1 end
    else
        curr_id = add_nav_node(pos, kind).id
    end

    if prev_id and prev_id ~= curr_id and VirtualNav.nodes[prev_id] and VirtualNav.nodes[curr_id] then
        local d = dist_sq(VirtualNav.nodes[prev_id], VirtualNav.nodes[curr_id])
        if d < VirtualNav.LINK_DIST * VirtualNav.LINK_DIST then
            VirtualNav.nodes[prev_id].neighbors[curr_id] = true
            VirtualNav.nodes[curr_id].neighbors[prev_id] = true
        end
    end
    return curr_id
end

function VirtualNav.update()
    local player = Helpers.GetPlayer()
    if not player then return end
    local ok, pos = pcall(function()
        local body = player:call("get_BodyGameObject")
        local tf = body and body:call("get_Transform")
        return tf and tf:call("get_Position")
    end)
    if not ok or not pos then return end

    local pt = { x = pos.x, y = pos.y, z = pos.z }
    if VirtualNav.last_pos and dist_sq(pt, VirtualNav.last_pos) > VirtualNav.LINK_DIST * VirtualNav.LINK_DIST then
        VirtualNav.last_node = nil
    end
    VirtualNav.last_node = VirtualNav.ingest_node(pt, VirtualNav.last_node, 1)
    VirtualNav.last_pos = pt
end

function VirtualNav.get_spawn_pos(min_r, max_r)
    if not VirtualNav.last_node or not VirtualNav.nodes[VirtualNav.last_node] then
        return nil
    end
    local anchor = VirtualNav.nodes[VirtualNav.last_node]
    local min_sq = (min_r or 2) * (min_r or 2)
    local max_sq = (max_r or 5) * (max_r or 5)
    local candidates = {}
    local scanned = 0

    for i = #VirtualNav.order, 1, -1 do
        local n = VirtualNav.nodes[VirtualNav.order[i]]
        if n then
            local d = dist_sq(n, anchor)
            if d >= min_sq and d <= max_sq then
                table.insert(candidates, n)
            end
        end
        scanned = scanned + 1
        if scanned > 500 then break end
    end

    if #candidates > 0 then
        return candidates[math.random(1, #candidates)]
    end
    return nil
end

-- ============================================================================
-- 6. WORLD OVERLAY (3D VIEWER NAMETAGS OVER ENEMIES)
-- ============================================================================
local WorldOverlay = {
    entries = {},
    fonts = {},
    ready = false,
    MIN_SIZE = 13,
    MAX_SIZE = 28,
    MIN_DIST = 4,
    MAX_DIST = 25,
    CULL_DIST = 60
}

function WorldOverlay.add(game_obj, main_text, sub_text, target_tf, main_color, sub_color)
    WorldOverlay.entries[game_obj] = {
        game_obj = game_obj,
        text_main = main_text,
        text_sub = sub_text,
        target = target_tf,
        color_main = main_color or 0xFF00FF7F,
        color_sub = sub_color or main_color or 0xFFFFD700
    }
end

function WorldOverlay.remove(game_obj)
    if game_obj then
        WorldOverlay.entries[game_obj] = nil
    end
end

local function init_world_fonts()
    if not d2d then return end
    for sz = WorldOverlay.MIN_SIZE, WorldOverlay.MAX_SIZE do
        WorldOverlay.fonts[sz] = d2d.Font.new("Verdana", sz, true)
    end
    WorldOverlay.ready = true
end

local function draw_world_nametags()
    if not State.show_world_nametags or not WorldOverlay.ready then return end
    if not WorldOverlay.fonts[WorldOverlay.MIN_SIZE] then return end

    local cam = sdk.get_primary_camera()
    if not cam then return end
    local ok_cam, cam_pos = pcall(function()
        local go = cam:call("get_GameObject")
        local tf = go and go:call("get_Transform")
        return tf and tf:call("get_Position")
    end)
    if not ok_cam or not cam_pos then return end

    for key, entry in pairs(WorldOverlay.entries) do
        local valid = false
        if entry.game_obj and sdk.is_managed_object(entry.game_obj) then
            pcall(function() valid = entry.game_obj:call("get_Valid") end)
        end
        if not valid then
            WorldOverlay.entries[key] = nil
        else
            local ok_pos, tpos = pcall(function() return entry.target:call("get_Position") end)
            if ok_pos and tpos then
                local d = (tpos - cam_pos):length()
                if d < WorldOverlay.CULL_DIST then
                    local t = (d - WorldOverlay.MIN_DIST) / (WorldOverlay.MAX_DIST - WorldOverlay.MIN_DIST)
                    if t < 0 then t = 0 elseif t > 1 then t = 1 end
                    local sz = math.floor(WorldOverlay.MAX_SIZE - t * (WorldOverlay.MAX_SIZE - WorldOverlay.MIN_SIZE))
                    local font = WorldOverlay.fonts[sz] or WorldOverlay.fonts[WorldOverlay.MIN_SIZE]
                    local y_off = 0.35 + t * 0.4
                    local world_pt = Vector3f.new(tpos.x, tpos.y + y_off, tpos.z)
                    local screen_pt = draw.world_to_screen(world_pt)
                    if screen_pt then
                        local gap = 5
                        local mw, mh = font:measure(entry.text_main)
                        local sw = 0
                        if entry.text_sub and entry.text_sub ~= "" then
                            sw = font:measure(entry.text_sub)
                        end
                        local total_w = mw + (sw > 0 and (gap + sw) or 0)
                        local x = screen_pt.x - total_w * 0.5
                        local y = screen_pt.y - mh * 0.5
                        d2d.text(font, entry.text_main, x + 2, y + 2, 0xFF000000)
                        d2d.text(font, entry.text_main, x, y, entry.color_main)
                        if sw > 0 then
                            local sx = x + mw + gap
                            d2d.text(font, entry.text_sub, sx + 2, y + 2, 0xFF000000)
                            d2d.text(font, entry.text_sub, sx, y, entry.color_sub)
                        end
                    end
                end
            end
        end
    end
end

-- ============================================================================
-- 7. COMPACT 9:16 OVERLAY + GACHA SPIN + AUTH LOCK UI (D2D)
-- ============================================================================
local Overlay = {
    font_title = nil,
    font_body = nil,
    font_small = nil,
    font_big = nil,
    ready = false
}

local function argb(a, r, g, b)
    a = math.max(0, math.min(255, math.floor(a)))
    r = math.max(0, math.min(255, math.floor(r)))
    g = math.max(0, math.min(255, math.floor(g)))
    b = math.max(0, math.min(255, math.floor(b)))
    return ((a * 256 + r) * 256 + g) * 256 + b
end

function Overlay.push_toast(viewer, label, color)
    table.insert(State.toasts, 1, {
        viewer = tostring(viewer or "Viewer"),
        label = tostring(label or "Effect"),
        time_left = 3.5,
        max_time = 3.5,
        color = color or 0xFF38BDF8
    })
    while #State.toasts > 4 do
        table.remove(State.toasts)
    end
end

local function init_overlay_fonts()
    if not d2d then return end
    Overlay.font_title = d2d.Font.new("Segoe UI", 15, true)
    Overlay.font_body  = d2d.Font.new("Segoe UI", 14, false)
    Overlay.font_small = d2d.Font.new("Segoe UI", 12, false)
    Overlay.font_big   = d2d.Font.new("Segoe UI", 22, true)
    Overlay.ready = true
    init_world_fonts()
end

local function draw_compact_916_hud()
    if not Overlay.ready then return end
    local sw, sh = d2d.surface_size()
    if not sw or sw <= 0 then return end

    -- 1. Unauthorized Fullscreen Lock Screen (highest priority)
    if State.auth.locked then
        d2d.fill_rect(0, 0, sw, sh, 0xCC0A0A10)
        local bw, bh = 520, 175
        local bx = (sw - bw) * 0.5
        local by = (sh - bh) * 0.5
        d2d.fill_rect(bx, by, bw, bh, 0xF21B0D12)
        d2d.outline_rect(bx, by, bw, bh, 3, 0xFFFF3B3B)

        local t1 = "AKUN TIKTOK BELUM TERDAFTAR"
        local t2 = "Username: @" .. (State.auth.username ~= "" and State.auth.username or "unknown")
        local t3 = "Mod & gameplay dikunci. Hubungi @mameboii di TikTok untuk aktivasi."
        local w1 = Overlay.font_big:measure(t1)
        local w2 = Overlay.font_title:measure(t2)
        local w3 = Overlay.font_body:measure(t3)

        d2d.text(Overlay.font_big, t1, (sw - w1) * 0.5, by + 26, 0xFFFF5252)
        d2d.text(Overlay.font_title, t2, (sw - w2) * 0.5, by + 76, 0xFFFFD54F)
        d2d.text(Overlay.font_body, t3, (sw - w3) * 0.5, by + 118, 0xFFE5E7EB)
        return
    end

    if not State.show_overlay then return end

    -- Top-center compact layout safe for 9:16 portrait crop (y = 20px clearance)
    local panel_w = 340
    local cx = (sw - panel_w) * 0.5
    local y = 20

    -- 2. Connection / Auth Status Pill
    local pill_h = 28
    d2d.fill_rect(cx, y, panel_w, pill_h, 0xC810141C)
    d2d.outline_rect(cx, y, panel_w, pill_h, 1, 0x66FFFFFF)

    local dot_col = 0xFFF59E0B -- waiting (amber)
    local status_txt = "AGIVA RE4  |  Menunggu Bridge/TikTok"
    if State.auth.status == "authorized" and State.auth.ws_connected then
        dot_col = 0xFF22C55E
        status_txt = string.format("AGIVA RE4  |  LIVE @%s", State.auth.username)
    elseif State.auth.ws_connected then
        dot_col = 0xFF38BDF8
        status_txt = "AGIVA RE4  |  WS Connected (Wait Auth)"
    end
    d2d.fill_rect(cx + 10, y + 9, 10, 10, dot_col)
    d2d.text(Overlay.font_small, status_txt, cx + 28, y + 6, 0xFFF3F4F6)
    y = y + pill_h + 6

    -- 3. Gacha Rolling Spin Card (top-center when active)
    if State.gacha.active and #State.gacha.pool > 0 then
        local gw, gh = panel_w, 72
        local is_rev = (State.gacha.phase == "revealed")
        local border = is_rev and 0xFFFFD700 or 0xFFA855F7
        d2d.fill_rect(cx, y, gw, gh, 0xEA171124)
        d2d.outline_rect(cx, y, gw, gh, 2, border)

        local hdr = is_rev
            and string.format("GACHA RESULT (@%s):", State.gacha.viewer)
            or string.format("GACHA SPINNING (@%s)...", State.gacha.viewer)
        d2d.text(Overlay.font_small, hdr, cx + 12, y + 8, is_rev and 0xFFFFD700 or 0xFFD8B4FE)

        local item = State.gacha.pool[State.gacha.current_index] or State.gacha.pool[1]
        local prize_txt = item and item.label or "..."
        local pw = Overlay.font_title:measure(prize_txt)
        d2d.text(Overlay.font_title, prize_txt, cx + math.max(12, (gw - pw) * 0.5), y + 34, is_rev and 0xFFFFFFFF or 0xFFE9D5FF)
        y = y + gh + 6
    end

    -- 4. Active Parallel Timed Buff Bars (max 5 visible)
    local buff_list = {}
    for _, b in pairs(State.active_buffs) do
        table.insert(buff_list, b)
    end
    table.sort(buff_list, function(a, b) return a.time_left > b.time_left end)

    local max_buffs = math.min(5, #buff_list)
    for i = 1, max_buffs do
        local b = buff_list[i]
        local bh = 28
        d2d.fill_rect(cx, y, panel_w, bh, 0xCC0F172A)
        local ratio = 0
        if b.max_time > 0 then
            ratio = math.max(0, math.min(1, b.time_left / b.max_time))
        end
        if ratio > 0 then
            d2d.fill_rect(cx, y + bh - 4, panel_w * ratio, 4, b.color or 0xFF38BDF8)
        end
        d2d.outline_rect(cx, y, panel_w, bh, 1, 0x44FFFFFF)

        local txt = string.format("%s (%.1fs)", b.label, math.max(0, b.time_left))
        d2d.text(Overlay.font_small, txt, cx + 10, y + 6, 0xFFFFFFFF)
        local vw = Overlay.font_small:measure("@" .. b.viewer)
        d2d.text(Overlay.font_small, "@" .. b.viewer, cx + panel_w - vw - 10, y + 6, 0xFF93C5FD)
        y = y + bh + 4
    end

    -- 5. Toast Notification Stack (max 3 visible)
    local max_toasts = math.min(3, #State.toasts)
    for i = 1, max_toasts do
        local t = State.toasts[i]
        local th = 24
        d2d.fill_rect(cx, y, panel_w, th, 0xB8090D16)
        d2d.fill_rect(cx, y, 4, th, t.color or 0xFF38BDF8)
        local msg = string.format("@%s -> %s", t.viewer, t.label)
        d2d.text(Overlay.font_small, msg, cx + 12, y + 4, 0xFFE5E7EB)
        y = y + th + 3
    end
end

if d2d then
    d2d.register(init_overlay_fonts, function()
        draw_world_nametags()
        draw_compact_916_hud()
    end)
else
    Logger.log("WARNING: reframework-d2d not available; overlays disabled.")
end

-- ============================================================================
-- 8. ENEMY TRACKER & SAFE 4-STAGE SPAWN SERVICE
-- ============================================================================
local EnemyTracker = {
    MAX_ENEMIES = 40,
    CORPSE_LINGER = 3.0,
    managed = {},
    nav_links = {}
}

local destroy_go_method = nil
pcall(function()
    local td = sdk.find_type_definition("via.GameObject")
    if td then destroy_go_method = td:get_method("destroy(via.GameObject)") end
end)

local function find_dict_entry(dict, target_go)
    if not dict or not target_go then return nil, nil end
    local target_addr = target_go:get_address()
    local enum = dict:call("GetEnumerator")
    while enum:call("MoveNext") do
        local cur = enum:call("get_Current")
        local val = cur:call("get_Value")
        local inst = val and val:call("get_Instance")
        if inst and inst:get_address() == target_addr then
            return cur:call("get_Key"), val
        end
    end
    return nil, nil
end

function EnemyTracker.despawn(ctx)
    local ok, err = pcall(function()
        if not ctx or not ctx:get_Valid() then return end
        local mgr = Helpers.GetCharacterManager()
        local coord = mgr and mgr:call("get_InstanceCoordinator")
        if not coord then return end

        local head_go = ctx:call("get_HeadGameObject")
        local body_go = ctx:call("get_BodyGameObject")
        local head_key = find_dict_entry(coord:get_field("InstantiatedHeadDict"), head_go)
        local body_key, body_entry = find_dict_entry(coord:get_field("InstantiatedBodyDict"), body_go)
        if not head_key or not body_key then return end

        if body_go then WorldOverlay.remove(body_go) end
        local cost_mgr = mgr:call("get_CostumeManager")
        if cost_mgr and body_go then
            cost_mgr:call("requestCostumeDiscard", body_go)
        end

        mgr:call("requestDestroyHead", head_key)
        mgr:call("requestDestroyBody", body_key)

        local head_upd = head_go and head_go:call("getComponent(System.Type)", sdk.typeof("chainsaw.CharacterHeadUpdater"))
        local body_upd = body_go and body_go:call("getComponent(System.Type)", sdk.typeof("chainsaw.CharacterBodyUpdater"))
        local parent_id = body_entry:call("get_ParentID")
        mgr:call("unregisterContext", parent_id)
        if head_upd then mgr:call("unregisterHead", head_upd) end
        if body_upd then mgr:call("unregisterBody", body_upd) end

        local code = parent_id:call("get_Code")
        Timer.ScheduleDelayedEvent(function()
            for _, obj in ipairs({ head_go, body_go }) do
                if obj and obj:get_Valid() and destroy_go_method then
                    pcall(destroy_go_method.call, destroy_go_method, nil, obj)
                end
            end
            local backup_db = mgr:get_field("<CharacterBackupDB>k__BackingField")
            if backup_db then
                pcall(function()
                    local rem = backup_db:get_type_definition():get_method("System.Collections.Generic.IDictionary<TKey,TValue>.Remove(System.UInt32)")
                    if rem then rem:call(backup_db, code) end
                end)
            end
        end, 0.5)
    end)
    EnemyTracker.nav_links[ctx] = nil
    if not ok then
        Logger.log("[Tracker] Despawn error: " .. tostring(err))
    end
end

function EnemyTracker.remove_from_pool(ctx)
    for i = #EnemyTracker.managed, 1, -1 do
        if EnemyTracker.managed[i] == ctx then
            table.remove(EnemyTracker.managed, i)
            break
        end
    end
end

function EnemyTracker.cull_oldest_if_full()
    if #EnemyTracker.managed < EnemyTracker.MAX_ENEMIES then return false end
    local oldest = table.remove(EnemyTracker.managed, 1)
    if oldest and oldest:get_Valid() then
        local body_go = oldest:call("get_BodyGameObject")
        if body_go then WorldOverlay.remove(body_go) end
        local hp = oldest:call("get_HitPoint")
        if hp and not hp:call("get_IsDead") then
            pcall(function() oldest:call("eliminate") end)
            return true
        end
    end
    if oldest then EnemyTracker.nav_links[oldest] = nil end
    return false
end

local function find_head_joint(tf)
    if not tf then return nil end
    for _, name in ipairs({ "PlagaHead", "head", "Head", "spine_3" }) do
        local j = tf:call("getJointByName", name)
        if j then return j end
    end
    return nil
end

function EnemyTracker.start(ctx, body_go, main_lbl, sub_lbl, main_col, sub_col, on_death)
    if not body_go or not ctx then return end
    local tf = body_go:call("get_Transform")
    if not tf then return end
    local head_joint = find_head_joint(tf)

    WorldOverlay.add(body_go, main_lbl or "Viewer", sub_lbl, head_joint or tf, main_col, sub_col)
    table.insert(EnemyTracker.managed, ctx)

    local function poll_enemy()
        local ok_v, valid = pcall(function() return body_go:call("get_Valid") end)
        if not ok_v or not valid then
            WorldOverlay.remove(body_go)
            EnemyTracker.remove_from_pool(ctx)
            EnemyTracker.nav_links[ctx] = nil
            return
        end

        local ok_p, pos = pcall(function() return tf:call("get_Position") end)
        if ok_p and pos then
            EnemyTracker.nav_links[ctx] = VirtualNav.ingest_node(
                { x = pos.x, y = pos.y, z = pos.z },
                EnemyTracker.nav_links[ctx],
                2
            )
        end

        local dead = false
        pcall(function()
            local hp = ctx:call("get_HitPoint")
            if hp then
                if hp:call("get_IsDead") or hp:call("get_CurrentHitPoint") <= 0 then
                    dead = true
                end
            end
            if not dead and ctx:call("get_IsEliminated") then
                dead = true
            end
        end)

        if dead then
            WorldOverlay.remove(body_go)
            EnemyTracker.remove_from_pool(ctx)
            EnemyTracker.nav_links[ctx] = nil
            if on_death then pcall(on_death) end
            Timer.ScheduleDelayedEvent(function()
                EnemyTracker.despawn(ctx)
            end, EnemyTracker.CORPSE_LINGER)
            return
        end

        Timer.ScheduleDelayedEvent(poll_enemy, 0.5)
    end

    Timer.ScheduleDelayedEvent(poll_enemy, 0.5)
end

local EnemyService = {
    MAX_QUEUE = 25,
    STAGE = { INIT = 1, WAIT_BODY = 2, WAIT_PHYSICS = 3, FINALIZE = 4 },
    STAGE_GROUP = 6970,
    TIMEOUT_SEC = 2.0,
    queue = {},
    active_job = nil,
    counter = 0
}

local function resolve_costume_preset(char_type)
    local fallback = 1106175613
    if not char_type or type(char_type) ~= "string" then return fallback end
    local clean = char_type:gsub("_", "")
    local cls_name = "chainsaw." .. clean:sub(1, 1):upper() .. clean:sub(2) .. "SpawnParam"
    local td = sdk.find_type_definition(cls_name)
    if not td then return fallback end
    local inst = td:create_instance()
    if not inst then return fallback end
    if td:get_method(".ctor") then pcall(function() inst:call(".ctor") end) end
    local ok, pid = pcall(function() return inst:call("get_CostumePresetID") end)
    if ok and pid and pid > 0 then return pid end
    return fallback
end

function EnemyService.enqueue(char_id, char_type, main_lbl, sub_lbl, main_col, sub_col, on_death)
    if #EnemyService.queue >= EnemyService.MAX_QUEUE then
        Logger.log("[Spawn] Queue full (" .. EnemyService.MAX_QUEUE .. "), dropping overflow spawn.")
        return
    end
    table.insert(EnemyService.queue, {
        id = char_id,
        type = char_type,
        main_label = main_lbl,
        sub_label = sub_lbl,
        main_color = main_col,
        sub_color = sub_col,
        on_death = on_death,
        attempt = 1
    })
end

function EnemyService.Update(dt)
    if not EnemyService.active_job then
        if #EnemyService.queue > 0 then
            EnemyTracker.cull_oldest_if_full()
            EnemyService.active_job = {
                req = table.remove(EnemyService.queue, 1),
                stage = EnemyService.STAGE.INIT,
                time_alive = 0,
                context_id = nil,
                body = nil,
                char_ctrl = nil
            }
        end
        return
    end

    local job = EnemyService.active_job
    job.time_alive = job.time_alive + dt
    if job.time_alive > EnemyService.TIMEOUT_SEC then
        if job.req.attempt < 2 then
            job.req.attempt = job.req.attempt + 1
            table.insert(EnemyService.queue, job.req)
        end
        EnemyService.active_job = nil
        return
    end

    if job.stage == EnemyService.STAGE.INIT then
        local mgr = Helpers.GetCharacterManager()
        local ctx_td = sdk.find_type_definition("chainsaw.ContextID")
        if not mgr or not ctx_td then return end
        local coord = mgr:call("get_InstanceCoordinator")
        if not coord then return end

        local ctx_id = ctx_td:create_instance()
        ctx_id:call(
            ".ctor(chainsaw.ContextID.EntityCategory, System.Int32, System.Int32, System.Int32)",
            0, 0, EnemyService.STAGE_GROUP, EnemyService.counter
        )
        EnemyService.counter = EnemyService.counter + 1

        local ok = pcall(function()
            mgr:call("requestCreateHead", ctx_id, job.req.id, 1)
            mgr:call("requestCreateBody", ctx_id, job.req.id, 1, nil)
            coord:call("addRefHead", job.req.id)
            coord:call("addRefBody", job.req.id)
            mgr:call("requestSpawn", ctx_id, ctx_id, job.req.id, 1, 1)
        end)
        if not ok then
            EnemyService.active_job = nil
            return
        end
        job.context_id = ctx_id
        job.stage = EnemyService.STAGE.WAIT_BODY

    elseif job.stage == EnemyService.STAGE.WAIT_BODY then
        local ok, body = pcall(function() return job.context_id:findObject(job.context_id) end)
        if ok and body then
            job.body = body
            job.stage = EnemyService.STAGE.WAIT_PHYSICS
        end

    elseif job.stage == EnemyService.STAGE.WAIT_PHYSICS then
        if not job.body then return end
        local cc = job.body:call("getComponent(System.Type)", sdk.typeof("via.physics.CharacterController"))
        if cc then
            job.char_ctrl = cc
            job.stage = EnemyService.STAGE.FINALIZE
        end

    elseif job.stage == EnemyService.STAGE.FINALIZE then
        local player = Helpers.GetPlayer()
        if not player then return end
        local p_body = player:call("get_BodyGameObject")
        local p_tf = p_body and p_body:call("get_Transform")
        local e_tf = job.body:call("get_Transform")

        if p_tf and e_tf then
            local ppos = p_tf:call("get_Position")
            local spawn_pos = Vector3f.new(ppos.x, ppos.y, ppos.z)
            local nav_pt = VirtualNav.get_spawn_pos(2, 5)
            if nav_pt then
                spawn_pos.x = nav_pt.x
                spawn_pos.y = nav_pt.y
                spawn_pos.z = nav_pt.z
            else
                local fwd = p_tf:call("get_AxisZ")
                spawn_pos.x = ppos.x + fwd.x * 4
                spawn_pos.y = ppos.y + 0.2
                spawn_pos.z = ppos.z + fwd.z * 4
            end
            e_tf:call("set_Position", spawn_pos)

            local dx = ppos.x - spawn_pos.x
            local dz = ppos.z - spawn_pos.z
            local len_sq = dx * dx + dz * dz
            if len_sq > 0.0001 then
                local inv = 1.0 / math.sqrt(len_sq)
                local nx = dx * inv
                local nz = dz * inv
                local half_w = math.max(0, (1.0 + nz) * 0.5)
                local qw = math.sqrt(half_w)
                local qy = (qw > 0.001) and (nx / (2.0 * qw)) or 1.0
                if qw <= 0.001 then qw = 0 end
                local rot = e_tf:call("get_Rotation")
                rot.x = 0
                rot.y = qy
                rot.z = 0
                rot.w = qw
                e_tf:call("set_Rotation", rot)
            end
        end

        local mgr = Helpers.GetCharacterManager()
        local ctx = mgr and mgr:call("getContextRef(chainsaw.ContextID)", job.context_id)
        if mgr and ctx then
            local cid = resolve_costume_preset(job.req.type)
            pcall(function()
                mgr:call(
                    "requestCostumeChange(chainsaw.CharacterContext, System.UInt32, System.Action`1<chainsaw.CostumeManager.Results>)",
                    ctx, cid, nil
                )
            end)
        end

        if job.char_ctrl then
            pcall(function()
                job.char_ctrl:call("set_Enabled", true)
                job.char_ctrl:call("warp")
            end)
        end

        EnemyTracker.start(
            ctx,
            job.body,
            job.req.main_label,
            job.req.sub_label,
            job.req.main_color,
            job.req.sub_color,
            job.req.on_death
        )
        EnemyService.active_job = nil
    end
end

-- ============================================================================
-- 9. RE4 HOOKS & GAMEPLAY STATE
-- ============================================================================
local Hooks = {
    auto_parry = false,
    rambo_mode = false,
    loot_festival = false,
    freeze_state = "idle", -- "idle" | "frozen" | "thawing"
    thaw_clock = 0,
    wide_fov_active = false,
    current_fov = 90,
    base_fov = nil,
    base_scale = nil,
    base_speed_params = {},
    speed_backup_ready = false,
    nuke_job = nil,
    rewind_history = {},
    rewind_active = false
}

local function install_hooks()
    -- Auto Parry & Evade
    pcall(function()
        local td = sdk.find_type_definition("chainsaw.PlayerHeadActionSign")
        if not td then return end
        local m_parry = td:get_method("updateParryRequest()")
        if m_parry then
            sdk.hook(m_parry, function(args)
                if not Hooks.auto_parry then return end
                local obj = sdk.to_managed_object(args[2])
                if not obj then return end
                local info = obj:call("get_ParryInfo")
                if info and info:call("get_IsEnable") then
                    info:call("set_RequestAction", true)
                    info:call("set_RequestReserve", true)
                end
            end, nil)
        end
        local m_avoid = td:get_method("updateAvoidRequest()")
        if m_avoid then
            sdk.hook(m_avoid, function(args)
                if not Hooks.auto_parry then return end
                local obj = sdk.to_managed_object(args[2])
                if not obj then return end
                local info = obj:call("get_AvoidInfo")
                if info and info:call("get_IsEnable") then
                    info:call("set_RequestAction", true)
                    info:call("set_RequestReserve", true)
                end
            end, nil)
        end
    end)

    -- Rambo Mode (Full-Auto + Infinite Ammo + Rapid Fire)
    pcall(function()
        local ptr_true = sdk.to_ptr(true)
        local eq = sdk.find_type_definition("chainsaw.PlayerEquipment")
        if eq then
            local m = eq:get_method("hasFullAutoGun")
            if m then
                sdk.hook(m, nil, function(ret) return Hooks.rambo_mode and ptr_true or ret end)
            end
        end
        local item_def = sdk.find_type_definition("chainsaw.ItemIDDefine")
        if item_def then
            local m = item_def:get_method("isInfiniteAmmo")
            if m then
                sdk.hook(m, nil, function(ret) return Hooks.rambo_mode and ptr_true or ret end)
            end
        end
        local inv = sdk.find_type_definition("chainsaw.gui.inventory.CsInventory")
        if inv then
            local m = inv:get_method("use(chainsaw.EquipType)")
            if m then
                sdk.hook(m, function()
                    if Hooks.rambo_mode then return sdk.PreHookResult.SKIP_ORIGINAL end
                end, nil)
            end
        end
        local gun = sdk.find_type_definition("chainsaw.Gun")
        if gun then
            local m1 = gun:get_method("get_RapidSpeed")
            if m1 then
                sdk.hook(m1, nil, function(ret)
                    return Hooks.rambo_mode and sdk.float_to_ptr(0.1) or ret
                end)
            end
            local m2 = gun:get_method("get_PumpActionRapidSpeed")
            if m2 then
                sdk.hook(m2, nil, function(ret)
                    return Hooks.rambo_mode and sdk.float_to_ptr(0.1) or ret
                end)
            end
        end
    end)

    -- Loot Festival (10x Drops)
    pcall(function()
        local drop = sdk.find_type_definition("chainsaw.DropItemManager")
        if not drop then return end
        local m1 = drop:get_method("requestGenerateRandomDrop(chainsaw.RandomDrop.Option, chainsaw.CharacterContext, via.GameObject, chainsaw.DropItemManager.GenerateItemOption)")
        if m1 then
            sdk.hook(m1, function(args)
                if not Hooks.loot_festival then return end
                local opt = sdk.to_managed_object(args[3])
                if opt then opt["Num"] = 10 end
            end, nil)
        end
        local m2 = drop:get_method("requestDrop(chainsaw.DropItemInfo, chainsaw.CharacterContext, via.GameObject, chainsaw.DropItemManager.GenerateItemOption)")
        if m2 then
            sdk.hook(m2, function(args)
                if not Hooks.loot_festival then return end
                local info = sdk.to_managed_object(args[3])
                if info and info["Num"] then info["Num"] = 10 end
            end, nil)
        end
    end)

    -- Freeze Enemies (Za Warudo)
    pcall(function()
        local function freeze_cb(args)
            if Hooks.freeze_state == "idle" then return end
            local obj = sdk.to_managed_object(args[2])
            if not obj then return end
            local body = obj:call("get_BodyGameObject")
            if not body then return end
            if Hooks.freeze_state == "frozen" then
                body:call("set_TimeScale", 0)
            elseif Hooks.freeze_state == "thawing" then
                body:call("set_TimeScale", 1)
            end
        end

        local targets = {
            { cls = "chainsaw.EnemyBaseContext", method = "canValidPositionSave" },
            { cls = "chainsaw.Ch1d3z0Context", method = "updateNearestPositionInfo" },
            { cls = "chainsaw.Ch1f6z0Context", method = "get_IsCombatReady" }
        }
        for _, t in ipairs(targets) do
            local td = sdk.find_type_definition(t.cls)
            if td then
                local m = td:get_method(t.method)
                if m then sdk.hook(m, freeze_cb, nil) end
            end
        end
    end)

    -- Wide FOV Rendering Hook
    re.on_pre_application_entry("BeginRendering", function()
        if Hooks.wide_fov_active then
            local cam = sdk.get_primary_camera()
            if cam then
                pcall(function() cam:call("set_FOV", Hooks.current_fov) end)
            end
        end
    end)
end

install_hooks()

-- ============================================================================
-- 10. TIMED BUFF SYSTEM & EFFECT HELPERS
-- ============================================================================
local EffectRegistry = {}
local MAX_BUFF_SECONDS = 120.0

local function give_item_to_player(item_key, viewer, custom_qty)
    local item = ITEM_DB[item_key]
    if not item then
        Logger.log("Unknown item key: " .. tostring(item_key))
        return
    end

    local qty = custom_qty or item.count or 1
    if item_key == "money_pesetas" or item_key == "spam_pesetas" then
        local inv = Helpers.GetInventoryManager()
        if inv then
            pcall(function() inv:call("addPTAS", qty, true) end)
            Logger.log(string.format("[Items] +%d PTAS from @%s", qty, viewer))
        end
        return
    end

    local player = Helpers.GetPlayer()
    if not player then return end
    local ok = pcall(function()
        local head = player:call("get_HeadUpdater")
        local inv_ctrl = head and head:call("get_InventoryController")
        if not inv_ctrl then return end
        local gui_util = sdk.find_type_definition("chainsaw.ChainsawGuiUtil")
        local gen_m = gui_util and gui_util:get_method("generateItem")
        local generated = gen_m and gen_m:call(nil, item.id, qty, -1, -1, 100, 0)
        if not generated then return end

        local picked = inv_ctrl:call("pickupItem(chainsaw.Item)", generated)
        if picked then
            if string.find(item_key, "weapon") then
                local eq = player:call("get_PlayerEquipment")
                if eq then eq:call("requestEquipGun") end
            end
        else
            local inv = Helpers.GetInventoryManager()
            if inv then
                inv:call("addPTAS", 3000, true)
                Overlay.push_toast(viewer, "Tas Penuh! -> +3.000 Ptas", 0xFFFFD700)
            end
        end
    end)
    if not ok then
        Logger.log("[Items] Failed to give " .. tostring(item_key))
    end
end

local SPEED_FIELDS = {
    "_WalkSpeedRate",
    "_RunSpeedRate",
    "_NarrowWalkSpeedRate",
    "_NarrowRunSpeedRate",
    "_HoldWalkSpeedRate",
    "_BattleWalkSpeedRate",
    "_BattleRunSpeedRate"
}

local function set_player_speed_mult(mult)
    local params = Helpers.GetPlayerCommonParams()
    if not params then return false end
    if not Hooks.speed_backup_ready then
        for _, f in ipairs(SPEED_FIELDS) do
            Hooks.base_speed_params[f] = params:get_field(f) or 1.0
        end
        Hooks.speed_backup_ready = true
    end
    local userdata = params:get_field("_PlayerCommonParamUserData")
    if userdata then
        for _, f in ipairs(SPEED_FIELDS) do
            local base_v = Hooks.base_speed_params[f] or 1.0
            userdata:set_field(f, base_v * mult)
        end
        return true
    end
    return false
end

local function restore_player_speed()
    if not Hooks.speed_backup_ready then return end
    local params = Helpers.GetPlayerCommonParams()
    if not params then return end
    local userdata = params:get_field("_PlayerCommonParamUserData")
    if userdata then
        for _, f in ipairs(SPEED_FIELDS) do
            if Hooks.base_speed_params[f] then
                userdata:set_field(f, Hooks.base_speed_params[f])
            end
        end
    end
end

local function apply_player_scale(target_mult, time_left, max_time)
    local player = Helpers.GetPlayer()
    if not player then return end
    pcall(function()
        local body = player:call("get_BodyGameObject")
        local tf = body and body:call("get_Transform")
        if not tf then return end
        if not Hooks.base_scale then
            local s = tf:call("get_LocalScale")
            Hooks.base_scale = { x = s.x, y = s.y, z = s.z }
        end
        local elapsed = max_time - time_left
        local ramp = 1.0
        if elapsed < 1.0 then
            ramp = elapsed
        elseif time_left < 1.0 then
            ramp = time_left
        end
        ramp = math.max(0, math.min(1, ramp))
        local mult = 1.0 + (target_mult - 1.0) * ramp
        local s = tf:call("get_LocalScale")
        s.x = Hooks.base_scale.x * mult
        s.y = Hooks.base_scale.y * mult
        s.z = Hooks.base_scale.z * mult
        tf:call("set_LocalScale", s)
    end)
end

local function restore_player_scale()
    if not Hooks.base_scale then return end
    local player = Helpers.GetPlayer()
    if player then
        pcall(function()
            local body = player:call("get_BodyGameObject")
            local tf = body and body:call("get_Transform")
            if tf then
                local s = tf:call("get_LocalScale")
                s.x = Hooks.base_scale.x
                s.y = Hooks.base_scale.y
                s.z = Hooks.base_scale.z
                tf:call("set_LocalScale", s)
            end
        end)
    end
    Hooks.base_scale = nil
end

local function restore_player_timescale()
    if State.auth.locked or State.active_buffs["slow_motion"] then return end
    local player = Helpers.GetPlayer()
    if player then
        pcall(function()
            local body = player:call("get_BodyGameObject")
            if body then body:call("set_TimeScale", 1.0) end
        end)
    end
end

local REWARD_DEFS = {
    health = {
        emoji = "[HEAL]",
        color = 0xFF00FF66,
        fn = function()
            local p = Helpers.GetPlayer()
            if not p then return end
            pcall(function()
                local hp = p:call("get_HitPoint")
                if hp then hp:call("set_CurrentHitPoint", hp:call("get_DefaultHitPoint")) end
            end)
            Overlay.push_toast("Enemy Reward", "Full Heal!", 0xFF00FF66)
        end
    },
    money = {
        emoji = "[$$$]",
        color = 0xFFFFD700,
        fn = function()
            give_item_to_player("money_pesetas", "Enemy Reward")
            Overlay.push_toast("Enemy Reward", "+10.000 Pesetas!", 0xFFFFD700)
        end
    },
    ammo = {
        emoji = "[AMMO]",
        color = 0xFF00BFFF,
        fn = function()
            give_item_to_player("ammo_handgun", "Enemy Reward")
            give_item_to_player("ammo_shotgun", "Enemy Reward")
            Overlay.push_toast("Enemy Reward", "Ammo Pack!", 0xFF00BFFF)
        end
    },
    freeze = {
        emoji = "[ICE]",
        color = 0xFF67E8F9,
        fn = function()
            EffectRegistry.trigger("freeze_enemies", "Enemy Reward", 1)
        end
    },
    speed = {
        emoji = "[SPD]",
        color = 0xFFA855F7,
        fn = function()
            EffectRegistry.trigger("superspeed", "Enemy Reward", 1)
        end
    },
    nuke = {
        emoji = "[NUKE]",
        color = 0xFFFF4444,
        fn = function()
            EffectRegistry.trigger("nuke_enemies", "Enemy Reward", 1)
        end
    }
}

local function spawn_enemy_by_code(code, viewer, reward_key, count)
    local char_id = CHAR_DB[code] or tonumber(code) or 200000
    local n = math.max(1, math.min(10, count or 1))
    local rew = reward_key and REWARD_DEFS[reward_key] or nil
    local main_col = 0xFFFF4D4D
    local sub_lbl = rew and rew.emoji or nil
    local sub_col = rew and rew.color or 0xFFFFD700
    local on_death = rew and rew.fn or nil

    for _ = 1, n do
        EnemyService.enqueue(char_id, code, "@" .. viewer, sub_lbl, main_col, sub_col, on_death)
    end
end

local function step_nuke()
    if not Hooks.nuke_job then return end
    local target = table.remove(Hooks.nuke_job.targets, 1)
    if not target then
        Logger.log(string.format("[Nuke] Eliminated %d enemies.", Hooks.nuke_job.killed))
        Hooks.nuke_job = nil
        return
    end
    pcall(function()
        if target.ctx and target.ctx:get_Valid() then
            local hp = target.ctx:call("get_HitPoint")
            if hp and not hp:call("get_IsDead") then
                hp:call("set_CurrentHitPoint", 0)
                hp:call("set_IsHPChanged", true)
                Hooks.nuke_job.killed = Hooks.nuke_job.killed + 1
            end
        end
    end)
    if #Hooks.nuke_job.targets > 0 then
        Timer.ScheduleDelayedEvent(step_nuke, 0.2)
    else
        Logger.log(string.format("[Nuke] Eliminated %d enemies.", Hooks.nuke_job.killed))
        Hooks.nuke_job = nil
    end
end

-- ============================================================================
-- 11. REGISTER ALL 68 EFFECTS (1:1 PARITY WITH manifest.json)
-- ============================================================================
local EFFECTS = {}

local function reg(id, def)
    def.id = id
    EFFECTS[id] = def
end

-- ---- 1-Coin Spam Effects (4) ----
reg("spam_spider", {
    label = "Plaga Spider",
    color = 0xFFFB7185,
    run = function(viewer, coins)
        local count = math.min(5, math.max(1, coins))
        spawn_enemy_by_code("ch1_e0z0", viewer, nil, count)
    end
})
reg("spam_mini_hop", {
    label = "Mini Hop (+3m)",
    color = 0xFF38BDF8,
    run = function(viewer, coins)
        local p = Helpers.GetPlayer()
        if not p then return end
        pcall(function()
            local body = p:call("get_BodyGameObject")
            local tf = body and body:call("get_Transform")
            if tf then
                local pos = tf:call("get_Position")
                pos.y = pos.y + 3.0
                tf:call("set_Position", pos)
                Helpers.WarpBody(body)
            end
        end)
    end
})
reg("spam_pesetas", {
    label = "+1.000 Pesetas",
    color = 0xFFFFD700,
    run = function(viewer, coins)
        give_item_to_player("spam_pesetas", viewer, 1000 * math.min(20, math.max(1, coins)))
    end
})
reg("spam_ganado", {
    label = "1x Ganado",
    color = 0xFFF97316,
    run = function(viewer, coins)
        local count = math.min(5, math.max(1, coins))
        spawn_enemy_by_code("ch1_c0z0", viewer, nil, count)
    end
})

-- ---- Buff & Bantuan (9) ----
reg("heal_player", {
    label = "Full Heal HP",
    color = 0xFF22C55E,
    run = function()
        local p = Helpers.GetPlayer()
        if not p then return end
        pcall(function()
            local hp = p:call("get_HitPoint")
            if hp then hp:call("set_CurrentHitPoint", hp:call("get_DefaultHitPoint")) end
        end)
    end
})
reg("god_mode", {
    label = "God Mode",
    group = "god_mode",
    duration = 10,
    color = 0xFFFACC15,
    on_start = function()
        local p = Helpers.GetPlayer()
        if p then
            pcall(function()
                local hp = p:call("get_HitPoint")
                if hp then hp:call("set_Invincible", true) end
            end)
        end
    end,
    on_stop = function()
        local p = Helpers.GetPlayer()
        if p then
            pcall(function()
                local hp = p:call("get_HitPoint")
                if hp then hp:call("set_Invincible", false) end
            end)
        end
    end
})
reg("auto_parry", {
    label = "Auto Parry",
    group = "auto_parry",
    duration = 20,
    color = 0xFF38BDF8,
    on_start = function() Hooks.auto_parry = true end,
    on_stop  = function() Hooks.auto_parry = false end
})
reg("rambo_mode", {
    label = "Rambo Mode",
    group = "rambo_mode",
    duration = 10,
    color = 0xFFEF4444,
    on_start = function()
        Hooks.rambo_mode = true
        local p = Helpers.GetPlayer()
        if p then
            pcall(function()
                local eq = p:call("get_PlayerEquipment")
                local gun = eq and eq:call("get_CurrentGun")
                if gun then gun:call("set_LoadedAmmo", gun:call("get_LoadedAmmoMax") or 100) end
            end)
        end
    end,
    on_tick = function()
        local p = Helpers.GetPlayer()
        if p then
            pcall(function()
                local eq = p:call("get_PlayerEquipment")
                local gun = eq and eq:call("get_CurrentGun")
                if gun then gun:call("set_LoadedAmmo", gun:call("get_LoadedAmmoMax") or 100) end
            end)
        end
    end,
    on_stop = function() Hooks.rambo_mode = false end
})
reg("superspeed", {
    label = "Turbo Speed 2x",
    group = "superspeed",
    duration = 10,
    color = 0xFF06B6D4,
    on_start = function() set_player_speed_mult(2.0) end,
    on_stop  = function() restore_player_speed() end
})
reg("invisibility", {
    label = "Ghost Mode",
    group = "invisibility",
    duration = 15,
    color = 0xFFC084FC,
    on_start = function()
        local p = Helpers.GetPlayer()
        if p then
            pcall(function()
                p:call("requestBodyDisp", false)
                local upd = p:call("get_BodyUpdater")
                if upd then upd:call("onStartGhostMode") end
            end)
        end
    end,
    on_stop = function()
        local p = Helpers.GetPlayer()
        if p then
            pcall(function()
                p:call("requestBodyDisp", true)
                local upd = p:call("get_BodyUpdater")
                if upd then upd:call("onEndGhostMode") end
            end)
        end
    end
})
reg("freeze_enemies", {
    label = "Za Warudo (Freeze)",
    group = "freeze_enemies",
    duration = 8,
    color = 0xFF67E8F9,
    on_start = function() Hooks.freeze_state = "frozen" end,
    on_stop  = function()
        Hooks.freeze_state = "thawing"
        Hooks.thaw_clock = os.clock()
    end
})
reg("loot_festival", {
    label = "Loot Rain 10x",
    group = "loot_festival",
    duration = 15,
    color = 0xFFFBBF24,
    on_start = function() Hooks.loot_festival = true end,
    on_stop  = function() Hooks.loot_festival = false end
})
reg("nuke_enemies", {
    label = "Tactical Nuke!",
    color = 0xFFDC2626,
    run = function()
        if Hooks.nuke_job then return end
        local mgr = Helpers.GetCharacterManager()
        if not mgr then return end
        local list = mgr:call("getEnemyContextRefs")
        if not list then return end

        local p = Helpers.GetPlayer()
        local ppos = nil
        if p then
            pcall(function()
                local body = p:call("get_BodyGameObject")
                local tf = body and body:call("get_Transform")
                ppos = tf and tf:call("get_Position")
            end)
        end

        local targets = {}
        local count = list:call("get_Count")
        for i = 0, count - 1 do
            local ctx = list:call("get_Item", i)
            if ctx and ctx:get_Valid() then
                local hp = ctx:call("get_HitPoint")
                if hp and not hp:call("get_IsDead") then
                    local d = math.huge
                    if ppos then
                        pcall(function()
                            local body = ctx:call("get_BodyGameObject")
                            local tf = body and body:call("get_Transform")
                            local ep = tf and tf:call("get_Position")
                            if ep then
                                local dx = ppos.x - ep.x
                                local dy = ppos.y - ep.y
                                local dz = ppos.z - ep.z
                                d = dx * dx + dy * dy + dz * dz
                            end
                        end)
                    end
                    table.insert(targets, { ctx = ctx, d = d })
                end
            end
        end

        if #targets == 0 then return end
        table.sort(targets, function(a, b) return a.d < b.d end)
        Hooks.nuke_job = { targets = targets, killed = 0 }
        step_nuke()
    end
})

-- ---- Item & Senjata (16) ----
local item_effects = {
    give_pesetas       = { item = "money_pesetas",           label = "+10.000 Pesetas" },
    give_spinel        = { item = "money_spinel",            label = "+5 Spinel" },
    give_first_aid     = { item = "first_aid_spray",         label = "First Aid Spray" },
    give_herb_mixed    = { item = "herb_mixed_gry",          label = "Mixed Herb (G+R+Y)" },
    give_ammo_handgun  = { item = "ammo_handgun",            label = "Ammo Handgun (+30)" },
    give_ammo_shotgun  = { item = "ammo_shotgun",            label = "Ammo Shotgun (+10)" },
    give_ammo_rifle    = { item = "ammo_rifle",              label = "Ammo Rifle (+10)" },
    give_ammo_smg      = { item = "ammo_smg",                label = "Ammo SMG (+60)" },
    give_ammo_magnum   = { item = "ammo_magnum",             label = "Ammo Magnum (+5)" },
    give_grenade_hand  = { item = "grenade_hand",            label = "Hand Grenade" },
    give_grenade_flash = { item = "grenade_flash",           label = "Flash Grenade" },
    give_grenade_heavy = { item = "grenade_heavy",           label = "Heavy Grenade" },
    give_weapon_red9   = { item = "weapon_red9",             label = "Senjata Red9" },
    give_weapon_striker= { item = "weapon_striker",          label = "Senjata Striker" },
    give_weapon_magnum = { item = "weapon_broken_butterfly", label = "Broken Butterfly" },
    give_weapon_rpg    = { item = "weapon_rpg",              label = "Rocket Launcher (RPG!)" }
}
for eff_id, info in pairs(item_effects) do
    reg(eff_id, {
        label = info.label,
        color = 0xFF34D399,
        run = function(viewer)
            give_item_to_player(info.item, viewer)
        end
    })
end

-- ---- Reward Enemies & Animals (10) ----
local reward_spawns = {
    reward_gold_ganado  = { code = "ch1_c0z0", reward = "money",  label = "Gold Ganado ($$$)" },
    reward_medic_zealot = { code = "ch1_c0z1", reward = "health", label = "Medic Zealot (Heal)" },
    reward_ammo_soldier = { code = "ch1_c0z2", reward = "ammo",   label = "Ammo Soldier (Ammo)" },
    reward_ice_ganado   = { code = "ch1_c0z0", reward = "freeze", label = "Ice Ganado (Freeze)" },
    reward_speed_zealot = { code = "ch1_c0z1", reward = "speed",  label = "Speed Zealot (Speed)" },
    reward_nuke_soldier = { code = "ch1_c0z2", reward = "nuke",   label = "Nuke Soldier (Nuke)" },
    reward_money_pig    = { code = "ch8_gaz0", reward = "money",  label = "Money Pig ($$$)" },
    reward_health_cow   = { code = "ch8_g3z0", reward = "health", label = "Health Cow (Heal)" },
    reward_speed_snake  = { code = "ch8_g2z0", reward = "speed",  label = "Speed Snake (Speed)" }
}
for eff_id, info in pairs(reward_spawns) do
    reg(eff_id, {
        label = info.label,
        color = 0xFFFBBF24,
        run = function(viewer)
            spawn_enemy_by_code(info.code, viewer, info.reward, 1)
        end
    })
end

reg("golden_spiders", {
    label = "Golden Spiders",
    group = "golden_spiders",
    duration = 10,
    color = 0xFFFFD700,
    on_start = function(payload)
        payload.last_spawn = 0
    end,
    on_tick = function(payload, dt)
        payload.last_spawn = (payload.last_spawn or 0) + dt
        if payload.last_spawn >= 1.5 then
            payload.last_spawn = 0
            spawn_enemy_by_code("ch1_e0z0", payload.viewer or "Viewer", "money", 1)
        end
    end
})

-- ---- Musuh, Squad & Boss (19) ----
local enemy_spawns = {
    spawn_ganado      = { code = "ch1_c0z0", count = 1, label = "Spawn Ganado" },
    spawn_zealot      = { code = "ch1_c0z1", count = 1, label = "Spawn Zealot" },
    spawn_soldier     = { code = "ch1_c0z2", count = 1, label = "Spawn Soldier" },
    spawn_dog         = { code = "ch1_d3z0", count = 1, label = "Spawn Colmillo (Dog)" },
    spawn_chainsaw    = { code = "ch1_d1z1", count = 1, label = "Dr. Salvador (Chainsaw!)" },
    spawn_brute       = { code = "ch1_f0z0", count = 1, label = "Spawn Brute" },
    spawn_garrador    = { code = "ch1_d0z0", count = 1, label = "Spawn Garrador" },
    spawn_novistador  = { code = "ch1_c8z0", count = 1, label = "Spawn Novistador" },
    spawn_armadura    = { code = "ch1_f1z0", count = 1, label = "Spawn Armadura" },
    spawn_regenerador = { code = "ch1_d5z0", count = 1, label = "Spawn Regenerador" },
    squad_ganado      = { code = "ch1_c0z0", count = 3, label = "Squad 3x Ganado" },
    squad_zealot      = { code = "ch1_c0z1", count = 3, label = "Squad 3x Zealot" },
    squad_chainsaw    = { code = "ch1_d1z1", count = 3, label = "TRIO CHAINSAW!" },
    spawn_el_gigante  = { code = "ch1_f2z0", count = 1, label = "BOSS: El Gigante!" },
    spawn_mendez      = { code = "ch4_d7z0", count = 1, label = "BOSS: Bitores Mendez!" },
    spawn_verdugo     = { code = "ch1_f6z0", count = 1, label = "BOSS: Verdugo!" },
    spawn_krauser     = { code = "ch4_faz0", count = 1, label = "BOSS: Jack Krauser!" },
    spawn_salazar     = { code = "ch4_f9z0", count = 1, label = "BOSS: Ramon Salazar!" },
    spawn_saddler     = { code = "ch4_fez0", count = 1, label = "BOSS: Osmund Saddler!" }
}
for eff_id, info in pairs(enemy_spawns) do
    reg(eff_id, {
        label = info.label,
        color = 0xFFEF4444,
        run = function(viewer)
            spawn_enemy_by_code(info.code, viewer, nil, info.count)
        end
    })
end

-- ---- Chaos & Troll (9) ----
reg("slow_motion", {
    label = "Slow Motion Leon",
    group = "slow_motion",
    duration = 8,
    color = 0xFF60A5FA,
    on_tick = function()
        if State.auth.locked then return end
        local p = Helpers.GetPlayer()
        if p then
            pcall(function()
                local body = p:call("get_BodyGameObject")
                if body then body:call("set_TimeScale", 0.3) end
            end)
        end
    end,
    on_stop = function()
        restore_player_timescale()
    end
})
reg("giant_player", {
    label = "Giant Leon (1.4x)",
    group = "player_scale",
    duration = 15,
    color = 0xFFF43F5E,
    on_tick = function(payload, _, buff)
        apply_player_scale(1.4, buff.time_left, buff.max_time)
    end,
    on_stop = function() restore_player_scale() end
})
reg("mini_player", {
    label = "Mini Leon (0.7x)",
    group = "player_scale",
    duration = 15,
    color = 0xFF4ADE80,
    on_tick = function(payload, _, buff)
        apply_player_scale(0.7, buff.time_left, buff.max_time)
    end,
    on_stop = function() restore_player_scale() end
})
reg("wide_fov", {
    label = "Quake FOV 150°",
    group = "wide_fov",
    duration = 12,
    color = 0xFFC084FC,
    on_start = function()
        if not Hooks.wide_fov_active then
            local cam = sdk.get_primary_camera()
            if cam then
                local ok, fov = pcall(function() return cam:call("get_FOV") end)
                Hooks.base_fov = (ok and fov) or 90
            else
                Hooks.base_fov = 90
            end
        end
        Hooks.wide_fov_active = true
    end,
    on_tick = function(_, _, buff)
        local base = Hooks.base_fov or 90
        local target = 150
        local elapsed = buff.max_time - buff.time_left
        local ramp = math.min(elapsed, buff.time_left)
        ramp = math.max(0, math.min(1, ramp))
        Hooks.current_fov = base + (target - base) * ramp
    end,
    on_stop = function()
        Hooks.wide_fov_active = false
        local cam = sdk.get_primary_camera()
        if cam and Hooks.base_fov then
            pcall(function() cam:call("set_FOV", Hooks.base_fov) end)
        end
        Hooks.base_fov = nil
    end
})
reg("sky_drop", {
    label = "Sky Drop +15m!",
    color = 0xFFF97316,
    run = function()
        local p = Helpers.GetPlayer()
        if not p then return end
        pcall(function()
            local body = p:call("get_BodyGameObject")
            local tf = body and body:call("get_Transform")
            if tf then
                local pos = tf:call("get_Position")
                pos.y = pos.y + 15.0
                tf:call("set_Position", pos)
                Helpers.WarpBody(body)
            end
        end)
    end
})
reg("rewind_time", {
    label = "Rewind Time 5s!",
    group = "rewind_time",
    duration = 5,
    color = 0xFF818CF8,
    on_start = function()
        if #Hooks.rewind_history == 0 then
            Logger.log("[Rewind] History buffer empty.")
            return
        end
        Hooks.rewind_active = true
    end,
    on_tick = function()
        if not Hooks.rewind_active or #Hooks.rewind_history == 0 then
            Hooks.rewind_active = false
            return
        end
        local snap
        for _ = 1, 2 do
            if #Hooks.rewind_history > 0 then
                snap = table.remove(Hooks.rewind_history)
            end
        end
        if not snap then return end
        local p = Helpers.GetPlayer()
        if not p then return end
        pcall(function()
            local body = p:call("get_BodyGameObject")
            local tf = body and body:call("get_Transform")
            if not tf then return end
            local pos = tf:call("get_Position")
            local rot = tf:call("get_Rotation")
            pos.x, pos.y, pos.z = snap.px, snap.py, snap.pz
            rot.x, rot.y, rot.z, rot.w = snap.rx, snap.ry, snap.rz, snap.rw
            tf:call("set_Position", pos)
            tf:call("set_Rotation", rot)
            Helpers.WarpBody(body)
        end)
    end,
    on_stop = function() Hooks.rewind_active = false end
})
reg("force_hug", {
    label = "Force Hug Ashley!",
    color = 0xFFF472B6,
    run = function()
        local p = Helpers.GetPlayer()
        local mgr = Helpers.GetCharacterManager()
        if not p or not mgr then return end
        pcall(function()
            local ashley = mgr:call("getPartnerContextRef")
            if not ashley then
                Logger.log("[ForceHug] Ashley not present in current scene.")
                return
            end
            local p_tf = p:call("get_Transform")
            local a_tf = ashley:call("get_Transform")
            if p_tf and a_tf then
                a_tf:call("set_Position", p_tf:call("get_Position"))
                a_tf:call("set_Rotation", p_tf:call("get_Rotation"))
            end
            local a_go = ashley:call("get_GameObject")
            if a_go then Helpers.WarpBody(a_go) end
            local head = p:call("get_HeadUpdater")
            if head then head:call("startHug") end
        end)
    end
})
reg("glass_cannon", {
    label = "1 HP Challenge!",
    color = 0xFFEF4444,
    run = function()
        local p = Helpers.GetPlayer()
        if not p then return end
        pcall(function()
            local hp = p:call("get_HitPoint")
            if hp then hp:call("set_CurrentHitPoint", 1) end
        end)
    end
})
reg("suicide", {
    label = "YOU DIED (Instant Death)",
    color = 0xFF991B1B,
    run = function()
        local p = Helpers.GetPlayer()
        if not p then return end
        pcall(function()
            local hp = p:call("get_HitPoint")
            if hp then hp:call("set_CurrentHitPoint", 0) end
        end)
    end
})

-- ---- Gacha Spin (1) ----
local GACHA_POOL = {
    { effectId = "give_weapon_rpg", label = "Rocket Launcher (RPG!)", weight = 10 },
    { effectId = "rambo_mode",      label = "Rambo Mode (10s)",       weight = 12 },
    { effectId = "nuke_enemies",    label = "Tactical Nuke!",         weight = 12 },
    { effectId = "god_mode",        label = "God Mode (10s)",         weight = 12 },
    { effectId = "auto_parry",      label = "Auto Parry (20s)",       weight = 12 },
    { effectId = "golden_spiders",  label = "Golden Spiders (10s)",   weight = 12 },
    { effectId = "squad_chainsaw",  label = "TRIO CHAINSAW!",         weight = 6 },
    { effectId = "glass_cannon",    label = "1 HP Challenge!",        weight = 6 },
    { effectId = "sky_drop",        label = "Sky Drop +15m!",         weight = 6 },
    { effectId = "slow_motion",     label = "Slow Motion (8s)",       weight = 4 },
    { effectId = "giant_player",    label = "Giant Leon (15s)",       weight = 4 },
    { effectId = "wide_fov",        label = "Quake FOV 150° (12s)",   weight = 4 }
}

local function pick_weighted_gacha()
    local total = 0
    for _, entry in ipairs(GACHA_POOL) do
        total = total + entry.weight
    end
    local r = math.random() * total
    local acc = 0
    for _, entry in ipairs(GACHA_POOL) do
        acc = acc + entry.weight
        if r <= acc then return entry end
    end
    return GACHA_POOL[1]
end

reg("gacha", {
    label = "Gacha Spin",
    color = 0xFFA855F7,
    run = function(viewer)
        if State.gacha.active then
            -- Instant resolve fallback if triggered mid-spin
            local pick = pick_weighted_gacha()
            EffectRegistry.trigger(pick.effectId, viewer, 1)
            return
        end
        State.gacha.active = true
        State.gacha.phase = "spinning"
        State.gacha.elapsed = 0
        State.gacha.step_interval = 0.05
        State.gacha.next_step_at = 0.05
        State.gacha.current_index = 1
        State.gacha.winner = pick_weighted_gacha()
        State.gacha.viewer = viewer
        State.gacha.pool = GACHA_POOL
    end
})

-- ============================================================================
-- 12. EFFECT DISPATCHER (PARALLEL TIMERS & DURATION EXTENSION)
-- ============================================================================

function EffectRegistry.trigger(effect_id, viewer, coins, custom_label)
    local def = EFFECTS[effect_id]
    if not def then
        Logger.log("Unknown effectId: " .. tostring(effect_id))
        return
    end

    local who = tostring(viewer or "Viewer")
    local amt = tonumber(coins) or 1
    if amt < 1 then amt = 1 end
    local lbl = (custom_label and custom_label ~= "") and custom_label or def.label

    if effect_id ~= "gacha" then
        Overlay.push_toast(who, lbl, def.color)
    end

    -- Timed buff path: supports parallel buffs and extending duration on repeat
    if def.duration and def.duration > 0 then
        local group = def.group or effect_id
        local existing = State.active_buffs[group]

        if existing then
            if existing.id == effect_id then
                existing.time_left = math.min(MAX_BUFF_SECONDS, existing.time_left + def.duration)
                existing.max_time = math.max(existing.max_time, existing.time_left)
                existing.viewer = who
                Logger.log(string.format("[Buff] Extended %s (+%ds -> %.1fs)", effect_id, def.duration, existing.time_left))
                return
            else
                -- Mutually exclusive buff in same group (e.g. giant_player vs mini_player)
                if existing.on_stop then pcall(existing.on_stop, existing.payload) end
                State.active_buffs[group] = nil
            end
        end

        local payload = { viewer = who, coins = amt }
        local buff = {
            id = effect_id,
            group = group,
            label = def.label,
            viewer = who,
            time_left = def.duration,
            max_time = def.duration,
            color = def.color,
            payload = payload,
            on_tick = def.on_tick,
            on_stop = def.on_stop
        }
        State.active_buffs[group] = buff
        if def.on_start then pcall(def.on_start, payload) end
        Logger.log(string.format("[Buff] Started %s (%ds) by @%s", effect_id, def.duration, who))
        return
    end

    -- Instant effect path
    if def.run then
        local ok, err = pcall(def.run, who, amt)
        if not ok then
            Logger.log(string.format("[Effect] Error running %s: %s", effect_id, tostring(err)))
        end
    end
end

local function update_buffs_and_ui(dt)
    -- Update active timed buffs
    for group, buff in pairs(State.active_buffs) do
        buff.time_left = buff.time_left - dt
        if buff.on_tick then
            pcall(buff.on_tick, buff.payload, dt, buff)
        end
        if buff.time_left <= 0 then
            if buff.on_stop then pcall(buff.on_stop, buff.payload) end
            State.active_buffs[group] = nil
        end
    end

    -- Update toasts
    for i = #State.toasts, 1, -1 do
        State.toasts[i].time_left = State.toasts[i].time_left - dt
        if State.toasts[i].time_left <= 0 then
            table.remove(State.toasts, i)
        end
    end

    -- Update Gacha rolling spin state machine
    if State.gacha.active then
        State.gacha.elapsed = State.gacha.elapsed + dt
        if State.gacha.phase == "spinning" then
            if State.gacha.elapsed >= State.gacha.next_step_at then
                State.gacha.current_index = (State.gacha.current_index % #State.gacha.pool) + 1
                -- Decelerate from 0.05s to 0.24s over ~2.1s
                local progress = math.min(1.0, State.gacha.elapsed / 2.1)
                State.gacha.step_interval = 0.05 + (progress * progress) * 0.19
                State.gacha.next_step_at = State.gacha.elapsed + State.gacha.step_interval
            end
            if State.gacha.elapsed >= 2.1 then
                -- Snap to winner index
                for idx, entry in ipairs(State.gacha.pool) do
                    if entry.effectId == State.gacha.winner.effectId then
                        State.gacha.current_index = idx
                        break
                    end
                end
                State.gacha.phase = "revealed"
                State.gacha.elapsed = 0
                EffectRegistry.trigger(State.gacha.winner.effectId, State.gacha.viewer, 1)
            end
        elseif State.gacha.phase == "revealed" then
            if State.gacha.elapsed >= 1.4 then
                State.gacha.active = false
                State.gacha.phase = "idle"
            end
        end
    end

    -- Thaw enemies finish check
    if Hooks.freeze_state == "thawing" and (os.clock() - Hooks.thaw_clock) > 1.0 then
        Hooks.freeze_state = "idle"
    end
end

local function record_rewind_snapshot()
    if Hooks.rewind_active then return end
    local p = Helpers.GetPlayer()
    if not p then return end
    pcall(function()
        local body = p:call("get_BodyGameObject")
        local tf = body and body:call("get_Transform")
        if not tf then return end
        local pos = tf:call("get_Position")
        local rot = tf:call("get_Rotation")
        if not pos or not rot then return end
        table.insert(Hooks.rewind_history, {
            px = pos.x, py = pos.y, pz = pos.z,
            rx = rot.x, ry = rot.y, rz = rot.z, rw = rot.w
        })
        if #Hooks.rewind_history > 3600 then
            table.remove(Hooks.rewind_history, 1)
        end
    end)
end

local function handle_bridge_payload(raw_json)
    local msg = json.load_string(raw_json)
    if not msg or not msg.command then return end

    if msg.command == "__agiva_sync" then
        local status = tostring(msg.effect or "waiting")
        State.auth.status = status
        State.auth.username = tostring(msg.username or "")
        State.auth.ws_connected = (msg.ws_connected == true)
        local should_lock = (status == "locked")
        if State.auth.was_locked and not should_lock then
            State.auth.locked = false
            restore_player_timescale()
        else
            State.auth.locked = should_lock
        end
        State.auth.was_locked = should_lock
        return
    end

    -- Fail-secure inside Lua as well: ignore gameplay effects while locked
    if State.auth.locked then
        Logger.log("[Auth] Dropped command while locked: " .. tostring(msg.command))
        return
    end

    local viewer = tostring(msg.username or "Viewer")
    local coins = tonumber(msg.coins) or tonumber(msg.effect) or 1
    EffectRegistry.trigger(tostring(msg.command), viewer, coins, msg.label)
end

-- ============================================================================
-- 13. IMGUI SETTINGS MENU & MAIN FRAME LOOP
-- ============================================================================
re.on_draw_ui(function()
    if imgui.collapsing_header("Agiva RE4 Mod") then
        local chg_ov, val_ov = imgui.checkbox("Show Compact 9:16 Overlay", State.show_overlay)
        if chg_ov then State.show_overlay = val_ov end

        local chg_nm, val_nm = imgui.checkbox("Show 3D Viewer Nametags", State.show_world_nametags)
        if chg_nm then State.show_world_nametags = val_nm end

        imgui.text("HTTP Bridge Port: 8082")
        imgui.text("WS Bridge Status: " .. (State.auth.ws_connected and "Connected" or "Waiting"))
        imgui.text("Auth Status: " .. tostring(State.auth.status) .. (State.auth.username ~= "" and (" (@" .. State.auth.username .. ")") or ""))
        imgui.text(string.format("Managed Enemies: %d / %d (Queue: %d)", #EnemyTracker.managed, EnemyTracker.MAX_ENEMIES, #EnemyService.queue))
    end
end)

Logger.init()
Logger.log("Agiva RE4 Mod loaded (68 effects ready).")
math.randomseed(os.time())

local ok_srv, err_srv = pcall(function()
    HttpBridge.start_server(8082, "agiva_re4_stage_2026", "agiva_re4_prod_2026")
end)
if not ok_srv then
    Logger.log("ERROR starting HttpBridge :8082 -> " .. tostring(err_srv))
end

local last_frame_clock = os.clock()

re.on_frame(function()
    local now = os.clock()
    local dt = now - last_frame_clock
    last_frame_clock = now
    if dt > 0.1 or dt < 0 then dt = 0.033 end

    -- Drain up to 5 commands per frame from HttpBridge
    for _ = 1, 5 do
        local ok_pop, raw = pcall(HttpBridge.pop_command)
        if not ok_pop or not raw then break end
        handle_bridge_payload(raw)
    end

    -- Enforce fail-secure player freeze if unauthorized
    if State.auth.locked then
        local p = Helpers.GetPlayer()
        if p then
            pcall(function()
                local body = p:call("get_BodyGameObject")
                if body then body:call("set_TimeScale", 0.0) end
            end)
        end
    end

    Timer.Update()
    update_buffs_and_ui(dt)
    EnemyService.Update(dt)
    VirtualNav.update()
    record_rewind_snapshot()
end)
