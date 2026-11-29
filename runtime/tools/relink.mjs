// Сводит каталоги сессий одного проекта, записанные на разных точках
// монтирования или под другими буквами дисков, в один: иначе на другой машине
// история «пропадает», потому что имя каталога проекта выводится из
// абсолютного пути рабочего каталога.
//
// Использование:
//   node relink.mjs --sessions <root> --cwd <каталог> --carrier <корень флешки> [--dry-run] [--json]
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { zstdDecompressSync } from 'node:zlib'

/**
 * Ключ каталога проекта — точная копия правила `@deepseek-ai/dsh-session-persistence-jsonl`.
 * @param cwd - абсолютный рабочий каталог сессии.
 * @returns имя каталога вида `--путь--`.
 */
export function projectKey(cwd) {
  let readable = ''
  let separatorRun = false
  for (let index = 0; index < cwd.length; index++) {
    const ch = cwd[index]
    if (ch === '/' || ch === '\\' || ch === ':') {
      if (!separatorRun) readable += '-'
      separatorRun = true
    } else if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) {
      readable += ch
      separatorRun = false
    } else {
      readable += `~${cwd.charCodeAt(index).toString(16).toUpperCase().padStart(4, '0')}`
      separatorRun = false
    }
  }
  return `--${(readable.replace(/^-+/, '') || 'root').slice(0, 251)}--`
}

/** Приводит путь к сравнимому виду: прямые слэши, нижний регистр, без хвостового слэша. */
function normalize(value) {
  return value.replaceAll('\\', '/').toLowerCase().replace(/\/+$/, '')
}

/**
 * Совпадает ли записанный в сессии каталог с текущим проектом на этом носителе.
 * @param recorded - `cwd` из заголовка сессии.
 * @param cwdNow - текущий рабочий каталог.
 * @param carrierRoot - корень носителя сейчас.
 * @param relNow - рабочий каталог относительно корня носителя (`''` — сам корень).
 * @returns true, если это тот же проект на носителе.
 */
export function sameCarrierProject(recorded, cwdNow, carrierRoot, relNow) {
  const seen = normalize(recorded)
  if (seen === normalize(cwdNow)) return true
  if (relNow !== '') return seen.endsWith(`/${relNow}`)
  const carrierName = normalize(basename(carrierRoot))
  return (carrierName !== '' && (seen.endsWith(`/${carrierName}`) || seen === carrierName))
    || /^[a-z]:\/?$/.test(seen)
}

/** Ищет файл журнала сессии внутри каталога сессии (поддерживает .jsonl.zstd и .jsonl разных поколений). */
function findSessionLogFile(sessionDir) {
  let names
  try {
    names = readdirSync(sessionDir)
  } catch {
    return undefined
  }
  const preferred = names
    .filter(name => /^session(?:\.v\d+)?\.jsonl(?:\.zstd)?$/.test(name))
    .sort()
    .reverse()
  return preferred[0] === undefined ? undefined : join(sessionDir, preferred[0])
}

/** Первая строка журнала сессии: заголовок с `cwd` и `id`. */
export function readSessionHeader(file) {
  try {
    const raw = readFileSync(file)
    const text = file.endsWith('.zstd') ? zstdDecompressSync(raw).toString('utf8') : raw.toString('utf8')
    const line = text.split('\n', 1)[0]
    return JSON.parse(line)
  } catch {
    return undefined
  }
}

/**
 * План переноса: какие сессии из чужих каталогов проекта принадлежат текущему.
 * @param sessionsRoot - корень сессий (`$DSH_HOME/sessions`).
 * @param cwdNow - текущий рабочий каталог.
 * @param carrierRoot - корень носителя.
 * @returns целевой ключ, список переносов и список пропусков с причинами.
 */
export function planRelink(sessionsRoot, cwdNow, carrierRoot) {
  const targetKey = projectKey(cwdNow)
  const relNow = normalize(relative(resolve(carrierRoot), resolve(cwdNow)))
  const moves = []
  const skipped = []
  if (!existsSync(sessionsRoot)) return { targetKey, moves, skipped }
  if (relNow.startsWith('..')) return { targetKey, moves, skipped }

  for (const entry of readdirSync(sessionsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === targetKey || entry.name === '_no-cwd') continue
    const projectDir = join(sessionsRoot, entry.name)
    let sessions
    try {
      sessions = readdirSync(projectDir, { withFileTypes: true }).filter(item => item.isDirectory())
    } catch {
      continue
    }
    for (const session of sessions) {
      const dir = join(projectDir, session.name)
      const logFile = findSessionLogFile(dir)
      const header = logFile === undefined ? undefined : readSessionHeader(logFile)
      if (header?.cwd === undefined) {
        skipped.push({ from: dir, reason: 'заголовок сессии не читается' })
        continue
      }
      if (sameCarrierProject(header.cwd, cwdNow, carrierRoot, relNow)) {
        moves.push({ from: dir, to: join(sessionsRoot, targetKey, session.name), recordedCwd: header.cwd })
      }
    }
  }
  return { targetKey, moves, skipped }
}

/**
 * Выполняет план: переносит каталоги сессий и убирает опустевшие каталоги проекта.
 * @param plan - результат {@link planRelink}.
 * @param dryRun - только показать, ничего не двигать.
 * @returns счётчики для журнала.
 */
export function applyRelink(plan, dryRun) {
  let moved = 0
  const conflicts = []
  for (const move of plan.moves) {
    if (existsSync(move.to)) {
      conflicts.push(move)
      continue
    }
    if (!dryRun) {
      mkdirSync(join(move.to, '..'), { recursive: true })
      renameSync(move.from, move.to)
    }
    moved += 1
  }
  if (!dryRun) {
    for (const move of plan.moves) {
      const parent = join(move.from, '..')
      try {
        if (statSync(parent).isDirectory() && readdirSync(parent).length === 0) rmSync(parent, { recursive: true, force: true })
      } catch {
        // Каталог уже убран или занят: перенос важнее уборки.
      }
    }
  }
  return { moved, conflicts }
}

function main() {
  const argv = process.argv.slice(2)
  const flag = (name) => {
    const index = argv.indexOf(`--${name}`)
    return index === -1 ? undefined : argv[index + 1]
  }
  const sessionsRoot = flag('sessions')
  const cwdNow = flag('cwd')
  const carrierRoot = flag('carrier')
  if (sessionsRoot === undefined || cwdNow === undefined || carrierRoot === undefined) {
    console.error('relink.mjs: нужны --sessions, --cwd и --carrier')
    process.exit(2)
  }
  const plan = planRelink(resolve(sessionsRoot), resolve(cwdNow), resolve(carrierRoot))
  const result = applyRelink(plan, argv.includes('--dry-run'))
  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify({ targetKey: plan.targetKey, ...result, skipped: plan.skipped }, null, 2)}\n`)
  } else {
    for (const move of plan.moves) {
      process.stdout.write(`relink: ${move.recordedCwd} → ${plan.targetKey}/${basename(move.from)}\n`)
    }
    for (const entry of result.conflicts) process.stdout.write(`relink: пропуск ${entry.from} — такой id уже есть\n`)
    for (const entry of plan.skipped) process.stdout.write(`relink: пропуск ${entry.from} — ${entry.reason}\n`)
    if (result.moved > 0) process.stdout.write(`relink: ${argv.includes('--dry-run') ? 'будет перенесено' : 'перенесено'} сессий: ${result.moved}\n`)
  }
  process.exitCode = 0
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main()
