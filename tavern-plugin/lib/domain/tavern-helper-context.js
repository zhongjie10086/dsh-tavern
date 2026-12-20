import { hasMvuSnapshot, inheritMvuSchema } from './mvu-snapshot.js'
import { isMessageHidden } from './message-visibility.js'
import { projectAgentContent } from './runtime-content-projection.js'
import { freezeJson, isFrozenJson } from './readonly-json.js'
import { immutableJsonSnapshot, mutableJsonDraft, finishJsonDraft } from './json-draft.js'
const readonlyContexts=new WeakMap()
const readonlyRows=new WeakMap()
const readonlyMessageLists=new WeakMap()
export function projectTavernHelperContextReadonly(chat) {
  if (Object.isFrozen(chat) && readonlyContexts.has(chat)) return readonlyContexts.get(chat)
  const value=freezeJson(projectTavernHelperContext(chat,{readonly:true}))
  if(Object.isFrozen(chat))readonlyContexts.set(chat,value)
  return value
}

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

function selectedSwipe(message) {
  const count = Math.max(
    Array.isArray(message && message.swipes) ? message.swipes.length : 0,
    Array.isArray(message && message.variables) ? message.variables.length : 0,
    1
  )
  return Math.max(0, Math.min(count - 1, Number(message && message.swipeId) || 0))
}

function normalizeMessageId(messages, value) {
  const rawId = value === undefined || value === null || value === 'latest' ? -1 : Number(value)
  const messageId = rawId < 0 ? messages.length + rawId : rawId
  if (!Number.isInteger(messageId) || messageId < 0 || messageId >= messages.length) {
    throw new Error('消息楼层不存在: ' + str(value))
  }
  return messageId
}

export { hasMvuSnapshot }

// A manually hidden floor still owns its settled state. Legacy hidden rows,
// deleted regenerations and display placeholders do not own a snapshot.
export function isExcludedVariableRow(message) {
  return !message || message.stub === true || message.regenerationDiscarded === true ||
    message.placeholder === true || message.hidden === true || message.is_hidden === true
}

export function tavernMessageVariableSnapshot(message) {
  if (!Array.isArray(message?.variables)) return undefined
  const swipe = selectedSwipe(message)
  const variables = message.variables[swipe]
  if (!variables || typeof variables !== 'object' || Array.isArray(variables)) return undefined
  // A Helper-created player floor can hold MVU state. Other Helper floors
  // often carry private UI data unrelated to the game's variable snapshot.
  if (message.role === 'tavern-helper' && (message.tavernRole !== 'user' || !hasMvuSnapshot(variables))) return undefined
  return { swipe, variables }
}

export function latestTavernMessageVariableSnapshot(messages, { before, statData = false, mvu = false } = {}) {
  const end = Math.min(before ?? Infinity, messages?.length ?? 0)
  for (let index = end - 1; index >= 0; index--) {
    const message = messages[index]
    if (isExcludedVariableRow(message)) continue
    const snapshot = tavernMessageVariableSnapshot(message)
    if (snapshot && (!mvu || hasMvuSnapshot(snapshot.variables)) && (!statData || (snapshot.variables.stat_data && typeof snapshot.variables.stat_data === 'object' && !Array.isArray(snapshot.variables.stat_data)))) {
      return { ...snapshot, index, message }
    }
  }
  return undefined
}

/** Detached variables for Helper/script callers. */
export function lastTavernHelperVariables(messages, chatVariables, options) {
  const snapshot = latestTavernMessageVariableSnapshot(messages, options)
  if (snapshot) return clone(snapshot.variables)
  // A zero-message opening stores its MVU baseline in the existing chat scope.
  if (hasMvuSnapshot(chatVariables)) return clone(chatVariables)
  return undefined
}

// The runtime and the validation pass must choose the same floor and swipe.
export function selectMvuSettlementBaseline(messages, messageId, chatVariables) {
  const prior = latestTavernMessageVariableSnapshot(messages, { before: messageId, statData: true })
  if (prior) {
    const reference = hasMvuSnapshot(prior.variables) ? undefined :
      latestTavernMessageVariableSnapshot(messages, {before:prior.index, mvu:true})?.variables || chatVariables
    return { index: prior.index, swipe: prior.swipe, variables:inheritMvuSchema(prior.variables,reference) }
  }
  const target = messages[messageId]
  const snapshot = isExcludedVariableRow(target) ? null : tavernMessageVariableSnapshot(target)
  if (snapshot?.variables?.stat_data === undefined && hasMvuSnapshot(chatVariables)) {
    return { index: -1, swipe: 0, variables: chatVariables }
  }
  return { index: messageId, swipe: selectedSwipe(target), variables:inheritMvuSchema(snapshot?.variables,chatVariables) || {} }
}

