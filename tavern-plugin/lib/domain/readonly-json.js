// Shared JSON values are owned by the storage layer. Never freeze caller-owned drafts.
// Membership proves deep freezing. Zero means unmeasured, since even {} is two bytes.
const frozen = new WeakMap()
const needsEscaping = /["\\\u0000-\u001f\ud800-\udfff]/
function quotedBytes(value) {
  return needsEscaping.test(value) ? Buffer.byteLength(JSON.stringify(value)) : Buffer.byteLength(value) + 2
}
// Large executable strings recur inside fresh projection wrappers. Their JSON
// byte length is immutable even when the containing object is mutable.
const stringSizes = new Map(), stringSizeLimit = 32 * 1024 * 1024
let stringSizeBytes = 0
function primitiveBytes(value) {
  if (typeof value !== 'string') return Buffer.byteLength(JSON.stringify(value) ?? 'null')
  if (value.length < 4096) return quotedBytes(value)
  const old = stringSizes.get(value)
  if (old) { stringSizes.delete(value); stringSizes.set(value, old); return old.encoded }
  const encoded = Buffer.byteLength(JSON.stringify(value)), retained = Buffer.byteLength(value)
  if (retained <= stringSizeLimit) {
    while (stringSizes.size && (stringSizes.size >= 128 || stringSizeBytes + retained > stringSizeLimit)) {
      const key = stringSizes.keys().next().value
      stringSizeBytes -= stringSizes.get(key).retained; stringSizes.delete(key)
    }
    stringSizes.set(value, {encoded, retained}); stringSizeBytes += retained
  }
  return encoded
}
export const isFrozenJson = value => !!value && typeof value === 'object' && frozen.has(value)
export function freezeJson(value) {
  if (!value || typeof value !== 'object' || frozen.has(value)) return value
  for (const child of Object.values(value)) freezeJson(child)
  Object.freeze(value); frozen.set(value, 0)
  return value
}
export function jsonBytes(value) {
  if (!value || typeof value !== 'object') return primitiveBytes(value)
  const cached = frozen.get(value)
  if (cached) return cached
  let bytes = 2
  if (Array.isArray(value)) {
    bytes += Math.max(0, value.length - 1)
    for (const child of value) bytes += jsonBytes(child)
  } else {
    for (const [key,child] of Object.entries(value)) {
      if (child === undefined) continue
      if (bytes > 2) bytes++
      bytes += quotedBytes(key) + 1 + jsonBytes(child)
    }
  }
  if (cached === 0) frozen.set(value, bytes)
  return bytes
}
