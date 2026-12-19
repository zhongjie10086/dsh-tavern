import { hasMvuSnapshot, inheritMvuSchema } from './mvu-snapshot.js'

// SillyTavern JSONL selection shared by ordinary imports, preview and Helper transfers.
export function createChatImportSelection() {
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  const isSnapshot = value => object(value) && object(value.stat_data)
  const counts = { system: 0, empty: 0, attachments: 0, reasoning: 0, variants: 0, invalid: 0, missing: 0, adjusted: 0, unconfirmed: 0, truncated: 0, malformed: 0 }

  function skipNonDialogue(row) {
    if (row.is_system !== true && row.extra?.type !== 'narrator') return false
    counts.system++
    return true
  }

  function headerSnapshot(metadata) {
    return isSnapshot(metadata?.variables) ? metadata.variables : undefined
  }

  function select(row, line, legacyJournal = false) {
    const swipes = Array.isArray(row.swipes) ? row.swipes : []
    const rawSwipe = row.swipe_id ?? 0
    if (!Number.isSafeInteger(rawSwipe) || rawSwipe < 0) throw new Error(`第 ${line} 行：候选回复编号无效`)
    let swipe = swipes.length ? Math.min(rawSwipe, swipes.length - 1) : rawSwipe
    // mes may have been edited after the swipe cache was saved.
    let mes = typeof row.mes === 'string' ? row.mes : ''
    if (!mes.trim() && swipes.length) {
      const candidate = swipes[swipe] ?? swipes[0]
      if (swipes[swipe] == null && !legacyJournal) swipe = 0
      if (typeof candidate === 'string') mes = candidate
    }
    if (!mes.trim()) { counts.empty++; return null }
    if (swipes.length > 1) counts.variants += swipes.length - 1
    if (row.extra?.media?.length || row.extra?.image || row.extra?.file || row.extra?.tool_invocations?.length) counts.attachments++
    if (row.extra?.reasoning || row.reasoning) counts.reasoning++

    // Only a resumed v1 import must reproduce the old digest using the original slot.
    const slot = legacyJournal ? rawSwipe : swipe
    const vars = row.variables
    let raw = vars
    if (Array.isArray(vars)) raw = vars[slot]
    else if (object(vars)) raw = vars[slot] ?? (isSnapshot(vars) ? vars : undefined)
    const snapshot = isSnapshot(raw) ? raw : undefined
    if (raw != null && !snapshot) counts.invalid++
    if (!snapshot && (Array.isArray(vars) || object(vars)) &&
        Object.keys(vars).some(key => /^\d+$/.test(key) && isSnapshot(vars[key]))) counts.missing++
    return { mes, swipe, rawSwipe, snapshot }
  }

  // Only numeric counters travel with a cleaned file. Never display text supplied by its header.
  function warnings(prior) {
    const notes = []
    function note(key, describe) {
      const old = prior?.[key]
      const n = counts[key] + (Number.isSafeInteger(old) && old > 0 ? old : 0)
      if (n) notes.push(describe(n))
    }
    note('truncated', n => `受文件大小或条数限制，迁移助手已裁剪 ${n} 条早期消息，请保留原始记录`)
    note('malformed', n => `迁移助手已跳过 ${n} 条无法解析的记录，请核对原文件`)
    note('unconfirmed', n => `${n} 条消息的候选编号无效，已尽量保留正文，跳过该楼变量并沿用此前可用状态，请核对正文`)
    note('missing', n => `${n} 条消息的当前候选缺少有效 MVU 快照，未使用其他候选的变量。请核对导入后的状态`)
    note('adjusted', n => `${n} 条消息的候选编号不可用，迁移助手已按可用编号读取正文和变量`)
    note('variants', n => `仅保留当前回复，舍弃 ${n} 条未选中的候选回复`)
    note('system', n => `已跳过 ${n} 条系统提示或旁白消息`)
    note('empty', n => `已跳过 ${n} 条空消息`)
    note('attachments', n => `已剥离 ${n} 条消息中的附件或工具调用字段`)
    note('reasoning', n => `未保留 ${n} 条消息的推理内容`)
    note('invalid', n => `已忽略 ${n} 条非 MVU 或无效的变量快照`)
    return notes
  }
  return { select, skipNonDialogue, headerSnapshot, counts, warnings }
}

/** Resolve schemas after parsing so the journal digest still identifies the source JSONL. */
export function selectImportedMvuSchemas(messages, initialVariables) {
  let prior = initialVariables, inherited = 0, incomplete = 0
  const rows = messages.map(row => {
    if (!row.variables) return row
    const variables = inheritMvuSchema(row.variables, prior)
    if (!hasMvuSnapshot(variables)) incomplete++
    if (variables !== row.variables) inherited++
    prior = variables
    return variables === row.variables ? row : {...row,variables}
  })
  const warnings = []
  if (inherited) warnings.push(inherited + ' 条消息的 MVU 快照缺少 schema，已沿用字段和类型一致的此前结构，保留当前数值')
  if (incomplete) warnings.push(incomplete + ' 条消息的 MVU 快照缺少兼容的 schema，请补全变量结构或选择仅导入正文')
  return {messages:rows, warnings, incomplete:incomplete > 0}
}
