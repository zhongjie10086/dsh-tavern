import { selectImportedMvuSchemas } from './chat-import-selection.js'
import { isDeepStrictEqual } from 'node:util'
import { rescueHistoryInput, rescueHistoryNotice } from './chat-history-rescue.js'
import { prepareWorldBookRecall } from './worldbook-recall.js'
import { createHash } from 'node:crypto'
import { parse as parseYaml } from 'yaml'
import { parseChatHistory, chatHistoryPreview } from './chat-history-import.js'
import { buildImportedConversation, appendImportedEvents } from './chat-history-session.js'
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v)

// Static initial values only. Executable templates remain the card runtime's responsibility.
export function importInitialVariables(card, worldBook) {
  let data = {}
  const opening = String(card.first_mes || '').match(/<initvar>([\s\S]*?)<\/initvar>/i)
  const entries = opening ? [{ content: opening[1] }] : (worldBook?.view?.entries || []).filter(e => /\[initvar\]/i.test(e.comment || e.title || e.name || ''))
  for (const entry of entries) {
    const text = String(entry.content || '').replace(/^\s*```[^\n]*\n|\n```\s*$/g, '').replace(/<\/?initvar>/gi, '').trim()
    if (!text) continue
    if (/<%|\{\{/.test(text)) throw new Error('人物卡初始变量包含动态模板，暂无法在导入预览中解析')
    const value = parseYaml(text, { maxAliasCount: 50 })
    if (!object(value)) throw new Error('人物卡初始变量必须为对象')
    data = { ...data, ...value }
  }
  return Object.keys(data).length ? { stat_data: data, schema: { type: 'object', properties: {} }, initialized_lorebooks: {} } : undefined
}

export function incompatibleState(expected, actual, path = '') {
  if (!object(expected)) return false
  if (!object(actual)) return true
  return Object.entries(expected).some(([key, value]) => {
    if (key === '$meta') return false
    if (!Object.hasOwn(actual, key)) return true
    const candidate = actual[key]
    if (object(value)) return incompatibleState(value, candidate, path + '/' + key)
    if (Array.isArray(value)) return !Array.isArray(candidate)
    return value !== null && typeof candidate !== typeof value
  })
}

export function createChatHistoryImportService({ initialization, cards, worldBooks, store, chats, native, planner, projectWorldBookTemplates, prepareImportedChat, worldBookRecallLimit = async () => undefined, isBusy = () => false }) {
  const pending = new Map()
  async function inspect(input, parsed = parseChatHistory(input.text)) {
    const card = await cards.read(input.cardPath)
    if (!card) throw new Error('人物卡不存在，请重新选择')
    if (input.rescue) return { parsed, card, worldBook: null, incompatible: false }
    const worldBook = await worldBooks.bound(input.cardPath, card)
    let initialVariables, initialError = ''
    try { initialVariables = importInitialVariables(card, worldBook) } catch (error) { initialError = error.message }
    const schemaSelection = selectImportedMvuSchemas(parsed.messages, initialVariables)
    const incompatible = schemaSelection.incomplete || parsed.hasMvu && initialVariables !== undefined && parsed.messages.some(m => m.variables && incompatibleState(initialVariables.stat_data, m.variables.stat_data))
    return { parsed, card, worldBook, initialVariables, initialError, incompatible, schemaSelection }
  }
  async function preview(input) {
    const result = await inspect(input)
    return { ...chatHistoryPreview(result.parsed), incompatible: result.incompatible,
      warnings: [...result.parsed.warnings, ...(result.schemaSelection?.warnings || []), ...(result.initialError ? [result.initialError] : []),
        ...(!result.parsed.hasMvu ? ['未找到 MVU 快照；如人物卡有初始变量，将使用初始值'] : [])] }
  }
  async function perform(input) {
    if (!/^[a-zA-Z0-9-]{8,100}$/.test(input.operationId || '') || !input.sessionId) throw new Error('导入操作或 Session 标识无效')
    const path = 'chat-imports/' + input.operationId + '.json'
    let journal = await store.readJson(path)
    const parsed = parseChatHistory(input.text, { legacyJournal: journal?.version === 1 })
    const identity = createHash('sha256').update(JSON.stringify([input.cardPath, parsed.digest, input.textOnly === true, input.userName || parsed.userName, input.rescue || null])).digest('hex')
    if (journal && (journal.identity !== identity || journal.sessionId !== input.sessionId)) throw new Error('同一导入操作不能更换人物卡、内容或 Session')
    const existing = await chats.resolve(input.sessionId)
    if (existing) {
      if (existing.importHistory?.operationId !== input.operationId || existing.importHistory.digest !== parsed.digest) throw new Error('导入目标必须是新 Session')
      if (journal?.plan?.chat && journal.plan.chat.id !== existing.id) throw Error('导入目标存档已变化')
      await chats.repairPublication?.(existing)
      if (journal && journal.status !== 'ready') {
        await store.writeJson(path, {version:journal.version, identity, sessionId:input.sessionId, status:'ready'})
      }
      return { sessionId: input.sessionId, mode: existing.mode || 'story' }
    }
    if (journal?.status === 'ready') throw Error('已导入的目标会话不存在，请重新创建导入操作')
    if (!journal) {
      const { card, worldBook, initialVariables, initialError, incompatible, schemaSelection } = await inspect(input, parsed)
      if (schemaSelection?.incomplete && !input.textOnly) throw Error(schemaSelection.warnings.at(-1))
      if (incompatible && !input.textOnly) throw new Error('变量结构与人物卡不兼容，请换卡或选择仅导入正文')
      const chat = await initialization.prepareImport({ cardPath: input.cardPath, sessionId: input.sessionId, userName: input.userName || parsed.userName })
      if(prepareImportedChat)await prepareImportedChat({chat,input,parsed,phase:'before'})
      if (input.rescue) {
        chat.mvu = input.rescue.mvuSnapshot ? { ...chat.mvu, enabled: true, owner: 'official', runtime: 'magvarupdate' } : { enabled: false }
        chat.variables = {}; chat.macroState = { userName: input.userName || parsed.userName, local: {}, global: {} }
        chat.mode = 'story'; chat.scriptState = null
        chat.backgroundTasks = { ...chat.backgroundTasks, variables: Boolean(input.rescue.mvuSnapshot) }
      }
      if (!input.rescue && chat.mvu?.enabled && (input.textOnly || parsed.messages.some(m => !m.variables)) && !initialVariables) throw new Error(initialError || '无法读取这张 MVU 卡的初始变量，请补充有效快照后重试')
      const plan = await buildImportedConversation(chat, parsed, {
        operationId: input.operationId, fileName: input.fileName, initialVariables, schemaSelection, textOnly: input.textOnly === true,
        prepareFrame: async ({ chat, turn, userText }) => {
          if (input.rescue) return { text: '以下是从损坏存档迁入的剧情文字，仅作为历史参考。' + rescueHistoryNotice(input.rescue) }
          // Like native play, recall against the preceding body, and project
          // templates with only the state available before this output.
          const recalled = prepareWorldBookRecall({ chat, card, worldBook, turn: turn - 1, limit: await worldBookRecallLimit() })
          chat.worldBookReads = recalled.recordReads(chat.worldBookReads)
          const templates = projectWorldBookTemplates ? await projectWorldBookTemplates(chat, card) : null
          return planner.plan({ purpose: 'body', card, chat, userText, sessionId: input.sessionId,
            nativeTurn: turn, scriptReference: null,
            worldBookContext: [recalled.context, templates?.context].filter(Boolean).join('\n\n') })
        }
      })
      if(prepareImportedChat)await prepareImportedChat({chat:plan.chat,input,parsed,phase:'after'})
      if (input.rescue) {
        plan.chat.timeline.checkpoints = []
        plan.chat.importHistory.rescue = input.rescue
        plan.chat.importHistory.warnings.push(rescueHistoryNotice(input.rescue))
      }
      const checkpointInputs = plan.chat.timeline.checkpoints.map(c => ({ id: c.id, messageCount: c.importMessageCount, before: c.importBefore }))
      journal = { version: 2, identity, sessionId: input.sessionId, status: 'writing', plan, checkpointInputs }
      await store.writeJson(path, journal)
    }
    // The target remains private until publication. Validate any committed
    // prefix after interruption, including a write whose journal acknowledgement
    // was lost. An empty target after registry rollback starts again at zero.
    const { chat } = journal.plan
    const head = await chats.read(chat.id)
    const checkpoints = chat.timeline.checkpoints
    const belongs = saved => saved?.id === chat.id && saved.sessionId === input.sessionId &&
      saved.importHistory?.operationId === input.operationId && saved.importHistory.digest === parsed.digest
    if (head && (!belongs(head) || head._storageRevision > checkpoints.length + 1)) throw Error('导入历史与当前目标不一致')
    let revision = 0
    for (const checkpoint of checkpoints) {
      const savedInput = journal.checkpointInputs.find(c => c.id === checkpoint.id)
      const next = revision + 1
      const messages = chat.messages.slice(0, savedInput.messageCount)
      if (head && next <= head._storageRevision) {
        const prior = next === head._storageRevision ? head : await chats.readRevision(chat.id, next)
        if (!belongs(prior) || prior._storageRevision !== next || prior.timeline?.checkpoints?.length ||
            !isDeepStrictEqual(prior.messages, messages)) throw Error('导入历史与已保存的剧情和变量不一致')
      } else {
        const before = structuredClone({ ...chat, ...savedInput.before, messages, _storageRevision: revision,
          timeline: { ...chat.timeline, checkpoints: [] } })
        delete before.participants
        const saved = await chats.write(before, { source: 'chat-import.checkpoint' })
        if (!belongs(saved) || saved._storageRevision !== next) throw Error('导入历史版本回执不一致')
      }
      checkpoint.beforeRevision = revision = next
      delete checkpoint.importBefore
      delete checkpoint.importMessageCount
    }
    const alreadyWritten = head && head._storageRevision === revision + 1
    if (alreadyWritten && !isDeepStrictEqual(head.messages, chat.messages)) throw Error('导入目标正文与变量已变化')
    chat._storageRevision = revision
    if (journal.status !== 'prepared') {
      journal.status = 'prepared'
      await store.writeJson(path, journal)
    }
    const target = await native.wait(input.sessionId)
    await native.ensurePrefix(target.session, journal.plan.chat.cardContextSnapshot)
    await appendImportedEvents(target.session, journal.plan, native.flush)
    if (target.agent?.phase?.kind === 'idle') target.agent.phase.lastTurn = Math.max(target.agent.phase.lastTurn || 0, journal.plan.lastTurn)
    await chats.publish(alreadyWritten ? head : chat, {alreadyWritten})
    await store.writeJson(path, { version: journal.version, identity, sessionId: input.sessionId, status: 'ready' })
    return { sessionId: input.sessionId, mode: journal.plan.chat.mode || 'story' }
  }
  function importPrepared(input) {
    const key = input.operationId
    const signature = JSON.stringify(input)
    if (pending.has(key)) {
      const existing = pending.get(key)
      return existing.signature === signature ? existing.task : Promise.reject(new Error('同一导入操作正在处理其他内容'))
    }
    const task = perform(input).finally(() => pending.delete(key))
    pending.set(key, { signature, task })
    return task
  }
  return { preview(input) { const { rescue, ...ordinary } = input; return preview(ordinary) },
    import(input) { const { rescue, ...ordinary } = input; return importPrepared(ordinary) },
    async rescue(input) {
      const source = await chats.read(input.sourceChatId)
      if (source?.sessionId === input.sessionId) throw new Error('救援必须使用新的对话')
      if (source && (source.pendingSurfaceRollback || source.pendingRegeneration || source.regenInProgress || await isBusy(source))) throw new Error('原存档仍有任务或历史修改正在处理，请停止后再救援')
      return importPrepared({ ...rescueHistoryInput(source), operationId: input.operationId, sessionId: input.sessionId })
    }
  }
}
