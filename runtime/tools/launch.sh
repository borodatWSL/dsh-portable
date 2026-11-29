#!/usr/bin/env bash
# Общая часть лаунчеров DSH для Linux и macOS: dsh.sh и dsh.command выбирают
# каталог платформы (DSH_PLATFORM_DIR) и передают управление сюда.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
H="$HERE/${DSH_PLATFORM_DIR:?DSH_PLATFORM_DIR не задан}"

if [ ! -d "$H" ]; then
  echo "dsh: нет каталога под эту платформу: $H" >&2
  echo "dsh: в сборке есть: $(cd "$HERE" && ls -d linux-* mac-* win-* 2>/dev/null | tr '\n' ' ')" >&2
  exit 1
fi
if [ ! -x "$H/node/bin/node" ]; then
  echo "dsh: $H/node/bin/node не исполняется." >&2
  echo "dsh: на exFAT права не хранятся — проверьте, что носитель смонтирован без noexec: mount | grep -F '$HERE'" >&2
  exit 1
fi

# Поддерживаются обе раскладки: общий корень app/ (по умолчанию) и изолированный <plat>/app/.
if [ -f "$H/app/node_modules/@deepseek-ai/dsh/lib/bin.js" ]; then
  BIN="$H/app/node_modules/@deepseek-ai/dsh/lib/bin.js"
elif [ -f "$HERE/app/node_modules/@deepseek-ai/dsh/lib/bin.js" ]; then
  BIN="$HERE/app/node_modules/@deepseek-ai/dsh/lib/bin.js"
else
  echo "dsh: не найден @deepseek-ai/dsh/lib/bin.js ни в $H/app, ни в $HERE/app" >&2
  exit 1
fi

# DSH_SHARED_DATA=1 — одно хранилище на все платформы (<carrier>/data).
# По умолчанию у каждой ОС свой каталог (<platform>/data).
if [ "${DSH_SHARED_DATA:-}" = "1" ]; then
  export DSH_HOME="$HERE/data"
else
  export DSH_HOME="$H/data"
fi
export DSH_AGENTS_HOME="$H/agents"
export PATH="$H/node/bin:$PATH"

: "${DSH_CACHE_HOME:=${XDG_CACHE_HOME:-$HOME/.cache}/dsh-portable}"
export DSH_CACHE_HOME
LOG_HOME="${DSH_LOG_HOME:-$DSH_HOME/logs}"
if ! mkdir -p "$LOG_HOME" 2>/dev/null || [ ! -w "$LOG_HOME" ]; then
  LOG_HOME="$DSH_CACHE_HOME/logs"
  mkdir -p "$LOG_HOME"
  echo "dsh: на носителе нет записи в $DSH_HOME/logs — журналы уйдут в $LOG_HOME" >&2
fi
export DSH_LOG_HOME="$LOG_HOME"
RUN_LOG="$LOG_HOME/run-$(date -u +%Y%m%dT%H%M%SZ)-$$.log"
{
  echo "=== dsh portable $(date -u '+%Y-%m-%d %H:%M:%S UTC') ==="
  echo "args: $*"
  echo "carrier=$HERE home=$DSH_HOME logs=$LOG_HOME cache=$DSH_CACHE_HOME tmp=${TMPDIR:-/tmp}"
  echo "node=$("$H/node/bin/node" -v 2>/dev/null || echo недоступен) uname=$(uname -srm)"
  mount | grep -F " $(dirname "$HERE")" || true
} > "$RUN_LOG" 2>&1 || true

# Хранится 20 последних запусков; имена — UTC-метки, порядок имён = порядок времени.
shopt -s nullglob
logs=("$LOG_HOME"/run-*.log)
shopt -u nullglob
count=${#logs[@]}
if [ "$count" -gt 20 ]; then
  for ((index = 0; index < count - 20; index++)); do rm -f "${logs[$index]}"; done
fi
echo "dsh: журнал запуска: $RUN_LOG" >&2

# Для интерактивного TUI сохраняем настоящий TTY без оборачивания в tee.
if [ "${1:-}" != "tui" ] || [ ! -t 1 ]; then
  exec > >(tee -a "$RUN_LOG") 2>&1
fi

PATCHES=()
if [ "${DSH_NO_CARRIER_PATCH:-}" != "1" ]; then
  mkdir -p "$DSH_CACHE_HOME"
  CARRIER="$DSH_CACHE_HOME/carrier.patch.yml"
  yaml_sq() { printf "'%s'" "${1//\'/\'\'}"; }
  printf '%s\n' \
    "- id: session-persistence-jsonl" \
    "  config:" \
    "    root: $(yaml_sq "$DSH_HOME/sessions")" \
    "    carrierRoot: $(yaml_sq "$HERE")" > "$CARRIER"
  PATCHES=(--patch "$CARRIER")
fi

if [ "${DSH_NO_RELINK:-}" != "1" ] && [ -d "$DSH_HOME/sessions" ]; then
  "$H/node/bin/node" "$HERE/tools/relink.mjs" \
    --sessions "$DSH_HOME/sessions" --cwd "$(pwd -P)" --carrier "$HERE" >> "$RUN_LOG" 2>&1 || true
fi

NODE="$H/node/bin/node"

# `--patch` должен идти сразу после имени профиля/подкоманды, до аргументов приложения.
if [ "$#" -eq 0 ]; then
  echo "dsh: аргументы не указаны — запускаю web (справка: dsh --help)" >&2
  exec "$NODE" "$BIN" web "${PATCHES[@]}"
fi

case "$1" in
  --profile)
    if [ "$#" -lt 2 ] || [ -z "$2" ]; then
      echo "dsh: после --profile нужно имя профиля" >&2
      exit 2
    fi
    PROFILE="$2"
    shift 2
    exec "$NODE" "$BIN" --profile "$PROFILE" "${PATCHES[@]}" "$@"
    ;;
  -* | plugin)
    exec "$NODE" "$BIN" "$@"
    ;;
  *)
    PROFILE="$1"
    shift
    exec "$NODE" "$BIN" "$PROFILE" "${PATCHES[@]}" "$@"
    ;;
esac
