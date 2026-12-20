import {createHash} from 'node:crypto'
import {Worker} from 'node:worker_threads'
import {safeOutboundFetch} from './outbound-network-policy.js'
import {projectOriginalSpHostScript,installedSpPin} from './sp-current.js'
import {rememberCompiledMvuPlan} from './mvu-companion-plan.js'
// Verified against the user's installed shujuku extension git origin.
export const SP_ORIGINAL_REPOSITORY='https://github.com/AlbusKen/shujuku'
const digest=text=>createHash('sha256').update(text).digest('hex')
export function githubExtensionSource(value,ref='main'){
 if(String(value).replace(/\.git$/,'').replace(/\/$/,'')!==SP_ORIGINAL_REPOSITORY)throw Error('当前登记的原仓库为 '+SP_ORIGINAL_REPOSITORY)
 if(typeof ref!=='string'||!ref||ref.length>200||!/^[-\w./]+$/.test(ref)||ref.includes('..'))throw Error('扩展版本引用无效')
 return {repository:SP_ORIGINAL_REPOSITORY,owner:'AlbusKen',repo:'shujuku',ref}
}
async function limitedText(response,limit){if(!response.ok)throw Error('读取扩展仓库失败：HTTP '+response.status);let bytes=0;const chunks=[];for await(const chunk of response.body){bytes+=chunk.length;if(bytes>limit)throw Error('扩展文件超过大小限制');chunks.push(chunk)}return Buffer.concat(chunks).toString('utf8')}
export async function fetchOriginalExtension(repository=SP_ORIGINAL_REPOSITORY,ref='main',{request,lookup}={}){
 const transport=request;request=(url,init)=>safeOutboundFetch(url,init,{fetcher:transport,lookup})
 const source=githubExtensionSource(repository,ref),headers={Accept:'application/vnd.github+json','User-Agent':'dsh-tavern-extension-host'}
 const revision=JSON.parse(await limitedText(await request('https://api.github.com/repos/AlbusKen/shujuku/commits/'+encodeURIComponent(ref),{headers,redirect:'error',signal:AbortSignal.timeout(30000)}),2000000))
 const commit=revision.sha;if(!/^[0-9a-f]{40}$/.test(commit||''))throw Error('仓库未返回有效提交版本')
 const base='https://raw.githubusercontent.com/AlbusKen/shujuku/'+commit+'/'
 const manifest=JSON.parse(await limitedText(await request(base+'manifest.json',{redirect:'error',signal:AbortSignal.timeout(30000)}),200000))
 if(!manifest||typeof manifest.js!=='string'||!manifest.js||typeof manifest.version!=='string')throw Error('仓库缺少 SillyTavern manifest.json 入口或版本')
 const names=[manifest.js,...(manifest.css?[manifest.css]:[])];if(names.some(n=>typeof n!=='string'||!/^[\w./ -]+$/.test(n)||n.startsWith('/')||n.split('/').includes('..')))throw Error('扩展入口文件路径无效')
 const files={};for(const name of names){const text=await limitedText(await request(base+name.split('/').map(encodeURIComponent).join('/'),{redirect:'error',signal:AbortSignal.timeout(60000)}),24000000);files[name]={text,sha256:digest(text)}}
 return {repository:source.repository,ref,commit,manifest,files}
}
export function validateOriginalExtension(value){
 const source=githubExtensionSource(value?.repository,value?.ref),commit=String(value?.commit||'');if(!/^[0-9a-f]{40}$/.test(commit))throw Error('原扩展提交号无效')
 const manifest=value.manifest,files=value.files;if(!manifest||!files||typeof manifest.js!=='string'||typeof manifest.version!=='string')throw Error('原扩展缺少清单和代码')
 const entries=[manifest.js,...(manifest.css?[manifest.css]:[])];let size=0
 for(const name of entries){if(!/^[\w./ -]+$/.test(name)||name.startsWith('/')||name.split('/').includes('..'))throw Error('扩展入口文件路径无效');const file=files[name];if(!file||typeof file.text!=='string'||digest(file.text)!==file.sha256)throw Error('原扩展文件校验失败：'+name);size+=Buffer.byteLength(file.text)}
 const pin=installedSpPin(manifest,files[manifest.js].sha256)
 if(commit!==pin.commit)throw Error('原扩展提交版本与已核对的数据库版本不符')
 if(size>32000000)throw Error('原扩展包超过 32 MB')
 return {repository:source.repository,ref:source.ref,commit,manifest:structuredClone(manifest),files:Object.fromEntries(entries.map(name=>[name,structuredClone(files[name])]))}
}
export function assertOriginalSpRollbackReceipt(result){
 const proof=result?.receipt;
 if(result?.success!==true||result.materialized!==true||!proof||typeof proof.liveFingerprint!=='string'||!proof.liveFingerprint||proof.liveFingerprint!==proof.persistedFingerprint||!Array.isArray(proof.proofs)||!proof.proofs.length||proof.proofs.some(row=>typeof row.isolationCode!=='string'||!row.liveFingerprint||row.liveFingerprint!==row.persistedFingerprint||!row.hiddenFingerprint||row.hiddenFingerprint!==row.persistedHiddenFingerprint))throw new Error('SP 原包回退证明缺失或指纹不一致；当前剧情与原始恢复副本已保留');
 return result;
}
export function assertOriginalSpDeletionReceipt(result,keep){
 const valid=result?.success===true&&result.deletion===true&&result.kept===keep&&Number.isSafeInteger(result.deleted)&&result.deleted>0&&Array.isArray(result.changed)&&Array.isArray(result.proofs)
  &&result.changed.every(row=>Number.isSafeInteger(row?.index)&&row.index>=0&&row.index<keep&&typeof row.before==='string'&&row.fields&&typeof row.fields==='object'&&!Array.isArray(row.fields))
  &&result.proofs.every(row=>typeof row?.isolationCode==='string'&&typeof row.fingerprint==='string')
 if(!valid)throw Error('SP 原包删楼回执不完整，未回退；当前剧情与原始恢复副本已保留')
 return result
}
const scriptCache=new Map()
const scriptKey=original=>digest(JSON.stringify([original.repository,original.ref,original.commit,original.manifest,Object.entries(original.files).map(([path,file])=>[path,file.sha256])]))
function rememberScript(key,script){
 if(scriptCache.size>=2)scriptCache.delete(scriptCache.keys().next().value)
 scriptCache.set(key,script)
 return script
}
export function originalExtensionScript(original){
 if(!original)return null
 const key=scriptKey(original)
 if(scriptCache.has(key))return scriptCache.get(key)
 const source=projectOriginalSpHostScript(original)
 const content='/* tavernOriginalUi: extension-sp-database */\nconst __dshUiStorage=globalThis.__dshTavernStorageFor(getScriptId());\nawait globalThis.__dshInstallExtensionHost('+JSON.stringify({id:'sp-database',name:original.manifest.display_name,version:original.manifest.version,commit:original.commit,style:''})+');\nconst window=globalThis.__dshExtensionWindow,parent=window,top=window,self=window;const $=window.jQuery,jQuery=$;\n'+source+'\nawait globalThis.__dshConnectOriginalDatabase();\neventOn("DSH_SP_DRAIN",()=>{});\neventOn("DSH_SP_ROLLBACK_CHECKPOINT",async request=>{request.receipt=await window.AutoCardUpdaterAPI.__dshMaterializeRollbackCheckpoint();});\neventOn("DSH_SP_ROLLBACK_DELETE",async request=>{request.receipt=await window.AutoCardUpdaterAPI.__dshDeleteRollbackFloors(request);});'
 const script={type:'script',id:'extension-sp-database',name:original.manifest.display_name||'SP·数据库',enabled:true,content,scope:'extension',extension:true,data:{}}
 return rememberScript(key,script)
}

