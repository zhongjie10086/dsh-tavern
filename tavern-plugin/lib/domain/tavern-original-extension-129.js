import {adaptSp129Continuation} from './sp129-continuation.js'
import {adaptSp129ManualRefill} from './sp129-manual-refill.js'
import {adaptSp129VectorTasks} from './sp129-vector-tasks.js'
import {adaptSp129NativeInput} from './sp129-native-input.js'
import {adaptSp129TemplateCheckpoint} from './sp129-template-checkpoint.js'
import {adaptSp129StorageNotification,adaptSp129VectorNotification} from './sp129-storage-notification.js'
import {adaptSp129BridgeSource} from './sp129-bridge-source.js'
import {adaptSp142Worldbook} from './sp142-worldbook.js'
import {createHash} from 'node:crypto'
import {parse} from 'acorn'
import {projectParsedTavernHostScript} from './tavern-host-script-projection.js'
import {createSp129Context} from './sp129-source.js'
import {adaptSp129Data} from './sp129-data.js'
import {adaptSp129Work} from './sp129-work.js'
import {adaptSp129Recovery} from './sp129-recovery.js'
import {adaptSp129Lifecycle} from './sp129-lifecycle.js'
import {adaptSp129Quiet} from './sp129-quiet.js'
import {adaptSp129OwnedTask} from './sp129-owned-task.js'

export const SP129_COMMIT='85eaa78ab6908adc84a2ef5c5278f25e8d296317'
export const SP129_SOURCE_SHA256='afc83e77a113ec4a37c422c0dc4dfd1c7b7f52bdc8237f5e8f7c6ea5d408ee48'
export const SP142_COMMIT='f6bc28755bc59dea023feccbbd628a89cd1a4ec9'
export const SP142_SOURCE_SHA256='934d75d3d55882d918a9dbe8de05ece0cb13d0a48e02d477634d7da18c9170e8'
export const SP219_COMMIT='c63deb6de09bb41ef26e3fe41a7a8da36ce4338e'
export const SP219_SOURCE_SHA256='15ee42060caebfd444326d4fba0f107dcacc17424f769472a5284fb9e91a4a0f'
// Pin the installed entry bytes, including the checkout's line endings.
const pins=new Map([
 ['1.2.9',Object.freeze({commit:SP129_COMMIT,digest:SP129_SOURCE_SHA256})],
 ['1.4.2',Object.freeze({commit:SP142_COMMIT,digest:SP142_SOURCE_SHA256})],
 ['2.1.9',Object.freeze({commit:SP219_COMMIT,digest:SP219_SOURCE_SHA256})]
])
export const ownedOriginalSpVersion=version=>pins.has(version)
export function installedSpPin(manifest){
 const version=manifest?.version
 if(!['1.4.2','2.1.9'].includes(version)||manifest.js!=='index.js'||manifest.css||manifest.requires?.length||manifest.generate_interceptor)
  throw Error('SP '+version+' 原包入口清单与已验证的 1.4.2、2.1.9 不符')
 if(version==='2.1.9'&&(manifest.display_name!=='龙血玄黄·数据库 2.1.9'||manifest.loading_order!==200||
    !Array.isArray(manifest.requires)||!Array.isArray(manifest.optional)||manifest.optional.length||manifest.auto_update!==false))
  throw Error('SP 2.1.9 原包清单的依赖或启动方式改变')
 return pins.get(version)
}
let prepared

export function projectOriginalSp129(original) {
 return projectSp129(original)
}
// Keep the final syntax check, handing its transient AST straight to the next
// projection. A prepared-source hit can use the existing host source cache.
export function projectOriginalSp129HostScript(original) {
 return projectSp129(original,parsed=>projectParsedTavernHostScript(parsed,{storageOwner:true}))
}
function projectSp129(original,consumeParsed) {
 const file=original?.files?.[original?.manifest?.js],source=file?.text
 const version=original?.manifest?.version
 const pin=pins.get(version)
 if(!pin||original.commit!==pin.commit||typeof source!=='string')throw Error('数据库 '+version+' 原包身份与已验证版本不符')
 if(version!=='1.2.9')installedSpPin(original.manifest)
 const {digest}=pin
 if(prepared?.source===source&&file.sha256===digest)return consumeParsed?consumeParsed({source:prepared.projected}):prepared.projected
 if(file.sha256!==digest||createHash('sha256').update(source).digest('hex')!==digest)throw Error('数据库 '+version+' 原包内容与已验证版本不符')
 const context=createSp129Context(source,version)
 adaptSp142Worldbook(context)
 adaptSp129Data(context)
 adaptSp129Work(context)
 adaptSp129Recovery(context)
 adaptSp129Lifecycle(context)
 adaptSp129Quiet(context)
 adaptSp129NativeInput(context)
 adaptSp129TemplateCheckpoint(context)
 adaptSp129StorageNotification(context)
 adaptSp129VectorNotification(context)
 adaptSp129BridgeSource(context)
 adaptSp129VectorTasks(context)
 adaptSp129ManualRefill(context)
 adaptSp129Continuation(context)
 adaptSp129OwnedTask(context)
 const projected=context.apply()
 // A syntactically invalid projection must fail before replacing an installed
 // package. This does not execute the publisher's source or certify business use.
 const tree=parse(projected,{ecmaVersion:'latest',sourceType:'module'})
 prepared={source,projected}
 return consumeParsed?consumeParsed({source:projected,tree}):projected
}
