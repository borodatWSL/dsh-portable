/**
 * Deterministic post-install pruner for portable DSH bundles.
 * Removes non-runtime files (source maps, TypeScript sources/declarations,
 * tests, docs, debug symbols, C/C++ sources, unused sharp wasm32 fallback,
 * foreign node-pty prebuilds, and optional npm/corepack/docs in Node runtimes)
 * while preserving 100% of executable JS, native addons, and assets.
 *
 * @module src/prune
 */

import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, posix } from 'node:path'

/** Package subtrees kept untouched even if filenames resemble docs/tests/ts. */
const PROTECTED_PREFIXES = [
  '@deepseek-ai/dsh-web-frontend/dist/',
]

/**
 * Determine whether a file relative to `app/node_modules/` is safe to prune.
 * @param relPosix - forward-slash path relative to `app/node_modules/`.
 * @param keptPrebuildSubdirs - Set of allowed `node-pty` platform dirs (e.g. `win32-x64`, `linux-x64`, `darwin-arm64`).
 * @returns category name if prunable, or `null` to keep.
 */
export function classifyAppNodeModuleFile(relPosix, keptPrebuildSubdirs) {
  for (const prefix of PROTECTED_PREFIXES) {
    if (relPosix.startsWith(prefix)) return null
  }

  const lower = relPosix.toLowerCase()
  const parts = relPosix.split('/')
  const pkgName = parts[0].startsWith('@') ? `${parts[0]}/${parts[1] ?? ''}` : parts[0]
  const inPkgRel = parts[0].startsWith('@') ? parts.slice(2).join('/') : parts.slice(1).join('/')
  const inPkgLower = inPkgRel.toLowerCase()

  // Optional fallback WASM for sharp: native @img/sharp-libvips-* is installed per target.
  if (pkgName === '@img/sharp-wasm32' || pkgName === '@img/sharp-webcontainers-wasm32' || pkgName === '@img/sharp-freebsd-wasm32') {
    return 'sharp-wasm32'
  }

  // Foreign or duplicate files inside node-pty (keep only target prebuilds & runtime JS).
  if (pkgName === 'node-pty') {
    if (inPkgLower.endsWith('.pdb') || inPkgLower.endsWith('.lib') || inPkgLower.endsWith('.exp') || inPkgLower.endsWith('.ipdb') || inPkgLower.endsWith('.iobj')) {
      return 'native-debug'
    }
    if (inPkgLower.startsWith('prebuilds/')) {
      const sub = inPkgRel.split('/')[1]
      if (sub && !keptPrebuildSubdirs.has(sub)) return 'foreign-prebuild'
    }
    if (inPkgLower.startsWith('third_party/') || inPkgLower.startsWith('src/') || inPkgLower.startsWith('deps/')) {
      return 'native-build-src'
    }
  }

  // Source maps & TypeScript declarations / sources (never executed at runtime).
  if (lower.endsWith('.map')) return 'source-map'
  if (lower.endsWith('.d.ts') || lower.endsWith('.d.mts') || lower.endsWith('.d.cts')) return 'type-defs'
  if (lower.endsWith('.ts') || lower.endsWith('.mts') || lower.endsWith('.cts') || lower.endsWith('.tsx')) {
    return 'raw-ts'
  }
  if (lower.endsWith('.tsbuildinfo')) return 'tsbuildinfo'

  // Native compilation / debug artifacts.
  if (
    lower.endsWith('.pdb') || lower.endsWith('.lib') || lower.endsWith('.a') || lower.endsWith('.o')
    || lower.endsWith('.cc') || lower.endsWith('.cpp') || lower.endsWith('.c')
    || lower.endsWith('.h') || lower.endsWith('.hpp') || lower.endsWith('.gyp') || lower.endsWith('.gypi')
  ) {
    return 'native-build-src'
  }

  // Top-level package docs/tests/src folders inside any package (keep locale/assets/lib/dist).
  const firstSegLower = inPkgRel.split('/')[0]?.toLowerCase() ?? ''
  if (firstSegLower === 'docs' || firstSegLower === 'doc' || firstSegLower === '__tests__' || firstSegLower === 'test' || firstSegLower === 'tests') {
    return firstSegLower.startsWith('doc') ? 'docs' : 'tests'
  }
  if (firstSegLower === 'src') {
    // Only drop package `src/` when `lib/` or `dist/` exists, or when it contains TS/C++ sources (already handled above for .ts/.cc).
    // Checking `.ts` / `.cc` above keeps any pure-JS package that ships runtime JS in `src/` (like older packages), while removing src/*.png etc. only when safe.
    if (lower.endsWith('.md') || lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'docs'
  }

  if (
    inPkgLower.includes('/test/') || inPkgLower.includes('/tests/') || inPkgLower.includes('/__tests__/')
    || lower.endsWith('.test.js') || lower.endsWith('.test.cjs') || lower.endsWith('.test.mjs')
    || lower.endsWith('.spec.js') || lower.endsWith('.spec.cjs') || lower.endsWith('.spec.mjs')
  ) {
    return 'tests'
  }

  if (
    lower.endsWith('.md') || lower.endsWith('.markdown')
    || posix.basename(lower) === 'readme.i18n.yaml'
    || posix.basename(lower) === 'changelog' || posix.basename(lower) === 'authors'
  ) {
    return 'docs'
  }

  return null
}

/**
 * Recursively remove empty directories bottom-up.
 * @param dir - root directory to clean.
 */
function removeEmptyDirs(dir) {
  if (!existsSync(dir)) return false
  let entries = readdirSync(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.isDirectory()) {
      removeEmptyDirs(join(dir, entry.name))
    }
  }
  entries = readdirSync(dir)
  if (entries.length === 0) {
    rmSync(dir, { recursive: true, force: true })
    return true
  }
  return false
}

