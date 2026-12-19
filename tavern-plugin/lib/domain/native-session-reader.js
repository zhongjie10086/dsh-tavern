import { replayNativeSession } from './native-session-replay.js'

const owner = backend => backend[Symbol.for('cordis.original')] || backend

function currentKey(id, observation) {
  const { header, formatStatus, location, revision } = observation || {}
  if (header?.version === 4 && header.id === id && formatStatus === 'current' &&
      location?.kind === 'jsonl' && location.path && typeof revision === 'string' && revision) {
    return JSON.stringify([header.version, id, location.path, revision])
  }
}

async function readHandle(backend, id, signal) {
  signal.throwIfAborted()
  const handle = await backend.open(id, 'read', { signal })
  try {
    signal.throwIfAborted()
    const { events, eventState } = await handle.read(0, undefined, { signal })
    return { header: handle.header, inheritedEventCount: handle.inheritedEventCount, events, eventState }
  } finally { await handle.close() }
}

// Share only the in-flight, frozen physical read. Each consumer owns a fresh
// replay and never sees another consumer's appended lifecycle marker.
export function createNativeSessionReader({ sessions, agents, getPersistence, getSessionData }) {
  const lifetime = new AbortController()
  const pending = new Map()
  const live = id => sessions.get(id) || agents.get(id)?.session

  const openReads = new Set()
  function readRecord(backend, id, signal) {
    const task = readHandle(backend, id, signal).finally(() => openReads.delete(task))
    openReads.add(task)
    return task
  }

  async function snapshot(backend, id, signal) {
    const key = currentKey(id, await backend.stat?.(id, { signal }))
    signal.throwIfAborted()
    if (live(id)) return
    if (!key) return readRecord(backend, id, signal)
    let entry = pending.get(key)
    if (!entry || entry.owner !== owner(backend)) {
      const controller = new AbortController()
      entry = { owner: owner(backend), controller, waiters: 0 }
      const shared = controller.signal
      entry.task = readRecord(backend, id, shared).finally(() => {
        if (pending.get(key) === entry) pending.delete(key)
      }).then(async record => {
        if (!entry.shared) return record
        // The public read handle has no revision. A change between the two
        // observations invalidates sharing, as does a new live writer.
        if (record.eventState !== 'shared-frozen' || live(id) ||
            currentKey(id, await backend.stat(id, { signal: shared })) !== key) return
        return record
      }).finally(() => { entry.settled = true })
      pending.set(key, entry)
    }
    entry.waiters++
    if (entry.waiters > 1) entry.shared = true
    const cancelled = Promise.withResolvers()
    const abort = () => cancelled.reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    try {
      return await Promise.race([entry.task, cancelled.promise])
    } finally {
      signal.removeEventListener('abort', abort)
      if (--entry.waiters === 0 && !entry.settled) {
        if (pending.get(key) === entry) pending.delete(key)
        entry.controller.abort()
      }
    }
  }

  async function read(id, caller) {
    const signal = caller ? AbortSignal.any([caller, lifetime.signal]) : lifetime.signal
    signal.throwIfAborted()
    const session = live(id)
    if (session) return { session, live: true }
    const backend = getPersistence()
    if (!backend) return
    const service = getSessionData?.()
    let record = await snapshot(backend, id, signal)
    if (!record && !live(id)) record = await readRecord(backend, id, signal)
    signal.throwIfAborted()
    const attached = live(id)
    if (attached) return { session: attached, live: true }
    const detached = replayNativeSession(record, service, sessions.messageProjections)
    return { session: detached, events: record.events.slice(), live: false }
  }

  async function dispose() {
    lifetime.abort()
    pending.clear()
    await Promise.allSettled(openReads)
  }

  return { read, dispose }
}
