import {adaptSpContinuation} from './sp-original-continuation.js'
import {adaptSpManualRefill} from './sp-original-manual-refill.js'
import {adaptSpVectorTasks} from './sp-original-vector-tasks.js'
import {adaptSpNativeInput} from './sp-original-native-input.js'
import {adaptSpTemplateCheckpoint} from './sp-original-template-checkpoint.js'
import {adaptSpStorageNotification,adaptSpVectorNotification} from './sp-original-storage-notification.js'
import {adaptSpBridgeSource} from './sp-original-bridge-source.js'
import {adaptSpWorldbook} from './sp-original-worldbook.js'
import {createHash} from 'node:crypto'
import {parse} from 'acorn'
import {projectParsedTavernHostScript} from './tavern-host-script-projection.js'
import {createSpContext} from './sp-original-source.js'
import {adaptSpData} from './sp-original-data.js'
import {adaptSpWork} from './sp-original-work.js'
import {adaptSpRecovery} from './sp-original-recovery.js'
import {adaptSpLifecycle} from './sp-original-lifecycle.js'
import {adaptSpQuiet} from './sp-original-quiet.js'
import {adaptSpOwnedTask} from './sp-original-owned-task.js'

// One published revision. Windows checkouts of that revision may use CRLF.
// Never accept a recompressed, locally edited or differently built entry.
export const SP_VERSION='2.2.0'
export const SP_COMMIT='f34c02b07ffe37cf85d55ee063902d4c02382c85'
export const SP_SOURCE_SHA256='3ec66b5220491074b1009eac193d4ff31fe8340376e32be28584158234585c58'
const checkoutDigest='119dd782f93edd54e154b9c0819e91d47a626b1520556a6400be225571fc998a'
export const ownedOriginalSpVersion=version=>version===SP_VERSION
export function installedSpPin(manifest, digest=SP_SOURCE_SHA256){
 if(!ownedOriginalSpVersion(manifest?.version))throw Error('当前仅适配 SP '+SP_VERSION+'，请更新原版数据库后重新安装。')
 if(manifest.js!=='index.js'||manifest.css||manifest.generate_interceptor||
    manifest.display_name!=='龙血玄黄·数据库 '+SP_VERSION||manifest.loading_order!==200||
    !Array.isArray(manifest.requires)||manifest.requires.length||!Array.isArray(manifest.optional)||manifest.optional.length||manifest.auto_update!==false)
  throw Error('SP '+SP_VERSION+' 原包清单中的入口、依赖或启动方式已改变')
 if(digest!==SP_SOURCE_SHA256&&digest!==checkoutDigest)throw Error('SP '+SP_VERSION+' 原包内容摘要与已验证版本不符')
 return {commit:SP_COMMIT,digest}
}
let prepared

export function projectOriginalSp(original) {
 return projectSp(original)
}
// Keep the final syntax check, handing its transient AST straight to the next
// projection. A prepared-source hit can use the existing host source cache.
export function projectOriginalSpHostScript(original) {
 return projectSp(original,parsed=>projectParsedTavernHostScript(parsed,{storageOwner:true}))
}
function projectSp(original,consumeParsed) {
 const file=original?.files?.[original?.manifest?.js],source=file?.text
 const version=original?.manifest?.version
 const pin=installedSpPin(original?.manifest,file?.sha256)
 if(original.commit!==pin.commit||typeof source!=='string')throw Error('数据库 '+version+' 原包身份与已验证版本不符')
 const {digest}=pin
 if(prepared?.source===source&&file.sha256===digest)return consumeParsed?consumeParsed({source:prepared.projected}):prepared.projected
 if(file.sha256!==digest||createHash('sha256').update(source).digest('hex')!==digest)throw Error('数据库 '+version+' 原包内容摘要与已验证版本不符')
 const context=createSpContext(source)
 adaptSpWorldbook(context)
 adaptSpData(context)
 adaptSpWork(context)
 adaptSpRecovery(context)
 adaptSpLifecycle(context)
 adaptSpQuiet(context)
 adaptSpNativeInput(context)
 adaptSpTemplateCheckpoint(context)
 adaptSpStorageNotification(context)
 adaptSpVectorNotification(context)
 adaptSpBridgeSource(context)
 adaptSpVectorTasks(context)
 adaptSpManualRefill(context)
 adaptSpContinuation(context)
 adaptSpOwnedTask(context)
 const projected=context.apply()
 // A syntactically invalid projection must fail before replacing an installed
 // package. This does not execute the publisher's source or certify business use.
 const tree=parse(projected,{ecmaVersion:'latest',sourceType:'module'})
 prepared={source,projected}
 return consumeParsed?consumeParsed({source:projected,tree}):projected
}
