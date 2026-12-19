import { randomInt } from 'node:crypto'
import { readTavernHelperVariables,replaceTavernHelperVariables } from './tavern-helper-context.js'

// One line per action: label | NdS±K | DC | optional stat_data path | success delta | failure delta.
export function parseChecks(source) {
  if (typeof source !== 'string' || source.length > 2000) throw Error('检定规则最多 2000 字')
  const lines = source.split(/\r?\n/).filter(line => line.trim())
  if (!lines.length || lines.length > 8) throw Error('每组需要 1 至 8 项检定')
  return lines.map(line => {
    const fields = line.split('|').map(field => field.trim())
    const [label, formula, threshold, path, win, loss] = fields
    const match = /^(\d{1,2})d(\d{1,4})([+-]\d{1,4})?$/i.exec(formula)
    if (![3,6].includes(fields.length) || !label || label.length > 80 || !match || !/^[-+]?\d{1,5}$/.test(threshold)) throw Error('检定格式为 名称 | 1d20+2 | 难度，可追加 | 数值路径 | 成功变化 | 失败变化')
    const count = Number(match[1]), sides = Number(match[2])
    if (!count || count > 20 || sides < 2 || sides > 1000) throw Error('每项支持 1–20 枚 2–1000 面骰')
    const keys = path?.split('.')
    if (fields.length === 6 && (!keys?.length || keys.some(key => !key || ['__proto__','constructor','prototype'].includes(key)) || ![win,loss].every(n => /^[-+]?\d{1,6}$/.test(n)))) throw Error('数值规则需要已有的 stat_data 路径和整数变化量')
    return { label, formula, threshold:Number(threshold), count, sides, modifier:Number(match[3] || 0), ...(keys ? {keys,win:Number(win),loss:Number(loss)} : {}) }
  })
}
export function rollChecks(source, roll = sides => randomInt(1,sides + 1)) {
  return parseChecks(source).map(rule => {
    const rolls = Array.from({length:rule.count}, () => roll(rule.sides))
    const total = rolls.reduce((sum,n) => sum+n,rule.modifier)
    return {...rule,rolls,total,success:total >= rule.threshold}
  })
}
export const lastBody = chat => chat.messages?.findLast(message => message.role === 'assistant')
// The receipt on the committed reply consumes one queue entry. Failed requests
// leave no receipt; a branch or rollback sees only the replies on its own path.
export function pendingDirectorGuides(chat) {
  const queue = chat.playTools?.guideQueue
  if (!Array.isArray(queue) || !queue.length) return []
  const used = new Set((chat.messages || []).filter(row=>row.role==='assistant' && row.directorGuide).map(row=>row.directorGuide.id))
  return queue.filter(row=>typeof row?.id==='string' && typeof row.text==='string' && !used.has(row.id))
}

export function bindPlayChecks(chat, operation) {
  if (!Object.hasOwn(operation,'directorGuide')) {
    const guide = chat.regenInProgress
      ? lastBody(chat.pendingRegeneration?.original || {})?.directorGuide
      : !chat.playTools?.paused && pendingDirectorGuides(chat)[0]
    if (guide) operation.directorGuide = {...guide}
  }
  if (Object.hasOwn(operation,'playChecks')) return
  const pending = chat.pendingPlayChecks
  const anchor = lastBody(chat)?.turn || 0
  let rows
  if (chat.regenInProgress) {
    rows = chat.pendingRegeneration?.original?.messages?.findLast(message => message.role === 'assistant')?.playChecks
  } else if (pending?.anchor === anchor) {
    rows = pending.rows
  } else if (chat.playTools?.autoDice) {
    rows = rollChecks(chat.playTools.dice)
    chat.pendingPlayChecks = {anchor,source:chat.playTools.dice,rows:structuredClone(rows)}
  }
  if (rows?.length) operation.playChecks = structuredClone(rows)
}
export function playTurnPrompt(chat, operation) {
  const sections = []
  if(chat.routeOpening?.turn && lastBody(chat)?.turn===chat.routeOpening.turn) sections.push('【分支试玩起点】'+chat.routeOpening.action)

  if (operation?.playChecks?.length) sections.push('【本轮行动检定】\n' + operation.playChecks.map(r => r.label+' '+r.formula+' ['+r.rolls.join(', ')+'] = '+r.total+' / 难度 '+r.threshold+'：'+(r.success?'成功':'失败')).join('\n')+'\n按已掷结果续写，挂钩数值由宿主结算。')
  const previous = lastBody(chat)
  const changes=previous?.checkRuleReceipt?.changes
  if(changes?.length)sections.push('【上一轮检定数值变化】'+changes.map(c=>c.path+' '+c.before+' → '+c.after).join('；'))
  const review = previous?.directorReview
  if (!chat.playTools?.paused) {
    const advice = operation?.directorGuide?.text || (review?.adopted && review.guide)
    if (advice) sections.push('【导演 Guide】\n'+advice)
  }
  return sections.join('\n\n')
}
export function settleCheckRules(chat,messageId=chat.messages?.findLastIndex(row=>row.role==='assistant')) {
  const body=chat.messages?.[messageId], rules=body?.playChecks?.filter(row=>row.keys)
  if (!rules?.length || body.checkRuleReceipt) return
  try {
    if (!chat.mvu?.enabled || chat.mvu?.settlementPaused || body.mvu?.pending || ['skipped','error','partial','stale'].includes(body.mvu?.receipt?.status)) throw Error('本层 MVU 未启用或尚未成功结算')
    const option={type:'message',message_id:messageId,swipe_id:Math.max(0,Number(body.swipeId)||0)}
    const variables=readTavernHelperVariables(chat,option)
    if(!variables.stat_data || typeof variables.stat_data!=='object')throw Error('本层没有可修改的 MVU 数值')
    const next = structuredClone(variables), changes=[]
    for (const rule of rules) {
      let parent = next.stat_data
      for (const key of rule.keys.slice(0,-1)) parent = parent && Object.hasOwn(parent,key) ? parent[key] : null
      const key = rule.keys.at(-1), before = parent && Object.hasOwn(parent,key) ? parent[key] : undefined
      const after = before + (rule.success ? rule.win : rule.loss)
      if (typeof before !== 'number' || !Number.isFinite(after)) throw Error('找不到可修改的数值：'+rule.keys.join('.'))
      parent[key] = after
      changes.push({path:rule.keys.join('.'),before,after})
    }
    replaceTavernHelperVariables(chat,{option,variables:next})
    body.checkRuleReceipt = {changes}
  } catch(error) { body.checkRuleReceipt = {error:error.message} }
}
