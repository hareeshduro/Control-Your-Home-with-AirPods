#!/bin/zsh
# One command: build the bridge if needed, start it, serve the UI, open the browser.
set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"
APP="$ROOT/bridge/build/HeadLightBridge.app"

[ -d "$APP" ] || "$ROOT/bridge/build.sh"

pgrep -x HeadLightBridge >/dev/null || open "$APP"
echo "AirPods bridge running (look for 🎧 in the menu bar)"

URL="http://127.0.0.1:8080"
# Already running from an earlier start? Just open it.
if curl -s --max-time 2 "$URL/" | grep -q "Control Your Home"; then
  echo "UI already running → $URL"
  open "$URL"
  exit 0
fi
if lsof -nP -iTCP:8080 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port 8080 is used by another app. Close it, or run: python3 \"$ROOT/serve.py\" 8081"
  exit 1
fi

echo "UI → $URL"
( sleep 1 && open "$URL" ) &
exec python3 "$ROOT/serve.py" 8080
