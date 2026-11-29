#!/bin/bash
# DeepSeek Harness, портативный лаунчер (macOS, подходит для двойного клика в Finder).
# Логика запуска — в tools/launch.sh, здесь только выбор платформы.
if [ "$(uname -m)" = "x86_64" ]; then
  export DSH_PLATFORM_DIR=mac-x64
else
  export DSH_PLATFORM_DIR=mac-arm64
fi
exec bash "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/tools/launch.sh" "$@"
