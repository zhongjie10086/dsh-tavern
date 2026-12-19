// Storage owns the revision and the merge. Live effects always see the same
// immutable, normalized result, even when the writer needs only a receipt.
export function createChatWrites({ persistence, mutate, isDeleted, note, syncTools, syncSummary, publish, queueCompaction }) {
  const pending = new Map()

  function assertWritable(id) {
    if (isDeleted(id)) throw new Error('对话已删除')
  }

  // The registry and import/restore paths publish links and index separately.
  async function writeRaw(chat, metadata) {
    assertWritable(chat.id)
    const saved = await persistence.write(chat, metadata)
    note(saved)
    return saved
  }

  async function synchronize(chat, changed, source) {
    const rename = source === 'conversation.rename'
    if (!changed) {
      // A rename retry still has to repair an earlier failed index refresh.
      await syncSummary(chat, true)
      return
    }
    // Finish all independent effects after a durable write. Failures belong
    // to this caller and must never cause its mutation to run a second time.
    const errors = []
    try { await syncTools(chat) } catch (error) { errors.push(error) }
    try { await syncSummary(chat, rename) } catch (error) { errors.push(error) }
    void publish(chat.sessionId)
    if (!source.startsWith('compaction.')) queueCompaction(chat.sessionId)
    if (errors.length === 1) throw errors[0]
    if (errors.length) throw new AggregateError(errors, '对话已保存，权限和索引同步失败')
  }

  // The storage lock is already released. Keep slow index/permission updates
  // in order for one chat without blocking persistence or unrelated chats.
  function afterCommit(chat, changed, source) {
    if (!chat || (!changed && source !== 'conversation.rename')) return
    const previous = pending.get(chat.id) || Promise.resolve()
    const run = () => synchronize(chat, changed, source)
    const work = previous.then(run, run)
    pending.set(chat.id, work)
    return work.finally(() => { if (pending.get(chat.id) === work) pending.delete(chat.id) })
  }

  async function save(id, persist, metadata, project) {
    return mutate(async () => {
      metadata?.signal?.throwIfAborted()
      assertWritable(id)
      const { chat, changed } = await persist()
      note(chat)
      // Register a borrowed editable revision before a slow effect can let
      // later writers evict its baseline. A receipt never escapes as a Chat.
      const editable = project === undefined && chat ? persistence.editable(chat) : undefined
      // A cancellation after publication cannot undo it.
      await afterCommit(chat, changed, String(metadata?.source || ''))
      metadata?.signal?.throwIfAborted()
      if (!chat || project === undefined) return editable
      const receipt = { changed, revision: chat._storageRevision }
      if (project) receipt.value = structuredClone(project(chat))
      return receipt
    })
  }

  function write(chat, metadata) {
    return save(chat.id, () => persistence.writeCommit(chat, metadata), metadata)
  }
  function update(id, mutation, metadata) {
    return save(id, () => persistence.updateCommit(id, mutation, metadata), metadata)
  }
  function writeReceipt(chat, metadata) {
    return save(chat.id, () => persistence.writeCommit(chat, metadata), metadata, null)
  }
  function updateReceipt(id, mutation, metadata, project = null) {
    return save(id, () => persistence.updateCommit(id, mutation, metadata), metadata, project)
  }
  return Object.freeze({ write, update, writeReceipt, updateReceipt, writeRaw })
}
