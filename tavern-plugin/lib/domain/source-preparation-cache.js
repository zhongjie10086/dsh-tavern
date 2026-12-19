// Keys are checked by the caller against the original strings or component
// identities. Promote the small entry itself, never delete/reinsert a large key.
export function createSourcePreparationCache(maxEntries, maxBytes) {
  const entries = new Set()
  // One preparation can miss on both parts and serialized text. Age entries
  // once per hit or admission attempt, including rejected inputs.
  let retained = 0, clock = 0
  function find(matches) {
    for (const entry of entries) {
      if (!matches(entry.value)) continue
      entry.used = ++clock
      entries.delete(entry)
      entries.add(entry)
      return entry.value
    }
  }
  function put(value, bytes) {
    clock++
    if (bytes > maxBytes) return
    let total = retained + bytes
    const victims = []
    for (const entry of entries) {
      if (total <= maxBytes && entries.size - victims.length < maxEntries) break
      // Scanning a slightly oversized set in order can evict every script on
      // every pass. Encoding, digesting and scanning cost scales with bytes.
      // Protect equally or more expensive entries through one full pass,
      // whether bytes or count ran out. Cold entries return to LRU order.
      if (entry.bytes >= bytes && clock - entry.used <= maxEntries) continue
      victims.push(entry)
      total -= entry.bytes
    }
    if (total > maxBytes || entries.size - victims.length >= maxEntries) return
    for (const entry of victims) entries.delete(entry)
    entries.add({ value, bytes, used: clock })
    retained = total
  }
  return { find, put }
}
