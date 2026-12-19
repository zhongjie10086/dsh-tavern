import { isMessageHidden } from './message-visibility.js'
import { decisionRows, unavailableReason } from './worldbook-decisions.js'
import { orderAdmittedEntries, preparedOrderParts } from './worldbook-order.js'
import { bm25Scores, buildBm25Index, tokenizeBigram } from './worldbook-bm25.js'
import {BoundedRegExp} from './bounded-regex.js'
import { projectAgentContent } from './runtime-content-projection.js'
import { lastTavernHelperVariables } from './tavern-helper-context.js'

const DYNAMIC_ENTRY_LIMIT = 3
const READ_COOLDOWN_TURNS = 10

// Play mode only: a global setting of 1-10 entries per turn (default 3). Compatibility
// mode keeps SillyTavern's own world-info budget.
export function worldBookRecallLimit(value) {
  const limit = Number(value)
  return Number.isInteger(limit) && limit >= 1 && limit <= 10 ? limit : DYNAMIC_ENTRY_LIMIT
}

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

function charCount(value) {
  return Array.from(str(value).trim()).length
}

function fingerprint(value) {
  const text = str(value)
  let hash = 2166136261
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return text.length.toString(36) + ':' + (hash >>> 0).toString(36)
}

function enabledEntries(worldBook) {
  const view = worldBook && worldBook.view
  if (view === null || typeof view !== 'object') return []
  return (Array.isArray(view.entries) ? view.entries : []).filter(function (entry) {
    return entry && entry.enabled !== false && str(entry.content).trim() !== ''
  })
}

function allEntries(worldBook) {
  const view = worldBook && worldBook.view
  return view !== null && typeof view === 'object' && Array.isArray(view.entries) ? view.entries.filter(Boolean) : []
}

export function isWorldBookTemplateEntry(entry) {
  return /<%[=_-]?[\s\S]*?%>/i.test(str(entry && entry.content))
}

function templateBody(value) {
  const lines = str(value).replaceAll('\r\n', '\n').split('\n')
  let index = 0
  while (index < lines.length && /^@@\S*/.test(lines[index].trim())) index += 1
  return lines.slice(index).join('\n')
}

function templateResource(entry, book) {
  return {
    id: str(entry.sourceUid ?? entry.ref),
    name: str(entry.title || entry.comment),
    comment: str(entry.comment || entry.title),
    book: str(book),
    content: str(entry.content)
  }
}

function transcriptOf(chat) {
  return (Array.isArray(chat && chat.messages) ? chat.messages : []).filter(message => message && !isMessageHidden(message)).map(function (message) {
    return {
      role: message.role === 'user' ? 'user' : 'assistant',
      content: str(message.sourceText || message.text)
    }
  })
}

export function isMvuUpdateEntry(entry) {
  return /^\s*\[mvu_update\]/i.test(str(entry && (entry.comment || entry.title || entry.name)))
}

export function mvuUpdateRulesFromWorldBook(worldBook) {
  return enabledEntries(worldBook).filter(isMvuUpdateEntry).map(function (entry) {
    return str(entry.content).trim()
  })
}

function tavernOrder(entries) {
  return entries.map(function (entry, index) { return { entry, index } }).sort(function (left, right) {
    const order = (Number(right.entry.order) || 0) - (Number(left.entry.order) || 0)
    if (order !== 0) return order
    const display = (Number(left.entry.displayIndex) || 0) - (Number(right.entry.displayIndex) || 0)
    return display !== 0 ? display : left.index - right.index
  }).map(function (item) { return item.entry })
}

