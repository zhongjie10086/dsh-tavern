// Local estimates for admission and compaction only. Never rewrite native
// usage, pricing, event metadata or the provider's request.
export function estimateTextTokens(text, conservative = false) {
  let quarters = 0
  for (const char of text) {
    const n = char.codePointAt(0)
    // Prose averages ~4 ASCII characters/token. Digits, delimiters and
    // operators split more frequently. Keep the stricter import guard.
    if (n < 128) quarters += n <= 32 || (n >= 65 && n <= 90) || (n >= 97 && n <= 122) ? 1 : 2
    else quarters += conservative || n > 0xffff ? 8 : 4
  }
  return Math.ceil(quarters / 4)
}

export function estimateTavernMessage(message, meter, conservative = false) {
  const native = meter?.estimateMessage?.(message) || 0
  let cost = 0
  for (const block of message.content || []) {
    const text = ['text', 'reasoning'].includes(block.type) ? block.text : JSON.stringify(block)
    cost += estimateTextTokens(text || '', conservative)
  }
  return Math.max(native, cost ? cost + (message.role === 'system' && !conservative ? 4 : 8) : 0)
}

const cachedCosts = new WeakMap()
export function estimateTavernSession(session, meter, envelope) {
  const measured = meter.measure(session, envelope)
  if (measured.baseline?.kind !== 'estimated') return measured.totalTokens
  // Only retained nodes count. Preserve route-specific prices (images,
  // attachments) and reuse the estimate for immutable native events.
  let total = measured.totalTokens
  const events = typeof session.eventAt === 'function' ? null : session.snapshotEvents()
  for (const node of measured.nodes) {
    const event = events ? events[node.seq] : session.eventAt(node.seq)
    const message = event?.type === 'user/message' ? event.data : event?.data?.message
    if (!Array.isArray(message?.content)) continue
    let cost = cachedCosts.get(message)
    if (cost === undefined) {
      cost = estimateTavernMessage(message)
      if (Object.isFrozen(message)) cachedCosts.set(message, cost)
    }
    total += Math.max(0, cost - node.tokens)
  }
  if (envelope?.tools?.length) {
    const tools = JSON.stringify(envelope.tools)
    total += Math.max(0, estimateTextTokens(tools) - Math.ceil(tools.length / 4))
  }
  return total
}
