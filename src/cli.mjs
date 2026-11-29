/**
 * Unofficial cross-platform portable builder CLI for DeepSeek Harness.
 *
 * Usage:
 *   node src/cli.mjs --dest <dir> [options]
 *
 * @module src/cli
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { packArchive, writeManifest } from './manifest.mjs'
import { installDshApp, resolveDshMetadata } from './npm-merge.mjs'
import { hostPlatformId, resolveNodeVersion, resolveTargets, satisfiesNodeEngine } from './platforms.mjs'
import { measureTree, pruneAppNodeModules, pruneNodeRuntime } from './prune.mjs'
import { verifyPortableTree } from './verify-tree.mjs'

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const RUNTIME_SRC = join(REPO_ROOT, 'runtime')

function printHelp() {
  console.log(`dsh-portable — unofficial cross-platform portable builder for DeepSeek Harness

Usage:
  node src/cli.mjs --dest <dir> [options]

Options:
  --dest <dir>           Output build directory (required)
  --out <path>           Output archive path (.tar.gz or .zip); defaults to <dest>/../dsh-portable-<ver>.tar.gz
  --dsh-version <ver>    @deepseek-ai/dsh version or npm dist-tag (default: latest)
  --node-version <ver>   Node.js version (default: latest LTS matching engines.node)
  --targets <list>       Comma-separated: win-x64,linux-x64,mac-arm64 (default: all)
  --layout <mode>        shared (1 app/node_modules for all OSes, default) or isolated (<plat>/app)
  --no-npm               Strip npm/npx from each <plat>/node (default: keep npm; --no-npm saves ~36 MiB)
  --no-pack              Build directory tree without creating archive
  --smoke                Run live CLI/doctor smoke checks using the bundled host Node binary
  --cache <dir>          Cache directory for Node archives & npm tarballs
  -h, --help             Show this help
`)
}

/** Download and SHA-256 verify Node.js runtime archive, then extract into `<targetDir>/node`. */
async function installNodeRuntime(target, nodeVersion, shaSumsText, cacheDir, workDir, targetDir, withNpm) {
  const nodeDir = join(targetDir, 'node')
  const nodeBin = join(nodeDir, target.nodeBinRel)
  if (existsSync(nodeBin)) {
    console.log(`  node ${target.id}: already present, skipping download`)
    return { removedFiles: 0, removedBytes: 0 }
  }

  const archiveName = `node-v${nodeVersion}-${target.nodeDist}.${target.nodeArchiveExt}`
  const expectedLine = shaSumsText.split('\n').find(line => line.trim().endsWith(`  ${archiveName}`))
  if (!expectedLine) {
    throw new Error(`Checksum for ${archiveName} not found in SHASUMS256.txt for Node v${nodeVersion}`)
  }
  const expectedSha = expectedLine.trim().split(/\s+/)[0]

  const nodeCacheDir = join(cacheDir, 'node')
  mkdirSync(nodeCacheDir, { recursive: true })
  const archivePath = join(nodeCacheDir, archiveName)

  let verified = false
  if (existsSync(archivePath)) {
    const actual = createHash('sha256').update(readFileSync(archivePath)).digest('hex')
    verified = actual === expectedSha
  }
  if (!verified) {
    const url = `https://nodejs.org/dist/v${nodeVersion}/${archiveName}`
    console.log(`  downloading ${url}`)
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Failed to download ${url}: ${res.status} ${res.statusText}`)
    const bytes = Buffer.from(await res.arrayBuffer())
    const actual = createHash('sha256').update(bytes).digest('hex')
    if (actual !== expectedSha) {
      throw new Error(`SHA-256 mismatch for ${archiveName}: expected ${expectedSha}, got ${actual}`)
    }
    writeFileSync(archivePath, bytes)
  }

  const extractDir = join(workDir, `node-${target.id}`)
  mkdirSync(extractDir, { recursive: true })
  if (target.nodeArchiveExt === 'zip' && process.platform !== 'win32') {
    const unzip = spawnSync('unzip', ['-q', archivePath, '-d', extractDir], { encoding: 'utf8' })
    if (unzip.status !== 0) throw new Error(`unzip failed for ${archiveName}: ${unzip.stderr ?? unzip.status}`)
  } else {
    const tarExcludes = target.npmOs !== 'win32'
      ? [
          '--exclude=*/bin/npm',
          '--exclude=*/bin/npx',
          '--exclude=*/bin/corepack',
          '--exclude=*/include',
          '--exclude=*/share/doc',
          '--exclude=*/share/man',
          ...(withNpm ? [] : ['--exclude=*/lib/node_modules']),
        ]
      : []
    const tar = spawnSync('tar', ['-xf', archivePath, '-C', extractDir, ...tarExcludes], { encoding: 'utf8' })
    if (tar.status !== 0) throw new Error(`tar -xf failed for ${archiveName}: ${tar.stderr ?? tar.status}`)
  }

  const innerEntries = readdirSync(extractDir)
  if (innerEntries.length !== 1) {
    throw new Error(`Unexpected Node archive root entries in ${archiveName}: ${innerEntries.join(', ')}`)
  }
  rmSync(nodeDir, { recursive: true, force: true })
  mkdirSync(targetDir, { recursive: true })
  const srcRoot = join(extractDir, innerEntries[0])
  try {
    renameSync(srcRoot, nodeDir)
  } catch {
    cpSync(srcRoot, nodeDir, { recursive: true, dereference: false })
  }

  const pruneResult = pruneNodeRuntime(nodeDir, { withNpm })

  // In official POSIX Node tarballs, bin/npm and bin/npx are symlinks to ../lib/node_modules/npm/bin/...
  // exFAT cannot store symlinks, so replace them with plain POSIX sh wrappers when --with-npm is enabled.
  if (withNpm && target.npmOs !== 'win32') {
    for (const [binName, cliRel] of [['npm', '../lib/node_modules/npm/bin/npm-cli.js'], ['npx', '../lib/node_modules/npm/bin/npx-cli.js']]) {
      const binPath = join(nodeDir, 'bin', binName)
      try {
        if (lstatSync(binPath).isSymbolicLink()) unlinkSync(binPath)
      } catch {
        // Missing bin entry is fine.
      }
      if (existsSync(join(nodeDir, 'lib', 'node_modules', 'npm'))) {
        writeFileSync(
          binPath,
          `#!/bin/sh\nbasedir=$(dirname "$0")\nexec "$basedir/node" "$basedir/${cliRel}" "$@"\n`,
          'utf8',
        )
        chmodSync(binPath, 0o755)
      }
    }
  }

  return pruneResult
}

