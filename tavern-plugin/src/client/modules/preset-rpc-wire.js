// The HTTP response has just been JSON-parsed into private, writable objects.
// Follow own properties only, including literal "__proto__" keys from JSON.
function restoreTavernPresetReply(result) {
  if (!Object.hasOwn(result, 'presetTextTable')) return result
  const invalid = () => { throw new Error('预设响应中的文本引用无效') }
  const { version, texts, refs, expanded } = result.presetTextTable || {}
  if (version !== 1 || !Array.isArray(texts) || !texts.length || texts.length > 2048 ||
      !Array.isArray(refs) || refs.length <= texts.length || refs.length > 8192 ||
      !Number.isSafeInteger(expanded) || expanded <= 0 || expanded > 32 * 1024 * 1024) invalid()
  let remaining = expanded, pathUnits = 0
  const used = new Set()
  for (const ref of refs) {
    if (!Array.isArray(ref) || ref.length < 2 || ref.length > 65) invalid()
    const index = ref[0]
    if (!Number.isInteger(index) || index < 0 || index >= texts.length) invalid()
    const text = texts[index]
    if (typeof text !== 'string' || text.length < 1024 || (remaining -= text.length) < 0) invalid()
    used.add(index)
    let parent = result.presets
    for (let i = 1; i < ref.length; i++) {
      const key = ref[i]
      if (typeof key !== 'string' || !parent || typeof parent !== 'object' || !Object.hasOwn(parent, key)) invalid()
      pathUnits += key.length + 1
      if (pathUnits > 256 * 1024) invalid()
      if (i === ref.length - 1) {
        if (parent[key] !== null) invalid()
        parent[key] = text
      } else parent = parent[key]
    }
  }
  if (remaining || used.size !== texts.length) invalid()
  delete result.presetTextTable
  return result
}
