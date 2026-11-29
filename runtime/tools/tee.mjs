// Пишет stdin одновременно в консоль и в файл журнала, сам выбирает имя файла
// и подчищает старые журналы.
//
// Использование: node tee.mjs <каталог-журналов> [хранить-файлов] [фиксированное-имя]
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Размер, после которого журнал с фиксированным именем уезжает в `.1`. */
const FIXED_LOG_LIMIT = 5 * 1024 * 1024

/** Оставляет `keep` самых свежих журналов, остальное удаляет. */
export function rotate(directory, keep) {
  const logs = readdirSync(directory)
    .filter(name => name.startsWith('run-') && name.endsWith('.log'))
    .map(name => ({ name, mtime: statSync(join(directory, name)).mtimeMs }))
    .sort((left, right) => right.mtime - left.mtime)
  for (const entry of logs.slice(keep)) rmSync(join(directory, entry.name), { force: true })
}

/** Читает stdin в журнал, печатая его же в консоль. */
function main() {
  const directory = process.argv[2]
  const keep = Number(process.argv[3] ?? 20)
  const fixed = process.argv[4]
  if (directory === undefined) {
    console.error('tee.mjs: нужен каталог журнала')
    process.exit(2)
  }
  mkdirSync(directory, { recursive: true })
  const target = fixed === undefined
    ? join(directory, `run-${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${process.pid}.log`)
    : join(directory, fixed)
  if (fixed === undefined) rotate(directory, keep)
  else if (existsSync(target) && statSync(target).size > FIXED_LOG_LIMIT) renameSync(target, `${target}.1`)

  const fd = openSync(target, 'a')
  const header = process.env.DSH_RUN_HEADER
  if (header !== undefined) writeSync(fd, header.endsWith('\n') ? header : `${header}\n`)
  process.stderr.write(`dsh: журнал запуска: ${target}\n`)
  process.stdin.on('data', (chunk) => {
    process.stdout.write(chunk)
    try {
      writeSync(fd, chunk)
    } catch {
      // Журнал не должен ронять запуск: консоль остаётся источником истины.
    }
  })
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    try {
      fsyncSync(fd)
    } catch {
      // fsync на закрытии — усилие, а не гарантия: носитель мог исчезнуть.
    }
    closeSync(fd)
  }
  process.stdin.on('end', close)
  process.stdin.on('close', close)
  process.stdin.on('error', close)
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main()
