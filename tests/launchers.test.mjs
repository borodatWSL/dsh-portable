import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { zstdCompressSync } from 'node:zlib'
import { planRelink, applyRelink, projectKey } from '../runtime/tools/relink.mjs'
import { verifyCmdFiles } from '../src/verify-tree.mjs'

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const RUNTIME_DIR = join(REPO_ROOT, 'runtime')

test('runtime .cmd files have CRLF and chcp 65001', () => {
  const errors = verifyCmdFiles(RUNTIME_DIR)
  assert.deepEqual(errors, [])
})

test('runtime files contain no stray credentials, offline scripts, or old version notes', () => {
  for (const rel of ['README.md', 'dsh.sh', 'dsh.command', 'dsh.cmd', 'tools/launch.sh', 'tools/portable-doctor.mjs']) {
    const content = readFileSync(join(RUNTIME_DIR, rel), 'utf8')
    assert.equal(content.includes('dsh-offline'), false, `${rel} mentions dsh-offline`)
    assert.equal(content.includes('llama-server'), false, `${rel} mentions llama-server`)
    assert.equal(content.includes('0.2.1-rc.2'), false, `${rel} mentions 0.2.1-rc.2`)
  }
})

test('relink maps carrier sessions across drive/mount changes (zstd and plaintext)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-relink-'))
  try {
    const carrier = join(dir, 'usb')
    const sessions = join(dir, 'sessions')
    const oldCwd = '/media/other/usb/proj'
    const newCwd = join(carrier, 'proj')
    const oldDir = join(sessions, projectKey(oldCwd), 'sess-1')
    mkdirSync(oldDir, { recursive: true })
    mkdirSync(newCwd, { recursive: true })

    const header = JSON.stringify({ type: 'session', version: 4, id: 'sess-1', createdAt: 1, cwd: oldCwd, isSeeded: false, delegationDepth: 0 })
    writeFileSync(join(oldDir, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(`${header}\n`, 'utf8')))

    const plan = planRelink(sessions, newCwd, carrier)
    assert.equal(plan.moves.length, 1)
    const applied = applyRelink(plan, false)
    assert.equal(applied.moved, 1)
    assert.equal(existsSync(join(sessions, projectKey(newCwd), 'sess-1', 'session.v4.jsonl.zstd')), true)
    assert.equal(existsSync(join(sessions, projectKey(oldCwd))), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('dsh.cmd dispatches shared app args, default web, --profile, --version, and exit code without looping', { skip: process.platform !== 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-cmd-'))
  try {
    mkdirSync(join(dir, 'win-x64', 'node'), { recursive: true })
    mkdirSync(join(dir, 'app', 'node_modules', '@deepseek-ai', 'dsh', 'lib'), { recursive: true })
    mkdirSync(join(dir, 'tools'), { recursive: true })

    // Copy current host node.exe and runtime scripts.
    const nodeCopy = join(dir, 'win-x64', 'node', 'node.exe')
    copyFileSync(process.execPath, nodeCopy)
    copyFileSync(join(RUNTIME_DIR, 'dsh.cmd'), join(dir, 'dsh.cmd'))
    copyFileSync(join(RUNTIME_DIR, 'tools', 'relink.mjs'), join(dir, 'tools', 'relink.mjs'))

    // Fake bin.js that prints argv, DSH_HOME, and exits with code 7 if "--fail" is passed.
    writeFileSync(
      join(dir, 'app', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'),
      `const args = process.argv.slice(2);
console.log(JSON.stringify({ args, dshHome: process.env.DSH_HOME }));
if (args.includes('--fail')) process.exit(7);
`,
      'utf8',
    )

    const cacheDir = join(dir, 'cache')
    const baseEnv = { ...process.env, DSH_CACHE_HOME: cacheDir, DSH_SHARED_DATA: '' }

    // 1. No args -> defaults to web + --patch carrier.patch.yml
    const defRun = spawnSync('cmd.exe', ['/c', join(dir, 'dsh.cmd')], { cwd: dir, env: baseEnv, encoding: 'utf8' })
    assert.equal(defRun.status, 0, defRun.stderr)
    const defOut = JSON.parse(defRun.stdout.trim())
    assert.equal(defOut.args[0], 'web')
    assert.equal(defOut.args[1], '--patch')
    assert.equal(defOut.dshHome, join(dir, 'win-x64', 'data'))

    // 2. web --no-open with DSH_SHARED_DATA=1 -> runs ONCE, propagates exit code, uses <carrier>/data
    const webRun = spawnSync('cmd.exe', ['/c', join(dir, 'dsh.cmd'), 'web', '--no-open', '--fail'], {
      cwd: dir,
      env: { ...baseEnv, DSH_SHARED_DATA: '1' },
      encoding: 'utf8',
    })
    assert.equal(webRun.status, 7)
    const lines = webRun.stdout.trim().split(/\r?\n/)
    assert.equal(lines.length, 1, 'dsh.cmd must invoke bin.js exactly once')
    const webOut = JSON.parse(lines[0])
    assert.equal(webOut.args[0], 'web')
    assert.equal(webOut.args[1], '--patch')
    assert.equal(webOut.args[3], '--no-open')
    assert.equal(webOut.dshHome, join(dir, 'data'))
    const patchText = readFileSync(join(cacheDir, 'carrier.patch.yml'), 'utf8')
    assert.ok(patchText.includes(join(dir, 'data', 'sessions')))

    // 3. --version passes straight through without --patch
    const verRun = spawnSync('cmd.exe', ['/c', join(dir, 'dsh.cmd'), '--version'], { cwd: dir, env: baseEnv, encoding: 'utf8' })
    assert.equal(verRun.status, 0)
    assert.deepEqual(JSON.parse(verRun.stdout.trim()).args, ['--version'])

    // 4. --profile headless "hello world" preserves quoted argument
    const profRun = spawnSync('cmd.exe', ['/c', join(dir, 'dsh.cmd'), '--profile', 'headless', 'hello world'], { cwd: dir, env: baseEnv, encoding: 'utf8' })
    assert.equal(profRun.status, 0)
    const profOut = JSON.parse(profRun.stdout.trim())
    assert.equal(profOut.args[0], '--profile')
    assert.equal(profOut.args[1], 'headless')
    assert.equal(profOut.args[2], '--patch')
    assert.equal(profOut.args[4], 'hello world')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
