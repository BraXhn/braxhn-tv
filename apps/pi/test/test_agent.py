"""Tester för Raspberry Pi-skärmens agent (apps/pi/agent/braxhn_pi.py). Bara standardbiblioteket.

    python3 -m unittest discover -s apps/pi/test -p 'test_*.py'

De rena funktionerna testas alltid. Spelaren testas med riktig mpv utan bild och ljud (--vo=null) när mpv och ffmpeg
finns: en film med två ljudspråk och en undertext spelas, rätt spår väljs, framsteg, slut och stängning via
fjärrkontrollens tangenter (braxhn.lua) kommer fram som native-*-meddelanden. Den lokala adressen (127.0.0.1)
testas med en riktig HTTP-server: CORS bara för serverns ursprung, händelser via EventSource, inställningssidan."""
import http.client
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
AGENT = os.path.join(HERE, "..", "agent")
STATE = tempfile.mkdtemp(prefix="braxhn-pi-test-")
os.environ["BRAXHN_STATE"] = STATE
os.environ["XDG_RUNTIME_DIR"] = STATE
sys.path.insert(0, AGENT)
import braxhn_pi as pi  # noqa: E402

HAS_MPV = bool(shutil.which("mpv")) and bool(shutil.which("ffmpeg"))


class Ren(unittest.TestCase):
    def test_selftest(self):
        self.assertTrue(pi.selftest())

    def test_adresser(self):
        n = pi.normalize_server
        self.assertEqual(n("192.168.1.10"), "http://192.168.1.10:8420")
        self.assertEqual(n("192.168.1.10:9000"), "http://192.168.1.10:9000")
        self.assertEqual(n("unraid.local"), "http://unraid.local:8420")
        self.assertEqual(n("tv.exempel.se"), "https://tv.exempel.se")
        self.assertEqual(n("tv.exempel.se/bas/"), "https://tv.exempel.se/bas")
        self.assertEqual(n("HTTPS://TV.Exempel.se:443"), "https://tv.exempel.se")
        self.assertEqual(n("http://[fd00::5]:8420"), "http://[fd00::5]:8420")
        for bad in ("", "  ", "ftp://x", "a b", "http://"):
            self.assertEqual(n(bad), "", bad)
        self.assertEqual(pi.origin_of("http://192.168.1.10:8420/x"), "http://192.168.1.10:8420")

    def test_caps_och_fyrak(self):
        c = pi.pi_caps(pi.DEFAULTS)
        self.assertIn("hevc", c["v"].split(","))
        for cont in ("mkv", "avi", "mpegts", "mpeg", "asf", "flv"):
            self.assertIn(cont, c["c"].split(","))
        self.assertNotIn("h10", c)  # H.264 i 10 bitar klarar Pi:n inte i processorn
        vmax = dict(x.split(":") for x in c["vmax"].split(","))
        self.assertEqual(vmax["h264"], "1080")
        self.assertNotIn("hevc", vmax)  # HEVC i hårdvara till 4K
        self.assertEqual(c["hdr"], "0")

    def test_mpv_args(self):
        cfg = dict(pi.DEFAULTS, passthrough=True, matchMode=False)
        a = pi.mpv_args({"url": "http://s/x", "start": 0, "title": "Film"}, cfg, "/run/s", "gpu")
        self.assertIn("--audio-spdif=ac3,eac3,dts,dts-hd,truehd", a)
        self.assertIn("--pause", a)  # öppnas alltid pausad: agenten startar uppspelningen själv
        self.assertFalse(any(x.startswith("--start=") for x in a))
        self.assertIn("--force-media-title=Film", a)
        a = pi.mpv_args({"url": "http://s/x", "start": 61.5}, pi.DEFAULTS, "/run/s", "zero-copy")
        self.assertIn("--vo=dmabuf-wayland", a)
        self.assertIn("--start=61.5", a)

    def test_profiler(self):
        self.assertEqual(pi.profile_order(""), ["zero-copy", "gpu", "software"])
        self.assertEqual(pi.profile_order("software"), ["software", "zero-copy", "gpu"])
        self.assertEqual(pi.profile_order("okänd"), ["zero-copy", "gpu", "software"])

    def test_spar(self):
        tracks = [{"id": 1, "type": "video", "ff-index": 0}, {"id": 1, "type": "audio", "ff-index": 1},
                  {"id": 2, "type": "audio", "ff-index": 2}, {"id": 1, "type": "sub", "ff-index": 3},
                  {"id": 2, "type": "sub", "external": True, "title": "Svenska"}]
        self.assertEqual(pi.pick_audio(tracks, 2), 2)
        self.assertIsNone(pi.pick_audio(tracks, 9))
        self.assertIsNone(pi.pick_audio(tracks, None))
        self.assertEqual(pi.pick_sub(tracks, "e3", [{"id": "e3", "index": 3}]), ("sid", 1))
        s = {"id": "x1", "url": "http://s/sub.vtt", "label": "Svenska"}
        self.assertEqual(pi.pick_sub(tracks, "x1", [s]), ("url", s))
        self.assertIsNone(pi.pick_sub(tracks, "", [s]))
        self.assertIsNone(pi.pick_sub(tracks, "zz", [s]))

    WLR = ("HDMI-A-1 \"Samsung Electric Company QE55 (HDMI-A-1)\"\n  Make: Samsung\n  Enabled: yes\n  Modes:\n"
           "    3840x2160 px, 60.000000 Hz (preferred)\n    3840x2160 px, 59.940000 Hz\n    3840x2160 px, 50.000000 Hz\n"
           "    3840x2160 px, 24.000000 Hz\n    3840x2160 px, 23.976000 Hz\n    1920x1080 px, 60.000000 Hz (current)\n"
           "    1920x1080 px, 59.940000 Hz\n    1920x1080 px, 50.000000 Hz\n    1920x1080 px, 24.000000 Hz\n"
           "    1920x1080 px, 23.976000 Hz\n    1280x720 px, 60.000000 Hz\n  Position: 0,0\n")

    def test_skarmlage(self):
        outs = pi.parse_wlr_randr(self.WLR)
        self.assertEqual(len(outs), 1)
        modes = outs[0]["modes"]
        cur = [m for m in modes if m["current"]]
        self.assertEqual((cur[0]["w"], cur[0]["hz"]), (1920, 60.0))
        pick = lambda w, h, fps, k=True: (lambda m: (m["w"], m["h"], m["hz"]))(pi.pick_mode(modes, w, h, fps, k))
        self.assertEqual(pick(3840, 2160, 23.976), (3840, 2160, 23.976))   # 4K-film: 4K och exakt frekvens
        self.assertEqual(pick(3840, 1608, 24.0), (3840, 2160, 24.0))       # 2,39:1 i 4K räknas som 4K
        self.assertEqual(pick(1920, 1080, 25.0), (1920, 1080, 50.0))       # svensk tv
        self.assertEqual(pick(1920, 1080, 29.97), (1920, 1080, 59.94))
        self.assertEqual(pick(1280, 720, 0), (1920, 1080, 60.0))           # okänd frekvens: 60 Hz
        self.assertEqual(pick(3840, 2160, 23.976, False), (1920, 1080, 23.976))
        self.assertEqual(pi.mode_arg({"w": 3840, "h": 2160, "hz": 23.976}), "3840x2160@23.976Hz")
        self.assertIsNone(pi.pick_mode([], 1920, 1080, 25))

    def test_fjarrkontroll(self):
        self.assertEqual(pi.map_cec_key(pi.K["OK"]), ("key", pi.K["ENTER"]))
        self.assertEqual(pi.map_cec_key(pi.K["EXIT"]), ("key", pi.K["BACK"]))
        self.assertEqual(pi.map_cec_key(pi.K["NUMERIC_0"] + 5), ("key", pi.K["1"] + 4))
        self.assertEqual(pi.map_cec_key(pi.K["NUMERIC_0"]), ("key", pi.K["0"]))
        self.assertEqual(pi.map_cec_key(pi.K["BLUE"]), ("settings", None))
        self.assertIsNone(pi.map_cec_key(9999))
        devices = ('I: Bus=0019 Vendor=0000\nN: Name="gpio_ir_recv"\nH: Handlers=kbd event0\n\n'
                   'I: Bus=0000\nN: Name="vc4-hdmi-0"\nP: Phys=vc4-hdmi-0/input0\nH: Handlers=kbd event4 \n\n'
                   'I: Bus=0000\nN: Name="vc4-hdmi-1"\nH: Handlers=kbd event5\n')
        self.assertEqual(pi.find_cec_inputs(devices), ["/dev/input/event4", "/dev/input/event5"])

    def test_hemnatet(self):
        nets = pi.local_networks("2: eth0    inet 192.168.1.23/24 brd 192.168.1.255 scope global eth0\n"
                                 "3: wlan0   inet 10.1.2.3/16 brd 10.1.255.255 scope global wlan0\n"
                                 "4: x inet 81.2.3.4/24 scope global\n")
        self.assertEqual([str(n) for n in nets], ["192.168.1.0/24", "10.1.2.0/24"])  # publika nät letas inte i
        self.assertTrue(pi.is_braxhn_status({"name": "BraXhn TV", "version": "1.5.5"}))
        self.assertFalse(pi.is_braxhn_status({"name": "Jellyfin"}))

    def test_wifi(self):
        nets = pi.parse_wifi_list("Hemma:72:WPA2:\nHemma:88:WPA2:*\nGäst\\:5G:40::\n:30:WPA2:\n")
        self.assertEqual([n["ssid"] for n in nets], ["Hemma", "Gäst:5G"])
        self.assertEqual(nets[0], {"ssid": "Hemma", "signal": 88, "secure": True, "active": True})
        self.assertFalse(nets[1]["secure"])

    def test_braxhn_txt(self):
        d = pi.parse_boot_txt("# BraXhn TV\nserver=192.168.1.10\nwifi_password = har=likhetstecken \nfel rad\n")
        self.assertEqual(d, {"server": "192.168.1.10", "wifi_password": "har=likhetstecken"})

    def test_installningar(self):
        p = os.path.join(STATE, "cfg-test.json")
        cfg = pi.load_config(p)
        self.assertEqual(cfg, pi.DEFAULTS)
        cfg["server"] = "http://x:8420"
        cfg["matchMode"] = False
        pi.save_config(cfg, p)
        with open(p, "w") as f:  # fel typ och okända nycklar ignoreras
            json.dump({"server": "http://x:8420", "matchMode": "nej", "okänd": 1}, f)
        cfg = pi.load_config(p)
        self.assertEqual(cfg["server"], "http://x:8420")
        self.assertIs(cfg["matchMode"], True)
        self.assertNotIn("okänd", cfg)

    def test_uppdateringsplan(self):
        d = tempfile.mkdtemp(dir=STATE)
        with open(os.path.join(d, "a.py"), "w") as f:
            f.write("x")
        same = pi.sha256_file(os.path.join(d, "a.py"))
        plan = pi.update_plan([{"name": "a.py", "sha256": same}, {"name": "b.lua", "sha256": "0"},
                               {"name": "launcher.py", "sha256": "0"}, {"name": "../ond.py", "sha256": "0"}], d)
        self.assertEqual([f["name"] for f in plan], ["b.lua"])

    def test_chromium(self):
        ua = pi.chromium_ua("141.0.7390.54", 8771)
        self.assertRegex(ua, r"Chrome/141\.0\.7390\.54 .*BraXhnTV-Pi/[\d.]+ \(8771\)$")
        a = pi.chromium_args("/usr/bin/chromium", "http://127.0.0.1:8771/start", ua, "/p")
        self.assertEqual(a[-1], "http://127.0.0.1:8771/start")
        self.assertIn("--kiosk", a)
        self.assertTrue(any("LocalNetworkAccessChecks" in x for x in a))


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


