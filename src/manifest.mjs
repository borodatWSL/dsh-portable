/**
 * Manifest generation, SHA-256 checksums, and cross-platform archive packing.
 * Uses pure Node (`node:crypto`, `node:fs`) for manifests and checksums, and
 * standard system `tar` (plus `zip` / PowerShell `Compress-Archive` for `.zip`).
 *
 * @module src/manifest
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createGzip } from 'node:zlib'
import { measureTree } from './prune.mjs'

/**
 * Compute SHA-256 hex digest of a file.
 * @param filePath - file path.
 * @returns lowercase hex SHA-256 string.
 */
export function sha256File(filePath) {
  const hash = createHash('sha256')
  hash.update(readFileSync(filePath))
  return hash.digest('hex')
}

/**
 * Format MiB value cleanly.
 * @param bytes - byte count.
 * @returns integer MiB string with suffix.
 */
export function formatMiB(bytes) {
  return `${Math.round(bytes / (1024 * 1024))} MiB`
}

/**
 * Collect key portable launcher/tool file paths relative to `root`.
 * @param root - carrier root directory.
 * @returns sorted list of existing relative paths.
 */
export function keyPortableFiles(root) {
  const candidates = [
    'README.md',
    'dsh.sh',
    'dsh.command',
    'dsh.cmd',
    'dsh-doctor.sh',
    'dsh-doctor.command',
    'dsh-doctor.cmd',
    'tools/launch.sh',
    'tools/doctor.sh',
    'tools/portable-doctor.mjs',
    'tools/relink.mjs',
    'tools/tee.mjs',
  ]
  return candidates.filter(rel => existsSync(join(root, rel)))
}

/**
 * Write `MANIFEST.txt` at `root` summarizing versions, layout, sizes, file counts,
 * and SHA-256 hashes of all launchers and utilities.
 * @param params - manifest generation parameters.
 * @returns path to written `MANIFEST.txt`.
 */
export function writeManifest({ root, dshVersion, nodeVersion, targets, layout, withNpm }) {
  const lines = [
    'DeepSeek Harness — портативная сборка (неофициальный сборщик)',
    `сгенерировано: ${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC`,
    `dsh: ${dshVersion}`,
    `node: ${nodeVersion}`,
    `layout: ${layout}`,
    `npm-in-runtime: ${withNpm ? 'included' : 'stripped'}`,
    '',
    'каталог          файлов     размер  назначение',
  ]

  let totalBytes = 0
  let totalFiles = 0

  if (layout === 'shared' && existsSync(join(root, 'app'))) {
    const appStats = measureTree(join(root, 'app'))
    totalBytes += appStats.bytes
    totalFiles += appStats.files
    lines.push(
      `${'app'.padEnd(16)} ${String(appStats.files).padStart(7)} ${formatMiB(appStats.bytes).padStart(10)}  общее дерево @deepseek-ai/dsh + нативные пакеты целевых ОС`,
    )
  }

  for (const target of targets) {
    const dir = join(root, target.id)
    const stats = measureTree(dir)
    totalBytes += stats.bytes
    totalFiles += stats.files
    lines.push(
      `${target.id.padEnd(16)} ${String(stats.files).padStart(7)} ${formatMiB(stats.bytes).padStart(10)}  Node ${nodeVersion} (${target.id})${layout === 'isolated' ? ' + app' : ''}`,
    )
  }

  const toolsStats = measureTree(join(root, 'tools'))
  totalBytes += toolsStats.bytes
  totalFiles += toolsStats.files
  lines.push(`${'tools'.padEnd(16)} ${String(toolsStats.files).padStart(7)} ${formatMiB(toolsStats.bytes).padStart(10)}  launch, doctor, relink, tee`)

  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name === 'MANIFEST.txt') continue
    totalFiles += 1
    totalBytes += statSync(join(root, entry.name)).size
  }

  lines.push('')
  lines.push(`всего распаковано: ${formatMiB(totalBytes)} (${totalFiles} файлов)`)
  lines.push('симлинков во всей сборке: 0')
  lines.push('')
  lines.push('sha256 ключевых файлов:')
  for (const rel of keyPortableFiles(root)) {
    lines.push(`${sha256File(join(root, rel))}  ${rel}`)
  }
  lines.push('MANIFEST.txt не хэшируется: собственный хэш файла не может содержаться в нём самом.')

  const outPath = join(root, 'MANIFEST.txt')
  writeFileSync(outPath, `${lines.join('\n')}\n`, 'utf8')
  return outPath
}

/**
 * Parse tar octal field (or base-256 big-endian integer when high bit 0x80 is set).
 */
function parseTarNumber(buf) {
  if ((buf[0] & 0x80) !== 0) {
    let val = BigInt(buf[0] & 0x7f)
    for (let i = 1; i < buf.length; i++) val = (val << 8n) | BigInt(buf[i])
    return Number(val)
  }
  const str = buf.toString('ascii').replace(/\0.*$/, '').trim()
  return str === '' ? 0 : Number.parseInt(str, 8)
}

