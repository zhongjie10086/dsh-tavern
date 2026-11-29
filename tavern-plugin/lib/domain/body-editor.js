import { appendAssistantEvent, pendingAssistantEdit, recoverAssistantEdits, syncAuthoredAgentPhase } from './session-surface-edit.js'
import { createHash, randomUUID } from 'node:crypto'
import { editableReplyParts, polishArtifacts } from './reply-presentation.js'
import { locateRegenerationSurface } from './rollback-surface.js'
import { sessionEvents, appendSessionEvent } from './session-events.js'

function latest(chat) {
  const message = chat.messages?.at(-1)
  if (!['story', 'script'].includes(chat.mode || 'story') || message?.role !== 'assistant' || message.greeting) throw new Error('只能编辑最后一轮正文')
  return message
}
function source(message) { return message.projectionText ?? message.sourceText ?? message.text ?? '' }
const polishFields=['text','sourceText','projectionText','sessionText','displayText','displayMode','swipes','displayRuntime','tavernTemplateDisplay','polishScene']
function polishSnapshot(message) {
  return Object.fromEntries(polishFields.filter(key=>Object.hasOwn(message,key)).map(key=>[key,structuredClone(message[key])]))
}
function polishSignature(message) {
  const {displayRuntime,tavernTemplateDisplay,...content}=polishSnapshot(message)
  return createHash('sha256').update(JSON.stringify([content,message.swipeId])).digest('hex')
}
function token(chat, message) {
  const { displayRuntime: _capture, tavernHistoryKey: _historyKey, tavernNativeMessageId: _nativeId, ...body } = message
  return createHash('sha256').update(JSON.stringify([chat.id, chat.timeline?.branchId, chat.timeline?.revision, chat.messages.length, body])).digest('hex')
}

/** Reconcile a durable Chat edit to native Surface; retries never duplicate history. */
export async function synchronizeBodyEdits(session, chat, flush) {
  recoverAssistantEdits(session)
  const recorded = new Set(sessionEvents(session).filter(event => event.type === 'assistant/message').map(event => event.data?.message?.id))
  for (const message of chat.messages || []) {
    if (!message.bodyEdit) continue
    const { id, seq, turn } = message.bodyEdit
    if (recorded.has(id)) continue
    if (!session.surface?.nodes.includes(seq) && !pendingAssistantEdit(session, id)) throw new Error('编辑正文尚未同步，原消息已不在上下文中')
    appendAssistantEvent(session, {
      turn, step: 1,
      message: { id, role: 'assistant', content: [{ type: 'text', text: message.text }], source: { kind: 'model', provider: 'dsh-tavern', model: 'body-edit' } }
    }, { surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq }, sourceEventSeqs: [seq] })
  }
  if ((chat.messages || []).some(message => message.bodyEdit)) await flush(session)
}

