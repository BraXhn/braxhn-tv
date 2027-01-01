#!/usr/bin/env python3
"""BraXhn TV på Raspberry Pi 4: agenten som körs på skärmen (apps/pi).

Startas av launcher.py inne i Wayland-kompositorn cage. Agenten
  - startar Chromium i helskärm mot BraXhn TV-servern (webbappen i TV-läge) och startar om den om den stängs,
  - spelar filmer och avsnitt i mpv när webben lämnar över (samma meddelanden som Windows-appens inbyggda spelare,
    web/js/player/native.js) – mpv använder Pi:ns hårdvara: HEVC till 4K, H.264 till 1080p,
  - byter skärmens upplösning och uppdateringsfrekvens efter filmen (4K, 23,976 Hz) och tillbaka efteråt,
  - gör TV:ns fjärrkontroll (HDMI-CEC) till vanliga tangenter (pilar, OK = Enter, Tillbaka),
  - visar inställningssidan (setup.html) på http://127.0.0.1:8771: wifi, serverns adress (letar själv i hemnätet),
    bild och ljud, uppdateringar,
  - uppdaterar sig själv från servern (GET /api/pi/agent). launcher.py lägger tillbaka förra versionen om en ny inte
    startar – därför måste allt som körs vid start klara selftest() utan nät och utan Pi.

Bara Pythons standardbibliotek. Körs som användaren braxhn (grupperna video, render, input, audio, netdev).
"""
import fcntl
import hashlib
import http.server
import ipaddress
import json
import os
import queue
import re
import shutil
import signal
import socket
import socketserver
import struct
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request

AGENT_VERSION = "1.0.3"
PORT = int(os.environ.get("BRAXHN_PORT", "8771"))
STATE_DIR = os.environ.get("BRAXHN_STATE", "/var/lib/braxhn")
# Agenten körs från en kopia i STATE_DIR/agent (launcher.py kopierar fabriksversionen från /opt/braxhn/agent)
AGENT_DIR = os.path.join(STATE_DIR, "agent")
CONFIG = os.path.join(STATE_DIR, "pi.json")
PENDING = os.path.join(STATE_DIR, "update-pending")
LOG_FILE = os.path.join(STATE_DIR, "agent.log")
HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_PORT = 8420
UI_MODE = "1920x1080"  # gränssnittet ritas i 1080p (4K orkar inte Chromium på en Pi 4); filmer kan få 4K

DEFAULTS = {
    "server": "",            # t.ex. http://192.168.1.10:8420 eller https://tv.exempel.se
    "autoUpdate": True,      # hämta nya versioner av agenten från servern
    "matchMode": True,       # byt upplösning och frekvens efter filmen (4K, 23,976 Hz) – tillbaka efteråt
    "passthrough": False,    # ljud orört till förstärkaren (AC3, DTS, TrueHD)
    "tvOn": True,            # slå på TV:n och byt ingång när skärmen startar (HDMI-CEC)
    "cec": True,             # TV:ns fjärrkontroll styr skärmen
    "native": True,          # spela filmer i mpv (av = webbläsarens spelare, sämre bild)
    "profile": "",           # mpv-inställning som fungerade senast (se PROFILES), tom = prova i ordning
}

_log_lock = threading.Lock()


def log(*parts):
    line = time.strftime("%Y-%m-%d %H:%M:%S ") + " ".join(str(p) for p in parts)
    with _log_lock:
        print(line, flush=True)
        try:
            if os.path.exists(LOG_FILE) and os.path.getsize(LOG_FILE) > 2_000_000:
                os.replace(LOG_FILE, LOG_FILE + ".1")
            with open(LOG_FILE, "a", encoding="utf-8") as f:
                f.write(line + "\n")
        except OSError:
            pass


# ---------------------------------------------------------------- inställningar

def load_config(path=CONFIG):
    cfg = dict(DEFAULTS)
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict):
            for k, v in data.items():
                if k in DEFAULTS and type(v) is type(DEFAULTS[k]):
                    cfg[k] = v
    except (OSError, ValueError):
        pass
    return cfg


def save_config(cfg, path=CONFIG):
    """Skriver säkert: först en tillfällig fil som synkas, sedan namnbyte (strömavbrott ger aldrig en halv fil)."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({k: cfg.get(k, v) for k, v in DEFAULTS.items()}, f, indent=1, ensure_ascii=False)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def normalize_server(text):
    """Adressen som skrevs → fullständig adress, samma regler som apparna (apps/windows/.../Address.cs):
    domännamn får https, IP-adresser och namn i hemnätet http och port 8420. '' = ogiltig."""
    s = (text or "").strip().rstrip("/")
    if not s or re.search(r"\s", s) or re.match(r"^https?:?/*$", s, re.I):
        return ""
    if "://" in s and not re.match(r"^https?://", s, re.I):
        return ""
    if not re.match(r"^https?://", s, re.I):
        hostport = s.split("/")[0]
        host = hostport.split(":")[0]
        local = bool(re.match(r"^\d{1,3}(\.\d{1,3}){3}$", host)) or "." not in host or bool(re.search(r"\.(local|lan|home)$", host, re.I))
        if local:
            s = "http://" + (s if ":" in hostport else hostport + ":%d" % DEFAULT_PORT + s[len(hostport):])
        else:
            s = "https://" + s
    try:
        u = urllib.parse.urlsplit(s)
        port = u.port
    except ValueError:
        return ""
    if u.scheme.lower() not in ("http", "https") or not u.hostname:
        return ""
    host = u.hostname.lower()
    if ":" in host:
        host = "[" + host + "]"
    default = (u.scheme.lower() == "http" and port == 80) or (u.scheme.lower() == "https" and port == 443)
    return "%s://%s%s%s" % (u.scheme.lower(), host, "" if port is None or default else ":%d" % port, u.path.rstrip("/"))


def origin_of(url):
    """Ursprunget (protokoll, värd, port) – webbsidan skickar det i Origin"""
    u = urllib.parse.urlsplit(url)
    return "%s://%s" % (u.scheme, u.netloc) if u.scheme and u.netloc else ""


def parse_boot_txt(text):
    """braxhn.txt på startpartitionen (går att skriva från en dator): nyckel=värde per rad, # är kommentar."""
    out = {}
    for line in (text or "").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip().lower()
        if re.match(r"^[a-z_]{2,30}$", k):
            out[k] = v.strip()
    return out


# ---------------------------------------------------------------- vad Pi:n spelar

def pi_caps(cfg):
    """Det mpv på en Raspberry Pi 4 avkodar utan att hacka (skickas till webben i native-ready).
    HEVC i hårdvara upp till 4K60 (även 10 bitar), H.264 i hårdvara upp till 1080p60. AV1, VP9 och övriga i
    processorn – 1080p klarar den. HDR visas inte (cage/Chromium har inget HDR-läge): servern tonmappar till SDR.
    AVI, MPEG-TS, MPEG-PS, WMV och FLV spelas också direkt. H.264 i 10 bitar (h10) skickas inte: det avkodas bara i
    processorn, och det klarar inte Pi:n."""
    audio = "aac,mp3,mp2,ac3,eac3,dts,truehd,mlp,flac,alac,opus,vorbis,wmav2,pcm_s16le,pcm_s24le,pcm_s32le,pcm_bluray,pcm_dvd"
    return {
        "c": "mp4,mkv,webm,avi,mpegts,mpeg,asf,flv",
        "v": "hevc,h264,av1,vp9,vp8,mpeg2video,mpeg4,vc1,wmv3,msmpeg4v3",
        "a": audio,
        "hdr": "0", "dv": "0",
        "vmax": "h264:1080,av1:1080,vp9:1080,vp8:1080,mpeg2video:1080,mpeg4:1080,vc1:1080,wmv3:1080,msmpeg4v3:1080",
    }


# mpv-inställningar som provas i ordning tills en fungerar (den som fungerade sparas i cfg.profile).
# dmabuf-wayland + drm: bilden går direkt från avkodaren till skärmen (4K HEVC utan kopiering) – Pi:ns bästa läge.
# gpu + kopiering: om kompositorn inte tar emot dmabuf. Sist: utan hårdvara (räcker för 1080p H.264).
PROFILES = {
    "zero-copy": ["--vo=dmabuf-wayland", "--hwdec=drm,v4l2m2m"],
    "gpu": ["--vo=gpu", "--gpu-context=wayland", "--hwdec=drm-copy,v4l2m2m-copy,auto-copy"],
    "software": ["--vo=gpu", "--gpu-context=wayland", "--hwdec=no"],
}
PROFILE_ORDER = ["zero-copy", "gpu", "software"]


