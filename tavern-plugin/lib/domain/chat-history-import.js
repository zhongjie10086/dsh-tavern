import { createChatImportSelection } from './chat-import-selection.js'
import { createHash } from 'node:crypto'

export const CHAT_IMPORT_MAX_BYTES = 8 * 1024 * 1024
export const CHAT_IMPORT_MAX_MESSAGES = 2000
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const copy = value => structuredClone(value)

export function chatImportTimestamp(value) {
  if (typeof value === 'number') return Number.isFinite(new Date(value).getTime()) ? value : null
  if (typeof value !== 'string' || !value.trim()) return null
  const normalized=value.trim().replace(/年|月/g,'-').replace(/日\s*/,'T').replace(/时|分/g,':').replace(/秒$/,'')
  const localized=normalized.match(/^(\d{4})-(\d{1,2})-(\d{1,2})T(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/)
  const result=localized ? new Date(+localized[1],+localized[2]-1,+localized[3],+localized[4],+localized[5],+(localized[6]||0)).getTime() : Date.parse(normalized)
  return Number.isFinite(result)?result:null
}

/** Parse untrusted ST exports as data; never retain unselected swipes or reasoning. */
export function parseChatHistory(text, { legacyJournal = false } = {}) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > CHAT_IMPORT_MAX_BYTES) throw new Error('聊天文件最大支持 8 MB')
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  const rows = []
  for (let index = 0; index < lines.length; index++) {
    if (!lines[index].trim()) continue
    let value
    try { value = JSON.parse(lines[index]) } catch { throw new Error(`第 ${index + 1} 行不是有效 JSON`) }
    if (!object(value)) throw new Error(`第 ${index + 1} 行必须是消息对象`)
    rows.push({ value, line: index + 1 })
  }
  const {value: header, line: headerLine} = rows.shift() || {}
  if (!header || !['chat_metadata', 'user_name', 'character_name'].some(key => Object.hasOwn(header, key))) throw new Error('缺少 SillyTavern 聊天文件头部')
  const warnings = []
  const messages = []
  const selection = createChatImportSelection()
  let previous, previousLine = null
  const assistantAvatars = new Set()
  for (const { value: row, line } of rows) {
    const fail = reason => { throw new Error(`第 ${line} 行：${reason}`) }
    if (selection.skipNonDialogue(row)) continue
    const hasMessageShape = typeof row.is_user === 'boolean' && (typeof row.mes === 'string' || Array.isArray(row.swipes))
    if (!hasMessageShape) fail('缺少有效的 is_user 或 mes')
    const selected = selection.select(row, line, legacyJournal)
    if (!selected) continue
    const { mes, swipe, rawSwipe, snapshot } = selected
    if (swipe !== rawSwipe && !legacyJournal) warnings.push(`第 ${line} 行：候选回复编号 ${rawSwipe} 不可用，已按编号 ${swipe} 读取正文和变量`)
    if (snapshot) {
      previous = copy(snapshot)
      // A carried snapshot has no source line in this shortened file.
      previousLine = row.dsh_from_truncated_history === true ? null : line
    }
    const fromTruncatedHistory = previous !== undefined && previousLine === null

    if (row.is_hidden !== undefined && typeof row.is_hidden !== 'boolean') {
      fail('is_hidden 必须是布尔值，无法确认隐藏状态。请保留原文件并修正副本后导入')
    }
    const isUser = row.is_user === true
    const previousRow = messages.at(-1)
    if (previousRow?.role === (isUser ? 'user' : 'assistant') &&
        (previousRow.tavernHidden === true) !== (row.is_hidden === true)) {
      fail('与第 ' + previousRow.sourceLine + ' 行为连续同角色消息，隐藏状态不同，无法安全合并。原文件未修改，请在副本中分开处理后导入')
    }
    if (!isUser && typeof row.original_avatar === 'string' && row.original_avatar.trim()) {
      assistantAvatars.add(row.original_avatar.trim())
    }
    const timestamp = typeof row.send_date === 'string'
      ? row.send_date
      : (typeof row.send_date === 'number' && Number.isFinite(row.send_date) ? row.send_date : '')
    messages.push({ role: isUser ? 'user' : 'assistant', text: mes,
      ...(row.is_hidden === true ? {tavernHidden:true} : {}),
      name: typeof row.name === 'string' ? row.name : '',
      timestamp,
      sourceLine: line, sourceSwipe: swipe,
      ...(previous === undefined ? {} : { variables: copy(previous) }),
      stateSourceLine: previousLine, stateInherited: !snapshot || fromTruncatedHistory,
      ...(fromTruncatedHistory ? { stateFromTruncatedHistory: true } : {}) })
    if (messages.length > CHAT_IMPORT_MAX_MESSAGES) fail('最多支持 ' + CHAT_IMPORT_MAX_MESSAGES + ' 条消息')
  }
  if (!messages.length) throw new Error('文件中没有可导入的聊天消息')
  const headerMeta = object(header.chat_metadata) ? header.chat_metadata : null
  if (headerMeta?.is_group === true || Boolean(headerMeta?.group_id) || assistantAvatars.size > 1) {
    throw new Error('暂不支持多角色群聊记录')
  }
  const headerSnapshot = selection.headerSnapshot(headerMeta)
  if (!legacyJournal && headerSnapshot && !messages.some(m => m.variables !== undefined)) {
    messages[messages.length - 1].variables = copy(headerSnapshot)
    messages[messages.length - 1].stateSourceLine = headerLine
    messages[messages.length - 1].stateInherited = false
  }
  warnings.unshift(...selection.warnings(header.dsh_migration))
  const hiddenCount = messages.filter(row => row.tavernHidden).length
  if (hiddenCount) warnings.push(hiddenCount + ' 条隐藏消息会保留原文并继续从模型上下文中隐藏，变量按导入模式处理')
  const unknownDates=messages.filter(message=>message.timestamp!==''&&chatImportTimestamp(message.timestamp)===null).length
  if(unknownDates)warnings.push(`${unknownDates} 条消息日期无法解析，将使用导入时间并保留原始日期`)
  if (messages.some((message, index) => index > 0 && messages[index - 1].role === message.role)) warnings.push('连续同角色消息将按原顺序合并为一条，使用合并末尾的状态，以保持原生轮次结构')
  const names = new Set(messages.filter(m => m.role === 'assistant' && m.name).map(m => m.name))
  if (names.size > 1) throw new Error('暂不支持多角色群聊记录')
  const hasMvu = messages.some(m => m.variables !== undefined)
  const carried = messages.filter(message => message.stateFromTruncatedHistory).length
  if (carried) warnings.push(`${carried} 条消息的 MVU 状态继承自已裁剪的历史，原始来源行已不在文件中`)
  const missing = messages.filter(message => message.stateInherited && !message.stateFromTruncatedHistory).length
  if (hasMvu && missing) warnings.push(`${missing} 条消息缺少 MVU 快照，将沿用此前状态；尚无快照时使用人物卡初值，状态可能滞后`)
  const user = !legacyJournal && typeof header.user_name === 'string' ? header.user_name.trim() : ''
  const normalized = { messages, warnings, hasMvu,
    userName: messages.find(m => m.role === 'user' && m.name)?.name || (user && user !== 'unused' ? user : '你') }
  // Identity describes the imported content, excluding discarded variants and reasoning.
  return { ...normalized, digest: createHash('sha256').update(JSON.stringify(messages)).digest('hex') }
}

export function chatHistoryPreview(parsed) {
  return { digest: parsed.digest, count: parsed.messages.length, userName: parsed.userName,
    hasMvu: parsed.hasMvu, warnings: parsed.warnings,
    lastMessage: parsed.messages.at(-1).text.slice(0, 500) }
}
