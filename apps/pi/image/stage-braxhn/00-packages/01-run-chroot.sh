#!/bin/bash -e
# Chromium heter chromium i Trixie (chromium-browser i äldre Raspberry Pi OS). rpi-chromium-mods ger Pi:ns
# inställningar för hårdvaruavkodning i Chromium när den finns.
export DEBIAN_FRONTEND=noninteractive
apt-get install -y --no-install-recommends chromium || apt-get install -y --no-install-recommends chromium-browser
apt-get install -y --no-install-recommends rpi-chromium-mods || true
apt-get clean