/** Edit prose only; do not replay macros, scripts or settlement. */
export function createBodyEditor({ chats, sessions, timeline, activity, project, present, history }) {
  const pending = new Set()
  function idle(chat, agent) {
    if (agent?.phase?.kind === 'running' || chat.regenInProgress || ['pending', 'running','waiting-runtime'].includes(chat.settleStatus) || activity(chat)?.busy) throw new Error('请等待当前生成或后台处理完成后再编辑')
  }
  async function context(sessionId) {
    const chat = await chats.forSession(sessionId)
    if (!chat) throw new Error('会话不存在')
    const agent = sessions.get(sessionId)
    if (!agent?.session) throw new Error('无法访问原生会话')
    idle(chat, agent)
    await synchronizeBodyEdits(agent.session, chat, sessions.flush)
    syncAuthoredAgentPhase(agent)
    const message = latest(chat)
    const target = locateRegenerationSurface({ events: sessionEvents(agent.session), nodes: agent.session.surface?.nodes, turn: message.turn })
    if (!target) throw new Error('最后一轮正文已不在当前上下文中，无法编辑')
    const parts = editableReplyParts(source(message))
    if (!parts.some(part => part.kind === 'text' && part.text.trim())) throw new Error('这轮只有 HTML，没有可编辑文本')
    return { chat, agent, message, target, parts }
  }
  async function read(sessionId) {
    const { chat, message, parts } = await context(sessionId)
    return { token: token(chat, message), turn: message.turn, canUndo: Boolean(message.prosePolish && message.prosePolish.after===polishSignature(message)), parts: parts.map(part => part.kind === 'text' ? part : { kind: part.kind }) }
  }
  async function save(sessionId, input) {
    if(input?.polish && !history)throw Error('当前宿主缺少可恢复的正文精修入口')
    if (pending.has(sessionId)) throw new Error('正在保存正文，请稍候')
    pending.add(sessionId)
    try {
      const { chat, agent, message, target, parts } = await context(sessionId)
      if (input?.token !== token(chat, message)) throw new Error('正文或会话已变化，请重新打开编辑')
      const texts = input.texts
      if (!Array.isArray(texts) || texts.length !== parts.filter(part => part.kind === 'text').length || texts.some(text => typeof text !== 'string')) throw new Error('编辑文本格式无效')
      if (!texts.some(text => text.trim())) throw new Error('正文不能为空')
      if (texts.some(text => editableReplyParts(text).some(part => part.kind !== 'text'))) throw new Error('这里只能编辑文本，不能新增 HTML')
      let index = 0
      // Cards' status blocks must start on their own line. An edit box hides the blank lines
      // around a text part, so keep the original edges when the edited text has none. (upstream f2f4d206)
      const keepEdges = (original, edited) => (/^\s/.test(edited) ? '' : original.match(/^\s*/)[0]) + edited + (/\s$/.test(edited) ? '' : original.match(/\s*$/)[0])
      const text = parts.map(part => part.kind === 'text' ? keepEdges(part.text, texts[index++]) : part.text).join('')
      if (text === source(message)) return present(chat)
      if(input.polish && JSON.stringify(polishArtifacts(source(message)))!==JSON.stringify(polishArtifacts(text)))throw Error('精修不能修改图片、代码、模板或变量指令，请保留原稿中的这些内容')
      function replaceRaw(raw) {
        if(typeof raw!=='string'||raw===source(message))return text
        const rawParts=editableReplyParts(raw)
        if(rawParts.length!==parts.length || rawParts.some((part,i)=>part.kind!==parts[i].kind))throw Error('原始正文与显示稿的结构不同，无法安全采用精修')
        let index=0
        return rawParts.map((part,i)=>{
          if(part.kind!=='text')return part.text
          const revised=keepEdges(parts[i].text,texts[index++])
          if(revised===parts[i].text)return part.text
          if(part.text!==parts[i].text)throw Error('本段原始文本含已展开的宏，请保留这一段或在原始正文中修改')
          return revised
        }).join('')
      }
      const reply = await project(text, chat)
      const patch = {
        sourceText: input.polish?replaceRaw(message.sourceText):text, projectionText: text, text: reply.sessionText,
        displayText: reply.displayText, displayMode: reply.displayMode,
        bodyEdit: { id: 'tavern-body-edit:' + randomUUID(), seq: target.assistantSeq, turn: target.turn }
      }
      if (Array.isArray(message.swipes)) {
        patch.swipes = structuredClone(message.swipes)
        const swipe = Number(message.swipeId) || 0
        if (typeof patch.swipes[swipe] === 'string') patch.swipes[swipe] = input.polish?replaceRaw(message.swipes[swipe]):text
      }
      if(history) {
        const {bodyEdit:_legacy,...authored}=patch
        if(input.polish===true) {
          const saved=await history.mutate(chat,current=>{
            const row=latest(current)
            if(token(current,row)!==input.token) throw Error('正文已变化，请重新预览')
            const before=polishSnapshot(row)
            const imageSource = row=>String(row.swipes?.[Number(row.swipeId)||0] ?? row.sourceText ?? row.text ?? '')
            const hash = value=>createHash('sha256').update(value).digest('hex')
            const previousDigest=hash(imageSource(row))
            const originalDigest=row.polishScene?.after===previousDigest && row.polishScene.swipe===(Number(row.swipeId)||0) ? row.polishScene.original : previousDigest
            Object.assign(row,authored,{sessionText:authored.text})
            row.polishScene={original:originalDigest,after:hash(imageSource(row)),swipe:Number(row.swipeId)||0}
            delete row.displayRuntime
            delete row.tavernTemplateDisplay
            row.prosePolish={before,after:polishSignature(row)}
            return [{messageId:current.messages.length-1}]
          },{template:false,preserveTimeline:true})
          return present(saved.chat)
        }
        const saved=await history.mutate(chat,current=>{
          if(token(current,latest(current))!==input.token)throw new Error('正文或会话已变化，请重新打开编辑')
          Object.assign(current.messages.at(-1),authored,{sessionText:authored.text})
          // Decision 1A applies to the production history path too. The old
          // result belongs to the old prose; keep variables and script state,
          // but do not let this edit itself schedule new settlement or models.
          current.posture = ''
          current.lastSettle = null
          current.settleStatus = 'idle'
          current.settleError = null
          current.candidateAgent = null
          return [{messageId:current.messages.length-1}]
        })
        return present(saved.chat)
      }
      // Validate on an isolated native Session before the durable Chat intent.
      // A rejected host event must never publish an edit that future requests
      // will keep trying (and failing) to synchronize. Accepted writes retain
      // the existing journal-first recovery path for disk/flush failures.
      const preview = agent.session.constructor.fromRestore(agent.session.id, structuredClone(agent.session.snapshotEvents ? agent.session.snapshotEvents() : sessionEvents(agent.session)), structuredClone(agent.session.header), agent.session.inheritedEventCount, 'detached')
      await synchronizeBodyEdits(preview, { messages: [{ ...message, ...patch }] }, async () => {})
      const saved = await chats.update(chat.id, current => {
        idle(current, agent)
        if (token(current, latest(current)) !== input.token) throw new Error('正文或会话已变化，请重新打开编辑')
        if (!agent.session.surface?.nodes.includes(target.assistantSeq)) throw new Error('模型上下文已变化，请重新打开编辑')
        return timeline.apply({ chat: current, intent: { kind: 'body.edit', turn: message.turn, patch } }).chat
      }, { source: 'foreground.body-edit' })
      await synchronizeBodyEdits(agent.session, saved, sessions.flush)
      syncAuthoredAgentPhase(agent)
      return present(saved)
    } finally { pending.delete(sessionId) }
  }
  async function undo(sessionId, expected) {
    const {chat}=await context(sessionId)
    const saved=await history.mutate(chat,current=>{
      const row=latest(current), record=row.prosePolish
      if(token(current,row)!==expected||!record||record.after!==polishSignature(row))throw Error('本轮精修依据已变化，请重新查看')
      for(const key of polishFields) {
        if(Object.hasOwn(record.before,key))row[key]=record.before[key]
        else delete row[key]
      }
      delete row.prosePolish
      return [{messageId:current.messages.length-1}]
    },{template:false,preserveTimeline:true})
    return present(saved.chat)
  }
  return Object.freeze({ read, save, undo })
}
