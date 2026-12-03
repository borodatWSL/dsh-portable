# DeepSeek Harness — портативная сборка (неофициальная)

Портативный комплект **DeepSeek Harness** (`win-x64 · mac-arm64 · linux-x64`) для запуска с USB-флешки (`exFAT`) или локального диска. Системный Node.js и зависимости не требуются.

---

## Быстрый старт

| ОС | Web UI (по умолчанию) | Консольная задача (`headless`) | Диагностика |
|---|---|---|---|
| **Windows (x64)** | Двойной клик по `dsh.cmd` или `dsh.cmd web` | `dsh.cmd headless "задача"` | `dsh-doctor.cmd --deep --cloud` |
| **macOS (arm64)** | Двойной клик по `dsh.command` или `./dsh.command web` | `./dsh.command headless "задача"` | `./dsh-doctor.command --deep --cloud` |
| **Linux (x64)** | `./dsh.sh web` | `./dsh.sh headless "задача"` | `./dsh-doctor.sh --deep --cloud` |

Другие полезные команды:
```sh
./dsh.sh web --no-open                    # запустить только сервер, URL с токеном в stdout
./dsh.sh --version                        # версия @deepseek-ai/dsh
```

> В браузере рекомендуется открывать выданный адрес (`http://127.0.0.1:<port>/?token=...`) в окне **Инкогнито**.

---

## Передача API-ключа через консоль (без сохранения на флешке)

Если ввести ключ в веб-интерфейсе (`Settings → Models`), он сохранится **в открытом виде** на носителе в `$DSH_HOME/.credentials.yaml`. Чтобы ключ не оставался на флешке (и не вызывал ошибку прав на `exFAT` под Linux/macOS), передавайте его через переменную окружения `DEEPSEEK_API_KEY`:

> **Важно:** файл `.credentials.yaml` имеет **высший приоритет** и перекрывает переменную окружения. Если раньше ключ сохранялся через UI, удалите `.credentials.yaml` из папок `win-x64/data/`, `linux-x64/data/`, `mac-arm64/data/` и `data/`.

**Linux / macOS (`bash` / `zsh`, на один запуск):**
```sh
 DEEPSEEK_API_KEY="sk-ваш-ключ" ./dsh.sh web
```
*(Либо `DEEPSEEK_API_KEY="sk-ваш-ключ" ./dsh.sh headless "задача"` или `export` с последующим `unset DEEPSEEK_API_KEY`.)*

**Windows PowerShell:**
```powershell
$env:DEEPSEEK_API_KEY = "sk-ваш-ключ"
.\dsh.cmd web
Remove-Item Env:DEEPSEEK_API_KEY
```

**Windows CMD:**
```bat
cmd /c "set DEEPSEEK_API_KEY=sk-ваш-ключ&& dsh.cmd web"
```

---

## Структура каталогов

```text
dsh.sh / dsh.command / dsh.cmd             лаунчеры запуска DSH
dsh-doctor.sh / .command / .cmd            самодиагностика носителя и среды
app/                                       общее дерево @deepseek-ai/dsh + нативные пакеты (в shared-раскладке)
win-x64/   { node/, data/ }                Node.js и данные Windows
mac-arm64/ { node/, data/ }                Node.js и данные macOS
linux-x64/ { node/, data/ }                Node.js и данные Linux
tools/                                     launch.sh, doctor.sh, portable-doctor.mjs, relink.mjs, tee.mjs
MANIFEST.txt                               версии, размеры и SHA-256 контрольные суммы
```

*(В изолированной раскладке каталог `app/` лежит внутри каждой папки платформы `<plat>/app/`.)*

---

## Данные и переносимость сессий

- **По умолчанию** у каждой ОС свой каталог данных (`<plat>/data`).
- **Общие чаты между Windows, macOS и Linux:** задайте `DSH_SHARED_DATA=1` перед запуском — данные будут храниться в `<носитель>/data`.
- **Что куда пишется:** сессии (`sessions/*.jsonl.zstd`), кэш проекций (`storages/`) и логи идут на носитель (`$DSH_HOME`); временный патч запуска (`carrier.patch.yml`) и резервные логи — в `DSH_CACHE_HOME` на локальном диске; крупные выводы инструментов (`> 12 500` токенов, `dsh-spill-*`) и временные каталоги Windows ACL — в системный `TEMP`/`TMPDIR`.
- **Смена буквы диска / точки монтирования:** при старте `tools/relink.mjs` переносит сессии проектов на флешке под новый путь (`DSH_NO_RELINK=1` отключает). Если сессия создавалась в подкаталоге флешки, запускайте лаунчер из него же или выполните `relink.mjs --cwd <путь>` вручную.

---

## Частые проблемы и исправления

- **Linux `noexec` (`node` не запускается):** перемонтируйте носитель с правом исполнения:
  ```sh
  mount | grep -F "$(pwd)"
  sudo mount -o remount,exec /точка/монтирования
  ```
- **Linux / macOS `.credentials.yaml is readable beyond its owner`:** `exFAT` не хранит права `0600`. Удалите `.credentials.yaml` с флешки и передавайте ключ через `DEEPSEEK_API_KEY`.
- **macOS Gatekeeper блокирует `node`:** снимите атрибут карантина с папки:
  ```sh
  xattr -dr com.apple.quarantine /путь/к/dsh-portable
  ```
- **Linux `SANDBOX_UNAVAILABLE`:** в сборку вшит `landlock-run` (требуется ядро Linux `>= 5.13`); на старых ядрах установите `bubblewrap` (`bwrap`).
- **Windows `SANDBOX_PREPARATION_FAILED` на папке на exFAT:** песочница использует NTFS ACL — открывайте рабочие проекты на системном NTFS-диске (`C:\...`), а не внутри `exFAT`-флешки.
- **Профиль `tui` не найден:** используйте `web` или `headless "задача"`.
- **Требования к флешке:** объём **от 4 ГБ** (рекомендуется **8–32 ГБ+**, сама сборка ~1,2 ГБ + запас >512 МБ под сессии), формат `exFAT`, **USB 3.0+** со скоростью записи **от 15–20 МБ/с** (оптимально 40–50+ МБ/с или USB SSD; доктору нужно не ниже ~4 МБ/с устойчивого `fsync`). Копируйте с локального SSD через `robocopy` **без `/MT:8`** (`/E /R:2 /W:2 /NP /LOG:...`) и **всегда** отключайте через «Безопасное извлечение».
- **Windows `ERROR 1392` при копировании или `node.exe is not compatible`:** сбой/перегрев медленной флешки (`exFAT` битый файл `node.exe`) либо попытка запуска 64-битного `win-x64\node\node.exe` на 32-битной (`x86`) Windows 10 / Windows 10 ARM64. Проверьте оригинал на SSD (`dsh-doctor.cmd --deep`), прогоните `chkdsk` и переносите в 1 поток без `/MT:8`.
