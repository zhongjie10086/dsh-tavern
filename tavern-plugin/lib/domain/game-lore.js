import { isDeepStrictEqual } from 'node:util'
import { decisionRows, nativeDecisions, readWorldBookDecisions, unavailableReason } from './worldbook-decisions.js'
import { compatibilityTiming, compatibilityUnavailable } from './compatibility-worldbook.js'
import { isMvuUpdateEntry, isWorldBookTemplateEntry } from './worldbook-recall.js'
import { injectionOrderRows, reorderPreparedWorldbook } from './worldbook-order.js'
import { worldbookSourceKey } from './private-worldbooks.js'
import { researchChange, researchSources, researchStamp } from './research-worldbook.js'
import { selectCardStyle } from './card-style-selection.js'

export const gameLoreMethods = new Set(['getGameWorldBookDecisions', 'getGameStyle', 'setGameStyle', 'getGameWorldBookOrder', 'setGameWorldBookOrder',
  'getGameResearch', 'previewGameResearchWrite', 'applyGameResearchWrite', 'getGameHistoryRecall'])

function currentConditions(chat, book, prepared) {
  const entries = book?.view?.entries
  if (!entries?.length) return []
  const timing = chat.requestMode === 'sillytavern' ? compatibilityTiming(chat) : null
  return decisionRows(entries, entry => {
    const blocked = timing ? compatibilityUnavailable(entry) : unavailableReason(entry) || (isMvuUpdateEntry(entry) && 'background')
    const conditions = [entry.enabled === false ? 'off' : 'on']
    if (blocked && blocked !== 'disabled') conditions.push(blocked)
    const template = isWorldBookTemplateEntry(entry) || /^[ \t]*@@/m.test(entry.content)
    if (template) conditions.push('template-pending')
    if (blocked) return conditions
    const gate = timing?.timedGate(entry)
    if (gate) conditions.push(gate === 'sticky' ? 'sticky-window' : gate)
    if (!gate && !entry.constant) conditions.push(timing ? 'keyword-pending' : prepared ? 'keyword-scan' : 'no-scan')
    if (timing && !gate) {
      if (entry.delayUntilRecursion) conditions.push('recursive-pending')
      if (entry.probabilityEnabled !== false && entry.probability < 100) conditions.push('probability-pending')
      if (entry.group?.trim()) conditions.push('group-pending')
    }
    if (conditions.length === 1) conditions.push('eligible')
    return conditions
  }, book)
}