// One private channel for this exact, already validated package. Only publish
// after a clean exit. On any miss the synchronous reader remains authoritative.
export function startOriginalScriptCompiler(original,isCurrent){
 const key=scriptKey(original)
 if(scriptCache.has(key))return
 return startProjectionCompiler(original,result=>{
  const script=result?.script
  if(script?.id!=='extension-sp-database'||typeof script.content!=='string'||!script.content||!isCurrent()||scriptCache.has(key))return
  rememberScript(key,script)
  rememberCompiledMvuPlan(script.content,result.plan)
 })
}

export function startProjectionCompiler(workerData,publish){
 let worker
 try{
  worker=new Worker(new URL('./tavern-original-compiler.js',import.meta.url),{workerData,execArgv:[],env:{}})
 }catch{return}
 let finish,output,cancelled=false
 const ready=new Promise(resolve=>{finish=resolve})
 const cancel=()=>{
  if(cancelled)return
  cancelled=true
  clearTimeout(timer)
  void worker.terminate().catch(()=>{})
  finish()
 }
 const timer=setTimeout(cancel,10000).unref()
 worker.once('message',result=>{output=result})
 worker.once('messageerror',cancel)
 worker.once('error',cancel)
 worker.once('exit',code=>{
  clearTimeout(timer)
  if(!cancelled&&code===0&&output!==undefined)publish(output)
  finish()
 })
 worker.unref()
 return {cancel,ready,wait(){worker.ref();return ready}}
}
