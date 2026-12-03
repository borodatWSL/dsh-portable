[Русский](README.md) · [English](README.en.md) · [简体中文](README.zh-CN.md)

[![YouTube](https://img.shields.io/badge/YouTube-Смотреть_разбор-FF0000?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/uDomX-6ELwA)
[![Telegram](https://img.shields.io/badge/Telegram-@wslprod-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/wslprod)
[![Site](https://img.shields.io/badge/Site-neyroutine.ru-111111?style=for-the-badge&logo=google-chrome&logoColor=white)](https://neyroutine.ru)

# dsh-portable

**Неофициальный сборщик портативной версии DeepSeek Harness** (`@deepseek-ai/dsh`) под лицензией **MIT**.

Собирает готовый переносной комплект для запуска с USB-флешки или локального диска сразу на **Windows (`win-x64`)**, **Linux (`linux-x64`)** и **macOS (`mac-arm64`)** без установки системного Node.js и зависимостей на целевую машину.

> **Важно:** это неофициальный инструмент сборки. Он не связан с официальными релизами команды DeepSeek; сборщик скачивает официальный пакет `@deepseek-ai/dsh` из npm и официальные архивы Node.js с проверкой контрольных сумм SHA-256 и SRI SHA-512.

---

## Содержание

1. [Требования для сборки](#требования-для-сборки)
2. [Установка и сборка](#установка-и-сборка)
3. [Установка готового архива на флешку или диск](#установка-готового-архива-на-флешку-или-диск)
4. [Запуск и режимы работы](#запуск-и-режимы-работы)
5. [Передача API-ключа через консоль (без сохранения на флешке)](#передача-api-ключа-через-консоль-без-сохранения-на-флешке)
6. [Хранение данных, кэш и переносимость сессий](#хранение-данных-кэш-и-переносимость-сессий)
7. [Возможные баги, ограничения и их решения](#возможные-баги-ограничения-и-их-решения)
8. [Параметры CLI сборщика и тестирование](#параметры-cli-сборщика-и-тестирование)
9. [Лицензия](#лицензия)

---

## Требования для сборки

- **Node.js `>= 22`** и **`npm`** в `PATH`
- **`tar`** (встроен в Windows 10/11, Linux и macOS)
- **`unzip`** (требуется на хостах Linux/macOS для распаковки архива Node.js под `win-x64`)
- **Доступ в интернет** к `registry.npmjs.org` и `nodejs.org` во время сборки

---

## Установка и сборка

### 1. Сборка из исходников

```sh
git clone https://github.com/borodatWSL/dsh-portable.git
cd dsh-portable

# Собрать универсальную сборку (win-x64 + linux-x64 + mac-arm64) с общим app/ и упаковать в .tar.gz
node src/cli.mjs --dest ./dist/dsh-portable --smoke
```

В результате появятся:
- `./dist/dsh-portable/` — готовое дерево файлов для копирования на носитель;
- `./dist/dsh-portable-<версия>.tar.gz` — архив с нормализованными POSIX-правами (`0755` на скрипты и бинарники даже при сборке на Windows);
- `./dist/dsh-portable-<версия>.tar.gz.sha256` — контрольная сумма архива.

### 2. Частые сценарии сборки

```sh
# Собрать дерево напрямую без создания архива
node src/cli.mjs --dest ./dist/dsh-portable --no-pack --smoke

# Зафиксировать конкретную версию @deepseek-ai/dsh и убрать npm/npx из node/ (~36 MiB экономии)
node src/cli.mjs --dest ./dist/dsh-portable --dsh-version 0.2.2-rc.5 --no-npm

# Собрать только под Windows с изолированным app/ в ZIP
node src/cli.mjs --dest ./dist/win --targets win-x64 --layout isolated --out ./dist/dsh-portable-win-x64.zip
```

### 3. Сборка через GitHub Actions

В репозитории настроены workflow:
- `.github/workflows/ci.yml` — запускает `node --test tests/*.test.mjs` на `ubuntu-latest`, `macos-latest` и `windows-latest`.
- `.github/workflows/release.yml` — собирает архив для `win-x64`, `linux-x64`, `mac-arm64` по тегу `v*` или вручную (`workflow_dispatch`), проверяет запуск лаунчеров на всех трёх ОС и публикует релиз.

---

## Установка готового архива на флешку или диск

### Требования к флешке (объём и скорость)

Универсальная сборка (`win-x64` + `linux-x64` + `mac-arm64` + `app/`) в распакованном виде занимает **~1,2 ГБ** (`1214 MiB`, `19 754` мелких файлов), архив — **~423 МБ**. Дополнительно `dsh-doctor` проверяет наличие минимум `512 MiB` свободного места и замеряет скорость устойчивой записи (`fsync`).

- **Объём флешки:** минимум **4 ГБ**, комфортно **8–32 ГБ и выше** (чтобы хватало под сжатые сессии `sessions/`, кэш `storages/` и запас по ресурсу ячеек).
- **Файловая система:** **exFAT** (читается и пишется на Windows, Linux и macOS без ограничений по размеру файла).
- **Скорость носителя:**
  - **Обязательно USB 3.0 / 3.1 / 3.2** (или внешний USB SSD). Старые/дешёвые USB 2.0 флешки со скоростью `0.4–2 МБ/с` на ~20 тыс. мелких файлов копируются часами и нередко отваливаются с ошибкой файловой системы.
  - **Порог записи:** встроенный `dsh-doctor` предупреждает, если устойчивая запись `fsync` медленнее **~4 МБ/с** (`> 250 мс` на 1 МБ). Для комфортной работы берите флешку с реальной последовательной записью **от 15–20 МБ/с** (оптимально **40–50+ МБ/с** на запись и **100+ МБ/с** на чтение или компактный внешний SSD).

### Проверка контрольной суммы

```sh
# Linux / macOS (shasum -a 256 -c на macOS)
sha256sum -c dsh-portable-<версия>.tar.gz.sha256
```
```powershell
# Windows PowerShell
(Get-FileHash .\dsh-portable-<версия>.tar.gz -Algorithm SHA256).Hash.ToLower()
```

### Распаковка и перенос

**Linux / macOS:**
```sh
mkdir -p /путь/к/носителю/dsh-portable
tar -xzf dsh-portable-<версия>.tar.gz -C /путь/к/носителю/dsh-portable
```

**Windows 10/11:**
Распаковывайте архив строго на быстрый локальный SSD (`C:\`), сначала проверяйте `dsh-doctor.cmd`, а затем переносите на USB-флешку через `robocopy` **в один поток (без `/MT:8`)** с записью полного лога в файл:
```bat
mkdir C:\Temp\dsh-portable
tar -xzf dsh-portable-<версия>.tar.gz -C C:\Temp\dsh-portable
robocopy C:\Temp\dsh-portable E:\dsh-portable /E /R:2 /W:2 /NP /LOG:C:\Temp\dsh-copy.log
```
*(Замените `E:` на букву вашей флешки; коды завершения `0–7` у `robocopy` означают успешное копирование. Не используйте `/MT:8` на обычных USB-флешках — 8 параллельных потоков записи перегружают бюджетный контроллер на `exFAT` и вызывают `ERROR 1392`; многопоточность безопасна только для внешних USB SSD.)*

### Проверка перед первым запуском

```bat
:: Windows
E:\dsh-portable\dsh-doctor.cmd --deep --cloud
```
```sh
# Linux / macOS
./dsh-doctor.sh --deep --cloud      # macOS также: ./dsh-doctor.command --deep --cloud
```

---

## Запуск и режимы работы

Системный Node.js не требуется — лаунчеры используют встроенный рантайм из `<plat>/node`.

| Система | Запуск Web UI (по умолчанию) | Разовая задача (`headless`) | Диагностика |
|---|---|---|---|
| **Windows (x64)** | Двойной клик по `dsh.cmd` или `dsh.cmd web` | `dsh.cmd headless "задача"` | `dsh-doctor.cmd --deep --cloud` |
| **macOS (arm64)** | Двойной клик по `dsh.command` или `./dsh.command web` | `./dsh.command headless "задача"` | `./dsh-doctor.command --deep --cloud` |
| **Linux (x64)** | `./dsh.sh web` | `./dsh.sh headless "задача"` | `./dsh-doctor.sh --deep --cloud` |

Примеры полезных флагов:
```sh
./dsh.sh web --no-open                    # запустить только локальный HTTP-сервер без автооткрытия браузера
./dsh.sh headless "проверь логи в папке"  # выполнить задачу в терминале и выйти
./dsh.sh --version                        # вывести установленную версию @deepseek-ai/dsh
```

> В браузере рекомендуется открывать выданный URL (`http://127.0.0.1:<port>/?token=...`) в окне **Инкогнито**, чтобы не оставлять адрес в локальной истории браузера.

---

## Передача API-ключа через консоль (без сохранения на флешке)

По умолчанию интерфейс `Settings → Models` сохраняет API-ключ DeepSeek **в открытом виде** на носитель в файл `$DSH_HOME/.credentials.yaml`. Если вы носите флешку с собой, даёте её коллегам или работаете на чужом компьютере, безопаснее **вообще не записывать ключ на флешку**, а передавать его в памяти на один запуск или одну консольную сессию через переменную окружения `DEEPSEEK_API_KEY`.

### Критически важное правило приоритета

`@deepseek-ai/dsh-credentials-local` проверяет источники в следующем порядке:
1. **`$DSH_HOME/.credentials.yaml`** *(высший приоритет)*
2. Переменная окружения процесса (`DEEPSEEK_API_KEY`)
3. Файл `.env` в рабочем каталоге / `$DSH_HOME/.env`

**Если файл `.credentials.yaml` уже содержит ключ (например, вы вводили его в Web UI раньше), переменная `DEEPSEEK_API_KEY` из консоли будет проигнорирована.** Перед работой «без следов» убедитесь, что файл `.credentials.yaml` отсутствует или пуст в папках `win-x64/data/`, `linux-x64/data/`, `mac-arm64/data/` и `data/`.

Дополнительный плюс консольной передачи: на Linux и macOS при работе с `exFAT` хранение `.credentials.yaml` на флешке вообще приводит к отказу чтения ключа из-за проверки прав доступа `0600` (подробнее в разделе багов ниже), а передача через `DEEPSEEK_API_KEY` обходит эту проблему полностью.

### Команды по системам

#### Linux / macOS (`bash` / `zsh`) — на один запуск (предпочтительно)
Переменная передаётся только запускаемому процессу `dsh` и не остаётся в текущей оболочке:
```sh
# Подсказка: пробел в начале строки при настроенном HISTCONTROL=ignorespace / HIST_IGNORE_SPACE не пишет ключ в ~/.bash_history или ~/.zsh_history
 DEEPSEEK_API_KEY="sk-ваш-ключ" ./dsh.sh web
```
Или для разовой консольной задачи:
```sh
 DEEPSEEK_API_KEY="sk-ваш-ключ" ./dsh.sh headless "разбери error.log и исправь скрипт"
```
На сессию терминала (после работы обязательно очистите):
```sh
export DEEPSEEK_API_KEY="sk-ваш-ключ"
./dsh.sh web
unset DEEPSEEK_API_KEY
```

#### Windows PowerShell — на один сеанс или изолированный вызов
На одну команду без сохранения в текущем окне PowerShell:
```powershell
powershell -NoProfile -Command '$env:DEEPSEEK_API_KEY="sk-ваш-ключ"; & "E:\dsh-portable\dsh.cmd" web'
```
Либо в текущей сессии с явной очисткой:
```powershell
$env:DEEPSEEK_API_KEY = "sk-ваш-ключ"
E:\dsh-portable\dsh.cmd web
Remove-Item Env:DEEPSEEK_API_KEY
```

#### Windows CMD
Через изолированный `cmd /c` (переменная исчезнет сразу после завершения процесса):
```bat
cmd /c "set DEEPSEEK_API_KEY=sk-ваш-ключ&& E:\dsh-portable\dsh.cmd web"
```
Либо в открытом окне CMD с последующим сбросом:
```bat
set "DEEPSEEK_API_KEY=sk-ваш-ключ"
E:\dsh-portable\dsh.cmd headless "проверь конфигурацию"
set "DEEPSEEK_API_KEY="
```

---

## Хранение данных, кэш и переносимость сессий

- **Раздельные или общие данные:** по умолчанию у каждой ОС свой каталог данных на носителе (`win-x64/data`, `linux-x64/data`, `mac-arm64/data`). Чтобы использовать единую историю и настройки между всеми ОС, задайте перед запуском:
  - Windows: `set DSH_SHARED_DATA=1`
  - Linux / macOS: `DSH_SHARED_DATA=1 ./dsh.sh`
- **Что именно куда пишется:**
  - На носитель (`$DSH_HOME`): сессии чатов в сжатом виде (`sessions/.../session.v4.jsonl.zstd`, батч-запись каждые ~200 мс), JSON-кэш проекций (`storages/`, сброс раз в 5 с или 200 событий), журналы `logs/`, а при сохранении через UI — `.credentials.yaml`.
  - В `DSH_CACHE_HOME` на локальном диске (`~/.cache/dsh-portable` или `%LOCALAPPDATA%\dsh-portable\cache`): временный патч `carrier.patch.yml` (и резервные логи, если носитель открыт только для чтения).
  - В системный `TMPDIR` / `%TEMP%`: сброс слишком крупных выводов инструментов (`dsh-spill-*`, свыше 12 500 токенов) и временные директории песочницы Windows.
- **Смена буквы диска / точки монтирования (`E:` → `F:`):** при запуске лаунчеры вызывают `tools/relink.mjs`, который автоматически переносит каталоги сессий для проектов на самой флешке под новый путь (отключить: `DSH_NO_RELINK=1`).

---

## Возможные баги, ограничения и их решения

### 1. На Linux флешка не запускает `node` (`Permission denied` / `noexec`)
**Причина:** дистрибутивы часто монтируют `exFAT`-накопители с флагом `noexec`.

**Исправление:** посмотрите точку монтирования и перемонтируйте с правом исполнения:
```sh
mount | grep -F "$(pwd)"
sudo mount -o remount,exec /точка/монтирования
```

### 2. Ошибка `.credentials.yaml is readable beyond its owner` на Linux / macOS
**Причина:** `@deepseek-ai/dsh-credentials-local` требует права `0600` только для владельца. `exFAT` не хранит POSIX-права, поэтому файл получает права `0755`/`0777` и отклоняется.

**Исправление:** удалите `.credentials.yaml` из каталога `data` на флешке и передавайте ключ через `DEEPSEEK_API_KEY` в консоли (либо на Linux монтируйте exFAT с `fmask=0077,dmask=0077`).

### 3. `DEEPSEEK_API_KEY` в консоли не подхватывается
**Причина:** на носителе уже сохранён файл `.credentials.yaml`, который имеет приоритет выше переменной окружения.

**Исправление:** удалите `.credentials.yaml` из активного каталога данных (`<plat>/data/.credentials.yaml` или `data/.credentials.yaml`).

### 4. macOS блокирует запуск `node` (`unverified developer` / карантин Gatekeeper)
**Причина:** после скачивания архива браузер выставляет атрибут `com.apple.quarantine`.

**Исправление:** снимите карантин с папки сборки:
```sh
xattr -dr com.apple.quarantine /путь/к/dsh-portable
```

### 5. Ошибка песочницы на Linux: `SANDBOX_UNAVAILABLE`
**Причина:** агент не запускает shell-команды без изоляции. Для Linux в сборку вшит `landlock-run` (требуется ядро Linux `>= 5.13`), а в качестве альтернативы поддерживается `bubblewrap` (`bwrap`). На ядрах `< 5.13` или в контейнерах без Landlock и `bwrap` терминал блокируется.

**Исправление:** установите `bubblewrap` (`sudo apt install bubblewrap` / аналог в вашем дистрибутиве) либо запускайте на ядре `>= 5.13` с включённым Landlock.

### 6. Ошибка песочницы на Windows: `SANDBOX_PREPARATION_FAILED` при работе с папкой на exFAT
**Причина:** песочница `windows-acl` выдаёт права ограниченному токену через NTFS ACL. Файловая система `exFAT` списки контроля доступа NTFS не поддерживает.

**Исправление:** держите флешку с агентом на `exFAT`, а рабочие проекты и код открывайте на системном **NTFS**-диске компьютера (`C:\...`, `D:\...`).

### 7. Сессия не переехала после смены буквы диска (`E:` → `F:`) в Web UI
**Причина:** `tools/relink.mjs` при старте сопоставляет переносимые сессии по текущему `cwd` процесса запуска. Если вы запускали `dsh.cmd` двойным кликом (тогда `cwd` равен корню флешки), а рабочая папка внутри Web UI указывала на подкаталог `E:\projects\demo`, автоматический запуск по корню её не тронет.

**Исправление:** либо открывайте терминал в нужной подпапке флешки и запускайте `E:\dsh-portable\dsh.cmd` оттуда, либо перепривяжите подпапку вручную:
```sh
node tools/relink.mjs --sessions win-x64/data/sessions --cwd "F:\projects\demo" --carrier "F:"
```
*(Сессии проектов с локального диска другого компьютера не переносятся — они привязаны к файлам той машины.)*

### 8. Ошибка `profile "tui" does not exist`
**Причина:** встроенного профиля `tui` нет в составе сборки (доступны `web`, `headless`, `acp`, `sdk`, `sdk-minimal`).

**Исправление:** используйте `web` или `headless "задача"`.

### 9. Повреждение сессий, `ERROR 1392` при `robocopy` или `node.exe is not compatible` (код 216)
**Причина:**
- `robocopy` выдаёт `ERROR 1392 (0x00000570) — The file or directory is corrupted and unreadable`, когда во время долгой записи на медленную/битую флешку (особенно с `/MT:8` на USB 2.0 или поддельном носителе) падает контроллер и разваливается `exFAT`, либо сбой уже на диске-источнике. Повреждённый `win-x64\node\node.exe` затем даёт ошибку `This version of ...\node.exe is not compatible with the version of Windows you're running`.
- Также ошибка совместимости (`ERROR_EXE_MACHINE_TYPE_MISMATCH`) возникает при запуске 64-битного `win-x64\node\node.exe` на **32-разрядной (`x86`) Windows 10** или **Windows 10 ARM64** (эмуляция x64 есть только в Windows 11).
- Наконец, `exFAT` не имеет журналирования, поэтому при резком выдёргивании флешки теряются записываемые сессии `sessions/`.

**Исправление:**
1. Проверьте распакованный оригинал прямо на локальном SSD (`C:\Temp\dsh-portable\win-x64\node\node.exe -v` и `dsh-doctor.cmd --deep`).
2. Проверьте ОС на 64-битность (`[Environment]::Is64BitOperatingSystem` в PowerShell — должна быть `True` / `X64`).
3. Проверьте/восстановите флешку (`chkdsk E: /f`) или замените её на качественную USB 3.0+ со скоростью записи от 15–20 МБ/с, подключайте напрямую в порт материнской платы/ноутбука и копируйте **без `/MT:8`** (`/E /R:2 /W:2 /NP /LOG:C:\Temp\dsh-copy.log`).
4. Перед отключением носителя **всегда** используйте «Безопасное извлечение» (Eject). Оценить реальную скорость записи можно командой `dsh-doctor --deep`.

### 10. Ошибка сборки на хосте с путём пользователя с пробелами / не-ASCII (Windows)
**Примечание:** для корректной работы на Windows с пробелами или кириллицей в `%USERPROFILE%` сборщик передаёт кэш npm через переменную среды `npm_config_cache`, а POSIX-архивы Node.js распаковывает с заменой `bin/npm` и `bin/npx` на shell-обёртки (без симлинков). Если указываете свой `--cache`, избегайте проблемных спецсимволов в пути.

---

## Параметры CLI сборщика и тестирование

| Флаг | По умолчанию | Описание |
|---|---|---|
| `--dest <dir>` | — | Выходной каталог сборки *(обязательный)* |
| `--out <path>` | `<dest>/../dsh-portable-<ver>.tar.gz` | Путь к итоговому `.tar.gz` или `.zip` |
| `--dsh-version <ver>` | `latest` | Версия или npm-тег `@deepseek-ai/dsh` |
| `--node-version <ver>` | по `engines.node` | Конкретная версия Node.js (например, `26.13.1`) |
| `--targets <list>` | `all` (`win-x64,linux-x64,mac-arm64`) | Целевые ОС через запятую; также доступны `mac-x64`, `linux-arm64`, `win-arm64` |
| `--layout <mode>` | `shared` | `shared` (единый `app/` для всех ОС) или `isolated` (`<plat>/app/`) |
| `--no-npm` | `false` | Удалить `npm`/`npx` из `<plat>/node` (экономит `~36 MiB`; по умолчанию включены) |
| `--no-pack` | `false` | Не упаковывать архив |
| `--smoke` | `false` | Прогнать `dsh --version`, `dsh web --dump-config` и `portable-doctor --deep` |
| `--cache <dir>` | `~/.cache/dsh-portable-builder` | Кэш архивов Node.js и npm-тарболов |

Проверка кода сборщика:
```sh
npm test
```

---

## Лицензия

Распространяется по лицензии [MIT](LICENSE).

Данный проект является **неофициальным** сборщиком портативной среды для DeepSeek Harness.
