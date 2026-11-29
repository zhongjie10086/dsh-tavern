import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

const directory = 'examples/lighthouse-stage'
const names = ['README.md','灯塔值班.dshcard','灯塔值班-1.1.dshcard']
const fullCommit = /^[a-f0-9]{40}$/i
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const missing = error => { if (error.code !== 'ENOENT') throw error; return null }

// An update runs the already-installed bootstrap. Before lighthouse-stage was
// added to its allowlist, even a complete Git fetch yielded an incomplete copy.
export async function restoreReleaseExamples({sourceRoot,home,commitUrl,env=process.env}) {
  const manifestBytes = await readFile(path.join(sourceRoot,'dsh-tavern-runtime.json')).catch(missing)
  if (!manifestBytes) return
  const manifest = JSON.parse(manifestBytes)
  const entries = names.map(name => manifest.files?.find(row => row.path === directory+'/'+name))
  if (entries.every(row => !row)) return // A development checkout or an older release.
  if (!fullCommit.test(manifest.revision) || entries.some(row => !row || !/^[a-f0-9]{64}$/i.test(row.sha256) || !Number.isSafeInteger(row.size) || row.size <= 0 || row.size > 16*1024*1024)) throw Error('灯塔示例发行清单不完整')
  for (const relative of ['examples',directory]) {
    const folder = path.join(sourceRoot,relative)
    const info = await lstat(folder).catch(missing)
    if (info && !info.isDirectory()) throw Error('示例目录不是本机普通目录：'+relative)
    if (!info) await mkdir(folder)
  }
  const cache = path.join(home,'source-cache','dsh-tavern.git')
  const stamp = await readFile(path.join(sourceRoot,'.dsh-tavern-release.json'),'utf8').catch(missing)
  const commit = stamp && JSON.parse(stamp).commit
  const cacheInfo = fullCommit.test(commit) && await lstat(path.join(cache,'HEAD')).catch(missing)
  for (const row of entries) {
    const target = path.join(sourceRoot,row.path)
    const info = await lstat(target).catch(missing)
    if (info && !info.isFile()) throw Error('示例路径不是普通文件：'+row.path)
    const valid = bytes => bytes.length === row.size && digest(bytes) === row.sha256
    if (info?.size === row.size && valid(await readFile(target))) continue
    let contents
    if (cacheInfo) {
      contents = execFileSync('git',['--git-dir='+cache,'show',commit+':'+row.path],{windowsHide:true,maxBuffer:row.size+65536})
    } else {
      if (/^(1|true)$/i.test(env.DSH_TAVERN_OFFLINE || '')) throw Error('离线安装缺少已发布示例：'+row.path)
      const repo = env.DSH_TAVERN_REPOSITORY || new URL(commitUrl).pathname.split('/').slice(2,4).join('/')
      const root = env.DSH_TAVERN_CDN_ROOT_URL || 'https://cdn.jsdelivr.net/gh/'+repo
      const url = root.replace(/\/$/,'')+'@'+manifest.revision+'/'+row.path.split('/').map(encodeURIComponent).join('/')
      const response = await fetch(url,{signal:AbortSignal.timeout(30000)})
      if (!response.ok) throw Error('无法读取已发布示例：'+row.path+' (HTTP '+response.status+')')
      contents = Buffer.from(await response.arrayBuffer())
    }
    if (!valid(contents)) throw Error('示例大小或 SHA-256 与发行清单不符：'+row.path)
    const temporary = target+'.'+randomUUID()+'.tmp'
    try {
      await writeFile(temporary,contents,{flag:'wx'})
      await rename(temporary,target)
    } finally { await rm(temporary,{force:true}) }
  }
}
