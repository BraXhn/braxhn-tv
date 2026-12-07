#!/bin/bash -e
# BraXhn TV på Raspberry Pi 4: agenten, startaren, tjänsterna och Pi:ns inställningar.
# files/agent fylls av bygget (.github/workflows/pi-image.yml kopierar apps/pi/agent hit).

# Agenten (fabriksversionen – launcher.py kopierar den till /var/lib/braxhn/agent, som uppdateras från servern)
install -d -m 755 "${ROOTFS_DIR}/opt/braxhn/agent"
for f in files/agent/*; do
	case "$(basename "$f")" in launcher.py|__pycache__) continue ;; esac
	install -m 644 "$f" "${ROOTFS_DIR}/opt/braxhn/agent/"
done
install -m 755 files/agent/launcher.py "${ROOTFS_DIR}/opt/braxhn/launcher.py"
install -m 755 files/braxhn-boot.py "${ROOTFS_DIR}/opt/braxhn/braxhn-boot.py"

# Tjänster, behörigheter och Chromiums regler
install -m 644 files/braxhn-kiosk.service "${ROOTFS_DIR}/etc/systemd/system/"
install -m 644 files/braxhn-boot.service "${ROOTFS_DIR}/etc/systemd/system/"
install -d -m 755 "${ROOTFS_DIR}/etc/polkit-1/rules.d"
install -m 644 files/50-braxhn.rules "${ROOTFS_DIR}/etc/polkit-1/rules.d/"
install -m 644 files/60-braxhn.rules "${ROOTFS_DIR}/etc/udev/rules.d/"
install -d -m 755 "${ROOTFS_DIR}/etc/chromium/policies/managed"
install -m 644 files/chromium-policy.json "${ROOTFS_DIR}/etc/chromium/policies/managed/braxhn.json"
echo uinput > "${ROOTFS_DIR}/etc/modules-load.d/braxhn.conf"

# Startpartitionen: braxhn.txt (går att fylla i från en dator), 4K60, HEVC-minne, tyst start
install -m 644 files/braxhn.txt "${ROOTFS_DIR}/boot/firmware/braxhn.txt"
CFG="${ROOTFS_DIR}/boot/firmware/config.txt"
sed -i 's/^dtoverlay=vc4-kms-v3d$/dtoverlay=vc4-kms-v3d,cma-512/' "$CFG"
grep -q '^dtoverlay=vc4-kms-v3d,cma-512' "$CFG"
grep -q 'BraXhn TV' "$CFG" || cat files/config-braxhn.txt >> "$CFG"
CMD="${ROOTFS_DIR}/boot/firmware/cmdline.txt"
if [ -f "$CMD" ] && ! grep -q 'logo.nologo' "$CMD"; then
	sed -i 's/ console=tty1//; s/$/ console=tty3 quiet loglevel=3 logo.nologo vt.global_cursor_default=0 consoleblank=0/' "$CMD"
fi

# Systemet: hårdvaruvakt (startar om en Pi som låst sig), mindre loggar på minneskortet
install -d -m 755 "${ROOTFS_DIR}/etc/systemd/system.conf.d" "${ROOTFS_DIR}/etc/systemd/journald.conf.d"
printf '[Manager]\nRuntimeWatchdogSec=15s\n' > "${ROOTFS_DIR}/etc/systemd/system.conf.d/braxhn.conf"
printf '[Journal]\nSystemMaxUse=50M\n' > "${ROOTFS_DIR}/etc/systemd/journald.conf.d/braxhn.conf"
echo "BraXhn TV – Raspberry Pi 4" > "${ROOTFS_DIR}/etc/braxhn-release"

on_chroot <<- 'CHROOT'
	set -e
	# Användaren braxhn kör skärmen. Lösenordet låses: ingen inloggning med lösenord (SSH går att slå på med
	# Raspberry Pi Imager, med egen användare).
	passwd -l braxhn
	deluser braxhn sudo || true
	for g in video render input audio netdev; do adduser braxhn "$g"; done
	install -d -o braxhn -g braxhn -m 755 /var/lib/braxhn
	# Användarens tjänster (PipeWire för ljudet) körs även utan inloggning
	install -d /var/lib/systemd/linger && touch /var/lib/systemd/linger/braxhn
	# Osynlig muspekare: cage ritar annars en pekare mitt på skärmen tills musen rör sig
	python3 - <<'PY'
import os, struct
base = "/home/braxhn/.icons/default/cursors"
os.makedirs(base, exist_ok=True)
size = 24
data = struct.pack("<4sIII", b"Xcur", 16, 0x10000, 1) + struct.pack("<III", 0xFFFD0002, size, 28) + \
    struct.pack("<IIIIIIIII", 36, 0xFFFD0002, size, 1, size, size, 0, 0, 0) + b"\0" * (size * size * 4)
for n in ["default", "left_ptr", "arrow", "top_left_arrow", "pointer", "hand1", "hand2", "text", "xterm", "wait",
          "watch", "progress", "left_ptr_watch", "crosshair", "grab", "grabbing", "not-allowed", "move"]:
    open(os.path.join(base, n), "wb").write(data)
open("/home/braxhn/.icons/default/index.theme", "w").write("[Icon Theme]\nName=BraXhn osynlig pekare\n")
PY
	chown -R braxhn:braxhn /home/braxhn/.icons
	systemctl enable braxhn-boot.service braxhn-kiosk.service
	systemctl set-default graphical.target
	systemctl disable getty@tty1.service || true
	systemctl enable unattended-upgrades.service || true
	python3 /opt/braxhn/agent/braxhn_pi.py --selftest
CHROOT
