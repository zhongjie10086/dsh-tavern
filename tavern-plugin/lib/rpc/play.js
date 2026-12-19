export function createPlayRpc({
  scriptNavigation, playManagement, invalidateSkills, setPlayerName, setRequestMode,
  ensureNativeOpening, candidateGenerator, candidateTasks, readCardWorkspace, worldBooks,
  cardPreparation, creativePlay, sessionView, bodyEditor, ledgerEditor, addGuide, deleteGuide,
  manualCharacterDesign, guideLibrary, saveGuidePlan, loadGuidePlan, inputEditor, regenBody,
  rollbackPreview, rollbackTurn, backgroundAgentRunner, stopBackground, retrySettlement,
  setMvuSettlementPaused
}) {
  return {
    async browseScript(args) { return scriptNavigation.browse(args.sessionId,args.position) },
    async pointScript(args) { return scriptNavigation.point(args.sessionId,args) },
    async setScriptChunkSize(args) { return scriptNavigation.setChunkSize(args.sessionId,args) },
    async applyPlayConfiguration(args) {
      const result=await playManagement.apply(args.sessionId,args.operation,args.expectedRevision);invalidateSkills();return result
    },
    async setPlayerName(args) {
      return { playerName: await setPlayerName(args && args.sessionId, args && args.userName) }
    },
    async setRequestMode(args) {
      return { requestMode: await setRequestMode(args && args.sessionId, args && args.requestMode) }
    },
    async ensureOpening(args) { return { view: await ensureNativeOpening(args && args.sessionId) } },
    async getChoices(args) {
      return { candidates: await candidateGenerator.find({ sessionId: args && args.sessionId, messageId: args && args.messageId }) }
    },
    async startChoices(args) { return await candidateTasks.startLegacy(args) },
    async exportCard(args) {
      const cardPath = args && args.path
      const workspace = await readCardWorkspace(cardPath)
      if (workspace === undefined) throw new Error('人物卡不存在: ' + (args && args.path))
      const characterBook = await worldBooks.characterBookForCard(cardPath)
      return { document: cardPreparation.present({ card: workspace, as: 'sillytavern-v3', characterBook }) }
    },
    async previewCreativePlay(args) { return await creativePlay.preview(args) },
    async changeCreativePlay(args) { return {...await creativePlay.change(args),view:await sessionView(args.sessionId)} },
    async undoProsePolish(args) { return {view:await bodyEditor.undo(args.sessionId,args.token)} },
    async editLedger(args) { await ledgerEditor(args || {}); return { view: await sessionView(args.sessionId) } },
    async addGuide(args) { return { guides: await addGuide(args && args.sessionId, args && args.text) } },
    async deleteGuide(args) { return { guides: await deleteGuide(args && args.sessionId, args && args.id) } },
    async removeCharacterDesign(args) {
      return await manualCharacterDesign.remove({ sessionId: args?.sessionId, name: args?.name, expectedStamp: args?.expectedStamp })
    },
    async designCharacter(args) {
      return await manualCharacterDesign.start({ sessionId: args && args.sessionId, guidance: args && args.guidance })
    },
    async listGuideLibrary() { return { items: await guideLibrary.list() } },
    async saveGuideLibrary(args) { return { item: await saveGuidePlan(args && args.sessionId, args && args.name) } },
    async loadGuideLibrary(args) { return { guides: await loadGuidePlan(args && args.sessionId, args && args.id) } },
    async updateGuideLibrary(args) { return { item: await guideLibrary.update(args || {}) } },
    async deleteGuideLibrary(args) { await guideLibrary.remove(args || {}); return { ok: true } },
    async getInputEdit(args) { return {edit:await inputEditor.read(args?.sessionId,args?.turn)} },
    async saveInputEdit(args) { return {view:await inputEditor.save(args?.sessionId,args)} },
    async getBodyEdit(args) { return { edit: await bodyEditor.read(args && args.sessionId) } },
    async saveBodyEdit(args) { return { view: await bodyEditor.save(args && args.sessionId, args) } },
    async regenBody(args) {
      return { view: await regenBody(args && args.chatId, args && args.guidance, args && args.sessionId, args?.expectedTurn) }
    },
    async getRollbackPreview(args) { return { preview: await rollbackPreview(args?.sessionId, args?.chatId) } },
    async rollbackTurn(args) {
      return { view: await rollbackTurn(args && args.sessionId, args && args.chatId, args?.expectedTurn, args?.expectedCharacterDesignStamp) }
    },
    async getBackgroundProgress(args) { return { progress: backgroundAgentRunner.progress(args && args.sessionId) } },
    async stopBackground(args) { return await stopBackground(args && args.sessionId, args && args.operationId) },
    async retrySettlement(args) {
      return { view: await retrySettlement(args && args.sessionId, args && args.turn, args?.guidance) }
    },
    async retryMvuSettlement(args) {
      return { view: await retrySettlement(args && args.sessionId, args && args.turn, args?.guidance) }
    },
    async setTavernMvuSettlementPaused(args) {
      if (args?.scriptScope || args?.scriptId) throw new Error('MVU 变量结算开关只能从宿主界面操作')
      return { view: await setMvuSettlementPaused(args && args.sessionId, args?.paused === true) }
    }
  }
}