/**
 * Prune non-runtime files from an `app/node_modules` directory.
 * @param nodeModulesDir - path to `app/node_modules`.
 * @param keptPrebuildSubdirs - Set of allowed `node-pty` platform subdirs.
 * @returns pruning summary `{ removedFiles, removedBytes, byCategory }`.
 */
export function pruneAppNodeModules(nodeModulesDir, keptPrebuildSubdirs) {
  const byCategory = {}
  let removedFiles = 0
  let removedBytes = 0

  if (!existsSync(nodeModulesDir)) {
    return { removedFiles, removedBytes, byCategory }
  }

  const walk = (dir, prefix) => {
    const entries = readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = join(dir, entry.name)
      const relPosix = prefix === '' ? entry.name : `${prefix}/${entry.name}`

      if (entry.isDirectory()) {
        // Fast-path removal of entire directories when unconditionally prunable.
        const parts = relPosix.split('/')
        const isRootPkg = (parts[0].startsWith('@') && parts.length === 2) || (!parts[0].startsWith('@') && parts.length === 1)
        const inPkgParts = parts[0].startsWith('@') ? parts.slice(2) : parts.slice(1)
        const pkgName = parts[0].startsWith('@') ? `${parts[0]}/${parts[1] ?? ''}` : parts[0]

        if (isRootPkg && (pkgName === '@img/sharp-wasm32' || pkgName === '@img/sharp-webcontainers-wasm32' || pkgName === '@img/sharp-freebsd-wasm32')) {
          const stats = measureTree(fullPath)
          rmSync(fullPath, { recursive: true, force: true })
          record('sharp-wasm32', stats.files, stats.bytes)
          continue
        }
        if (pkgName === 'node-pty' && inPkgParts.length === 2 && inPkgParts[0].toLowerCase() === 'prebuilds') {
          if (!keptPrebuildSubdirs.has(entry.name)) {
            const stats = measureTree(fullPath)
            rmSync(fullPath, { recursive: true, force: true })
            record('foreign-prebuild', stats.files, stats.bytes)
            continue
          }
        }
        if (pkgName === 'node-pty' && inPkgParts.length === 1 && inPkgParts[0].toLowerCase() === 'third_party') {
          const stats = measureTree(fullPath)
          rmSync(fullPath, { recursive: true, force: true })
          record('native-build-src', stats.files, stats.bytes)
          continue
        }
        walk(fullPath, relPosix)
        continue
      }

      if (!entry.isFile()) continue
      const category = classifyAppNodeModuleFile(relPosix, keptPrebuildSubdirs)
      if (category !== null) {
        const size = statSync(fullPath).size
        rmSync(fullPath, { force: true })
        record(category, 1, size)
      }
    }
  }

  function record(category, files, bytes) {
    removedFiles += files
    removedBytes += bytes
    if (!byCategory[category]) byCategory[category] = { files: 0, bytes: 0 }
    byCategory[category].files += files
    byCategory[category].bytes += bytes
  }

  walk(nodeModulesDir, '')
  removeEmptyDirs(nodeModulesDir)
  // Top-level node_modules should remain even if empty (it won't be).
  return { removedFiles, removedBytes, byCategory }
}