// Rescore only the author-priority group competing for the final slots.
function selectKeywordEntries(ordered, limit, body) {
  if (ordered.length <= limit) return ordered
  const priority = entry => Number(entry.order) || 0
  const cutoff = priority(ordered[limit - 1])
  if (priority(ordered[limit]) !== cutoff) return ordered.slice(0, limit)
  const first = ordered.findIndex(entry => priority(entry) === cutoff)
  let end = limit + 1
  while (end < ordered.length && priority(ordered[end]) === cutoff) end++
  const tied = ordered.slice(first, end)
  const documents = tied.map(entry => [
    entry.title || entry.comment, ...(entry.primaryKeys || []), ...(entry.secondaryKeys || []),
    isWorldBookTemplateEntry(entry) ? '' : entry.content
  ].join('\n'))
  const scores = bm25Scores(new Set(tokenizeBigram(body)), buildBm25Index(documents))
  const highest = tied.map((entry, index) => ({ entry, score: scores[index] }))
    .sort((a, b) => b.score - a.score).slice(0, limit - first)
  const chosen = new Set(highest.map(row => row.entry))
  // Ranking decides admission. Deliver admitted entries in their existing Tavern order.
  return [...ordered.slice(0, first), ...tied.filter(entry => chosen.has(entry))]
}

// A lone Chinese bigram commonly matches pronouns such as “他们” in an
// unrelated scene. The automatic fallback needs a longer current-text anchor.
function recallAnchors(text) {
  const terms = new Set()
  for (const [segment] of text.toLocaleLowerCase().matchAll(/[\p{Script=Han}]{3,}|[a-z0-9_]{3,}/gu)) {
    if (/^[a-z0-9_]/.test(segment)) terms.add(segment)
    else {
      const chars = Array.from(segment)
      for (let i = 2; i < chars.length; i++) terms.add(chars[i - 2] + chars[i - 1] + chars[i])
    }
  }
  return terms
}

function recentBodies(chat, limit) {
  const bodies = []
  const messages = Array.isArray(chat && chat.messages) ? chat.messages : []
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (!message || message.role !== 'assistant' || isMessageHidden(message)) continue
    const text = (str(message.sourceText) || str(message.text)).trim()
    if (text) bodies.push(text)
    if (bodies.length >= limit) break
  }
  return bodies
}

function regexKey(value) {
  const match = /^\/(.*)\/([dgimsuvy]*)$/.exec(str(value))
  if (!match) return null
  try {
    return new BoundedRegExp(match[1], match[2].replaceAll('g', '').replaceAll('y', ''))
  } catch (_error) {
    return null
  }
}

function literalMatch(text, key, entry) {
  const sensitive = entry.caseSensitive === true
  const source = sensitive ? text : text.toLocaleLowerCase()
  const needle = sensitive ? key : key.toLocaleLowerCase()
  if (needle === '') return false
  if (entry.matchWholeWords !== true) return source.includes(needle)
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  try {
    return new RegExp('(^|[^\\p{L}\\p{N}_])' + escaped + '(?=$|[^\\p{L}\\p{N}_])', 'u').test(source)
  } catch (_error) {
    return source.includes(needle)
  }
}

function keyMatch(text, value, entry) {
  const key = str(value).trim()
  if (key === '') return false
  const regex = regexKey(key)
  if (regex !== null) {try{return regex.test(text)}catch{return false}}
  return literalMatch(text, key, entry)
}

function keywordMatch(entry, body) {
  const primary = (Array.isArray(entry.primaryKeys) ? entry.primaryKeys : []).filter(function (key) { return str(key).trim() !== '' })
  if (primary.length === 0 || !primary.some(function (key) { return keyMatch(body, key, entry) })) return false
  const secondary = (Array.isArray(entry.secondaryKeys) ? entry.secondaryKeys : []).filter(function (key) { return str(key).trim() !== '' })
  if (entry.selective !== true || secondary.length === 0) return true
  const matches = secondary.map(function (key) { return keyMatch(body, key, entry) })
  switch (Number(entry.selectiveLogic) || 0) {
    case 1: return !matches.every(Boolean)
    case 2: return !matches.some(Boolean)
    case 3: return matches.every(Boolean)
    default: return matches.some(Boolean)
  }
}

function readRecord(chat, entry) {
  const reads = chat && chat.worldBookReads
  if (reads === null || typeof reads !== 'object' || Array.isArray(reads)) return null
  const record = reads[str(entry && entry.ref)]
  return record !== null && typeof record === 'object' && !Array.isArray(record) ? record : null
}