export function mvuSettlementBaseline(messages, messageId, chatVariables) {
  return clone(selectMvuSettlementBaseline(messages, messageId, chatVariables).variables)
}

/** Read one projected floor without projecting unrelated message payloads. */
export function projectTavernHelperMessageVariables(chat, messageId) {
  const messages = (Array.isArray(chat?.messages) ? chat.messages : [])
    .filter(source => source && typeof source === 'object')
  const message = messages[normalizeMessageId(messages, messageId)]
  return clone(Array.isArray(message.variables) ? message.variables[selectedSwipe(message)] || {} : {})
}

function projectedRole(source) {
  return source.tavernRoleOverride || (source.role === 'tavern-helper'
    ? (['system', 'assistant', 'user'].includes(source.tavernRole) ? source.tavernRole : 'assistant')
    : (source.role === 'user' ? 'user' : 'assistant'))
}

// MVU verifies only the text, selected swipe and role of its target. Keep
// projected floor numbering even for legacy histories containing empty slots.
export function projectTavernHelperMessageIdentity(chat, id) {
  if (!Array.isArray(chat?.messages)) return undefined
  let index = 0
  for (const source of chat.messages) {
    if (!source || typeof source !== 'object') continue
    if (String(index++) !== String(id)) continue
    const swipeId = selectedSwipe(source)
    const swipes = source.swipes
    const message = Array.isArray(swipes) && swipes.length
      ? str(Object.hasOwn(swipes,swipeId) ? swipes[swipeId] : swipes[0]) : str(source.sourceText || source.text)
    return {message, swipe_id:swipeId, role:projectedRole(source)}
  }
}