def profile_order(saved):
    return ([saved] if saved in PROFILES else []) + [p for p in PROFILE_ORDER if p != saved]


def mpv_args(msg, cfg, sock, profile, title=None):
    """Kommandoraden för mpv. Filen öppnas pausad: agenten väljer spår och skärmläge först och startar sedan
    uppspelningen själv (Player._prepare) – då missas inga händelser medan anslutningen till mpv öppnas."""
    args = ["mpv", "--no-config", "--input-ipc-server=" + sock, "--fs", "--keep-open=yes", "--idle=no",
            "--osc=no", "--osd-level=0", "--input-default-bindings=no", "--input-vo-keyboard=yes",
            "--input-conf=" + os.path.join(HERE, "input.conf"), "--script=" + os.path.join(HERE, "braxhn.lua"),
            "--cursor-autohide=always", "--msg-level=all=warn", "--log-file=" + os.path.join(STATE_DIR, "mpv.log"),
            "--cache=yes", "--demuxer-max-bytes=150MiB", "--demuxer-max-back-bytes=50MiB",
            "--network-timeout=30", "--sub-auto=no", "--audio-file-auto=no", "--slang=sv,swe,en,eng",
            "--sub-font=DejaVu Sans", "--sub-font-size=44", "--sub-border-size=2.5",
            "--video-sync=display-resample" if profile != "zero-copy" else "--video-sync=audio",
            "--force-media-title=" + (title or msg.get("title") or "BraXhn TV")]
    args += PROFILES.get(profile, PROFILES["gpu"])
    if cfg.get("passthrough"):
        # Orört till förstärkaren: mpv pratar direkt med HDMI-ljudet (ALSA) – PipeWire kan inte skicka bitström
        args += ["--audio-spdif=ac3,eac3,dts,dts-hd,truehd", "--ao=alsa", "--audio-device=alsa/hdmi:CARD=vc4hdmi0,DEV=0"]
    args.append("--pause")
    start = float(msg.get("start") or 0)
    if start > 0:
        args.append("--start=%.1f" % start)
    args.append(msg["url"])
    return args


def pick_audio(tracks, ff_index):
    """mpv:s spårnummer för ljudspåret med ffmpeg-index ff_index (servern väljer efter kontots språk)"""
    if ff_index is None:
        return None
    for t in tracks:
        if t.get("type") == "audio" and t.get("ff-index") == ff_index:
            return t.get("id")
    return None


def pick_sub(tracks, sub, subs):
    """Undertexten som ska vara på: ('sid', id) för ett spår i filen, ('url', s) för en fil som läggs till, eller None"""
    if not sub:
        return None
    s = next((x for x in subs or [] if x.get("id") == sub), None)
    if not s:
        return None
    if s.get("index") is not None:
        for t in tracks:
            if t.get("type") == "sub" and t.get("ff-index") == s["index"]:
                return ("sid", t.get("id"))
        return None
    if s.get("url"):
        return ("url", s)
    return None


# ---------------------------------------------------------------- skärmens läge (wlr-randr)

def parse_wlr_randr(text):
    """wlr-randr → [{ name, modes: [{ w, h, hz, current, preferred }] }]"""
    outs, cur = [], None
    for line in (text or "").splitlines():
        if line and not line.startswith(" "):
            cur = {"name": line.split()[0], "modes": [], "enabled": True}
            outs.append(cur)
            continue
        if cur is None:
            continue
        s = line.strip()
        m = re.match(r"^(\d+)x(\d+) px, ([\d.]+) Hz(.*)$", s)
        if m:
            cur["modes"].append({"w": int(m.group(1)), "h": int(m.group(2)), "hz": float(m.group(3)),
                                 "current": "current" in m.group(4), "preferred": "preferred" in m.group(4)})
        elif s.startswith("Enabled:"):
            cur["enabled"] = s.endswith("yes")
    return [o for o in outs if o["modes"]]


