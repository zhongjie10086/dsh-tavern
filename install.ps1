$ErrorActionPreference = 'Stop'
if ($env:DSH_TAVERN_OFFLINE -match '^(?i:1|true)$') { throw '离线模式禁止下载安装或更新；请使用已有安装。' }

$InstallHost = if ($env:DSH_TAVERN_HOST) { $env:DSH_TAVERN_HOST } else { 'cli' }
if ($InstallHost -notin @('cli', 'desktop')) { throw "不支持的安装宿主：$InstallHost" }

$Repository = if ($env:DSH_TAVERN_REPOSITORY) { $env:DSH_TAVERN_REPOSITORY } else { 'zhongjie10086/dsh-tavern' }
$ReleaseRef = 'release-r15-clean'
$RepositoryUrl = if ($env:DSH_TAVERN_GIT_URL) { $env:DSH_TAVERN_GIT_URL } else { "https://github.com/$Repository.git" }
$ArchiveUrl = if ($env:DSH_TAVERN_ARCHIVE_URL) { $env:DSH_TAVERN_ARCHIVE_URL } else { "https://codeload.github.com/$Repository/zip/refs/heads/$ReleaseRef" }
$CommitUrl = if ($env:DSH_TAVERN_COMMIT_URL) { $env:DSH_TAVERN_COMMIT_URL } else { "https://api.github.com/repos/$Repository/commits/$ReleaseRef" }
$CdnMetadataUrl = if ($env:DSH_TAVERN_CDN_METADATA_URL) { $env:DSH_TAVERN_CDN_METADATA_URL } else { "https://cdn.jsdelivr.net/gh/$Repository@$ReleaseRef/dsh-tavern-runtime.json" }
$CdnRootUrl = if ($env:DSH_TAVERN_CDN_ROOT_URL) { $env:DSH_TAVERN_CDN_ROOT_URL.TrimEnd('/') } else { "https://cdn.jsdelivr.net/gh/$Repository" }
$DshRoot = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path ([Environment]::GetFolderPath('UserProfile')) '.dsh' }
$LegacyDshRoot = if ($env:DSH_TAVERN_LEGACY_DSH_HOME) { $env:DSH_TAVERN_LEGACY_DSH_HOME } else { $DshRoot }
if ($InstallHost -eq 'cli') {
  # CLI directory selection: explicit paths and existing installations never prompt.
  $DefaultCliRoot = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.dsh-tavern'
  $CurrentCliRoot = (Get-Location).ProviderPath
  $DshRoot = $env:DSH_TAVERN_CLI_HOME
  if (-not $DshRoot) {
    if ((Test-Path -LiteralPath (Join-Path $CurrentCliRoot 'apps/dsh-tavern/.dsh-tavern-local.json') -PathType Leaf) -or (Test-Path -LiteralPath (Join-Path $CurrentCliRoot '.dsh-tavern-install-root') -PathType Leaf)) { $DshRoot = $CurrentCliRoot }
    elseif ((Test-Path -LiteralPath (Join-Path $DefaultCliRoot 'apps/dsh-tavern/.dsh-tavern-local.json') -PathType Leaf) -or (Test-Path -LiteralPath (Join-Path $DefaultCliRoot '.dsh-tavern-install-root') -PathType Leaf)) { $DshRoot = $DefaultCliRoot }
    else {
      if ([Console]::IsInputRedirected) { throw '无法交互选择安装目录。请设置 DSH_TAVERN_CLI_HOME 后重新运行。' }
      Write-Host "请选择 CLI 安装目录：`n  1. 默认目录：$DefaultCliRoot`n  2. 当前目录：$CurrentCliRoot（回车默认）`n  3. 其他目录"
      Write-Host '程序、运行时和游戏数据存入所选目录；命令入口和包管理器缓存可能位于目录外。'
      while (-not $DshRoot) {
        $Choice = Read-Host '请选择 [1/2/3，默认 2]'
        switch ($Choice) {
          '1' { $DshRoot = $DefaultCliRoot }
          '2' { $DshRoot = $CurrentCliRoot }
          '' { $DshRoot = $CurrentCliRoot }
          '3' {
            $SelectedCliRoot = Read-Host '请输入完整安装路径'
            if ($SelectedCliRoot -match '^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)') { $DshRoot = $SelectedCliRoot }
            else { Write-Host '请输入完整路径，例如 D:\Games\dsh-tavern。' }
          }
          default { Write-Host '请输入 1、2 或 3。' }
        }
      }
    }
  }
  $DshRoot = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($DshRoot)
  # An explicit Node CLI application can live outside Home. A marker alone is
  # insufficient: require the installed profile's matching ownership chain.
  $ExistingExplicitCli = $false
  if ($env:DSH_TAVERN_APP_DIR) {
    function Get-CliInstallPath([string]$Value) {
      if (-not $Value -or -not [IO.Path]::IsPathRooted($Value)) { throw '安装归属路径必须为绝对路径。' }
      return [IO.Path]::GetFullPath($Value).TrimEnd('\', '/')
    }
    try {
      $ExplicitApp = Get-CliInstallPath $env:DSH_TAVERN_APP_DIR
      $SelectedHome = Get-CliInstallPath $DshRoot
      $LocalMarker = Join-Path $ExplicitApp '.dsh-tavern-local.json'
      if (Test-Path -LiteralPath $LocalMarker -PathType Leaf) {
        foreach ($OwnedRoot in @($SelectedHome, $ExplicitApp, (Join-Path $SelectedHome 'profiles'), (Join-Path $SelectedHome 'profiles/tavern'))) {
          $OwnedItem = Get-Item -LiteralPath $OwnedRoot -Force
          if (-not $OwnedItem.PSIsContainer -or ($OwnedItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw '安装归属目录不是普通目录。' }
        }
        $Local = Get-Content -LiteralPath $LocalMarker -Raw | ConvertFrom-Json
        $Profile = Get-Content -LiteralPath (Join-Path $SelectedHome 'profiles/tavern/package.json') -Raw | ConvertFrom-Json
        $Owned = $Profile.dshTavern
        if ($Local.host -ne 'cli' -or $Owned.host -ne 'cli' -or
            (Get-CliInstallPath $Local.dshHome) -ine $SelectedHome -or
            (Get-CliInstallPath $Owned.source) -ine $ExplicitApp -or
            (Get-CliInstallPath $Owned.dataRoot) -ine (Join-Path $SelectedHome 'profile-data/tavern/data') -or
            $ExplicitApp -ieq $SelectedHome -or
            $Profile.dependencies.'dsh-tavern-plugin' -ine ('link:' + (Join-Path $ExplicitApp 'tavern-plugin').Replace('\', '/'))) {
          throw '显式程序目录与 CLI Home/profile 安装归属不一致。'
        }
        $ExistingExplicitCli = $true
      }
    } catch { throw "无法确认显式程序目录的安装归属：$($_.Exception.Message)" }
  }
  if (-not $ExistingExplicitCli -and -not (Test-Path -LiteralPath (Join-Path $DshRoot 'apps/dsh-tavern/.dsh-tavern-local.json') -PathType Leaf) -and -not (Test-Path -LiteralPath (Join-Path $DshRoot '.dsh-tavern-install-root') -PathType Leaf)) {
    foreach ($Entry in @('apps', 'runtime', 'tools', 'profiles', 'profile-data', 'source-cache', 'logs', 'backups', 'settings.yaml')) {
      if (Test-Path -LiteralPath (Join-Path $DshRoot $Entry)) { throw "安装目录存在冲突：$DshRoot\$Entry。请选择空目录，或使用原有安装目录。" }
    }
  }
  Write-Host "CLI 安装目录：$DshRoot"
  New-Item -ItemType Directory -Force -Path $DshRoot | Out-Null
  Set-Content -LiteralPath (Join-Path $DshRoot '.dsh-tavern-install-root') -Value 'cli-v1'
}

$AppDir = if ($env:DSH_TAVERN_APP_DIR) { $env:DSH_TAVERN_APP_DIR } else { Join-Path $DshRoot 'apps\dsh-tavern' }
$RuntimeRoot = Join-Path $DshRoot 'tools'
$PnpmVersion = '11.25.0'
$CommandBin = Join-Path $DshRoot 'bin'
$SourceCache = Join-Path $DshRoot 'source-cache\dsh-tavern.git'
$TempDir = Join-Path ([IO.Path]::GetTempPath()) ("dsh-tavern-install-" + [Guid]::NewGuid().ToString('N'))
$RequestedCommit = if ($env:DSH_TAVERN_TARGET_COMMIT) { $env:DSH_TAVERN_TARGET_COMMIT } else { '' }
$TargetCommit = $RequestedCommit
$FetchRef = if ($RequestedCommit) { $RequestedCommit } else { $ReleaseRef }
$RuntimePaths = @(
  'dsh-tavern-runtime.json',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'cordis.patch.yml',
  'install.ps1',
  'install.sh',
  'bin',
  'config',
  'presets',
  'examples/lighthouse-stage',
  'tavern-plugin',
  'patches',
  'scripts/lib/r16-page-home-rehearsal.mjs',
  'scripts/lib/r5-recovery-tools.mjs',
  'scripts/lib/r5-candidate-tools.mjs',
  'scripts/r5-recovery-preflight.mjs',
  'scripts/r5-recovery-rehearsal.mjs',
  'scripts/lib/r16-page-home-verification.mjs'
)

function Test-Command([string]$Name) {
  return $null -ne (Get-Command $Name -ErrorAction SilentlyContinue)
}

function Resolve-Command([string]$Name) {
  $WindowsShim = Get-Command "$Name.cmd" -ErrorAction SilentlyContinue
  if ($null -ne $WindowsShim) { return $WindowsShim.Source }
  $Command = Get-Command $Name -ErrorAction SilentlyContinue
  if ($null -ne $Command) { return $Command.Source }
  return $null
}

function Assert-LastCommand([string]$Message) {
  if ($LASTEXITCODE -ne 0) { throw $Message }
}

$PreviousDshHome = $env:DSH_HOME
$PreviousCliHome = $env:DSH_TAVERN_CLI_HOME
$PreviousLegacyHome = $env:DSH_TAVERN_LEGACY_DSH_HOME
$PreviousPath = $env:Path
$PreviousNpmRegistry = $env:npm_config_registry
$PreviousPnpmRegistry = $env:pnpm_config_registry
try {
  $env:DSH_HOME = $DshRoot
  if ($InstallHost -eq 'cli') {
    $env:DSH_TAVERN_CLI_HOME = $DshRoot
    $env:DSH_TAVERN_LEGACY_DSH_HOME = $LegacyDshRoot
  }
  # Child npm/pnpm processes, including Profile and plugin installs, inherit this.
  $env:npm_config_registry = if ($env:DSH_TAVERN_NPM_REGISTRY) { $env:DSH_TAVERN_NPM_REGISTRY } else { 'https://registry.npmmirror.com' }
  # pnpm 11 reads pnpm_config_* instead of npm_config_*.
  $env:pnpm_config_registry = $env:npm_config_registry
  $MinimumNode = if ($InstallHost -eq 'cli') { '24.22.3 至 24.x 或 26.13.1 及以上' } else { '22.19.0 及以上' }
  if (-not (Test-Command 'node')) {
    Start-Process 'https://nodejs.org/'
    throw "未找到 Node.js。请安装 Node.js $MinimumNode，然后重新运行本命令。"
  }

  $NodeVersionText = (& node --version).Trim()
  if ($InstallHost -eq 'cli') {
    & node -e 'process.exit((v => { const m = /^(\d+)\.(\d+)\.(\d+)(?:\+[0-9A-Za-z.-]+)?$/.exec(v); if (!m) return false; const [a,b,c] = m.slice(1).map(Number); return (a === 24 && (b > 22 || b === 22 && c >= 3)) || a > 26 || (a === 26 && (b > 13 || b === 13 && c >= 1)); })(process.versions.node) ? 0 : 1)'
    if ($LASTEXITCODE -ne 0) { throw "CLI 需要 Node.js ^24.22.3 或 >=26.13.1（当前：$NodeVersionText）。" }
  } elseif ([version]$NodeVersionText.TrimStart('v') -lt [version]'22.19.0') {
    throw "Node.js 版本过低，需要 $MinimumNode（当前：$NodeVersionText）。"
  }
  $GitCommand = Resolve-Command 'git'
  $NpmCommand = Resolve-Command 'npm'
  if ($InstallHost -eq 'cli' -and $null -eq $NpmCommand) { throw '未找到 npm，请重新安装 Node.js。' }

  if ($InstallHost -eq 'cli') {
    $env:Path = "$RuntimeRoot;$env:Path"
    $env:DSH_TAVERN_BIN_DIR = $CommandBin
    $env:Path = "$CommandBin;$env:Path"
    # The same option skips command shims in profile-installation.mjs. Keep
    # the process path usable without registering a command for this user.
    if ($env:DSH_TAVERN_SKIP_COMMAND_INSTALL -ne '1') {
      $UserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
      $UserEntries = @($UserPath -split ';' | Where-Object { $_ -ne '' })
      if (-not ($UserEntries | Where-Object { $_.TrimEnd('\') -ieq $CommandBin.TrimEnd('\') })) {
        $NewUserPath = (@($UserEntries) + $CommandBin) -join ';'
        [Environment]::SetEnvironmentVariable('Path', $NewUserPath, 'User')
      }
    }
  }

  New-Item -ItemType Directory -Force -Path $TempDir | Out-Null
  $ArchivePath = Join-Path $TempDir 'app.zip'
  $ExtractDir = Join-Path $TempDir 'extract'
  $UsedGit = $false
  $UsedCdn = $false
  if ($null -ne $GitCommand) {
    try {
      Write-Host '正在通过 Git 增量同步 DSH Tavern（不下载文档与图片）……'
      New-Item -ItemType Directory -Force -Path (Split-Path $SourceCache -Parent) | Out-Null
      if (-not (Test-Path (Join-Path $SourceCache 'HEAD'))) {
        & $GitCommand clone --bare --filter=blob:none --depth 1 --single-branch --branch $ReleaseRef $RepositoryUrl $SourceCache
        Assert-LastCommand 'DSH Tavern Git 缓存初始化失败。'
      }
      & $GitCommand --git-dir=$SourceCache remote set-url origin $RepositoryUrl
      Assert-LastCommand 'DSH Tavern Git 远程地址配置失败。'
      & $GitCommand --git-dir=$SourceCache fetch --depth 1 origin $FetchRef
      Assert-LastCommand 'DSH Tavern 增量更新失败。'
      $TargetCommit = (& $GitCommand --git-dir=$SourceCache rev-parse FETCH_HEAD).Trim()
      Assert-LastCommand 'DSH Tavern 提交号读取失败。'
      & $GitCommand -c core.autocrlf=false -c core.eol=lf --git-dir=$SourceCache archive --format=zip "--output=$ArchivePath" FETCH_HEAD -- @RuntimePaths
      Assert-LastCommand 'DSH Tavern 精简运行包生成失败。'
      $UsedGit = $true
    }
    catch {
      Write-Warning ("Git 增量更新不可用，将回退到完整 ZIP：" + $_.Exception.Message)
    }
  }
  if (-not $UsedGit) {
    try {
      Write-Host 'GitHub 直连不可用，正在通过 jsDelivr 备用源下载运行代码……'
      $CdnSource = Join-Path $TempDir 'cdn-source'
      New-Item -ItemType Directory -Force -Path $CdnSource | Out-Null
      $Metadata = Invoke-RestMethod -UseBasicParsing -Uri $CdnMetadataUrl -TimeoutSec 15
      if ($RequestedCommit -and $Metadata.revision -ne $RequestedCommit) { throw '备用源尚未发布已确认提交，改用固定提交归档。' }
      if ([string]$Metadata.revision -notmatch '^[0-9a-fA-F]{40}$') { throw 'jsDelivr 运行清单缺少有效提交号。' }
      $RuntimePattern = '^(scripts/(?:lib/(?:r16-page-home-rehearsal|r16-page-home-verification|r5-candidate-tools|r5-recovery-tools)|r5-recovery-preflight|r5-recovery-rehearsal)\.mjs$|package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|cordis\.patch\.yml|install\.ps1|install\.sh|bin/|config/|presets/|examples/lighthouse-stage/|tavern-plugin/|patches/)'
      $Files = @($Metadata.files | Where-Object { $_.path -match $RuntimePattern -and $_.path -notmatch '(^|/)\.\.(/|$)' -and $_.sha256 -match '^[0-9a-fA-F]{64}$' })
      if ($Files.Count -eq 0) { throw 'jsDelivr 未返回运行文件清单。' }
      foreach ($File in $Files) {
        $RelativePath = $File.path.Replace('/', [IO.Path]::DirectorySeparatorChar)
        $Target = Join-Path $CdnSource $RelativePath
        New-Item -ItemType Directory -Force -Path (Split-Path $Target -Parent) | Out-Null
        Invoke-WebRequest -UseBasicParsing -Uri ("$CdnRootUrl@$($Metadata.revision)/$($File.path)") -OutFile $Target -TimeoutSec 30
        $ActualHash = (Get-FileHash -LiteralPath $Target -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($ActualHash -ne ([string]$File.sha256).ToLowerInvariant()) { throw "jsDelivr 文件校验失败：$($File.path)" }
      }
      [IO.File]::WriteAllText((Join-Path $CdnSource 'dsh-tavern-runtime.json'), (($Metadata | ConvertTo-Json -Depth 10) + [Environment]::NewLine), (New-Object Text.UTF8Encoding($false)))
      $TargetCommit = [string]$Metadata.revision
      $UsedCdn = $true
    }
    catch {
      Write-Warning ("jsDelivr 备用源不可用，将回退到完整 ZIP：" + $_.Exception.Message)
    }
  }
  if (-not $UsedGit -and -not $UsedCdn) {
    Write-Host '正在下载完整 ZIP……'
    $PreviousProgressPreference = $ProgressPreference
    $ProgressPreference = 'SilentlyContinue'
    try {
      $TargetCommit = $RequestedCommit
      if ($TargetCommit -eq '') {
        try { $TargetCommit = (Invoke-RestMethod -UseBasicParsing -Uri $CommitUrl -Headers @{ Accept = 'application/vnd.github+json' }).sha }
        catch { throw '无法确认下载提交号，尚未覆盖现有安装。' }
      }
      if (-not $TargetCommit) { throw '无法确认下载提交号。' }
      if (-not $env:DSH_TAVERN_ARCHIVE_URL) { $ArchiveUrl = "https://codeload.github.com/$Repository/zip/$TargetCommit" }
      for ($Attempt = 1; $Attempt -le 3; $Attempt++) {
        try {
          Invoke-WebRequest -UseBasicParsing -Uri $ArchiveUrl -OutFile $ArchivePath
          break
        }
        catch {
          if ($Attempt -eq 3) { throw }
          Write-Host "下载失败，正在重试（$Attempt/3）……"
          Start-Sleep -Seconds 2
        }
      }
    }
    finally {
      $ProgressPreference = $PreviousProgressPreference
    }
  }
  if (-not $UsedCdn) {
    New-Item -ItemType Directory -Force -Path $ExtractDir | Out-Null
    Expand-Archive -LiteralPath $ArchivePath -DestinationPath $ExtractDir -Force
  }
  $SourceDir = if ($UsedCdn) {
    Get-Item -LiteralPath $CdnSource
  } elseif ($UsedGit) {
    Get-Item -LiteralPath $ExtractDir
  } else {
    Get-ChildItem -LiteralPath $ExtractDir -Directory | Select-Object -First 1
  }
  if ($null -eq $SourceDir) { throw '下载内容不完整。' }
  if (-not (Test-Path (Join-Path $SourceDir.FullName 'package.json'))) {
    throw '下载内容不完整。'
  }

  # BEGIN INSTALL SOURCE VERIFICATION
  $ReleaseGuard = @'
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

verifyInstallSource({appDir:process.argv[2],sourceDir:process.argv[3],targetCommit:process.argv[4],requestedCommit:process.argv[5] === '-' ? '' : process.argv[5],sourceCache:process.argv[6],sourceKind:process.argv[7],runtimePaths:process.argv.slice(8)})
'@
  $GuardRequestedCommit = if ($RequestedCommit) { $RequestedCommit } else { '-' }
  $SourceKind = if ($UsedGit) { 'git' } elseif ($UsedCdn) { 'cdn' } else { 'archive' }
  $SavedOutputEncoding = $OutputEncoding
  try {
    $OutputEncoding = New-Object Text.UTF8Encoding($false)
    $ReleaseGuard | & node --input-type=module - $AppDir $SourceDir.FullName $TargetCommit $GuardRequestedCommit $SourceCache $SourceKind @RuntimePaths
    Assert-LastCommand '下载构建未通过运行清单或防降级校验，现有安装未覆盖。'
  } finally { $OutputEncoding = $SavedOutputEncoding }
  # END INSTALL SOURCE VERIFICATION

  # Read compatibility from the downloaded release before installing missing tools.
  $CompatibilityScript = Join-Path $SourceDir.FullName 'bin\dsh-compatibility.mjs'
  $AdaptedDshVersion = (& node $CompatibilityScript --version)
  Assert-LastCommand '读取 DSH 适配版本失败。'
  $AdaptedDshVersion = $AdaptedDshVersion.Trim()
  & node $CompatibilityScript --notice $InstallHost
  Assert-LastCommand '读取 DSH 兼容提示失败。'
  $MissingPackages = @()
  $PnpmCommand = Resolve-Command 'pnpm'
  $PnpmNeedsInstall = $false
  if ($InstallHost -eq 'cli') {
    if ($null -eq $PnpmCommand) {
      $PnpmNeedsInstall = $true
    }
    else {
      try { $PnpmNeedsInstall = ((& $PnpmCommand --version).Trim() -ne $PnpmVersion) }
      catch { $PnpmNeedsInstall = $true }
    }
  }
  if ($PnpmNeedsInstall) { $MissingPackages += "pnpm@$PnpmVersion" }
  if ($MissingPackages.Count -gt 0) {
    Write-Host ("正在安装缺失依赖：" + ($MissingPackages -join '、') + '……')
    New-Item -ItemType Directory -Force -Path $RuntimeRoot | Out-Null
    & $NpmCommand install --global --prefix $RuntimeRoot @MissingPackages
    Assert-LastCommand 'pnpm 或 DeepSeek Harness 安装失败。'
  }
  $PnpmCommand = Resolve-Command 'pnpm'
  if ($null -eq $PnpmCommand) { throw '未找到 pnpm。Desktop 版请从 DSH Desktop 托盘打开 DSH Terminal 后运行本命令。' }
  $DshCommand = Resolve-Command 'dsh'
  if ($InstallHost -ne 'cli' -and $null -eq $DshCommand) { throw '未找到 DSH。Desktop 版请从 DSH Desktop 托盘打开 DSH Terminal 后运行本命令。' }

  # Validate before replacing any installed application files.
  if ($InstallHost -ne 'cli') {
    $CurrentDshVersion = (& $DshCommand --version)
    Assert-LastCommand '无法读取宿主 DSH 版本。'
    & node $CompatibilityScript --check $InstallHost ($CurrentDshVersion -join "`n")
    Assert-LastCommand '宿主 DSH 版本不兼容，尚未覆盖程序文件。'
  }

  $OldLauncher = Join-Path $AppDir 'bin\dsh-tavern.mjs'
  if ($InstallHost -eq 'cli' -and (Test-Path $OldLauncher)) {
    & node $OldLauncher stop
    Assert-LastCommand '旧服务未能安全停止，尚未覆盖程序文件。'
  }

  New-Item -ItemType Directory -Force -Path $AppDir | Out-Null
  # 覆盖程序文件但不删除旧目录，因此未被发布包跟踪的 data\ 用户数据会保留。
  Get-ChildItem -LiteralPath $SourceDir.FullName -Force | Copy-Item -Destination $AppDir -Recurse -Force
  if ($UsedCdn -and (Test-Path (Join-Path $AppDir '.dsh-tavern-release.json'))) {
    Remove-Item -LiteralPath (Join-Path $AppDir '.dsh-tavern-release.json') -Force
  }
  if ($TargetCommit -match '^[0-9a-fA-F]{40}$') {
    $ReleaseJson = @{ commit = $TargetCommit; installedAt = [DateTime]::UtcNow.ToString('o') } | ConvertTo-Json
    [IO.File]::WriteAllText((Join-Path $AppDir '.dsh-tavern-release.json'), $ReleaseJson, (New-Object Text.UTF8Encoding($false)))
  }

  if ($InstallHost -eq 'desktop') {
    Write-Host '正在准备 Windows Desktop 包管理环境……'
    $PackageManagerBin = (& node (Join-Path $AppDir 'bin\desktop-package-manager.mjs'))
    Assert-LastCommand '准备 Desktop 包管理环境失败。'
    $PackageManagerBin = ($PackageManagerBin -join "`n").Trim()
    if (-not (Test-Path -LiteralPath (Join-Path $PackageManagerBin 'pnpm.cmd'))) { throw 'Desktop 包管理入口未生成。' }
    $env:Path = "$PackageManagerBin;$env:Path"
    $PnpmCommand = Join-Path $PackageManagerBin 'pnpm.cmd'
  }
  Write-Host '正在安装程序依赖……'
  & $PnpmCommand --dir $AppDir install --frozen-lockfile
  Assert-LastCommand '程序依赖安装失败。'

  Write-Host '正在配置 Tavern……'
  & node (Join-Path $AppDir 'bin\dsh-tavern.mjs') install --host $InstallHost
  Assert-LastCommand 'Tavern profile 安装失败。'
  if ($InstallHost -eq 'desktop') {
    Write-Host 'DSH Tavern Desktop 版安装完成。'
    Write-Host '请重启 DSH Desktop，再从托盘的 Profile 菜单切换到 tavern。'
  }
  else {
    & node (Join-Path $AppDir 'bin\dsh-tavern.mjs') start
    Assert-LastCommand 'DSH Tavern 启动失败。'
    Write-Host 'DSH Tavern 安装完成。请使用上方完整访问地址，或运行 dsh-tavern open 打开网页。'
    Write-Host '新开 PowerShell 后可用 dsh-tavern start、open、stop、restart、status。更新请重新执行本分支 README 里的安装命令。'
  }
}
catch {
  throw ("安装失败：" + $_.Exception.Message)
}
finally {
  $env:npm_config_registry = $PreviousNpmRegistry
  $env:pnpm_config_registry = $PreviousPnpmRegistry
  $env:DSH_HOME = $PreviousDshHome
  $env:DSH_TAVERN_CLI_HOME = $PreviousCliHome
  $env:DSH_TAVERN_LEGACY_DSH_HOME = $PreviousLegacyHome
  $env:Path = $PreviousPath
  if (Test-Path $TempDir) {
    Remove-Item -LiteralPath $TempDir -Recurse -Force
  }
}
