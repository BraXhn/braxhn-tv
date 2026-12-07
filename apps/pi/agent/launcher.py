#!/usr/bin/env python3
"""Startaren på Raspberry Pi-skärmen (apps/pi): körs av cage (braxhn-kiosk.service) och håller agenten igång.

Agenten uppdaterar sig själv från servern (braxhn_pi.py apply_update) och skriver då update-pending. Startaren
lägger tillbaka förra versionen (agent.prev) om den nya
  - inte har bekräftat (tagit bort update-pending) inom tre minuter, eller
  - kraschar tre gånger innan den bekräftat.
Går agenten inte att starta alls (fem krascher i rad inom en halv minut) läggs fabriksversionen från avbilden
(/opt/braxhn/agent) tillbaka.

Den här filen följer bara med avbilden och uppdateras aldrig från servern (server/routes/pi.js lämnar inte ut den):
en trasig startare har inget skydd. Ändra den mycket försiktigt. Bara standardbiblioteket.
"""
import os
import shutil
import subprocess
import sys
import time

FACTORY = os.environ.get("BRAXHN_FACTORY", "/opt/braxhn/agent")
STATE = os.environ.get("BRAXHN_STATE", "/var/lib/braxhn")
LIVE = os.path.join(STATE, "agent")
PREV = os.path.join(STATE, "agent.prev")
PENDING = os.path.join(STATE, "update-pending")
CONFIRM_S = 180
LOG = os.path.join(STATE, "launcher.log")


def log(*parts):
    line = time.strftime("%Y-%m-%d %H:%M:%S ") + " ".join(str(p) for p in parts)
    print(line, flush=True)
    try:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except OSError:
        pass


def copy_factory():
    tmp = LIVE + ".fabrik"
    shutil.rmtree(tmp, ignore_errors=True)
    shutil.copytree(FACTORY, tmp, ignore=shutil.ignore_patterns("__pycache__", "launcher.py"))
    shutil.rmtree(LIVE, ignore_errors=True)
    os.rename(tmp, LIVE)


def rollback(why):
    try:
        if os.path.isdir(PREV):
            shutil.rmtree(LIVE, ignore_errors=True)
            os.rename(PREV, LIVE)
            log("förra versionen tillbaka:", why)
        else:
            copy_factory()
            log("fabriksversionen tillbaka:", why)
    finally:
        try:
            os.remove(PENDING)
        except FileNotFoundError:
            pass


def main():
    os.makedirs(STATE, exist_ok=True)
    if not os.path.exists(os.path.join(LIVE, "braxhn_pi.py")):
        copy_factory()
        log("agenten kopierad från avbilden")
    pending_crashes = 0
    quick_fails = 0
    while True:
        started = time.time()
        pending = os.path.exists(PENDING)
        p = subprocess.Popen([sys.executable, os.path.join(LIVE, "braxhn_pi.py")])
        rolled = False
        while p.poll() is None:
            time.sleep(2)
            if pending and os.path.exists(PENDING) and time.time() - started > CONFIRM_S:
                p.terminate()
                try:
                    p.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    p.kill()
                rollback("den nya versionen bekräftade inte inom tre minuter")
                rolled = True
        rc = p.returncode
        ran = time.time() - started
        if rolled:
            pending_crashes = 0
            continue
        if os.path.exists(PENDING) and rc != 0:
            pending_crashes += 1
            log("den nya versionen avslutades (%s), försök %d" % (rc, pending_crashes))
            if pending_crashes >= 3:
                rollback("den nya versionen kraschade tre gånger")
                pending_crashes = 0
            time.sleep(2)
            continue
        pending_crashes = 0
        quick_fails = quick_fails + 1 if (rc != 0 and ran < 30) else 0
        if quick_fails >= 5:
            log("agenten startar inte – lägger tillbaka fabriksversionen")
            try:
                copy_factory()
            except OSError as e:
                log("kunde inte kopiera fabriksversionen:", e)
            quick_fails = 0
        time.sleep(1 if rc == 0 else min(30, 2 * max(1, quick_fails)))


if __name__ == "__main__":
    main()