/** Copy runtime launchers/tools/docs into `dest`, normalizing CRLF for `.cmd` and LF for POSIX scripts. */
function copyRuntimeFiles(dest) {
  mkdirSync(join(dest, 'tools'), { recursive: true })
  const rootFiles = ['README.md', 'dsh.sh', 'dsh.command', 'dsh.cmd', 'dsh-doctor.sh', 'dsh-doctor.command', 'dsh-doctor.cmd']
  for (const file of rootFiles) {
    const src = join(RUNTIME_SRC, file)
    const dst = join(dest, file)
    if (file.endsWith('.cmd')) {
      const crlf = readFileSync(src, 'utf8').replaceAll('\r\n', '\n').replaceAll('\n', '\r\n')
      writeFileSync(dst, crlf, 'utf8')
    } else if (file.endsWith('.sh') || file.endsWith('.command') || file.endsWith('.md')) {
      const lf = readFileSync(src, 'utf8').replaceAll('\r\n', '\n')
      writeFileSync(dst, lf, 'utf8')
      if (process.platform !== 'win32' && (file.endsWith('.sh') || file.endsWith('.command'))) {
        chmodSync(dst, 0o755)
      }
    } else {
      cpSync(src, dst)
    }
  }
  for (const file of readdirSync(join(RUNTIME_SRC, 'tools'))) {
    const src = join(RUNTIME_SRC, 'tools', file)
    const dst = join(dest, 'tools', file)
    const lf = readFileSync(src, 'utf8').replaceAll('\r\n', '\n')
    writeFileSync(dst, lf, 'utf8')
    if (process.platform !== 'win32' && file.endsWith('.sh')) {
      chmodSync(dst, 0o755)
    }
  }
}

