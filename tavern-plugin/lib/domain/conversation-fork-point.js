import { isExcludedVariableRow } from './tavern-helper-context.js'
import { checkpointCompletionRevisions } from './story-checkpoint-revisions.js'
import { isRescuedHistoryMessage } from './chat-history-rescue.js'
import { assistantResultForTurn } from './session-turn-result.js'
import { sessionEvents } from './session-events.js'
import { tavernAssistantTurn } from './session-surface-edit.js'
import { assertConversationForkable } from './conversation-fork.js'

const turnOf = message => Number(message?.turn || (message?.greeting ? 1 : 0))
const isBody = message => message?.role === 'assistant' && !isExcludedVariableRow(message)
const lastAssistant = chat => (chat.messages || []).findLast(isBody)

function sameStoryRow(old, current) {
  if (!old || !current || old.role !== current.role || turnOf(old) !== turnOf(current)) return false
  if (Number(old.swipeId || 0) !== Number(current.swipeId || 0)) return false
  if (old.messageUid && current.messageUid && old.messageUid !== current.messageUid) return false
  if (old.openingId && current.openingId && old.openingId !== current.openingId) return false
  if ((old.sourceText ?? old.text) === (current.sourceText ?? current.text)) return true
  // Card refreshes may replace just the greeting's embedded initvar metadata.
  if (!old.greeting || !current.greeting || typeof old.text !== 'string' || old.text !== current.text) return false
  if (old.messageUid && old.messageUid === current.messageUid || old.openingId && old.openingId === current.openingId) return true
  // Legacy initializations recorded only the creation instant and selected
  // swipe. Require both and verify that only embedded variable blocks differ.
  const narrative = value => value.replace(/<(initvar|json_?patch)>[\s\S]*?<\/\1>/gi, '')
  return Number.isSafeInteger(old.ts) && old.ts === current.ts && typeof old.sourceText === 'string' &&
    typeof current.sourceText === 'string' && narrative(old.sourceText) === narrative(current.sourceText)
}

export async function conversationStateAtTurn(source, requestedTurn, readRevision, { optional = false } = {}) {
  const turn = requestedTurn === undefined || requestedTurn === 0 ? turnOf(lastAssistant(source)) : Number(requestedTurn)
  const targetIndex = (source.messages || []).findLastIndex(message => isBody(message) && turnOf(message) === turn)
  if (!Number.isSafeInteger(turn) || turn < 1 || targetIndex < 0) throw new Error('找不到指定分叉回合')
  if (isRescuedHistoryMessage(source, source.messages[targetIndex])) {
    if (optional) return {}
    throw new Error('存档救援导入的历史缺少原生状态，不能从此处分叉；请在新生成的轮次分叉')
  }
  const prefix = source.messages.slice(0, targetIndex + 1)
  const visited = new Set()
  let transient, mismatch = false, probes = 0
  const matches = state => state.messages?.length >= prefix.length &&
    prefix.every((message, index) => sameStoryRow(state.messages[index], message)) &&
    state.messages.slice(prefix.length).every(message => isExcludedVariableRow(message) ||
      (message.role === 'tavern-helper' && message.tavernRole !== 'user'))
  async function read(id, revision) {
    if (!id || !Number.isSafeInteger(revision) || revision < 0) return
    const key = id + ':' + revision
    if (visited.has(key)) return
    visited.add(key)
    let result
    try { result = await readRevision(id, revision) }
    catch (error) {
      if (['DSH_TAVERN_REVISION_NOT_FOUND', 'DSH_TAVERN_REVISION_EXPIRED'].includes(error.code)) return
      throw error
    }
    if (result && (result.id !== id || result._storageRevision !== revision)) throw Error('该回合历史状态快照不可用，无法安全分叉')
    return result
  }
  function usable(state) {
    if (!state) return false
    if (!matches(state)) {
      if (state.messages?.length === prefix.length) mismatch = true
      return false
    }
    try { assertConversationForkable(state, { historical: state !== source }); return true }
    catch (error) {
      if ((!optional && state === source) || !error.forkTransient) throw error
      transient = error
      return false
    }
  }
  // The rollback baseline of the next turn may include later manual edits.
  // Prefer an explicit completed state of the selected operation.
  let state = source
  while (state) {
    if (usable(state)) return { turn, state }
    const checkpoints = state.timeline?.checkpoints || []
    const selected = checkpoints.findLast(row => Number(row.turn) === turn)
    const next = checkpoints.find(row => Number(row.turn) > turn && Number.isSafeInteger(row.beforeRevision))
    if (selected) {
      for (const revision of checkpointCompletionRevisions(state.timeline, selected)) {
        const completed = await read(state.id, revision)
        if (usable(completed)) return { turn, state: completed }
      }
    }
    const beforeNext = next && await read(state.id, next.beforeRevision)
    if (usable(beforeNext)) return { turn, state: beforeNext }
    // Older timelines name only a pre-reply or still-pending foreground state.
    // Limit probing to this operation and never accept a different story prefix.
    if (selected && !selected.settledRevision) {
      const upper = next?.beforeRevision ?? state._storageRevision
      for (let revision = (selected.afterRevision ?? selected.beforeRevision) + 1;
        Number.isSafeInteger(revision) && revision < upper && probes < 64; revision++, probes++) {
        const candidate = await read(state.id, revision)
        if (usable(candidate)) return { turn, state: candidate }
      }
    }
    // Pre-checkpoint journals can still contain the exact full state. Walk
    // only the local retained tail and never synthesize MVU from today's head.
    if (!next && !selected && !state.forkedFrom && typeof readRevision === 'function') {
      let missing = 0
      for (let revision = state._storageRevision - 1; revision > 0 && probes < 64; revision--, probes++) {
        const candidate = await read(state.id, revision)
        if (!candidate) {
          if (++missing === 2) break
          continue
        }
        missing = 0
        if (state.timeline?.branchId && candidate.timeline?.branchId && state.timeline.branchId !== candidate.timeline.branchId) continue
        if (usable(candidate)) return { turn, state:candidate }
      }
    }
    const parent = state.forkedFrom
    state = beforeNext?.messages?.length > prefix.length ? beforeNext
      : parent && await read(parent.stateChatId || parent.chatId, parent.stateRevision ?? parent.storageRevision)
  }
  if (optional) return {}
  if (transient) throw transient
  if (mismatch) throw new Error('历史快照与当前分支正文不一致，无法安全分叉')
  throw new Error('该回合历史状态快照不可用，无法安全分叉')
}

