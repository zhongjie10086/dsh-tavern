/** Apply recorded native sequence relocation to stored Chat revisions on read. */
export function applyNativeSessionUpgrade(chat, receipt) {
  if (!chat || !receipt?.id || chat.nativeSessionUpgrade === receipt.id || !receipt.sessions?.[chat.sessionId]) return chat
  relocateNativeReferences(chat, receipt.sessions, receipt.previous)
  chat.nativeSessionUpgrade = receipt.id
  return chat
}

export function relocateNativeReferences(chat, sessions, previousReceipt) {
  const remap = (value, sessionId) => {
    if (!Number.isSafeInteger(value) || value < 0) return value
    let prior = previousReceipt
    while (prior && prior.id !== chat.nativeSessionUpgrade) prior = prior.previous
    const previous = prior?.sessions?.[sessionId]
    if (previous) {
      if (value === previous.eventCount) value = previous.seqMap.length
      else { const original = previous.seqMap.indexOf(value); if (original < 0) throw new Error('无法转换上一版升级后的引用：' + sessionId + '/' + value); value = original }
    }
    const mapping = Object.hasOwn(sessions,sessionId) && sessions[sessionId]
    if (!mapping) return value
    if (value === mapping.seqMap.length) return mapping.eventCount
    if (mapping.seqMap[value] === undefined) throw new Error('旧聊天包含无法转换的 Session 引用：' + sessionId + '/' + value)
    return mapping.seqMap[value]
  }
  function walk(value, sessionId, parent = '') {
    if (!value || typeof value !== 'object') return
    const current = typeof value.sessionId === 'string' ? value.sessionId : sessionId
    for (const [key, entry] of Object.entries(value)) {
      if (['boundary','rewindTo','eventStart','eventEnd','eventSeq','eventIndex','assistantSeq','sourceEventSeq'].includes(key) || parent === 'bodyEdit' && key === 'seq') value[key] = remap(entry, current)
      else if (entry && typeof entry === 'object') walk(entry, current, key)
    }
  }
  for (const key of ['timeline','nativeCommits','contextCompaction','forkedFrom']) walk(chat[key], chat.sessionId, key)
  for (const message of chat.messages || []) walk(message.bodyEdit, chat.sessionId, 'bodyEdit')
}

// The installed V3→V4 edge may insert an interrupted turn/end before a
// restarted turn. Compose its emitted coordinates with Tavern's original
// references before publishing the receipt. Child catalog facts follow EOF.
export function upgradeTavernV3(source, format, children) {
  const migration = format.createSessionFormatV3ToV4(children)
  const header = migration.migrateHeader(source.header)
  migration.validateTargetHeader(header)
  const stage = migration.createStage({
    sourceHeader: source.header, targetHeader: header, sourceInheritedEventCount: source.inheritedEventCount
  })
  const events = [], coordinates = []
  const context = {
    emitEvent(event) { events.push(event) },
    emitRun(run) { for (const event of run.expand()) events.push(event) }
  }
  for (const event of source.events) {
    const start = events.length
    stage.transformEvent(event, context)
    if (events.length === start) throw Error('原生迁移缺少对应事件：' + event.seq)
    coordinates.push(events.at(-1).seq)
  }
  const inheritedEventCount = stage.finish(context)
  const seqMap = source.seqMap.map(seq => {
    if (coordinates[seq] === undefined) throw Error('原生迁移缺少旧事件映射：' + seq)
    return coordinates[seq]
  })
  return { header, events, inheritedEventCount, seqMap }
}
