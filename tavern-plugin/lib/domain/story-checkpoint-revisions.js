/** Exact storage revisions, never the narrative timeline counter. */
export function checkpointCompletionRevisions(timeline, checkpoint) {
  const round = timeline?.operations?.[checkpoint.operationId]
  const settled = round?.settledRevision ?? checkpoint.settledRevision
  return [...new Set([settled, checkpoint.afterRevision].filter(value => Number.isSafeInteger(value) && value > 0))]
}

/** Keep inline (pre-journal) checkpoints and unfinished operations recoverable too. */
export function storyRevisionReferences(timeline, result = new Set(), { checkpointsOnly = false } = {}) {
  function capture(row) {
    for (const value of [row.beforeRevision, row.afterRevision, row.settledRevision]) {
      if (value === undefined) continue
      if (!Number.isSafeInteger(value) || value < 0) throw Error('Invalid checkpoint revision')
      result.add(value)
    }
  }
  for (const checkpoint of timeline?.checkpoints || []) {
    capture(checkpoint)
    for (const revision of checkpointCompletionRevisions(timeline, checkpoint)) result.add(revision)
    if (checkpoint.before?.timeline) storyRevisionReferences(checkpoint.before.timeline, result, { checkpointsOnly })
  }
  if (!checkpointsOnly) for (const operation of Object.values(timeline?.operations || {})) capture(operation)
  return result
}

// Only for detached archive copies. Never expose a rewind to an ancestor that
// retention positively marked expired. Other checkpoints remain usable even
// if just their optional foreground/settlement receipt was reclaimed.
export function omitExpiredAncestorReferences(timeline, expired) {
  if (!timeline || !expired.size) return
  if (Array.isArray(timeline.checkpoints)) {
    timeline.checkpoints = timeline.checkpoints.filter(row => {
      if (expired.has(row.beforeRevision)) {
        if (!row.before) return false
        delete row.beforeRevision
      }
      for (const key of ['afterRevision','settledRevision']) if (expired.has(row[key])) delete row[key]
      omitExpiredAncestorReferences(row.before?.timeline, expired)
      return true
    })
  }
  for (const operation of Object.values(timeline.operations || {})) {
    for (const key of ['beforeRevision','afterRevision','settledRevision']) {
      if (expired.has(operation[key])) delete operation[key]
    }
  }
}
