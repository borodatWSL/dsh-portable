/**
 * Portable-carrier self-check: one structured report about the medium,
 * bundled Node runtime, installed DSH tree, and native platform dependencies.
 *
 * Plain JavaScript with no external dependencies: runs directly under the
 * bundled Node on the carrier.
 *
 * @module runtime/tools/portable-doctor
 */

import { execFile, spawnSync } from 'node:child_process'
import {
  chmodSync, closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync,
  renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { constants as fsConstants, statfs } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** Probe outcome. `fail` sets the exit code, `warn` only reports. */
const STATUS = { ok: 'ok', warn: 'warn', fail: 'fail', skip: 'skip' }

/** Longest file name this probe attempts before concluding no limit below it applies. */
const MAX_NAME_PROBE = 300

/** Milliseconds of write throughput sampling. */
const WRITE_SAMPLE_MILLIS = 1500

/** A durable write slower than this makes the medium wrong for regenerable state. */
const SLOW_WRITE_MS = 250

/**
 * Resolve the installed application directory: supports both isolated
 * (`<carrier>/<platform>/app`) and shared (`<carrier>/app`) layouts.
 * @param carrier - portable bundle root directory.
 * @returns resolved app directory path.
 */
export function resolveAppDir(carrier) {
  const isolated = join(carrier, nativePlatformName(), 'app')
  if (existsSync(join(isolated, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))) return isolated
  const shared = join(carrier, 'app')
  if (existsSync(join(shared, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))) return shared
  return existsSync(shared) ? shared : isolated
}

/**
 * Run every probe and collect the report.
 * @param options - probe inputs; each defaults to the layout a portable bundle uses.
 * @returns the report and the probes that failed hard.
 */
export async function runDoctor(options = {}) {
  const carrier = resolve(options.carrier ?? dirname(dirname(fileURLToPath(import.meta.url))))
  const platformDir = nativePlatformName()
  const app = resolve(options.app ?? resolveAppDir(carrier))
  const context = {
    carrier,
    platformDir,
    app,
    home: resolve(options.home ?? process.env.DSH_HOME ?? join(carrier, platformDir, 'data')),
    cache: resolve(options.cache ?? process.env.DSH_CACHE_HOME ?? join(carrier, platformDir, 'data', 'cache')),
    target: resolve(options.target ?? carrier),
    cwd: resolve(options.cwd ?? process.cwd()),
    deep: options.deep === true,
    cloud: options.cloud === true,
  }
  const checks = []
  for (const entry of PROBES) {
    try {
      checks.push({ id: entry.id, ...await entry.run(context) })
    } catch (error) {
      checks.push({ id: entry.id, status: STATUS.fail, detail: String(error?.message ?? error) })
    }
  }
  const failures = checks.filter(check => check.status === STATUS.fail)
  return {
    report: {
      generatedAt: new Date().toISOString(),
      node: process.version,
      platform: `${process.platform}-${process.arch}`,
      checks,
    },
    failures,
  }
}

const PROBES = []

function probe(id, run) {
  PROBES.push({ id, run })
}

probe('runtime', async () => {
  const header = process.report?.getReport?.().header ?? {}
  return {
    status: STATUS.ok,
    node: process.version,
    glibc: header.glibcVersionRuntime ?? null,
    execPath: process.execPath,
  }
})

probe('node.sqlite', async () => {
  try {
    const sqlite = await import('node:sqlite')
    const db = new sqlite.DatabaseSync(':memory:')
    db.exec('create table t(x integer)')
    db.prepare('insert into t values (?)').run(42)
    const row = db.prepare('select x from t').get()
    db.close()
    return row?.x === 42
      ? { status: STATUS.ok }
      : { status: STATUS.fail, detail: 'node:sqlite returned unexpected query result' }
  } catch (error) {
    return { status: STATUS.fail, detail: String(error?.message ?? error) }
  }
})

probe('node.workerThreads', async () => {
  const { Worker } = await import('node:worker_threads')
  return await new Promise((resolvePromise) => {
    const worker = new Worker('const { parentPort } = require("node:worker_threads"); parentPort.postMessage(6 * 7)', { eval: true })
    const timer = setTimeout(() => {
      worker.terminate().catch(() => {})
      resolvePromise({ status: STATUS.warn, detail: 'worker_threads timed out' })
    }, 5000)
    timer.unref()
    worker.once('message', (value) => {
      clearTimeout(timer)
      worker.terminate().catch(() => {})
      resolvePromise(value === 42 ? { status: STATUS.ok } : { status: STATUS.warn, detail: `unexpected value ${String(value)}` })
    })
    worker.once('error', (error) => {
      clearTimeout(timer)
      worker.terminate().catch(() => {})
      resolvePromise({ status: STATUS.warn, detail: String(error?.message ?? error) })
    })
  })
})

probe('net.loopback', async () => {
  const http = await import('node:http')
  return await new Promise((resolvePromise) => {
    const server = http.createServer((_, res) => res.end('ok'))
    const done = (result) => {
      try {
        server.close()
      } catch {
        // Ignore close errors after failure.
      }
      resolvePromise(result)
    }
    server.once('error', error => done({ status: STATUS.fail, detail: String(error?.message ?? error) }))
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      const req = http.get({ host: '127.0.0.1', port, path: '/' }, (res) => {
        let body = ''
        res.on('data', chunk => { body += chunk })
        res.on('end', () => done(body === 'ok' ? { status: STATUS.ok } : { status: STATUS.fail, detail: 'unexpected loopback body' }))
      })
      req.setTimeout(3000, () => {
        req.destroy()
        done({ status: STATUS.fail, detail: 'loopback request timed out' })
      })
      req.once('error', error => done({ status: STATUS.fail, detail: String(error?.message ?? error) }))
    })
  })
})