/** Project authoritative Chat state into the synchronous Tavern Helper read API. */
export function projectTavernHelperContext(chat,{readonly=false,eager=false}={}) {
  const copy=readonly?immutableJsonSnapshot:clone
  const listKey=JSON.stringify([chat?.cardName,chat?.macroState?.userName])
  const sourceMessages=chat?.messages
  const listCache=readonly&&isFrozenJson(sourceMessages)?readonlyMessageLists.get(sourceMessages)?.get(listKey):null
  const messages = listCache?.messages || []
  const turnMessageIds = listCache?.turnMessageIds || {}
  const rows = !listCache && Array.isArray(sourceMessages) ? sourceMessages : []
  // Full RPC replies visit every field. Resolve the current draft once and
  // copy the writable fields below, avoiding a lazy draft per cached row.
  const direct = eager && !readonly
  for (const source of direct ? finishJsonDraft(rows) : rows) {
    if (!source || typeof source !== 'object') continue
    const messageId = messages.length
    const cacheKey=direct?null:JSON.stringify([messageId,chat.cardName,chat.macroState?.userName])
    const sourceKey=direct?null:isFrozenJson(source)?source:finishJsonDraft(source)
    const cached=isFrozenJson(sourceKey)?readonlyRows.get(sourceKey)?.get(cacheKey):null
    if(cached){
      messages.push(readonly?cached:mutableJsonDraft(cached))
      const turn=Math.max(0,Number(source.turn)||(source.greeting===true?1:0))
      if(cached.role==='assistant'&&turn>0)turnMessageIds[String(turn)]=messageId
      continue
    }
    const swipeId = selectedSwipe(source)
    const swipes = Array.isArray(source.swipes) && source.swipes.length > 0
      ? source.swipes.map(str)
      : [str(source.sourceText || source.text)]
    const variables = Array.isArray(source.variables) ? copy(source.variables) : []
    const tavernRole = projectedRole(source)
    const projected = {
      pluginData: copy(source.tavernPluginData || {}),
      ...(source.tavernLegacyId?{id:source.tavernLegacyId}:{}),
      ...(source.tavernSendDate?{send_date:copy(source.tavernSendDate)}:{}),
      name: str(source.name || (tavernRole === 'assistant' ? chat.cardName : tavernRole === 'user' ? chat.macroState?.userName : '')),
      is_hidden: isMessageHidden(source),
      extra: copy(source.tavernExtra || {}),
      swipes_info: copy(source.tavernSwipesInfo || []),
      message_id: messageId,
      role: tavernRole,
      message: swipes[swipeId] ?? swipes[0] ?? '',
      swipe_id: swipeId,
      swipes,
      swipes_data: variables,
      variables: copy(variables[swipeId] || {})
    }
    if (source.role === 'tavern-helper') {
      if (str(source.name) !== '') projected.name = str(source.name)
    }
    if(readonly&&isFrozenJson(source)){
      if(!readonlyRows.has(source))readonlyRows.set(source,new Map())
      const rows=readonlyRows.get(source)
      if(rows.size>=8)rows.delete(rows.keys().next().value)
      rows.set(cacheKey,freezeJson(projected))
    }
    messages.push(projected)
    if (projected.role === 'assistant') {
      const turn = Math.max(0, Number(source.turn) || (source.greeting === true ? 1 : 0))
      if (turn > 0) turnMessageIds[String(turn)] = messageId
    }
  }
  if(readonly&&!listCache&&isFrozenJson(sourceMessages)){
    const lists=readonlyMessageLists.get(sourceMessages)||new Map()
    if(lists.size>=8)lists.delete(lists.keys().next().value)
    lists.set(listKey,freezeJson({messages,turnMessageIds}))
    readonlyMessageLists.set(sourceMessages,lists)
  }
  return {
    version: 1,
    serverEvents:chat?.tavernHelperServerEvents===true,
    chatId: str(chat && chat.id),
    branchId: str(chat?.timeline?.branchId),
    nativeInput: chat?.fullPromptTemplatePendingInput && chat.timeline?.operations?.[chat.fullPromptTemplatePendingInput.operationId]?.status === 'running' && chat.fullPromptTemplatePendingInput.lifecycleRevision === (Number(chat.tavernHelperLifecycleRevision)||0) && chat.fullPromptTemplatePendingInput.branchId === chat.timeline?.branchId ? {operationId:chat.fullPromptTemplatePendingInput.operationId,floor:chat.fullPromptTemplatePendingInput.floor,branchId:chat.timeline?.branchId||''} : null,
    databaseInitialized: !!chat?.spDatabase,
    legacyChatFileName: str(chat?.legacyChatFileName),
    personaDescription: str(chat?.tavernPersona?.description),
    scriptPrompts: copy(chat && chat.tavernScriptPrompts || []),
    chatMetadata: copy(chat && chat.tavernPluginMetadata || {}),
    mvuEnabled: chat?.mvu?.enabled === true,
    // Z96: a message frame stops holding a card's opening for MVU once this game's settlement is off.
    mvuSettlementPaused: chat?.mvu?.enabled === true && Boolean(chat.mvu.settlementPaused),
    stateRevision: Math.max(0, Number(chat && chat._storageRevision) || 0),
    lifecycleRevision: Math.max(0, Number(chat && chat.tavernHelperLifecycleRevision) || 0),
    messages,
    turnMessageIds,
    chatVariables: copy(chat && chat.variables && typeof chat.variables === 'object' ? chat.variables : {}),
    scriptVariables: copy(chat && chat.tavernHelperScriptVariables && typeof chat.tavernHelperScriptVariables === 'object' ? chat.tavernHelperScriptVariables : {})
  }
}

/** Append Helper-owned floors without turning plugin records into story rounds. */
export function appendTavernHelperMessages(chat, values, option = {}) {
  if (!chat || typeof chat !== 'object') throw new Error('聊天不存在')
  const settings = option && typeof option === 'object' && !Array.isArray(option) ? option : {}
  const insertValue=settings.insert_before ?? settings.insert_at ?? 'end'
  const length=chat.messages?.length || 0
  const at=insertValue==='end'?length:Number(insertValue)<0?length+Number(insertValue):Number(insertValue)
  if(!Number.isSafeInteger(at)||at<0||at>length)throw new Error('插入位置不存在')
  if (settings.refresh !== undefined && !['none', 'affected', 'all'].includes(settings.refresh)) {
    throw new Error('createChatMessages refresh 参数无效')
  }
  if (!Array.isArray(chat.messages)) chat.messages = []
  const created = [], additions=[]
  for (const value of Array.isArray(values) ? values : []) {
    if (!value || typeof value !== 'object') throw new TypeError('createChatMessages 消息必须是对象')
    const role = str(value.role)
    if (!['system', 'assistant', 'user'].includes(role)) throw new TypeError('createChatMessages role 无效: ' + role)
    const text = str(value.message)
    const message = {
      role: 'tavern-helper',
      tavernRole: role,
      tavernHidden: value.is_hidden === true,
      tavernHelperCreated: true,
      text,
      sourceText: text,
      projectionText: text,
      sessionText: text,
      displayText: text,
      displayMode: 'markdown',
      swipeId: 0,
      swipes: [text],
      tavernExtra: clone(value.extra || {}),
      variables: [clone(value.data && typeof value.data === 'object' && !Array.isArray(value.data) ? value.data : {})]
    }
    if (str(value.name) !== '') message.name = str(value.name)
    additions.push(message)
    created.push({ messageId: at+additions.length-1 })
  }
  chat.messages.splice(at,0,...additions)
  return created
}

