export function createAccessRpc({
  currentAttachments, toolWorkbench, confirmationPreview, oneTimeApprovals,
  presentUserPreferenceProfile, userPreferenceProfile, restoreApprovedCard, cardPreparation,
  readCard, resourcePermissionCatalog, changeResourcePermissions, chatForSession,
  cardPermissions, cardSecurityIdentity, frameResources, sessionSignals, extensionRuntime,
  originalSpCatalog, readIndex, spPostCommitJobs, agentRegistry
}) {
  async function confirm(args, method) {
    if(args.scriptScope || args.scriptId) throw new Error('该操作只能在宿主确认界面执行')
    const preview = await confirmationPreview(args)
    if (method === 'getTavernConfirmationPreview') return preview
    if (preview.revision !== String(args.expectedRevision)) throw new Error('内容已变化，请重新查看后确认')
    if (method === 'issueTavernConfirmation') return oneTimeApprovals.issue(preview)
    if (preview.action === 'profile-confirm') return {userProfile:presentUserPreferenceProfile(await userPreferenceProfile.confirm({profileId:preview.target,draftRevision:Number(preview.revision),sessionId:preview.sessionId,approvalToken:args.approvalToken}))}
    const restored = await oneTimeApprovals.consume(args.approvalToken,preview,() => restoreApprovedCard(preview.target,preview.revision))
    return {...restored,card:{...cardPreparation.project(await readCard(preview.target)),path:preview.target}}
  }

  return {
    async readPlayAttachment(args) {
      if (args?.scriptScope || args?.scriptId || args?.owner) throw Error('请在对话中查看附件')
      return {attachment:await currentAttachments(args?.sessionId,args)}
    },
    async getToolWorkbench(args) { return toolWorkbench.view(args?.sessionId,args?.mode) },
    async saveToolWorkbench(args) { return toolWorkbench.save(args||{}) },
    async previewToolWorkbenchImport(args) { return toolWorkbench.preview(args?.document,args?.sessionId,args?.mode) },
    async importToolWorkbench(args) { return toolWorkbench.import(args||{}) },
    async exportToolWorkbench() { return toolWorkbench.export() },
    getTavernConfirmationPreview: confirm,
    issueTavernConfirmation: confirm,
    executeTavernConfirmation: confirm,
    async getTavernCardPermissions(args) {
      if(args.scriptScope||args.scriptId)throw Error('资源授信只能从宿主界面查看')
      return resourcePermissionCatalog(args.sessionId,{currentOnly:args.currentOnly===true})
    },
    async changeTavernResourcePermissions(args) {
      if(args.scriptScope||args.scriptId)throw Error('资源授信只能由宿主界面设置')
      return changeResourcePermissions(args.sessionId,args.targets,args.capabilities)
    },
    async changeTavernCardPermissions(args) {
      if(args.scriptScope||args.scriptId)throw new Error('卡片权限只能由宿主界面确认')
      const chat=await chatForSession(args.sessionId);if(!chat)throw new Error('找不到当前游戏')
      const result=await cardPermissions.change(await cardSecurityIdentity(chat),args.expectedDigest,args.capabilities)
      frameResources.revoke(args.sessionId)
      sessionSignals.publish(args.sessionId,{kind:'tavern-state',version:'card-permissions:'+Date.now()});return result
    },
    async getTavernExtensions() {
      return {extensions:extensionRuntime.status(),templateMigration:await originalSpCatalog.migrationStatus()}
    },
    async previewTavernExtension(args) { return extensionRuntime.preview(args.package) },
    async getBundledTavernExtension() { return extensionRuntime.preview(extensionRuntime.builtin()) },
    async exportTavernExtension() { return {package:await extensionRuntime.export()} },
    async checkTavernExtensionUpdate() { return await extensionRuntime.check() },
    async checkOriginalTavernExtensionUpdate(args) { return await extensionRuntime.checkOriginal(args.ref||'main') },
    async changeTavernExtension(args) {
      const extensionSessions=new Set([args.sessionId,...(await readIndex()).chats.map(chat=>chat.sessionId),...sessionSignals.snapshot().map(signal=>signal.sessionId)].filter(Boolean))
      if(spPostCommitJobs.size||[...extensionSessions].some(id=>agentRegistry.get(id)?.phase?.kind==='running'))throw new Error('请等当前生成和数据库任务结束后更新扩展')
      const result=await extensionRuntime.change(args.command,args.expectedRevision)
      const migration=await originalSpCatalog.initialize()
      for(const sessionId of extensionSessions)sessionSignals.publish(sessionId,{kind:'tavern-state',version:'extensions:'+result.extensions.revision})
      return {...result,templateMigration:migration}
    }
  }
}