def pick_mode(modes, w, h, fps, allow_4k=True):
    """Bästa läge för en film: upplösning som rymmer bilden (4K bara för 4K-film) och en frekvens som är en hel
    multipel av bildfrekvensen (23,976 → 23,976/47,952, 25 → 50, 29,97 → 59,94). None = behåll nuvarande."""
    if not modes:
        return None
    want_4k = allow_4k and (w > 1920 * 1.05 or h > 1080 * 1.05)
    target_h = 2160 if want_4k else 1080
    sizes = [m for m in modes if m["h"] == target_h and m["w"] >= m["h"] * 16 // 9 - 2]
    if not sizes and want_4k:
        sizes = [m for m in modes if m["h"] == 1080]
    if not sizes:
        return None

    def score(m):
        hz = m["hz"]
        if fps and fps > 1:
            ratio = hz / fps
            k = round(ratio)
            exact = k >= 1 and abs(ratio - k) < 0.0005  # 24 Hz för 23,976-film räknas inte (hackar var 42:a sekund)
            return (0 if exact else 1, abs(hz - 60) if not exact else hz)  # hel multipel först, helst lägst frekvens
        return (0 if abs(hz - 60) < 0.1 else 1, abs(hz - 60))
    best = sorted(sizes, key=score)[0]
    return best


def mode_arg(m):
    return "%dx%d@%.3fHz" % (m["w"], m["h"], m["hz"])


# ---------------------------------------------------------------- fjärrkontrollen (HDMI-CEC → tangenter)
# Kärnans CEC-drivrutin (vc4-hdmi) gör TV:ns knappar till tangenter (rc-cec). Chromium och mpv förstår inte alla
# (KEY_OK, KEY_EXIT), så agenten tar enheten för sig själv och skickar vanliga tangenter via en virtuell tangentbords-
# enhet (uinput). Blå knapp och inställningsmenyn öppnar Pi:ns inställningar.
EV_SYN, EV_KEY = 0x00, 0x01
K = {"ESC": 1, "ENTER": 28, "SPACE": 57, "BACKSPACE": 14, "UP": 103, "LEFT": 105, "RIGHT": 106, "DOWN": 108,
     "BACK": 158, "PLAYPAUSE": 164, "STOPCD": 166, "PREVIOUSSONG": 165, "NEXTSONG": 163, "REWIND": 168,
     "FASTFORWARD": 208, "PLAYCD": 200, "PAUSECD": 201, "OK": 352, "SELECT": 353, "EXIT": 174, "MENU": 139,
     "SETUP": 141, "INFO": 358, "RED": 398, "GREEN": 399, "YELLOW": 400, "BLUE": 401, "CHANNELUP": 402,
     "CHANNELDOWN": 403, "ROOT_MENU": 618, "CONTEXT_MENU": 438, "PLAY": 207, "STOP": 128, "PAUSE": 119,
     "NUMERIC_0": 512, "1": 2, "0": 11, "F12": 88}
CEC_MAP = {K["OK"]: K["ENTER"], K["SELECT"]: K["ENTER"], K["EXIT"]: K["BACK"], K["BACK"]: K["BACK"],
           K["UP"]: K["UP"], K["DOWN"]: K["DOWN"], K["LEFT"]: K["LEFT"], K["RIGHT"]: K["RIGHT"],
           K["PLAYCD"]: K["PLAYCD"], K["PAUSECD"]: K["PAUSECD"], K["PLAY"]: K["PLAYCD"], K["PAUSE"]: K["PAUSECD"],
           K["PLAYPAUSE"]: K["PLAYPAUSE"], K["STOPCD"]: K["STOPCD"], K["STOP"]: K["STOPCD"],
           K["REWIND"]: K["REWIND"], K["FASTFORWARD"]: K["FASTFORWARD"], K["NEXTSONG"]: K["NEXTSONG"],
           K["PREVIOUSSONG"]: K["PREVIOUSSONG"], K["CHANNELUP"]: K["NEXTSONG"], K["CHANNELDOWN"]: K["PREVIOUSSONG"],
           K["CONTEXT_MENU"]: K["MENU"], K["INFO"]: K["MENU"], K["RED"]: K["RED"], K["GREEN"]: K["GREEN"],
           K["YELLOW"]: K["YELLOW"]}
for _d in range(10):  # sifferknapparna (inloggningskoden) → siffror
    CEC_MAP[K["NUMERIC_0"] + _d] = K["0"] if _d == 0 else K["1"] + _d - 1
SETTINGS_KEYS = {K["BLUE"], K["SETUP"], K["ROOT_MENU"]}
EVENT = struct.Struct("llHHi")  # struct input_event på 64 bitar


def map_cec_key(code):
    """Tangent från TV:n → ('key', ny kod), ('settings', None) eller None (släpps)"""
    if code in SETTINGS_KEYS:
        return ("settings", None)
    if code in CEC_MAP:
        return ("key", CEC_MAP[code])
    return None


def find_cec_inputs(text):
    """/proc/bus/input/devices → händelsefiler för HDMI-CEC (vc4-hdmi-0, vc4-hdmi-1)"""
    out = []
    for block in (text or "").split("\n\n"):
        name = re.search(r'^N: Name="([^"]*)"', block, re.M)
        handlers = re.search(r"^H: Handlers=(.*)$", block, re.M)
        if not name or not handlers:
            continue
        if re.search(r"vc4-hdmi|cec", name.group(1), re.I):
            ev = re.search(r"\b(event\d+)\b", handlers.group(1))
            if ev:
                out.append("/dev/input/" + ev.group(1))
    return out


def _ioc(direction, typ, nr, size):
    return (direction << 30) | (size << 16) | (ord(typ) << 8) | nr


UI_SET_EVBIT = _ioc(1, "U", 100, 4)
UI_SET_KEYBIT = _ioc(1, "U", 101, 4)
UI_DEV_CREATE = _ioc(0, "U", 1, 0)
EVIOCGRAB = _ioc(1, "E", 0x90, 4)


class VirtualKeyboard:
    """En virtuell tangentbordsenhet (/dev/uinput) som Chromium och mpv läser som vilket tangentbord som helst"""

    def __init__(self, keys):
        self.fd = os.open("/dev/uinput", os.O_WRONLY | os.O_NONBLOCK)
        fcntl.ioctl(self.fd, UI_SET_EVBIT, EV_KEY)
        for k in sorted(set(keys)):
            fcntl.ioctl(self.fd, UI_SET_KEYBIT, k)
        name = b"BraXhn TV fjarrkontroll"
        dev = struct.pack("80sHHHHi", name, 0x06, 0x1d6b, 0x0104, 1, 0) + b"\0" * (4 * 64 * 4)
        os.write(self.fd, dev)
        fcntl.ioctl(self.fd, UI_DEV_CREATE)

    def emit(self, code, value):
        now = time.time()
        sec, usec = int(now), int((now % 1) * 1e6)
        os.write(self.fd, EVENT.pack(sec, usec, EV_KEY, code, value) + EVENT.pack(sec, usec, EV_SYN, 0, 0))


class Remote(threading.Thread):
    """Läser TV:ns fjärrkontroll och skickar vidare. on_settings() anropas för inställningsknappen."""

    def __init__(self, on_settings, on_activity):
        super().__init__(daemon=True, name="cec")
        self.on_settings, self.on_activity = on_settings, on_activity

    def run(self):
        kb, open_devs = None, {}
        while True:
            try:
                with open("/proc/bus/input/devices", encoding="utf-8", errors="replace") as f:
                    paths = find_cec_inputs(f.read())
                for p in paths:
                    if p in open_devs:
                        continue
                    try:
                        fd = os.open(p, os.O_RDONLY)
                        fcntl.ioctl(fd, EVIOCGRAB, 1)  # bara agenten ser den – annars kommer varje tryck två gånger
                        open_devs[p] = fd
                        log("fjärrkontroll:", p)
                    except OSError as e:
                        log("fjärrkontrollen kunde inte öppnas:", p, e)
                if open_devs and kb is None:
                    kb = VirtualKeyboard(list(CEC_MAP.values()) + [K["ESC"]])
                if not open_devs:
                    time.sleep(10)
                    continue
                import select
                r, _, _ = select.select(list(open_devs.values()), [], [], 10)
                for fd in r:
                    try:
                        data = os.read(fd, EVENT.size * 32)
                    except OSError:
                        for p, f2 in list(open_devs.items()):
                            if f2 == fd:
                                os.close(fd)
                                del open_devs[p]
                        continue
                    for i in range(0, len(data) - EVENT.size + 1, EVENT.size):
                        _, _, typ, code, value = EVENT.unpack_from(data, i)
                        if typ != EV_KEY:
                            continue
                        act = map_cec_key(code)
                        if not act:
                            continue
                        self.on_activity()
                        if act[0] == "settings":
                            if value == 1:
                                self.on_settings()
                        else:
                            kb.emit(act[1], value)
            except Exception as e:  # fjärrkontrollen får aldrig stoppa agenten
                log("fjärrkontroll:", e)
                time.sleep(10)


def cec_setup(turn_on):
    """Säger till TV:n att skärmen är en spelare som heter BraXhn TV, och (turn_on) slår på TV:n och byter ingång"""
    if not shutil.which("cec-ctl"):
        return
    for dev in sorted(p for p in os.listdir("/dev") if re.match(r"^cec\d+$", p)):
        path = "/dev/" + dev
        try:
            subprocess.run(["cec-ctl", "-d", path, "--playback", "--osd-name", "BraXhn TV"], capture_output=True, timeout=10)
            if turn_on:
                out = subprocess.run(["cec-ctl", "-d", path], capture_output=True, text=True, timeout=10).stdout
                pa = re.search(r"Physical Address\s*:\s*([0-9a-f.]+)", out, re.I)
                if pa and pa.group(1) != "f.f.f.f":
                    subprocess.run(["cec-ctl", "-d", path, "--to", "0", "--image-view-on"], capture_output=True, timeout=10)
                    subprocess.run(["cec-ctl", "-d", path, "--to", "15", "--active-source", "phys-addr=" + pa.group(1)],
                                   capture_output=True, timeout=10)
        except (OSError, subprocess.SubprocessError) as e:
            log("CEC:", path, e)


# ---------------------------------------------------------------- servern i hemnätet

def is_braxhn_status(data):
    return isinstance(data, dict) and data.get("name") == "BraXhn TV" and isinstance(data.get("version"), str)


def fetch_json(url, timeout=5, data=None):
    req = urllib.request.Request(url, data=data, headers={"User-Agent": "BraXhnTV-Pi/" + AGENT_VERSION, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read(1_000_000).decode("utf-8"))


def server_status(server, timeout=5):
    """Svarar servern? → { ok, version } eller { ok: False, error }"""
    try:
        d = fetch_json(server + "/api/status", timeout=timeout)
        if is_braxhn_status(d):
            return {"ok": True, "version": d["version"]}
        return {"ok": False, "error": "Adressen svarar, men det är inte en BraXhn TV-server"}
    except Exception as e:
        return {"ok": False, "error": friendly_net_error(e)}


def friendly_net_error(e):
    s = str(e)
    if "CERTIFICATE" in s.upper():
        return "Serverns certifikat godkändes inte – kontrollera adressen"
    if "timed out" in s or "timeout" in s.lower():
        return "Servern svarar inte – kontrollera att den är igång"
    if "Name or service not known" in s or "getaddrinfo" in s or "Temporary failure in name resolution" in s:
        return "Adressen hittades inte – kontrollera stavningen och att skärmen har nätverk"
    if "refused" in s.lower():
        return "Servern tar inte emot anslutningar på den porten"
    return "Kunde inte nå servern"


def local_networks(text):
    """`ip -4 -o addr show scope global` → nät att leta i (högst /24 runt den egna adressen)"""
    nets = []
    for m in re.finditer(r"inet (\d+\.\d+\.\d+\.\d+)/(\d+)", text or ""):
        ip, plen = m.group(1), int(m.group(2))
        try:
            net = ipaddress.ip_network("%s/%d" % (ip, max(plen, 24)), strict=False)
        except ValueError:
            continue
        if net.is_private and net not in nets:
            nets.append(net)
    return nets


def ssdp_find(timeout=2.5):
    """BraXhn TV:s DLNA-annonsering (om den är på): SERVER-raden innehåller BraXhnTV"""
    found = set()
    msg = ("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\n"
           "ST: urn:schemas-upnp-org:device:MediaServer:1\r\n\r\n").encode()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.5)
        s.sendto(msg, ("239.255.255.250", 1900))
        end = time.time() + timeout
        while time.time() < end:
            try:
                data, _ = s.recvfrom(4096)
            except socket.timeout:
                continue
            text = data.decode("utf-8", "replace")
            if "BraXhnTV" in text:
                loc = re.search(r"^LOCATION:\s*(http://[^/\s]+)", text, re.I | re.M)
                if loc:
                    found.add(loc.group(1))
        s.close()
    except OSError:
        pass
    return found


def discover(timeout=0.7):
    """Letar efter BraXhn TV-servrar i hemnätet: DLNA-annonsering och port 8420 på alla adresser i nätet"""
    out = {}
    try:
        text = subprocess.run(["ip", "-4", "-o", "addr", "show", "scope", "global"], capture_output=True, text=True, timeout=5).stdout
    except (OSError, subprocess.SubprocessError):
        text = ""
    hosts = []
    for net in local_networks(text):
        hosts += [str(h) for h in net.hosts()]
    cands = queue.Queue()
    for h in hosts[:1024]:
        cands.put("http://%s:%d" % (h, DEFAULT_PORT))
    for u in ssdp_find():
        cands.put(u)
    lock = threading.Lock()

    def worker():
        while True:
            try:
                u = cands.get_nowait()
            except queue.Empty:
                return
            try:
                d = fetch_json(u + "/api/status", timeout=timeout)
                if is_braxhn_status(d):
                    with lock:
                        out[u] = {"url": u, "version": d["version"]}
            except Exception:
                pass
    threads = [threading.Thread(target=worker, daemon=True) for _ in range(64)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=30)
    return sorted(out.values(), key=lambda x: x["url"])


# ---------------------------------------------------------------- wifi (NetworkManager)

def nmcli_split(line):
    """nmcli -t: fält delas med ':' och ':' i värden skrivs '\\:'"""
    out, cur, esc = [], "", False
    for ch in line:
        if esc:
            cur += ch
            esc = False
        elif ch == "\\":
            esc = True
        elif ch == ":":
            out.append(cur)
            cur = ""
        else:
            cur += ch
    out.append(cur)
    return out


def parse_wifi_list(text):
    nets = {}
    for line in (text or "").splitlines():
        f = nmcli_split(line)
        if len(f) < 4 or not f[0]:
            continue
        ssid, sig, sec, inuse = f[0], f[1], f[2], f[3]
        try:
            sig = int(sig)
        except ValueError:
            sig = 0
        prev = nets.get(ssid)
        if not prev or sig > prev["signal"]:
            nets[ssid] = {"ssid": ssid, "signal": sig, "secure": bool(sec.strip()) and sec.strip() != "--", "active": inuse.strip() == "*"}
    return sorted(nets.values(), key=lambda n: (not n["active"], -n["signal"]))


def wifi_list():
    try:
        r = subprocess.run(["nmcli", "-t", "-f", "SSID,SIGNAL,SECURITY,IN-USE", "dev", "wifi", "list", "--rescan", "yes"],
                           capture_output=True, text=True, timeout=30)
        return parse_wifi_list(r.stdout)
    except (OSError, subprocess.SubprocessError):
        return []


def wifi_connect(ssid, password):
    cmd = ["nmcli", "--wait", "30", "dev", "wifi", "connect", ssid]
    if password:
        cmd += ["password", password]
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=45)
    except (OSError, subprocess.SubprocessError):
        return {"ok": False, "error": "Wifi kunde inte startas – starta om skärmen och försök igen"}
    if r.returncode == 0:
        return {"ok": True}
    err = (r.stderr or r.stdout or "").lower()
    if "secrets were required" in err or "password" in err or "802-11-wireless-security" in err:
        return {"ok": False, "error": "Fel lösenord – försök igen"}
    if "no network with ssid" in err:
        return {"ok": False, "error": "Nätverket hittades inte – flytta skärmen närmare routern eller sök igen"}
    return {"ok": False, "error": "Kunde inte ansluta till nätverket – försök igen"}