function isCoolingDown(chat, entry, turn) {
  const record = readRecord(chat, entry)
  if (record === null || str(record.fingerprint) !== fingerprint(entry && entry.content)) return false
  const readTurn = Number(record.turn)
  const currentTurn = Number(turn)
  if (!Number.isSafeInteger(readTurn) || !Number.isSafeInteger(currentTurn)) return false
  const elapsed = currentTurn - readTurn
  return elapsed > 0 && elapsed <= READ_COOLDOWN_TURNS
}

function readRecorder(entries, turn) {
  return function recordReads(existing) {
    const next = clone(existing !== null && typeof existing === 'object' && !Array.isArray(existing) ? existing : {})
    for (const entry of entries) {
      next[str(entry.ref)] = { turn: Number(turn) || 0, fingerprint: fingerprint(entry.content) }
    }
    return next
  }
}

/** Constant Tavern entries are part of the stable play prefix and never enter cooldown. */
export function constantWorldBookContext(input = {}) {
  const entries = orderAdmittedEntries(tavernOrder(enabledEntries(input.worldBook).filter(function (entry) {
    return entry.constant === true && !isMvuUpdateEntry(entry) && (input.includeTemplates===true || !isWorldBookTemplateEntry(entry))
  })), input.worldBook, input.chat?.worldBookResidentOrder)
  return {
    context: entries.map(function (entry) { return str(entry.content).trim() }).filter(Boolean).join('\n\n'),
    refs: entries.map(function (entry) { return str(entry.ref) }),
    count: entries.length,
    totalChars: entries.reduce(function (total, entry) { return total + charCount(entry.content) }, 0)
  }
}

/** Resolve enabled constant EJS controllers for one request.
 * includeConstants also projects plain entries and shares their macro state with
 * the caller, so constant setters can feed subsequently recalled entries.
 * Disabled entries remain addressable by getwi(), but never activate themselves.
 * Scope mutations stay inside this read-only projection and cannot change Chat state.
 */
export function projectWorldBookTemplates(input = {}) {
  const runtime = input.runtime
  if (!runtime || typeof runtime.render !== 'function') throw new Error('缺少世界书模板运行时')
  const resources = allEntries(input.worldBook)
  const controllers = orderAdmittedEntries(tavernOrder(resources.filter(function (entry) {
    return entry.enabled !== false && entry.constant === true && !isMvuUpdateEntry(entry) && (input.includeConstants === true || isWorldBookTemplateEntry(entry))
  })), input.worldBook, input.chat?.worldBookResidentOrder)
  let scopes = {
    global: clone(input.globalVariables || {}),
    initial: clone(input.chat && input.chat.promptTemplateInitialVariables || {}),
    local: clone(input.chat && input.chat.variables || {}),
    message: lastTavernHelperVariables(input.chat?.messages, input.chat?.variables) || {}
  }
  let macroState = clone(input.chat?.macroState || {})
  const context = []
  const refs = []
  const diagnostics = []
  const outcomes = new Map()
  const templateContext = {
    charName: str(input.card && input.card.name),
    userName: str(input.chat && input.chat.macroState && input.chat.macroState.userName) || '你',
    runType: 'generate',
    generateType: str(input.generateType),
    transcript: transcriptOf(input.chat),
    worldBookEntries: resources.map(function (entry) {
      return templateResource(entry, input.worldBook && input.worldBook.view && input.worldBook.view.displayName)
    })
  }
  for (const entry of controllers) {
    const result = isWorldBookTemplateEntry(entry)
      ? runtime.render(templateBody(entry.content), Object.assign({}, templateContext, { scopes, captureDecisions: input.captureDecisions }))
      : { ok: true, text: entry.content, scopes }
    if (!result.ok) {
      outcomes.set(entry, 'template-error')
      diagnostics.push({ kind: 'worldbook-template', code: result.kind, ref: str(entry.ref) })
      continue
    }
    scopes = clone(result.scopes)
    const projected = input.includeConstants === true
      ? projectAgentContent(result.text, { charName: str(input.card?.name), macroState }) : null
    if (projected) macroState = projected.macroState
    const text = str(projected ? projected.agentText : result.text).trim()
    const template = isWorldBookTemplateEntry(entry)
    outcomes.set(entry, text ? (result.readVariable ? 'variable-hit' : template ? 'template-hit' : 'resident')
      : result.readVariable ? 'variable-empty' : template ? 'template-empty' : 'empty')
    if (text === '') continue
    context.push(text)
    refs.push(str(entry.ref))
  }
  return {
    context: context.join('\n\n'),
    refs,
    diagnostics,
    evaluated: controllers.length,
    ...(input.captureDecisions ? {decisions: decisionRows(resources, entry => entry.constant &&
      (outcomes.get(entry) || unavailableReason(entry) || (isMvuUpdateEntry(entry) ? 'background' : 'excluded')), input.worldBook)} : {}),
    ...(input.includeConstants === true ? { dynamicConstants: true, macroState } : {})
  }
}

