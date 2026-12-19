import { exportSpCheckpoint } from '../domain/sp-checkpoint.js'
import { gamePresetControls, changeGamePreset } from '../domain/st-game-features.js'
import { databaseState } from '../domain/sp-database.js'
import { planSpTemplateChange } from '../domain/sp-database.js'
import { importSpTemplate } from '../domain/sp-template-library.js'

export function createDatabaseRpc({
  migrationSettings, originalSpCatalog, prepareTextImport, chatForSessionReadonly, groupOfMode,
  chatForSession, updateChatReceipt, spConfigurations, spDatabase, readChatCard, spTemplates,
  spCompanion, spAdvanced, spFillWorldbook, spFillBooks, extensionRuntime, spAuthority
}) {
  return {
    async getMigrationConfiguration() {
      return { configuration: {...await migrationSettings.read(),...(originalSpCatalog.owns()?{templates:await originalSpCatalog.list(),templateOwner:'original'}:{})} }
    },
    async importMigrationConfiguration(args) {
      const prepared = prepareTextImport(args?.payload, '导入文件为空')
      return { imported: await migrationSettings.import(JSON.parse(prepared.text), prepared.name) }
    },
    async exportSpCheckpoint(args) {
      const chat=await chatForSessionReadonly(args.sessionId);if(!chat)throw new Error('当前会话不存在');return {checkpoint:exportSpCheckpoint(databaseState(chat))}
    },
    async getGamePresetControls(args) {
      const chat = await chatForSessionReadonly(args?.sessionId)
      if (!chat || groupOfMode(chat.mode) !== 'play') throw new Error('请先进入一局游玩对话')
      return { controls: gamePresetControls(chat) }
    },
    async changeGamePresetControls(args) {
      const chat = await chatForSessionReadonly(args?.sessionId)
      if (!chat || groupOfMode(chat.mode) !== 'play') throw new Error('请先进入一局游玩对话')
      const saved = await updateChatReceipt(chat.id, current => {
        if (args.expectedVersion !== gamePresetControls(current).version) throw new Error('本局设置已变化，请刷新后重试')
        if (Object.values(current.timeline?.operations || {}).some(op => op.kind === 'body' && op.status === 'running')) throw new Error('请等本轮正文生成结束后再修改预设')
        return changeGamePreset(current, args.operation)
      }, { source: 'preset-controls.change' }, gamePresetControls)
      if (!saved) throw new Error('本局已不存在')
      return { controls: saved.value }
    },
    async listSpConfigurations() { return await spConfigurations.list() },
    async saveSpPlotPreset(args) { return await spConfigurations.save(args) },
    async deleteSpPlotPreset(args) { return await spConfigurations.remove(args?.id) },
    async saveSpDatabaseDefaults(args) { return await spConfigurations.defaults(args?.settings) },
    async previewSpPlot(args) {
      const chat = await chatForSession(args?.sessionId); if (!chat) throw new Error('请先进入一局游玩'); return { database: await spDatabase.previewPlot(args.sessionId, args.userText, await readChatCard(chat)) }
    },
    async cancelSpPlot(args) { return await spDatabase.cancelPlot(args?.sessionId) },
    async listSpTemplates() {
      return { templates:originalSpCatalog.owns()?await originalSpCatalog.list():await spTemplates.list(),owner:originalSpCatalog.owns()?'original':'dsh' }
    },
    async saveSpTemplate(args) { return await spTemplates.save(args) },
    async previewSpChatTemplate(args) {
      if(originalSpCatalog.owns())throw new Error('请在原版 SP 模板目录预览与切换模板')
      const template=(await spTemplates.list()).find(t=>t.id===args.id);if(!template)throw new Error('模板不存在');
      const database=await spDatabase.read(args.sessionId),result=planSpTemplateChange(database.data,template.data,database.locks,args.mode||'preserve');
      return {preview:{id:template.id,name:template.name,updatedAt:template.updatedAt,basis:database.basis,mode:args.mode||'preserve',summary:result.summary,archived:result.archived}};
    },
    async applySpChatTemplate(args) {
      if(originalSpCatalog.owns())throw new Error('请在原版 SP 模板目录切换模板')
      const template=(await spTemplates.list()).find(t=>t.id===args.id);if(!template)throw new Error('模板不存在');
      if(template.updatedAt!==args.updatedAt)throw new Error('模板已变化，请重新预览');
      return {database:await spDatabase.update(args.sessionId,{kind:'template',id:template.id,name:template.name,updatedAt:template.updatedAt,data:template.data,mode:args.mode||'preserve'},args.expectedRevision)};
    },
    async selectSpTemplate(args) { return await spTemplates.select(args?.id) },
    async deleteSpTemplate(args) { return await spTemplates.remove(args?.id) },
    async importSpTableData(args) {
      const imported = importSpTemplate(args?.data, { withData: true })
      return { database: await spDatabase.update(args?.sessionId, { kind: 'import', data: imported.data }, args.expectedRevision), repairs: imported.repairs }
    },
    async querySpDatabase(args) { return await spDatabase.query(args?.sessionId, args.sql, args.parameters) },
    async saveSpCompanionDefaults(args) { return await spCompanion.defaults(args?.sessionId) },
    async getSpCompanion(args) { return await spCompanion.get(args?.sessionId) },
    async spCompanionAction(args) { return { database: await spCompanion.action(args?.sessionId, args.action) } },
    async getSpCompanionImage(args) { return await spCompanion.asset(args?.sessionId, args.id) },
    async saveSpImageCredentials(args) { return await spCompanion.imageCredentials(args?.sessionId, args.key) },
    async getSpDashboard(args) { return await spAdvanced.inspect(args?.sessionId) },
    async syncSpFillWorldbook(args) {
      const result=await spFillWorldbook.sync(args.sessionId);return {...result,database:await spDatabase.read(args.sessionId)}
    },
    async getSpFillWorldbooks(args) {
      const chat=await chatForSessionReadonly(args.sessionId);if(!chat)throw new Error('请先进入游玩');return {books:await spFillBooks.catalog(chat),entries:await spFillBooks.entries(chat,args.scope)}
    },
    async saveSpServiceCredentials(args) {
      return { credentials: await spAdvanced.credentials(args?.patch, args?.sessionId) }
    },
    async runSpAdvanced(args) { return { database: await spAdvanced.task(args?.sessionId, args.kind, args.payload) } },
    async cancelSpAdvanced(args) { return await spDatabase.cancel(args?.sessionId) },
    async getSpDatabase(args) {
      return { database: {...await extensionRuntime.readCache(args?.sessionId),authority:await spAuthority.read(args.sessionId)} }
    },
    async updateSpDatabase(args) {
      return { database: await spDatabase.update(args?.sessionId, args.command, args.expectedRevision) }
    },
    async fillSpDatabase(args) { return { database: await spDatabase.fill(args?.sessionId) } },
    async cancelSpDatabaseFill(args) { return await spDatabase.cancel(args?.sessionId) },
    async generateSpInspiration(args) { return { database: await spDatabase.inspire(args?.sessionId, args.prompt) } },
    async cancelSpInspiration(args) { return await spDatabase.cancelInspiration(args?.sessionId) }
  }
}
