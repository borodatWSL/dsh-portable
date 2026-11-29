/**
 * Resolves `@deepseek-ai/dsh` metadata from npm, detects pinned `zod` overrides
 * to eliminate dozens of duplicate nested copies, installs the base dependency tree,
 * and merges OS/CPU-specific optional packages for every target platform into a
 * single shared `app/node_modules` (or isolated per-OS trees).
 *
 * @module src/npm-merge
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { satisfiesNodeEngine } from './platforms.mjs'

/**
 * Invoke `npm` cross-platform and fail loudly on non-zero exit.
 * @param args - npm CLI arguments.
 * @param cwd - working directory.
 * @param captureStdout - whether to capture stdout instead of inheriting.
 * @returns stdout string when captured.
 */
export function runNpm(args, cwd, captureStdout = false, extraEnv = {}) {
  const cmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const res = spawnSync(cmd, args, {
    cwd,
    env: { ...process.env, ...extraEnv },
    encoding: 'utf8',
    stdio: captureStdout ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    shell: process.platform === 'win32',
  })
  if (res.error) throw res.error
  if (res.status !== 0) {
    const extra = captureStdout ? `\n${res.stderr ?? ''}` : ''
    throw new Error(`npm ${args.join(' ')} exited with status ${res.status}${extra}`)
  }
  return res.stdout ?? ''
}

/**
 * Resolve concrete version and `engines.node` for `@deepseek-ai/dsh@<spec>`.
 * @param spec - version or dist-tag (e.g. `'latest'`, `'0.2.2-rc.5'`).
 * @returns `{ version, enginesNode }`.
 */
export async function resolveDshMetadata(spec = 'latest') {
  const registryUrl = `https://registry.npmjs.org/@deepseek-ai/dsh/${encodeURIComponent(spec)}`
  const res = await fetch(registryUrl)
  if (res.ok) {
    const meta = await res.json()
    return {
      version: meta.version,
      enginesNode: meta.engines?.node ?? null,
    }
  }
  const raw = runNpm(['view', `@deepseek-ai/dsh@${spec}`, '--json'], process.cwd(), true)
  const parsed = JSON.parse(raw)
  const entry = Array.isArray(parsed) ? parsed.at(-1) : parsed
  return {
    version: entry.version,
    enginesNode: entry.engines?.node ?? null,
  }
}

/**
 * Scan a generated `package-lock.json` for exact pinned `zod` versions declared
 * by `@deepseek-ai/*` packages so an npm `overrides.zod` eliminates nested duplicates.
 * @param lockPackages - `packages` map from `package-lock.json`.
 * @returns chosen exact `zod` version string, or `null` if no pinned conflict exists.
 */
export function detectPinnedZodVersion(lockPackages) {
  const counts = new Map()
  const installedVersions = new Set()
  for (const [pkgPath, entry] of Object.entries(lockPackages)) {
    if (pkgPath.endsWith('/zod') && typeof entry.version === 'string') {
      installedVersions.add(entry.version)
    }
    if (!pkgPath.startsWith('node_modules/@deepseek-ai/')) continue
    const zodReq = entry.dependencies?.zod
    if (typeof zodReq === 'string' && /^\d+\.\d+\.\d+$/.test(zodReq)) {
      counts.set(zodReq, (counts.get(zodReq) ?? 0) + 1)
    }
  }
  if (counts.size === 0 || installedVersions.size <= 1) return null
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]
}

/**
 * Compute whether a `package-lock.json` entry's `os`/`cpu`/`libc` matches a target platform.
 * @param pkgPath - key in `package-lock.json` `packages`.
 * @param entry - lockfile package metadata.
 * @param target - platform descriptor from `src/platforms.mjs`.
 * @returns true when the package applies to `target`.
 */
export function matchesLockEntryForTarget(pkgPath, entry, target) {
  if (entry.os && !matchesConstraintList(entry.os, target.npmOs)) return false
  if (entry.cpu && !matchesConstraintList(entry.cpu, target.npmCpu)) return false

  // Linux targets in portable builds use standard glibc, while npm lockfiles often omit `libc`.
  if (target.npmOs === 'linux') {
    if (entry.libc && !matchesConstraintList(entry.libc, 'glibc')) return false
    const lower = pkgPath.toLowerCase()
    if (lower.includes('musl')) return false
  }
  return true
}

