import { fetchGithubScript } from '../domain/tavern-github-script.js'
import { packPresetReply } from '../domain/preset-rpc-wire.js'
import { frontendGenerationConfig, frontendMainGenerationConfig } from '../domain/frontend-generation.js'
import { selectFrontendWorldInfo } from '../domain/frontend-world-info.js'
import { COMPATIBILITY_CAPABILITIES } from '../domain/card-permissions.js'
import { effectiveGamePreset } from '../domain/st-game-features.js'
import { importSpTemplate } from '../domain/sp-template-library.js'
import { spAuthorityStamp } from '../domain/sp-authority.js'
import { scriptDatabaseSnapshot } from '../domain/tavern-script-services.js'
import { projectTavernHelperContext } from '../domain/tavern-helper-context.js'
import { projectScriptLibraryForFrame } from '../domain/tavern-script-library.js'
import { resolveTavernScripts, importScriptTrees, flattenScriptTrees } from '../domain/tavern-script-library.js'

export function createExtensionsRpc({
  helperGenerations, extensionRuntime, assertHelperOwner, assertSpAttachment, spDatabase, spAuthority,
  originalSpCatalog, scriptServices, spTemplates, helperChatFiles, scriptImages, publishRubyCard,
  scriptAssets, scriptPolicy, chatForSessionReadonly, izumiConnection, nativePresets,
  helperPresets, chatForSession, updateChat, scriptLibrary, str, profileSessionAccess,
  remoteRefreshJobs, sessionActivity, agentRegistry, readCardExtensions, cardOwnedScripts,
  tavernRemoteAssets, sessionSignals, cardPermissions, frameResources, ownsRubyAgent
}) {
  async function remoteDependencies(args, method) {
    if(args?.scriptScope || args?.scriptId || args?.owner)throw Error('请在宿主脚本管理中重新解析远程依赖')
    const sessionId=str(args?.sessionId),chat=await profileSessionAccess.foreground(sessionId)
    const previous=remoteRefreshJobs.get(sessionId)
    if(method==='getTavernRemoteDependencyStatus')return previous?.progress || {stage:'idle'}
    if(method==='cancelTavernRemoteDependencies'){previous?.controller.abort();return {cancelled:!!previous}}
    if(previous)throw Error('正在重新解析远程依赖')
    const ready=async()=>{if((await sessionActivity(sessionId))?.busy || agentRegistry.get(sessionId)?.phase?.kind==='running')throw Error('请等待当前生成和后台任务完成后再更新依赖')}
    await ready()
    const controller=new AbortController(),job={controller,progress:{stage:'resolving'}}
    remoteRefreshJobs.set(sessionId,job)
    try {
      const cardExtensions=await readCardExtensions(chat.cardPath),scripts=resolveTavernScripts(chat,cardExtensions?.helperScripts)
      const extensions={helperScripts:[...await extensionRuntime.scripts(sessionId),...cardOwnedScripts(scripts.scripts)],regexScripts:[...(cardExtensions?.regexScripts||[]),...(effectiveGamePreset(chat)?.regexScripts||[])]}
      const result=await tavernRemoteAssets.refreshExtensions(extensions,{signal:controller.signal,beforeCommit:ready,onProgress:row=>{job.progress={stage:row.stage,failedCount:row.failedCount||0,url:row.url||''}}})
      if(result.status==='completed'){
        const saved=await updateChat(chat.id,current=>{current.tavernHelperLifecycleRevision=Number(current.tavernHelperLifecycleRevision||0)+1;return current},{source:'scripts.remote-refresh'})
        sessionSignals.publish(sessionId,{kind:'tavern-state',version:'remote:'+saved.tavernHelperLifecycleRevision})
      }
      return {status:result.status,diagnostics:result.diagnostics,pins:result.pins}
    } finally {if(remoteRefreshJobs.get(sessionId)===job)remoteRefreshJobs.delete(sessionId)}
  }

  async function generate(args, method) {
    const sp = args.scriptId === 'extension-sp-database'
    const requestsTools = args.body?.tools?.length || args.body?.messages?.some(row => row?.role === 'tool' || row?.tool_calls?.length)
    const ruby = !sp && requestsTools && await ownsRubyAgent(args.sessionId, args.scriptId)
    const nativeTools = sp || Boolean(ruby)
    const compile = method === 'startTavernFrontendGeneration' ? frontendGenerationConfig : frontendMainGenerationConfig
    const config = compile(args.body, {multimodal:sp,nativeTools})
    const started = await helperGenerations.start(args.sessionId,config,true,args.scriptId,args.expectedLifecycleRevision,{exactMessages:true,nativeTools,background:String(args.runtimeId||'').startsWith('background:'),runtimeId:args.runtimeId,eventId:args.apiCallOrigin?.eventId||args.eventId})
    return nativeTools ? {...started,nativeTools:true} : started
  }

  return {
    async startTavernHelperGeneration(args) {
      return await helperGenerations.start(args.sessionId, args.config, args.raw !== false, args.scriptId, args.expectedLifecycleRevision,{background:String(args.runtimeId||'').startsWith('background:'),runtimeId:args.runtimeId,eventId:args.apiCallOrigin?.eventId||args.eventId})
    },
    async pollTavernHelperGeneration(args) {
      return helperGenerations.poll(args.sessionId, args.id, args.scriptId, args.offset, args.expectedLifecycleRevision,{received:args.received,runtimeId:args.runtimeId})
    },
    async stopTavernHelperGeneration(args) {
      return helperGenerations.stop(args.sessionId, args.id, args.scriptId, args.expectedLifecycleRevision)
    },
    async listTavernHelperModels(args) {
      return await helperGenerations.models(args.api,args.sessionId,args.scriptId,args.expectedLifecycleRevision)
    },
    async prepareTavernOriginalDatabaseMutation(args) {
      if(!extensionRuntime.usesOriginal(args.sessionId)||args.scriptId!=='extension-sp-database')throw Error('原版数据库尚未连接');await assertHelperOwner(args.sessionId,args.scriptId,args.expectedLifecycleRevision);
      return spDatabase.prepareOriginalMutation(args.sessionId,args.command,args.expectedRevision,args.original)
    },
    async beginTavernSpAuthority(args) { return spAuthority.begin(args.sessionId,args) },
    async chooseTavernSpAuthority(args) { return spAuthority.choose(args.sessionId,args) },
    async publishTavernSpAuthorityCache(args) { return spAuthority.publishCache(args.sessionId,args) },
    async commitTavernScriptDatabase(args) {
      if(extensionRuntime.usesOriginal(args.sessionId)&&args.scriptId!=='extension-sp-database')throw Error('表格写入需要通过原版数据库窗口');
      if(originalSpCatalog.owns())originalSpCatalog.assertAvailable(args?.sessionId)
      return await scriptServices.commit(args?.sessionId, args.command, args.expectedRevision, args.expectedLifecycleRevision)
    },
    async tavernHelperDatabaseTemplates(args) {
      await assertHelperOwner(args.sessionId,args.scriptId,args.expectedLifecycleRevision);if(!extensionRuntime.installed())throw new Error('SP·数据库未安装');
      const operation=args.operation||{};
      if(originalSpCatalog.owns()){
        originalSpCatalog.assertAvailable(args.sessionId)
        if(args.scriptId==='extension-sp-database'&&operation.kind==='read-settings-namespace')return {extension_settings:await originalSpCatalog.readSettingsNamespace()}
        if(args.scriptId==='extension-sp-database'&&operation.kind==='migration-status')return {migration:await originalSpCatalog.migrationStatus()}
        if(args.scriptId==='extension-sp-database'&&operation.kind==='migration-default-applied'){await originalSpCatalog.acknowledgeDefault(operation.name);return {success:true}}
        if(operation.kind==='list'){const templates=await originalSpCatalog.list();return {owner:'original',names:templates.map(t=>t.name),...(operation.includeData?{templates}:{})}}
        throw new Error('原版 SP 模板操作需要已就绪的原版窗口，旧库只读')
      }
      const templates=await spTemplates.list();
      if(operation.kind==='list')return {names:templates.map(t=>t.name),...(operation.includeData?{templates}: {})};
      if(operation.kind==='import'){
        if(operation.scope==='global'){const result=await spTemplates.save({name:operation.name,data:operation.data,withData:false});return {success:true,names:result.templates.map(t=>t.name)}}
        if(operation.scope!=='chat')throw new Error('模板作用域必须是 chat 或 global');
        const data=importSpTemplate(operation.data,{withData:false}).data,result=await scriptServices.commit(args.sessionId,{kind:'template',data,name:operation.name||'状态栏模板',mode:'preserve'},args.expectedRevision,args.expectedLifecycleRevision);return {success:true,...result}
      }
      if(operation.kind==='select'){const template=templates.find(t=>t.name===operation.name);if(!template)throw new Error('模板不存在');if(operation.scope==='global'){await spTemplates.select(template.id);return {success:true,names:templates.map(t=>t.name)}}if(operation.scope==='chat'){const result=await scriptServices.commit(args.sessionId,{kind:'template',data:template.data,name:template.name,id:template.id,mode:'preserve'},args.expectedRevision,args.expectedLifecycleRevision);return {success:true,...result}}}
      throw new Error('模板操作无效');
    },
    async tavernHelperChatFiles(args) {
      return {value:await helperChatFiles.perform(args.sessionId,args.operation,args.scriptId,args.expectedLifecycleRevision)}
    },
    async tavernScriptImages(args) {
      return scriptImages.perform(args.sessionId,args.operation,args.scriptId,args.expectedLifecycleRevision)
    },
    async tavernScriptFiles(args) {
      return await scriptServices.files(args?.sessionId, args.operation, args.scriptId, args.expectedLifecycleRevision)
    },
    async tavernScriptStorage(args) {
      return scriptServices.storage(args.sessionId, args.operation, args.scriptId, args.expectedLifecycleRevision)
    },
    async tavernHelperBrowserCache(args) {
      return scriptServices.storage(args.sessionId,args.operation || {kind:'read'},args.scriptId,args.expectedLifecycleRevision)
    },
    async fillTavernScriptDatabase(args) { return scriptServices.fill(args.sessionId, args.expectedLifecycleRevision) },
    async publishTavernRubyCard(args) { return publishRubyCard(args) },
    async getTavernScriptResource(args) {
      if(args.initialScriptDatabase!==undefined){
        // The host supplies a live attachment only on an initializing script's
        // own resource read. Shared source access cannot confer this privilege.
        if(args.scriptScope!=='frame'||!args.scriptId||args.scriptId==='__dsh_message__'||!args.initialScriptDatabase)throw Error('脚本数据库请求身份无效')
        const {chatId,branchId,lifecycleRevision}=args.initialScriptDatabase
        const chat=await assertHelperOwner(args.sessionId,args.scriptId,args.expectedLifecycleRevision)
        if(!chat||chat.id!==chatId||chat.sessionId!==args.sessionId||(chat.timeline?.branchId||'')!==branchId||
           args.expectedLifecycleRevision!==lifecycleRevision||Number(chat.tavernHelperLifecycleRevision||0)!==lifecycleRevision)throw Error('脚本数据库所属聊天已变化')
        await assertSpAttachment(args)
        const source=scriptAssets.read(args.sessionId,args.digest,args.scriptId)
        if(!scriptAssets.describe(args.digest).requiresInitialScriptDatabase||!extensionRuntime.usesOriginal(args.sessionId))throw Error('脚本原数据库依赖已变化')
        originalSpCatalog.assertAvailable(args.sessionId)
        const authority=chat.spAuthority,state=chat.spDatabase
        if(authority?.owner!=='original'||authority.lifecycle!==lifecycleRevision||authority.phase!=='ready'||!state?.data||
           !Number.isSafeInteger(state.revision)||state.revision<0||authority.cacheStamp!==spAuthorityStamp(state.data))throw Error('原数据库快照尚未确认')
        return {...source,initialScriptDatabase:{chatId,branchId,lifecycleRevision,database:scriptDatabaseSnapshot(state,{chat})}}
      }
      return scriptAssets.read(args.sessionId, args.digest,args.scriptScope === 'frame' && !(await scriptPolicy(await chatForSessionReadonly(args.sessionId),args.scriptId)).capabilities.includes('shared-resources') ? args.scriptId : undefined)
    },
    async tavernHelperIzumiConnection(args, method, framePermission) {
      if(args.command.kind==='read'){
        const config=await izumiConnection.read(args.sessionId)
        if(args.scriptScope==='frame'&&!framePermission?.trustedCardMode&&!framePermission?.capabilities?.includes('shared-resources')){
          // Match the existing native-preset connection envelope projection.
          for(const field of ['apiUrl','includeHeaders','includeBody','excludeBody'])delete config[field]
        }
        return {config}
      }
      await assertHelperOwner(args.sessionId,args.scriptId,args.expectedLifecycleRevision);
      if(args.command.kind==='secret')return izumiConnection.saveSecret(args.sessionId,args.command.value,args.command.label,args.scriptId,args.expectedLifecycleRevision);
      if(args.command.kind==='secrets')return izumiConnection.listSecrets(args.sessionId,args.scriptId,args.expectedLifecycleRevision);
      if(args.command.kind==='delete-secret')return izumiConnection.deleteSecret(args.sessionId,args.command.id,args.scriptId,args.expectedLifecycleRevision);
      if(args.command.kind==='reset')return izumiConnection.reset(args.sessionId,args.scriptId,args.expectedLifecycleRevision);
      if(args.command.kind==='models')return izumiConnection.models(args.sessionId,args.command.config,args.scriptId,args.expectedLifecycleRevision);
      return izumiConnection.mutate(args.sessionId,args.command.config,args.scriptId,args.expectedLifecycleRevision);
    },
    async tavernHelperPresets(args, method, framePermission) {
      const scope={currentOnly:false,omitSensitive:args.scriptScope==='frame'&&!framePermission?.trustedCardMode&&!framePermission?.capabilities?.includes('shared-resources')};
      if(args.command?.kind==='native-catalog')return {catalog:await nativePresets.catalog(args.sessionId,scope)};
      if(args.command?.kind==='native-read-all'){
        const result=await nativePresets.readAll(args.sessionId,{...scope,omitSensitive:scope.omitSensitive||args.command.omitConnection===true});
        return packPresetReply(result,args.presetTextVersion);
      }
      if(args.command?.kind==='native-read')return {preset:await nativePresets.read(args.sessionId,args.command.name,scope)};
      if(args.command?.kind?.startsWith('native-'))return nativePresets.mutate(args.sessionId,args.command,args.scriptId,args.expectedLifecycleRevision);
      if(args.command?.kind==='read')return packPresetReply({presets:await helperPresets.read(args.sessionId,scope)},args.presetTextVersion);
      const result=await helperPresets.mutate(args.sessionId,args.command,args.scriptId,args.expectedLifecycleRevision);
      if(args.command.kind==='load')result.context=projectTavernHelperContext(await chatForSession(args.sessionId));return result;
    },
    async tavernHelperIzumiAdvice(args) {
      const chat=await assertHelperOwner(args.sessionId,args.scriptId,args.expectedLifecycleRevision);
      if(typeof args.enabled!=='boolean')throw new Error('Advice 开关值无效');
      const config=args.config||{};if(!['head','tail'].includes(config.position||'tail'))throw new Error('Advice 位置无效');
      const advice={enabled:args.enabled,position:config.position||'tail',stripModelAdvice:config.stripModelAdvice!==false,displayAdviceForUser:config.displayAdviceForUser===true};
      await updateChat(chat.id,current=>{if(current.tavernHelperLifecycleRevision!==chat.tavernHelperLifecycleRevision)throw new Error('本局已变化');current.presetControls={...current.presetControls,advice:args.enabled,adviceConfig:advice,version:Number(current.presetControls?.version||0)+1};return current},{source:'izumi.advice'});return {advice};
    },
    async editTavernRuntimeScripts(args, method, framePermission) {
      return await scriptLibrary.runtimeEdit(args.sessionId, args.command, args.expectedLifecycleRevision, args.scriptId, {ownMetadataOnly:args.scriptScope==='frame'&&!framePermission?.capabilities?.includes('shared-resources')})
    },
    getTavernRemoteDependencyStatus: remoteDependencies,
    cancelTavernRemoteDependencies: remoteDependencies,
    refreshTavernRemoteDependencies: remoteDependencies,
    async getTavernScriptLibrary(args, method, framePermission) {
      const library = await scriptLibrary.get(args?.sessionId,{includeApplyStatus:args?.includeApplyStatus===true&&!args?.scriptScope&&!args?.scriptId})
      return args?.scriptScope === 'frame' && !framePermission?.capabilities?.includes('shared-resources')
        ? projectScriptLibraryForFrame(library, args.scriptId) : library
    },
    async changeTavernScriptLibrary(args) {
      if([args.trustResourceIds,args.revokeTrustResourceIds,args.confirmedUpdateIds].some(ids=>ids?.length) && (args.scriptScope||args.scriptId))throw Error('导入授信和更新目标只能由宿主界面确认')
      const result=await scriptLibrary.change(args?.sessionId,args.command,args.expectedRevision,{confirmedUpdateIds:args.confirmedUpdateIds})
      const trust = new Set(args.trustResourceIds || []), revoke = new Set(args.revokeTrustResourceIds || [])
      for(const script of flattenScriptTrees(result.library[args.command.scope])) {
        if(revoke.has(script.id))await cardPermissions.changeResource('script',script._dshResourceId,[])
        else if(trust.has(script.id))await cardPermissions.changeResource('script',script._dshResourceId,COMPATIBILITY_CAPABILITIES)
      }
      if(trust.size || revoke.size) frameResources.revokeAll()
      sessionSignals.publish(args.sessionId,{kind:'tavern-state',version:'scripts:'+result.lifecycleRevision+':'+result.revision});return result
    },
    async applyTavernScriptLibrary(args) {
      const result=await scriptLibrary.apply(args?.sessionId,args.expectedLifecycleRevision,{expectedLibraryRevision:args?.expectedLibraryRevision});sessionSignals.publish(args.sessionId,{kind:'tavern-state',version:'scripts:'+result.lifecycleRevision+':'+result.revision});return result
    },
    async planTavernGithubImport(args) {
      if(args?.scriptScope==='frame')throw Error('仓库安装只能从宿主脚本管理界面操作');
      const imported=await fetchGithubScript(args.repository,args.ref);
      return {...await scriptLibrary.planImport(args.sessionId,args.scope,[imported.script],imported.script.name,args.existing,'github:'+imported.provenance.repository),github:imported.provenance,modules:imported.modules};
    },
    async selectTavernFrontendWorldInfo(args) {
      const chat=await chatForSessionReadonly(args.sessionId);if(!chat)throw Error('当前会话不存在');return selectFrontendWorldInfo(args.input,chat,effectiveGamePreset(chat)?.compatibilityPresetDocument||{});
    },
    async prepareTavernSpQuietPrompt(args) {
      if(args.operation==='dispatch')return helperGenerations.dispatchSpQuiet(args.sessionId,args.id,args.scriptId,args.expectedLifecycleRevision);
      if(args.operation==='complete')return helperGenerations.completeSpQuiet(args.sessionId,args.id,args.scriptId,args.expectedLifecycleRevision,args.failed===true,args.attempted!==false);
      if(args.operation!==undefined)throw Error('未知零层提示词操作');
      return helperGenerations.prepareSpQuiet(args.sessionId,args.quietPrompt,args.scriptId,args.expectedLifecycleRevision);
    },
    startTavernFrontendMainGeneration: generate,
    startTavernFrontendGeneration: generate,
    async planTavernScriptUpdate(args) {
      return await scriptLibrary.planImport(args?.sessionId,args.scope,args.document,args.name,args.existing,undefined,args.selections)
    },
    async parseTavernScriptImport(args) { return { trees: importScriptTrees(args.document, args.name) } }
  }
}
