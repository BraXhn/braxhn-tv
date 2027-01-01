#!/usr/bin/env python3
"""Läser braxhn.txt på startpartitionen vid varje start (braxhn-boot.service, som root, före skärmen).

Filen går att skriva från en vanlig dator innan minneskortet sätts i: serverns adress, wifi och skärmens namn i
nätverket. Den används bara när den har ändrats sedan förra gången – annars gäller det som valts på skärmen.
Wifi-lösenordet tas bort ur filen när nätverket sparats (NetworkManager håller det sedan).
Bara standardbiblioteket. Följer med avbilden och uppdateras aldrig från servern.
"""
import hashlib
import json
import os
import re
import subprocess
import sys

BOOT_TXT = os.environ.get("BRAXHN_BOOT_TXT", "/boot/firmware/braxhn.txt")
STATE = os.environ.get("BRAXHN_STATE", "/var/lib/braxhn")
# Märket ligger i en mapp som bara root kan skriva i. STATE ägs av skärmens användare: root får aldrig skriva eller byta
# ägare där, en symbolisk länk skulle annars ge den användaren vilken systemfil som helst.
ROOT_STATE = os.environ.get("BRAXHN_ROOT_STATE", "/var/lib/braxhn-boot")
APPLIED = os.path.join(ROOT_STATE, "braxhn-txt.sha256")
USER = "braxhn"
sys.path.insert(0, os.environ.get("BRAXHN_FACTORY", "/opt/braxhn/agent"))
from braxhn_pi import load_config, normalize_server, parse_boot_txt, save_config  # noqa: E402


def plan(text):
    """Vad filen säger åt skärmen att göra: [(åtgärd, värde)]"""
    d = parse_boot_txt(text)
    out = []
    if d.get("wifi_country") and re.match(r"^[A-Za-z]{2}$", d["wifi_country"]):
        out.append(("country", d["wifi_country"].upper()))
    if d.get("wifi_ssid"):
        out.append(("wifi", (d["wifi_ssid"], d.get("wifi_password", ""))))
    if d.get("server"):
        url = normalize_server(d["server"])
        if url:
            out.append(("server", url))
    if d.get("hostname") and re.match(r"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$", d["hostname"].lower()):
        out.append(("hostname", d["hostname"].lower()))
    return out


def scrub_password(text):
    """Lösenordet bort ur filen (raden blir kvar, tom)"""
    return re.sub(r"(?m)^(\s*wifi_password\s*=).*$", r"\1", text)


def run(cmd):
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
        if r.returncode != 0:
            print("misslyckades:", cmd[0], (r.stderr or r.stdout).strip()[-200:])
        return r.returncode == 0
    except (OSError, subprocess.SubprocessError) as e:
        print("misslyckades:", cmd[0], e)
        return False


def set_server(url):
    """Sparar adressen i pi.json. Körs som skärmens användare, aldrig som root."""
    path = os.path.join(STATE, "pi.json")
    cfg = load_config(path)
    cfg["server"] = url
    save_config(cfg, path)


def save_server(url):
    """Som root: byt till skärmens användare i en egen process innan något skrivs i STATE"""
    if os.geteuid() != 0:
        set_server(url)
        return True
    try:
        r = subprocess.run([sys.executable, os.path.abspath(__file__), "--set-server", url], user=USER, group=USER,
                           extra_groups=[], capture_output=True, text=True, timeout=60)
    except (OSError, ValueError, LookupError, subprocess.SubprocessError) as e:
        print("misslyckades: server", e)
        return False
    if r.returncode != 0:
        print("misslyckades: server", r.stderr.strip()[-200:])
    return r.returncode == 0


def main():
    try:
        with open(BOOT_TXT, encoding="utf-8", errors="replace") as f:
            text = f.read()
    except OSError:
        return 0
    digest = hashlib.sha256(text.encode()).hexdigest()
    try:
        with open(APPLIED) as f:
            if f.read().strip() == digest:
                return 0
    except OSError:
        pass
    os.makedirs(ROOT_STATE, mode=0o755, exist_ok=True)
    saved_wifi = False
    for what, value in plan(text):
        if what == "country":
            run(["raspi-config", "nonint", "do_wifi_country", value])
        elif what == "wifi":
            ssid, pw = value
            run(["nmcli", "connection", "delete", "id", ssid])
            cmd = ["nmcli", "connection", "add", "type", "wifi", "con-name", ssid, "ifname", "*", "ssid", ssid,
                   "connection.autoconnect", "yes"]
            if pw:
                cmd += ["wifi-sec.key-mgmt", "wpa-psk", "wifi-sec.psk", pw]
            saved_wifi = run(cmd) and bool(pw)
            print("wifi sparat:", ssid)
        elif what == "server":
            if save_server(value):
                print("server:", value)
        elif what == "hostname":
            run(["hostnamectl", "set-hostname", value])
            run(["sed", "-i", r"s/^127\.0\.1\.1.*/127.0.1.1\t" + value + "/", "/etc/hosts"])
    if saved_wifi:
        text = scrub_password(text)
        try:
            with open(BOOT_TXT, "w", encoding="utf-8") as f:
                f.write(text)
                f.flush()
                os.fsync(f.fileno())
        except OSError as e:
            print("kunde inte ta bort lösenordet ur braxhn.txt:", e)
        digest = hashlib.sha256(text.encode()).hexdigest()
    with open(APPLIED, "w") as f:
        f.write(digest)
    return 0


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--set-server":
        set_server(sys.argv[2])
        sys.exit(0)
    sys.exit(main())
