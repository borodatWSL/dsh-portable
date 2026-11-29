#!/bin/bash
# Самодиагностика переносимой сборки (macOS, двойной клик в Finder): логика в tools/doctor.sh.
exec bash "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/tools/doctor.sh" "$@"
