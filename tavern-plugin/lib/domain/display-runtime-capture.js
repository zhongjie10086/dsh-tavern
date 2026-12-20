import { boundDisplayCaptures, DISPLAY_CAPTURE_LIMITS } from './display-capture-budget.js'
import { displayMessageIdentity } from './display-diagnostics.js'
import { finishJsonDraft } from './json-draft.js'

export function createDisplayRuntimeCapture({ chatForSessionReadonly, groupOfMode, str, displayDiagnostics, updateChatReceipt }) {
  function assistantMessageAtTurn(chat, requestedTurn) {
    const messages = Array.isArray(chat && chat.messages) ? chat.messages : []
    // Resolve against this write's current revision without materializing a
    // writable draft for every preceding turn. Only the selected row is edited.
    const history = finishJsonDraft(messages)
    let inferred = 1
    for (let index = 0; index < history.length; index++) {
      const message = history[index]
      if (message && message.role === 'user') inferred += 1
      if (message && message.role === 'assistant' && Math.max(1, Number(message.turn) || (message.greeting === true ? 1 : inferred)) === requestedTurn) return messages[index]
    }
    return null
  }

  function cleanRuntimeUrl(value) {
    return str(value).split(/[?#]/)[0].replace(/\/\/[^/@\s]+@/, '//').slice(0, 1000)
  }

  function sanitizeDisplayRuntime(value) {
    const input = value && typeof value === 'object' ? value : {}
    function scalar(item, limit = 4000) {
      if (item === null || item === undefined || typeof item === 'boolean' || typeof item === 'number') return item
      if (typeof item === 'string') return item.slice(0, limit)
      try { return JSON.parse(JSON.stringify(item).slice(0, limit)) } catch { return str(item).slice(0, limit) }
    }
    return {
      capturedAt: Math.max(0, Number(input.capturedAt) || Date.now()),
      mvuViewUsed: input.mvuViewUsed === true,
      panelId: str(input.panelId).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80),
      placement: input.placement === "sidebar" ? "sidebar" : "message",
      dom: str(input.dom).slice(0, 100000),
      console: (Array.isArray(input.console) ? input.console : []).slice(-100).map(function (item) {
        return { at: Math.max(0, Number(item && item.at) || 0), level: ['log', 'info', 'warn', 'error'].includes(item && item.level) ? item.level : 'log', args: scalar(item && item.args, 12000) }
      }),
      network: (Array.isArray(input.network) ? input.network : []).slice(-100).map(function (item) {
        return { at: Math.max(0, Number(item && item.at) || 0), kind: item && item.kind === 'xhr' ? 'xhr' : 'fetch', method: str(item && item.method).slice(0, 16), url: cleanRuntimeUrl(item && item.url), status: Math.max(0, Number(item && item.status) || 0), durationMs: Math.max(0, Number(item && item.durationMs) || 0), failed: item && item.failed === true, error: str(item && item.error).slice(0, 1000) }
      }),
      errors: (Array.isArray(input.errors) ? input.errors : []).slice(-100).map(function (item) {
        return { at: Math.max(0, Number(item && item.at) || 0), kind: str(item && item.kind).slice(0, 32), message: str(item && item.message).slice(0, 4000), tag: str(item && item.tag).slice(0, 32), url: cleanRuntimeUrl(item && item.url || item && item.source), line: Math.max(0, Number(item && item.line) || 0), column: Math.max(0, Number(item && item.column) || 0) }
      })
    }
  }

  function comparableDisplayRuntime(value) {
    const runtime = value && typeof value === 'object' ? value : {}
    return {
      mvuViewUsed: runtime.mvuViewUsed === true,
      panelId: str(runtime.panelId),
      placement: runtime.placement,
      console: (Array.isArray(runtime.console) ? runtime.console : []).map(function (item) {
        return { level: item && item.level, args: item && item.args }
      }),
      network: (Array.isArray(runtime.network) ? runtime.network : []).map(function (item) {
        return { kind: item && item.kind, method: item && item.method, url: item && item.url, status: item && item.status, failed: item && item.failed, error: item && item.error }
      }),
      errors: (Array.isArray(runtime.errors) ? runtime.errors : []).map(function (item) {
        return { kind: item && item.kind, message: item && item.message, tag: item && item.tag, url: item && item.url, line: item && item.line, column: item && item.column }
      })
    }
  }

  function sameDisplayRuntimeCapture(left, right) {
    return str(left.dom) === str(right.dom) && JSON.stringify(comparableDisplayRuntime(left)) === JSON.stringify(comparableDisplayRuntime(right))
  }

  function prepareFrame(chat, message, index, capture, captureKind) {
    capture.captureKind = captureKind
    const observation = displayDiagnostics.prepareCapture(chat, message, index, capture.panelId)
    const { existingFrame, matches } = observation
    if (existingFrame?.mvuViewUsed === true) capture.mvuViewUsed = true
    if (existingFrame && capture.mvuViewUsed && !capture.dom && !capture.console.length && !capture.network.length && !capture.errors.length) {
      capture = { ...existingFrame, capturedAt: capture.capturedAt, captureKind, mvuViewUsed: true }
    }
    const captured = !existingFrame || !sameDisplayRuntimeCapture(existingFrame, capture)
    const saved = message.displayRuntime?.frames
    const locator = Array.isArray(saved) && saved.find(matches)
    const durable = captured && (!locator || locator.placement !== capture.placement || locator.mvuViewUsed !== capture.mvuViewUsed ||
      ['dom', 'console', 'network', 'errors'].some(key => Object.hasOwn(locator, key)))
    return { index, capture, captured, durable, observation }
  }

  // A batch is one explicit observation of one turn. Never collect separate
  // requests here: another writer may already have acquired a queue position.
  return async function captureDisplayRuntime(sessionId, requestedTurn, partIndex, runtime, reports) {
    if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 200) throw new Error('请指定当前 Profile 的有效会话')
    const batch = reports !== undefined
    if (batch && (!Array.isArray(reports) || !reports.length || reports.length > DISPLAY_CAPTURE_LIMITS.frames ||
        runtime !== undefined || partIndex !== undefined)) throw Error('显示诊断批次无效')
    const chat = await chatForSessionReadonly(sessionId)
    if (!chat || chat.sessionId !== sessionId || groupOfMode(chat.mode) !== 'play') throw new Error('当前 Session 没有绑定游玩对话')
    const turn = Math.max(1, Number(requestedTurn) || 0)
    const message = assistantMessageAtTurn(chat, turn)
    if (message === null) throw new Error('游玩记录中不存在第 ' + turn + ' 轮回复')
    const existingRuntime = message.displayRuntime && typeof message.displayRuntime === 'object' ? message.displayRuntime : null
    const sourceActivityAt = Math.max(0, Number(existingRuntime && existingRuntime.sourceActivityAt) || Number(chat.updatedAt) || 0)
    let latestTurn = 1
    for (const item of chat.messages) {
      if (item?.role === 'assistant') latestTurn = Math.max(latestTurn, Number(item.turn) || 1)
    }
    const captureKind = turn === latestTurn && Date.now() - sourceActivityAt < 300000 ? 'live' : 'replay'
    const positions = batch && new Set()
    const items = (reports ?? [{ partIndex, runtime }]).map(report => {
      if (batch && (!report?.runtime || typeof report.runtime !== 'object' || Array.isArray(report.runtime))) throw Error('显示诊断帧无效')
      let index, capture
      try {
        index = Math.max(0, Math.min(100, Number(report.partIndex) || 0))
        capture = sanitizeDisplayRuntime(report.runtime)
      } catch (error) {
        if (!batch) throw error
        return { index, captured: false, error: error?.message || '显示诊断帧无效' }
      }
      const item = prepareFrame(chat, message, index, capture, captureKind)
      if (batch) {
        const key = index + ':' + item.capture.panelId
        if (positions.has(key)) throw Error('显示诊断批次中定位重复')
        positions.add(key)
      }
      return item
    })
    function stage(item) {
      try {
        item.publish = item.observation.stage({ partIndex: item.index, ...item.capture })
      } catch (error) {
        if (!batch) throw error
        item.error = error?.message || '显示诊断证据无效'
      }
    }
    const writes = items.filter(item => item.durable)
    // Memory-only observations must not wait behind a sibling's save and
    // subsequently overwrite a newer observation received during that save.
    for (const item of items) if (item.captured && !item.durable) {
      stage(item)
      item.publish?.()
    }
    if (writes.length) {
      try {
        const receipt = await updateChatReceipt(chat.id, current => {
          const target = assistantMessageAtTurn(current, turn)
          const identity = target && displayMessageIdentity(current, target)
          if (!target || writes.some(item => item.observation.identity !== identity)) throw Error('该轮内容已变化，请重新采集显示诊断')
          const old = target.displayRuntime || {}
          const locked = old.frames || []
          let frames = locked
          for (const item of writes) {
            const { capture, observation, index } = item
            // An earlier append may evict this position from the working list.
            if (locked.some(frame => observation.matches(frame) && frame.mvuViewUsed === true)) capture.mvuViewUsed = true
            // Validate final evidence after the locked MVU promotion. A
            // rejected frame cannot remove its old locator or affect siblings.
            stage(item)
            if (item.error) continue
            const retained = frames.filter(frame => !observation.matches(frame))
            retained.push({
              partIndex: index, panelId: capture.panelId, placement: capture.placement,
              mvuViewUsed: capture.mvuViewUsed, capturedAt: capture.capturedAt
            })
            frames = boundDisplayCaptures(retained)
          }
          if (writes.some(item => item.publish)) target.displayRuntime = {
            version: 2, sourceActivityAt: Number(old.sourceActivityAt) || sourceActivityAt, frames
          }
          return current
        }, { source: 'display.capture', touchUpdatedAt: false })
        if (receipt === undefined) throw Error('对话已删除')
      } catch (error) {
        for (const item of writes) item.publish?.discard()
        if (!batch) throw error
        // Publication may already be durable. Never replay a failed receipt.
        for (const item of writes) item.error ??= error?.message || '显示诊断保存失败'
      }
    }
    const results = items.map(item => {
      if (item.durable && !item.error) item.publish()
      return { captured: item.captured && !item.error, turn, partIndex: item.index, captureKind,
        ...(item.error ? { error: item.error } : {}) }
    })
    return batch ? { results } : results[0]
  }
}
