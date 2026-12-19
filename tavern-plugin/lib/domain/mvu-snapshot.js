const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)

export function hasMvuSnapshot(value) {
  return object(value?.stat_data) && (object(value.schema) || typeof value.schema === 'string' && value.schema.trim() !== '')
}

function sameShape(left, right) {
  if (left === null || right === null) return left === right
  if (Array.isArray(left)) return Array.isArray(right) && left.length === right.length &&
    left.every((value,index) => sameShape(value,right[index]))
  if (!object(left)) return typeof left === typeof right
  if (!object(right)) return false
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length &&
    keys.every(key => Object.hasOwn(right,key) && sameShape(left[key],right[key]))
}

// Only a missing schema may be inherited. Never fill stat_data or private
// fields from an older floor, and never infer a schema across a shape change.
export function inheritMvuSchema(current, prior) {
  if (!object(current?.stat_data) || current.schema != null ||
      !hasMvuSnapshot(prior) || !sameShape(current.stat_data,prior.stat_data)) return current
  return {...current, schema:prior.schema}
}

export function assertMvuSnapshotSchema(variables) {
  if (object(variables?.stat_data) && !hasMvuSnapshot(variables)) {
    throw Error('最新 MVU 快照缺少兼容的变量结构，已保留当前数值并停止结算。请补全该快照的 schema 后重试')
  }
}
