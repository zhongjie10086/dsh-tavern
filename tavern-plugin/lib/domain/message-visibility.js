// Visibility only affects model context. In particular a manually hidden
// assistant still owns its swipe, display state and settled MVU variables.
export function isMessageHidden(row) {
  return row?.tavernHidden === true || row?.is_hidden === true || row?.hidden === true
}

// A newly imported hidden floor has an intact native source, but no
// pre-existing task frames or summaries on the target Session.
export function importHiddenVisibility() {
  return { tavernHidden: true, tavernVisibility: { before: 0, invalid: [] } }
}

const selectable = row => row && ['assistant', 'user'].includes(row.role) &&
  !row.stub && !row.placeholder && !row.regenerationDiscarded && row.hidden !== true && row.is_hidden !== true

function assertPlay(chat, args, opening = false) {
  if (!chat || !['story', 'script'].includes(chat.mode || 'story')) throw Error('请先打开本局对话')
  if (!chat.id || chat.sessionId !== args.sessionId || (!opening && chat.id !== args.chatId)) {
    throw Error('本局已变化，请重新打开楼层上下文')
  }
}

function page(chat, args) {
  const { before } = args
  assertPlay(chat, args, before === undefined && args.chatId === undefined)
  const rows = [], messages = chat.messages || []
  const result = { rows, chatId: chat.id, revision: chat._storageRevision, next: null }
  const end = before ?? messages.length
  if (!Number.isSafeInteger(end) || end < 0 || end > messages.length) throw Error('楼层已变化，请重新打开')
  for (let index = end - 1; index >= 0; index--) {
    const row = messages[index]
    if (!selectable(row)) continue
    if (rows.length === 30) {
      result.next = index + 1
      break
    }
    rows.push({ index, role: row.role, hidden: isMessageHidden(row),
      preview: String(row.displayText || row.text || row.sourceText || '').slice(0, 160) })
  }
  return result
}

function assertTarget(chat, args) {
  assertPlay(chat, args)
  const row = chat.messages?.[args.index]
  if (!Number.isSafeInteger(args.revision) || args.revision !== chat._storageRevision ||
      !Number.isSafeInteger(args.index) || !selectable(row) || row.role !== args.role || typeof args.hidden !== 'boolean') {
    throw Error('楼层已变化，请刷新后重新选择')
  }
  if (args.before !== undefined && (!Number.isSafeInteger(args.before) || args.before <= args.index || args.before > chat.messages.length)) throw Error('楼层已变化，请刷新后重新选择')
  if (args.hidden && row.mvu?.pending) throw Error('此楼层仍在等待变量结算，请先完成结算')
  if (chat.nativeHistoryEdit || chat.pendingRegeneration || chat.regenInProgress || chat.pendingStoryAlignment ||
      ['pending', 'running'].includes(chat.settleStatus) || chat.contextCompaction?.operation?.status === 'running' ||
      Object.values(chat.timeline?.operations || {}).some(op => op.status === 'running')) {
    throw Error('请等待当前生成、结算或历史操作完成')
  }
  return row
}

function resetDerivedContext(chat) {
  chat.tavernHelperLifecycleRevision = (Number(chat.tavernHelperLifecycleRevision) || 0) + 1
  chat.preparedWorldBook = null
  chat.preparedWorldBookContext = ''
  chat.candidates = null
  chat.candidateAgent = null
  // A continuable background Agent has already read the previous history.
  // Leave its journal and all story checkpoints intact, start a fresh worker.
  for (const participant of Object.values(chat.timeline?.participants || {})) {
    Object.assign(participant, { sessionId: '', status: 'needs-session', boundary: null, syncedRevision: null, rewindTo: null })
    delete participant.forkFrom
  }
}

// The story checkpoint predates a later manual hide or undo. Carry only the
// preference, never newer body content or variables. Stop at the first
// different floor, even if a later row happens to repeat identical prose.
function sameFloor(a, b) {
  if (!a || !b || a.role !== b.role || a.turn !== b.turn || a.greeting !== b.greeting ||
      (a.sourceText ?? a.text) !== (b.sourceText ?? b.text) || (a.swipeId || 0) !== (b.swipeId || 0)) return false
  let identified = false
  for (const key of ['messageUid', 'tavernHistoryKey', 'tavernNativeMessageId', 'id', 'openingId', 'ts']) {
    if (a[key] == null || b[key] == null) continue
    if (a[key] !== b[key]) return false
    identified = true
  }
  if (a.importSource || b.importSource) return !!a.importSource && !!b.importSource &&
    a.importSource.operationId === b.importSource.operationId && a.importSource.line === b.importSource.line
  return identified
}

export function inheritMessageVisibility(chat, current) {
  if (!current?.length || (!current.some(row => row?.tavernVisibility) && !chat.messages?.some(row => row?.tavernVisibility))) return
  let changed = false
  for (const [index, row] of (chat.messages || []).entries()) {
    const source = current[index]
    if (!sameFloor(source, row)) break
    if (!row.tavernVisibility && !source.tavernVisibility) continue
    if (source.tavernVisibility) {
      row.tavernVisibility = { ...source.tavernVisibility, invalid: [...source.tavernVisibility.invalid] }
      row.tavernHidden = source.tavernHidden === true
    } else {
      delete row.tavernVisibility
      delete row.tavernHidden
    }
    changed = true
  }
  if (changed) resetDerivedContext(chat)
}

export function createMessageVisibility({ foreground, update, busy, exclusive, prepare, restoreLegacy, ready }) {
  async function list(args) {
    return page(await foreground(args.sessionId), args)
  }
  async function setHidden(args) {
    const chat = await foreground(args.sessionId)
    const row = assertTarget(chat, args)
    if (await busy(chat)) throw Error('请等待当前生成、结算或后台任务完成')
    if (isMessageHidden(row) === args.hidden) return page(chat, args)
    if (ready) await ready(chat.sessionId)
    // Existing Helper hides physically rewrote the Session. Only that legacy
    // case requires its original protocol to re-insert the missing native row.
    if (!args.hidden && row.tavernHidden && !row.tavernVisibility) {
      return page(await restoreLegacy(chat, args.index, draft => {
        // History resolves the session again and owns the display-only revision exception.
        assertPlay(draft, args)
        resetDerivedContext(draft)
      }), args)
    }
    return exclusive(chat.id, async () => {
      const saved = await update(chat.id, async current => {
        const target = assertTarget(current, args)
        if (await busy(current)) throw Error('请等待当前生成、结算或后台任务完成')
        const visibility = prepare(current, args.index)
        if (args.hidden) target.tavernHidden = true
        else delete target.tavernHidden
        if (args.hidden || visibility.invalid.length) target.tavernVisibility = visibility
        else delete target.tavernVisibility
        resetDerivedContext(current)
        return current
      }, { source: args.hidden ? 'foreground.message-hide' : 'foreground.message-unhide' })
      return page(saved, args)
    })
  }
  return { list, setHidden }
}
