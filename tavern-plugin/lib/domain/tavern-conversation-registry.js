function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function normalizeLinks(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function chatRows(index) {
  return index && Array.isArray(index.chats) ? index.chats : []
}

function chatSummary(chat, preservedLastOpenedAt = 0) {
  const updatedAt = Math.max(0, Number(chat && (chat.updatedAt || chat.createdAt)) || 0)
  return {
    id: str(chat && chat.id),
    cardPath: str(chat && chat.cardPath),
    legacyChatFileName: str(chat && chat.legacyChatFileName),
    cardName: str(chat && chat.cardName) || '未命名角色',
    title: str(chat && chat.title),
    mode: str(chat && chat.mode) || 'story',
    requestMode: chat && chat.requestMode === 'sillytavern' ? 'sillytavern' : 'dsh',
    updatedAt,
    lastOpenedAt: Math.max(0, Number(chat && chat.lastOpenedAt) || 0, Number(preservedLastOpenedAt) || 0) || updatedAt
  }
}

function sameSummary(left, right) {
  return left && right && ['id', 'cardPath', 'legacyChatFileName', 'cardName', 'title', 'mode', 'requestMode', 'updatedAt', 'lastOpenedAt'].every(function (key) { return left[key] === right[key] })
}

/**
 * Owns the consistency protocol between Tavern chats, the published chat
 * index, and DSH Session links. Ordinary chat updates remain in the chat store;
 * creation, lookup recovery, and deletion cross only this interface.
 */
export function createTavernConversationRegistry(options = {}) {
  const store = options.store || {}
  for (const method of ['readLinks', 'updateLinks', 'readIndex', 'readChat', 'writeChat', 'removeChat']) {
    if (typeof store[method] !== 'function') throw new Error('Tavern Conversation Registry 缺少 store.' + method)
  }

  if (!store.updateIndex && !store.writeIndex) throw new Error('Tavern Conversation Registry 缺少索引写入接口')

  // The profile store serializes read/modify/write across publishers. Older
  // in-memory adapters expose only writeIndex, so serialize those here too.
  let tail = Promise.resolve()
  function updateIndex(mutate) {
    if (store.updateIndex) return store.updateIndex(mutate)
    const task = tail.then(async () => {
      const next = mutate(await store.readIndex())
      if (next !== undefined) await store.writeIndex(next)
    })
    tail = task.catch(() => {})
    return task
  }

  async function links() {
    return normalizeLinks(await store.readLinks())
  }

  async function resolve(sessionId, {readonly=false}={}) {
    const id = str(sessionId)
    if (id === '') return undefined
    const links = normalizeLinks(await store.readLinks())
    if (typeof links[id] === 'string') {
      const mapped = await (readonly && store.readChatReadonly || store.readChat)(links[id])
      if (mapped !== undefined) return mapped
    }
    let found
    await store.updateLinks(async function (value) {
      const current = Object.assign({}, normalizeLinks(value))
      let changed = false
      if (typeof current[id] === 'string') {
        const mapped = await store.readChat(current[id])
        if (mapped !== undefined) {
          found = mapped
          return undefined
        }
        delete current[id]
        changed = true
      }
      const index = await store.readIndex()
      for (const item of chatRows(index)) {
        const chat = await store.readChat(item.id)
        if (chat !== undefined && str(chat.sessionId) === id) {
          current[id] = chat.id
          found = chat
          return current
        }
      }
      return changed ? current : undefined
    })
    return found
  }

  async function confirmStored(chat) {
    const saved = await store.readChat(chat.id)
    if (!saved || saved.id !== chat.id || saved.sessionId !== chat.sessionId ||
        saved._storageRevision !== chat._storageRevision) throw Error('发布目标存档或版本已变化，请重新读取')
    return saved
  }

  async function repairPublication(chat) {
    const saved = await confirmStored(chat)
    if (saved.sessionId && (await links())[saved.sessionId] !== saved.id) throw Error('目标 Session 映射已变化')
    await sync(saved)
    return saved
  }

  async function publish(chat, {alreadyWritten = false, previousChatId} = {}) {
    if (!chat || str(chat.id) === '') throw new Error('不能发布没有 id 的 Tavern Chat')
    const sessionId = str(chat.sessionId)
    let chatWritten = false
    let linked = false
    try {
      if (alreadyWritten) await confirmStored(chat)
      else await store.writeChat(chat, { source: 'chat.create' })
      chatWritten = true
      if (sessionId !== '') {
        await store.updateLinks(function (value) {
          const current = Object.assign({}, normalizeLinks(value))
          if (current[sessionId] === chat.id) return undefined
          if (current[sessionId] !== previousChatId) throw Error('目标 Session 已关联其他对话或关联已变化')
          current[sessionId] = chat.id
          return current
        })
        linked = true
      }
      await sync(chat)
      return chat
    } catch (error) {
      // A rejected promise may follow a successful durable write. Only
      // compensate our own unchanged target after checking both publications.
      if (chatWritten) {
        const saved = await store.readChat(chat.id)
        if (saved?.id !== chat.id || saved.sessionId !== chat.sessionId || saved._storageRevision !== chat._storageRevision) throw error
        const mapped = (await links())[sessionId]
        const indexed = chatRows(await store.readIndex()).find(row => row.id === chat.id)
        if (indexed && (!sessionId || mapped === chat.id) && sameSummary(indexed, chatSummary(saved,indexed.lastOpenedAt))) return chat
        if (indexed || alreadyWritten) throw error
        linked = Boolean(sessionId && mapped === chat.id)
      }
      if (linked) {
        await store.updateLinks(function (value) {
          const current = Object.assign({}, normalizeLinks(value))
          if (current[sessionId] !== chat.id) return undefined
          if (previousChatId) current[sessionId] = previousChatId
          else delete current[sessionId]
          return current
        })
      }
      if (chatWritten) {
        const saved = await store.readChat(chat.id)
        if (saved?.sessionId === chat.sessionId && saved._storageRevision === chat._storageRevision) await store.removeChat(chat.id)
      }
      throw error
    }
  }

  async function sync(chat) {
    if (!chat || str(chat.id) === '') throw new Error('不能同步没有 id 的 Tavern Chat 摘要')
    let summary
    function matches(index) {
      const current = chatRows(index).find(item => item && item.id === str(chat.id))
      summary = chatSummary(chat, current && current.lastOpenedAt)
      return sameSummary(current, summary)
    }
    if (!matches(await store.readIndex())) await updateIndex(index => {
      // Recheck the locked row (including any concurrent touch) before copying.
      if (matches(index)) return undefined
      return {...index, chats:chatRows(index).filter(item => !item || item.id !== summary.id).concat([summary])}
    })
    return summary
  }

  async function list() {
    const currentLinks = await links()
    const index = await store.readIndex()
    const summaries = new Map(chatRows(index).map(function (item) { return [str(item && item.id), item] }))
    const rows = []
    for (const sessionId of Object.keys(currentLinks)) {
      const chatId = str(currentLinks[sessionId])
      const summary = summaries.get(chatId)
      if (!summary) continue
      const normalized = chatSummary(summary)
      rows.push({ sessionId, chatId, cardPath: normalized.cardPath, cardName: normalized.cardName, title: normalized.title, mode: normalized.mode, requestMode: normalized.requestMode, updatedAt: normalized.updatedAt, lastOpenedAt: normalized.lastOpenedAt })
    }
    rows.sort(function (left, right) { return right.lastOpenedAt - left.lastOpenedAt || right.updatedAt - left.updatedAt })
    return rows
  }

  async function touch(sessionId, openedAt = Date.now()) {
    const id = str(sessionId)
    if (id === '') throw new Error('不能记录空 Session 的打开时间')
    const currentLinks = await links()
    const chatId = str(currentLinks[id])
    if (chatId === '') return { touched: false }
    let result = { touched:false }
    await updateIndex(index => {
      const rows = chatRows(index)
      const position = rows.findIndex(item => item && str(item.id) === chatId)
      if (position < 0) return
      const stamp = Math.max(0, Number(openedAt) || 0)
      const previous = Math.max(0, Number(rows[position].lastOpenedAt) || 0)
      if (stamp <= previous) {
        result = {touched:false, lastOpenedAt:previous}
        return
      }
      const nextRows = rows.slice()
      nextRows[position] = {...rows[position], lastOpenedAt:stamp}
      result = {touched:true,lastOpenedAt:stamp}
      return {...index, chats:nextRows}
    })
    return result
  }

  async function remove(chatId) {
    const id = str(chatId)
    if (id === '') return { deleted: false }
    await updateIndex(index => {
      const rows = chatRows(index)
      const next = rows.filter(item => item.id !== id)
      if (next.length !== rows.length) return {...index, chats:next}
    })
    await store.updateLinks(function (value) {
      const current = Object.assign({}, normalizeLinks(value))
      let changed = false
      for (const sessionId of Object.keys(current)) {
        if (current[sessionId] === id) { delete current[sessionId]; changed = true }
      }
      return changed ? current : undefined
    })
    await store.removeChat(id)
    return { deleted: true }
  }

  async function findByName(cardPath, name) {
    if (!name || !cardPath) return undefined
    const rows = chatRows(await store.readIndex()).filter(row => row.cardPath === cardPath)
    const exact = rows.filter(row => row.id === name || row.legacyChatFileName === name)
    const legacy = rows.filter(row => !Object.hasOwn(row, 'legacyChatFileName') && !exact.includes(row))
    for (const row of exact.concat(legacy)) {
      const chat = await store.readChat(row.id)
      if (!chat) continue
      if (!Object.hasOwn(row, 'legacyChatFileName')) await sync(chat)
      if (chat.cardPath === cardPath && (chat.id === name || chat.legacyChatFileName === name)) return chat
    }
    return undefined
  }
  return { links, resolve, publish, repairPublication, sync, list, touch, remove, findByName }
}