/** Read null-terminated UTF-8 string from a tar header slice. */
function readTarString(buf) {
  const nul = buf.indexOf(0)
  return buf.subarray(0, nul === -1 ? buf.length : nul).toString('utf8')
}

/** Determine whether a file in the portable bundle should carry POSIX mode 0755. */
export function shouldBeExecutable(relPath, headBytes) {
  const norm = relPath.replace(/^\.\//, '')
  const lower = norm.toLowerCase()
  if (lower.endsWith('.sh') || lower.endsWith('.command')) return true
  if (/(?:^|\/)(?:linux|mac)-[^/]+\/node\/bin\/[^/]+$/.test(norm)) return true
  if (/(?:^|\/)bin\/(?:rg|landlock-run|libreoffice-kit|xdg-open)$/i.test(norm)) return true
  if (/(?:^|\/)(?:spawn-helper|senddoc|unoinfo)$/i.test(norm)) return true
  if (lower.endsWith('.so') || lower.endsWith('.dylib') || lower.endsWith('.node') || /\.so\.\d+/.test(lower)) return true
  if (headBytes && headBytes.length >= 2) {
    if (headBytes.length >= 4 && headBytes.toString('latin1', 0, 4) === '\x7fELF') return true
    if (headBytes.length >= 4) {
      const magic = headBytes.readUInt32LE(0)
      if (magic === 0xfeedfacf || magic === 0xfeedfacc || magic === 0xfeedface || magic === 0xcafebabe || magic === 0xbebafeca) return true
    }
    if (headBytes.toString('latin1', 0, 2) === '#!') return true
  }
  return false
}

/** Rewrite mode/uid/gid and recalculate tar header checksum in-place. */
function patchTarHeader(header, mode) {
  header.write(`${mode.toString(8).padStart(7, '0')}\0`, 100, 8, 'ascii')
  header.write('0000000\0', 108, 8, 'ascii')
  header.write('0000000\0', 116, 8, 'ascii')
  header.fill(0x20, 148, 156)
  let sum = 0
  for (let i = 0; i < 512; i++) sum += header[i]
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
}

/**
 * Stream-normalize tar entry permissions inside a `.tar.gz` (fixes Windows bsdtar
 * 0666 modes on `.sh`, `.command`, Node binaries, ELF/Mach-O tools, and `.node`/`.so`/`.dylib`).
 */
export async function normalizeTarGzPermissions(archivePath) {
  const gunzip = createGunzip()
  const gzip = createGzip({ level: 6 })
  const tmpOut = `${archivePath}.norm`

  let stash = Buffer.alloc(0)
  let pendingHeader = null
  let remainingDataBytes = 0
  let paddingBytes = 0
  let nextPaxPath = null
  let nextGnuLongPath = null
  let currentType = null
  let capturedHead = Buffer.alloc(0)
  let dataChunksForMeta = []

  const processBlocks = async function* (source) {
    for await (const chunk of source) {
      stash = stash.length === 0 ? chunk : Buffer.concat([stash, chunk])
      while (true) {
        if (pendingHeader === null && remainingDataBytes === 0 && paddingBytes === 0) {
          if (stash.length < 512) break
          const header = Buffer.from(stash.subarray(0, 512))
          stash = stash.subarray(512)
          if (header.every(b => b === 0)) {
            yield header
            continue
          }
          const typeflag = String.fromCharCode(header[156])
          const size = parseTarNumber(header.subarray(124, 136))
          const pad = (512 - (size % 512)) % 512

          if (typeflag === '5') {
            patchTarHeader(header, 0o755)
            yield header
            remainingDataBytes = size
            paddingBytes = pad
            currentType = typeflag
            continue
          }

          if (typeflag === 'x' || typeflag === 'L') {
            yield header
            remainingDataBytes = size
            paddingBytes = pad
            currentType = typeflag
            dataChunksForMeta = []
            continue
          }

          if (typeflag === '0' || typeflag === '\0') {
            if (size === 0) {
              const name = readTarString(header.subarray(0, 100))
              const prefix = readTarString(header.subarray(345, 500))
              const relPath = nextGnuLongPath ?? nextPaxPath ?? (prefix ? `${prefix}/${name}` : name)
              nextPaxPath = null
              nextGnuLongPath = null
              patchTarHeader(header, shouldBeExecutable(relPath, null) ? 0o755 : 0o644)
              yield header
              continue
            }
            pendingHeader = header
            remainingDataBytes = size
            paddingBytes = pad
            currentType = typeflag
            capturedHead = Buffer.alloc(0)
            continue
          }

          nextPaxPath = null
          nextGnuLongPath = null
          yield header
          remainingDataBytes = size
          paddingBytes = pad
          currentType = typeflag
          continue
        }

        if (pendingHeader !== null) {
          const needHead = Math.min(4, remainingDataBytes)
          if (stash.length < needHead) break
          const headSlice = stash.subarray(0, needHead)
          capturedHead = Buffer.from(headSlice)

          const name = readTarString(pendingHeader.subarray(0, 100))
          const prefix = readTarString(pendingHeader.subarray(345, 500))
          const relPath = nextGnuLongPath ?? nextPaxPath ?? (prefix ? `${prefix}/${name}` : name)
          nextPaxPath = null
          nextGnuLongPath = null
          patchTarHeader(pendingHeader, shouldBeExecutable(relPath, capturedHead) ? 0o755 : 0o644)
          yield pendingHeader
          pendingHeader = null
          continue
        }

        if (remainingDataBytes > 0) {
          if (stash.length === 0) break
          const take = Math.min(stash.length, remainingDataBytes)
          const slice = stash.subarray(0, take)
          stash = stash.subarray(take)
          remainingDataBytes -= take
          if (currentType === 'x' || currentType === 'L') dataChunksForMeta.push(Buffer.from(slice))
          yield slice
          if (remainingDataBytes === 0 && (currentType === 'x' || currentType === 'L')) {
            const metaBuf = Buffer.concat(dataChunksForMeta)
            if (currentType === 'L') {
              nextGnuLongPath = metaBuf.toString('utf8').replace(/\0+$/, '')
            } else {
              const paxStr = metaBuf.toString('utf8')
              const match = /^\d+ path=(.+)$/m.exec(paxStr)
              if (match) nextPaxPath = match[1]
            }
            dataChunksForMeta = []
          }
          continue
        }

        if (paddingBytes > 0) {
          if (stash.length < paddingBytes) break
          const padSlice = stash.subarray(0, paddingBytes)
          stash = stash.subarray(paddingBytes)
          paddingBytes = 0
          yield padSlice
        }
      }
    }
    if (stash.length > 0) yield stash
  }

  await pipeline(
    createReadStream(archivePath),
    gunzip,
    processBlocks,
    gzip,
    createWriteStream(tmpOut),
  )
  rmSync(archivePath, { force: true })
  renameSync(tmpOut, archivePath)
}

/**
 * Create a `.tar.gz` or `.zip` archive from `sourceDir`.
 * Uses `tar -czf` for `.tar.gz` (normalizing POSIX 0755 executable modes on Windows),
 * and `tar -a -cf` / `zip` / PowerShell `Compress-Archive` for `.zip`.
 * @param sourceDir - directory whose contents are archived at archive root.
 * @param outArchive - output archive file path (`.tar.gz` or `.zip`).
 * @returns `{ archivePath, bytes, sha256 }`.
 */
export async function packArchive(sourceDir, outArchive) {
  const absOut = resolve(outArchive)
  mkdirSync(dirname(absOut), { recursive: true })

  if (absOut.endsWith('.tar.gz') || absOut.endsWith('.tgz')) {
    const help = spawnSync('tar', ['--help'], { encoding: 'utf8' })
    const gnuFlags = (help.stdout ?? '').includes('--sort=')
      ? ['--sort=name', '--owner=0', '--group=0', '--numeric-owner']
      : []
    const res = spawnSync('tar', [...gnuFlags, '-czf', absOut, '-C', sourceDir, '.'], { stdio: 'inherit' })
    if (res.status !== 0) throw new Error(`tar -czf failed with exit code ${res.status}`)
    if (process.platform === 'win32') {
      await normalizeTarGzPermissions(absOut)
    }
  } else if (absOut.endsWith('.zip')) {
    if (process.platform === 'win32') {
      const tarZip = spawnSync('tar', ['-a', '-cf', absOut, '-C', sourceDir, '.'], { stdio: 'inherit' })
      if (tarZip.status !== 0) {
        const ps = spawnSync(
          'powershell',
          ['-NoProfile', '-Command', `Compress-Archive -Path '${sourceDir}\\*' -DestinationPath '${absOut}' -Force`],
          { stdio: 'inherit' },
        )
        if (ps.status !== 0) throw new Error(`zip creation failed with exit code ${ps.status}`)
      }
    } else {
      const zipRes = spawnSync('zip', ['-rq', absOut, '.'], { cwd: sourceDir, stdio: 'inherit' })
      if (zipRes.status !== 0) throw new Error(`zip -rq failed with exit code ${zipRes.status}`)
    }
  } else {
    throw new Error(`Unsupported archive extension: ${absOut} (expected .tar.gz or .zip)`)
  }

  const size = statSync(absOut).size
  const sha256 = sha256File(absOut)
  writeFileSync(`${absOut}.sha256`, `${sha256}  ${absOut.split(/[\\/]/).pop()}\n`, 'utf8')
  return { archivePath: absOut, bytes: size, sha256 }
}
