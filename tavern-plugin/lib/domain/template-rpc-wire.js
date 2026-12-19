import { randomUUID } from 'node:crypto'
import { isFrozenJson } from './readonly-json.js'

// Playwright's object serializer walks every field into its own wire objects.
// Plain JSON state can cross as one string. Keep the original transport for
// values that JSON would alter (including own undefined properties and -0).
export function packTemplateRpcResult(value) {
  let exact = true
  try {
    const json = JSON.stringify(value, function (key, item) {
      const original = this[key]
      if (original === undefined || typeof original === 'bigint' || typeof original === 'function' || typeof original === 'symbol'
        || typeof original === 'number' && (!Number.isFinite(original) || Object.is(original, -0))
        || original && typeof original === 'object' && !Array.isArray(original) && ![Object.prototype, null].includes(Object.getPrototypeOf(original))) exact = false
      return item
    })
    if (exact && json !== undefined) return { json }
  } catch { /* Let the original transport handle unsupported or cyclic values. */ }
  return { raw: value }
}

export function unpackTemplateRpcResult(wire) {
  return Object.prototype.hasOwnProperty.call(wire, 'json') ? JSON.parse(wire.json) : wire.raw
}

// One cursor per executor page. Drafts can have the same revision as a different
// committed history, so only reuse identical immutable rows or exact wire text.
// Settings, books, card and metadata are refreshed independently on every read.
export function createTemplateStateWriter() {
  let last
  function pack(value, cursor) {
    const {chat,...state} = value.state
    const {chatId,sessionId,lifecycleRevision} = state
    const base = last && last.cursor === cursor && last.chatId === chatId &&
      last.sessionId === sessionId && last.lifecycleRevision === lifecycleRevision ? last : null
    const rows = [], set = []
    for (const [index,row] of chat.entries()) {
      const previous = base?.rows[index]
      const frozen = isFrozenJson(row)
      if (frozen && previous === row) { rows.push(row); continue }
      const {json} = packTemplateRpcResult(row)
      if (json === undefined) {
        last = undefined
        return packTemplateRpcResult(value)
      }
      rows.push(frozen ? row : json)
      if (previous !== json) set.push([index,json])
    }
    last = {cursor:randomUUID(),chatId,sessionId,lifecycleRevision,stateRevision:state.stateRevision,rows}
    return {...packTemplateRpcResult({...value,state}),
      history:{cursor:last.cursor,base:base?.cursor,length:rows.length,set}}
  }
  // Only the transport is incremental. Restore the full submitted prefix before
  // the ordinary journal lookup, identity checks and three-way merge.
  function unpackSave(wire) {
    const args = unpackTemplateRpcResult(wire)
    if (!wire.changes) return args
    const {base,set} = wire.changes
    if (!last || last.cursor !== base || !Array.isArray(set) || set.length > last.rows.length ||
        last.chatId !== args.state?.chatId || last.sessionId !== args.state?.sessionId ||
        last.lifecycleRevision !== args.state?.lifecycleRevision || last.stateRevision !== args.state?.stateRevision ||
        Object.hasOwn(args.state,'chat')) throw Error('模板增量保存版本已失效，请重新读取')
    const chat = last.rows.map(row => typeof row === 'string' ? JSON.parse(row) : row)
    let previous = -1
    for (const [index,text] of set) {
      if (!Number.isSafeInteger(index) || index <= previous || index >= chat.length || typeof text !== 'string') {
        throw Error('模板增量保存楼层无效')
      }
      chat[index] = JSON.parse(text)
      previous = index
    }
    return {...args,state:{...args.state,chat}}
  }
  return {pack,unpackSave}
}

// Sent to the page alongside unpackTemplateRpcResult. Never use the plugin's
// mutable working state as the baseline for the next read or save receipt.
export function createTemplateStateReader() {
  let last
  return {
    cursor: () => last?.cursor,
    packSave(args) {
      const {chat,...state} = args.state
      if (!last || !Array.isArray(chat) || chat.length !== last.rows.length ||
          last.chatId !== state.chatId || last.sessionId !== state.sessionId ||
          last.lifecycleRevision !== state.lifecycleRevision || last.stateRevision !== state.stateRevision) {
        return packTemplateRpcResult(args)
      }
      const set = []
      for (const [index,row] of chat.entries()) {
        const {json} = packTemplateRpcResult(row)
        if (json === undefined) return packTemplateRpcResult(args)
        if (json !== last.rows[index]) set.push([index,json])
      }
      return {...packTemplateRpcResult({...args,state}),changes:{base:last.cursor,set}}
    },
    unpack(wire) {
      const value = unpackTemplateRpcResult(wire)
      const history = wire.history
      if (!history) { last = undefined; return value }
      if (history.base && history.base !== last?.cursor) throw Error('模板增量读取版本已失效')
      const rows = history.base ? last.rows.slice(0,history.length) : []
      for (const [index,text] of history.set) rows[index] = text
      if (rows.length !== history.length) throw Error('模板增量历史不完整')
      value.state.chat = Array.from(rows,text => JSON.parse(text))
      const {chatId,sessionId,lifecycleRevision,stateRevision} = value.state
      last = {cursor:history.cursor,chatId,sessionId,lifecycleRevision,stateRevision,rows}
      return value
    }
  }
}