/** Deterministically activate at most three non-constant entries for the next foreground turn. */
export function prepareWorldBookRecall(input = {}) {
  const all = enabledEntries(input.worldBook).filter(function (entry) { return !isMvuUpdateEntry(entry) })
  const emptyRecorder = readRecorder([], input.turn)
  const decisions = (eligible = [], matched = [], selected = []) => {
    if (!input.captureDecisions) return {}
    const scanned = new Set(eligible), hits = new Set(matched), included = new Set(selected)
    return {decisions: decisionRows(allEntries(input.worldBook), entry => !entry.constant &&
      (unavailableReason(entry) || (isMvuUpdateEntry(entry) ? 'background' : !scanned.has(entry) ? 'cooldown'
        : included.has(entry) ? 'keyword-hit' : hits.has(entry) ? 'limit' : 'miss')), input.worldBook)}
  }
  if (!input.worldBook || !input.worldBook.view) {
    return { kind: 'skip', context: '', refs: [], totalChars: 0, reason: 'unbound', recordReads: emptyRecorder, ...decisions() }
  }
  if (all.length === 0) {
    return { kind: 'skip', context: '', refs: [], totalChars: 0, reason: 'empty', recordReads: emptyRecorder, ...decisions() }
  }
  const totalChars = all.reduce(function (total, entry) { return total + charCount(entry.content) }, 0)
  // Standalone script scans already carry their own input and history contract.
  const bodies = input.latestBody ? [str(input.latestBody)] : recentBodies(input.chat, 10)
  const body = bodies[0] || ''
  const eligible = all.filter(entry => !entry.constant && !isCoolingDown(input.chat, entry, input.turn))
  const windows = new Map([[1, body]])
  let activated = eligible.filter(entry => {
    const depth = Math.min(10, Math.max(1, Math.floor(Number(entry.scanDepth)) || 1))
    if (!windows.has(depth)) windows.set(depth, bodies.slice(0, depth).join('\n'))
    return keywordMatch(entry, windows.get(depth))
  })
  if (!activated.length && bodies[1] && body.trim()) {
    // Require both the previous trigger and a current lexical anchor in this entry.
    const recent = bodies.slice(0, 2).join('\n')
    const previous = eligible.filter(entry => entry.scanDepth == null && !isWorldBookTemplateEntry(entry) && keywordMatch(entry, recent))
    if (previous.length) {
      const current = recallAnchors(body)
      activated = previous.filter(entry => {
        for (const term of recallAnchors([entry.title, entry.content].join('\n'))) if (current.has(term)) return true
        return false
      })
    }
  }
  const matched = tavernOrder(activated)
  const admitted = selectKeywordEntries(matched, worldBookRecallLimit(input.limit), body)
  const selected = orderAdmittedEntries(admitted, input.worldBook, input.chat?.worldBookDynamicOrder, 'dynamic')
  return {
    kind: 'keywords',
    context: selected.map(function (entry) { return str(entry.content).trim() }).filter(Boolean).join('\n\n'),
    refs: selected.map(function (entry) { return str(entry.ref) }),
    totalChars,
    matchedCount: selected.length,
    ...decisions(eligible, matched, selected),
    ...(input.captureOrder && selected.length > 1 ? { orderParts: preparedOrderParts(input.worldBook, selected) } : {}),
    recordReads: readRecorder(selected, input.turn)
  }
}
