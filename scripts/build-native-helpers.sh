#!/bin/bash
set -euo pipefail

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Native helpers are macOS-only; skipping native build."
  exit 0
fi

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ELECTRON_VERSION="$(node -p "require('$REPO_ROOT/node_modules/electron/package.json').version")"
USER_HOME="$(node -p "require('os').homedir()")"
HEADER_ROOT="$USER_HOME/.electron-gyp/$ELECTRON_VERSION/include/node"
OUTPUT_DIR="$REPO_ROOT/resources/native"

if [[ ! -f "$HEADER_ROOT/node_api.h" ]]; then
  echo "Missing Electron $ELECTRON_VERSION headers at $HEADER_ROOT" >&2
  echo "Run electron-rebuild or install app dependencies before building." >&2
  exit 1
fi

mkdir -p "$OUTPUT_DIR"

build_module() {
  local source="$1"
  local output="$2"
  shift 2
  xcrun clang++ \
    -std=c++17 \
    -fobjc-arc \
    -arch arm64 \
    -arch x86_64 \
    -I"$HEADER_ROOT" \
    "$@" \
    -bundle \
    -undefined dynamic_lookup \
    "$source" \
    -o "$output"
  echo "Built $output"
  lipo -info "$output"
}

build_module "$REPO_ROOT/native/macos/OverlayNativeHelpers.mm" \
  "$OUTPUT_DIR/overlay-native-helpers.node" \
  -framework AppKit -framework Foundation

build_module "$REPO_ROOT/native/macos/InsertTargetHelpers.mm" \
  "$OUTPUT_DIR/insert-target-helpers.node" \
  -framework AppKit -framework ApplicationServices -framework Foundation

build_module "$REPO_ROOT/native/macos/MicrophoneCapture.mm" \
  "$OUTPUT_DIR/microphone-capture.node" \
  -framework AudioToolbox -framework CoreAudio -framework Foundation
