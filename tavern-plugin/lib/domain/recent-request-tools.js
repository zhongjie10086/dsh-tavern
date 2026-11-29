// Keep tool names and their request coordinates independently of verbose model logs.
export function createRecentRequestTools(store) {
  const active = new Map()
  const path = id => 'tool-workbench/' + id + '/recent.json'
  const names = tools => [...new Set((tools || []).map(tool => tool?.name || tool?.function?.name).filter(name => typeof name === 'string'))]

  async function offered({ chatId, sessionId, turn, agentTurn, step, task, tools }) {
    const owner = { chatId, sessionId, turn, agentTurn, step, task, calls: new Map() }
    active.set(sessionId, owner)
    const row = { sessionId, turn, agentTurn, step, offered: names(tools), called: [] }
    await store.updateJson(path(chatId), current => {
      const latest = current || {}
      const earlier = (latest[task] || []).filter(item =>
        item.sessionId === sessionId && item.turn === turn && item.agentTurn === agentTurn && item.step < step)
      return { ...latest, [task]: [...earlier, row] }
    })
  }

  function observe(sessionId, event) {
    if (event.type !== 'tool/call') return
    const owner = active.get(sessionId), data = event.data
    if (owner && owner.agentTurn === data.turn && owner.step === data.step && data.callId) owner.calls.set(data.callId, data.name)
  }

  async function used(sessionId, callId, name) {
    const owner = active.get(sessionId)
    if (!owner?.calls.has(callId) || owner.calls.get(callId) !== name) return
    owner.calls.delete(callId)
    await store.updateJson(path(owner.chatId), latest => {
      const row = latest?.[owner.task]?.at(-1)
      if (!row || row.sessionId !== sessionId || row.agentTurn !== owner.agentTurn || row.step !== owner.step || row.called.includes(name)) return
      row.called.push(name)
      return latest
    })
  }

  return { offered, observe, used, read: async chatId => await store.readJson(path(chatId)) || {}, release: id => active.delete(id) }
}
