-- BraXhn TV:s spelarrad i mpv på Raspberry Pi-skärmen (apps/pi). Styrs med TV:ns fjärrkontroll:
--   OK = paus/spela, vänster/höger = 10 s, upp = visa raden, ner = ljud och undertext, Tillbaka = stäng,
--   spola fram/bak = 30 s, nästa = nästa avsnitt. Agenten (braxhn_pi.py) får händelserna som script-message
--   braxhn-event <vad> och skickar titeln med script-message braxhn-info <json>.
local mp = require 'mp'
local utils = require 'mp.utils'
local assdraw = require 'mp.assdraw'

local W, H = 1920, 1080
local osd = mp.create_osd_overlay('ass-events')
osd.res_x, osd.res_y = W, H
local info = { title = '', hasNext = false, autoNext = false }
local visible_until = 0
local menu = nil          -- { items = { { label, kind, value, head } }, sel = n }
local nextcard = nil      -- { left = s, cancelled = bool }
local cancelled_next = false
local last_activity = 0
local toast = nil         -- { text, until }
local SHOW_S = 4

local function event(what, ...)
  mp.commandv('script-message', 'braxhn-event', what, ...)
end

local function activity()
  local now = mp.get_time()
  if now - last_activity > 10 then last_activity = now; event('activity') end
end

local function fmt(t)
  t = math.max(0, math.floor(t or 0))
  local h, m, s = math.floor(t / 3600), math.floor(t / 60) % 60, t % 60
  if h > 0 then return string.format('%d:%02d:%02d', h, m, s) end
  return string.format('%d:%02d', m, s)
end

-- ASS: text och färger (BGR i ASS)
local function esc(s) return (tostring(s or ''):gsub('\\', '\\\\'):gsub('{', '\\{'):gsub('}', '\\}'):gsub('\n', ' ')) end
local WHITE, MUTED, ACCENT = 'FFFFFF', 'C8C8C8', '4A6BFF'  -- ACCENT = webbens --accent #ff6b4a

local function box(a, x, y, w, h, color, alpha)
  a:new_event()
  a:append(string.format('{\\an7\\pos(0,0)\\bord0\\shad0\\1c&H%s&\\1a&H%s&\\p1}', color, alpha))
  a:rect_cw(x, y, x + w, y + h)
  a:append('{\\p0}')
end

local function text(a, x, y, an, size, color, s, bold)
  a:new_event()
  a:append(string.format('{\\an%d\\pos(%d,%d)\\fnDejaVu Sans\\fs%d\\bord2\\shad0\\3c&H000000&\\3a&H80&\\1c&H%s&%s}%s',
    an, x, y, size, color, bold and '\\b1' or '', esc(s)))
end