// Native edits create new execution turns while retaining the Tavern story turn.
export function conversationForkTurnsByMessageId(session, visibleTurns) {
  const events = sessionEvents(session), visible = new Set(visibleTurns)
  const nodes = session?.surface?.nodes ? new Set(session.surface.nodes) : null
  const latest = new Map()
  for (const event of events) {
    if (event.type !== 'assistant/message' || (nodes && !nodes.has(event.seq))) continue
    const message = event.data?.message, turn = tavernAssistantTurn(event, events)
    if (!visible.has(turn) || message?.source?.kind !== 'model' || message.source.model === 'synthetic-trajectory') continue
    if (message.content?.some(block => block.type === 'text' && block.text)) latest.set(turn, message.id)
  }
  return Object.fromEntries([...latest].filter(([, id]) => id).map(([turn, id]) => [id, turn]))
}

export function conversationForkBoundary(session, state, turn, source = state) {
  const events = sessionEvents(session)
  const result = assistantResultForTurn(session, turn)
  const authored = result && Number(result.event.data?.turn) !== turn ? Number(result.event.data.turn) : 0
  const nativeTurn = authored || Number(state.regeneratedDshTurns?.[turn]) || turn
  const end = events.findLast(event => event.type === 'turn/end' && Number(event.data?.turn) === nativeTurn)
  const unsafe = () => Object.assign(new Error('该回合正文曾在后续上下文中修改，无法按旧边界安全分叉'), {code:'DSH_TAVERN_FORK_BOUNDARY_UNSAFE'})
  if (!end || end.data?.reason?.kind !== 'completed') {
    throw Object.assign(new Error('该回合缺少已完成的原生上下文边界'), {code:'DSH_TAVERN_FORK_BOUNDARY_MISSING'})
  }
  if (!result) throw unsafe()
  if (authored && turnOf(lastAssistant(source)) !== turn) {
    // Old edited turns may have a dedicated native execution before the next
    // story input. Only accept that boundary if the next turn is provably later.
    const index = source.messages?.findLastIndex(message => isBody(message) && turnOf(message) === turn)
    const next = index >= 0 && source.messages.slice(index + 1).find(isBody)
    const start = next && events.find(event => event.type === 'turn/start' && Number(event.data?.turn) === turnOf(next))
    if (!start || start.seq <= end.seq) throw unsafe()
  }
  if (result.event.seq > end.seq) {
    // A legacy host could repeat the final native receipt after turn/end.
    // The copied seed stops at end, so it must already contain the same text.
    const following = events.find(event => event.type === 'turn/start' && event.seq > end.seq)
    if (following && result.event.seq >= following.seq) throw unsafe()
    const seeded = assistantResultForTurn({events:events.filter(event => event.seq <= end.seq)}, turn)
    if (!seeded || seeded.text !== result.text) throw unsafe()
  }
  return end.seq
}
