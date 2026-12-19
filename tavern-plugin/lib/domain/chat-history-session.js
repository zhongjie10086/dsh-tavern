import { importHiddenVisibility } from './message-visibility.js'
import { selectImportedMvuSchemas } from './chat-import-selection.js'
import { appendTavernEvent, decodeTavernEvent } from './session-message-source.js'
import { sessionEvents } from './session-events.js'
import { createForegroundFrameBuilder } from './agent-input-frame.js'
import { createForegroundFrameSessionAdapter } from './foreground-frame-session-adapter.js'
import { foregroundFrameInputs } from './turn-orchestration.js'
import { chatImportTimestamp } from './chat-history-import.js'

const clone = value => structuredClone(value)

// Native Tavern rounds contain one input and one body. Preserve adjacent source
// paragraphs in that body, with the state at the end of the combined message.
function nativeMessages(messages) {
  const result = []
  for (const row of messages) {
    const previous = result.at(-1)
    if (previous?.role === row.role) {
      if (Boolean(previous.tavernHidden) !== Boolean(row.tavernHidden)) throw Error('连续同角色消息的隐藏状态不同，无法安全合并。请保留原文件并分开处理')
      const text = previous.text + '\n\n' + row.text
      const sourceLines = previous.sourceLines.concat(row.sourceLine)
      Object.assign(previous, row, { text, sourceLines })
    } else result.push({ ...row, sourceLines: [row.sourceLine] })
  }
  return result
}

