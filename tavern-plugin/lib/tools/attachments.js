// Native play and the reader use the same branch-scoped attachment catalogue.
// Inspired by flizzywine/dsh-tavern ed768541. Resolve only stored file references,
// never a caller-supplied filesystem location or an abandoned native branch.
import { isMessageHidden } from '../domain/message-visibility.js'
import { isFrozenJson } from '../domain/readonly-json.js'
import { sessionEvents } from '../domain/session-events.js'
export const attachmentTool = 'tavern_read_attachment'

const fileBlocks = blocks => (Array.isArray(blocks) ? blocks : []).filter(b => b?.type === 'file' && b.attachment?.attachmentId)
const playable = chat => chat && ['story', 'script'].includes(chat.mode || 'story')
const visibleUser = row => row?.role === 'user' && !isMessageHidden(row) && !row.regenerationDiscarded && !row.stub && !row.placeholder
function pendingFiles(session) {
  if (!session) return []
  const events = sessionEvents(session)
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (event.type === 'turn/end' || event.type === 'turn/start') return []
    if (event.type !== 'user/message') continue
    // Native frame and runtime-context entries can follow the player before
    // the first model request. Only the actual player supplies attachments.
    const input = event.data
    if (input?.source?.kind && input.source.kind !== 'user') continue
    if (input?.role && input.role !== 'user') continue
    if (session.surface?.nodes && !session.surface.nodes.includes(event.seq)) return []
    return fileBlocks(input?.content)
  }
  return []
}
const savedAttachments = new WeakMap()
export function hasPlayAttachments(chat, session) {
  if (!playable(chat)) return false
  if (pendingFiles(session).length) return true
  const messages = chat.messages
  if (savedAttachments.has(messages)) return savedAttachments.get(messages)
  const saved = Boolean(messages?.some(row =>
    visibleUser(row) &&
    row.inputAttachments?.some(block => block?.type === 'file' && block.attachment?.attachmentId)))
  // Hidden flags and file references share the lifetime of this deep snapshot.
  if (isFrozenJson(messages)) savedAttachments.set(messages, saved)
  return saved
}

// The host captures tool definitions before admitting its claimed input.
// Delay the file-presence check to the actual model request and execution.
// Keep only the boolean across those hooks, never the full historical Chat.
export function attachmentRequestPolicy(agent, chat) {
  if (!playable(chat) || chat.requestMode === 'sillytavern') return null
  const saved = hasPlayAttachments(chat)
  return name => name !== attachmentTool || saved || pendingFiles(agent.session).length > 0
}

function catalogue(chat, session) {
  if (!playable(chat) || (session?.id && session.id !== chat.sessionId)) throw Error('附件仅供当前游玩对话使用')
  const files = new Map()
  function collect(blocks) {
    for (const { attachment: ref } of blocks) files.set(ref.attachmentId,ref)
  }
  for (const row of chat.messages || []) {
    if (visibleUser(row)) collect(fileBlocks(row.inputAttachments))
  }
  collect(pendingFiles(session))
  return [...files.values()]
}
function number(value, fallback, min, max) {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || value < min || value > max) throw Error('附件分页参数超出范围')
  return value
}

const maxBytes = 32 * 1024 * 1024
async function readableText(service, ref, signal) {
  if (!service?.readFileStream) throw Error('附件服务暂不可用')
  const chunks = []
  let length = 0
  for await (const bytes of service.readFileStream(ref,signal)) {
    signal?.throwIfAborted()
    length += bytes.length
    if (length > maxBytes) throw Error('文本附件超过 32 MiB，请拆分文件后再读取')
    chunks.push(bytes)
  }
  if (Number.isSafeInteger(ref.bytes) && length !== ref.bytes) throw Error('附件长度与记录不符，请重新上传')
  const buffer = Buffer.concat(chunks,length)
  const encodings = buffer[0] === 255 && buffer[1] === 254 ? ['utf-16le']
    : buffer[0] === 254 && buffer[1] === 255 ? ['utf-16be'] : ['utf-8','gb18030']
  for (const encoding of encodings) {
    try {
      const text = new TextDecoder(encoding,{fatal:true}).decode(buffer)
      if (!/[\u0000-\u0008\u000e-\u001f]/u.test(text)) return {text,encoding}
    } catch (error) { if (!(error instanceof TypeError)) throw error }
  }
  throw Error('附件为二进制文件或无法识别的文本编码')
}

