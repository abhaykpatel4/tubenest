#!/usr/bin/env bash
# Builds and installs a temporary version whose web page can be inspected on port 9229.
# Usage: tools/dev/dev.sh <build-number>   (higher than the one on the stick)
# Install a normal build again afterwards.
set -e
[ -n "$1" ] || { echo "usage: dev.sh <build-number>"; exit 1; }
cd "$(dirname "$0")/../../app"
APP=com.abhay.tubenest.main
cp src/App.tsx /tmp/App.tsx.clean
cp manifest.toml /tmp/manifest.toml.clean
trap 'cp /tmp/App.tsx.clean src/App.tsx; cp /tmp/manifest.toml.clean manifest.toml; node youtube/embed.js' EXIT
sed -i "1i import DevT from '@amazon-devices/webview/dist/spec/TurboModuleInterface';\ntry { DevT.setDevToolsEnabled(true); } catch (e) {}" src/App.tsx
sed -i "s/^build-number = .*/build-number = $1/" manifest.toml
npm run build:release
vega device install-app --packagePath build/armv7-release/tubenest_armv7.vpkg
vega device terminate-app --appName $APP || true
vega device launch-app --appName $APP
sleep 8
vega exec vda forward tcp:9229 tcp:9229
