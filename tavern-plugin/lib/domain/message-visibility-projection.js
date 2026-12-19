import { sessionEvents } from './session-events.js'
import { nativeHistoryItems } from './session-history-edit.js'
import { expandCompactedItems, findBindings } from './tavern-history-operations.js'
import { isMessageHidden } from './message-visibility.js'

function bindingIndex(chat, session) {
  if (!session?.surface?.nodes) throw Error('当前会话历史不可用，请重新打开对话')
  const surface = nativeHistoryItems(session, { readonly: true })
  const items = expandCompactedItems(session, surface, { includeTrimmed: true, readonly: true })
  const bindings = findBindings(chat, items, { byIndex: true })
  function resolve(index) {
    const item = items[bindings.get(index)]
    if (!item?.message?.id) throw Error('无法确认第 #' + index + ' 层的原生来源，请检查历史记录')
    return item
  }
  return { surface, items, resolve }
}

// Record the identities of old checkpoints on either transition. A checkpoint
// written while a floor was hidden is also stale after that floor is restored.
export function prepareMessageVisibility(chat, session, index) {
  const { resolve } = bindingIndex(chat, session)
  const first = resolve(index).event.seq
  // A historical fork can expose a checkpoint now shadowed by another.
  // Summaries completed before this floor existed remain usable.
  const invalid = sessionEvents(session).filter(event => event.seq >= first && event.type === 'user/message')
    .map(event => event.data.source?.compactionId).filter(Boolean)
  return { before: session.seq, invalid }
}

/** Build an immutable per-step request projection without touching Session nodes.
 * A stale summary can paraphrase hidden text or carry it verbatim in its appendix.
 * Reconstruct it from original events before retention, volume merge or regex. */
export function messageVisibilityProjection(chat, session) {
  const invalid = new Set(), hidden = []
  for (const [index, row] of (chat?.messages || []).entries()) {
    if (!row?.tavernVisibility) continue
    for (const id of row.tavernVisibility.invalid) invalid.add(id)
    if (isMessageHidden(row)) hidden.push(index)
  }
  if (!invalid.size && !hidden.length) return null
  const { surface, items, resolve } = bindingIndex(chat, session)
  const excluded = new Set(hidden.map(index => resolve(index).message.id))
  const replacements = new Map()
  for (const item of surface) {
    if (!invalid.has(item.message.source?.compactionId)) continue
    const source = expandCompactedItems(session, [item])
    replacements.set(item.message.id, source.map(row => row.message))
  }
  // A previous frame or retrieval can carry another copy of the hidden
  // input. Suppress just the old reads (both call and result), never a live
  // step's invocation or independent tools mixed into an assistant message.
  const staleReads = new Set()
  if (hidden.length) {
    const first = Math.min(...hidden.map(index => resolve(index).event.seq))
    const before = Math.max(...hidden.map(index => chat.messages[index].tavernVisibility.before))
    for (const { message, event } of items) {
      if (event.seq < first || event.seq >= before) continue
      if (message.source?.form === 'foreground-frame' && message.source.plugin === 'dsh-tavern') excluded.add(message.id)
      if (message.role !== 'assistant') continue
      for (const block of message.content) {
        if (block.type === 'tool-call' && ['tavern_recall_history', 'tavern_read_attachment'].includes(block.name)) staleReads.add(block.id)
      }
    }
  }
  function project(message) {
    if (staleReads.has(message.toolCallId || message.source?.callId)) return []
    const hidden = excluded.has(message.id)
    if (!hidden && !staleReads.size) return [message]
    if (!Array.isArray(message.content)) return hidden ? [] : [message]
    const content = message.content.filter(block => {
      if (block.type === 'tool-call') return !staleReads.has(block.id)
      if (block.type === 'tool-result') return !staleReads.has(block.toolCallId)
      return !hidden
    })
    if (!content.length) return []
    return content.length === message.content.length ? [message] : [{ ...message, content }]
  }
  return messages => messages.flatMap(message => {
    const expanded = replacements.get(message?.id)
    return expanded ? expanded.filter(row => row.content?.length).flatMap(project) : project(message)
  })
}
