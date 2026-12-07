#!/bin/sh
# uso: ./render.sh v1  -> v1-app.png e v1-web.png
CH="/c/Program Files/Google/Chrome/Application/chrome.exe"
D="$(cd "$(dirname "$0")" && pwd -W)"
for v in "$@"; do
  "$CH" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --window-size=1500,1040 --virtual-time-budget=2000 --screenshot="$D/$v-app.png" "file:///$D/$v.html#app" 2>/dev/null
  "$CH" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --window-size=1440,900 --virtual-time-budget=2000 --screenshot="$D/$v-web.png" "file:///$D/$v.html#web" 2>/dev/null
done