/** Execute live smoke checks against the built host platform runtime (`--version`, `web --dump-config`, `dsh-doctor`). */
function runHostSmoke(dest, targets, layout) {
  const hostId = hostPlatformId()
  const hostTarget = targets.find(t => t.id === hostId)
  if (!hostTarget) {
    console.log(`smoke: host platform ${hostId ?? process.platform} is not in built targets; skipping live exec`)
    return
  }
  const nodeBin = join(dest, hostTarget.id, 'node', hostTarget.nodeBinRel)
  const appRoot = layout === 'shared' ? join(dest, 'app') : join(dest, hostTarget.id, 'app')
  const binJs = join(appRoot, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  const tmpHome = mkdtempSync(join(tmpdir(), 'dsh-portable-smoke-'))
  try {
    const env = { ...process.env, DSH_HOME: join(tmpHome, 'home'), DSH_CACHE_HOME: join(tmpHome, 'cache') }
    const ver = spawnSync(nodeBin, [binJs, '--version'], { env, encoding: 'utf8' })
    if (ver.status !== 0) throw new Error(`dsh --version failed: ${ver.stderr}\n${ver.stdout}`)
    console.log(`  smoke dsh --version: ${ver.stdout.trim()}`)

    const dump = spawnSync(nodeBin, [binJs, 'web', '--dump-config'], { env, encoding: 'utf8' })
    if (dump.status !== 0) throw new Error(`dsh web --dump-config failed: ${dump.stderr}\n${dump.stdout}`)
    console.log(`  smoke dsh web --dump-config: OK (${dump.stdout.length} chars)`)

    const doc = spawnSync(nodeBin, [join(dest, 'tools', 'portable-doctor.mjs'), '--json', '--deep'], { env, encoding: 'utf8' })
    if (doc.status !== 0) throw new Error(`portable-doctor --deep failed: ${doc.stderr}\n${doc.stdout}`)
    console.log('  smoke portable-doctor --deep: OK')
  } finally {
    rmSync(tmpHome, { recursive: true, force: true })
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      dest: { type: 'string' },
      out: { type: 'string' },
      'dsh-version': { type: 'string', default: 'latest' },
      'node-version': { type: 'string' },
      targets: { type: 'string', default: 'all' },
      layout: { type: 'string', default: 'shared' },
      'with-npm': { type: 'boolean', default: true },
      'no-npm': { type: 'boolean', default: false },
      'no-pack': { type: 'boolean', default: false },
      smoke: { type: 'boolean', default: false },
      cache: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: false,
  })

  if (values.help || !values.dest) {
    printHelp()
    process.exit(values.help ? 0 : 2)
  }
  if (values.layout !== 'shared' && values.layout !== 'isolated') {
    throw new Error(`--layout must be "shared" or "isolated", got "${values.layout}"`)
  }

  const withNpm = values['no-npm'] ? false : values['with-npm']
  const dest = resolve(values.dest)
  const targets = resolveTargets(values.targets)
  const cacheDir = resolve(values.cache ?? join(homedir(), '.cache', 'dsh-portable-builder'))
  const workDir = mkdtempSync(join(tmpdir(), 'dsh-portable-build-'))

  try {
    console.log('== 1. Resolving @deepseek-ai/dsh & Node.js versions ==')
    const dshMeta = await resolveDshMetadata(values['dsh-version'])
    const nodeVersion = values['node-version']
      ? values['node-version'].replace(/^v/, '')
      : await resolveNodeVersion(dshMeta.enginesNode)
    if (dshMeta.enginesNode && !satisfiesNodeEngine(nodeVersion, dshMeta.enginesNode)) {
      throw new Error(`Node v${nodeVersion} does not satisfy @deepseek-ai/dsh@${dshMeta.version} engines.node="${dshMeta.enginesNode}"`)
    }
    console.log(`  dsh: ${dshMeta.version} (engines.node: ${dshMeta.enginesNode ?? 'any'})`)
    console.log(`  node: v${nodeVersion}`)
    console.log(`  targets: ${targets.map(t => t.id).join(', ')} (layout: ${values.layout}, withNpm: ${withNpm})`)

    console.log('\n== 2. Installing Node.js runtimes ==')
    const shasumRes = await fetch(`https://nodejs.org/dist/v${nodeVersion}/SHASUMS256.txt`)
    if (!shasumRes.ok) throw new Error(`Failed to fetch SHASUMS256.txt for Node v${nodeVersion}`)
    const shaSumsText = await shasumRes.text()
    for (const target of targets) {
      const nodePrune = await installNodeRuntime(target, nodeVersion, shaSumsText, cacheDir, workDir, join(dest, target.id), withNpm)
      console.log(`  ${target.id}/node ready (pruned ${nodePrune.removedFiles} files, ${Math.round(nodePrune.removedBytes / 1024 / 1024)} MiB)`)
    }

    console.log('\n== 3. Installing & pruning @deepseek-ai/dsh ==')
    const keptPrebuilds = new Set(targets.map(t => t.prebuildSubdir))
    if (values.layout === 'shared') {
      const appDir = join(dest, 'app')
      const installStats = await installDshApp({
        appDir, dshVersion: dshMeta.version, nodeVersion, targets, layout: 'shared', cacheDir, workDir,
      })
      console.log(`  zod override: ${installStats.zodOverride ?? 'none needed'}`)
      if (installStats.mergedOptionalPackages.length > 0) {
        console.log(`  merged platform packages (${installStats.mergedOptionalPackages.length}): ${installStats.mergedOptionalPackages.join(', ')}`)
      }
      const before = measureTree(join(appDir, 'node_modules'))
      const pruned = pruneAppNodeModules(join(appDir, 'node_modules'), keptPrebuilds)
      const after = measureTree(join(appDir, 'node_modules'))
      console.log(`  pruned app/node_modules: ${before.files} -> ${after.files} files, ${Math.round(before.bytes / 1024 / 1024)} -> ${Math.round(after.bytes / 1024 / 1024)} MiB (removed ${Math.round(pruned.removedBytes / 1024 / 1024)} MiB)`)
    } else {
      for (const target of targets) {
        const appDir = join(dest, target.id, 'app')
        const installStats = await installDshApp({
          appDir, dshVersion: dshMeta.version, nodeVersion, targets: [target], layout: 'isolated', cacheDir, workDir,
        })
        const before = measureTree(join(appDir, 'node_modules'))
        const pruned = pruneAppNodeModules(join(appDir, 'node_modules'), new Set([target.prebuildSubdir]))
        const after = measureTree(join(appDir, 'node_modules'))
        console.log(`  ${target.id}/app/node_modules (zod=${installStats.zodOverride ?? 'none'}): ${before.files} -> ${after.files} files, ${Math.round(before.bytes / 1024 / 1024)} -> ${Math.round(after.bytes / 1024 / 1024)} MiB (removed ${Math.round(pruned.removedBytes / 1024 / 1024)} MiB)`)
      }
    }

    console.log('\n== 4. Copying launchers, tools & generating MANIFEST.txt ==')
    copyRuntimeFiles(dest)
    writeManifest({
      root: dest,
      dshVersion: dshMeta.version,
      nodeVersion,
      targets,
      layout: values.layout,
      withNpm,
    })

    console.log('\n== 5. Verifying portable tree gates ==')
    const check = verifyPortableTree(dest, targets, values.layout)
    if (!check.ok) {
      throw new Error(`Portable verification failed:\n- ${check.errors.join('\n- ')}`)
    }
    console.log('  all portable gates passed (0 symlinks, 0 case collisions, CRLF .cmd, no llm/)')

    if (values.smoke) {
      console.log('\n== 6. Running live host smoke checks ==')
      runHostSmoke(dest, targets, values.layout)
    }

    if (!values['no-pack']) {
      console.log('\n== 7. Packing archive ==')
      const defaultOut = join(dirname(dest), `dsh-portable-${dshMeta.version}.tar.gz`)
      const outPath = resolve(values.out ?? defaultOut)
      const packed = await packArchive(dest, outPath)
      console.log(`  packed: ${packed.archivePath} (${Math.round(packed.bytes / 1024 / 1024)} MiB) sha256=${packed.sha256}`)
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error(`build failed: ${err?.stack ?? err}`)
  process.exit(1)
})