/** Read the exact Helper namespace targeted by a variable write. */
export function readTavernHelperVariables(chat, option = {}) {
  if (option.type === 'chat') return clone(chat.variables || {})
  if (option.type === 'script') return clone(chat.tavernHelperScriptVariables?.[option.script_id] || {})
  if (option.type !== 'message') throw Error('只支持 message、chat 或 script 变量')
  const messages = Array.isArray(chat.messages) ? chat.messages : []
  const message = messages[normalizeMessageId(messages, option.message_id)]
  const swipeId = Object.hasOwn(option, 'swipe_id') ? Math.max(0, Number(option.swipe_id) || 0) : selectedSwipe(message)
  return clone(message.variables?.[swipeId] || {})
}

/** Apply one explicit Helper variable write without exposing Chat internals. */
export function replaceTavernHelperVariables(chat, request = {}) {
  if (!chat || typeof chat !== 'object') throw new Error('聊天不存在')
  const option = request.option && typeof request.option === 'object' ? request.option : {}
  const value = clone(request.variables && typeof request.variables === 'object' ? request.variables : {})
  if (option.type === 'chat') {
    chat.variables = value
    return { type: 'chat' }
  }
  if (option.type === 'script') {
    const scriptId = str(option.script_id).trim()
    if (scriptId === '') throw new Error('脚本变量缺少 script_id')
    if (!chat.tavernHelperScriptVariables || typeof chat.tavernHelperScriptVariables !== 'object') chat.tavernHelperScriptVariables = {}
    chat.tavernHelperScriptVariables[scriptId] = value
    return { type: 'script', scriptId }
  }
  if (option.type !== 'message') throw new Error('只支持 message、chat 或 script 变量')
  const messages = Array.isArray(chat.messages) ? chat.messages : []
  const messageId = normalizeMessageId(messages, option.message_id)
  const message = messages[messageId]
  const swipeId = Object.prototype.hasOwnProperty.call(option, 'swipe_id')
    ? Math.max(0, Number(option.swipe_id) || 0)
    : selectedSwipe(message)
  if (!Array.isArray(message.variables)) message.variables = []
  message.variables[swipeId] = value
  return { type: 'message', messageId, swipeId }
}

function openingVariableSnapshot(chat, message, messageId, value, previous) {
  const next = clone(value && typeof value === 'object' ? value : {})
  // Fixed official MVU builds the worldbook schema first, then overrides each
  // swipe's stat_data with <initvar>. That override does not rebuild strictSet.
  // Honor its explicit per-opening declaration only on the first complete write;
  // never generate schema or reinterpret an already initialized/old snapshot.
  const strictSet = next.stat_data?.$meta?.strictSet
  if (messageId === 0 && message.greeting === true && chat.mvu?.enabled === true
      && (previous?.stat_data === undefined || previous?.schema === undefined)
      && typeof strictSet === 'boolean' && next.schema && typeof next.schema === 'object' && !Array.isArray(next.schema)) {
    next.schema.strictSet = strictSet
  }
  return next
}

