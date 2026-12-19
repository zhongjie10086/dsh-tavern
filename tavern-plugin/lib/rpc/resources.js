import { COMPATIBILITY_CAPABILITIES } from '../domain/card-permissions.js'
import { waitForWritableSession } from '../domain/agent-readiness.js'

export function createResourcesRpc({
  fileResources, readCardWorkspace, cardPreparation, str, cardTaskPrompts, chatForSession,
  agentRegistry, sessionStore, sleep, ensureNativeCardWorkspace, runtimePrompt, dataRoot,
  listTavernResources, helperWorldbooks, worldBooks, readSessionHeader, presetLibrary,
  groupOfMode, sessionActivity, playManagement, previewPreset, bypassPlans, renameResource,
  deleteResource, deletePreset, readScript, scriptContinuity, importScript, bindScript,
  deleteScript, importSource, importPreset, cardPermissions, updateCard
}) {
  return {
    async getCard(args) {
      const cardPath = await fileResources.canonicalPath(args && args.path, 'card')
      const workspace = await readCardWorkspace(cardPath)
      if (workspace === undefined) throw new Error('人物卡不存在: ' + cardPath)
      return { card: Object.assign(cardPreparation.present({ card: workspace, as: 'detail' }), { path: cardPath }) }
    },
    async getCardTaskPrompt(args) {
      const task = str(args && args.task)
      const promptName = cardTaskPrompts[task]
      if (promptName === undefined) throw new Error('未知卡片任务: ' + task)
      const chat = await chatForSession(args && args.sessionId)
      let legacyWorkspaceText = ''
      if (task === 'edit' && chat?.cardEditContext?.version === 1) {
        const target = await waitForWritableSession({ registry: agentRegistry, sessions: sessionStore, sessionId: chat.sessionId, sleep })
        legacyWorkspaceText = await ensureNativeCardWorkspace(target.session, chat)
      }
      return { task, text: runtimePrompt(promptName), legacyWorkspaceText }
    },
    async getResourceWorkspace() { return { path: dataRoot + '/resources' } },
    async listResources() { return await listTavernResources() },
    async getResourcePage(args) { return fileResources.readSourcePage(args.path,args.page,args.revision) },
    async getResource(args) {
      const resourcePath = await fileResources.canonicalPath(args && args.path, 'source')
      const text = await fileResources.readText(resourcePath)
      if (text === undefined) throw new Error('剧本不存在: ' + resourcePath)
      return { path: resourcePath, text }
    },
    async getGlobalWorldBooks() { return await helperWorldbooks.globalCatalog() },
    async setGlobalWorldBooks(args) { return await helperWorldbooks.setGlobal(args.sources,args.expectedRevision) },
    async listWorldBooks(args) {
      const catalog = await worldBooks.catalog()
      if (!args?.includeScopes) return catalog
      const header = args.sessionId && await readSessionHeader(args.sessionId, ['/cardPath', '/worldbookState/bindings'])
      const chat = header && { cardPath: header.cardPath, worldbookState: { bindings: header['worldbookState/bindings'] } }
      return { ...catalog, scopes: await helperWorldbooks.libraryScopes(chat, fileResources.worldBookBindingForCard) }
    },
    async getWorldBook(args) { return await worldBooks.get(args && args.source) },
    async getWorldBookBinding(args) { return { binding: await worldBooks.binding(args && args.cardPath) } },
    async getWorldBookAssociations(args) { return { associations: await worldBooks.associations(args && args.source) } },
    async bindWorldBook(args) { return { binding: await worldBooks.bind(args && args.cardPath, args && args.source) } },
    async setWorldBookBindings(args) {
      return { binding: await worldBooks.setBindings(args && args.cardPath, args && args.sources) }
    },
    async unbindWorldBook(args) {
      return { binding: await worldBooks.unbind(args && args.cardPath, args && args.source) }
    },
    async importWorldBook(args) { return { worldBook: await worldBooks.import(args && args.payload) } },
    async updateWorldBook(args) {
      return await worldBooks.update(args && args.source, args && args.update, args?.revision)
    },
    async exportWorldBook(args) { return { worldBook: await worldBooks.export(args && args.source) } },
    async deleteWorldBook(args) { return await worldBooks.remove(args && (args.source || args.path), args?.revision) },
    async listPresets() { return await presetLibrary.catalog() },
    async selectPreset(args) { return await presetLibrary.select(args && args.path) },
    async applyConversationPreset(args) {
      const sessionId = str(args?.sessionId)
      const chat = await chatForSession(sessionId)
      if (!chat || groupOfMode(chat.mode) !== 'play') throw new Error('请先打开游玩会话')
      if (typeof args.path !== 'string') throw new Error('请选择预设')
      if ((await sessionActivity(sessionId))?.busy || agentRegistry.get(sessionId)?.phase?.kind === 'running') throw new Error('请等待当前生成和后台任务完成后再应用预设')
      // All UI entry points share the same script, preset and lifecycle transaction.
      const result = await playManagement.apply(sessionId, { kind: 'preset', path: args.path }, args.expectedRevision===undefined?Number(chat.playConfigRevision)||0:Number(args.expectedRevision))
      const saved = await chatForSession(sessionId)
      return { presetSwitch:result.presetSwitch, runtimePreset: saved.runtimePresetSnapshot === null ? null : { id: saved.runtimePresetSnapshot.presetPath, name: saved.runtimePresetSnapshot.presetName } }
    },
    async getPreset(args) { return { preset: await presetLibrary.detail(args && args.path) } },
    async exportPreset(args) { return await presetLibrary.export(args && args.path) },
    async movePresetEntry(args) {
      return { preset: await presetLibrary.moveEntry(args?.path, args?.entryKey, args?.phase, args?.beforeEntryKey, args?.revision) }
    },
    async updatePresetEntry(args) {
      return { preset: await presetLibrary.updateEntry(args && args.path, args && args.entryKey, args && args.patch) }
    },
    async updatePresetRegex(args) {
      return { preset: await presetLibrary.updateRegex(args && args.path, args && args.regexKey, args && args.patch !== undefined ? args.patch : args && args.enabled) }
    },
    async previewPresetConversion(args) {
      const preview = await previewPreset(args && args.path, args && args.orderGroupIndex)
      if (preview === undefined) throw new Error('预设不存在: ' + (args && args.path))
      return { preview }
    },
    async extractBypassPlan(args) {
      return { plan: await bypassPlans.extract({
        id: args && args.id,
        name: args && args.name,
        sourcePresetPath: args && args.sourcePresetPath,
        entryKeys: args && args.entryKeys,
        regexKeys: args && args.regexKeys,
        compatibleModels: args && args.compatibleModels
      }) }
    },
    async activateBypassPlan(args) {
      await bypassPlans.activate(args && args.id || '')
      return { activePlanId: args && args.id || '' }
    },
    async getBypassPlan(args) { return { plan: await bypassPlans.get(args && args.id) } },
    async importBypassPlan(args) {
      const payload = args && args.payload && typeof args.payload === 'object' ? args.payload : {}
      const text = str(payload.text)
      if (text.trim() === '') throw new Error('旧版预设条目配置文件为空')
      let document
      try { document = JSON.parse(text) } catch { throw new Error('旧版预设条目配置文件不是有效的 JSON') }
      return { plan: await bypassPlans.importPackage(document) }
    },
    async exportBypassPlan(args) {
      const document = await bypassPlans.exportPlan(args && args.id)
      const safeName = str(document.plan && document.plan.name || '预设条目配置').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || '预设条目配置'
      return { name: safeName + '.dsh-bypass-plan.json', text: JSON.stringify(document, null, 2) }
    },
    async toggleBypassPlanEntry(args) {
      await bypassPlans.toggleEntry({ id: args && args.id, entryKey: args && args.entryKey, enabled: args && args.enabled === true })
      return { plan: await bypassPlans.get(args && args.id) }
    },
    async toggleBypassPlanRegex(args) {
      await bypassPlans.toggleRegex({ id: args && args.id, regexKey: args && args.regexKey, enabled: args && args.enabled === true })
      return { plan: await bypassPlans.get(args && args.id) }
    },
    async setBypassPlanCompatibleModels(args) {
      return { plan: await bypassPlans.setCompatibleModels({ id: args && args.id, compatibleModels: args && args.compatibleModels }) }
    },
    async renameBypassPlan(args) { return { plan: await bypassPlans.rename(args && args.id, args && args.name) } },
    async copyBypassPlan(args) { return { plan: await bypassPlans.copy(args && args.id, args && args.name) } },
    async deleteBypassPlan(args) {
      await bypassPlans.remove(args && args.id)
      return { deleted: true }
    },
    async renameResource(args) { return { resource: await renameResource(args && args.path, args && args.name) } },
    async deleteResource(args) { return await deleteResource(args && args.path) },
    async deletePreset(args) { return await deletePreset(args && args.path) },
    async getScriptInfo(args) {
      const script = await readScript(args && args.path)
      const info = scriptContinuity.inspect({ script: script, state: null, request: { kind: 'info' } })
      return { script: script === undefined ? info : Object.assign({}, info, { path: script.path }) }
    },
    async importScript(args) { return { script: await importScript(args && args.cardPath, args && args.payload) } },
    async bindScript(args) { return { script: await bindScript(args && args.cardPath, args && args.path) } },
    async deleteScript(args) { return await deleteScript(args && (args.cardPath || args.path)) },
    async importSource(args) { return { source: await importSource(args && args.payload) } },
    async importPreset(args) {
      if(args?.trustResource && (args.scriptScope||args.scriptId))throw Error('导入授信只能由宿主界面设置')
      const preset=await importPreset(args && args.payload)
      await cardPermissions.changeResource('preset',preset.path,args?.trustResource?COMPATIBILITY_CAPABILITIES:[])
      return {preset}
    },
    async updateCard(args) {
      const change = await updateCard(args && args.path, args && args.patch, args?.revision, args?.rawOperations)
      return { card: change.card, changed: change.changed }
    }
  }
}
