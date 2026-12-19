import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// One release-specific source for bootstrap installers, the launcher and documentation checks.
const compatibility = JSON.parse(readFileSync(new URL('../config/dsh-compatibility.json', import.meta.url), 'utf8'))
export const { adaptedDshVersion, recommendedDesktopVersion, desktopReleasesUrl, recommendedDshaVersion, dshaReleasesUrl } = compatibility
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(adaptedDshVersion)) throw new Error('DSH 适配版本配置无效')

export function extractDshVersion(output) {
  const match = String(output || '').match(/\b(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/)
  if (!match) throw new Error('无法识别当前 DSH 版本。')
  return match[1]
}

export function dshCompatibilityNotice(currentVersion = '', host = 'desktop') {
  if (host === 'cli') return `命令行版独立安装并使用 DSH ${adaptedDshVersion}，不复用或修改全局 DSH。`
  const version = host === 'android' ? recommendedDshaVersion : recommendedDesktopVersion
  const product = host === 'android' ? 'DSHA' : 'DSH Desktop'
  const releases = host === 'android' ? dshaReleasesUrl : desktopReleasesUrl
  const notice = version
    ? `适配版本：${product} ${version}（内置 DSH ${adaptedDshVersion}），要求内置 DSH 版本完全匹配；下载：${releases}`
    : `本分支尚未验证 ${product} 安装包；当前已验证独立 CLI 内核 DSH ${adaptedDshVersion}。宿主内核必须完全匹配，下载页面：${releases}`
  return currentVersion && currentVersion !== adaptedDshVersion
    ? `${notice}\n当前 DSH ${currentVersion} 与要求版本 ${adaptedDshVersion} 不同；已停止安装，不会修改宿主版本。`
    : notice
}

export function assertCompatibleDshVersion(currentVersion, host = 'cli') {
  if (currentVersion === adaptedDshVersion) return
  const guidance = host === 'cli'
    ? '请重新安装独立运行时：设置 DSH_TAVERN_REINSTALL_RUNTIME=1 后重试安装或更新。'
    : dshCompatibilityNotice(currentVersion, host)
  throw new Error(`已停止安装：检测到非适配 DSH 版本，当前 ${currentVersion || '未知'}，必须使用 ${adaptedDshVersion}。${guidance}`)
}

export function assertCliNodeVersion(version = process.versions.node) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:\+[0-9A-Za-z.-]+)?$/.exec(version)
  if (match) {
    const [major, minor, patch] = match.slice(1).map(Number)
    if (major === 24 && (minor > 22 || minor === 22 && patch >= 3)) return
    if (major > 26 || major === 26 && (minor > 13 || minor === 13 && patch >= 1)) return
  }
  throw new Error(`DSH CLI 需要 Node.js ^24.22.3 || >=26.13.1（当前：${version}）。`)
}

if (import.meta.main ?? (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  // Older bootstraps invoke the downloaded --notice before stopping or overwriting the app.
  if (process.argv[2] === '--notice' && process.argv[3]?.toLowerCase() === 'cli') assertCliNodeVersion()
  if (process.argv[2] === '--check') {
    assertCompatibleDshVersion(extractDshVersion(process.argv[4]), process.argv[3])
  } else {
    console.log(process.argv[2] === '--version' ? adaptedDshVersion : dshCompatibilityNotice('', process.argv[3] || 'desktop'))
  }
}
