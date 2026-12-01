#!/bin/zsh
# Builds the AirPods bridge app with the Command Line Tools (no Xcode project needed).
set -e
cd "$(dirname "$0")"
APP="build/HeadLightBridge.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
cp Info.plist "$APP/Contents/Info.plist"
swiftc -O -swift-version 5 \
  -framework AppKit -framework CoreMotion -framework Network \
  Sources/main.swift -o "$APP/Contents/MacOS/HeadLightBridge"
codesign --force --sign - "$APP" >/dev/null 2>&1 || true
echo "Built $(pwd)/$APP"
