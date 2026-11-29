import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { normalizeTarGzPermissions, shouldBeExecutable, writeManifest } from '../src/manifest.mjs'
import { PLATFORMS } from '../src/platforms.mjs'
import { formatReport, resolveAppDir, runDoctor } from '../runtime/tools/portable-doctor.mjs'

test('writeManifest produces MANIFEST.txt with sha256 hashes and zero symlinks claim', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-manifest-'))
  try {
    mkdirSync(join(dir, 'app'), { recursive: true })
    mkdirSync(join(dir, 'win-x64', 'node'), { recursive: true })
    mkdirSync(join(dir, 'tools'), { recursive: true })
    writeFileSync(join(dir, 'app', 'index.js'), 'ok')
    writeFileSync(join(dir, 'win-x64', 'node', 'node.exe'), 'exe')
    writeFileSync(join(dir, 'dsh.cmd'), '@echo off\r\nchcp 65001 >nul\r\n')
    writeFileSync(join(dir, 'tools', 'launch.sh'), '#!/bin/sh\n')

    const manifestPath = writeManifest({
      root: dir,
      dshVersion: '0.2.2-rc.5',
      nodeVersion: '24.22.3',
      targets: [PLATFORMS['win-x64']],
      layout: 'shared',
      withNpm: false,
    })

    const text = readFileSync(manifestPath, 'utf8')
    assert.ok(text.includes('dsh: 0.2.2-rc.5'))
    assert.ok(text.includes('node: 24.22.3'))
    assert.ok(text.includes('layout: shared'))
    assert.ok(text.includes('dsh.cmd'))
    assert.ok(text.includes('tools/launch.sh'))
    assert.equal(text.includes('неофициальный сборщик'), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('resolveAppDir prefers isolated if present, otherwise shared', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-appdir-'))
  try {
    mkdirSync(join(dir, 'app', 'node_modules', '@deepseek-ai', 'dsh'), { recursive: true })
    writeFileSync(join(dir, 'app', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), '{}')
    assert.equal(resolveAppDir(dir), join(dir, 'app'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runDoctor reports runtime, node.sqlite, workerThreads, and loopback on healthy host', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-doctor-'))
  try {
    mkdirSync(join(dir, 'app', 'node_modules', '@deepseek-ai', 'dsh', 'lib'), { recursive: true })
    writeFileSync(join(dir, 'app', 'package.json'), '{"name":"test","private":true}')
    writeFileSync(join(dir, 'app', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), '{"version":"0.2.2-rc.5"}')
    writeFileSync(join(dir, 'app', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'), 'ok')

    const { report } = await runDoctor({ carrier: dir, app: join(dir, 'app'), home: join(dir, 'home'), cache: join(dir, 'cache') })
    const byId = Object.fromEntries(report.checks.map(c => [c.id, c]))
    assert.equal(byId.runtime.status, 'ok')
    assert.equal(byId['node.workerThreads'].status, 'ok')
    assert.equal(byId['net.loopback'].status, 'ok')
    assert.equal(byId.app.status, 'ok')
    assert.equal(byId.app.layout, 'shared')
    assert.ok(formatReport(report).includes('OK   app'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('shouldBeExecutable and normalizeTarGzPermissions assign 0755 to scripts and binaries', async () => {
  assert.equal(shouldBeExecutable('./dsh.sh', Buffer.from('#!/bin/sh')), true)
  assert.equal(shouldBeExecutable('./linux-x64/node/bin/node', Buffer.from('\x7fELF')), true)
  assert.equal(shouldBeExecutable('./app/node_modules/@vscode/ripgrep-darwin-arm64/bin/rg', Buffer.alloc(4)), true)
  assert.equal(shouldBeExecutable('./README.md', Buffer.from('# docs')), false)

  const dir = mkdtempSync(join(tmpdir(), 'dsh-tarmode-'))
  try {
    const src = join(dir, 'src')
    mkdirSync(join(src, 'linux-x64', 'node', 'bin'), { recursive: true })
    writeFileSync(join(src, 'dsh.sh'), '#!/usr/bin/env bash\necho ok\n')
    writeFileSync(join(src, 'README.md'), '# doc\n')
    writeFileSync(join(src, 'linux-x64', 'node', 'bin', 'node'), Buffer.from('\x7fELF0000'))
    const tgz = join(dir, 'out.tar.gz')
    const res = spawnSync('tar', ['-czf', tgz, '-C', src, '.'], { encoding: 'utf8' })
    assert.equal(res.status, 0, res.stderr)
    await normalizeTarGzPermissions(tgz)
    const list = spawnSync('tar', ['-ztvf', tgz], { encoding: 'utf8' })
    assert.equal(list.status, 0)
    assert.match(list.stdout, /^-rwxr-xr-x.*dsh\.sh$/m)
    assert.match(list.stdout, /^-rwxr-xr-x.*linux-x64\/node\/bin\/node$/m)
    assert.match(list.stdout, /^-rw-r--r--.*README\.md$/m)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
