/** Keep the declared and executable controlled-tool sets in agreement. */
export function visibleTavernTools(schemas, visible, controlled) {
  const names = new Set(visible)
  return (schemas || []).filter(schema => !controlled || !controlled.has(schema.name) || names.has(schema.name))
}

export function createTavernToolRestrictions(ctx, { resolveChat, visibleTools, controlledToolNames, toolPolicy, requestPolicy }) {
  const states = new Map()
  let stopped = false
  // The active mask hides removals as well as registrations. Any registry
  // change invalidates the inventory observed when the mask was installed.
  let generation = 0
  ctx.on('tools/change', () => { generation++ })

  function allows(state, name) {
    return (!state.controlled || state.controlled.has(name) ? state.visible.includes(name) : true) && state.policy?.(name) !== false
  }

  function maskStillApplies(agent, state, chat) {
    const mask = state.mask
    if (!mask || mask.generation !== generation || !chat?.id || chat.id !== mask.chatId) return false
    if (chat.sessionId !== mask.sessionId || chat.sessionId !== agent.session.id) return false
    // A masked inherited tool is missing from getAll. Re-evaluate those names
    // as well as the live registrations (including newly added scoped tools).
    for (const name of mask.denied) if (allows(state, name)) return false
    return ctx.tools.getAll(agent).every(({ name }) => name === 'run_code' || allows(state, name))
  }

  function projectRequest(agent, request, background = false) {
    const state = states.get(agent)
    if (!state?.visible && !background) return null
    const original = request.tools || []
    const tools = background ? original : original.filter(tool => allows(state,tool.name) && state.requestPolicy?.(tool.name) !== false)
    const history = request.toolHistory
    let reset = tools.length !== original.length
    if (history) {
      const current = new Set(tools.map(tool => tool.name))
      const historical = new Set([...(history.tools || []), ...(history.updates || []).flatMap(update => update.additions || [])].map(tool => tool.name))
      reset ||= current.size !== historical.size || [...historical].some(name => !current.has(name))
    }
    if (!reset) return null
    // The provider may reconstruct deferred schemas from previous native request
    // headers. Start a fresh projection if that would change the active names.
    const { toolHistory, ...projected } = request
    return { ...projected, tools }
  }

  function sync(agent, knownChat, boundOnly = false) {
    if (!agent?.session || stopped) return Promise.resolve()
    let state = states.get(agent)
    if (!state) { state = { tail: Promise.resolve(), mask: null }; states.set(agent, state) }
    const task = state.tail.catch(() => {}).then(async () => {
      if (stopped || states.get(agent) !== state) return
      if (boundOnly && state.visible === null && !state.mask) return
      const chat = knownChat === undefined ? await resolveChat(agent.session.id) : knownChat
      const visible = chat ? await visibleTools(agent.session.id, chat) : null
      const request = chat && requestPolicy ? requestPolicy(agent, chat) : null
      const policy = chat && toolPolicy ? await toolPolicy(agent, chat) : null
      if (stopped || states.get(agent) !== state) return
      state.visible = visible
      // Compatibility offers only its explicit web-search tool. Native play
      // still permits unrelated tools supplied by its selected preset.
      state.controlled = chat?.requestMode === 'sillytavern' && chat.mode !== 'card' ? null : controlledToolNames
      state.requestPolicy = request
      state.policy = policy
      // Only reuse an installed mask on the write path. Pre-step/execution
      // still resolve the current session binding and rebuild from scratch.
      if (maskStillApplies(agent, state, knownChat)) return
      // Kernel restrictions intersect. Lift our old mask before enumerating
      // registered tools, otherwise newly allowed names stay hidden forever.
      if (state.mask) {
        state.mask.chatId = undefined // A failed disposal must be retried, never reused.
        state.mask.dispose()
        state.mask = null
      }
      if (!chat) return
      // The kernel mask covers inherited tools. The final request projection
      // and execution guard also cover registrations owned by the agent.
      const denied = ctx.tools.getAll(agent).map(tool => tool.name).filter(name => name !== 'run_code' && !allows(state,name))
      if (denied.length) {
        const dispose = agent.ctx.tools.restrict({ deny: denied })
        state.mask = { chatId: chat.id, sessionId: chat.sessionId, denied, dispose, generation }
      }
    })
    state.tail = task
    return task
  }

  async function syncShared() {
    // ToolStep.capture runs before pre-step. Refresh all bound Agents before
    // acknowledging the setting, behind each Agent's pending Chat writes.
    const results = await Promise.allSettled([...states.keys()].map(agent => sync(agent, undefined, true)))
    const errors = results.filter(result => result.status === 'rejected').map(result => result.reason)
    if (errors.length === 1) throw errors[0]
    if (errors.length) throw new AggregateError(errors, '多个会话权限同步失败')
  }

  ctx.on('agent/created', ({ agent }) => sync(agent))
  ctx.on('agent/disposed', ({ agent }) => { const state = states.get(agent); states.delete(agent); state?.mask?.dispose() })
  ctx.on('agent/pre-step', async ({ agent }, next) => { await sync(agent); return next() }, { prepend: true })
  // Direct calls also pass this lane. The kernel resolves the definition after
  // pre-execute, so stale or newly created scopes cannot bypass the mask.
  ctx.on('tools/pre-execute', async ({ agent }, next) => { await sync(agent); return next() }, { prepend: true })
  // Presets and the Agent can own scoped tools. Enforce the same policy at
  // the final execution guard, including tools registered after the mask.
  ctx.tools.guard(({ agent, name }) => {
    if(states.get(agent)?.policy?.(name)===false)return '工具工作台已关闭：'+name
    const state = states.get(agent), visible = state?.visible
    if (state?.requestPolicy?.(name) === false) return '当前请求中没有可供此工具使用的内容：' + name
    if (visible && (!state.controlled || state.controlled.has(name)) && !visible.includes(name) && ctx.tools.get(name, agent)) return '当前会话模式不允许调用工具：' + name
  })
  ctx.effect(() => () => {
    stopped = true
    for (const state of states.values()) state.mask?.dispose()
    states.clear()
  })
  return Object.freeze({ sync, syncShared, projectRequest })
}
