#!/usr/bin/env bash
# DeepSeek Harness, портативный лаунчер (Linux).
# Логика запуска — в tools/launch.sh, здесь только выбор платформы.
case "$(uname -m)" in
  x86_64 | amd64) ARCH=x64 ;;
  aarch64 | arm64) ARCH=arm64 ;;
  *) ARCH="$(uname -m)" ;;
esac
export DSH_PLATFORM_DIR="linux-$ARCH"
exec bash "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/tools/launch.sh" "$@"
