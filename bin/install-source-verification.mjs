import { readFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import path from 'node:path'

const commitPattern = /^[0-9a-f]{40}$/i
function json(file) { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : null }
function metadata(root, { targetCommit, requestedCommit, sourceKind, sourceCache, runtimePaths } = {}) {
  const filename = path.join(root, 'dsh-tavern-runtime.json')
  if (!existsSync(filename)) {
    if (targetCommit && !requestedCommit) throw Error('下载内容缺少运行清单')
    if (targetCommit) console.warn('安装源未提供运行清单，无法校验清单文件。')
    return null
  }
  const value = json(filename)
  if (!commitPattern.test(value?.revision) || !Number.isSafeInteger(value.releaseSequence) || value.releaseSequence < 1 || !Array.isArray(value.files) || !value.files.length) {
    if (targetCommit) throw Error('下载的运行清单无效')
    return null
  }
  if (sourceKind === 'cdn' && value.revision.toLowerCase() !== targetCommit.toLowerCase()) throw Error('备用源运行清单与目标提交不同')
  let checkedPackage = false
  for (const file of value.files) {
    const name = file?.path
    const safe = typeof name === 'string' && !path.isAbsolute(name) && !name.includes(':') && !name.split(/[\\/]/).some(part => !part || part === '.' || part === '..')
    // CDN downloads only the runtime allowlist. Keep the original manifest on disk.
    if (sourceKind === 'cdn' && (!safe || !runtimePaths.some(entry => name === entry || name.startsWith(entry + '/')))) continue
    if (!safe || !/^[0-9a-f]{64}$/i.test(file.sha256)) {
      if (targetCommit) throw Error('下载的运行清单文件项无效')
      return null
    }
    const filePath = path.join(root, name)
    try {
      const contents = readFileSync(filePath)
      if ((file.size === undefined || contents.length === file.size) && createHash('sha256').update(contents).digest('hex') === file.sha256.toLowerCase()) {
        if (name === 'package.json') checkedPackage = true
        continue
      }
    } catch (error) {
      if (targetCommit && error.code !== 'ENOENT') throw error
    }
    if (!targetCommit) return null
    // A pinned content commit precedes its manifest-only child and still carries
    // the previous release's manifest. Never use that stale sequence as verified.
    if (requestedCommit && mayHavePreviousManifest(sourceKind, sourceCache, targetCommit, value.revision.toLowerCase())) {
      console.warn('指定提交与随附运行清单不匹配，未通过清单文件校验；按已指定的提交继续安装。')
      return null
    }
    throw Error('下载文件与运行清单不符：' + name)
  }
  if (targetCommit && !checkedPackage) throw Error('运行清单未包含 package.json')
  return value
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', windowsHide: true, timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
function mayHavePreviousManifest(sourceKind, sourceCache, targetCommit, revision) {
  if (revision === targetCommit.toLowerCase()) return false
  if (sourceKind === 'archive') return true // ZIP/tar has no local Git ancestry.
  if (sourceKind !== 'git') return false
  // Read the actual parent even when the installer's cache is shallow.
  const commit = git('--git-dir=' + sourceCache, 'cat-file', 'commit', targetCommit)
  const parent = commit.match(/^parent ([0-9a-f]{40})$/m)?.[1]
  return parent && parent !== revision
}
function versionOrder(left, right) {
  const parse = value => String(value).split('-')[0].split('.').map(Number)
  const a = parse(left), b = parse(right)
  if (a.length !== 3 || b.length !== 3 || [...a, ...b].some(n => !Number.isSafeInteger(n) || n < 0)) throw Error('无法验证安装版本号')
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return Math.sign(a[i] - b[i])
  return 0
}

export function verifyInstallSource({ appDir, sourceDir, targetCommit, requestedCommit = '', sourceCache = '', sourceKind = '', runtimePaths = [] }) {
  if (!commitPattern.test(targetCommit)) throw Error('下载结果缺少可验证提交号，未覆盖现有安装')
  if (requestedCommit && targetCommit.toLowerCase() !== requestedCommit.toLowerCase()) throw Error('备用下载源提交与已确认目标不同，拒绝安装缓存的旧版本')
  const candidate = json(path.join(sourceDir, 'package.json'))
  if (!candidate) throw Error('下载内容不完整')
  const nextMetadata = metadata(sourceDir, { targetCommit, requestedCommit, sourceKind, sourceCache, runtimePaths })
  const current = json(path.join(appDir, 'package.json'))
  if (!current) return
  const order = versionOrder(candidate.version, current.version)
  if (order < 0) throw Error('下载版本低于当前安装，拒绝降级')
  const oldMetadata = metadata(appDir)
  if (oldMetadata && nextMetadata) {
    if (nextMetadata.releaseSequence < oldMetadata.releaseSequence || (nextMetadata.releaseSequence === oldMetadata.releaseSequence && nextMetadata.revision !== oldMetadata.revision)) throw Error('备用源发布序号较旧或冲突，拒绝覆盖')
    return
  }
  const release = json(path.join(appDir, '.dsh-tavern-release.json'))
  let currentCommit = oldMetadata?.revision || release?.commit || ''
  if (!currentCommit && existsSync(path.join(appDir, '.git'))) {
    try { currentCommit = git('-C', appDir, 'rev-parse', 'HEAD') } catch {}
  }
  if (currentCommit === targetCommit) return
  // A requested commit was checked before launching the updater. Every fallback must match it.
  if (requestedCommit === targetCommit) return
  if (order > 0) return
  if (commitPattern.test(currentCommit)) {
    for (const args of [['-C', appDir], ...(sourceCache ? [['--git-dir=' + sourceCache]] : [])]) {
      try { git(...args, 'merge-base', '--is-ancestor', currentCommit, targetCommit); return } catch {}
    }
  }
  throw Error('无法确认下载内容比当前构建更新；请先在酒馆检查更新后重试，现有安装未覆盖')
}