/** Apply the subset of setChatMessages used by card UI and greeting-index scripts. */
export function replaceTavernHelperMessages(chat, patches) {
  if (!chat || typeof chat !== 'object') throw new Error('聊天不存在')
  const messages = Array.isArray(chat.messages) ? chat.messages : []
  const updated = []
  for (const patch of Array.isArray(patches) ? patches : []) {
    if (!patch || typeof patch !== 'object') continue
    const messageId = normalizeMessageId(messages, patch.message_id)
    const message = messages[messageId]
    const previousVariables = Array.isArray(message.variables) ? message.variables.slice() : []
    const previousSwipeId = selectedSwipe(message)
    const writesSwipes = Object.hasOwn(patch, 'swipes')
    if(writesSwipes) {
      if(!Array.isArray(patch.swipes)||!patch.swipes.length||patch.swipes.some(text=>typeof text!=='string'))throw new Error('消息至少需要一个有效 swipe')
      message.swipes=clone(patch.swipes)
      if(Array.isArray(message.variables))message.variables.length=Math.min(message.variables.length,message.swipes.length)
    }
    for(const [from,to]of [['name','name'],['extra','tavernExtra'],['swipes_info','tavernSwipesInfo']])if(Object.hasOwn(patch,from))message[to]=clone(patch[from])
    if(Object.hasOwn(patch,'is_hidden'))message.tavernHidden=patch.is_hidden===true
    if(Object.hasOwn(patch,'role')) { if(!['user','assistant','system'].includes(patch.role))throw new Error('消息角色无效');message.tavernRoleOverride=patch.role }
    const count = Math.max(
      Array.isArray(message.swipes) ? message.swipes.length : 0,
      Array.isArray(message.variables) ? message.variables.length : 0,
      1
    )
    const swipeId = Object.prototype.hasOwnProperty.call(patch, 'swipe_id')
      ? Math.max(0, Math.min(count - 1, Number(patch.swipe_id) || 0))
      : Math.min(previousSwipeId, count - 1)
    const writesText = Object.prototype.hasOwnProperty.call(patch, 'message')
    if (writesText) {
      const text = str(patch.message)
      if (!Array.isArray(message.swipes)) message.swipes = [str(message.sourceText || message.text)]
      while (message.swipes.length < count) message.swipes.push('')
      message.swipes[swipeId] = text
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'data')) {
      if (!Array.isArray(message.variables)) message.variables = []
      message.variables[swipeId] = openingVariableSnapshot(chat, message, messageId, patch.data, previousVariables[swipeId])
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'swipes_data')) {
      const values = Array.isArray(patch.swipes_data) ? patch.swipes_data : []
      message.variables = values.map(function (value, index) {
        return openingVariableSnapshot(chat, message, messageId, value, previousVariables[index])
      })
    }
    message.swipeId = swipeId
    // MVU initialization writes swipes_data only. Never replace an already
    // rendered message with raw swipe text or replay stateful macros for it.
    if ((writesText || writesSwipes || swipeId !== previousSwipeId) && Array.isArray(message.swipes) && message.swipes[swipeId] !== undefined) {
      const sourceText = message.swipes[swipeId]
      const role=message.tavernRoleOverride || (message.role==='tavern-helper'?message.tavernRole:message.role)
      const projection = role==='user'||role==='system'?{renderedText:sourceText,sessionText:sourceText,displayText:sourceText,displayMode:'markdown',warnings:[],macroState:chat.macroState}:projectAgentContent(sourceText, { charName: chat.cardName, macroState: chat.macroState })
      message.sourceText = sourceText
      message.projectionText = projection.renderedText
      message.text = projection.sessionText
      message.sessionText = projection.sessionText
      message.displayText = projection.displayText
      message.displayMode = projection.displayMode
      message.projectionVersion = 2
      message.projectionWarnings = projection.warnings
      delete message.displayRuntime
      chat.macroState = projection.macroState
    }
    updated.push({ messageId, swipeId })
  }
  return updated
}

/** Delete the requested floors atomically; negative IDs are resolved before removal. */
export function deleteTavernHelperMessages(chat, values) {
  if(!Array.isArray(values))throw new Error('删除楼层必须是数组')
  const ids=[...new Set(values.map(id=>normalizeMessageId(chat.messages,id)))].sort((a,b)=>a-b)
  const deleted=new Set(ids)
  chat.messages=chat.messages.filter((_,id)=>!deleted.has(id))
  return ids.map(messageId=>({messageId}))
}
export function rotateTavernHelperMessages(chat, begin, middle, end) {
  const length=chat.messages.length, bound=value=>Number(value)<0?length+Number(value):Number(value)
  ;[begin,middle,end]=[begin,middle,end].map(bound)
  if(![begin,middle,end].every(Number.isSafeInteger)||begin<0||end>length||begin>middle||middle>end)throw new Error('旋转楼层范围无效')
  chat.messages.splice(begin,end-begin,...chat.messages.slice(middle,end),...chat.messages.slice(begin,middle))
  return Array.from({length:end-begin},(_,i)=>({messageId:begin+i}))
}
