#!/bin/zsh
# One command: build the bridge if needed, start it, serve the UI, open the browser.
set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"
APP="$ROOT/bridge/build/HeadLightBridge.app"

[ -d "$APP" ] || "$ROOT/bridge/build.sh"

pgrep -x HeadLightBridge >/dev/null || open "$APP"
echo "AirPods bridge running (look for 🎧 in the menu bar)"

echo "UI → http://127.0.0.1:8080"
( sleep 1 && open "http://127.0.0.1:8080" ) &
exec python3 "$ROOT/serve.py" 8080