def network_state():
    try:
        out = subprocess.run(["nmcli", "-t", "-f", "TYPE,STATE,CONNECTION", "dev"], capture_output=True, text=True, timeout=10).stdout
    except (OSError, subprocess.SubprocessError):
        return {"connected": False}
    for line in out.splitlines():
        f = nmcli_split(line)
        if len(f) >= 3 and f[1] == "connected" and f[0] in ("ethernet", "wifi"):
            return {"connected": True, "type": "kabel" if f[0] == "ethernet" else "wifi", "name": f[2]}
    return {"connected": False}


# ---------------------------------------------------------------- självuppdatering

def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def update_plan(remote_files, local_dir):
    """Vilka filer skiljer sig från serverns? remote_files = [{ name, sha256, size }] från /api/pi/agent"""
    todo = []
    for f in remote_files or []:
        n = f.get("name", "")
        if not re.match(r"^[a-z0-9_-]{1,40}\.(py|lua|conf|html|js|css|svg|json)$", n) or n == "launcher.py":
            continue
        p = os.path.join(local_dir, n)
        if not os.path.exists(p) or sha256_file(p) != f.get("sha256"):
            todo.append(f)
    return todo


# Filerna i en utgåva på GitHub. Bara utgåvans tagg används, aldrig en gren eller en commit.
RELEASE_FILES = os.environ.get("BRAXHN_RELEASE_FILES", "https://raw.githubusercontent.com/BraXhn/braxhn-tv/v%s/apps/pi/agent/%s")


def version_tuple(v):
    return tuple(int(x) for x in re.findall(r"\d+", str(v or ""))[:3])


def verify_release(info, files):
    """Servern nås utan https: vem som helst på nätverket kan svara i dess ställe. Koden används därför bara om varje
    ändrad fil är exakt den som finns i utgåvan på GitHub (hämtas med https), och aldrig en äldre version."""
    version = str(info.get("server") or "")
    if not re.match(r"^\d{1,4}\.\d{1,4}\.\d{1,4}$", version):
        raise ValueError("servern kör ingen vanlig utgåva, uppdateringen kan inte kontrolleras")
    for name, data in files.items():
        req = urllib.request.Request(RELEASE_FILES % (version, urllib.parse.quote(name)), headers={"User-Agent": "BraXhnTV-Pi/" + AGENT_VERSION})
        with urllib.request.urlopen(req, timeout=30) as r:
            if r.read(5_000_001) != data:
                raise ValueError("filen är inte den som finns i utgåvan: " + name)
    main = files.get("braxhn_pi.py")
    if main is not None:
        m = re.search(rb'^AGENT_VERSION = "([^"]+)"', main, re.M)
        if not m or version_tuple(m.group(1).decode()) < version_tuple(AGENT_VERSION):
            raise ValueError("servern erbjuder en äldre version")


