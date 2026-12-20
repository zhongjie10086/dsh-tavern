import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'

/** One private transport to a persistent SP realm. Browser requests may attach
 * to it; they cannot choose a dispatcher, evaluate code or supply its lease. */
export function createTavernSpOwnerController({executor,dispatch,frontendDispatch,scope,retrySave,saveRecoveryState,now=Date.now,monotonicNow=()=>performance.now()}){
 const attachments=new Map(),retiredAttachments=new Map(),owners=new Map(),surfaces=new Map(),deliveries=new Map()
 const error=message=>new Error('SP 持久执行者：'+message)
 function pruneRetiredAttachments(){for(const[key,row]of retiredAttachments)if(now()>=row.expiresAt||!row.packageReplacement&&owners.get(row.entry.sessionId)!==row.entry.owner)retiredAttachments.delete(key)}
 function retainDetach(key,entry,packageReplacement=false){
  pruneRetiredAttachments();retiredAttachments.set(key,{entry,packageReplacement,expiresAt:now()+120000});
  while(retiredAttachments.size>128)retiredAttachments.delete(retiredAttachments.keys().next().value);
 }
 function caller(args,{retainedClose=false}={}){
  if(args?.scriptScope||args?.scriptId||!args?.runtimeId||!retainedClose&&!frontendDispatch.available(args.sessionId,args.runtimeId))throw error('游戏页面身份已失效')
 }
 function pendingProjectionFor(cause,identity){
  return cause?.code==='SP_OWNER_PROJECTION_PENDING'&&isDeepStrictEqual(cause.previousScope,identity)
 }
 function replacedPackage(previous,current){
  return previous.chatId===current.chatId&&previous.branchId===current.branchId&&previous.lifecycleRevision===current.lifecycleRevision&&
   previous.scriptId===current.scriptId&&previous.packageDigest!==current.packageDigest
 }
 async function current(args,{retainedClose=false,retiringIdentity,initialProjection=false}={}){
  caller(args,{retainedClose});let identity
  try{identity=await scope(args.sessionId,{initialProjection})}catch(cause){
   caller(args,{retainedClose})
   if(retiringIdentity&&pendingProjectionFor(cause,retiringIdentity))return null
   throw cause
  }
  caller(args,{retainedClose})
  if(retiringIdentity&&replacedPackage(retiringIdentity,identity))return null
  if(identity.chatId!==args.chatId||identity.lifecycleRevision!==args.lifecycleRevision||identity.sourceDigest!==args.sourceDigest)throw error('卡片、脚本或剧情版本已变化')
  return identity
 }
 async function attachment(args,{starting=false,retainedClose=false,retainedDetach=false,surfacePoll=false,snapshot=false}={}){
  caller(args,{retainedClose});if(retainedDetach||surfacePoll)pruneRetiredAttachments()
  const retained=retiredAttachments.get(args.capability)
  const entry=attachments.get(args.capability)||((retainedDetach||surfacePoll&&retained?.packageReplacement)?retained?.entry:undefined)
  if(!entry||entry.runtimeId!==args.runtimeId||entry.sessionId!==args.sessionId||entry.ownerId!==args.ownerId||
     entry.identity.chatId!==args.chatId||entry.identity.lifecycleRevision!==args.lifecycleRevision||entry.identity.sourceDigest!==args.sourceDigest)throw error('界面连接已经失效')
  if(snapshot){
   if(!entry.databaseReady||entry.identity.branchId!==args.branchId)throw error('原数据库尚未就绪或剧情分支已变化')
   // A cache publication can fail after attach, before the viewer refreshes.
   // Observation checks the live scope on both sides of this single status read.
   const ready=await executor.withOwnedInstance(args.sessionId,({runtimeId,hostAvailable,page})=>{
    if(runtimeId!==entry.owner.runtimeId||!hostAvailable)return false
    return page.evaluate(async()=>{
     const state=await window.__dshBackgroundEngine.ownedState()
     return state?.ready===true&&state.databaseReady===true&&!state.cacheRetryAvailable&&!state.initializationFailed&&!state.actualInitializationError
    })
   },{observe:true,expectedScope:entry.identity})
   if(!ready)throw error('原数据库尚未就绪')
   await executor.owned.assertOwner(args.sessionId,entry.owner.runtimeId,entry.identity)
   caller(args)
   if(!entry.databaseReady||attachments.get(args.capability)!==entry||entry.composerEpoch!==entry.owner.composerEpoch)throw error('界面连接已经失效')
   return entry
  }
  const identity=await current(args,{retainedClose,retiringIdentity:retainedDetach||surfacePoll?entry.identity:undefined})
  if(!identity)return {supersededEntry:entry}
  if(!isDeepStrictEqual(entry.identity,identity)||surfacePoll&&attachments.get(args.capability)!==entry)throw error('界面连接已经失效')
  if(!starting){await entry.owner.promise;await executor.owned.assertOwner(args.sessionId,entry.owner.runtimeId,identity)}entry.seenAt=now();return entry
 }
 async function assertSpAttachment({sessionId,runtimeId,initialScriptDatabase}){
  const {chatId,branchId,lifecycleRevision,ownerId,capability,sourceDigest}=initialScriptDatabase
  await attachment({sessionId,runtimeId,chatId,branchId,lifecycleRevision,ownerId,capability,sourceDigest},{snapshot:true})
 }
 async function prepare(args){
  const before=executor.owned.pendingPackageChange?.(args.sessionId)
  if(before)await before
  const identity=await current(args,{initialProjection:true})
  const during=executor.owned.pendingPackageChange?.(args.sessionId)
  if(during){await during;return prepare(args)}
  let owner=owners.get(args.sessionId)
  if(owner&&!isDeepStrictEqual(owner.identity,identity)){
   // Old viewers are already invalid under current(); they must not pin an
   // otherwise idle old realm. Only the executor may prove safe retirement.
   const previous=owner
   for(const[key,row]of attachments)if(row.owner===previous){if(replacedPackage(row.identity,identity))retainDetach(key,row,true);attachments.delete(key)}
   if(!previous.retiring)previous.retiring=(async()=>{
    if(typeof executor.owned.retire!=='function')throw error('旧原实例缺少安全退出入口')
    const result=await executor.owned.retire(args.sessionId)
    if(result?.released!==true)throw error('上一个剧情版本仍有未完成工作或未确认保存，暂不可切换')
    // onRetired runs only after real context closure and clears the old owner.
    // A success flag alone is not a substitute for that authoritative callback.
    if(owners.get(args.sessionId)===previous)throw error('旧原实例退出尚未获得确认')
   })().finally(()=>{delete previous.retiring})
   await previous.retiring
   if(!isDeepStrictEqual(await current(args),identity))throw error('退出期间剧情身份再次变化，请重新打开')
   owner=owners.get(args.sessionId)
   if(owner&&!isDeepStrictEqual(owner.identity,identity))throw error('上一个剧情版本的原实例尚未安全退出')
  }
  if(!owner){owner={id:randomUUID(),identity,runtimeId:null,initializing:true};owners.set(args.sessionId,owner);owner.promise=executor.owned.ensure(args.sessionId,identity).then(ready=>{owner.runtimeId=ready.runtimeId;owner.initializing=false;return ready},cause=>{owner.initializing=false;owner.initializationError=cause;throw cause});owner.promise.catch(()=>{})}
  for(const [key,value]of attachments)if(value.sessionId===args.sessionId){retainDetach(key,value);attachments.delete(key)}
  owner.composerEpoch=(owner.composerEpoch||0)+1;const composerEpoch=owner.composerEpoch;for(const[id,row]of surfaces)if(row.sessionId===args.sessionId&&row.composerEpoch!==undefined&&row.composerEpoch!==composerEpoch&&!(row.delivered&&replacedPackage(row.identity,identity))){surfaces.delete(id);clearTimeout(row.timer);row.reject(error('输入框界面已更换；旧操作不会自动重播'))}
  const capability=randomUUID();attachments.set(capability,{sessionId:args.sessionId,runtimeId:args.runtimeId,ownerId:owner.id,owner,identity,composerEpoch,seenAt:now()})
  return {ownerId:owner.id,capability,composerEpoch,sourceDigest:identity.sourceDigest,lifecycleRevision:identity.lifecycleRevision}
 }
 function canRetryCache(state,identity){
  return state?.cacheRetryAvailable===true&&state.ready===false&&state.databaseReady===false&&
   state.loaded===true&&state.subscriptionsReady===true&&Array.isArray(state.subscriptions)&&state.subscriptions.length>0&&
   state.subscriptions.every(name=>typeof name==='string'&&name.length>0)&&
   !state.initializationFailed&&!state.actualInitializationError&&state.chatId===identity.chatId&&
   state.sourceDigest===identity.sourceDigest&&state.lifecycleRevision===identity.lifecycleRevision
 }
 async function attach(args){
  const result=await resolveAttachment(args)
  const entry=attachments.get(result.capability)
  if(entry)entry.databaseReady=result.ready===true&&result.databaseReady===true&&!result.cacheRetryAvailable
  return result
 }
 async function resolveAttachment(args){
  let remaining=91000,last=monotonicNow(),chargedAt=-Infinity
  const charge=async()=>{
   const at=monotonicNow();if(at>=chargedAt&&at-chargedAt<250&&remaining>1000)return;chargedAt=at;let paused=false
   if(args.capability){const entry=await attachment(args,{starting:true});caller(args);if(attachments.get(args.capability)!==entry||entry.composerEpoch!==entry.owner.composerEpoch)throw error('等待期间界面连接已更换');paused=executor.owned.nativeDialogPending?.(args.sessionId)===true;if(paused&&executor.owned.keepNativeDialogAlive?.(args.sessionId)===false)throw error('原确认执行权已失效')}
   if(!paused)remaining-=Math.max(0,at-last);last=Math.max(last,at)
   if(remaining<=0)throw error('原插件初始化等待超时，原实例与任务保留')
  }
  const bounded=work=>new Promise((resolve,reject)=>{
   let timer,finished=false
   const finish=(ok,value)=>{if(finished)return;finished=true;clearTimeout(timer);ok?resolve(value):reject(value)}
   const monitor=async()=>{try{chargedAt=-Infinity;await charge();if(!finished)timer=setTimeout(monitor,Math.min(1000,remaining))}catch(cause){finish(false,cause)}}
   timer=setTimeout(monitor,Math.min(1000,remaining))
   Promise.resolve().then(work).then(async value=>{try{await charge();finish(true,value)}catch(cause){finish(false,cause)}},cause=>finish(false,cause))
  })
  if(!args.capability){const prepared=await bounded(()=>prepare(args));args={...args,...prepared}}
  const observed=await bounded(()=>attachment(args,{starting:true}));await observed.owner.promise;
  if(executor.owned.retainedNativeDialogPending?.(args.sessionId)===true)return {ready:false,dialogRecoveryRequired:true,ownerId:observed.ownerId,capability:args.capability,composerEpoch:observed.composerEpoch,executionOwner:observed.owner.runtimeId};
  const recovery=await executor.withOwnedInstance(args.sessionId,context=>({quarantined:context.quarantined,error:context.drainError,runtimeId:context.runtimeId}),{expectedScope:observed.identity});
  if(recovery.quarantined)return {ready:false,recoveryRequired:true,quarantined:true,error:recovery.error,ownerId:observed.ownerId,capability:args.capability,composerEpoch:observed.composerEpoch,executionOwner:recovery.runtimeId};
  const entry=await bounded(()=>attachment(args)),identity=entry.identity,runtimeId=entry.owner.runtimeId
  const pendingSave=typeof saveRecoveryState==='function'?await bounded(()=>saveRecoveryState(args.sessionId,runtimeId)):null;
  if(pendingSave?.required===true){if(await bounded(()=>attachment(args))!==entry)throw error('保存恢复期间界面连接已变化');return {ready:false,recoveryRequired:true,quarantined:false,error:pendingSave.error||'SP 正文优化结果尚未确认保存，请仅重试保存。',ownerId:entry.ownerId,capability:args.capability,composerEpoch:entry.composerEpoch,executionOwner:runtimeId};}
  const inOwner=work=>bounded(()=>executor.withOwnedInstance(args.sessionId,context=>{if(context.runtimeId!==runtimeId||!isDeepStrictEqual(context.scope,identity))throw error('等待初始化期间原执行者或剧情身份已变化');return work(context.page)}))
  if(args.refresh)await inOwner(page=>page.evaluate(expected=>window.__dshBackgroundRefresh(expected),args.expectedContextRevision))
  for(;;){
   if(await bounded(()=>attachment(args))!==entry)throw error('等待初始化期间界面连接已变化')
   const state=await inOwner(page=>page.evaluate(()=>window.__dshBackgroundEngine.ownedState()))
   if(state?.actualInitializationError||state?.initializationFailed)throw error(state.actualInitializationError||'原插件初始化失败，原实例保留')
   if(state&&(state.chatId!==identity.chatId||state.sourceDigest!==identity.sourceDigest||state.lifecycleRevision!==identity.lifecycleRevision))throw error('等待初始化期间原插件身份已变化')
   if(state?.cacheRetryAvailable===true){
    if(!canRetryCache(state,identity))throw error('原插件查看缓存恢复状态不完整')
    if(await bounded(()=>attachment(args))!==entry||entry.composerEpoch!==entry.owner.composerEpoch)throw error('缓存恢复期间界面连接已变化')
    return {...state,ownerId:entry.ownerId,capability:args.capability,composerEpoch:entry.composerEpoch,executionOwner:runtimeId,
     recoveryRequired:true,quarantined:false,error:'SP 原表已确认保存，仅查看缓存更新失败。请重试保存，无需重新填表。'}
   }
   if(state?.ready)return {...state,ownerId:entry.ownerId,capability:args.capability,composerEpoch:entry.composerEpoch,executionOwner:runtimeId}
   await bounded(()=>new Promise(resolve=>setTimeout(resolve,100)))
  }
 }
 async function emit(args){
  const entry=await attachment(args)
  if(typeof args.eventId!=='string'||!args.eventId||typeof args.name!=='string'||!Array.isArray(args.args))throw error('事件身份无效')
  const key=JSON.stringify([args.sessionId,entry.ownerId,args.eventId])
  const fingerprint=JSON.stringify([args.name,args.args,args.excludedScriptIds,args.onlyScriptIds])
  if(deliveries.has(key)){const old=deliveries.get(key);if(old.fingerprint!==fingerprint)throw error('事件编号被不同内容复用');return old.promise}
  const promise=executor.owned.emit(args.sessionId,args.name,args.args,{eventId:args.eventId,excludedScriptIds:args.excludedScriptIds,onlyScriptIds:['extension-sp-database'],general:true}).then(result=>{
   if(result.handled!==true)throw error(result.error||'原事件没有完成')
   return {completed:true,args:result.args,diagnostics:result.diagnostics||[]}
  })
  const delivery={promise,fingerprint,sessionId:args.sessionId,eventId:args.eventId,ownerId:entry.ownerId,runtimeId:entry.owner.runtimeId,args:structuredClone(args.args)};deliveries.set(key,delivery)
  void promise.catch(cause=>{delivery.error=String(cause?.message||cause)})
  // Retain both success and failure receipts for this live realm; failures are
  // not silently replayed. Eviction is only for old completed entries.
  void promise.finally(()=>{const row=deliveries.get(key);if(row)row.done=true;while(deliveries.size>128){const found=[...deliveries].find(([id,row])=>row.done&&id!==key);if(!found)break;deliveries.delete(found[0])}}).catch(()=>{})
  return promise
 }
 function confirmSaveFailureBoundary(sessionId,{eventId,ownerId,allOtherRecipientsComplete}={}){
  const row=deliveries.get(JSON.stringify([sessionId,ownerId,eventId]));
  if(!row||allOtherRecipientsComplete!==true||!row.error)return false;
  row.allOtherRecipientsComplete=true;return true;
 }
 function savedTaskEvent(sessionId,{eventId,runtimeId,recoveryError,args}={},{commit=false}={}){
  if(!eventId){if([...deliveries.values()].some(row=>row.runtimeId===runtimeId&&row.error&&!row.savedRecovery))throw error('已保存任务仍有未确认原事件');return {eventId:null};}
  const owner=owners.get(sessionId),row=deliveries.get(JSON.stringify([sessionId,owner?.id,eventId]));
  if(!row||row.runtimeId!==runtimeId||!row.done||!row.allOtherRecipientsComplete||typeof recoveryError!=='string'||!recoveryError||!row.error?.endsWith(recoveryError))throw error('已保存任务缺少同一事件及其他接收者完成证明');
  if(commit){row.promise=Promise.resolve({completed:true,args:Array.isArray(args)?structuredClone(args):row.args,diagnostics:[]});row.savedRecovery=true;}
  return {eventId,ownerId:owner.id};
 }
 function finishSurface(row,receipt){
  surfaces.delete(row.id);clearTimeout(row.timer);if(receipt.error)row.reject(error(String(receipt.error)));else row.resolve(row.composerEpoch!==undefined&&receipt.result&&typeof receipt.result==='object'?{...receipt.result,composerEpoch:row.composerEpoch}:receipt.result);
 }
 function detachSurfaces(entry,receipts=[]){
  if(!Array.isArray(receipts)||receipts.some(row=>!row||typeof row.id!=='string'||!row.id||typeof row.settled!=='boolean'||row.error!==undefined&&typeof row.error!=='string'))throw error('退出表面回执无效');
  const supplied=new Map(receipts.map(row=>[row.id,row]));
  for(const row of [...surfaces.values()]){
   if(row.sessionId!==entry.sessionId||!isDeepStrictEqual(row.identity,entry.identity)||(row.viewerRuntimeId||row.deliveredTo)!==entry.runtimeId||row.composerEpoch!==undefined&&row.composerEpoch!==entry.composerEpoch)continue;
   const receipt=supplied.get(row.id);
   finishSurface(row,receipt?.settled===true?receipt:{error:'SP 前端游戏表面已关闭；未完成操作已取消，已执行操作不会自动重播'});
  }
 }
 async function command(args){
  let input=args.operation
  if(!input||!['database-command','ui','game-state','retry-save','composer-state','composer-intent','viewer-detach'].includes(input.kind))throw error('原界面操作无效')
  const detachViewer=input.kind==='viewer-detach';
  if(detachViewer){if(!Number.isSafeInteger(input.composerEpoch)||input.composerEpoch<1)throw error('退出界面epoch无效');input={kind:'ui',command:{operation:'close'},viewerDetachEpoch:input.composerEpoch,surfaceReceipts:input.surfaceReceipts}}
  if(input.kind==='composer-state'&&(!input.value||typeof input.value.draft!=='string'||!Number.isSafeInteger(input.value.revision)||input.value.revision<0||typeof input.value.attached!=='boolean'))throw error('输入框状态无效')
  if(input.kind==='composer-intent'&&(!input.value||typeof input.value!=='object'||Array.isArray(input.value)))throw error('输入框意图无效')
  const coldRead=input.kind==='database-command'&&input.operation?.kind==='zero-read'&&['snapshot','history'].includes(input.operation.method)
  const recoveryUi=input.kind==='ui'&&['recover','dialog','files','close'].includes(input.command?.operation)
  const retainedClose=input.kind==='ui'&&input.command?.operation==='close';
  const authenticated=await attachment(args,{starting:recoveryUi||input.kind==='retry-save'||input.kind==='game-state'||input.kind==='composer-state'||coldRead,retainedClose,retainedDetach:detachViewer})
  if(authenticated.supersededEntry){
   const previous=authenticated.supersededEntry
   if(input.viewerDetachEpoch!==previous.composerEpoch)throw error('退出界面epoch无效')
   detachSurfaces(previous,input.surfaceReceipts)
   if(attachments.get(args.capability)===previous){retainDetach(args.capability,previous,true);attachments.delete(args.capability)}
   return {completed:true,result:{detached:false,superseded:true}}
  }
  if(detachViewer){
   if(input.viewerDetachEpoch!==authenticated.composerEpoch)throw error('退出界面epoch无效');
   detachSurfaces(authenticated,input.surfaceReceipts);delete input.surfaceReceipts;
   if(authenticated.composerEpoch!==authenticated.owner.composerEpoch)return {completed:true,result:{detached:false,superseded:true}};
  }
  if(input.kind==='ui'&&authenticated.composerEpoch!==authenticated.owner.composerEpoch)throw error('原确认界面连接已更换')
  if(input.kind==='ui'&&['recover','capture','dialog','files'].includes(input.command?.operation)&&authenticated.composerEpoch===authenticated.owner.composerEpoch)executor.owned.keepNativeDialogAlive?.(args.sessionId)
  if(input.kind==='composer-state'||input.kind==='composer-intent'){if(!Number.isSafeInteger(input.composerEpoch)||input.composerEpoch!==authenticated.composerEpoch||input.composerEpoch!==authenticated.owner.composerEpoch)throw error('输入框界面epoch已失效')}
  // The real zero-layer channel can request its read model before original
  // initialization completes. A canonical starting attachment permits only
  // this existing read command, never a mutation or a fabricated ready state.
  if(coldRead)return {completed:true,result:await executor.withOwnedInstance(args.sessionId,({page})=>page.evaluate(operation=>window.__dshBackgroundEngine.commandOwned(operation),input.operation),{expectedScope:authenticated.identity})}
  if(input.kind==='game-state'){
   if(authenticated.composerEpoch!==authenticated.owner.composerEpoch)throw error('游戏表面界面epoch已失效');
   return {completed:true,result:await executor.withOwnedInstance(args.sessionId,({page})=>page.evaluate(value=>window.__dshBackgroundEngine.commandOwned({kind:'game-state',...value}),{ready:input.ready===true,composerEpoch:authenticated.composerEpoch}),{expectedScope:authenticated.identity})};
  }
  const commandRuntimeId=authenticated.owner.runtimeId;
  if(input.kind==='retry-save'){
   if(typeof retrySave!=='function')throw error('仅保存恢复入口不可用')
   if(authenticated.composerEpoch!==authenticated.owner.composerEpoch)throw error('保存恢复界面连接已更换')
   const authorizeCacheRetry=async state=>{
    if(!commandRuntimeId||!canRetryCache(state,authenticated.identity))throw error('当前原实例没有可重试的查看缓存')
    const latest=await attachment(args)
    return ()=>{
     caller(args)
     if(!frontendDispatch.availableFrontend(args.sessionId)||latest!==authenticated||attachments.get(args.capability)!==latest||
        owners.get(args.sessionId)!==latest.owner||latest.composerEpoch!==latest.owner.composerEpoch||latest.owner.runtimeId!==commandRuntimeId)
      throw error('查看缓存恢复界面连接已更换')
    }
   }
   return {completed:true,result:await retrySave(args.sessionId,commandRuntimeId,authorizeCacheRetry)}
  }
  const authority=input.kind==='composer-state'?{authorizeComposer:async()=>{
   const latest=await attachment(args,{starting:true});
   const validate=()=>{caller(args);if(latest!==authenticated||attachments.get(args.capability)!==latest||owners.get(args.sessionId)!==latest.owner||latest.composerEpoch!==latest.owner.composerEpoch)throw error('输入框界面epoch已失效');if(latest.owner.initializationError)throw latest.owner.initializationError};
   validate();return validate;
  }}:input.kind==='ui'?{initializingScope:()=>{caller(args,{retainedClose});if(attachments.get(args.capability)!==authenticated||owners.get(args.sessionId)!==authenticated.owner||authenticated.composerEpoch!==authenticated.owner.composerEpoch)throw error('原恢复界面连接已更换');if(authenticated.owner.initializationError)throw authenticated.owner.initializationError;return input.command?.operation==='recover'&&authenticated.owner.initializing===true?authenticated.identity:null;},authorizeUi:async()=>{
   const latest=await attachment(args,{starting:recoveryUi,retainedClose});
   const validate=()=>{caller(args,{retainedClose});if(latest!==authenticated||attachments.get(args.capability)!==latest||owners.get(args.sessionId)!==latest.owner||latest.composerEpoch!==latest.owner.composerEpoch||(input.command?.operation!=='recover'||commandRuntimeId!==null)&&latest.owner.runtimeId!==commandRuntimeId)throw error('原界面连接已更换，旧输入未执行');};
   validate();return validate;
  }}:undefined;
  const result=await executor.owned.command(args.sessionId,input,authority)
  return {completed:true,result}
 }
 async function ui(args){return (await command({...args,operation:{kind:'ui',command:args}})).result}
 async function surfaceRequest(sessionId,operation,lifecycleRevision){
  const identity=await scope(sessionId)
  if(identity.lifecycleRevision!==lifecycleRevision)throw error('实时页面剧情版本已变化')
  if(!frontendDispatch.availableFrontend(sessionId))throw error('该实时显示操作需要打开游戏页面；后台任务和结果仍保留')
  const interactive=operation?.kind==='composer'||operation?.kind==='slash',composerEpoch=operation?.kind==='composer'?owners.get(sessionId)?.composerEpoch:undefined;
  if(operation?.kind==='composer'){const expected=operation.operation?.expectedComposerEpoch;if(!Number.isSafeInteger(composerEpoch)||expected!==undefined&&expected!==composerEpoch||['write','send'].includes(operation.operation?.kind)&&expected!==composerEpoch)throw error('输入框操作epoch已失效')}
  const viewer=interactive?[...attachments.values()].find(entry=>entry.sessionId===sessionId&&isDeepStrictEqual(entry.identity,identity)&&frontendDispatch.available(sessionId,entry.runtimeId)&&now()-entry.seenAt<20000):null;if(interactive&&!viewer)throw error('前台尚未建立当前原插件连接')
  const id=randomUUID();let resolve,reject
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no})
  const row={id,sessionId,operation,lifecycleRevision,resolve,reject,identity,...(composerEpoch===undefined?{}:{composerEpoch}),delivered:false,createdAt:now(),...(viewer?{viewerRuntimeId:viewer.runtimeId}:{})};
  const rejectRow=message=>{if(surfaces.get(id)!==row)return;surfaces.delete(id);clearTimeout(row.timer);reject(error(message))};
  if(interactive){
   const check=async()=>{
    if(surfaces.get(id)!==row)return
    if(!frontendDispatch.availableFrontend(sessionId)||row.viewerRuntimeId&&!frontendDispatch.available(sessionId,row.viewerRuntimeId))return rejectRow('前台或剧情身份已失效；已执行操作不会自动重播')
    try{
     const current=await scope(sessionId)
     if(!isDeepStrictEqual(current,identity)&&!(row.delivered&&replacedPackage(identity,current)))return rejectRow('前台或剧情身份已失效；已执行操作不会自动重播')
    }catch(cause){if(!row.delivered||!pendingProjectionFor(cause,identity))return rejectRow(cause.message)}
    if(!row.delivered&&now()-row.createdAt>=30000)return rejectRow('前台尚未接收操作')
    if(surfaces.get(id)===row)row.timer=setTimeout(check,1000)
   };
   row.timer=setTimeout(check,1000);
  }else row.timer=setTimeout(()=>rejectRow('实时页面未确认显示操作'),30000);
  surfaces.set(id,row);return promise
 }
 async function surfaceRequests(args){
  const entry=await attachment(args,{starting:true,surfacePoll:true})
  if(entry.supersededEntry)return {state:'waiting-replacement',requests:[]}
  const identity=entry.identity,requests=[];
  for(const row of surfaces.values())if(row.sessionId===args.sessionId&&isDeepStrictEqual(row.identity,identity)){
   if(row.viewerRuntimeId&&row.viewerRuntimeId!==args.runtimeId)continue;if(row.composerEpoch!==undefined&&row.composerEpoch!==attachments.get(args.capability)?.composerEpoch)continue;
   row.delivered=true;row.deliveredTo=args.runtimeId;if(row.operation?.kind==='composer'||row.operation?.kind==='slash')row.viewerRuntimeId=args.runtimeId;requests.push({id:row.id,operation:row.operation,lifecycleRevision:row.lifecycleRevision,...(row.composerEpoch===undefined?{}:{composerEpoch:row.composerEpoch})});
  }
  return {requests}
 }
 async function surfaceComplete(args){
  const observed=await attachment(args,{starting:true,surfacePoll:true}),entry=observed.supersededEntry||observed
  const row=surfaces.get(args.id)
  if(observed.supersededEntry&&(!row?.delivered||row.deliveredTo!==entry.runtimeId))throw error('实时显示回执已失效')
  if(!row||row.sessionId!==args.sessionId||row.viewerRuntimeId&&row.viewerRuntimeId!==args.runtimeId||!isDeepStrictEqual(row.identity,entry.identity))throw error('实时显示回执已失效')
  const receiptEpoch=observed.supersededEntry?entry.composerEpoch:owners.get(args.sessionId)?.composerEpoch
  if(row.composerEpoch!==undefined&&(args.composerEpoch!==row.composerEpoch||row.composerEpoch!==receiptEpoch))throw error('输入框回执epoch已失效')
  finishSurface(row,args)
  return {completed:true}
 }
 function hasPendingOperations(sessionId){
  return [...surfaces.values()].some(row=>row.sessionId===sessionId)||[...deliveries.values()].some(row=>row.sessionId===sessionId&&!row.done)
 }
 function hasViewers(sessionId){return [...attachments.values()].some(row=>row.sessionId===sessionId&&frontendDispatch.available(sessionId,row.runtimeId)&&now()-row.seenAt<20000)}
 async function inspect(sessionId,{tables=true}={}){
  return executor.withOwnedInstance(sessionId,async({page,runtimeId,scope,hostAvailable,quarantined,drainError,errors})=>{
   const owner=owners.get(sessionId),ownerId=owner&&owner.runtimeId===runtimeId&&isDeepStrictEqual(owner.identity,scope)?owner.id:undefined
   const rows=[];for(const frame of page.frames()){const row=await frame.evaluate(includeTables=>{
    if(window.__dshOriginalExtensionState?.id!=='sp-database')return null
    const status={state:window.__dshOriginalExtensionState.phase,originalError:window.__dshOriginalExtensionState.error,retired:window.__dshOriginalExtensionState.retired===true,originalApi:typeof window.AutoCardUpdaterAPI?.__dshExecuteOwnedTask==='function',connected:typeof window.__dshOriginalDatabaseCommand==='function',ready:window.__dshOriginalExtensionState.ready===true,exportAvailable:typeof window.AutoCardUpdaterAPI?.exportTableAsJson==='function',originalChatId:window.SillyTavern?.getContext?.().getCurrentChatId?.()}
    if(includeTables===false)return status
    return {...status,tables:window.AutoCardUpdaterAPI?.exportTableAsJson?.(),originalPersisted:window.__dshOriginalDatabaseIsPersisted?.()===true,originalDiagnostics:window.__dshOriginalDatabasePersistenceDiagnostics?.(),pendingWork:window.AutoCardUpdaterAPI?.__dshPendingWork?.()}
   },tables!==false);if(row)rows.push(row)}
   if(rows.length===0)return {...scope,scope,scriptId:'extension-sp-database',ownerId,executionOwner:runtimeId,runtimeId,state:'waiting-original',ready:false,originalReady:false,originalFrameCount:0,hostAvailable,quarantined:quarantined===true,drainError:drainError||null,errors};
   if(rows.length>1)throw error('原包读取来源不唯一（多个原窗口）')
   const engine=tables===false?undefined:await page.evaluate(()=>window.__dshBackgroundEngine.ownedState())
   return {...scope,scope,scriptId:'extension-sp-database',ownerId,executionOwner:runtimeId,runtimeId,...rows[0],originalReady:rows[0].ready,hostAvailable,quarantined:quarantined===true,drainError:drainError||null,ready:hostAvailable===true&&quarantined!==true&&rows[0].ready===true,engine,errors,diagnostics:{originalPersisted:rows[0].originalPersisted,original:rows[0].originalDiagnostics,pendingWork:rows[0].pendingWork}}
  },{observe:true}).catch(cause=>{
   if(cause?.code==='SP_OWNER_NOT_STARTED'){
    const failure=owners.get(sessionId)?.initializationError
    if(failure)throw failure
    return {scriptId:'extension-sp-database',state:'waiting-owner',ready:false,originalReady:false,hostAvailable:false,errors:[]}
   }
   if(cause?.code!=='SP_OWNER_SCOPE_CHANGED'&&cause?.code!=='SP_OWNER_PROJECTION_PENDING')throw cause
   return {scriptId:'extension-sp-database',state:'waiting-replacement',ready:false,originalReady:false,hostAvailable:false,errors:[]}
  })
 }
 function retired(sessionId,runtimeId,{packageReplacement=false}={}){const owner=owners.get(sessionId);if(owner?.runtimeId!==runtimeId)return;owners.delete(sessionId);for(const[key,row]of attachments)if(row.owner===owner){if(packageReplacement)retainDetach(key,row,true);attachments.delete(key)}pruneRetiredAttachments()}
 function dispose(){for(const row of surfaces.values()){clearTimeout(row.timer);row.reject(error('宿主已停止'))}surfaces.clear();attachments.clear();retiredAttachments.clear();owners.clear();deliveries.clear()}
 return {prepare,attach,assertSpAttachment,emit,command,ui,surfaceRequest,surfaceRequests,surfaceComplete,hasViewers,hasPendingOperations,retired,inspect,confirmSaveFailureBoundary,savedTaskEvent,dispose}
}
