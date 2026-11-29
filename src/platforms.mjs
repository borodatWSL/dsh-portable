/**
 * Target platform descriptors and Node.js release resolution for portable builds.
 * @module src/platforms
 */

export const PLATFORMS = Object.freeze({
  'win-x64': {
    id: 'win-x64',
    npmOs: 'win32',
    npmCpu: 'x64',
    nodeDist: 'win-x64',
    nodeArchiveExt: 'zip',
    nodeBinRel: 'node.exe',
    prebuildSubdir: 'win32-x64',
    archiveFormat: 'zip',
  },
  'win-arm64': {
    id: 'win-arm64',
    npmOs: 'win32',
    npmCpu: 'arm64',
    nodeDist: 'win-arm64',
    nodeArchiveExt: 'zip',
    nodeBinRel: 'node.exe',
    prebuildSubdir: 'win32-arm64',
    archiveFormat: 'zip',
  },
  'linux-x64': {
    id: 'linux-x64',
    npmOs: 'linux',
    npmCpu: 'x64',
    nodeDist: 'linux-x64',
    nodeArchiveExt: 'tar.gz',
    nodeBinRel: 'bin/node',
    prebuildSubdir: 'linux-x64',
    archiveFormat: 'tar.gz',
  },
  'linux-arm64': {
    id: 'linux-arm64',
    npmOs: 'linux',
    npmCpu: 'arm64',
    nodeDist: 'linux-arm64',
    nodeArchiveExt: 'tar.gz',
    nodeBinRel: 'bin/node',
    prebuildSubdir: 'linux-arm64',
    archiveFormat: 'tar.gz',
  },
  'mac-arm64': {
    id: 'mac-arm64',
    npmOs: 'darwin',
    npmCpu: 'arm64',
    nodeDist: 'darwin-arm64',
    nodeArchiveExt: 'tar.gz',
    nodeBinRel: 'bin/node',
    prebuildSubdir: 'darwin-arm64',
    archiveFormat: 'tar.gz',
  },
  'mac-x64': {
    id: 'mac-x64',
    npmOs: 'darwin',
    npmCpu: 'x64',
    nodeDist: 'darwin-x64',
    nodeArchiveExt: 'tar.gz',
    nodeBinRel: 'bin/node',
    prebuildSubdir: 'darwin-x64',
    archiveFormat: 'tar.gz',
  },
})

export const DEFAULT_TARGETS = Object.freeze(['win-x64', 'linux-x64', 'mac-arm64'])

/**
 * Parse a comma-separated list of target platform IDs.
 * @param raw - comma-separated list or 'all' (returns DEFAULT_TARGETS).
 * @returns array of platform descriptor objects.
 */
export function resolveTargets(raw) {
  if (!raw || raw === 'all') {
    return DEFAULT_TARGETS.map(id => PLATFORMS[id])
  }
  const names = [...new Set(raw.split(',').map(s => s.trim()).filter(Boolean))]
  if (names.length === 0) throw new Error('At least one target platform must be specified')
  return names.map((name) => {
    const spec = PLATFORMS[name]
    if (!spec) {
      throw new Error(`Unknown target platform "${name}". Supported: ${Object.keys(PLATFORMS).join(', ')}`)
    }
    return spec
  })
}

/**
 * Parse a minimal semver range floor like ">=24.9.0" or "^22.19.0 || >=24.0.0"
 * and pick the highest major floor.
 * @param range - engines.node string from npm metadata.
 * @returns `[major, minor, patch]` minimum tuple, or null if unparseable.
 */
export function parseMinNodeVersion(range) {
  if (typeof range !== 'string' || range.trim() === '') return null
  const branches = range.split('||').map(s => s.trim()).filter(Boolean)
  let highest = null
  for (const branch of branches) {
    const match = /(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(branch)
    if (!match) continue
    const tuple = [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)]
    if (highest === null || compareSemverTuple(tuple, highest) > 0) {
      highest = tuple
    }
  }
  return highest
}

/** Compare two `[major, minor, patch]` numeric tuples. */
export function compareSemverTuple(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i]
  }
  return 0
}

/**
 * Check whether a concrete Node version string (e.g. "24.22.3" or "v24.22.3")
 * satisfies every branch or at least one branch of an `engines.node` range.
 * @param version - concrete Node version.
 * @param range - npm `engines.node` constraint string.
 * @returns true when compatible.
 */
export function satisfiesNodeEngine(version, range) {
  if (typeof range !== 'string' || range.trim() === '') return true
  const clean = version.replace(/^v/, '')
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(clean)
  if (!match) return false
  const actual = [Number(match[1]), Number(match[2]), Number(match[3])]

  const branches = range.split('||').map(s => s.trim()).filter(Boolean)
  return branches.some((branch) => {
    const tokens = branch.split(/\s+/).filter(Boolean)
    return tokens.every((tok) => {
      const m = /^(>=|>|<=|<|=|\^|~)?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(tok)
      if (!m) return true
      const op = m[1] ?? '='
      const req = [Number(m[2]), Number(m[3] ?? 0), Number(m[4] ?? 0)]
      const cmp = compareSemverTuple(actual, req)
      if (op === '>=') return cmp >= 0
      if (op === '>') return cmp > 0
      if (op === '<=') return cmp <= 0
      if (op === '<') return cmp < 0
      if (op === '^') {
        if (cmp < 0) return false
        if (req[0] > 0) return actual[0] === req[0]
        if (req[1] > 0) return actual[0] === 0 && actual[1] === req[1]
        return actual[0] === 0 && actual[1] === 0 && actual[2] === req[2]
      }
      if (op === '~') {
        return cmp >= 0 && actual[0] === req[0] && actual[1] === req[1]
      }
      return cmp === 0
    })
  })
}

/**
 * Resolve the latest matching Node.js LTS (or current) version from nodejs.org/dist/index.json.
 * @param engineRange - optional `engines.node` constraint from `@deepseek-ai/dsh`.
 * @param fetchImpl - injectable fetch function for testing.
 * @returns Node version string without leading `v`, e.g. `"24.22.3"`.
 */
export async function resolveNodeVersion(engineRange, fetchImpl = fetch) {
  const response = await fetchImpl('https://nodejs.org/dist/index.json')
  if (!response.ok) {
    throw new Error(`Failed to fetch Node.js release index: ${response.status} ${response.statusText}`)
  }
  const releases = await response.json()
  const matching = releases.filter(entry => satisfiesNodeEngine(entry.version, engineRange))
  const ltsMatch = matching.find(entry => Boolean(entry.lts))
  const chosen = ltsMatch ?? matching[0]
  if (!chosen) {
    throw new Error(`No Node.js release satisfies engines.node="${engineRange}"`)
  }
  return chosen.version.replace(/^v/, '')
}

/**
 * Detect the current host platform ID matching PLATFORMS keys, or null if unsupported.
 * @returns platform ID or null.
 */
export function hostPlatformId() {
  if (process.platform === 'win32') return process.arch === 'arm64' ? 'win-arm64' : 'win-x64'
  if (process.platform === 'darwin') return process.arch === 'x64' ? 'mac-x64' : 'mac-arm64'
  if (process.platform === 'linux') return process.arch === 'arm64' ? 'linux-arm64' : 'linux-x64'
  return null
}