def apply_update(server, info, agent_dir=AGENT_DIR):
    """Hämtar ändrade filer till en ny mapp, provar den (--selftest) och byter. launcher.py ser update-pending och
    lägger tillbaka agent.prev om den nya versionen inte bekräftar inom tre minuter."""
    todo = update_plan(info.get("files"), agent_dir)
    if not todo:
        return False
    new = agent_dir + ".new"
    shutil.rmtree(new, ignore_errors=True)
    shutil.copytree(agent_dir, new, ignore=shutil.ignore_patterns("__pycache__"))
    wanted = {f["name"] for f in info.get("files") or []}
    fetched = {}
    for f in todo:
        req = urllib.request.Request(server + "/api/pi/agent/" + urllib.parse.quote(f["name"]), headers={"User-Agent": "BraXhnTV-Pi/" + AGENT_VERSION})
        with urllib.request.urlopen(req, timeout=30) as r:
            data = r.read(5_000_000)
        if hashlib.sha256(data).hexdigest() != f.get("sha256"):
            raise ValueError("kontrollsumman stämmer inte för " + f["name"])
        fetched[f["name"]] = data
    if not server.lower().startswith("https://"):
        verify_release(info, fetched)
    for n, data in fetched.items():
        with open(os.path.join(new, n), "wb") as out:
            out.write(data)
    for n in os.listdir(new):  # filer som servern inte längre har tas bort (utom startaren)
        if n not in wanted and n != "launcher.py" and os.path.isfile(os.path.join(new, n)):
            os.remove(os.path.join(new, n))
    r = subprocess.run([sys.executable, os.path.join(new, "braxhn_pi.py"), "--selftest"], capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        shutil.rmtree(new, ignore_errors=True)
        raise RuntimeError("den nya versionen klarade inte självtestet: " + (r.stdout + r.stderr)[-400:])
    prev = agent_dir + ".prev"
    shutil.rmtree(prev, ignore_errors=True)
    os.rename(agent_dir, prev)
    os.rename(new, agent_dir)
    with open(PENDING, "w") as f:
        f.write(info.get("agent") or "?")
    log("uppdaterad till", info.get("agent"), "– startar om")
    return True


def confirm_update():
    """Den nya versionen fungerar (Chromium och den lokala adressen är igång): startaren behöver inte backa"""
    try:
        os.remove(PENDING)
        log("uppdateringen bekräftad")
    except FileNotFoundError:
        pass


# ---------------------------------------------------------------- Chromium

def chromium_ua(version, port=PORT):
    v = version or "140.0.0.0"
    return ("Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/%s Safari/537.36 "
            "BraXhnTV-Pi/%s (%d)" % (v, AGENT_VERSION, port))


def chromium_args(binary, url, ua, profile_dir):
    return [binary, "--kiosk", "--noerrdialogs", "--disable-infobars", "--no-first-run", "--disable-session-crashed-bubble",
            "--lang=sv-SE", "--ozone-platform=wayland", "--password-store=basic", "--autoplay-policy=no-user-gesture-required",
            "--check-for-update-interval=31536000", "--disable-pinch", "--overscroll-history-navigation=0",
            # Webben pratar med agenten på 127.0.0.1 – Chrome frågar annars om lov (Local Network Access)
            "--disable-features=Translate,TranslateUI,MediaRouter,InfiniteSessionRestore,LocalNetworkAccessChecks,PrivateNetworkAccessRespectPreflightResults",
            "--enable-features=OverlayScrollbar", "--user-agent=" + ua, "--user-data-dir=" + profile_dir, url]


def chromium_binary():
    return shutil.which("chromium") or shutil.which("chromium-browser")


def chromium_version(binary):
    try:
        out = subprocess.run([binary, "--version"], capture_output=True, text=True, timeout=20).stdout
        m = re.search(r"(\d+\.\d+\.\d+\.\d+)", out)
        return m.group(1) if m else None
    except (OSError, subprocess.SubprocessError):
        return None


def clean_profile(profile_dir):
    """Ingen "Chromium stängdes oväntat"-ruta efter strömavbrott, och ingen översättningsfråga"""
    p = os.path.join(profile_dir, "Default", "Preferences")
    try:
        with open(p, encoding="utf-8") as f:
            d = json.load(f)
    except (OSError, ValueError):
        d = {}
    prof = d.setdefault("profile", {})
    prof["exited_cleanly"] = True
    prof["exit_type"] = "Normal"
    d.setdefault("translate", {})["enabled"] = False
    try:
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            json.dump(d, f)
    except OSError:
        pass


class Browser(threading.Thread):
    """Håller Chromium igång. open(url) startar om den på en ny adress (inställningssidan och tillbaka)."""

    def __init__(self):
        super().__init__(daemon=True, name="chromium")
        self.url = "http://127.0.0.1:%d/start" % PORT
        self.proc = None
        self.lock = threading.Lock()
        self.binary = chromium_binary()
        self.ua = chromium_ua(chromium_version(self.binary) if self.binary else None)
        self.profile = os.path.join(STATE_DIR, "chromium")
        self.started_at = 0

    def open(self, url):
        with self.lock:
            self.url = url
            p = self.proc
        if p and p.poll() is None:
            p.terminate()

    def run(self):
        if not self.binary:
            log("Chromium saknas")
            return
        fails = 0
        while True:
            clean_profile(self.profile)
            with self.lock:
                url = self.url
                self.proc = subprocess.Popen(chromium_args(self.binary, url, self.ua, self.profile),
                                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                self.started_at = time.time()
            rc = self.proc.wait()
            ran = time.time() - self.started_at
            fails = fails + 1 if ran < 20 else 0
            if rc not in (0, -15):
                log("Chromium avslutades (%s) efter %d s" % (rc, ran))
            time.sleep(min(30, 1 + fails * 3))


# ---------------------------------------------------------------- mpv

class Player:
    """En film i mpv. Pratar med mpv via JSON-IPC och skickar native-* till webben genom bridge.broadcast."""

    def __init__(self, agent):
        self.agent = agent
        self.proc = None
        self.sock = os.path.join(os.environ.get("XDG_RUNTIME_DIR", STATE_DIR), "braxhn-mpv.sock")
        self.cur = None           # meddelandet native-play som spelas
        self.started = False
        self.pos = 0.0
        self.paused = False
        self.ended = False
        self.last_sent = 0
        self.ui_mode = None       # skärmens läge före filmen (läggs tillbaka efteråt)
        self.lock = threading.RLock()
        self.conn = None
        self.req = 0
        self.replies = {}
        self.closing = False
        self.profiles = []

    # --- IPC
    def _send(self, cmd, wait=False, timeout=3):
        with self.lock:
            if not self.conn:
                return None
            self.req += 1
            rid = self.req
            ev = threading.Event() if wait else None
            if ev:
                self.replies[rid] = [ev, None]
            try:
                self.conn.sendall((json.dumps({"command": cmd, "request_id": rid}) + "\n").encode())
            except OSError:
                return None
        if not ev:
            return None
        ev.wait(timeout)
        with self.lock:
            r = self.replies.pop(rid, [None, None])[1]
        return r

    def get(self, prop):
        r = self._send(["get_property", prop], wait=True)
        return r.get("data") if isinstance(r, dict) and r.get("error") == "success" else None

    def _reader(self, conn, proc):
        buf = b""
        while True:
            try:
                chunk = conn.recv(65536)
            except OSError:
                break
            if not chunk:
                break
            buf += chunk
            while b"\n" in buf:
                line, buf = buf.split(b"\n", 1)
                try:
                    m = json.loads(line)
                except ValueError:
                    continue
                if "request_id" in m and "event" not in m:
                    with self.lock:
                        w = self.replies.get(m["request_id"])
                        if w:
                            w[1] = m
                            w[0].set()
                    continue
                try:
                    self._event(m, proc)
                except Exception as e:
                    log("mpv-händelse:", e)

    def _event(self, m, proc):
        ev = m.get("event")
        if proc is not self.proc:
            return
        if ev == "property-change":
            name, val = m.get("name"), m.get("data")
            if name == "time-pos" and isinstance(val, (int, float)):
                self.pos = float(val)
                if self.started and not self.paused and time.time() - self.last_sent >= 10:
                    self._progress()
            elif name == "pause":
                self.paused = bool(val)
                if self.started:
                    self._progress()
            elif name == "eof-reached" and val is True and self.started and not self.ended:
                self.ended = True
                self.agent.broadcast({"t": "native-ended", "id": self.cur["id"], "pos": self.pos})
        elif ev == "client-message":
            args = m.get("args") or []
            if len(args) >= 2 and args[0] == "braxhn-event":
                self.on_lua(args[1], args[2:])

    def _progress(self):
        self.last_sent = time.time()
        if self.cur and self.pos >= 1:
            self.agent.broadcast({"t": "native-progress", "id": self.cur["id"], "pos": self.pos})

    # --- händelser från braxhn.lua (fjärrkontrollen i mpv)
    def on_lua(self, what, rest):
        if not self.cur:
            return
        i = self.cur["id"]
        if what == "activity":
            self.agent.broadcast({"t": "native-activity", "id": i})
        elif what == "close":
            self.stop(send_closed=True)
        elif what == "next" and self.cur.get("nextId"):
            self.agent.broadcast({"t": "native-next", "id": i, "pos": self.pos, "auto": bool(rest and rest[0] == "auto")})
        elif what == "web":
            # "Spela i webbspelaren" (menyn): webben tar över där filmen var
            pos = self.pos
            self.stop(send_closed=False)
            self.agent.broadcast({"t": "native-failed", "id": i, "pos": pos, "user": True})

    # --- start och stopp
    def play(self, msg):
        with self.lock:
            if self.proc and self.proc.poll() is None:
                if self.cur and self.cur["id"] != msg["id"] and not self.ended:
                    self.agent.broadcast({"t": "native-closed", "id": self.cur["id"], "pos": self.pos, "replaced": True})
                self._kill(restore=False)
            self.proc, self.conn = None, None
            self.cur, self.started, self.ended, self.pos, self.paused, self.closing = msg, False, False, float(msg.get("start") or 0), False, False
            self.profiles = profile_order(self.agent.cfg.get("profile"))
        self._launch()

    def _launch(self):
        cfg = self.agent.cfg
        self.profile = self.profiles.pop(0)
        try:
            os.remove(self.sock)
        except FileNotFoundError:
            pass
        args = mpv_args(self.cur, cfg, self.sock, self.profile)
        # Felutskriften till en fil: en pipe som ingen läser fylls under en lång film och stoppar mpv
        errf = open(os.path.join(STATE_DIR, "mpv-fel.txt"), "w+b")
        proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=errf)
        proc.errf = errf
        self.proc = proc
        for _ in range(100):
            if os.path.exists(self.sock) or proc.poll() is not None:
                break
            time.sleep(0.05)
        conn = None
        try:
            conn = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            conn.connect(self.sock)
        except OSError:
            conn = None
        with self.lock:
            self.conn = conn
        if conn:
            threading.Thread(target=self._reader, args=(conn, proc), daemon=True).start()
            for n, prop in enumerate(["time-pos", "pause", "eof-reached"], 1):
                self._send(["observe_property", n, prop])
            self.info()
            threading.Thread(target=self._prepare, args=(proc,), daemon=True).start()
        threading.Thread(target=self._watch, args=(proc, self.cur), daemon=True).start()

    def _prepare(self, proc):
        """Väntar tills filen är öppnad (högst 18 s – webben väntar 20 s), väljer spår och läge och startar."""
        end = time.time() + 18
        while time.time() < end and proc is self.proc and proc.poll() is None:
            tracks = self.get("track-list")
            if tracks and any(t.get("type") == "video" for t in tracks) and self.get("duration") is not None:
                break
            time.sleep(0.1)
        else:
            if proc is self.proc and proc.poll() is None:
                log("mpv öppnade inte filen i tid")
                self.closing = True
                self._send(["quit"])
            return
        try:
            self.on_loaded(proc)
        except Exception as e:
            log("mpv-förberedelse:", e)
        if proc is not self.proc or proc.poll() is not None:
            return
        self._send(["set_property", "pause", False], wait=True)
        self.started = True
        self.agent.cfg_set("profile", self.profile)
        self.agent.broadcast({"t": "native-started", "id": self.cur["id"]})
        log("mpv spelar", self.cur.get("title"), "(%s)" % self.profile)

    def info(self):
        c = self.cur or {}
        self._send(["script-message", "braxhn-info", json.dumps({
            "title": c.get("title", ""), "hasNext": bool(c.get("nextId")), "autoNext": bool(c.get("autoNext")),
            "duration": c.get("duration") or 0})])

    def on_loaded(self, proc):
        """Filen är öppnad: rätt ljud och undertext, skärmens läge efter filmen, sedan spela"""
        if proc is not self.proc:
            return
        c = self.cur
        tracks = self.get("track-list") or []
        aid = pick_audio(tracks, c.get("audio"))
        if aid is not None:
            self._send(["set_property", "aid", aid])
        for s in c.get("subs") or []:  # filer bredvid filmen och nedladdade: läggs till så att menyn visar dem
            if s.get("url"):
                self._send(["sub-add", s["url"], "auto", s.get("label") or s.get("lang") or "Undertext", s.get("lang") or ""], wait=True, timeout=8)
        tracks = self.get("track-list") or tracks
        pick = pick_sub(tracks, c.get("sub"), c.get("subs"))
        if pick and pick[0] == "sid":
            self._send(["set_property", "sid", pick[1]])
        elif pick and pick[0] == "url":
            for t in tracks:
                if t.get("type") == "sub" and t.get("external") and t.get("title") == (pick[1].get("label") or pick[1].get("lang") or "Undertext"):
                    self._send(["set_property", "sid", t.get("id")])
                    break
        else:
            self._send(["set_property", "sid", "no"])
        if self.agent.cfg.get("matchMode"):
            try:
                v = next((t for t in tracks if t.get("type") == "video" and t.get("selected")), {})
                w = v.get("demux-w") or self.get("width") or 0
                h = v.get("demux-h") or self.get("height") or 0
                fps = v.get("demux-fps") or self.get("container-fps") or 0
                self.switch_mode(int(w or 0), int(h or 0), float(fps or 0))
            except Exception as e:
                log("skärmläge:", e)

    def switch_mode(self, w, h, fps):
        outs = self.agent.display()
        if not outs:
            return
        o = outs[0]
        cur = next((m for m in o["modes"] if m["current"]), None)
        best = pick_mode(o["modes"], w, h, fps)
        if not best or not cur or (best["w"], best["h"], round(best["hz"], 2)) == (cur["w"], cur["h"], round(cur["hz"], 2)):
            return
        if self.ui_mode is None:
            self.ui_mode = (o["name"], cur)
        log("skärmläge för filmen: %s (%dx%d, %.3f bilder/s)" % (mode_arg(best), w, h, fps))
        self.agent.set_mode(o["name"], best)
        time.sleep(2.0)  # TV:n behöver en stund att synka om

    def restore_mode(self):
        if self.ui_mode:
            name, mode = self.ui_mode
            self.ui_mode = None
            self.agent.set_mode(name, mode)

    def _watch(self, proc, msg):
        rc = proc.wait()
        err = b""
        try:
            proc.errf.seek(0)
            err = proc.errf.read()[-600:]
            proc.errf.close()
        except Exception:
            pass
        with self.lock:  # play() byter film under låset: en gammal mpv som stängs får inte röra den nya
            if proc is not self.proc:
                return
            self._after(proc, msg, rc, err)

    def _after(self, proc, msg, rc, err):
        if not self.started and not self.closing:
            if err:
                log("mpv (%s):" % self.profile, err.decode("utf-8", "replace").strip())
            if self.profiles and rc != 0:
                log("mpv startade inte med %s – provar nästa inställning" % self.profile)
                self._launch()
                return
            self.agent.broadcast({"t": "native-failed", "id": msg["id"], "pos": float(msg.get("start") or 0)})
        elif not self.closing:
            # mpv stängdes utan att agenten bad om det (krasch, eller stängd från en tangent mpv själv hanterar)
            self.agent.broadcast({"t": "native-closed", "id": msg["id"], "pos": self.pos})
        with self.lock:
            self.conn = None
            self.proc = None
            self.cur = None
        self.restore_mode()

    def _kill(self, restore=True):
        p = self.proc
        self.closing = True
        if p and p.poll() is None:
            self._send(["quit"])
            try:
                p.wait(timeout=3)
            except subprocess.TimeoutExpired:
                p.kill()
        if restore:
            self.restore_mode()

    def stop(self, send_closed=False):
        with self.lock:
            cur, pos = self.cur, self.pos
            if not cur:
                return
            self._kill()
        if send_closed:
            self.agent.broadcast({"t": "native-closed", "id": cur["id"], "pos": pos})

    def playing(self):
        return bool(self.proc and self.proc.poll() is None)


# ---------------------------------------------------------------- lokala adressen (webben och inställningssidan)

class Bridge(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


STATIC = {"/setup": "setup.html", "/start": "setup.html", "/setup.js": "setup.js", "/setup.css": "setup.css", "/logo.svg": "logo.svg"}


def make_handler(agent):
    class H(http.server.BaseHTTPRequestHandler):
        server_version = "BraXhnTV-Pi/" + AGENT_VERSION
        protocol_version = "HTTP/1.1"

        def log_message(self, *a):
            pass

        def _origin_ok(self, page_only=False):
            """Webbsidan från servern (meddelanden till mpv) eller inställningssidan på 127.0.0.1"""
            o = self.headers.get("Origin")
            local = {"http://127.0.0.1:%d" % PORT, "http://localhost:%d" % PORT}
            if o is None:
                return True  # samma ursprung (GET från inställningssidan) eller agentens egna anrop
            if o in local:
                return True
            return not page_only and o == origin_of(agent.cfg.get("server") or "")

        def _host_ok(self):
            """Bara 127.0.0.1/localhost med rätt port: en webbsida som pekar sitt eget namn mot 127.0.0.1
            (DNS-rebinding) får annars samma ursprung som skärmens sidor och kan läsa svaren utan Origin."""
            h = (self.headers.get("Host") or "").strip().lower()
            return h in ("127.0.0.1:%d" % PORT, "localhost:%d" % PORT)

        def _cors(self):
            o = self.headers.get("Origin")
            if o:
                self.send_header("Access-Control-Allow-Origin", o)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Private-Network", "true")

        def _json(self, code, data):
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self._cors()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _body(self):
            n = int(self.headers.get("Content-Length") or 0)
            if n > 100_000:
                return None
            try:
                return json.loads(self.rfile.read(n) or b"{}")
            except ValueError:
                return None

        def do_OPTIONS(self):
            if not self._host_ok():
                return self._json(403, {"error": "Nekad"})
            if not self._origin_ok():
                self.send_response(403)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            self.send_response(204)
            self._cors()
            self.send_header("Access-Control-Allow-Methods", "GET, POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Max-Age", "600")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self):
            if not self._host_ok():
                return self._json(403, {"error": "Nekad"})
            path = urllib.parse.urlsplit(self.path).path
            if path in STATIC:
                if self.headers.get("Origin") and not self._origin_ok(page_only=True):
                    return self._json(403, {"error": "Nekad"})
                return self._static(STATIC[path])
            if path == "/events":
                if not self._origin_ok():
                    return self._json(403, {"error": "Nekad"})
                return self._events()
            if not self._origin_ok(page_only=True):
                return self._json(403, {"error": "Nekad"})
            if path == "/api/state":
                return self._json(200, agent.state())
            if path == "/api/check":
                srv = agent.cfg.get("server")
                st = server_status(srv, timeout=4) if srv else {"ok": False, "error": "Ingen server vald"}
                agent.server_ok = st["ok"]
                return self._json(200, st)
            if path == "/api/wifi":
                return self._json(200, {"networks": wifi_list()})
            if path == "/api/discover":
                return self._json(200, {"servers": discover()})
            return self._json(404, {"error": "Finns inte"})

        def do_POST(self):
            if not self._host_ok():
                return self._json(403, {"error": "Nekad"})
            path = urllib.parse.urlsplit(self.path).path
            body = self._body()
            if body is None:
                return self._json(400, {"error": "Felaktig förfrågan"})
            if path == "/msg":
                if not self._origin_ok():
                    return self._json(403, {"error": "Nekad"})
                agent.on_web(body)
                return self._json(200, {"ok": True})
            if not self._origin_ok(page_only=True):
                return self._json(403, {"error": "Nekad"})
            if path == "/api/server":
                url = normalize_server(body.get("server", ""))
                if not url:
                    return self._json(400, {"error": "Adressen ser inte rätt ut – skriv till exempel 192.168.1.10 eller tv.exempel.se"})
                st = server_status(url)
                if not st["ok"]:
                    return self._json(400, {"error": st["error"]})
                agent.cfg_set("server", url)
                log("server:", url)
                return self._json(200, {"ok": True, "server": url, "version": st["version"]})
            if path == "/api/wifi":
                ssid = str(body.get("ssid", ""))[:64]
                if not ssid:
                    return self._json(400, {"error": "Välj ett nätverk"})
                return self._json(200, wifi_connect(ssid, str(body.get("password", ""))[:128]))
            if path == "/api/settings":
                for k in ("autoUpdate", "matchMode", "passthrough", "tvOn", "cec", "native"):
                    if isinstance(body.get(k), bool):
                        agent.cfg_set(k, body[k])
                return self._json(200, {"ok": True, "settings": agent.public_cfg()})
            if path == "/api/open":
                agent.open_tv()
                return self._json(200, {"ok": True})
            if path == "/api/update":
                return self._json(200, agent.check_update(force=True))
            if path == "/api/restart":
                threading.Thread(target=lambda: (time.sleep(0.5), os.kill(os.getpid(), signal.SIGTERM)), daemon=True).start()
                return self._json(200, {"ok": True})
            if path == "/api/reboot":
                subprocess.Popen(["systemctl", "reboot"])
                return self._json(200, {"ok": True})
            return self._json(404, {"error": "Finns inte"})

        def _static(self, name):
            try:
                with open(os.path.join(HERE, name), "rb") as f:
                    data = f.read()
            except OSError:
                return self._json(404, {"error": "Finns inte"})
            ext = name.rsplit(".", 1)[-1]
            ctype = {"html": "text/html", "js": "text/javascript", "css": "text/css", "svg": "image/svg+xml"}.get(ext, "application/octet-stream")
            self.send_response(200)
            self.send_header("Content-Type", ctype + "; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _events(self):
            q = agent.subscribe()
            self.send_response(200)
            self._cors()
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "keep-alive")
            self.end_headers()
            try:
                self.wfile.write(b"retry: 2000\n\n")
                self.wfile.flush()
                while True:
                    try:
                        m = q.get(timeout=15)
                        self.wfile.write(b"data: " + json.dumps(m, ensure_ascii=False).encode("utf-8") + b"\n\n")
                    except queue.Empty:
                        self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
            except (OSError, ValueError):
                pass
            finally:
                agent.unsubscribe(q)
                self.close_connection = True
    return H


# ---------------------------------------------------------------- agenten

class Agent:
    def __init__(self):
        self.cfg = load_config()
        self.cfg_lock = threading.Lock()
        self.subs = []
        self.subs_lock = threading.Lock()
        self.player = Player(self)
        self.browser = None
        self.last_update_check = 0
        self.update_state = {}
        self.server_ok = None

    # inställningar
    def cfg_set(self, k, v):
        with self.cfg_lock:
            if self.cfg.get(k) == v:
                return
            self.cfg[k] = v
            try:
                save_config(self.cfg)
            except OSError as e:
                log("inställningarna kunde inte sparas:", e)

    def public_cfg(self):
        return {k: self.cfg.get(k) for k in ("server", "autoUpdate", "matchMode", "passthrough", "tvOn", "cec", "native")}

    # webben
    def subscribe(self):
        q = queue.Queue(maxsize=200)
        with self.subs_lock:
            self.subs.append(q)
        return q

    def unsubscribe(self, q):
        with self.subs_lock:
            if q in self.subs:
                self.subs.remove(q)

    def broadcast(self, m):
        with self.subs_lock:
            subs = list(self.subs)
        for q in subs:
            try:
                q.put_nowait(m)
            except queue.Full:
                pass

    def on_web(self, m):
        t = m.get("t") if isinstance(m, dict) else None
        if t == "native-check":
            self.broadcast({"t": "native-ready", "ok": bool(self.cfg.get("native")) and bool(shutil.which("mpv")),
                            "caps": pi_caps(self.cfg), "host": "pi", "version": AGENT_VERSION})
        elif t == "native-play":
            if not isinstance(m.get("id"), int) or not isinstance(m.get("url"), str):
                return
            server = self.cfg.get("server") or ""
            if not server or origin_of(m["url"]) != origin_of(server):
                log("strömlänk till en annan server nekades")
                self.broadcast({"t": "native-failed", "id": m["id"], "pos": float(m.get("start") or 0)})
                return
            threading.Thread(target=self.player.play, args=(m,), daemon=True).start()
        elif t == "native-stop":
            if self.player.cur and (m.get("id") is None or m.get("id") == self.player.cur.get("id")):
                self.player.stop(send_closed=False)
        elif t == "native-skip":
            log("webbspelaren spelar:", m.get("why"), "; ".join(str(r) for r in (m.get("reasons") or [])[:3]))

    # skärmen
    def display(self):
        try:
            out = subprocess.run(["wlr-randr"], capture_output=True, text=True, timeout=10).stdout
            return parse_wlr_randr(out)
        except (OSError, subprocess.SubprocessError):
            return []

    def set_mode(self, output, mode):
        try:
            subprocess.run(["wlr-randr", "--output", output, "--mode", mode_arg(mode)], capture_output=True, timeout=15)
        except (OSError, subprocess.SubprocessError) as e:
            log("wlr-randr:", e)

    def ui_mode(self):
        """Gränssnittet i 1080p även när TV:n föredrar 4K (Chromium orkar inte 4K på en Pi 4)"""
        outs = self.display()
        if not outs:
            return
        o = outs[0]
        cur = next((m for m in o["modes"] if m["current"]), None)
        if cur and cur["h"] <= 1080:
            return
        best = pick_mode(o["modes"], 1920, 1080, 60, allow_4k=False)
        if best:
            log("gränssnittet i", mode_arg(best))
            self.set_mode(o["name"], best)

    # navigering
    def open_tv(self):
        s = self.cfg.get("server")
        if self.browser:
            self.browser.open((s + "/") if s else "http://127.0.0.1:%d/setup" % PORT)

    def open_settings(self):
        if self.player.playing():
            return  # under en film: Tillbaka först
        if self.browser:
            self.browser.open("http://127.0.0.1:%d/setup#installningar" % PORT)

    def state(self):
        s = self.cfg.get("server") or ""
        return {"version": AGENT_VERSION, "server": s, "serverOk": self.server_ok, "network": network_state(),
                "settings": self.public_cfg(), "update": self.update_state, "model": read_text("/proc/device-tree/model").strip("\0 \n"),
                "temp": cpu_temp(), "ip": local_ip(), "hostname": socket.gethostname(), "profile": self.cfg.get("profile") or "",
                "boot": parse_boot_txt(read_text("/boot/firmware/braxhn.txt")).get("server", "")}

    # uppdateringar
    def check_update(self, force=False):
        s = self.cfg.get("server")
        if not s:
            return {"ok": False, "error": "Ingen server vald"}
        if not force and (not self.cfg.get("autoUpdate") or time.time() - self.last_update_check < 6 * 3600):
            return {"ok": True}
        self.last_update_check = time.time()
        if self.player.playing():
            return {"ok": False, "error": "Uppdateras efter filmen"}
        try:
            info = fetch_json(s + "/api/pi/agent", timeout=15)
            if not update_plan(info.get("files"), HERE):
                self.update_state = {"latest": True, "at": int(time.time())}
                return {"ok": True, "latest": True}
            if apply_update(s, info, HERE):
                threading.Thread(target=lambda: (time.sleep(1), os.kill(os.getpid(), signal.SIGTERM)), daemon=True).start()
                return {"ok": True, "updated": info.get("agent")}
        except Exception as e:
            log("uppdatering:", e)
            self.update_state = {"error": "Uppdateringen misslyckades – försöker igen senare", "at": int(time.time())}
            return {"ok": False, "error": self.update_state["error"]}
        return {"ok": True}

    def loop(self):
        """Bakgrund: servern svarar?, uppdateringar"""
        confirmed_at = time.time() + 30
        while True:
            s = self.cfg.get("server")
            self.server_ok = server_status(s, timeout=5)["ok"] if s else None
            if os.path.exists(PENDING) and time.time() > confirmed_at and self.browser and self.browser.proc and self.browser.proc.poll() is None:
                confirm_update()
            if self.server_ok:
                self.check_update()
            time.sleep(30)

    def run(self):
        os.makedirs(STATE_DIR, exist_ok=True)
        log("BraXhn TV-skärmen startar, agent", AGENT_VERSION)
        httpd = Bridge(("127.0.0.1", PORT), make_handler(self))
        threading.Thread(target=httpd.serve_forever, daemon=True, name="bridge").start()
        self.ui_mode()
        if self.cfg.get("cec"):
            threading.Thread(target=cec_setup, args=(self.cfg.get("tvOn"),), daemon=True).start()
            Remote(self.open_settings, lambda: None).start()
        self.browser = Browser()
        self.browser.start()
        threading.Thread(target=self.loop, daemon=True, name="loop").start()

        def bye(*_):
            self.player.stop(send_closed=True)
            p = self.browser.proc if self.browser else None
            if p and p.poll() is None:
                p.terminate()
            os._exit(0)
        signal.signal(signal.SIGTERM, bye)
        signal.signal(signal.SIGINT, bye)
        while True:
            time.sleep(3600)


def read_text(path, default=""):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return default


def cpu_temp():
    t = read_text("/sys/class/thermal/thermal_zone0/temp").strip()
    return round(int(t) / 1000, 1) if t.isdigit() else None


def local_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("192.0.2.1", 9))  # skickar inget – väljer bara utgående adress
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return ""