/** Build replayable native events and compact checkpoints without running any Agent. */
export async function buildImportedConversation(chat, parsed, { operationId, fileName = '', initialVariables, schemaSelection, textOnly = false, framePlan, prepareFrame, now = Date.now() }) {
  if (!prepareFrame && !framePlan?.text?.trim()) throw new Error('导入缺少原生正文任务指令')
  const selected = textOnly ? {messages:parsed.messages,warnings:[]} : schemaSelection || selectImportedMvuSchemas(parsed.messages,initialVariables)
  const frameBuilder = createForegroundFrameBuilder()
  const events = []
  let turn = 0
  let pendingUsers = [], roundStart = 0, hiddenHistory = false, pendingHidden = false
  chat.importHistory = { version: 1, operationId, digest: parsed.digest, status: 'ready', warnings: parsed.warnings.concat(selected.warnings),
    importedAt: now, messageCount: parsed.messages.length }
  chat.title = fileName.replace(/\.jsonl$/i, '').slice(0, 160) || chat.cardName + ' · 导入对话'
  chat.nativeOpeningAppended = true
  chat.settleStatus = 'done'
  chat.timeline.participants = { background: { role: 'background', lifetime: 'chat', status: 'needs-session', sessionId: '', boundary: null } }
  const beforeParticipants = clone(chat.timeline.participants)
  for (const [index, row] of nativeMessages(selected.messages).entries()) {
    const messageId = `tavern-import:${operationId}:${row.sourceLine}`
    const variables = textOnly ? initialVariables : row.variables || initialVariables
    const message = { role: row.role, text: row.text, sourceText: row.text, projectionText: row.text,
      sessionText: row.text, displayText: row.text, displayMode: 'markdown', ts: chatImportTimestamp(row.timestamp) ?? now,
      native: true, name: row.name, swipeId: 0, swipes: [row.text],
      ...(row.tavernHidden ? importHiddenVisibility() : {}),
      ...(variables === undefined ? {} : { variables: [clone(variables)] }),
      importSource: { operationId, line: row.sourceLine, lines: row.sourceLines, swipe: row.sourceSwipe, sendDate:row.timestamp, stateSourceLine: textOnly ? null : row.stateSourceLine, stateInherited: textOnly || row.stateInherited,
        ...(!textOnly && row.stateFromTruncatedHistory ? { stateFromTruncatedHistory: true } : {}) } }
    if (row.role === 'user') {
      if (!pendingUsers.length) roundStart = chat.messages.length
      pendingUsers.push(row.text)
      pendingHidden = row.tavernHidden === true
      events.push({ type: 'user/message', data: { id: messageId, role: 'user', content: [{ type: 'text', text: row.text }],
        source: { kind: 'user' } }, intent: { surfaceOp: 'append' } })
    } else {
      turn++
      message.turn = turn
      if (index === 0) message.greeting = true
      if (pendingUsers.length) {
        // Keep original events for reversible hiding. Derived instructions,
        // keyword scans and templates must never copy a hidden input.
        const userText = pendingHidden ? '' : pendingUsers.join('\n\n')
        const visible = hiddenHistory ? {...chat,messages:chat.messages.filter(item=>!item.tavernHidden)} : chat
        const beforeWorldBookReads = clone(chat.worldBookReads)
        const plan = prepareFrame ? await prepareFrame({ chat:visible, turn, userText }) : framePlan
        if (visible !== chat && visible.worldBookReads !== chat.worldBookReads) chat.worldBookReads = visible.worldBookReads
        if (!plan?.text?.trim()) throw new Error('导入缺少原生正文任务指令')
        const frame = frameBuilder.build({ chatId: chat.id, branchId: chat.timeline.branchId,
          basedOnRevision: chat.timeline.revision, operationId: `import:${operationId}:${turn}`, turn,
          inputs: foregroundFrameInputs(plan, userText, userText, visible.runtimePresetSnapshot, visible),
          source: { importSource: message.importSource } })
        const adapted = createForegroundFrameSessionAdapter({ id: () => `tavern-import-frame:${operationId}:${turn}` })
          .append({ messages: [], frame, step: 1 })
        events.push({ type: 'turn/start', data: { turn } }, { type: 'step/start', data: { turn, step: 1 } })
        for (const context of adapted.messages) events.push({ type: 'user/message', data: context, intent: { surfaceOp: 'append' } })
        chat.timeline.checkpoints.push({ id: `import-checkpoint:${operationId}:${turn}`, turn, userText: pendingUsers.join('\n\n'),
          importMessageCount: roundStart, importBefore: { scriptState: clone(chat.scriptState), posture: '', candidates: null,
            settleStatus: 'done', settleError: null, lastSettle: null, worldBookReads: beforeWorldBookReads, preparedWorldBookContext: '', preparedWorldBook: null, participants: beforeParticipants },
          participants: beforeParticipants, committedAt: now })
        chat.timeline.checkpoints = chat.timeline.checkpoints.slice(-40)
        chat.timeline.revision++
      }
      if (!pendingUsers.length) events.push({ type: 'turn/start', data: { turn } }, { type: 'step/start', data: { turn, step: 1 } })
      events.push(
        { type: 'assistant/message', data: { stream: [], turn, step: 1, message: { id: messageId, role: 'assistant', content: [{ type: 'text', text: row.text }],
          source: { kind: 'model', provider: 'dsh-tavern', model: 'chat-import' } } }, intent: { surfaceOp: 'append' } },
        { type: 'step/end', data: { turn, step: 1 } }, { type: 'turn/end', data: { turn, reason: { kind: 'completed' } } })
      pendingUsers = []
    }
    chat.messages.push(message)
    if (message.tavernHidden) hiddenHistory = true
  }
  if (chat.mvu?.enabled) chat.mvu.openingInitialization = { version: 2, status: 'complete', completedAt: now, source: 'chat-import' }
  return { chat, events, lastTurn: turn }
}

/** Resume only our exact contiguous event prefix; never rewrite append-only history. */
export async function appendImportedEvents(session, plan, flush) {
  const events = sessionEvents(session).filter(event => event.type !== 'session/end-seed')
  let start = events.findIndex(event => event.type === 'turn/start' || event.type === 'assistant/message' ||
    (event.type === 'user/message' && event.data?.id !== 'tavern-session-prefix:' + session.id))
  if (start < 0) start = events.length
  if (events.length > start + plan.events.length) throw new Error('导入期间 Session 已有新事件，请使用新 Session')
  for (let index = 0; index < plan.events.length; index++) {
    const expected = plan.events[index], existing = events[start + index]
    if (existing) {
      if (existing.type !== expected.type || JSON.stringify(existing.data) !== JSON.stringify(decodeTavernEvent(expected).data)) throw new Error('导入事件与当前 Session 不一致，拒绝重复追加')
    } else appendTavernEvent(session, expected.type, expected.data, expected.intent)
  }
  await flush(session)
}