class Bro(unittest.TestCase):
    """Den lokala adressen: webbsidan från servern får prata med agenten, andra webbplatser får det inte"""

    @classmethod
    def setUpClass(cls):
        pi.PORT = free_port()
        cls.agent = pi.Agent()
        cls.agent.cfg["server"] = "http://192.168.1.10:8420"
        cls.got = []
        cls.agent.on_web = lambda m: cls.got.append(m) if m.get("t") != "native-check" else pi.Agent.on_web(cls.agent, m)
        cls.httpd = pi.Bridge(("127.0.0.1", pi.PORT), pi.make_handler(cls.agent))
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()

    def req(self, method, path, body=None, origin=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", pi.PORT, timeout=10)
        h = dict(headers or {})
        if origin:
            h["Origin"] = origin
        if body is not None:
            h["Content-Type"] = "application/json"
        c.request(method, path, body=json.dumps(body) if body is not None else None, headers=h)
        r = c.getresponse()
        data = r.read()
        c.close()
        return r, data

    def test_forhandsfraga(self):
        r, _ = self.req("OPTIONS", "/msg", origin="http://192.168.1.10:8420",
                        headers={"Access-Control-Request-Method": "POST", "Access-Control-Request-Private-Network": "true"})
        self.assertEqual(r.status, 204)
        self.assertEqual(r.getheader("Access-Control-Allow-Origin"), "http://192.168.1.10:8420")
        self.assertEqual(r.getheader("Access-Control-Allow-Private-Network"), "true")
        r, _ = self.req("OPTIONS", "/msg", origin="https://ond.example")
        self.assertEqual(r.status, 403)

    def test_meddelanden(self):
        r, _ = self.req("POST", "/msg", {"t": "native-stop", "id": 7}, origin="http://192.168.1.10:8420")
        self.assertEqual(r.status, 200)
        self.assertIn({"t": "native-stop", "id": 7}, self.got)
        r, _ = self.req("POST", "/msg", {"t": "native-stop", "id": 8}, origin="https://ond.example")
        self.assertEqual(r.status, 403)
        self.assertNotIn({"t": "native-stop", "id": 8}, self.got)

    def test_installningssidan_bara_lokalt(self):
        r, data = self.req("GET", "/setup")
        self.assertEqual(r.status, 200)
        self.assertIn(b"BraXhn TV", data)
        r, _ = self.req("POST", "/api/settings", {"matchMode": False}, origin="http://192.168.1.10:8420")
        self.assertEqual(r.status, 403)  # servern (eller någon annan sida) ändrar inte skärmens inställningar
        r, _ = self.req("GET", "/api/state", origin="https://ond.example")
        self.assertEqual(r.status, 403)
        r, data = self.req("POST", "/api/server", {"server": "inte en adress"}, origin="http://127.0.0.1:%d" % pi.PORT)
        self.assertEqual(r.status, 400)
        self.assertIn("Adressen ser inte rätt ut", json.loads(data)["error"])

    def test_dns_rebinding_nekas(self):
        # En sida på ond.example som pekar sitt namn mot 127.0.0.1 skickar Host: ond.example:<port> och ingen Origin
        for path in ("/api/state", "/api/wifi", "/setup"):
            r, _ = self.req("GET", path, headers={"Host": "ond.example:%d" % pi.PORT})
            self.assertEqual(r.status, 403, path)
        r, _ = self.req("POST", "/msg", {"t": "native-stop", "id": 9}, headers={"Host": "ond.example:%d" % pi.PORT})
        self.assertEqual(r.status, 403)
        r, _ = self.req("GET", "/api/state", headers={"Host": "localhost:%d" % pi.PORT})
        self.assertEqual(r.status, 200)

    def test_handelser(self):
        c = http.client.HTTPConnection("127.0.0.1", pi.PORT, timeout=10)
        c.request("GET", "/events", headers={"Origin": "http://192.168.1.10:8420"})
        r = c.getresponse()
        self.assertEqual(r.getheader("Content-Type"), "text/event-stream")
        self.assertEqual(r.getheader("Access-Control-Allow-Origin"), "http://192.168.1.10:8420")
        self.assertEqual(r.fp.readline(), b"retry: 2000\n")
        r.fp.readline()
        time.sleep(0.2)
        self.req("POST", "/msg", {"t": "native-check"}, origin="http://192.168.1.10:8420")
        line = r.fp.readline()
        m = json.loads(line[len(b"data: "):])
        self.assertEqual(m["t"], "native-ready")
        self.assertEqual(m["host"], "pi")
        self.assertIn("h264:1080", m["caps"]["vmax"])
        c.close()


class Startskriptet(unittest.TestCase):
    """braxhn-boot.py körs som root, men mappen STATE ägs av skärmens användare"""
    BOOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "image", "stage-braxhn", "01-braxhn", "files", "braxhn-boot.py")

    def test_root_foljer_aldrig_lankar_i_skarmens_mapp(self):
        d = tempfile.mkdtemp(dir=STATE)
        state, root = os.path.join(d, "state"), os.path.join(d, "root")
        os.makedirs(state)
        system, txt = os.path.join(d, "systemfil"), os.path.join(d, "braxhn.txt")
        for p, s in ((system, "orörd"), (txt, "server=192.168.1.10\n")):
            with open(p, "w") as f:
                f.write(s)
        for n in ("pi.json", "braxhn-txt.sha256"):
            os.symlink(system, os.path.join(state, n))
        owner = os.stat(system).st_uid
        env = dict(os.environ, BRAXHN_BOOT_TXT=txt, BRAXHN_STATE=state, BRAXHN_ROOT_STATE=root, BRAXHN_FACTORY=AGENT)
        r = subprocess.run([sys.executable, self.BOOT], env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        with open(system) as f:
            self.assertEqual(f.read(), "orörd")
        self.assertEqual(os.stat(system).st_uid, owner)
        self.assertTrue(os.path.exists(os.path.join(root, "braxhn-txt.sha256")))
        if os.geteuid() != 0:  # som vanlig användare sparas adressen direkt
            self.assertEqual(pi.load_config(os.path.join(state, "pi.json"))["server"], "http://192.168.1.10:8420")


class Uppdatering(unittest.TestCase):
    """Självuppdateringen mot en riktig HTTP-server, och startaren som backar en trasig version"""

    def setUp(self):
        self.addCleanup(setattr, pi, "RELEASE_FILES", pi.RELEASE_FILES)

    def serve(self, files, release="9.9.9", official=None):
        """official = filerna i utgåvan på GitHub när de inte är desamma som serverns"""
        import hashlib
        import http.server

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                name = self.path.rsplit("/", 1)[-1]
                if self.path == "/api/pi/agent":
                    body = json.dumps({"agent": "9.9.9", "server": release, "files": [{"name": n, "sha256": hashlib.sha256(b).hexdigest(), "size": len(b)} for n, b in files.items()]}).encode()
                elif self.path.startswith("/utgava/") and name in (official or files):
                    body = (official or files)[name]
                elif name in files:
                    body = files[name]
                else:
                    self.send_response(404)
                    self.end_headers()
                    return
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
        srv = http.server.HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.shutdown)
        base = "http://127.0.0.1:%d" % srv.server_address[1]
        pi.RELEASE_FILES = base + "/utgava/%s/%s"
        return base

    def live_copy(self):
        d = tempfile.mkdtemp(dir=STATE)
        live = os.path.join(d, "agent")
        shutil.copytree(AGENT, live, ignore=shutil.ignore_patterns("__pycache__", "launcher.py"))
        return live

    def originals(self):
        out = {}
        for n in os.listdir(AGENT):
            if n != "launcher.py" and os.path.isfile(os.path.join(AGENT, n)):
                with open(os.path.join(AGENT, n), "rb") as f:
                    out[n] = f.read()
        return out

    def test_ny_version_tas_i_bruk(self):
        files = self.originals()
        files["braxhn_pi.py"] = files["braxhn_pi.py"].replace(b'AGENT_VERSION = "', b'AGENT_VERSION = "9.9.9-', 1)
        files["extra.css"] = b"/* ny fil */"
        server = self.serve(files)
        live = self.live_copy()
        info = pi.fetch_json(server + "/api/pi/agent")
        self.assertTrue(pi.apply_update(server, info, live))
        with open(os.path.join(live, "braxhn_pi.py"), "rb") as f:
            self.assertIn(b"9.9.9-", f.read())
        self.assertTrue(os.path.exists(os.path.join(live, "extra.css")))
        self.assertTrue(os.path.exists(live + ".prev"))
        self.assertTrue(os.path.exists(pi.PENDING))
        pi.confirm_update()
        self.assertFalse(os.path.exists(pi.PENDING))
        self.assertFalse(pi.apply_update(server, info, live))  # inget nytt

    def test_trasig_version_tas_inte_i_bruk(self):
        files = self.originals()
        files["braxhn_pi.py"] = files["braxhn_pi.py"].replace(b"def selftest():", b"def selftest():\n    raise SystemExit(3)", 1)
        server = self.serve(files)
        live = self.live_copy()
        with self.assertRaises(RuntimeError):
            pi.apply_update(server, pi.fetch_json(server + "/api/pi/agent"), live)
        with open(os.path.join(live, "braxhn_pi.py"), "rb") as f:
            self.assertNotIn(b"SystemExit(3)", f.read())  # den gamla versionen är kvar
        self.assertFalse(os.path.exists(live + ".new"))

    def nekas(self, server, live):
        with self.assertRaises(ValueError):
            pi.apply_update(server, pi.fetch_json(server + "/api/pi/agent"), live)
        with open(os.path.join(live, "braxhn_pi.py"), "rb") as f:
            self.assertEqual(f.read(), self.originals()["braxhn_pi.py"])

    def test_utan_https_bara_utgavans_filer(self):
        """Någon på hemnätet svarar i serverns ställe med egen kod: den körs aldrig, inte ens i självtestet"""
        mark = os.path.join(tempfile.mkdtemp(dir=STATE), "kord")
        files = self.originals()
        files["braxhn_pi.py"] = ("open(%r, 'w').write('x')\n" % mark).encode() + files["braxhn_pi.py"]
        self.nekas(self.serve(files, official=self.originals()), self.live_copy())
        self.assertFalse(os.path.exists(mark))
        self.nekas(self.serve(files, release="main"), self.live_copy())      # bara en utgåvas tagg
        self.nekas(self.serve(files, release="1.0.0/../x"), self.live_copy())

    def test_utan_https_aldrig_en_aldre_version(self):
        files = self.originals()
        files["braxhn_pi.py"] = files["braxhn_pi.py"].replace(b'AGENT_VERSION = "' + pi.AGENT_VERSION.encode(), b'AGENT_VERSION = "1.0.0', 1)
        self.nekas(self.serve(files), self.live_copy())

    def test_startaren_backar_en_version_som_kraschar(self):
        state = tempfile.mkdtemp(dir=STATE)
        factory = os.path.join(state, "fabrik")
        os.makedirs(factory)
        for d, code in (("agent", "import sys; sys.exit(2)"),
                        ("agent.prev", "open(%r, 'w').write('ok'); import time; time.sleep(60)" % os.path.join(state, "prev-kör"))):
            os.makedirs(os.path.join(state, d))
            with open(os.path.join(state, d, "braxhn_pi.py"), "w") as f:
                f.write(code)
        with open(os.path.join(factory, "braxhn_pi.py"), "w") as f:
            f.write("import time; time.sleep(60)")
        with open(os.path.join(state, "update-pending"), "w") as f:
            f.write("2.0")
        env = dict(os.environ, BRAXHN_STATE=state, BRAXHN_FACTORY=factory)
        p = subprocess.Popen([sys.executable, os.path.join(AGENT, "launcher.py")], env=env, stdout=subprocess.DEVNULL)
        self.addCleanup(lambda: (p.kill(), p.wait()))
        end = time.time() + 30
        while time.time() < end and not os.path.exists(os.path.join(state, "prev-kör")):
            time.sleep(0.3)
        self.assertTrue(os.path.exists(os.path.join(state, "prev-kör")), "förra versionen startades inte")
        self.assertFalse(os.path.exists(os.path.join(state, "update-pending")))
        with open(os.path.join(state, "launcher.log"), encoding="utf-8") as f:
            self.assertIn("kraschade tre gånger", f.read())