# ---------------------------------------------------------------- självtest (före varje uppdatering, utan nät)

def selftest():
    assert normalize_server("192.168.1.10") == "http://192.168.1.10:8420"
    assert normalize_server("tv.exempel.se") == "https://tv.exempel.se"
    assert normalize_server("unraid") == "http://unraid:8420"
    assert normalize_server("http://192.168.1.10:8420/") == "http://192.168.1.10:8420"
    assert normalize_server("ftp://x") == "" and normalize_server("a b") == ""
    assert origin_of("https://tv.exempel.se/bas") == "https://tv.exempel.se"
    assert parse_boot_txt("# x\nserver = 10.0.0.2\nwifi_ssid=Hem:5G\n") == {"server": "10.0.0.2", "wifi_ssid": "Hem:5G"}
    caps = pi_caps(DEFAULTS)
    assert "hevc" in caps["v"] and "h264:1080" in caps["vmax"] and caps["hdr"] == "0"
    args = mpv_args({"url": "http://a/x", "start": 12, "title": "T"}, DEFAULTS, "/tmp/s", "zero-copy")
    assert args[0] == "mpv" and "--start=12.0" in args and args[-1] == "http://a/x" and "--vo=dmabuf-wayland" in args
    assert profile_order("gpu")[0] == "gpu" and len(profile_order("")) == 3
    tracks = [{"id": 1, "type": "audio", "ff-index": 1}, {"id": 2, "type": "audio", "ff-index": 2}, {"id": 1, "type": "sub", "ff-index": 3}]
    assert pick_audio(tracks, 2) == 2 and pick_sub(tracks, "e3", [{"id": "e3", "index": 3}]) == ("sid", 1)
    modes = parse_wlr_randr("HDMI-A-1 \"Samsung\"\n  Enabled: yes\n  Modes:\n    3840x2160 px, 60.000000 Hz (preferred)\n"
                            "    3840x2160 px, 23.976000 Hz\n    1920x1080 px, 60.000000 Hz (current)\n    1920x1080 px, 50.000000 Hz\n"
                            "    1920x1080 px, 23.976000 Hz\n")
    assert modes and modes[0]["name"] == "HDMI-A-1"
    m = pick_mode(modes[0]["modes"], 3840, 2160, 23.976)
    assert (m["w"], m["hz"]) == (3840, 23.976), m
    m = pick_mode(modes[0]["modes"], 1920, 1080, 25)
    assert (m["h"], m["hz"]) == (1080, 50.0), m
    assert map_cec_key(K["OK"]) == ("key", K["ENTER"]) and map_cec_key(K["BLUE"])[0] == "settings"
    assert find_cec_inputs('I: Bus=0000\nN: Name="vc4-hdmi-0"\nH: Handlers=kbd event3 \n') == ["/dev/input/event3"]
    assert [str(n) for n in local_networks("2: wlan0 inet 192.168.1.23/24 brd x")] == ["192.168.1.0/24"]
    assert parse_wifi_list("Hem\\:5G:80:WPA2:*\nGäst:40::\n")[0] == {"ssid": "Hem:5G", "signal": 80, "secure": True, "active": True}
    assert "BraXhnTV-Pi/" + AGENT_VERSION + " (8771)" in chromium_ua("140.0.0.0", 8771)
    assert is_braxhn_status({"name": "BraXhn TV", "version": "1.5.5"})
    for f in ("setup.html", "setup.js", "setup.css", "braxhn.lua", "input.conf"):
        assert os.path.exists(os.path.join(HERE, f)), f + " saknas"
    return True


def main(argv):
    if "--selftest" in argv:
        try:
            selftest()
        except Exception as e:
            print("självtestet misslyckades:", repr(e))
            return 1
        print("självtestet gick bra", AGENT_VERSION)
        return 0
    if "--version" in argv:
        print(AGENT_VERSION)
        return 0
    Agent().run()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