function matchesConstraintList(list, value) {
  if (!Array.isArray(list) || list.length === 0) return true
  const negatives = list.filter(x => x.startsWith('!')).map(x => x.slice(1))
  if (negatives.includes(value)) return false
  const positives = list.filter(x => !x.startsWith('!'))
  return positives.length === 0 || positives.includes(value)
}

/**
 * Verify a buffer against an npm SRI `integrity` string (`sha512-...` or `sha256-...`).
 * @param buffer - downloaded tarball bytes.
 * @param integrity - SRI integrity string from `package-lock.json`.
 */
export function verifySriIntegrity(buffer, integrity) {
  if (!integrity) return
  const [algo, expectedBase64] = integrity.split('-', 2)
  if (!algo || !expectedBase64) return
  const actual = createHash(algo).update(buffer).digest('base64')
  if (actual !== expectedBase64) {
    throw new Error(`Integrity mismatch (${algo}): expected ${expectedBase64}, got ${actual}`)
  }
}

/**
 * Download a tarball (with optional local cache) and extract `package/*` into `targetDir`.
 * @param url - tarball URL.
 * @param integrity - SRI integrity string.
 * @param targetDir - destination directory (`.../node_modules/<pkg>`).
 * @param cacheDir - cache directory for tarballs.
 */
