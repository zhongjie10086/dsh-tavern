import { acknowledgeCommittedWrite, rethrowAfterCompensation } from './commit-recovery.js'

// The caller owns the card edit lock. The Chat writer owns its revision and
// summary. Never restore an entire Chat (or index) from an earlier snapshot.
export function createCardLibraryCommit({resources, readIndex, readChat, updateChat, invalidate}) {
  async function write(path, before, after) {
    await acknowledgeCommittedWrite(
      () => resources.writeWorking(path, after, {expectedText:before}),
      async error => error?.code !== 'RESOURCE_VERSION_CONFLICT' && (await resources.readText(path)) === after ? true : undefined)
  }

  async function changeName(id, path, name, expected) {
    let previous
    const saved = await acknowledgeCommittedWrite(
      () => updateChat(id, chat => {
        if (expected && (chat.cardPath !== path || chat.sessionId !== expected.sessionId ||
            chat._storageRevision !== expected.revision || chat.cardName !== expected.name)) {
          throw Error('会话已被其他操作修改，无法撤回人物卡名称')
        }
        if (chat.cardPath !== path || chat.cardName === name) return undefined
        previous = {sessionId:chat.sessionId, name:chat.cardName, revision:chat._storageRevision}
        if (name === undefined) delete chat.cardName
        else chat.cardName = name
        return chat
      }, {source:expected ? 'card-name.restore' : 'card-name.sync'}),
      async () => {
        if (!previous) return
        const actual = await readChat(id)
        if (actual?.cardPath === path && actual.sessionId === previous.sessionId) {
          if (actual._storageRevision > previous.revision && actual.cardName === name) return actual
          if (actual._storageRevision === previous.revision && actual.cardName === previous.name) return
        }
        throw Error('会话版本或人物卡归属已变化')
      })
    if (!previous) return
    if (!saved || saved.cardPath !== path || saved.sessionId !== previous.sessionId ||
        saved.cardName !== name || !(saved._storageRevision > previous.revision)) {
      throw Object.assign(Error('会话写入回执与人物卡不符，请刷新后核对'), {code:'COMMIT_RECEIPT_UNKNOWN'})
    }
    return {id, previous:previous.name, sessionId:saved.sessionId, revision:saved._storageRevision, name}
  }

  async function syncName(path, name, changes = []) {
    const index = await readIndex()
    for (const item of index.chats || []) {
      if (item.cardPath !== path || item.cardName === name) continue
      const receipt = await changeName(item.id, path, name)
      if (receipt) changes.push(receipt)
    }
  }

  async function commit(path, before, after, {previousName, name}) {
    await write(path, before, after)
    let version
    try { version = await resources.version(path) }
    catch (cause) {
      throw Object.assign(new Error('人物卡文件已写入，版本未能核实，会话名称可能尚未同步。请先重新读取核对，勿重复保存。', {cause}), {code:'COMMIT_RECEIPT_UNKNOWN'})
    }
    const changes = []
    let invalidated = false
    try {
      await invalidate(path)
      invalidated = true
      if (previousName !== name) await syncName(path, name, changes)
    } catch (error) {
      await rethrowAfterCompensation(error, async () => {
        if (await resources.version(path) !== version || await resources.readText(path) !== after) {
          throw Error('人物卡已被其他操作修改')
        }
        for (const change of changes.reverse()) await changeName(change.id, path, change.previous, change)
        // A reader may have cached the short-lived version. Invalidation is
        // monotonic, even when a failed operation returns to the old bytes.
        await write(path, after, before)
        if (invalidated) await invalidate(path)
      }, '人物卡保存未完整提交，后续修改已保留，请重新读取人物卡和会话核对')
    }
  }
  return {commit, syncName}
}