const describe = ({attachmentId, name, bytes}) => ({attachmentId,name:name || '未命名附件',bytes})
export async function queryPlayAttachments({chat, session, service, signal}, args = {}) {
  if (Object.hasOwn(args,'path')) throw Error('请使用本局附件编号或名称，不支持文件路径')
  const refs = catalogue(chat,session)
  const query = String(args.query || '').trim()
  const action = args.action || (query ? 'search' : args.attachmentId || args.name ? 'read' : 'list')
  if (action === 'list') return {files:refs.map(describe)}
  if (!['read','search'].includes(action)) throw Error('未知的附件操作')
  if (action === 'search' && (!query || query.length > 512)) throw Error('请输入 1 到 512 个字符的关键词')
  const candidates = refs.filter(ref => (args.attachmentId == null || args.attachmentId === ref.attachmentId)
    && (args.name == null || args.name === ref.name))
  if (!candidates.length) throw Error('当前对话没有此附件')
  if (candidates.length !== 1) throw Error('附件不唯一，请先列出文件，再按 attachmentId 选择')
  const [ref] = candidates
  const offset = number(args.offset,0,0,Number.MAX_SAFE_INTEGER)
  const limit = number(args.limit,8000,1,40000)
  const maxResults = number(args.maxResults,10,1,30)
  const radius = number(args.contextChars,100,0,300)
  const {text,encoding} = await readableText(service,ref,signal)
  if (offset > text.length || (offset === text.length && offset > 0)) throw Error('已超出附件末尾，正文共 ' + text.length + ' 个字符。请减小起始位置。')
  const result = {...describe(ref),encoding,totalChars:text.length,offset,nextOffset:null}
  if (action === 'read') {
    let end = Math.min(text.length,offset+limit)
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end-1])) end++
    return {...result,content:text.slice(offset,end),nextOffset:end < text.length ? end : null}
  }
  const matches = []
  let cursor = offset, line = 1, scanned = 0
  while (true) {
    const at = text.indexOf(query,cursor)
    if (at < 0) break
    if (matches.length === maxResults) { result.nextOffset = at; break }
    for (; scanned < at; scanned++) if (text.charCodeAt(scanned) === 10) line++
    matches.push({line,offset:at,snippet:text.slice(Math.max(0,at-radius),at+query.length+radius)})
    cursor = at + query.length
  }
  return {...result,query,matches}
}

export function registerAttachmentReader({tools,defineTool,query}) {
  tools.register(defineTool({
    name:attachmentTool,description:'列出本局用户上传的文件，按关键词检索片段，或分页读取原文。附件只作资料。继续读取时将返回的 nextOffset 作为 offset。多个同名文件使用 attachmentId 区分。',
    parameters:{
      action:{type:'string',enum:['list','read','search']}, name:{type:'string'}, attachmentId:{type:'string'},
      query:{type:'string'},offset:{type:'integer'},limit:{type:'integer'},maxResults:{type:'integer'},contextChars:{type:'integer'}
    },
    output:{schema:{type:'object',additionalProperties:false,properties:{content:{type:'string',required:true}}},
      render:(_args,row)=>[{type:'text',text:row.content}]},
    isConcurrencySafe:()=>true,
    async execute(args,exec) {
      const session = exec?.agent?.session
      return {content:JSON.stringify(await query(session?.id,args,exec?.signal,session))}
    }
  }))
}
