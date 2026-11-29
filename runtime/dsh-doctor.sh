#!/usr/bin/env bash
# Самодиагностика переносимой сборки (Linux, macOS): общая логика в tools/doctor.sh.
exec bash "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/tools/doctor.sh" "$@"
