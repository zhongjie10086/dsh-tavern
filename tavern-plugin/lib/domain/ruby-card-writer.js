import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

// Only the host script manager can publish the persisted, game-local RUBY field.
// No caller-supplied card path, field or replacement document is accepted.
export function createRubyCardPublication({ files, preparation, resolve, changed }) {
  function intent(args) {
    if (args.scriptScope || args.scriptId) throw Error('仅宿主脚本管理可将本局配置写入库卡')
    return resolve(args)
  }
  function inspect(chat, ownerId, card) {
    const field = chat.tavernPluginMetadata?.['dsh_card_extensions:' + ownerId]?.RubyAnalyzer
    if (!field || typeof field.present !== 'boolean' || field.present && field.value === undefined) throw Error('本局还没有可写入库卡的 RUBY 编辑')
    const raw = preparation.present({card,as:'raw'})
    const wrapped = ['chara_card_v2','chara_card_v3'].includes(raw.spec) && raw.data && typeof raw.data === 'object'
    const before = structuredClone((wrapped ? raw.data : raw).extensions?.RubyAnalyzer ?? null)
    const after = field.present ? structuredClone(field.value) : null
    const revision = createHash('sha256').update(JSON.stringify([chat.id,chat.cardPath,chat.tavernHelperLifecycleRevision,ownerId,before,after])).digest('hex')
    return {before,after,revision,changed:!isDeepStrictEqual(before,after),pointer:(wrapped ? '/data' : '')+'/extensions/RubyAnalyzer'}
  }
  function summary(field) {
    if (field === null) return '无配置'
    const presets = Array.isArray(field.presets) ? field.presets : []
    const selected = presets.find(preset => preset?.id === field.activePresetId)
    return presets.length + ' 套方案，当前 ' + (selected?.name || field.activePresetId || '未指定')
  }
  return async function publish(args) {
    const chat = await intent(args)
    const path = await files.canonicalPath(chat.cardPath,'card')
    return files.withEditLock(path, async () => {
      const current = await intent(args)
      if (current.id !== chat.id || current.cardPath !== chat.cardPath) throw Error('当前角色卡已切换')
      const text = await files.readText(path)
      if (!text) throw Error('角色卡不存在')
      const card = JSON.parse(text), plan = inspect(current,args.ownerId,card)
      if (args.revision === undefined) return {path,revision:plan.revision,changed:plan.changed,before:summary(plan.before),after:summary(plan.after)}
      if (args.revision !== plan.revision) throw Error('本局配置或库卡已变化，请重新核对')
      if (!plan.changed) return {updated:false,path}
      const patch = plan.after === null ? {op:'delete',path:plan.pointer} : {op:'set',path:plan.pointer,value:plan.after}
      const result = preparation.update({kind:'card',card,rawOperations:[patch]})
      await files.writeWorking(path,JSON.stringify(result.card,null,2),{expectedText:text})
      await changed(path)
      return {updated:true,path}
    })
  }
}