probe('roots', async (context) => {
  const devices = {}
  for (const [name, path] of Object.entries({ carrier: context.carrier, home: context.home, cache: context.cache, tmp: tmpdir() })) {
    devices[name] = deviceOf(path)
  }
  const onCarrier = devices.cache !== undefined && devices.cache === devices.carrier
  return {
    status: onCarrier ? STATUS.warn : STATUS.ok,
    home: context.home,
    cache: context.cache,
    tmp: tmpdir(),
    devices,
    ...(onCarrier ? { detail: 'the cache root shares the carrier device: regenerable state is wearing the stick' } : {}),
  }
})

probe('fs.case', async (context) => {
  const dir = scratch(context, 'case')
  try {
    writeFileSync(join(dir, 'Probe'), 'a')
    const visible = existsSync(join(dir, 'probe'))
    writeFileSync(join(dir, 'probe'), 'b')
    const merged = readFileSync(join(dir, 'Probe'), 'utf8') === 'b'
    const caseInsensitive = visible && merged
    return {
      status: caseInsensitive ? STATUS.warn : STATUS.ok,
      caseInsensitive,
      ...(caseInsensitive ? { detail: 'paths differing only by case collapse into one entry on this medium' } : {}),
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

probe('fs.symlink', async (context) => {
  const dir = scratch(context, 'symlink')
  try {
    writeFileSync(join(dir, 'target'), 'x')
    symlinkSync(join(dir, 'target'), join(dir, 'link'))
    return { status: STATUS.ok, supported: true }
  } catch (error) {
    return {
      status: STATUS.warn,
      supported: false,
      detail: `symlinks unsupported (${error.code ?? error.message}): dsh plugin (pnpm) requires local disk`,
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

probe('fs.hardlink', async (context) => {
  const dir = scratch(context, 'hardlink')
  try {
    writeFileSync(join(dir, 'target'), 'x')
    linkSync(join(dir, 'target'), join(dir, 'copy'))
    return { status: STATUS.ok, supported: true }
  } catch (error) {
    return { status: STATUS.warn, supported: false, detail: `hard links are refused (${error.code ?? error.message})` }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

probe('fs.nameLength', async (context) => {
  const dir = scratch(context, 'name')
  try {
    let longest = 0
    for (let length = 8; length <= MAX_NAME_PROBE; length += length < 64 ? 8 : 32) {
      const name = 'n'.repeat(length)
      try {
        writeFileSync(join(dir, name), '')
        unlinkSync(join(dir, name))
        longest = length
      } catch {
        break
      }
    }
    return {
      status: longest >= 100 ? STATUS.ok : STATUS.warn,
      longestNameProbed: longest,
      ...(longest >= 100 ? {} : { detail: 'long session and project directory names may not fit' }),
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

probe('fs.exec', async (context) => {
  if (process.platform === 'win32') return { status: STATUS.skip, detail: 'Windows carries no executable bit' }
  const dir = scratch(context, 'exec')
  try {
    const script = join(dir, 'probe.sh')
    writeFileSync(script, '#!/bin/sh\necho ok\n')
    chmodSync(script, 0o755)
    const result = spawnSync('/bin/sh', [script], { encoding: 'utf8' })
    if (result.status === 0 && result.stdout.trim() === 'ok') return { status: STATUS.ok, executable: true }
    return {
      status: STATUS.fail,
      executable: false,
      exitStatus: result.status,
      stderr: (result.stderr ?? '').trim().slice(0, 200),
      detail: `files on this mount cannot be executed — remount without noexec (mount | grep -F '${context.carrier}')`,
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

probe('fs.write', async (context) => {
  const dir = scratch(context, 'write')
  try {
    const payload = Buffer.alloc(1024 * 1024, 0x61)
    const path = join(dir, 'unit.json')
    const started = Date.now()
    let operations = 0
    while (Date.now() - started < WRITE_SAMPLE_MILLIS) {
      const temp = `${path}.tmp`
      writeFileSync(temp, payload)
      const handle = openSync(temp, 'r+')
      try {
        fsyncSync(handle)
      } finally {
        closeSync(handle)
      }
      renameSync(temp, path)
      if (process.platform !== 'win32') {
        const directory = openSync(dir, 'r')
        try {
          fsyncSync(directory)
        } finally {
          closeSync(directory)
        }
      }
      operations += 1
    }
    const elapsed = Math.max(1, Date.now() - started)
    const perOperation = elapsed / Math.max(1, operations)
    return {
      status: perOperation > SLOW_WRITE_MS ? STATUS.warn : STATUS.ok,
      operationsPerSecond: Number((1000 / perOperation).toFixed(1)),
      megabytesPerSecond: Number((operations * payload.length / (1024 * 1024) / (elapsed / 1000)).toFixed(1)),
      ...(perOperation > SLOW_WRITE_MS ? { detail: `a durable write costs ${Math.round(perOperation)} ms: keep regenerable state off this medium` } : {}),
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

probe('fs.space', async (context) => {
  const free = await freeBytes(context.carrier)
  if (free === undefined) return { status: STATUS.skip, detail: 'statfs is unavailable for this path' }
  const enough = free > 512 * 1024 * 1024
  return {
    status: enough ? STATUS.ok : STATUS.warn,
    freeBytes: free,
    ...(enough ? {} : { detail: 'less than 512 MiB free on the carrier' }),
  }
})

probe('app', async (context) => {
  const manifest = join(context.app, 'node_modules', '@deepseek-ai', 'dsh', 'package.json')
  if (!existsSync(manifest)) return { status: STATUS.fail, detail: `no installed @deepseek-ai/dsh under ${context.app}` }
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'))
  const bin = join(context.app, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  const packages = readdirSync(join(context.app, 'node_modules'), { withFileTypes: true }).filter(entry => entry.isDirectory()).length
  return {
    status: existsSync(bin) ? STATUS.ok : STATUS.fail,
    version: pkg.version,
    layout: context.app === join(context.carrier, 'app') ? 'shared' : 'isolated',
    packages,
    ...(existsSync(bin) ? {} : { detail: 'lib/bin.js is missing from the installed tree' }),
  }
})

probe('app.nativeDeps', async (context) => {
  const nm = join(context.app, 'node_modules')
  if (!existsSync(nm)) return { status: STATUS.skip, detail: 'no installed node_modules' }
  const req = createRequire(join(context.app, 'package.json'))
  const missing = []
  let rgVersion = null
  try {
    const rg = req('@vscode/ripgrep')
    if (!rg?.rgPath || !existsSync(rg.rgPath)) {
      missing.push('@vscode/ripgrep')
    } else {
      const out = spawnSync(rg.rgPath, ['--version'], { encoding: 'utf8' })
      if (out.status !== 0) missing.push('@vscode/ripgrep(unexecutable)')
      else rgVersion = out.stdout.split('\n', 1)[0].trim()
    }
  } catch {
    missing.push('@vscode/ripgrep')
  }
  const optionalChecks = [
    ['koffi', () => req.resolve('koffi')],
    ['sharp', () => req.resolve('sharp')],
    ['node-pty', () => req.resolve('node-pty')],
  ]
  for (const [label, fn] of optionalChecks) {
    try {
      fn()
    } catch {
      missing.push(label)
    }
  }
  return {
    status: missing.length === 0 ? STATUS.ok : STATUS.fail,
    ripgrep: rgVersion,
    ...(missing.length > 0 ? { detail: `unresolvable native packages: ${missing.join(', ')}` } : {}),
  }
})

probe('app.writes', async (context) => {
  if (!existsSync(context.app)) return { status: STATUS.skip, detail: 'no installed tree to inspect' }
  const newest = newestEntry(context.app)
  const age = newest === null ? null : Date.now() - newest
  const writtenRecently = age !== null && age < 60_000
  return {
    status: writtenRecently ? STATUS.warn : STATUS.ok,
    newestEntry: newest === null ? null : new Date(newest).toISOString(),
    ...(writtenRecently ? { detail: 'the application tree was written to in the last minute' } : {}),
  }
})

probe('app.caseCollisions', async (context) => {
  if (!context.deep) return { status: STATUS.skip, detail: 'pass --deep to walk the installed tree' }
  const collisions = findCaseCollisions(context.app)
  return {
    status: collisions.length === 0 ? STATUS.ok : STATUS.fail,
    collisions: collisions.length,
    ...(collisions.length === 0 ? {} : { detail: collisions.slice(0, 5).map(entry => entry.paths.join(' vs ')).join('; ') }),
  }
})

probe('sandbox', async () => {
  if (process.platform === 'win32') return { status: STATUS.ok, kind: 'win32-restricted-token', detail: 'the native ACL runner ships with the harness' }
  if (process.platform === 'darwin') return { status: STATUS.ok, kind: 'seatbelt', detail: 'sandbox-exec is part of macOS' }
  const bwrap = spawnSync('bwrap', ['--version'], { encoding: 'utf8' })
  const release = readFileSync('/proc/sys/kernel/osrelease', 'utf8').trim()
  if (bwrap.status === 0) return { status: STATUS.ok, kind: 'bubblewrap', version: bwrap.stdout.trim(), kernel: release }
  if (compareVersions(release, [5, 13]) >= 0) return { status: STATUS.ok, kind: 'landlock', kernel: release }
  return {
    status: STATUS.warn,
    kind: 'none',
    kernel: release,
    detail: 'install bubblewrap or run a kernel >= 5.13: command execution refuses to run unsandboxed',
  }
})

probe('session.key', async (context) => {
  const pkg = join(context.app, 'node_modules', '@deepseek-ai', 'dsh-session-persistence-jsonl')
  if (!existsSync(pkg)) return { status: STATUS.skip, detail: 'session-persistence-jsonl not installed' }
  const candidates = [
    join(pkg, 'lib', 'format.js'),
    join(pkg, 'lib', 'index.js'),
  ]
  const target = candidates.find(candidate => existsSync(candidate))
  if (target === undefined) return { status: STATUS.skip, detail: 'no readable session format entry' }
  let format
  try {
    format = await import(pathToFileURL(target).href)
  } catch (error) {
    return { status: STATUS.warn, detail: `could not load session backend: ${String(error?.message ?? error)}` }
  }
  if (format.projectDirCandidates === undefined) {
    return {
      status: STATUS.ok,
      relinkSupported: existsSync(join(context.carrier, 'tools', 'relink.mjs')),
      detail: 'uses absolute cwd projectKey; tools/relink.mjs maps carrier sessions across mounts',
    }
  }
  const dirs = format.projectDirCandidates(join(context.home, 'sessions'), context.cwd, context.carrier)
  const carrierKeyed = dirs[0].includes('carrier-')
  return {
    status: carrierKeyed ? STATUS.ok : STATUS.warn,
    cwd: context.cwd,
    carrierRoot: context.carrier,
    candidates: dirs,
    ...(carrierKeyed ? {} : { detail: 'this project is outside the carrier, so its sessions keep the absolute-path key' }),
  }
})

probe('net.cloud', async (context) => {
  if (!context.cloud) return { status: STATUS.skip, detail: 'pass --cloud to probe the hosted route' }
  const reachable = await tcpConnect('api.deepseek.com', 443, 4000)
  return {
    status: reachable ? STATUS.ok : STATUS.warn,
    reachable,
    ...(reachable ? {} : { detail: 'no route to api.deepseek.com:443' }),
  }
})

function scratch(context, kind) {
  const dir = join(context.target, `.dsh-doctor-${kind}-${process.pid}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

function deviceOf(path) {
  let current = path
  for (let depth = 0; depth < 12; depth++) {
    try {
      return Number(statSync(current).dev)
    } catch {
      const parent = dirname(current)
      if (parent === current) return undefined
      current = parent
    }
  }
  return undefined
}

function freeBytes(path) {
  return new Promise((resolvePromise) => {
    statfs(path, (error, stats) => resolvePromise(error || stats === undefined ? undefined : stats.bavail * stats.bsize))
  })
}

function nativePlatformName() {
  if (process.platform === 'win32') return process.arch === 'arm64' ? 'win-arm64' : 'win-x64'
  if (process.platform === 'darwin') return `mac-${process.arch === 'x64' ? 'x64' : 'arm64'}`
  return `linux-${process.arch === 'arm64' ? 'arm64' : 'x64'}`
}

function newestEntry(root) {
  let newest = 0
  let entries
  try {
    entries = readdirSync(root, { withFileTypes: true })
  } catch {
    return null
  }
  for (const entry of entries.slice(0, 500)) {
    try {
      newest = Math.max(newest, statSync(join(root, entry.name)).mtimeMs)
    } catch {
      // A vanished entry cannot date the tree.
    }
  }
  return newest === 0 ? null : newest
}

/**
 * Paths inside `root` that differ only by letter case.
 * @param root - directory to walk.
 * @returns one entry per folded path that has more than one spelling.
 */
export function findCaseCollisions(root) {
  const folded = new Map()
  const walk = (directory, prefix) => {
    let entries
    try {
      entries = readdirSync(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const relativePath = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      const key = relativePath.toLowerCase()
      const seen = folded.get(key)
      if (seen === undefined) folded.set(key, new Set([relativePath]))
      else seen.add(relativePath)
      if (entry.isDirectory()) walk(join(directory, entry.name), relativePath)
    }
  }
  walk(root, '')
  return [...folded.entries()]
    .filter(([, paths]) => paths.size > 1)
    .map(([lowercasePath, paths]) => ({ lowercasePath, paths: [...paths].sort() }))
    .sort((left, right) => left.lowercasePath.localeCompare(right.lowercasePath))
}

async function tcpConnect(host, port, timeoutMs) {
  const net = await import('node:net')
  return await new Promise((resolvePromise) => {
    const socket = net.createConnection({ host, port })
    const done = (value) => {
      socket.destroy()
      resolvePromise(value)
    }
    socket.setTimeout(timeoutMs, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

function compareVersions(version, floor) {
  const parts = version.split('.').map(part => Number.parseInt(part, 10) || 0)
  for (let index = 0; index < floor.length; index++) {
    if ((parts[index] ?? 0) > floor[index]) return 1
    if ((parts[index] ?? 0) < floor[index]) return -1
  }
  return 0
}

export function formatReport(report) {
  const lines = [`dsh-doctor ${report.generatedAt} node ${report.node} ${report.platform}`]
  for (const check of report.checks) {
    const facts = Object.entries(check)
      .filter(([key]) => key !== 'id' && key !== 'status' && key !== 'detail')
      .map(([key, value]) => `${key}=${typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value)}`)
      .join(' ')
    lines.push(`${check.status.toUpperCase().padEnd(4)} ${check.id}${facts === '' ? '' : ` ${facts}`}${check.detail === undefined ? '' : ` — ${check.detail}`}`)
  }
  return lines.join('\n')
}

function flag(argv, name) {
  const index = argv.indexOf(`--${name}`)
  return index === -1 ? undefined : argv[index + 1]
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2)
  const { report, failures } = await runDoctor({
    carrier: flag(argv, 'carrier'),
    app: flag(argv, 'app'),
    home: flag(argv, 'home'),
    cache: flag(argv, 'cache'),
    target: flag(argv, 'target'),
    cwd: flag(argv, 'cwd'),
    deep: argv.includes('--deep'),
    cloud: argv.includes('--cloud'),
  })
  const json = JSON.stringify(report, null, 2)
  const out = flag(argv, 'out')
  if (out !== undefined) writeFileSync(out, `${json}\n`)
  process.stdout.write(argv.includes('--json') ? `${json}\n` : `${formatReport(report)}\n`)
  process.exitCode = failures.length === 0 ? 0 : 1
}
