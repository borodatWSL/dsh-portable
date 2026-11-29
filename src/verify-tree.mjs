/**
 * Verification gates run on every built portable tree before packaging:
 * - Zero symlinks (exFAT cannot store symlinks)
 * - Zero case-insensitive path collisions (exFAT/NTFS/APFS default collapse them)
 * - Every `.cmd` file uses CRLF line endings and `chcp 65001`
 * - No residual runtime `data/` directories
 * - No `llm/` artifacts remain
 * - Required Node binaries and DSH entrypoints exist for every selected target
 *
 * @module src/verify-tree
 */

import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Walk `root` and return any symlink paths encountered.
 * @param root - directory to check.
 * @returns relative symlink paths.
 */
export function findSymlinks(root) {
  const symlinks = []
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      const full = join(dir, entry.name)
      const st = lstatSync(full)
      if (st.isSymbolicLink()) {
        symlinks.push(rel)
        continue
      }
      if (st.isDirectory()) walk(full, rel)
    }
  }
  walk(root, '')
  return symlinks
}

/**
 * Find paths under `root` that differ only by ASCII case.
 * @param root - directory to check.
 * @returns array of collision records `{ lowercasePath, paths }`.
 */
export function findCaseCollisions(root) {
  const folded = new Map()
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      const key = rel.toLowerCase()
      let set = folded.get(key)
      if (!set) {
        set = new Set()
        folded.set(key, set)
      }
      set.add(rel)
      if (entry.isDirectory()) walk(join(dir, entry.name), rel)
    }
  }
  walk(root, '')
  return [...folded.entries()]
    .filter(([, paths]) => paths.size > 1)
    .map(([lowercasePath, paths]) => ({ lowercasePath, paths: [...paths].sort() }))
    .sort((a, b) => a.lowercasePath.localeCompare(b.lowercasePath))
}

/**
 * Verify every `.cmd` file in `root` uses CRLF (no bare LF) and sets UTF-8 (`chcp 65001`).
 * @param root - carrier root directory.
 * @returns list of error descriptions (empty if valid).
 */
export function verifyCmdFiles(root) {
  const errors = []
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.cmd')) continue
    const content = readFileSync(join(root, entry.name))
    const text = content.toString('utf8')
    const hasCrLf = text.includes('\r\n')
    const bareLf = text.replaceAll('\r\n', '').includes('\n')
    if (!hasCrLf || bareLf) {
      errors.push(`${entry.name}: requires CRLF line endings (found bare LF or no CRLF)`)
    }
    if (!text.includes('chcp 65001')) {
      errors.push(`${entry.name}: missing "chcp 65001" for UTF-8 Cyrillic console output`)
    }
  }
  return errors
}

/**
 * Validate a built portable tree against all portability and completeness invariants.
 * @param root - built carrier root directory.
 * @param targets - array of platform descriptors included in this build.
 * @param layout - `'shared'` or `'isolated'`.
 * @returns `{ ok: boolean, errors: string[] }`.
 */
export function verifyPortableTree(root, targets, layout) {
  const errors = []

  if (existsSync(join(root, 'llm'))) {
    errors.push('unexpected llm/ directory present')
  }
  for (const forbidden of ['dsh-offline.sh', 'dsh-offline.cmd', 'dsh-offline.command']) {
    if (existsSync(join(root, forbidden))) {
      errors.push(`unexpected ${forbidden} present`)
    }
  }

  for (const target of targets) {
    const dataDir = join(root, target.id, 'data')
    if (existsSync(dataDir)) {
      errors.push(`unexpected runtime state directory ${target.id}/data/`)
    }
    const nodeBin = join(root, target.id, 'node', target.nodeBinRel)
    if (!existsSync(nodeBin)) {
      errors.push(`missing Node binary at ${target.id}/node/${target.nodeBinRel}`)
    }
    if (layout === 'isolated') {
      const binJs = join(root, target.id, 'app', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
      if (!existsSync(binJs)) errors.push(`missing DSH entry at ${target.id}/app/.../bin.js`)
    }
  }

  if (existsSync(join(root, 'data'))) {
    errors.push('unexpected shared runtime state directory data/')
  }

  if (layout === 'shared') {
    const binJs = join(root, 'app', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
    if (!existsSync(binJs)) errors.push('missing shared DSH entry at app/node_modules/@deepseek-ai/dsh/lib/bin.js')
  }

  for (const tool of ['launch.sh', 'doctor.sh', 'portable-doctor.mjs', 'relink.mjs', 'tee.mjs']) {
    if (!existsSync(join(root, 'tools', tool))) {
      errors.push(`missing tools/${tool}`)
    }
  }

  errors.push(...verifyCmdFiles(root))

  const symlinks = findSymlinks(root)
  if (symlinks.length > 0) {
    errors.push(`found ${symlinks.length} symlink(s), exFAT does not support them: ${symlinks.slice(0, 5).join(', ')}`)
  }

  const collisions = findCaseCollisions(root)
  if (collisions.length > 0) {
    errors.push(`found ${collisions.length} case collision(s): ${collisions.slice(0, 5).map(c => c.paths.join(' vs ')).join('; ')}`)
  }

  return { ok: errors.length === 0, errors }
}
