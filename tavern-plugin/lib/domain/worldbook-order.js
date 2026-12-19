import { worldbookSourceKey } from './private-worldbooks.js'

export const authorOrder = (a, b) => (Number(b.order) || 0) - (Number(a.order) || 0)
  || (Number(a.displayIndex) || 0) - (Number(b.displayIndex) || 0)

function included(entry, group) {
  return entry.enabled !== false && (entry.constant === true) === (group === 'resident') && entry.content?.trim()
    && !/^\s*\[mvu_update\]/i.test(entry.comment || entry.title || '')
}

// Address the original book and UID. Merged UIDs are request-local and may change.
export function worldBookEntryOwner(book) {
  const owners = new Map()
  for (const row of book?.mergedSources || []) for (const pair of row.entries) {
    owners.set(String(pair.uid), { book: row.name, source: row.source, uid: pair.originalUid })
  }
  return entry => owners.get(String(entry.sourceUid)) || { book: book?.view?.displayName, source: book?.source, uid: entry.sourceUid }
}

function describeEntries(book, entries) {
  const ownerOf = worldBookEntryOwner(book)
  return entries.map(entry => {
    const owner = ownerOf(entry)
    return { key: JSON.stringify([worldbookSourceKey(owner.source), String(owner.uid)]), ref: entry.ref,
      title: entry.title || entry.comment || entry.ref, book: owner.book, position: entry.position, depth: entry.depth }
  })
}

export function injectionOrderRows(book, preferred = [], group = 'resident') {
  const entries = (book?.view?.entries || []).filter(entry => included(entry, group)).sort(authorOrder)
  const rank = new Map((Array.isArray(preferred) ? preferred : []).map((key, index) => [key, index]))
  return describeEntries(book, entries).sort((a, b) => (rank.get(a.key) ?? Infinity) - (rank.get(b.key) ?? Infinity))
}

// Reorder only admitted entries in this group. Other slots and the activation budget stay intact.
export function orderAdmittedEntries(entries, book, preferred, group = 'resident') {
  if (!Array.isArray(preferred) || !preferred.length) return entries
  const ranks = new Map(injectionOrderRows(book, preferred, group).map((item, index) => [item.ref, index]))
  const eligible = entry => included(entry, group) && ranks.has(entry.ref)
  const ordered = entries.filter(eligible).sort((a, b) => ranks.get(a.ref) - ranks.get(b.ref))
  let at = 0
  return entries.map(entry => eligible(entry) ? ordered[at++] : entry)
}

// Persist boundaries, not a second copy of the prepared text. A change of order
// must not re-run the trigger scan, spend a cooldown or replace a past admission.
export function preparedOrderParts(book, entries) {
  if (entries.length < 2) return []
  const keys = describeEntries(book, entries)
  const refs = new Set(entries.map(entry => entry.ref))
  const rank = new Map(book.view.entries.filter(entry => refs.has(entry.ref)).sort(authorOrder).map((entry, index) => [entry.ref, index]))
  return entries.map((entry, index) => ({ ref: entry.ref, key: keys[index].key,
    length: entry.content.trim().length, author: rank.get(entry.ref) }))
}

export function reorderPreparedWorldbook(chat, legacyBook) {
  const prepared = chat.preparedWorldBook, text = chat.preparedWorldBookContext
  if (!text || !Array.isArray(prepared?.refs) || prepared.refs.length < 2) return
  let parts = prepared.orderParts
  if (!parts && legacyBook) {
    const byRef = new Map(legacyBook.view.entries.map(entry => [entry.ref, entry]))
    const entries = prepared.refs.map(ref => byRef.get(ref))
    if (entries.some(entry => !entry) || entries.map(entry => entry.content.trim()).join('\n\n') !== text) {
      throw Error('旧存档上一轮的召回文本已与来源不同，请在下一轮结算后重排')
    }
    parts = preparedOrderParts(legacyBook, entries)
  }
  if (!Array.isArray(parts) || !parts.length) return
  if (parts.length !== prepared.refs.length || parts.some((part, index) => !part || part.ref !== prepared.refs[index] || !Number.isSafeInteger(part.length) || part.length < 0)) throw Error('世界书召回快照分段无效')
  const rank = new Map((Array.isArray(chat.worldBookDynamicOrder) ? chat.worldBookDynamicOrder : []).map((key, index) => [key, index]))
  const compare = (a, b) => (rank.get(a.key) ?? Infinity) - (rank.get(b.key) ?? Infinity) || a.author - b.author
  if (parts.every((part, index) => !index || compare(parts[index - 1], part) <= 0)) {
    if (!prepared.orderParts) chat.preparedWorldBook = { ...prepared, orderParts: parts }
    return
  }
  let start = 0
  const rows = parts.map(part => {
    const value = text.slice(start, start + part.length)
    start += part.length + 2
    return { part, value }
  })
  if (rows.map(row => row.value).join('\n\n') !== text) throw Error('世界书召回快照的文本与分段不一致')
  rows.sort((a, b) => compare(a.part,b.part))
  chat.preparedWorldBookContext = rows.map(row => row.value).join('\n\n')
  chat.preparedWorldBook = { ...prepared, refs: rows.map(row => row.part.ref), orderParts: rows.map(row => row.part) }
}
