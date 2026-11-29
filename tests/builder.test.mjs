import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { classifyAppNodeModuleFile, pruneAppNodeModules, pruneNodeRuntime } from '../src/prune.mjs'
import { detectPinnedZodVersion, matchesLockEntryForTarget, verifySriIntegrity } from '../src/npm-merge.mjs'
import { PLATFORMS, resolveNodeVersion, resolveTargets, satisfiesNodeEngine } from '../src/platforms.mjs'
import { verifyPortableTree } from '../src/verify-tree.mjs'

test('resolveTargets parses defaults and explicit lists', () => {
  assert.deepEqual(resolveTargets('all').map(t => t.id), ['win-x64', 'linux-x64', 'mac-arm64'])
  assert.deepEqual(resolveTargets('win-x64, mac-arm64').map(t => t.id), ['win-x64', 'mac-arm64'])
  assert.throws(() => resolveTargets('unknown-os'), /Unknown target platform/)
})

test('satisfiesNodeEngine and resolveNodeVersion honor engines.node', async () => {
  assert.equal(satisfiesNodeEngine('v24.22.3', '>=24.9.0'), true)
  assert.equal(satisfiesNodeEngine('v22.23.3', '>=24.9.0'), false)
  assert.equal(satisfiesNodeEngine('v22.23.3', '^22.19.0 || >=24.0.0'), true)

  const fakeFetch = async () => ({
    ok: true,
    json: async () => [
      { version: 'v26.1.0', lts: false },
      { version: 'v24.22.3', lts: 'Krypton' },
      { version: 'v22.23.3', lts: 'Jod' },
    ],
  })
  assert.equal(await resolveNodeVersion('>=24.9.0', fakeFetch), '24.22.3')
})

test('detectPinnedZodVersion picks majority pinned version when duplicates exist', () => {
  const pkgs = {
    'node_modules/zod': { version: '4.6.7' },
    'node_modules/@deepseek-ai/dsh-base': { dependencies: { zod: '4.6.6' } },
    'node_modules/@deepseek-ai/dsh-goal': { dependencies: { zod: '4.6.6' } },
    'node_modules/@deepseek-ai/dsh-goal/node_modules/zod': { version: '4.6.6' },
  }
  assert.equal(detectPinnedZodVersion(pkgs), '4.6.6')
  assert.equal(detectPinnedZodVersion({ 'node_modules/zod': { version: '4.6.6' } }), null)
})

test('matchesLockEntryForTarget filters OS, CPU, and musl on Linux', () => {
  const linux = PLATFORMS['linux-x64']
  const win = PLATFORMS['win-x64']
  assert.equal(matchesLockEntryForTarget('node_modules/@img/sharp-linux-x64', { os: ['linux'], cpu: ['x64'] }, linux), true)
  assert.equal(matchesLockEntryForTarget('node_modules/@img/sharp-linuxmusl-x64', { os: ['linux'], cpu: ['x64'] }, linux), false)
  assert.equal(matchesLockEntryForTarget('node_modules/@img/sharp-win32-x64', { os: ['win32'], cpu: ['x64'] }, win), true)
  assert.equal(matchesLockEntryForTarget('node_modules/@img/sharp-win32-x64', { os: ['win32'], cpu: ['x64'] }, linux), false)
})

test('verifySriIntegrity validates sha512 and throws on corruption', () => {
  const buf = Buffer.from('hello portable')
  const good = `sha512-${createHash('sha512').update(buf).digest('base64')}`
  verifySriIntegrity(buf, good)
  assert.throws(() => verifySriIntegrity(buf, 'sha512-AAAA'), /Integrity mismatch/)
})