/**
 * Prune non-runtime files from an extracted Node.js runtime directory (`<plat>/node`).
 * Always removes `include/`, `share/doc/`, `share/man/`, `corepack`, and root docs (`CHANGELOG.md`, `README.md`).
 * When `withNpm` is false (default), also removes `npm`/`npx` and `node_modules/npm`.
 * @param nodeDir - path to extracted Node runtime directory.
 * @param options - `{ withNpm?: boolean }`.
 * @returns pruning summary `{ removedFiles, removedBytes }`.
 */
export function pruneNodeRuntime(nodeDir, options = {}) {
  const withNpm = options.withNpm === true
  const targets = [
    join(nodeDir, 'include'),
    join(nodeDir, 'share', 'doc'),
    join(nodeDir, 'share', 'man'),
    join(nodeDir, 'CHANGELOG.md'),
    join(nodeDir, 'README.md'),
    join(nodeDir, 'install_tools.bat'),
    join(nodeDir, 'nodevars.bat'),
    // Corepack is never used by DSH.
    join(nodeDir, 'bin', 'corepack'),
    join(nodeDir, 'lib', 'node_modules', 'corepack'),
    join(nodeDir, 'corepack'),
    join(nodeDir, 'corepack.cmd'),
    join(nodeDir, 'node_modules', 'corepack'),
  ]

  if (!withNpm) {
    targets.push(
      join(nodeDir, 'bin', 'npm'),
      join(nodeDir, 'bin', 'npx'),
      join(nodeDir, 'lib', 'node_modules', 'npm'),
      join(nodeDir, 'npm'),
      join(nodeDir, 'npx'),
      join(nodeDir, 'npm.cmd'),
      join(nodeDir, 'npx.cmd'),
      join(nodeDir, 'npm.ps1'),
      join(nodeDir, 'npx.ps1'),
      join(nodeDir, 'node_modules', 'npm'),
    )
  }

  let removedFiles = 0
  let removedBytes = 0
  for (const target of targets) {
    if (!existsSync(target)) continue
    const stats = measureTree(target)
    rmSync(target, { recursive: true, force: true })
    removedFiles += stats.files
    removedBytes += stats.bytes
  }
  removeEmptyDirs(join(nodeDir, 'share'))
  return { removedFiles, removedBytes }
}

/** Measure total files and bytes under a file or directory. */
export function measureTree(target) {
  let files = 0
  let bytes = 0
  if (!existsSync(target)) return { files, bytes }
  const st = statSync(target)
  if (!st.isDirectory()) return { files: 1, bytes: st.size }
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name)
      if (entry.isDirectory()) walk(p)
      else if (entry.isFile()) {
        files += 1
        bytes += statSync(p).size
      }
    }
  }
  walk(target)
  return { files, bytes }
}