async function fetchAndExtractTarball(url, integrity, targetDir, cacheDir) {
  mkdirSync(cacheDir, { recursive: true })
  const safeName = basename(new URL(url).pathname)
  const cachedPath = join(cacheDir, safeName)
  let bytes
  if (existsSync(cachedPath)) {
    bytes = readFileSync(cachedPath)
    try {
      verifySriIntegrity(bytes, integrity)
    } catch {
      bytes = null
    }
  }
  if (!bytes) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Failed to download ${url}: ${res.status} ${res.statusText}`)
    bytes = Buffer.from(await res.arrayBuffer())
    verifySriIntegrity(bytes, integrity)
    writeFileSync(cachedPath, bytes)
  }

  mkdirSync(targetDir, { recursive: true })
  const tarRes = spawnSync('tar', ['-xzf', cachedPath, '--strip-components=1', '-C', targetDir], { encoding: 'utf8' })
  if (tarRes.status !== 0) {
    throw new Error(`tar extraction failed for ${safeName}: ${tarRes.stderr ?? tarRes.status}`)
  }
}

/**
 * Install `@deepseek-ai/dsh@<dshVersion>` into `appDir` for one or all targets.
 * In `shared` layout, installs primary platform via `npm install`, then merges
 * OS/CPU-specific optional packages for all remaining targets with SRI verification.
 *
 * @param params - `{ appDir, dshVersion, targets, layout, primaryTarget, cacheDir, workDir }`.
 * @returns `{ zodOverride, mergedOptionalPackages }`.
 */
export async function installDshApp({ appDir, dshVersion, nodeVersion, targets, layout, cacheDir, workDir }) {
  mkdirSync(appDir, { recursive: true })
  const pkgJsonPath = join(appDir, 'package.json')
  const baseManifest = {
    name: layout === 'shared' ? 'dsh-portable-shared' : `dsh-portable-${targets[0].id}`,
    version: '0.0.0',
    private: true,
    dependencies: {
      '@deepseek-ai/dsh': dshVersion,
    },
  }

  // Stage lockfile resolution first to detect pinned zod version conflicts cleanly.
  const lockStage = join(workDir, `lock-${targets[0].id}`)
  mkdirSync(lockStage, { recursive: true })
  writeFileSync(join(lockStage, 'package.json'), `${JSON.stringify(baseManifest, null, 2)}\n`, 'utf8')
  const primary = targets.find(t => t.npmOs === 'linux') ?? targets[0]
  const npmEnv = { npm_config_cache: join(cacheDir, 'npm') }
  const lockArgs = [
    'install', '--package-lock-only', '--no-audit', '--no-fund',
    `--os=${primary.npmOs}`, `--cpu=${primary.npmCpu}`,
    ...(primary.npmOs === 'linux' ? ['--libc=glibc'] : []),
  ]
  runNpm(lockArgs, lockStage, true, npmEnv)
  const preLock = JSON.parse(readFileSync(join(lockStage, 'package-lock.json'), 'utf8'))
  const zodOverride = detectPinnedZodVersion(preLock.packages ?? {})

  const finalManifest = {
    ...baseManifest,
    ...(zodOverride ? { overrides: { zod: zodOverride } } : {}),
  }
  writeFileSync(pkgJsonPath, `${JSON.stringify(finalManifest, null, 2)}\n`, 'utf8')

  const installArgs = [
    'install', '--no-audit', '--no-fund', '--no-bin-links', '--ignore-scripts',
    `--os=${primary.npmOs}`, `--cpu=${primary.npmCpu}`,
    ...(primary.npmOs === 'linux' ? ['--libc=glibc'] : []),
  ]
  runNpm(installArgs, appDir, false, npmEnv)

  const lockFilePath = join(appDir, 'package-lock.json')
  const lockData = JSON.parse(readFileSync(lockFilePath, 'utf8'))
  const lockPackages = lockData.packages ?? {}
  const mergedOptionalPackages = []
  const isSkippedWasmFallback = (pkgPath) =>
    pkgPath === 'node_modules/@img/sharp-wasm32'
    || pkgPath === 'node_modules/@img/sharp-webcontainers-wasm32'
    || pkgPath === 'node_modules/@img/sharp-freebsd-wasm32'
    || pkgPath === 'node_modules/@emnapi/runtime'

  // Recover optional packages that match any target platform + target Node version
  // (including OS-specific packages for secondary platforms AND engine-gated
  // packages like @deepseek-ai/libreoffice-kit-wasm skipped by an older host Node).
  if (targets.length >= 1) {
    const queue = []
    for (const target of targets) {
      for (const [pkgPath, entry] of Object.entries(lockPackages)) {
        if (!pkgPath.startsWith('node_modules/') || pkgPath.slice('node_modules/'.length).includes('/node_modules/')) {
          continue
        }
        if (isSkippedWasmFallback(pkgPath)) continue
        if (layout === 'isolated' && target.id !== primary.id) continue
        if (!entry.optional && !entry.os && !entry.cpu) continue
        if (!matchesLockEntryForTarget(pkgPath, entry, target)) continue
        if (nodeVersion && entry.engines?.node && !satisfiesNodeEngine(nodeVersion, entry.engines.node)) continue
        queue.push({ pkgPath, entry, target })
      }
    }

    const seenPaths = new Set()
    while (queue.length > 0) {
      const { pkgPath, entry } = queue.shift()
      if (seenPaths.has(pkgPath)) continue
      seenPaths.add(pkgPath)
      const destDir = join(appDir, pkgPath)
      if (existsSync(destDir)) continue
      if (!entry.resolved) {
        throw new Error(`Cannot merge ${pkgPath}: missing resolved tarball URL in package-lock.json`)
      }
      await fetchAndExtractTarball(entry.resolved, entry.integrity, destDir, join(cacheDir, 'tarballs'))
      const extractedManifest = JSON.parse(readFileSync(join(destDir, 'package.json'), 'utf8'))
      if (Array.isArray(extractedManifest.libc) && !extractedManifest.libc.includes('glibc')) {
        rmSync(destDir, { recursive: true, force: true })
        continue
      }
      mergedOptionalPackages.push(pkgPath.replace(/^node_modules\//, ''))

      // Enqueue any transitive dependencies of this merged platform package.
      const deps = { ...extractedManifest.dependencies, ...extractedManifest.optionalDependencies }
      for (const depName of Object.keys(deps)) {
        const depKey = `node_modules/${depName}`
        const depEntry = lockPackages[depKey]
        if (depEntry && !isSkippedWasmFallback(depKey) && !existsSync(join(appDir, depKey))) {
          queue.push({ pkgPath: depKey, entry: depEntry })
        }
      }
    }
  }

  // Remove lockfile artifacts not needed at runtime.
  rmSync(lockFilePath, { force: true })
  rmSync(join(appDir, 'node_modules', '.package-lock.json'), { force: true })

  return { zodOverride, mergedOptionalPackages }
}
