export function createVersionsRpc({
  scriptVariablePolicy, resourceVersionPanel, sessionSignals, gameResourceBindings,
  playManagement
}) {
  async function resourceVersion(args, method) {
    if(args.scriptScope||args.scriptId)throw Error('本局资源版本只能由宿主界面操作')
    if(method==='getResourceVersionPanel')return resourceVersionPanel.get(args.sessionId)
    if(method==='previewResourceVersion')return resourceVersionPanel.preview(args.sessionId,args.key)
    if(method==='discardResourceVersionPreview')return resourceVersionPanel.discard(args.sessionId,args.token)
    const result=method==='applyResourceVersion'?await resourceVersionPanel.apply(args.sessionId,args):await resourceVersionPanel.restore(args.sessionId,args)
    sessionSignals.publish(args.sessionId,{kind:'tavern-state',version:'resource-versions:'+Date.now()});return result
  }

  return {
    async getScriptVariableMigration(args) {
      if(args.scriptScope||args.scriptId)throw Error('变量归属清单只能由宿主界面查看');return scriptVariablePolicy.inspect(args.sessionId)
    },
    getResourceVersionPanel: resourceVersion,
    previewResourceVersion: resourceVersion,
    applyResourceVersion: resourceVersion,
    discardResourceVersionPreview: resourceVersion,
    restoreResourceVersion: resourceVersion,
    async decideScriptVariableMigration(args) {
      if(args.scriptScope||args.scriptId)throw Error('变量迁移只能由玩家选择');const result=await scriptVariablePolicy.decide(args.sessionId,args.selections,args.expectedRevision);sessionSignals.publish(args.sessionId,{kind:'tavern-state',version:'variable-policy:'+result.revision});return result
    },
    async setGameResourceMode(args) {
      if(args.scriptScope||args.scriptId)throw Error('资源跟随设置只能由宿主界面操作');const chat=await gameResourceBindings.setMode(args.sessionId,args.selection,args.expectedRevision);return {modes:chat.resourceBindings,configRevision:chat.playConfigRevision}
    },
    async getPlayManagement(args) { return playManagement.read(args.sessionId) },
    async editTavernPersona(args) { return playManagement.editPersona(args.operation,args.expectedRevision) }
  }
}