local function render()
  local a = assdraw.ass_new()
  local now = mp.get_time()
  local show = menu or nextcard or mp.get_property_bool('pause') or now < visible_until
  if show then
    local pos = mp.get_property_number('time-pos', 0) or 0
    local dur = mp.get_property_number('duration', 0) or 0
    -- Mjuk mörk tonad yta längst ner (ingen massiv balk), och överst för titeln
    for i = 0, 11 do box(a, 0, H - 330 + i * 30, W, 30, '000000', string.format('%02X', 255 - math.floor(15 + i * 14))) end
    for i = 0, 5 do box(a, 0, i * 25, W, 25, '000000', string.format('%02X', 255 - math.floor(130 - i * 22))) end
    text(a, 80, 60, 7, 46, WHITE, info.title, true)
    if mp.get_property_bool('pause') then text(a, W / 2, H / 2, 5, 120, WHITE, '❚❚') end
    -- tidslinjen
    local x0, x1, y = 80, W - 80, H - 120
    box(a, x0, y, x1 - x0, 8, 'FFFFFF', '90')
    if dur > 0 then
      local buffered = (mp.get_property_number('demuxer-cache-time', 0) or 0)
      box(a, x0, y, math.min(x1 - x0, (x1 - x0) * buffered / dur), 8, 'FFFFFF', '60')
      local px = (x1 - x0) * math.min(1, pos / dur)
      box(a, x0, y, px, 8, ACCENT, '00')
      box(a, x0 + px - 9, y - 6, 18, 20, WHITE, '00')
    end
    text(a, x0, y + 30, 7, 34, WHITE, fmt(pos))
    if dur > 0 then
      local ends = os.date('%H:%M', os.time() + math.floor((dur - pos) / (mp.get_property_number('speed', 1) or 1)))
      text(a, x1, y + 30, 9, 34, WHITE, '-' .. fmt(dur - pos) .. '   slutar ' .. ends)
    end
    local ch = mp.get_property('chapter-metadata/title')
    if ch and ch ~= '' then text(a, W / 2, y + 30, 8, 30, MUTED, ch) end
    if not menu then
      text(a, x0, y - 50, 1, 28, MUTED, 'OK paus  ·  ◀ ▶ 10 s  ·  ▼ ljud och undertext  ·  Tillbaka stänger' .. (info.hasNext and '  ·  Nästa-knappen: nästa avsnitt' or ''))
    end
  end
  if menu then
    local x, w = W - 720, 640
    local rows = #menu.items
    local top = math.max(60, (H - rows * 56) / 2)
    box(a, x - 30, top - 40, w + 60, rows * 56 + 80, '202020', '30')
    for i, it in ipairs(menu.items) do
      local yy = top + (i - 1) * 56
      if it.head then
        text(a, x, yy + 10, 7, 30, MUTED, it.label, true)
      else
        if i == menu.sel then box(a, x - 14, yy, w + 28, 50, ACCENT, '20') end
        text(a, x, yy + 8, 7, 34, WHITE, (it.on and '● ' or '   ') .. it.label)
      end
    end
  end
  if nextcard then
    local x, y = W - 640, 120
    box(a, x, y, 560, 170, '202020', '20')
    text(a, x + 30, y + 26, 7, 30, MUTED, 'Nästa avsnitt om ' .. math.max(0, math.ceil(nextcard.left)) .. ' s')
    text(a, x + 30, y + 74, 7, 34, WHITE, 'OK spelar nu · Tillbaka avbryter', true)
  end
  if toast and now < toast['until'] then
    text(a, W / 2, 140, 8, 38, WHITE, toast.text, true)
  end
  osd.data = a.text
  osd:update()
end

local function show(sec)
  visible_until = mp.get_time() + (sec or SHOW_S)
  render()
end

local function say(s)
  toast = { text = s, ['until'] = mp.get_time() + 2.5 }
  render()
end

-- ---------- menyn: ljud och undertext ----------
local function track_label(t)
  local parts = {}
  if t.title and t.title ~= '' then table.insert(parts, t.title) end
  if t.lang and t.lang ~= '' and not (t.title or ''):lower():find(t.lang:lower(), 1, true) then table.insert(parts, t.lang) end
  if t.type == 'audio' then
    if t['demux-channel-count'] then table.insert(parts, t['demux-channel-count'] .. ' kan') end
    if t.codec then table.insert(parts, t.codec:upper()) end
  end
  if #parts == 0 then table.insert(parts, (t.type == 'audio' and 'Ljudspår ' or 'Undertext ') .. t.id) end
  return table.concat(parts, ' · ')
end

local function open_menu()
  local tracks = mp.get_property_native('track-list') or {}
  local items = { { label = 'LJUD', head = true } }
  for _, t in ipairs(tracks) do
    if t.type == 'audio' then table.insert(items, { label = track_label(t), kind = 'aid', value = t.id, on = t.selected }) end
  end
  table.insert(items, { label = 'UNDERTEXTER', head = true })
  local anysub = false
  for _, t in ipairs(tracks) do if t.type == 'sub' and t.selected then anysub = true end end
  table.insert(items, { label = 'Av', kind = 'sid', value = 'no', on = not anysub })
  for _, t in ipairs(tracks) do
    if t.type == 'sub' then table.insert(items, { label = track_label(t), kind = 'sid', value = t.id, on = t.selected }) end
  end
  table.insert(items, { label = 'ANNAT', head = true })
  table.insert(items, { label = 'Spela i webbläsarens spelare', kind = 'web' })
  local sel = 2
  for i, it in ipairs(items) do if it.on then sel = i; break end end
  menu = { items = items, sel = sel }
  render()