export function createGameLore({ foreground, busy, update, books, readCard, readStyle, recall }) {
  async function bound(chat) { return books.bound(chat.cardPath, await readCard(chat), chat) }
  function orderField(group) {
    if (group === undefined || group === 'resident') return 'worldBookResidentOrder'
    if (group === 'dynamic') return 'worldBookDynamicOrder'
    throw Error('世界书排序组无效')
  }
  async function orderState(chat, group) {
    const field = orderField(group), rows = injectionOrderRows(await bound(chat), chat[field], group)
    return { rows, group: group || 'resident', custom: Boolean(chat[field]?.length),
      stamp: researchStamp([chat.id, field, rows, chat[field]]) }
  }
  async function targetBooks(chat) {
    const book = await bound(chat)
    return book?.mergedRecords || (book ? [book] : [])
  }
  async function research(chat, args) {
    const book = (await targetBooks(chat)).find(book => worldbookSourceKey(book.source) === args.target)
    if (!book) throw Error('目标世界书已解绑，请重新选择本局来源')
    // Preserve out-of-scope mirror rows in the underlying record when applying a patch.
    const record = await books.getForChat(chat, book.source)
    if (!record) throw Error('目标世界书已不可用')
    return { book: record, ...researchChange(chat, record, args.id) }
  }
  function styleStamp(chat) { return researchStamp([chat.id, chat.cardPath, chat.cardStyleSelection || null]) }
  return async function dispatch(method, args = {}) {
    if (args.scriptScope || args.scriptId) throw Error('本局资料只能在宿主游戏界面操作')
    const chat = await foreground(args.sessionId)
    if (!['story', 'script'].includes(chat.mode || 'story')) throw Error('请先打开游玩会话')
    if (method === 'getGameStyle') {
      const state = { selection: chat.cardStyleSelection || null, stamp: styleStamp(chat) }
      try { return { ...state, reference: await readStyle(chat.cardPath, args.page || 0) } }
      catch (error) { return { ...state, reference: null, sourceError: error.message } }
    }
    if (method === 'getGameHistoryRecall') return recall({ query: args.query, turn: args.turn, expectedRevision: args.expectedRevision,
      radius: 0, offset: args.offset, order: args.order, chat })
    if (method === 'getGameWorldBookDecisions') {
      const receipt = readWorldBookDecisions(chat)
      if (!args.includeCurrent) return receipt
      // Keep the original prepared rows separate. The bound source may have
      // changed since settlement, even for the same displayed name and UID.
      const dynamic = chat.requestMode !== 'sillytavern' && chat.preparedWorldBook?.revision === chat.timeline?.revision
        ? nativeDecisions(chat).dynamic : null
      const prepared = dynamic?.length ? { turn: chat.preparedWorldBook.turn ?? null } : null
      if (prepared) {
        // The next settlement can produce identical rows for a different turn.
        const basedOn = receipt && chat.timeline.operations[chat.lastWorldBookDecisions.operationId].basedOn
        if (basedOn?.revision === chat.preparedWorldBook.revision && isDeepStrictEqual(dynamic, receipt?.groups?.dynamic)) prepared.sameAsBuild = true
        else prepared.rows = dynamic
      }
      const result = { receipt, prepared }
      let book
      try { book = await bound(chat) }
      catch (error) { return { ...result, sourceError: error.message } }
      return { ...result, current: currentConditions(chat, book, prepared) }
    }
    if (method === 'getGameWorldBookOrder') return orderState(chat, args.group)
    if (method === 'getGameResearch') {
      const diagnostics = [], sources = researchSources(chat, diagnostics)
      return { sources, diagnostics,
        books: (await targetBooks(chat)).map(book => ({ key: worldbookSourceKey(book.source), name: book.view.displayName })) }
    }
    if (method === 'previewGameResearchWrite') return (await research(chat, args)).preview
    if (await busy(args.sessionId)) throw Error('请等待当前生成和后台任务完成后再修改本局资料')
    const saved = await update(chat.id, async current => {
      if (current.sessionId !== args.sessionId || current.cardPath !== chat.cardPath || current.timeline?.branchId !== chat.timeline?.branchId
          || Object.values(current.timeline?.operations || {}).some(op => op.status === 'running')) throw Error('本局状态已变化，请刷新后重试')
      if (method === 'setGameStyle') {
        if (args.stamp !== styleStamp(current)) throw Error('本局文风已变化，请重新读取')
        if (args.enabled === false) delete current.cardStyleSelection
        else if (args.enabled === true) current.cardStyleSelection = selectCardStyle(await readStyle(current.cardPath, args.page), args)
        else throw Error('需要指定本局文风开关')
      } else if (method === 'setGameWorldBookOrder') {
        const field = orderField(args.group), state = await orderState(current, args.group)
        if (args.stamp !== state.stamp) throw Error('本局条目来源或顺序已变化，请刷新')
        if (args.reset === true) delete current[field]
        else {
          const keys = new Set(state.rows.map(row => row.key))
          if (!Array.isArray(args.keys) || args.keys.length !== keys.size || new Set(args.keys).size !== keys.size
              || args.keys.some(key => !keys.has(key))) throw Error('请提交所选分组所有条目的完整顺序')
          current[field] = [...args.keys]
        }
        if (args.group === 'dynamic') reorderPreparedWorldbook(current, !current.preparedWorldBook?.orderParts && current.preparedWorldBook?.refs?.length > 1 ? await bound(current) : null)
      } else if (method === 'applyGameResearchWrite') {
        await books.migrateChat(current)
        const change = await research(current, args)
        if (args.stamp !== change.preview.stamp) throw Error('研究结果或目标内容已变化，请重新预览差异')
        if (change.preview.changed) await books.replaceForChat(current, change.book, change.document)
      } else throw Error('未知的本局资料操作')
      return current
    }, { source: 'game-lore.' + method })
    if (method === 'setGameWorldBookOrder') return orderState(saved, args.group)
    if (method === 'setGameStyle') return { selection: saved.cardStyleSelection || null, stamp: styleStamp(saved) }
    return { saved: true }
  }
}