test('pruneAppNodeModules removes non-runtime files while preserving runtime and frontend dist', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-prune-app-'))
  try {
    const nm = join(dir, 'node_modules')
    mkdirSync(join(nm, '@deepseek-ai', 'dsh', 'lib'), { recursive: true })
    mkdirSync(join(nm, '@deepseek-ai', 'dsh', 'docs', 'assets'), { recursive: true })
    mkdirSync(join(nm, '@deepseek-ai', 'dsh', 'src'), { recursive: true })
    mkdirSync(join(nm, '@deepseek-ai', 'dsh-web-frontend', 'dist'), { recursive: true })
    mkdirSync(join(nm, '@img', 'sharp-wasm32', 'lib'), { recursive: true })
    mkdirSync(join(nm, 'node-pty', 'prebuilds', 'win32-x64'), { recursive: true })
    mkdirSync(join(nm, 'node-pty', 'prebuilds', 'linux-arm64'), { recursive: true })

    writeFileSync(join(nm, '@deepseek-ai', 'dsh', 'lib', 'bin.js'), 'console.log(1)\n')
    writeFileSync(join(nm, '@deepseek-ai', 'dsh', 'lib', 'bin.js.map'), '{}')
    writeFileSync(join(nm, '@deepseek-ai', 'dsh', 'lib', 'bin.d.ts'), 'export {}\n')
    writeFileSync(join(nm, '@deepseek-ai', 'dsh', 'src', 'bin.ts'), 'export {}\n')
    writeFileSync(join(nm, '@deepseek-ai', 'dsh', 'docs', 'assets', 'img.png'), 'png')
    writeFileSync(join(nm, '@deepseek-ai', 'dsh', 'README.md'), '# hi\n')
    writeFileSync(join(nm, '@deepseek-ai', 'dsh-web-frontend', 'dist', 'index.js'), 'ok')
    writeFileSync(join(nm, '@img', 'sharp-wasm32', 'lib', 'wasm.js'), 'wasm')
    writeFileSync(join(nm, 'node-pty', 'prebuilds', 'win32-x64', 'conpty.node'), 'bin')
    writeFileSync(join(nm, 'node-pty', 'prebuilds', 'win32-x64', 'conpty.pdb'), 'pdb')
    writeFileSync(join(nm, 'node-pty', 'prebuilds', 'linux-arm64', 'pty.node'), 'arm')

    const res = pruneAppNodeModules(nm, new Set(['win32-x64', 'linux-x64', 'darwin-arm64']))
    assert.ok(res.removedFiles >= 7)
    assert.equal(existsSync(join(nm, '@deepseek-ai', 'dsh', 'lib', 'bin.js')), true)
    assert.equal(existsSync(join(nm, '@deepseek-ai', 'dsh-web-frontend', 'dist', 'index.js')), true)
    assert.equal(existsSync(join(nm, 'node-pty', 'prebuilds', 'win32-x64', 'conpty.node')), true)
    assert.equal(existsSync(join(nm, 'node-pty', 'prebuilds', 'win32-x64', 'conpty.pdb')), false)
    assert.equal(existsSync(join(nm, 'node-pty', 'prebuilds', 'linux-arm64')), false)
    assert.equal(existsSync(join(nm, '@img', 'sharp-wasm32')), false)
    assert.equal(existsSync(join(nm, '@deepseek-ai', 'dsh', 'docs')), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('pruneNodeRuntime keeps npm when withNpm is true and strips npm/corepack/docs when false', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-prune-node-'))
  try {
    mkdirSync(join(dir, 'bin'), { recursive: true })
    mkdirSync(join(dir, 'lib', 'node_modules', 'npm'), { recursive: true })
    mkdirSync(join(dir, 'lib', 'node_modules', 'corepack'), { recursive: true })
    writeFileSync(join(dir, 'bin', 'node'), 'elf')
    writeFileSync(join(dir, 'bin', 'npm'), 'sh')
    writeFileSync(join(dir, 'lib', 'node_modules', 'npm', 'index.js'), 'npm')
    writeFileSync(join(dir, 'lib', 'node_modules', 'corepack', 'index.js'), 'cp')
    writeFileSync(join(dir, 'CHANGELOG.md'), 'log')

    pruneNodeRuntime(dir, { withNpm: true })
    assert.equal(existsSync(join(dir, 'bin', 'npm')), true)
    assert.equal(existsSync(join(dir, 'lib', 'node_modules', 'npm', 'index.js')), true)
    assert.equal(existsSync(join(dir, 'lib', 'node_modules', 'corepack')), false)
    assert.equal(existsSync(join(dir, 'CHANGELOG.md')), false)

    pruneNodeRuntime(dir, { withNpm: false })
    assert.equal(existsSync(join(dir, 'bin', 'node')), true)
    assert.equal(existsSync(join(dir, 'bin', 'npm')), false)
    assert.equal(existsSync(join(dir, 'lib', 'node_modules', 'npm')), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('verifyPortableTree rejects llm/, data/, bad .cmd endings, and case collisions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-verify-'))
  try {
    mkdirSync(join(dir, 'win-x64', 'node'), { recursive: true })
    mkdirSync(join(dir, 'app', 'node_modules', '@deepseek-ai', 'dsh', 'lib'), { recursive: true })
    mkdirSync(join(dir, 'tools'), { recursive: true })
    writeFileSync(join(dir, 'win-x64', 'node', 'node.exe'), 'exe')
    writeFileSync(join(dir, 'app', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'), 'js')
    for (const tool of ['launch.sh', 'doctor.sh', 'portable-doctor.mjs', 'relink.mjs', 'tee.mjs']) {
      writeFileSync(join(dir, 'tools', tool), 'ok\n')
    }
    writeFileSync(join(dir, 'dsh.cmd'), '@echo off\r\nchcp 65001 >nul\r\n')

    const okRes = verifyPortableTree(dir, [PLATFORMS['win-x64']], 'shared')
    assert.equal(okRes.ok, true, okRes.errors.join('\n'))

    mkdirSync(join(dir, 'llm'), { recursive: true })
    writeFileSync(join(dir, 'dsh.cmd'), '@echo off\necho hi\n')
    const badRes = verifyPortableTree(dir, [PLATFORMS['win-x64']], 'shared')
    assert.equal(badRes.ok, false)
    assert.ok(badRes.errors.some(e => e.includes('llm/')))
    assert.ok(badRes.errors.some(e => e.includes('CRLF')))
    assert.ok(badRes.errors.some(e => e.includes('chcp 65001')))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('classifyAppNodeModuleFile keeps runtime JS intact', () => {
  assert.equal(classifyAppNodeModuleFile('@deepseek-ai/dsh/lib/bin.js', new Set()), null)
  assert.equal(classifyAppNodeModuleFile('zod/v4/core/schemas.js', new Set()), null)
  assert.equal(classifyAppNodeModuleFile('openai/src/index.ts', new Set()), 'raw-ts')
})
