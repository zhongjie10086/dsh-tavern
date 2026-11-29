import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import { updateWorldBookDocument } from './worldbook-resource.js'
import { worldbookSourceKey } from './private-worldbooks.js'

function check(condition) {
  if (!condition) throw Error('本局 SP 研究资料版本或分支不完整，请检查原版续写资料')
}

// Match the SP 1.2.9 active continuation projection. A zero-layer archive may
// contain several incompatible branches and the physical floors predate them.
function researchFrames(messages) {
  const carrier = messages.find(message => message.tavernPluginData?._acu_zero_layer_v1)?.tavernPluginData._acu_zero_layer_v1
  if (!carrier) return messages.map(message => ({
    swipe: String(message.swipeId || 0), frame: message.tavernPluginData?._qrf_continuation_agent
  }))
  check(messages.length === carrier.activationMessageCount)
  const branch = carrier.branches?.find(row => row.branchId === carrier.activeBranchId)
  check(branch && Array.isArray(carrier.turns))
  const turns = new Map(carrier.turns.map(turn => [turn.turnId, turn])), path = [], seen = new Set()
  for (let id = branch.headTurnId; id !== null;) {
    const turn = turns.get(id)
    check(turn?.phase === 'published' && !seen.has(id))
    path.push(turn); seen.add(id); id = turn.parentTurnId
  }
  const refs = messages.map((message, messageIndex) => ({ kind: 'host', scope: carrier.scope,
    sourceFingerprint: carrier.activationFingerprint, messageIndex, swipeId: message.swipeId || 0 }))
  for (const turn of path.reverse()) for (const floor of [turn.userFloor, turn.assistantFloor]) {
    refs.push({ kind: 'logical', sessionId: carrier.sessionId, branchId: turn.branchId, turnId: turn.turnId,
      floorId: floor.floorId, role: floor.role })
  }
  const checkpoint = branch.checkpoints?.active, working = branch.continuation?.workingFrame
  const cut = checkpoint ? refs.findIndex(ref => isDeepStrictEqual(ref, checkpoint.position.ref)) : -1
  check(!checkpoint || cut >= 0)
  check(!working || working.branchId === branch.branchId && isDeepStrictEqual(working.anchor, refs.at(-1)))
  return refs.map((ref, index) => {
    let frame = branch.continuation?.moduleFrames?.[JSON.stringify(ref)]
    if (index < cut) frame = undefined
    if (index === cut) {
      const base = checkpoint.continuation
      check(base?.checkpoint && (!frame || Array.isArray(frame.deltas)))
      frame = frame ? { ...base, deltas: frame.deltas.filter(delta => delta.seq > (base.checkpoint.operationSeq || 0)) } : base
    }
    if (working && index === refs.length - 1) return { swipe: '0', frame: working.payload }
    return { swipe: String(ref.swipeId || 0), frame }
  })
}

export function researchSources(chat, diagnostics = []) {
  const records = new Map()
  let hasCheckpoint = false
  function merge(rows) {
    check(Array.isArray(rows))
    for (const row of rows) { check(typeof row?.id === 'string'); records.set(row.id, row) }
  }
  for (const [floor, { frame, swipe }] of researchFrames(chat.messages || []).entries()) {
    if (!frame) continue
    if (frame.schemaVersion !== 3) {
      if (swipe === '0' && !hasCheckpoint && Array.isArray(frame.webRefs)) {
        records.clear(); merge(frame.webRefs)
      }
      continue
    }
    if (frame.checkpoint?.swipeId === swipe) {
      const settled = frame.checkpoint.snapshot?.settledThroughIndex
      // SP accepts any nonnegative integer here, including a position beyond the current chat.
      // An invalid checkpoint contributes neither a new baseline nor its records.
      if (Number.isInteger(settled) && settled >= 0) {
        records.clear(); merge(frame.checkpoint.snapshot.webRefs || []); hasCheckpoint = true
      } else {
        diagnostics.push('第 ' + (floor + 1) + ' 层的 SP 研究检查点缺少有效结算楼层，已跳过该检查点的资料。')
      }
    }
    check(Array.isArray(frame.deltas))
    for (const delta of frame.deltas.filter(delta => delta.swipeId === swipe).sort((a, b) => a.seq - b.seq)) {
      merge(delta.writes?.webRefs || [])
      for (const id of delta.removedIds?.webRefs || []) records.delete(id)
    }
  }
  return [...records.values()].filter(row => !row.retired && typeof row.title === 'string' && row.title.trim()
    && typeof row.url === 'string' && /^https?:\/\//i.test(row.url) && (row.brief || row.summary))
    .map(({ id, title, url, source, brief, summary, query }) => ({ id, title, url, source, brief, summary, query }))
}

export const researchStamp = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function researchChange(chat, book, id) {
  const diagnostics = []
  const material = researchSources(chat, diagnostics).find(item => item.id === id)
  if (!material) throw Error(['研究来源已撤销或不存在，请重新读取', ...diagnostics].join(' '))
  const owned = Object.values(book.document.entries).filter(entry => !entry.extensions?.dsh_sp_owner && entry.extensions?.dshResearch?.id === id
    && entry.extensions.dshResearch.chatId === chat.id)
  if (owned.length > 1) throw Error('发现重复的研究来源标记，请先核对目标世界书')
  // Copy as inert text. Imported research never becomes executable template code.
  const plain = value => String(value || '').replaceAll('<%', '＜%').replaceAll('{{', '｛｛')
  const content = [...new Set([material.brief, material.summary].filter(Boolean))].map(plain)
    .concat('来源：' + plain(material.title) + '\n' + plain(material.url)).join('\n\n')
  const before = owned[0], title = plain(material.title)
  const operation = before ? { op: 'update', ref: 'entry:' + before.uid, patch: { content } }
    : { op: 'add', entry: { comment: '研究 · ' + title, primaryKeys: [title], content, constant: false } }
  const document = updateWorldBookDocument(book.document, { operations: [operation] }).document
  if (!before) {
    const added = Object.keys(document.entries).find(uid => !Object.hasOwn(book.document.entries, uid))
    document.entries[added].extensions.dshResearch = { chatId: chat.id, id }
  }
  const preview = { before: before?.content ?? null, after: content, title: before?.comment || '研究 · ' + title,
    book: book.view.displayName, source: material, changed: before?.content !== content }
  const stamp = researchStamp([chat.id, chat.timeline?.branchId, worldbookSourceKey(book.source), before, preview])
  return { preview: { ...preview, stamp }, document }
}
