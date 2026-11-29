#!/usr/bin/env bash
# Самодиагностика сборки: логика — в tools/portable-doctor.mjs, здесь только
# выбор node. Аргументы пробрасываются как есть (--json, --out, --deep, --cloud).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
case "$(uname -s)" in
  Darwin) if [ "$(uname -m)" = "x86_64" ]; then PLAT=mac-x64; else PLAT=mac-arm64; fi ;;
  *) case "$(uname -m)" in aarch64 | arm64) PLAT=linux-arm64 ;; *) PLAT=linux-x64 ;; esac ;;
esac
NODE="$HERE/$PLAT/node/bin/node"
[ -x "$NODE" ] || NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "dsh-doctor: не найден node" >&2; exit 1; }
exec "$NODE" "$HERE/tools/portable-doctor.mjs" "$@"
