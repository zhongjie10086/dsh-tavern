import { normalizeBackgroundModel } from './background-model-selection.js'

/** Select on this Session without updating the host-wide default model. */
export function selectSessionModel(agent, selection, controller) {
  if (typeof agent?.model?.select === 'function') return agent.model.select(selection)
  if (typeof controller?.agents?.selectForNextRequest === 'function') {
    return controller.agents.selectForNextRequest(agent, selection)
  }
  throw new Error('DSH 不支持独立会话模型选择')
}

export function foregroundModelRevision(settings) {
  const revision = settings?.foregroundModelRevision
  return Number.isSafeInteger(revision) && revision > 0 ? revision : 0
}

export function createSettingsOperationQueue() {
  let tail = Promise.resolve()
  return { run(operation) { const result = tail.then(operation); tail = result.then(() => {}, () => {}); return result } }
}

/** Read native intent without resuming an Agent or changing its selection. */
export async function readForegroundModelSelection({ sessionId, session, persistence, sessions, projections, fallback = () => null }) {
  let handle
  try {
    if (!session && sessionId && persistence) {
      handle = await persistence.open(sessionId, 'read')
      const snapshot = await handle.read(0)
      session = sessions.prepare(sessionId, { seed: snapshot.events, meta: structuredClone(handle.header), eventState: snapshot.eventState })
    }
    if (session) {
      const state = projections.stateOf(session, 'modelSelection')
      return normalizeBackgroundModel(state?.pending) || normalizeBackgroundModel(session.requestHeader?.()?.config) || normalizeBackgroundModel(state?.lastUsed) || normalizeBackgroundModel(fallback())
    }
    return normalizeBackgroundModel(fallback())
  } catch (error) {
    if (error.name === 'SessionPersistenceNotFoundError') return normalizeBackgroundModel(fallback())
    throw error
  } finally { await handle?.close() }
}

/** Install global story choices before the host captures its assembly model. */
export function createForegroundModelSelection({ chats, settings, resolve, select, flush, hasRecordedSelection = () => true, serialize = (_agent, operation) => operation(), report = () => {} }) {
  const ownSelections = new WeakSet(), pending = new Map(), failures = new Map(), latestSelections = new Map()
  const staged = new WeakMap(), startedRevision = new WeakMap()
  function selectOwned(agent, model) {
    ownSelections.add(agent.session)
    try { select(agent, model) } finally { ownSelections.delete(agent.session) }
  }
  const playable = chat => chat && ['story','script'].includes(chat.mode || 'story')

  function observe(session, event) {
    if (event?.type === 'turn/start') startedRevision.set(session, foregroundModelRevision(settings()))
    if (event?.type === 'turn/end') {
      const next = staged.get(session)
      if (next) {
        // Session observers cannot append recursively. This microtask runs before
        // the native driver resumes its awaited turn and admits any queued turn.
        queueMicrotask(() => {
          if (staged.get(session) !== next) return
          staged.delete(session)
          if (next.revision !== foregroundModelRevision(settings()) || !next.model) return
          try { selectOwned(next.agent, next.model) }
          catch (error) { report({sessionId:session.id,stage:'切换后续正文模型',error}) }
        })
      }
    }
    if (event?.type !== 'model/selection' || ownSelections.has(session)) return
    staged.delete(session)
    // Capture immediately: a later global edit cannot relabel an earlier pick.
    const revision = foregroundModelRevision(settings())
    const selected = normalizeBackgroundModel(event.data)
    if (!selected) return
    const id = session.id
    const record = { revision, selected }
    latestSelections.set(id, record)
    const operation = (pending.get(id) || Promise.resolve()).then(async () => {
      const chat = await chats.forSession(id)
      if (!playable(chat)) { if (latestSelections.get(id) === record) latestSelections.delete(id); return }
      await chats.update(chat.id, current => {
        if (!playable(current) || current.sessionId !== id) return current
        return { ...current, foregroundModelRevision: revision }
      })
    })
    const tail = operation.then(() => failures.delete(id), error => {
      failures.set(id, error)
      report({ sessionId: id, stage: '记录本局正文模型', error })
    })
    pending.set(id, tail)
    void tail.then(() => { if (pending.get(id) === tail) pending.delete(id) })
  }

  async function settleLocalSelection(id) {
    let tail
    while ((tail = pending.get(id))) {
      await tail
      if (pending.get(id) === tail) break
    }
    if (failures.has(id)) throw new Error('本局正文模型选择未保存，请重新选择后重试', { cause: failures.get(id) })
  }

  async function effectiveSelection(chat, readNative) {
    const id = chat.sessionId
    await settleLocalSelection(id)
    const current = await chats.forSession(id) || chat
    await settleLocalSelection(id)
    const config = settings(), revision = foregroundModelRevision(config)
    const local = latestSelections.get(id)
    const currentRevision = local?.revision ?? current.foregroundModelRevision
    // Following the story model must not require starting or selecting a body task.
    if (playable(current) && revision && currentRevision !== revision) {
      const global = normalizeBackgroundModel(config?.defaultForegroundModel)
      if (global) return global
    }
    return normalizeBackgroundModel(await readNative()) || (local?.revision === revision ? local.selected : null)
  }

  async function synchronize(agent, {prepare = false, captured} = {}) {
    if (!prepare && (agent?.phase?.kind !== 'running' || agent.phase.step !== 0)) return
    if (!foregroundModelRevision(settings())) return
    return serialize(agent, async () => {
      const session = agent.session, id = session.id
      await settleLocalSelection(id)
      const chat = await chats.forSession(id)
      // Capture after taking the host queue, so an earlier queued local pick or
      // settings save cannot be overwritten by a stale pre-queue revision.
      const config = settings(), revision = foregroundModelRevision(config)
      if (!playable(chat) || !revision) return
      if (chat.foregroundModelRevision === revision && (!config.defaultForegroundModel || hasRecordedSelection(session))) return
      if (!prepare && startedRevision.has(session) && startedRevision.get(session) !== revision) return
      const model = normalizeBackgroundModel(config?.defaultForegroundModel)
      const resolved = model && normalizeBackgroundModel(await resolve(model))
      if (model && !resolved) throw new Error('正文模型配置无效')
      if (prepare && agent.phase.kind === 'running') {
        staged.set(session, {agent, revision, model:resolved})
        return
      }
      if (resolved) {
        selectOwned(agent, resolved)
        // Do not mark the game current before the native selection is durable.
        await flush(session)
        // A newly associated/imported chat can miss agent creation. Never send
        // its text on a stale route already captured by this host step.
        if (captured && ['provider','model','reasoningEffort'].some(key => captured[key] !== resolved[key])) {
          throw new Error('正文模型已切换，本轮在模型请求前停止。请使用对话中的重试操作')
        }
      }
      await chats.update(chat.id, current => {
        if (!playable(current) || current.sessionId !== id) return current
        return { ...current, foregroundModelRevision: revision }
      })
    })
  }
  return { observe, synchronize, effectiveSelection, forget: id => latestSelections.delete(id) }
}