@unittest.skipUnless(HAS_MPV, "mpv eller ffmpeg saknas")
class Spelare(unittest.TestCase):
    """Riktig mpv utan bild: spår, framsteg, slut och fjärrkontrollens tangenter genom braxhn.lua"""

    @classmethod
    def setUpClass(cls):
        cls.film = os.path.join(STATE, "film.mkv")
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25",
                        "-f", "lavfi", "-i", "sine=frequency=300", "-f", "lavfi", "-i", "sine=frequency=500",
                        "-i", cls._srt(), "-t", "4", "-map", "0:v", "-map", "1:a", "-map", "2:a", "-map", "3:s",
                        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-c:s", "srt",
                        "-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=swe", "-metadata:s:s:0", "language=swe",
                        cls.film], check=True)
        pi.PROFILES["test"] = ["--vo=null", "--ao=null"]

    @classmethod
    def _srt(cls):
        p = os.path.join(STATE, "s.srt")
        with open(p, "w") as f:
            f.write("1\n00:00:00,500 --> 00:00:03,000\nHej\n")
        return p

    def setUp(self):
        self.msgs = []
        self.cv = threading.Condition()
        agent = self

        class A:
            cfg = dict(pi.DEFAULTS, matchMode=False, profile="test")

            def broadcast(self, m):
                with agent.cv:
                    agent.msgs.append(m)
                    agent.cv.notify_all()

            def cfg_set(self, k, v):
                self.cfg[k] = v

            def display(self):
                return []

        self.player = pi.Player(A())

    def tearDown(self):
        self.player.stop()

    def wait(self, t, timeout=20):
        end = time.time() + timeout
        with self.cv:
            while time.time() < end:
                for m in self.msgs:
                    if m["t"] == t:
                        return m
                self.cv.wait(0.2)
        self.fail("%s kom inte (fick %s)" % (t, [m["t"] for m in self.msgs]))

    def test_spelar_till_slutet(self):
        self.player.play({"t": "native-play", "id": 5, "url": self.film, "title": "Testfilm", "start": 0, "audio": 2,
                          "sub": "e3", "subs": [{"id": "e3", "index": 3, "lang": "sv"}], "nextId": None})
        self.wait("native-started")
        time.sleep(1.3)  # framsteg skickas först efter en sekund
        self.assertEqual(self.player.get("current-tracks/audio/lang"), "swe")  # ffmpeg-index 2 = svenska
        self.assertEqual(self.player.get("current-tracks/sub/lang"), "swe")
        self.player._send(["keypress", "SPACE"])                               # paus via braxhn.lua
        time.sleep(0.5)
        self.assertTrue(self.player.get("pause"))
        self.player._send(["keypress", "ENTER"])
        m = self.wait("native-ended")
        self.assertEqual(m["id"], 5)
        self.assertGreater(m["pos"], 3)
        self.assertTrue(any(x["t"] == "native-progress" for x in self.msgs))   # framsteg vid paus

    def test_tillbaka_stanger(self):
        self.player.play({"t": "native-play", "id": 6, "url": self.film, "title": "Testfilm", "start": 0})
        self.wait("native-started")
        time.sleep(1.2)  # braxhn.lua läser in tangenterna strax efter starten (långsamma maskiner i CI)
        keys = subprocess.run(["mpv", "--input-keylist"], capture_output=True, text=True).stdout.split()
        self.player._send(["keypress", "GO_BACK" if "GO_BACK" in keys else "BACK"])  # namnet bytt i nyare mpv
        m = self.wait("native-closed")
        self.assertEqual(m["id"], 6)
        self.assertGreaterEqual(m["pos"], 1)
        time.sleep(0.5)
        self.assertFalse(self.player.playing())

    def test_menyn_byter_ljud_och_webbspelaren(self):
        self.player.play({"t": "native-play", "id": 8, "url": self.film, "title": "Testfilm", "start": 0, "audio": 2})
        self.wait("native-started")
        key = lambda k: (self.player._send(["keypress", k]), time.sleep(0.25))
        self.player._send(["set_property", "pause", True])
        key("DOWN")    # menyn öppnas på ljudspåret som spelas (svenska)
        key("UP")      # engelska
        key("ENTER")
        self.assertEqual(self.player.get("current-tracks/audio/lang"), "eng")
        key("DOWN")
        for _ in range(6):
            key("DOWN")  # sist i menyn: Spela i webbläsarens spelare
        key("ENTER")
        m = self.wait("native-failed")
        self.assertEqual((m["id"], m["user"]), (8, True))

    def test_fil_som_saknas(self):
        self.player.profiles = []
        self.player.agent.cfg["profile"] = "test"
        pi.PROFILE_ORDER_BAK = pi.PROFILE_ORDER
        self.player.play({"t": "native-play", "id": 7, "url": os.path.join(STATE, "finns-inte.mkv"), "start": 0})
        m = self.wait("native-failed", timeout=40)
        self.assertEqual(m["id"], 7)


if __name__ == "__main__":
    unittest.main()
