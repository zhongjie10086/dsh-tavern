import { currentMvuEditSnapshot } from '../domain/manual-mvu-edit.js'
import { recordSceneImageInteraction } from '../domain/scene-image-diagnostics.js'
import { TAVERN_RELEASE_CAPABILITIES } from '../domain/release-capabilities.js'
import { flattenScriptTrees } from '../domain/tavern-script-library.js'
import { templateInputView } from '../domain/full-prompt-template-input.js'
import { SYSTEM_PROMPT_NAMES } from '../prompt-catalog.js'

export function createSettingsRpc({
  capacitySettings, readTavernSettings, helperGenerations, tavernScriptDispatch, scriptLibrary,
  extensionRuntime, readIndex, writingSkillsFor, tavernModelCatalog, enabledSceneIllustrations,
  chatForSession, str, sceneDiagnostics, updateTavernSettings, settingsBundles,
  tavernScriptHostAdapter, presentSystemPrompts, importSystemPromptDocument,
  getTavernBackgroundRetirementNotices
}) {
  return {
    async getCapacitySettings() { return capacitySettings.status() },
    async saveCapacitySettings(args) {
      if(args?.scriptScope==='frame'||args?.scriptId)throw Error('容量设置请从宿主设置界面修改')
      return capacitySettings.save(args.settings)
    },
    async getCandidatePreferences() {
      return {candidateDismissMode:(await readTavernSettings()).candidateDismissMode}
    },
    async getBackgroundScriptGeneration(args) {
      if(args?.scriptScope||args?.scriptId)throw Error('后台脚本控制只能在宿主设置中使用')
      if(args?.jobsOnly===true){
        if(typeof args.sessionId!=='string'||!args.sessionId.trim())throw Error('请选择需要查看任务的会话')
        return {jobs:await helperGenerations.list(args.sessionId),runtime:tavernScriptDispatch.status(args.sessionId)}
      }
      const library=await scriptLibrary.get(args?.sessionId),scripts=new Map()
      for(const trees of Object.values(library.library))for(const script of flattenScriptTrees(trees))scripts.set(script.id,{id:script.id,name:script.name})
      for(const script of extensionRuntime.scripts(args?.sessionId))scripts.set(script.id,{id:script.id,name:script.name})
      return {policy:(await readTavernSettings()).backgroundScriptGeneration,scripts:[...scripts.values()],sessions:(await readIndex()).chats.filter(chat=>['story','script'].includes(chat.mode||'story')).map(chat=>({sessionId:chat.sessionId,title:chat.title||chat.cardName||chat.id})),jobs:await helperGenerations.list(args?.sessionId)}
    },
    async stopBackgroundScriptGeneration(args) {
      if(args?.scriptScope||args?.scriptId)throw Error('后台脚本控制只能在宿主设置中使用')
      const job=(await helperGenerations.list(args?.sessionId)).find(job=>job.id===args?.id)
      if(!job)return {stopped:false}
      return helperGenerations.stop(job.scope.sessionId,job.id,job.scriptId,job.scope.lifecycleRevision)
    },
    async recoverScriptGeneration(args) {
      if(args?.scriptScope||args?.scriptId)throw Error('生成结果核对只能在宿主设置中使用')
      return helperGenerations.recovery(args.sessionId,args.id,{reviewed:args.reviewed===true})
    },
    async getDisplayPreferences() {
      return { hideContextAndReasoning: (await readTavernSettings()).hideContextAndReasoning }
    },
    async getTavernSettings() {
      const settings=await readTavernSettings();return {writingSkills:await writingSkillsFor({disabledWritingSkills:settings.defaultDisabledWritingSkills}),settings,modelCatalog:await tavernModelCatalog(),releaseCapabilities:TAVERN_RELEASE_CAPABILITIES}
    },
    async getSceneImageSettings(args) { return { settings: await enabledSceneIllustrations().settings(args?.provider) } },
    async saveSceneImageSettings(args) { return { settings: await enabledSceneIllustrations().configure(args) } },
    async testSceneImageConnection(args) { return await enabledSceneIllustrations().testConnection(args) },
    async listSceneImageModels(args) { return await enabledSceneIllustrations().listModels(args) },
    async sceneImageStatus(args) {
      return { illustration: await enabledSceneIllustrations().status(args.sessionId, args.turn) }
    },
    async recordSceneImageInteraction(args) {
      const chat = await chatForSession(str(args.sessionId))
      if (chat) await recordSceneImageInteraction(sceneDiagnostics, chat.id, args).catch(() => {})
      return { recorded: Boolean(chat) }
    },
    async generateSceneImage(args) {
      const chat = await chatForSession(str(args.sessionId))
      const record = (stage, reason) => recordSceneImageInteraction(sceneDiagnostics, chat?.id, { requestId: args.requestId, turn: args.turn, stage, reason }).catch(() => {})
      await record('received')
      try {
        const illustration = await enabledSceneIllustrations().start(args.sessionId, args.turn, args.key, args)
        await record('returned')
        return { illustration }
      } catch (error) { await record('failed', 'start-error'); throw error }
    },
    async retrySceneImageSave(args) {
      return { illustration: await enabledSceneIllustrations().retrySave(args.sessionId, args.turn, args.key, args.requestId) }
    },
    async cancelSceneImage(args) {
      return { illustration: await enabledSceneIllustrations().cancel(args.sessionId, args.turn, args.key, args.requestId) }
    },
    async removeSceneImage(args) {
      return { illustration: await enabledSceneIllustrations().removeImage(args.sessionId, args.turn, args.key, args.versionId) }
    },
    async setSceneImageReference(args) {
      return { illustration: await enabledSceneIllustrations().setReference(args.sessionId, args.turn, args.key, args.versionId, args.consent, args.enabled !== false, args.personId) }
    },
    async updateTavernSettings(args) { return { settings: await updateTavernSettings(args && args.patch) } },
    async exportSettingsBundle(args) { return await settingsBundles.export(args) },
    async inspectSettingsBundle(args) { return settingsBundles.inspect(args?.payload) },
    async importSettingsBundle(args) { return await settingsBundles.import(args) },
    async getCurrentMvuEdit(args) {
      return currentMvuEditSnapshot(templateInputView(await chatForSession(args?.sessionId)).chat)
    },
    async saveCurrentMvuEdit(args) {
      return await tavernScriptHostAdapter.updateVariables(args?.sessionId,args?.option,args?.variables,args?.expectedLifecycleRevision,undefined,args?.expectedVariables,'replace',true)
    },
    async getSystemPrompts() { return { systemPrompts: presentSystemPrompts(await readTavernSettings()) } },
    async updateSystemPrompt(args) {
      const name = str(args && args.name)
      if (!SYSTEM_PROMPT_NAMES.includes(name)) throw new Error('未知系统提示词: ' + name)
      return { systemPrompts: presentSystemPrompts(await updateTavernSettings({ systemPrompt: { name, text: args && args.text } })) }
    },
    async resetSystemPrompts() {
      return { systemPrompts: presentSystemPrompts(await updateTavernSettings({ resetSystemPrompts: true })) }
    },
    async importSystemPrompts(args) {
      return { systemPrompts: presentSystemPrompts(await updateTavernSettings({ systemPrompts: importSystemPromptDocument(args && args.payload) })) }
    },
    async exportSystemPrompts() {
      const current = presentSystemPrompts(await readTavernSettings())
      const document = { spec: current.spec, version: current.version, prompts: Object.fromEntries(current.prompts.map(function (item) { return [item.name, item.text] })) }
      return { name: 'dsh-tavern-system-prompts.json', text: JSON.stringify(document, null, 2) + '\n' }
    },
    async getTavernBackgroundRetirementNotices(args) { return getTavernBackgroundRetirementNotices(args) }
  }
}