end

local function menu_move(d)
  local n = #menu.items
  local i = menu.sel
  repeat i = i + d until i < 1 or i > n or not menu.items[i].head
  if i >= 1 and i <= n then menu.sel = i end
  render()
end

local function menu_ok()
  local it = menu.items[menu.sel]
  if it.kind == 'web' then menu = nil; render(); event('web'); return end
  mp.set_property(it.kind, tostring(it.value))
  menu = nil
  say(it.kind == 'aid' and ('Ljud: ' .. it.label) or ('Undertext: ' .. it.label))
  show()
end

-- ---------- tangenter (input.conf binder dem till script-binding braxhn/<namn>) ----------
local function bind(name, fn, repeatable)
  mp.add_key_binding(nil, name, function() activity(); fn() end, { repeatable = repeatable or false })
end

local function seek(s)
  mp.commandv('seek', tostring(s), 'relative')
  show()
end

bind('ok', function()
  if menu then return menu_ok() end
  if nextcard then nextcard = nil; event('next'); return end
  mp.command('cycle pause'); show()
end)
bind('playpause', function() mp.command('cycle pause'); show() end)
bind('play', function() mp.set_property_bool('pause', false); show() end)
bind('pause', function() mp.set_property_bool('pause', true); show() end)
bind('left', function() if menu then menu = nil; render() else seek(-10) end end, true)
bind('right', function() if not menu then seek(10) end end, true)
bind('up', function() if menu then menu_move(-1) else show(6) end end, true)
bind('down', function() if menu then menu_move(1) else open_menu() end end, true)
bind('rewind', function() seek(-30) end, true)
bind('forward', function() seek(30) end, true)
bind('back', function()
  if menu then menu = nil; render(); return end
  if nextcard then nextcard = nil; cancelled_next = true; render(); return end
  event('close')
end)
bind('stop', function() event('close') end)
bind('next', function() if info.hasNext then event('next') else mp.command('add chapter 1') end end)
bind('prev', function()
  if (mp.get_property_number('time-pos', 0) or 0) > 15 then mp.commandv('seek', '0', 'absolute') else mp.command('add chapter -1') end
  show()
end)
bind('info', function() if menu then menu = nil; render() else open_menu() end end)
bind('subs', function()
  mp.command('cycle sub'); say('Undertext: ' .. (mp.get_property('current-tracks/sub/title') or mp.get_property('current-tracks/sub/lang') or 'av'))
end)
bind('audio', function()
  mp.command('cycle audio'); say('Ljud: ' .. (mp.get_property('current-tracks/audio/title') or mp.get_property('current-tracks/audio/lang') or ''))
end)

mp.register_script_message('braxhn-info', function(json)
  local d = utils.parse_json(json or '')
  if type(d) == 'table' then info = d; cancelled_next = false; nextcard = nil end
  show(6)
end)

-- Nästa avsnitt: kort med nedräkning de sista 10 sekunderna (om kontot vill att nästa avsnitt startar av sig självt)
mp.add_periodic_timer(0.5, function()
  local pos = mp.get_property_number('time-pos')
  local dur = mp.get_property_number('duration')
  if info.hasNext and info.autoNext and not cancelled_next and pos and dur and dur > 60 and not mp.get_property_bool('pause') then
    local left = dur - pos
    if left <= 10 and left > 0.5 then
      nextcard = nextcard or {}
      nextcard.left = left
    elseif nextcard and left <= 0.5 then
      nextcard = nil; cancelled_next = true; event('next', 'auto')
    end
  end
  if menu or nextcard or mp.get_property_bool('pause') or mp.get_time() < visible_until + 0.6 or (toast and mp.get_time() < toast['until'] + 0.6) then render() end
end)

mp.observe_property('pause', 'bool', function() show() end)
mp.register_event('file-loaded', function() show(5) end)
