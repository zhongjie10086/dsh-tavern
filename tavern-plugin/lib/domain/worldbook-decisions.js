import { worldBookEntryOwner } from './worldbook-order.js'

// Latest prompt build only. No text, variable values or executable rules in
// the receipt. Never run a template or repeat a random draw to inspect it.
export function decisionRows(entries, reason, book) {
  const ownerOf = worldBookEntryOwner(book)
  const rows = []
  for (const entry of entries || []) {
    if (!entry) continue
    const code = reason(entry)
    if (!code) continue
    const { book: name, uid } = ownerOf(entry)
    const ref = name && uid != null ? String(name).slice(0, 80) + ' #' + uid : String(entry.ref ?? '')
    rows.push([ref, String(entry.title || entry.comment || '').slice(0, 120), code])
  }
  return rows
}

export function unavailableReason(entry) {
  if (entry.enabled === false) return 'disabled'
  if (!String(entry.content || '').trim()) return 'empty'
}

export function residentDecisions(book, refs, processed) {
  const included = new Set(refs)
  const after = processed && new Map(processed.map(entry => [entry.ref, entry]))
  return decisionRows(book.view.entries, entry => {
    const result = after?.get(entry.ref)
    if (!entry.constant && !result?.constant) return
    if (after && !result) return 'filtered'
    if (entry.enabled === false && result?.disable !== true && included.has(entry.ref) && result?.content?.trim()) return 'template-enabled'
    if (result?.disable === true && entry.enabled !== false) return 'template-disabled'
    if (result && !result.content?.trim() && entry.content?.trim()) return 'template-empty'
    if (included.has(entry.ref) && (result || entry).content?.trim()) return 'resident'
    return unavailableReason(entry) || (/^\s*\[mvu_update\]/i.test(entry.comment || entry.title || '') ? 'background' : 'excluded')
  }, book)
}

export function compatibilityDecisions(book, entries, reasons) {
  const before = book?.view?.entries
  const decide = entry => reasons.get(entry) || unavailableReason(entry) || 'initial'
  if (!before || before === entries) return decisionRows(entries, decide, book)
  const original = new Map(before.map(entry => [entry.ref, entry]))
  const rows = decisionRows(entries, entry => {
    const source = original.get(entry.ref)
    original.delete(entry.ref)
    if (source?.enabled && !entry.enabled) return 'template-disabled'
    if (source?.content?.trim() && !entry.content?.trim()) return 'template-empty'
    if (source?.enabled === false && entry.enabled && reasons.get(entry) === 'resident') return 'template-enabled'
    return decide(entry)
  }, book)
  return rows.concat(decisionRows(original.values(), () => 'filtered', book))
}

export function nativeDecisions(chat, residents, scripts) {
  const prepared = chat.preparedWorldBook
  const cache = chat.worldBookRecallDecisions
  const matching = prepared && prepared.branchId === chat.timeline?.branchId && cache && cache.ts === prepared.ts && cache.revision === prepared.revision && cache.branchId === prepared.branchId
  // An absent source has no group. Preserve null (unavailable) and [] (ran
  // without any rows) distinctly, including on the first native turn.
  const groups = {}
  if (residents?.decisions !== undefined) groups.residents = residents.decisions
  if (matching && cache.rows !== undefined) groups.dynamic = cache.rows
  if (scripts?.decisions !== undefined) groups.scripts = scripts.decisions
  return groups
}

export function recordWorldBookDecisions(chat, operationId, groups) {
  const operation = chat.timeline?.operations?.[operationId]
  if (operation?.kind !== 'body' || operation.status !== 'running' || operation.basedOn?.branchId !== chat.timeline.branchId) return
  chat.lastWorldBookDecisions = { chatId:chat.id, operationId, turn:operation.turn, branchId:operation.basedOn.branchId, groups }
}

export function readWorldBookDecisions(chat) {
  const receipt = chat.lastWorldBookDecisions
  if (!receipt || receipt.chatId !== chat.id || receipt.branchId !== chat.timeline?.branchId) return null
  const operation = chat.timeline?.operations?.[receipt.operationId]
  if (operation?.kind !== 'body' || operation.turn !== receipt.turn || operation.status === 'cancelled' ||
      operation.basedOn?.branchId !== receipt.branchId) return null
  return { turn:receipt.turn, status:operation.status, groups:receipt.groups }
}

// Keep the live view small. Only an open inspector asks for the bound books.
export function worldBookDecisionId(chat) {
  const receipt = readWorldBookDecisions(chat)
  return JSON.stringify([chat.id, chat.timeline?.branchId, chat.timeline?.revision,
    receipt && chat.lastWorldBookDecisions.operationId, receipt?.status, chat.requestMode,
    chat.worldbookState?.revision, chat.cardContextRevision, chat.playConfigRevision,
    chat.tavernHelperLifecycleRevision, chat.preparedWorldBook?.ts])
}
