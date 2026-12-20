// Applied only to the caller's final projection. A table lasts for one reply.
// Keep paths separate so no user string, object key or null is a reserved token.
export function packPresetReply(result, version) {
  if (version !== 1) return result
  const texts = [], refs = [], indices = new Map(), path = []
  const overflow = Symbol()
  let nodes = 0, expanded = 0, saved = 0, pathUnits = 0
  function visit(value) {
    if (++nodes > 250000 || path.length > 64) return overflow
    if (typeof value === 'string' && value.length >= 1024 && path.length) {
      expanded += value.length
      if (expanded > 32 * 1024 * 1024 || refs.length >= 8192) return overflow
      for (const key of path) pathUnits += key.length + 1
      if (pathUnits > 256 * 1024) return overflow
      let index = indices.get(value)
      if (index === undefined) {
        if (texts.length >= 2048) return overflow
        index = texts.length
        texts.push(value)
        indices.set(value, index)
      } else saved += value.length
      refs.push([index, ...path])
      return null
    }
    if (!value || typeof value !== 'object') return value
    // Shared prompt extras and read-only chat data can occur in the same tree.
    // Copy only branches containing replacements, never change the input.
    let copy = value
    if (Array.isArray(value) && value.length > 250000 - nodes) return overflow
    const keys = Object.keys(value)
    if (keys.length > 250000 - nodes) return overflow
    for (const key of keys) {
      const item = value[key]
      path.push(key)
      const next = visit(item)
      path.pop()
      if (next === overflow) return overflow
      if (next === item) continue
      if (copy === value) copy = Array.isArray(value) ? value.slice() : { ...value }
      copy[key] = next
    }
    return copy
  }
  const presets = visit(result.presets)
  // saved is a lower bound in bytes. Allow for null slots and table framing.
  if (presets === overflow || saved < 16384 || saved <= Buffer.byteLength(JSON.stringify(refs)) + refs.length * 5 + 128) return result
  return { ...result, presets, presetTextTable: { version, texts, refs, expanded } }
}
