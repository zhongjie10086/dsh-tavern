import { listLocalSpeechVoices, synthesizeLocalSpeech } from '../domain/local-speech.js'
import { conversationSpeechRows } from '../domain/conversation-text-export.js'
import { sanitizeModuleFailure, sanitizeMvuLoadDiagnostic, redactMvuLoadError } from '../domain/mvu-diagnostics.js'
import { replaceTavernHelperMessages } from '../domain/tavern-helper-context.js'

export function createConversationsRpc({
  readTavernSettings, listTavernSessions, chatForSession, chatForSessionReadonly, str, updateChatReceipt, conversationRegistry,
  sessionSignals, cardArchiveOperations, mobileCardImport, importCard, deleteCard, deleteChats,
  deleteChat, prepareConversationFork, forkChat, gameResourceBindings, gamePackages,
  gamePackageTransfer, groupOfMode, historyOperations, replySwipeRevision, profileSessionAccess,
  exportConversation, exportTavernLogs, deletedChatIds, compatibilityDiagnostics, mvuDiagnostics,
  readChatCard, attachPlayChatDebug, captureDisplayRuntime
}) {
  async function archive(args, method) {
    if (args?.scriptScope || args?.scriptId) throw Error('素材包只能从宿主界面操作')
    return await cardArchiveOperations[method](args || {})
  }

  return {
    async listSessions() {
      const settings = await readTavernSettings()
      return { sessions: await listTavernSessions(), capabilities: { compatibilityMode: true, trustedCardMode: settings.trustedCardMode } }
    },
    async renameConversation(args) {
      const chat=await chatForSessionReadonly(args?.sessionId)
      if(!chat)throw Error('当前会话没有绑定 Tavern 对话')
      const title=str(args?.title)
      const saved=await updateChatReceipt(chat.id,current=>{current.title=title;return current},{source:'conversation.rename'}, current=>current.title)
      if(!saved)throw Error('本局已不存在')
      sessionSignals.publish(args.sessionId,{kind:'tavern-state',version:'rename:'+Date.now()})
      return {title:saved.value}
    },
    async markConversationOpened(args) { return await conversationRegistry.touch(args && args.sessionId, Date.now()) },
    inspectCardArchive: archive,
    applyCardArchive: archive,
    getCardArchiveMaterials: archive,
    trustCardArchiveStage: archive,
    downloadCardArchive: archive,
    readCardArchiveMaterial: archive,
    undoCardArchive: archive,
    async listMobileCardImports() { return await mobileCardImport.list() },
    async importMobileCard(args) {
      if(args?.scriptScope||args?.scriptId)throw Error('人物卡导入只能从宿主界面操作')
      return { card: await importCard(await mobileCardImport.read(args && args.id),args?.trustResource===true) }
    },
    async importCard(args) {
      if(args?.trustResource && (args.scriptScope||args.scriptId))throw Error('导入授信只能由宿主界面设置')
      return { card: await importCard(args && args.payload,args?.trustResource===true) }
    },
    async deleteCard(args) { return await deleteCard(args && args.path) },
    async prepareDeleteChats(args) { return await deleteChats(args && args.chatIds, true) },
    async deleteChats(args) { return await deleteChats(args && args.chatIds) },
    async deleteChat(args) { return await deleteChat(args && args.chatId) },
    async prepareConversationFork(args) {
      const plan = await prepareConversationFork(args?.chatId, args?.sessionId, args?.turn)
      return { turn: plan.turn, atSeq: plan.atSeq, sourceRevision: plan.source._storageRevision }
    },
    async forkChat(args) {
      return { fork: await forkChat(args?.chatId, args?.sessionId, args?.targetSessionId, args?.turn, args?.sourceRevision, args?.atSeq,args?.route) }
    },
    async exportGamePackage(args) {
      if(args.scriptScope||args.scriptId)throw Error('整局包只能由宿主界面导出');await gameResourceBindings.refresh(args.sessionId);return {document:await gamePackages.export(args.sessionId)}
    },
    async exportGamePackageFile(args) {
      if(args.scriptScope||args.scriptId)throw Error('整局包只能由宿主界面导出');await gameResourceBindings.refresh(args.sessionId);return gamePackageTransfer.prepareExport(args.sessionId)
    },
    async previewGamePackage(args) {
      if(args.scriptScope||args.scriptId)throw Error('整局包只能由宿主界面导入');return {preview:await gamePackages.preview(args.document)}
    },
    async importGamePackage(args) {
      if(args.scriptScope||args.scriptId)throw Error('整局包只能由宿主界面导入');return args.transferId?gamePackageTransfer.importFile(args):gamePackages.import(args)
    },
    async selectReplySwipe(args) {
      if (args.scriptScope || args.scriptId) throw Error('请在正文中选择回复版本')
      const chat = await chatForSession(args.sessionId)
      if (!chat || groupOfMode(chat.mode || 'story') !== 'play') throw Error('当前会话不是游玩对话')
      await historyOperations.mutate(chat,draft=>{
        const row = draft.messages[args.floor]
        if (!Number.isSafeInteger(args.floor) || row?.role !== 'assistant' || !Number.isSafeInteger(args.index) || args.index < 0 || args.index >= (row.swipes?.length || 0)
          || replySwipeRevision(chat,chat.messages[args.floor]) !== args.revision) throw Error('回复版本已变化，请刷新')
        return replaceTavernHelperMessages(draft,[{message_id:args.floor,swipe_id:args.index}])
      })
      return {updated:true}
    },
    async getSpeechRows(args) {
      const chat = await profileSessionAccess.exportTarget(undefined,args.sessionId)
      if (!chat) throw Error('当前对话不可用')
      return { rows:conversationSpeechRows(chat) }
    },
    async listLocalSpeechVoices() { return listLocalSpeechVoices() },
    async synthesizeLocalSpeech(args) { return synthesizeLocalSpeech(args) },
    async exportConversation(args) {
      return await exportConversation(args && args.chatId, args && args.sessionId, args && args.title)
    },
    async exportTavernLogs(args) { return await exportTavernLogs(args && args.sessionId) },
    async recordTavernCompatibilityCalls(args) {
      // Diagnostics only need a valid session link, not the full chat snapshot.
      const sessionId = str(args && args.sessionId), chatId = (await conversationRegistry.links())[sessionId]
      if (!chatId || deletedChatIds.has(chatId)) throw new Error('当前 Session 没有绑定 Tavern 对话')
      await compatibilityDiagnostics.record(sessionId, args && args.runtimeId, args && args.calls)
      return { recorded: true }
    },
    async recordMvuRuntimeDiagnostic(args) {
      // Diagnostics only need a valid session link, not the full chat snapshot.
      const sessionId = str(args && args.sessionId), chatId = (await conversationRegistry.links())[sessionId]
      if (!chatId || deletedChatIds.has(chatId)) throw new Error('当前 Session 没有绑定 Tavern 对话')
      const diagnostic = args && args.diagnostic || {}
      if (diagnostic.kind === 'mvu-load' || diagnostic.kind === 'script-load') {
        const detail = sanitizeMvuLoadDiagnostic(diagnostic)
        if (!detail) return { recorded: false }
        try { await mvuDiagnostics.record(sessionId, { stage: diagnostic.kind, diagnostic: detail }) }
        catch { return { recorded: false } }
        return { recorded: true }
      }
      await mvuDiagnostics.record(sessionId, { stage: 'script-runtime', diagnostic: { level: diagnostic.level === 'error' ? 'error' : 'warn', scriptId: str(diagnostic.scriptId).slice(0, 200), message: redactMvuLoadError(diagnostic.message, 4000), ...(sanitizeModuleFailure(diagnostic.moduleFailure) ? { moduleFailure: sanitizeModuleFailure(diagnostic.moduleFailure) } : {}) } })
      return { recorded: true }
    },
    async getPlayChatDebugTarget(args) {
      const sourceChat = await chatForSession(args && args.sessionId)
      if (sourceChat === undefined || ((sourceChat.mode || 'story') !== 'story' && (sourceChat.mode || 'story') !== 'script')) throw new Error('当前对话不是游玩对话')
      const card = await readChatCard(sourceChat)
      return { card: { path: sourceChat.cardPath, name: card.name }, chatId: sourceChat.id }
    },
    async attachPlayChatDebug(args) {
      return { reference: await attachPlayChatDebug(args && args.targetSessionId, args && args.sourceSessionId, args && args.turn) }
    },
    async captureDisplayRuntime(args) {
      return await captureDisplayRuntime(args && args.sessionId, args && args.turn, args && args.partIndex, args && args.runtime)
    }
  }
}
