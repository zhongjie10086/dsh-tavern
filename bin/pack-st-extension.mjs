import {createHash} from 'node:crypto'
import {open, readFile, realpath, unlink} from 'node:fs/promises'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {SP_EXTENSION_PACKAGE} from '../tavern-plugin/lib/domain/tavern-extension-runtime.js'
import {SP_ORIGINAL_REPOSITORY} from '../tavern-plugin/lib/domain/tavern-original-extension.js'
import {SP142_COMMIT,SP142_SOURCE_SHA256} from '../tavern-plugin/lib/domain/tavern-original-extension-129.js'
import {collectFrontendGraph} from '../tavern-plugin/lib/domain/frontend-module-graph.js'
import {frontendEntryPath,frontendScriptContent,ST_FRONTEND_MODULES} from '../tavern-plugin/lib/domain/tavern-github-script.js'
import {supportsRubyGenerationInterceptor} from '../tavern-plugin/lib/domain/st-generation-interceptor.js'

const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
function inside(root,file){
  const relative=path.relative(root,file)
  return relative!==''&&!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)
}

/** Package only the selected extension's reachable files, without running its code. */
export async function packInstalledExtension(directory, {whiteboxTools = false} = {}){
  const root=await realpath(directory),folder=path.basename(root),files={}
  let total=0
  async function read(name,limit){
    const relative=decodeURIComponent(name.split(/[?#]/)[0])
    if(relative.split('/').some(part=>part.startsWith('.')||!part)||relative.includes('\\')||relative.includes(':'))throw Error('扩展文件路径无效：'+name)
    const resolved=await realpath(path.join(root,relative))
    if(!inside(root,resolved))throw Error('扩展依赖超出所选目录：'+name)
    const file=await open(resolved,'r')
    try{
      const stat=await file.stat()
      if(!stat.isFile()||stat.size>limit||total+stat.size>12_000_000)throw Error('扩展文件超过脚本库容量：'+name)
      const bytes=await file.readFile()
      if(bytes.length!==stat.size)throw Error('读取期间扩展文件发生变化：'+name)
      total+=bytes.length;files[name]=digest(bytes);return bytes
    }finally{await file.close()}
  }
  let manifest=JSON.parse(await read('manifest.json',200_000))
  const adapters = new Map()
  const adapterName = 'dsh-whitebox-offline.js'
  const isWhitebox = manifest.display_name === 'LittleWhiteBox' && manifest.version === '3.2.9' &&
    manifest.js === 'dist/host/plugin.js' && manifest.generate_interceptor === 'xiaobaixGenerateInterceptor'
  if (whiteboxTools) {
    if (!isWhitebox) {
      throw Error('离线工具需要 LittleWhiteBox 3.2.9 的原版安装目录')
    }
    for (const part of ['entry','host','menu','archive','audio']) {
      const name = part === 'entry' ? adapterName : 'dsh-whitebox-'+part+'.js'
      const bytes = await readFile(new URL('./whitebox/'+part+'.js', import.meta.url))
      adapters.set(name,bytes)
      files[name] = digest(bytes)
    }
    manifest = {display_name:'LittleWhiteBox · 离线工具', version:manifest.version, js:adapterName}
  }
  if(!manifest.display_name||typeof manifest.version!=='string')throw Error('需要浏览器扩展 manifest.json')
  if (isWhitebox && !whiteboxTools) {
    throw Error('整包入口需要 xiaobaixGenerateInterceptor 和原版宿主。要使用已适配的本地模块，请在命令末尾添加 --whitebox-offline-tools')
  }
  if(folder.toLowerCase()==='shujuku'||/^龙血玄黄·数据库(?:\s|$)/u.test(manifest.display_name)){
    // This database owns durable chat writes. Load its pinned entry through
    // the extension installer, which verifies the projection before switching.
    if(manifest.version!=='1.4.2'||manifest.js!=='index.js'||manifest.css||manifest.requires?.length||manifest.generate_interceptor)throw Error('本机数据库包的清单不匹配已验证的 1.4.2 原版，请使用数据库扩展安装器')
    const source=await read(manifest.js,12_000_000)
    if(files[manifest.js]!==SP142_SOURCE_SHA256)throw Error('本机数据库 1.4.2 入口与固定原版摘要不符')
    return {...SP_EXTENSION_PACKAGE,name:manifest.display_name,version:manifest.version,original:{
      repository:SP_ORIGINAL_REPOSITORY,ref:SP142_COMMIT,commit:SP142_COMMIT,manifest,
      files:{[manifest.js]:{sha256:SP142_SOURCE_SHA256,text:source.toString('utf8')}}
    }}
  }
  if(manifest.requires?.length)throw Error('此扩展需要独立宿主适配：'+manifest.requires.join(', '))
  const entry=frontendEntryPath(manifest.js)
  // Original relative imports climb from the installation into ST's public directory.
  // Link these imports to the packaged integration without changing upstream source.
  const offlineHost = {
    'extensions.js':['getContext','extension_settings','writeExtensionField'],
    'script.js':['characters','this_chid','saveSettingsDebounced','eventSource','event_types','updateMessageBlock'],
    'popup.js':['callGenericPopup','POPUP_TYPE'], 'group-chats.js':['selected_group'],
    'utils.js':['findChar','download'],
    'slash-commands/SlashCommand.js':['SlashCommand'], 'slash-commands/SlashCommandParser.js':['SlashCommandParser'],
    'slash-commands/SlashCommandArgument.js':['ARGUMENT_TYPE','SlashCommandArgument','SlashCommandNamedArgument'], 'slash-commands/SlashCommandAbortController.js':['SlashCommandAbortController']
  }
  const modules = whiteboxTools ? {...ST_FRONTEND_MODULES,...offlineHost} : ST_FRONTEND_MODULES
  const graph=await collectFrontendGraph({entry,css:manifest.css?frontendEntryPath(manifest.css):null,known:modules,
    read:(name,limit)=>adapters.get(name) ?? read(name,name===entry?10_000_000:limit)})
  if (whiteboxTools) {
    for (const [name,file] of Object.entries(graph.files)) {
      if (adapters.has(name)) continue
      for (const link of file.edits) {
        if (link.kind === 'builtin' && Object.hasOwn(offlineHost,link.path)) {
          link.kind = 'module'
          link.path = 'dsh-whitebox-host.js'
        }
      }
    }
  }
  if(manifest.generate_interceptor&&!supportsRubyGenerationInterceptor(manifest.generate_interceptor,manifest.version,files))throw Error('此扩展需要独立宿主适配：'+manifest.generate_interceptor)
  const id='local-'+digest(folder.toLowerCase() + (whiteboxTools ? '/offline-tools' : '')).slice(0,24),revision=digest(JSON.stringify(files))
  const content=frontendScriptContent({id,name:manifest.display_name,version:manifest.version,commit:revision,
    base:'https://local-extension.invalid/scripts/extensions/third-party/'+encodeURIComponent(folder)+'/',modules:ST_FRONTEND_MODULES,graph,...(manifest.generate_interceptor==='rubyAgentGenerationInterceptor'?{rubyAgent:true}:{})})
  if(content.length>12_000_000)throw Error('扩展包超过脚本库的 12 MB 内容上限')
  return {type:'script',id,name:manifest.display_name,enabled:true,extension:true,content,data:{},
    info:'本机扩展 '+folder+' · '+manifest.version+' · '+revision,localExtension:{folder,version:manifest.version,files,warnings:graph.warnings,...(manifest.generate_interceptor?{generateInterceptor:manifest.generate_interceptor}:{})}}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{
    const [directory,output,mode,...extra]=process.argv.slice(2)
    if(extra.length || (mode && mode !== '--whitebox-offline-tools'))throw Error('未知打包模式')
    if(!directory||!output)throw Error('用法：node bin/pack-st-extension.mjs <已安装扩展目录> <新输出 JSON> [--whitebox-offline-tools]')
    const root=await realpath(directory),out=path.join(await realpath(path.dirname(output)),path.basename(output))
    if(inside(root,out))throw Error('请将输出文件保存在原扩展目录之外')
    const script=await packInstalledExtension(root,{whiteboxTools:mode==='--whitebox-offline-tools'}),file=await open(out,'wx',0o600)
    try{await file.writeFile(JSON.stringify(script));await file.close()}catch(error){await file.close();await unlink(out);throw error}
    console.log(script.original?'SP '+script.version+' 已打包，可在数据库扩展管理中导入 '+out:script.name+' '+script.localExtension.version+' 已打包，可在脚本管理中导入 '+out)
  }catch(error){console.error(error.message);process.exitCode=1}
}
