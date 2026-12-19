import { isDeepStrictEqual } from 'node:util'
import { pathToFileURL } from 'node:url'
import { KNOWN_SESSION_EVENT_TYPES } from '@deepseek-ai/dsh-session'
import { defaultHostRequire } from './host-runtime-require.js'
import { relocateNativeReferences, upgradeTavernV3 } from './native-session-upgrade.js'
import { replayNativeSession } from './native-session-replay.js'

// Use the installed migration edge, including its child catalog and inserted
// turn closers. The package decoder gives this attempt a private payload.
function migrateLegacyRecords(payload, format) {
  const records = payload.sessions
  const upgraded = Object.create(null)
  for (const record of records) {
    if (record.header.version !== 3) continue
    const children = records
      .filter(child => child.header.origin === 'subagent' && child.header.parentSession === record.header.id)
      .map(format.historicalChildCatalogSource)
    const { seqMap, ...next } = upgradeTavernV3({ ...record, seqMap: record.events.map(event => event.seq) }, format, children)
    upgraded[record.header.id] = { seqMap, eventCount: next.events.length }
    Object.assign(record, next)
  }
  if (Object.keys(upgraded).length) {
    for (const chat of [payload.chat, ...Object.values(payload.revisions)]) relocateNativeReferences(chat, upgraded)
  }
}

export function createGamePackageNative({ sessions, sessionData, persistence, agents, cwd, workspaces }) {
  async function capture(id) {
    const session = sessions.get(id) || agents.get(id)?.session
    if (session) {
      await sessions.flush(session)
      return { header: structuredClone(session.header), inheritedEventCount: session.inheritedEventCount, events: structuredClone(session.snapshotEvents()) }
    }
    let handle
    try {
      handle = await persistence.open(id, 'read')
      const record = await handle.read()
      return { header: structuredClone(handle.header), inheritedEventCount: handle.inheritedEventCount, events: structuredClone(record.events) }
    } catch (error) {
      if (error.name === 'SessionPersistenceNotFoundError') return null
      throw error
    } finally { await handle?.close() }
  }

  function target(record, mapping) {
    const header = { ...record.header, id: mapping[record.header.id], cwd: cwd(), agentPreset: record.header.agentPreset || 'tavern' }
    if (header.parentSession) {
      if (Object.hasOwn(mapping, header.parentSession)) header.parentSession = mapping[header.parentSession]
      else delete header.parentSession
    }
    // Never rewrite a fork's inherited evidence. Only native references in
    // this generation follow the package's independently allocated IDs.
    const events = record.events.map(event => {
      if (event.seq < record.inheritedEventCount) return event
      const data = event.data
      if (event.type === 'subagent/catalog' && Object.hasOwn(mapping, data.childId)) {
        return { ...event, data: { ...data, childId: mapping[data.childId] } }
      }
      if (event.type === 'session-log-deepseek/delivery-accepted' && data.sessionFormatVersion === 4 && data.sessionId === record.header.id) {
        return { ...event, data: { ...data, sessionId: header.id } }
      }
      return event
    })
    return { header, events, inheritedEventCount: record.inheritedEventCount }
  }

  async function validate(payload, mapping) {
    const require = await defaultHostRequire(persistence)
    const format = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-session-format-v3-to-v4')).href)
    for (const record of payload.sessions) {
      // The logical header omits depth for a root. The physical codec writes 0.
      record.header = { delegationDepth: 0, ...record.header }
      if (!record.header.isSeeded && record.inheritedEventCount === undefined) record.inheritedEventCount = 0
    }
    migrateLegacyRecords(payload, format)
    for (const record of payload.sessions) {
      format.restoreReleasedV4Artifact(record, KNOWN_SESSION_EVENT_TYPES)
      const next = target(record, mapping)
      format.restoreReleasedV4Artifact(next, KNOWN_SESSION_EVENT_TYPES)
      replayNativeSession({ ...next, eventState: 'detached' }, sessionData, sessions.messageProjections)
    }
  }

  function sameHistory(actual, record) {
    if (!actual || !isDeepStrictEqual(actual.events.slice(0, record.events.length), record.events)) return false
    const tail = actual.events.slice(record.events.length)
    return tail.length === 0 || tail.length === 1 && tail[0].seq === record.events.length &&
      tail[0].type === 'session/end-seed' && isDeepStrictEqual(tail[0].data, {})
  }

  async function restore(source, mapping) {
    const record = target(source, mapping)
    const { header, events, inheritedEventCount } = record
    const existing = await capture(header.id)
    if (existing && (!isDeepStrictEqual(existing.header, header) || existing.inheritedEventCount !== inheritedEventCount)) {
      throw Error('整局导入的原生会话身份或分支已变化，不能重复写入')
    }
    if (sameHistory(existing, record)) return
    if (existing && !isDeepStrictEqual(existing.events, events.slice(0, existing.events.length))) throw Error('整局导入的原生历史已被修改，不能重复写入')
    const handle = existing ? await persistence.open(header.id, 'write') : await persistence.create(header, { inheritedEventCount })
    try {
      const offset = existing?.events.length || 0
      if (existing && !isDeepStrictEqual((await handle.read()).events, existing.events)) throw Error('整局导入的原生历史在写入前已变化')
      await handle.append(events.slice(offset))
      await handle.flush()
      if (!isDeepStrictEqual((await handle.read()).events, events)) throw Error('整局原生历史回读不一致')
    } finally { await handle.close() }
    if (!sameHistory(await capture(header.id), record)) throw Error('整局原生历史未持久化')
  }

  async function attach(id) {
    const registry = typeof workspaces === 'function' ? workspaces() : workspaces
    if (!registry) throw Error('宿主工作区服务尚未就绪')
    const workspace = await registry.create(cwd(), '酒馆')
    await workspace.attachSession(id)
  }
  return { capture, restore, validate, attach }
}
